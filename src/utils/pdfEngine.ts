import * as pdfjsLib from 'pdfjs-dist';
import pdfWorkerUrl from 'pdfjs-dist/build/pdf.worker.min.mjs?url';
import {
  PDFArray,
  PDFBool,
  PDFDict,
  PDFDocument,
  PDFHexString,
  PDFName,
  PDFNumber,
  PDFRawStream,
} from 'pdf-lib';
import type {
  CompressedResult,
  CompressionPriority,
  CompressionStage,
  OutputCodec,
  PageDimensions,
  ScanColorMode,
  SolverPassLog,
} from '../types/pdf';
import {
  applyUnsharpMask,
  binarizeDocumentAdaptive,
  encodeCcittGroup4,
  pack1BitDeviceGray,
  pack2BitDeviceGray,
  quantizeIndexed16Color,
} from './ccittG4';
import {
  DISCRETE_DPI_LADDER,
  enhanceScanPixels,
  solveHighestFittingDpi,
  solveTargetCompression,
} from './compressionSolver';

pdfjsLib.GlobalWorkerOptions.workerSrc = pdfWorkerUrl;

interface RenderedPage {
  canvas: HTMLCanvasElement;
  width: number;
  height: number;
  widthPt: number;
  heightPt: number;
}

interface EncodedRasterPayload {
  pdfBytes: Uint8Array;
  buildPreviewUrls: () => string[];
  outputPixels?: { width: number; height: number };
}

export interface InspectedPdf {
  pageCount: number;
  hasNativeText: boolean;
  pageDimensions: PageDimensions[];
  originalPageDataUrls: string[];
}

function canvasToJpegBytes(canvas: HTMLCanvasElement, quality: number): Promise<Uint8Array> {
  return new Promise((resolve, reject) => {
    canvas.toBlob(
      (blob) => {
        if (!blob) {
          reject(new Error('Failed to encode canvas page as JPEG.'));
          return;
        }
        blob
          .arrayBuffer()
          .then((buf) => resolve(new Uint8Array(buf)))
          .catch(reject);
      },
      'image/jpeg',
      quality
    );
  });
}

function uint8ToDataUrl(bytes: Uint8Array, mime = 'image/jpeg'): string {
  let binary = '';
  const chunkSize = 0x8000;
  for (let i = 0; i < bytes.length; i += chunkSize) {
    binary += String.fromCharCode(...bytes.subarray(i, i + chunkSize));
  }
  return `data:${mime};base64,${btoa(binary)}`;
}

function pixelsToPreviewDataUrl(
  rgba: Uint8ClampedArray,
  width: number,
  height: number
): string {
  const c = document.createElement('canvas');
  c.width = width;
  c.height = height;
  const ctx = c.getContext('2d');
  if (!ctx) return '';
  const imgData = new ImageData(new Uint8ClampedArray(rgba), width, height);
  ctx.putImageData(imgData, 0, 0);
  // PNG keeps crisp 1-bit/2-bit/16-color edges lossless in the visual compare inspector
  return c.toDataURL('image/png');
}

function packed1BitToPreviewDataUrl(
  packed: Uint8Array,
  width: number,
  height: number
): string {
  const rgba = new Uint8ClampedArray(width * height * 4);
  const rowBytes = Math.ceil(width / 8);
  for (let y = 0; y < height; y++) {
    const srcRow = y * rowBytes;
    const dstRow = y * width;
    for (let x = 0; x < width; x++) {
      // In PDF 1-bit DeviceGray, bit 1 = white, bit 0 = black
      const isWhite = (packed[srcRow + (x >> 3)] & (0x80 >> (x & 7))) !== 0;
      const v = isWhite ? 255 : 14;
      const p = (dstRow + x) * 4;
      rgba[p] = v;
      rgba[p + 1] = v;
      rgba[p + 2] = v;
      rgba[p + 3] = 255;
    }
  }
  return pixelsToPreviewDataUrl(rgba, width, height);
}

function packed2BitToPreviewDataUrl(
  packed: Uint8Array,
  width: number,
  height: number
): string {
  const rgba = new Uint8ClampedArray(width * height * 4);
  const rowBytes = Math.ceil((width * 2) / 8);
  const shades = [12, 96, 194, 255];
  for (let y = 0; y < height; y++) {
    const srcRow = y * rowBytes;
    const dstRow = y * width;
    for (let x = 0; x < width; x++) {
      const byteVal = packed[srcRow + (x >> 2)];
      const shift = 6 - ((x & 3) << 1);
      const level = (byteVal >> shift) & 0x03;
      const v = shades[level];
      const p = (dstRow + x) * 4;
      rgba[p] = v;
      rgba[p + 1] = v;
      rgba[p + 2] = v;
      rgba[p + 3] = 255;
    }
  }
  return pixelsToPreviewDataUrl(rgba, width, height);
}

function indexed16ToPreviewDataUrl(
  palette: Uint8Array,
  packed: Uint8Array,
  width: number,
  height: number
): string {
  const rgba = new Uint8ClampedArray(width * height * 4);
  const rowBytes = Math.ceil(width / 2);
  for (let y = 0; y < height; y++) {
    const srcRow = y * rowBytes;
    const dstRow = y * width;
    for (let x = 0; x < width; x++) {
      const byteVal = packed[srcRow + (x >> 1)];
      const idx = (x & 1) === 0 ? byteVal >> 4 : byteVal & 0x0f;
      const p = (dstRow + x) * 4;
      rgba[p] = palette[idx * 3];
      rgba[p + 1] = palette[idx * 3 + 1];
      rgba[p + 2] = palette[idx * 3 + 2];
      rgba[p + 3] = 255;
    }
  }
  return pixelsToPreviewDataUrl(rgba, width, height);
}

async function cleanupPdfDocument(
  loadingTask: pdfjsLib.PDFDocumentLoadingTask,
  pdfDoc?: pdfjsLib.PDFDocumentProxy
): Promise<void> {
  try {
    if (pdfDoc && typeof pdfDoc.cleanup === 'function') {
      await pdfDoc.cleanup();
    }
    if (typeof loadingTask.destroy === 'function') {
      await loadingTask.destroy();
    }
  } catch {
    // Ignore benign worker teardown races
  }
}

function yieldToMainThread(): Promise<void> {
  return new Promise((resolve) => {
    window.setTimeout(resolve, 0);
  });
}

async function renderPdfPagesAtDpi(
  pdfDoc: pdfjsLib.PDFDocumentProxy,
  dpi: number,
  onPageRendered?: (pageNum: number, totalPages: number) => void
): Promise<RenderedPage[]> {
  const scale = dpi / 72;
  const pages: RenderedPage[] = [];
  const totalPages = pdfDoc.numPages;

  for (let pageNum = 1; pageNum <= totalPages; pageNum++) {
    const page = await pdfDoc.getPage(pageNum);
    const baseViewport = page.getViewport({ scale: 1 });
    const viewport = page.getViewport({ scale });

    const canvas = document.createElement('canvas');
    canvas.width = Math.max(1, Math.round(viewport.width));
    canvas.height = Math.max(1, Math.round(viewport.height));

    const ctx = canvas.getContext('2d', { willReadFrequently: true });
    if (!ctx) {
      throw new Error('Browser canvas 2D context is unavailable.');
    }

    ctx.fillStyle = '#FFFFFF';
    ctx.fillRect(0, 0, canvas.width, canvas.height);

    await page.render({
      canvas,
      canvasContext: ctx,
      viewport,
    }).promise;

    pages.push({
      canvas,
      width: canvas.width,
      height: canvas.height,
      widthPt: baseViewport.width,
      heightPt: baseViewport.height,
    });

    onPageRendered?.(pageNum, totalPages);
    // Yield briefly every 2 pages so React paints live progress bars smoothly
    if (pageNum % 2 === 0 || pageNum === totalPages) {
      await yieldToMainThread();
    }
  }

  return pages;
}

function attachImageXObjectPage(
  outDoc: PDFDocument,
  imgStream: ReturnType<PDFDocument['context']['stream']>,
  widthPt: number,
  heightPt: number
) {
  const imgRef = outDoc.context.register(imgStream);
  const page = outDoc.addPage([widthPt, heightPt]);
  page.node.set(
    PDFName.of('Resources'),
    outDoc.context.obj({ XObject: { Im0: imgRef } })
  );
  const contentStream = outDoc.context.flateStream(
    `q ${widthPt.toFixed(2)} 0 0 ${heightPt.toFixed(2)} 0 0 cm /Im0 Do Q`
  );
  page.node.set(PDFName.of('Contents'), outDoc.context.register(contentStream));
}

/**
 * Builds a 1-bit monochrome PDF using ink-immune adaptive thresholding & directional
 * table-border preservation. For each page, encodes both CCITT Group 4 (ITU-T T.6)
 * and 1-bit Flate, automatically embedding whichever stream is smaller.
 */
async function buildPdf1BitCrisp(pages: RenderedPage[]): Promise<EncodedRasterPayload> {
  const outDoc = await PDFDocument.create();
  outDoc.setProducer('PressFit');
  outDoc.setCreator('PressFit');

  const previewSources: Array<{ packed: Uint8Array; width: number; height: number }> = [];

  for (const p of pages) {
    const ctx = p.canvas.getContext('2d', { willReadFrequently: true });
    if (!ctx) throw new Error('Canvas 2D context unavailable.');
    const imgData = ctx.getImageData(0, 0, p.width, p.height);
    const bits = binarizeDocumentAdaptive(imgData.data, p.width, p.height);

    const g4Bytes = encodeCcittGroup4(bits, p.width, p.height);
    const flateRaw = pack1BitDeviceGray(bits, p.width, p.height);
    const flateStream = outDoc.context.flateStream(flateRaw, {
      Type: PDFName.of('XObject'),
      Subtype: PDFName.of('Image'),
      Width: p.width,
      Height: p.height,
      ColorSpace: PDFName.of('DeviceGray'),
      BitsPerComponent: 1,
      Interpolate: PDFBool.True,
    });

    const flateSize = flateStream.getContentsSize();
    if (g4Bytes.byteLength <= flateSize) {
      const decodeParms = PDFDict.withContext(outDoc.context);
      decodeParms.set(PDFName.of('K'), PDFNumber.of(-1));
      decodeParms.set(PDFName.of('Columns'), PDFNumber.of(p.width));
      decodeParms.set(PDFName.of('Rows'), PDFNumber.of(p.height));
      decodeParms.set(PDFName.of('BlackIs1'), PDFBool.False);

      const g4Stream = outDoc.context.stream(g4Bytes, {
        Type: PDFName.of('XObject'),
        Subtype: PDFName.of('Image'),
        Width: p.width,
        Height: p.height,
        ColorSpace: PDFName.of('DeviceGray'),
        BitsPerComponent: 1,
        Filter: PDFName.of('CCITTFaxDecode'),
        DecodeParms: decodeParms,
        Interpolate: PDFBool.True,
      });
      attachImageXObjectPage(outDoc, g4Stream, p.widthPt, p.heightPt);
    } else {
      attachImageXObjectPage(outDoc, flateStream, p.widthPt, p.heightPt);
    }

    previewSources.push({ packed: flateRaw, width: p.width, height: p.height });
  }

  const pdfBytes = await outDoc.save({ useObjectStreams: true });
  return {
    pdfBytes,
    buildPreviewUrls: () =>
      previewSources.map((s) => packed1BitToPreviewDataUrl(s.packed, s.width, s.height)),
    outputPixels: pages[0] ? { width: pages[0].width, height: pages[0].height } : undefined,
  };
}

/**
 * Builds a crisp 2-bit (4-shade) anti-aliased grayscale PDF using native FlateDecode.
 */
async function buildPdf2BitGrayscale(pages: RenderedPage[]): Promise<EncodedRasterPayload> {
  const outDoc = await PDFDocument.create();
  outDoc.setProducer('PressFit');
  outDoc.setCreator('PressFit');

  const previewSources: Array<{ packed: Uint8Array; width: number; height: number }> = [];

  for (const p of pages) {
    const ctx = p.canvas.getContext('2d', { willReadFrequently: true });
    if (!ctx) throw new Error('Canvas 2D context unavailable.');
    const imgData = ctx.getImageData(0, 0, p.width, p.height);
    const packed = pack2BitDeviceGray(imgData.data, p.width, p.height);

    const stream = outDoc.context.flateStream(packed, {
      Type: PDFName.of('XObject'),
      Subtype: PDFName.of('Image'),
      Width: p.width,
      Height: p.height,
      ColorSpace: PDFName.of('DeviceGray'),
      BitsPerComponent: 2,
      Interpolate: PDFBool.True,
    });
    attachImageXObjectPage(outDoc, stream, p.widthPt, p.heightPt);

    previewSources.push({ packed, width: p.width, height: p.height });
  }

  const pdfBytes = await outDoc.save({ useObjectStreams: true });
  return {
    pdfBytes,
    buildPreviewUrls: () =>
      previewSources.map((s) => packed2BitToPreviewDataUrl(s.packed, s.width, s.height)),
    outputPixels: pages[0] ? { width: pages[0].width, height: pages[0].height } : undefined,
  };
}

/**
 * Builds a crisp 4-bit Indexed 16-Color PDF using native FlateDecode.
 * Ideal for white-background PRDs, Mermaid diagrams, tables, and colored stamps.
 */
async function buildPdfIndexed16Color(pages: RenderedPage[]): Promise<EncodedRasterPayload> {
  const outDoc = await PDFDocument.create();
  outDoc.setProducer('PressFit');
  outDoc.setCreator('PressFit');

  const previewSources: Array<{
    palette: Uint8Array;
    packed: Uint8Array;
    width: number;
    height: number;
  }> = [];

  for (const p of pages) {
    const ctx = p.canvas.getContext('2d', { willReadFrequently: true });
    if (!ctx) throw new Error('Canvas 2D context unavailable.');
    const imgData = ctx.getImageData(0, 0, p.width, p.height);
    const { palette, packedData } = quantizeIndexed16Color(imgData.data, p.width, p.height);

    const hexPalette = PDFHexString.of(
      Array.from(palette)
        .map((b) => b.toString(16).padStart(2, '0'))
        .join('')
    );
    const colorSpace = PDFArray.withContext(outDoc.context);
    colorSpace.push(PDFName.of('Indexed'));
    colorSpace.push(PDFName.of('DeviceRGB'));
    colorSpace.push(PDFNumber.of(15));
    colorSpace.push(hexPalette);

    const stream = outDoc.context.flateStream(packedData, {
      Type: PDFName.of('XObject'),
      Subtype: PDFName.of('Image'),
      Width: p.width,
      Height: p.height,
      ColorSpace: colorSpace,
      BitsPerComponent: 4,
      Interpolate: PDFBool.True,
    });
    attachImageXObjectPage(outDoc, stream, p.widthPt, p.heightPt);

    previewSources.push({
      palette,
      packed: packedData,
      width: p.width,
      height: p.height,
    });
  }

  const pdfBytes = await outDoc.save({ useObjectStreams: true });
  return {
    pdfBytes,
    buildPreviewUrls: () =>
      previewSources.map((s) =>
        indexed16ToPreviewDataUrl(s.palette, s.packed, s.width, s.height)
      ),
    outputPixels: pages[0] ? { width: pages[0].width, height: pages[0].height } : undefined,
  };
}

/**
 * Builds a sharpened JPEG PDF from rendered pages (optionally grayscale-converted).
 */
async function buildPdfSharpenedJpeg(
  pages: RenderedPage[],
  quality: number,
  grayscale: boolean,
  sharpenAmount: number
): Promise<{ pdfBytes: Uint8Array; pageJpegs: Uint8Array[]; outputPixels?: { width: number; height: number } }> {
  const outDoc = await PDFDocument.create();
  outDoc.setProducer('PressFit');
  outDoc.setCreator('PressFit');
  const pageJpegs: Uint8Array[] = [];

  for (const p of pages) {
    const workCanvas = document.createElement('canvas');
    workCanvas.width = p.width;
    workCanvas.height = p.height;
    const ctx = workCanvas.getContext('2d', { willReadFrequently: true });
    if (!ctx) throw new Error('Canvas 2D context unavailable.');
    ctx.drawImage(p.canvas, 0, 0);

    if (grayscale || sharpenAmount > 0) {
      const imgData = ctx.getImageData(0, 0, p.width, p.height);
      if (grayscale) {
        enhanceScanPixels(imgData.data, 'grayscale');
      }
      if (sharpenAmount > 0) {
        applyUnsharpMask(imgData.data, p.width, p.height, sharpenAmount);
      }
      ctx.putImageData(imgData, 0, 0);
    }

    const jpg = await canvasToJpegBytes(workCanvas, quality);
    pageJpegs.push(jpg);
    const embedded = await outDoc.embedJpg(jpg);
    const page = outDoc.addPage([p.widthPt, p.heightPt]);
    page.drawImage(embedded, {
      x: 0,
      y: 0,
      width: p.widthPt,
      height: p.heightPt,
    });
  }

  const pdfBytes = await outDoc.save({ useObjectStreams: true });
  return {
    pdfBytes,
    pageJpegs,
    outputPixels: pages[0] ? { width: pages[0].width, height: pages[0].height } : undefined,
  };
}

/**
 * Attempts lossless/vector-preserving optimization on PDFs that contain native selectable text:
 * strips non-essential metadata, enables object streams, and downscales/recompresses ONLY
 * heavy embedded JPEG image XObjects in-place so vector text & lines remain infinite-resolution.
 */
async function tryVectorPreservingOptimization(
  originalBytes: Uint8Array,
  targetBytes: number
): Promise<Uint8Array | null> {
  try {
    // Pass 1: Pure structural compression (object streams + stripped metadata)
    const cleanDoc = await PDFDocument.load(originalBytes, {
      ignoreEncryption: true,
      updateMetadata: false,
    });
    cleanDoc.setProducer('PressFit');
    cleanDoc.setCreator('PressFit');
    const cleanBytes = await cleanDoc.save({ useObjectStreams: true });
    if (cleanBytes.byteLength <= targetBytes) {
      return cleanBytes;
    }

    // Pass 2: Downscale & recompress embedded JPEG XObjects inside the PDF while leaving all vector text untouched
    const presets: Array<{ maxDim: number; quality: number }> = [
      { maxDim: 1200, quality: 0.65 },
      { maxDim: 900, quality: 0.48 },
      { maxDim: 680, quality: 0.34 },
    ];

    for (const preset of presets) {
      const doc = await PDFDocument.load(originalBytes, {
        ignoreEncryption: true,
        updateMetadata: false,
      });
      let modified = false;

      for (const [ref, obj] of doc.context.enumerateIndirectObjects()) {
        if (!(obj instanceof PDFRawStream)) continue;
        const subtype = obj.dict.get(PDFName.of('Subtype'));
        if (subtype !== PDFName.of('Image')) continue;
        const filter = obj.dict.get(PDFName.of('Filter'));
        // Only safely recompress standalone DCTDecode (JPEG) streams without alpha SMasks
        if (filter !== PDFName.of('DCTDecode')) continue;
        if (obj.dict.has(PDFName.of('SMask')) || obj.dict.has(PDFName.of('Mask'))) continue;
        if (obj.contents.byteLength < 12 * 1024) continue;

        try {
          const safeCopy = new Uint8Array(obj.contents.byteLength);
          safeCopy.set(obj.contents);
          const blob = new Blob([safeCopy], { type: 'image/jpeg' });
          const bitmap = await createImageBitmap(blob);
          const scale = Math.min(1, preset.maxDim / Math.max(bitmap.width, bitmap.height));
          const nw = Math.max(1, Math.round(bitmap.width * scale));
          const nh = Math.max(1, Math.round(bitmap.height * scale));
          const canvas = document.createElement('canvas');
          canvas.width = nw;
          canvas.height = nh;
          const ctx = canvas.getContext('2d');
          if (ctx) {
            ctx.drawImage(bitmap, 0, 0, nw, nh);
            const newJpg = await canvasToJpegBytes(canvas, preset.quality);
            if (newJpg.byteLength < obj.contents.byteLength * 0.92) {
              const newStream = doc.context.stream(newJpg, {
                Type: PDFName.of('XObject'),
                Subtype: PDFName.of('Image'),
                Width: nw,
                Height: nh,
                ColorSpace: PDFName.of('DeviceRGB'),
                BitsPerComponent: 8,
                Filter: PDFName.of('DCTDecode'),
              });
              doc.context.assign(ref, newStream);
              modified = true;
            }
          }
          bitmap.close();
        } catch {
          // Leave any exotic image stream untouched
        }
      }

      if (!modified) break;
      doc.setProducer('PressFit');
      doc.setCreator('PressFit');
      const candidate = await doc.save({ useObjectStreams: true });
      if (candidate.byteLength <= targetBytes) {
        return candidate;
      }
    }
  } catch {
    return null;
  }
  return null;
}

/**
 * Loads a PDF in-browser, detects whether it has real selectable vector text,
 * and renders initial preview frames (~120 DPI) for immediate inspection.
 */
export async function inspectPdfBytes(
  rawBytes: Uint8Array,
  onProgress?: (message: string, ratio: number) => void
): Promise<InspectedPdf> {
  onProgress?.('Opening PDF document…', 0.08);
  const dataCopy = rawBytes.slice();
  const loadingTask = pdfjsLib.getDocument({ data: dataCopy });
  const pdfDoc = await loadingTask.promise;

  try {
    const pageCount = pdfDoc.numPages;

    // Sample up to first 3 pages to detect whether this PDF contains native vector text
    let charCount = 0;
    const samplePages = Math.min(pageCount, 3);
    for (let i = 1; i <= samplePages; i++) {
      try {
        const page = await pdfDoc.getPage(i);
        const textContent = await page.getTextContent();
        for (const item of textContent.items) {
          if ('str' in item && typeof item.str === 'string') {
            charCount += item.str.trim().length;
          }
        }
      } catch {
        // Ignore text extraction failure on pure image PDFs
      }
    }
    const hasNativeText = charCount >= 40;

    const rendered = await renderPdfPagesAtDpi(pdfDoc, 118, (pageNum, total) => {
      onProgress?.(
        `Reading page ${pageNum} of ${total}…`,
        0.15 + (pageNum / total) * 0.8
      );
    });
    const originalPageDataUrls = rendered.map((p) =>
      p.canvas.toDataURL('image/jpeg', 0.9)
    );
    const pageDimensions: PageDimensions[] = rendered.map((p) => ({
      widthPt: p.widthPt,
      heightPt: p.heightPt,
    }));

    onProgress?.('Document ready', 1);

    return {
      pageCount,
      hasNativeText,
      pageDimensions,
      originalPageDataUrls,
    };
  } finally {
    await cleanupPdfDocument(loadingTask, pdfDoc);
  }
}

export interface CompressionProgressEvent {
  stage: CompressionStage;
  ratio: number;
  message: string;
  passCount?: number;
  bestFitBytes?: number;
  currentDpi?: number;
}

export interface CompressPdfParams {
  originalBytes: Uint8Array;
  targetBytes: number;
  colorMode: ScanColorMode;
  priority: CompressionPriority;
  hasNativeText?: boolean;
  onProgress?: (event: CompressionProgressEvent) => void;
}

/**
 * Compresses any PDF (native vector OR scanned image) to fit strictly under `targetBytes`
 * while maximizing text readability using:
 * 1. Native Vector-Preserving Optimization (when selectable vector text is present)
 * 2. 1-bit Adaptive CCITT Group 4 (ITU-T T.6) for razor-sharp 120-220 DPI multi-page documents
 * 3. 2-bit Anti-Aliased Grayscale Flate & 4-bit Indexed 16-Color Flate for crisp diagrams/tables
 * 4. Unsharp-masked JPEG for full continuous-tone color photos & stamps
 */
export async function compressPdfToTargetSize(
  params: CompressPdfParams
): Promise<CompressedResult> {
  const {
    originalBytes,
    targetBytes,
    colorMode,
    priority,
    hasNativeText = false,
    onProgress,
  } = params;
  const startedAt = performance.now();

  let highWaterRatio = 0.04;
  let bestFitBytesSoFar: number | undefined;
  let passCounter = 0;

  const emitProgress = (
    stage: CompressionStage,
    message: string,
    rawRatio: number,
    extra?: { currentDpi?: number }
  ) => {
    highWaterRatio = Math.max(highWaterRatio, Math.min(1, rawRatio));
    onProgress?.({
      stage,
      ratio: highWaterRatio,
      message,
      passCount: passCounter,
      bestFitBytes: bestFitBytesSoFar,
      currentDpi: extra?.currentDpi,
    });
  };

  emitProgress('inspect', 'Inspecting PDF structure & page bounds…', 0.06);
  await yieldToMainThread();

  const dataCopy = originalBytes.slice();
  const loadingTask = pdfjsLib.getDocument({ data: dataCopy });
  const pdfDoc = await loadingTask.promise;

  try {
    const pageCount = pdfDoc.numPages;

    // 0. If original already fits under targetBytes and user wants Auto/Color, preserve original untouched
    if (
      originalBytes.byteLength <= targetBytes &&
      (colorMode === 'auto' || colorMode === 'color')
    ) {
      const rendered = await renderPdfPagesAtDpi(pdfDoc, 120, (pageNum, total) => {
        emitProgress(
          'finalize',
          `Preparing preview page ${pageNum} of ${total}…`,
          0.35 + (pageNum / total) * 0.6
        );
      });
      const previewUrls = rendered.map((p) => p.canvas.toDataURL('image/jpeg', 0.92));
      emitProgress('finalize', 'Already under target size', 1);
      return {
        pdfBytes: originalBytes.slice(),
        byteLength: originalBytes.byteLength,
        targetBytes,
        hitTarget: true,
        dpi: 150,
        quality: 1,
        colorMode,
        priority,
        codec: 'original-lossless',
        codecLabel: 'Original Preserved',
        passes: [],
        durationMs: Math.round(performance.now() - startedAt),
        compressedPageDataUrls: previewUrls,
        note: 'Original PDF already fits within your target size — preserved without re-encoding.',
      };
    }

    // 1. Vector-Preserving Fast Path when PDF contains real selectable vector text
    if (hasNativeText && (colorMode === 'auto' || colorMode === 'color')) {
      emitProgress('solve', 'Preserving native vector text & optimizing embedded images…', 0.22);
      await yieldToMainThread();
      const vectorPdf = await tryVectorPreservingOptimization(originalBytes, targetBytes);
      if (vectorPdf && vectorPdf.byteLength <= targetBytes) {
        bestFitBytesSoFar = vectorPdf.byteLength;
        passCounter = 1;
        const vecTask = pdfjsLib.getDocument({ data: vectorPdf.slice() });
        const vecDoc = await vecTask.promise;
        try {
          const rendered = await renderPdfPagesAtDpi(vecDoc, 125, (pageNum, total) => {
            emitProgress(
              'finalize',
              `Rendering vector preview ${pageNum} of ${total}…`,
              0.68 + (pageNum / total) * 0.28
            );
          });
          const previewUrls = rendered.map((p) => p.canvas.toDataURL('image/png'));
          emitProgress('finalize', 'Finalizing vector PDF…', 1);
          return {
            pdfBytes: vectorPdf,
            byteLength: vectorPdf.byteLength,
            targetBytes,
            hitTarget: true,
            dpi: 300,
            quality: 1,
            colorMode,
            priority,
            codec: 'vector-preserved',
            codecLabel: 'Vector Text Preserved',
            passes: [
              {
                pass: 1,
                dpi: 300,
                quality: 1,
                bytes: vectorPdf.byteLength,
                fits: true,
                codecLabel: 'Vector',
              },
            ],
            durationMs: Math.round(performance.now() - startedAt),
            compressedPageDataUrls: previewUrls,
            note: 'Native vector text and lines preserved at infinite sharpness while fitting under your target.',
          };
        } finally {
          await cleanupPdfDocument(vecTask, vecDoc);
        }
      }
    }

    // Shared rendered page cache keyed by DPI so comparing codecs at the same DPI is instant
    const pageCache = new Map<number, RenderedPage[]>();
    let dpiRenderBatches = 0;
    const getPagesAtDpi = async (dpi: number): Promise<RenderedPage[]> => {
      const cached = pageCache.get(dpi);
      if (cached) return cached;
      dpiRenderBatches++;
      const batchBase = Math.min(0.76, 0.1 + (dpiRenderBatches - 1) * 0.14);
      const batchSpan = 0.12;
      const stage: CompressionStage = dpiRenderBatches === 1 ? 'render' : 'solve';
      emitProgress(
        stage,
        `Rendering ${pageCount} ${pageCount === 1 ? 'page' : 'pages'} at ${dpi} DPI…`,
        batchBase,
        { currentDpi: dpi }
      );
      const rendered = await renderPdfPagesAtDpi(pdfDoc, dpi, (pageNum, total) => {
        emitProgress(
          stage,
          `Rendering page ${pageNum}/${total} at ${dpi} DPI…`,
          batchBase + (pageNum / total) * batchSpan,
          { currentDpi: dpi }
        );
      });
      pageCache.set(dpi, rendered);
      return rendered;
    };

    const allPasses: SolverPassLog[] = [];
    const appendPass = (log: SolverPassLog, ratio: number) => {
      const numbered: SolverPassLog = { ...log, pass: allPasses.length + 1 };
      allPasses.push(numbered);
      passCounter = allPasses.length;
      if (log.fits && (bestFitBytesSoFar === undefined || log.bytes > bestFitBytesSoFar)) {
        bestFitBytesSoFar = log.bytes;
      }
      const kb = (log.bytes / 1024).toFixed(1);
      const tag = log.codecLabel ? `${log.codecLabel} · ` : '';
      const verdict = log.fits ? 'fits' : 'too large';
      emitProgress(
        'solve',
        `Pass ${numbered.pass} · ${tag}${log.dpi} DPI → ${kb} KB (${verdict})`,
        Math.min(0.92, 0.24 + ratio * 0.66),
        { currentDpi: log.dpi }
      );
    };

    interface FinalCandidate {
      codec: OutputCodec;
      codecLabel: string;
      dpi: number;
      quality: number;
      pdfBytes: Uint8Array;
      byteLength: number;
      hitTarget: boolean;
      outputPixels?: { width: number; height: number };
      buildPreviews: () => Promise<string[]>;
    }

    const runDiscreteCodec = async (opts: {
      codec: OutputCodec;
      codecLabel: string;
      logLabel: string;
      builder: (pages: RenderedPage[]) => Promise<EncodedRasterPayload>;
      minDpi?: number;
    }): Promise<FinalCandidate | null> => {
      const { codec, codecLabel, logLabel, builder, minDpi } = opts;

      // Fast 1-pass floor check when caller requires a minimum readable DPI (avoids 4-5 wasted passes!)
      if (minDpi !== undefined) {
        const eligibleLadder = DISCRETE_DPI_LADDER.filter((d) => d >= minDpi);
        const floorDpi = eligibleLadder[eligibleLadder.length - 1];
        if (floorDpi === undefined) return null;

        const floorPages = await getPagesAtDpi(floorDpi);
        const floorBuilt = await builder(floorPages);
        const floorBytes = floorBuilt.pdfBytes.byteLength;
        const floorFits = floorBytes <= targetBytes;

        appendPass(
          {
            pass: allPasses.length + 1,
            dpi: floorDpi,
            quality: 1,
            bytes: floorBytes,
            fits: floorFits,
            codecLabel: logLabel,
          },
          0.3
        );

        if (!floorFits) {
          return null;
        }

        const upperLadder = eligibleLadder.slice(0, -1);
        let bestDpi = floorDpi;
        let bestPayload = floorBuilt;

        if (upperLadder.length > 0) {
          const outcome = await solveHighestFittingDpi<EncodedRasterPayload>({
            targetBytes,
            dpiLadder: upperLadder,
            codecLabel: logLabel,
            encodeAtDpi: async (dpi) => {
              const pages = await getPagesAtDpi(dpi);
              const built = await builder(pages);
              return { bytes: built.pdfBytes.byteLength, payload: built };
            },
            onPass: appendPass,
          });
          if (outcome.hitTarget && outcome.best.dpi > bestDpi) {
            bestDpi = outcome.best.dpi;
            bestPayload = outcome.best.payload;
          }
        }

        return {
          codec,
          codecLabel,
          dpi: bestDpi,
          quality: 1,
          pdfBytes: bestPayload.pdfBytes,
          byteLength: bestPayload.pdfBytes.byteLength,
          hitTarget: true,
          outputPixels: bestPayload.outputPixels,
          buildPreviews: async () => bestPayload.buildPreviewUrls(),
        };
      }

      const outcome = await solveHighestFittingDpi<EncodedRasterPayload>({
        targetBytes,
        dpiLadder: DISCRETE_DPI_LADDER,
        codecLabel: logLabel,
        encodeAtDpi: async (dpi) => {
          const pages = await getPagesAtDpi(dpi);
          const built = await builder(pages);
          return { bytes: built.pdfBytes.byteLength, payload: built };
        },
        onPass: appendPass,
      });
      return {
        codec,
        codecLabel,
        dpi: outcome.best.dpi,
        quality: 1,
        pdfBytes: outcome.best.payload.pdfBytes,
        byteLength: outcome.best.bytes,
        hitTarget: outcome.hitTarget,
        outputPixels: outcome.best.payload.outputPixels,
        buildPreviews: async () => outcome.best.payload.buildPreviewUrls(),
      };
    };

    const run1BitCcitt = async (minDpi?: number): Promise<FinalCandidate | null> =>
      runDiscreteCodec({
        codec: 'ccitt-g4-1bit',
        codecLabel: 'Crisp 1-Bit CCITT G4',
        logLabel: '1-bit G4',
        builder: buildPdf1BitCrisp,
        minDpi,
      });

    const run2BitGray = async (minDpi?: number): Promise<FinalCandidate | null> =>
      runDiscreteCodec({
        codec: 'flate-2bit-gray',
        codecLabel: '2-Bit Sharp Grayscale',
        logLabel: '2-bit Gray',
        builder: buildPdf2BitGrayscale,
        minDpi,
      });

    const runIndexed16Color = async (minDpi?: number): Promise<FinalCandidate | null> =>
      runDiscreteCodec({
        codec: 'indexed-16-color',
        codecLabel: '16-Color Crisp Indexed',
        logLabel: '16-Color',
        builder: buildPdfIndexed16Color,
        minDpi,
      });

    const runSharpenedJpeg = async (grayscale: boolean): Promise<FinalCandidate> => {
      const sharpenAmount = priority === 'smooth-photos' ? 0.15 : 0.45;
      const outcome = await solveTargetCompression<{
        pdfBytes: Uint8Array;
        pageJpegs: Uint8Array[];
        outputPixels?: { width: number; height: number };
      }>({
        targetBytes,
        pageCount,
        priority,
        codecLabel: grayscale ? 'Gray JPEG' : 'Color JPEG',
        encode: async (dpi, quality) => {
          const pages = await getPagesAtDpi(dpi);
          const built = await buildPdfSharpenedJpeg(pages, quality, grayscale, sharpenAmount);
          return { bytes: built.pdfBytes.byteLength, payload: built };
        },
        onPass: appendPass,
      });
      return {
        codec: 'sharpened-jpeg',
        codecLabel: grayscale ? 'Sharpened Gray JPEG' : 'Sharpened Color JPEG',
        dpi: outcome.best.dpi,
        quality: outcome.best.quality,
        pdfBytes: outcome.best.payload.pdfBytes,
        byteLength: outcome.best.bytes,
        hitTarget: outcome.hitTarget,
        outputPixels: outcome.best.payload.outputPixels,
        buildPreviews: async () =>
          outcome.best.payload.pageJpegs.map((jpg) => uint8ToDataUrl(jpg)),
      };
    };

    let chosen: FinalCandidate;
    const kbPerPage = targetBytes / 1024 / Math.max(1, pageCount);

    if (colorMode === 'crisp-bw') {
      chosen = (await run1BitCcitt())!;
    } else if (colorMode === 'grayscale') {
      if (priority === 'smooth-photos') {
        chosen = await runSharpenedJpeg(true);
      } else {
        const gray2Bit = await run2BitGray(102);
        if (gray2Bit) {
          chosen = gray2Bit;
        } else {
          const grayJpeg = await runSharpenedJpeg(true);
          if (grayJpeg.hitTarget && grayJpeg.dpi >= 80) {
            chosen = grayJpeg;
          } else {
            const fullGray2Bit = (await run2BitGray())!;
            chosen =
              grayJpeg.hitTarget && (!fullGray2Bit.hitTarget || grayJpeg.dpi > fullGray2Bit.dpi + 12)
                ? grayJpeg
                : fullGray2Bit;
          }
        }
      }
    } else if (colorMode === 'color') {
      if (priority === 'smooth-photos') {
        chosen = await runSharpenedJpeg(false);
      } else {
        const jpegCandidate = await runSharpenedJpeg(false);
        // If Color JPEG drops below 100 DPI (text starts blurring), probe 16-Color Indexed Flate above JPEG DPI
        if (!jpegCandidate.hitTarget || jpegCandidate.dpi < 100) {
          const indexedCandidate = await runIndexed16Color(
            jpegCandidate.hitTarget ? jpegCandidate.dpi + 8 : undefined
          );
          chosen = indexedCandidate && indexedCandidate.hitTarget ? indexedCandidate : jpegCandidate;
        } else {
          chosen = jpegCandidate;
        }
      }
    } else {
      // 'auto' — Smart Best Clarity Mode with fast 1-pass DPI floor probes!
      // Balances high pixel DPI with smooth anti-aliased typography & intact table formatting.
      if (kbPerPage >= 75) {
        const jpegCandidate = await runSharpenedJpeg(false);
        if (jpegCandidate.hitTarget && jpegCandidate.dpi >= 120) {
          chosen = jpegCandidate;
        } else {
          const indexedCandidate = await runIndexed16Color(
            jpegCandidate.hitTarget ? jpegCandidate.dpi + 8 : 94
          );
          chosen = indexedCandidate ?? jpegCandidate;
        }
      } else if (kbPerPage >= 34) {
        // Medium budget: 1-pass probe 16-Color Indexed at 110 DPI (keeps diagrams, shaded tables & colored stamps sharp!)
        const indexedCandidate = await runIndexed16Color(110);
        if (indexedCandidate) {
          chosen = indexedCandidate;
        } else {
          // Next 1-pass probe 2-Bit Anti-Aliased Grayscale at 110 DPI
          const gray2Bit = await run2BitGray(110);
          if (gray2Bit && gray2Bit.dpi >= 118) {
            chosen = gray2Bit;
          } else if (gray2Bit) {
            // Only switch to 1-bit if it beats 2-bit by >= 32 DPI
            const g4Better = await run1BitCcitt(gray2Bit.dpi + 32);
            chosen = g4Better ?? gray2Bit;
          } else {
            chosen = (await run1BitCcitt())!;
          }
        }
      } else {
        // Tight multi-page budget (e.g. 14 pages in 200 KB = 14 KB/page):
        // 1-pass probe 2-Bit Anti-Aliased Grayscale at 102 DPI first (preserves soft table shading & smooth fonts!)
        // If 102 DPI doesn't fit, immediately skip to 1-Bit CCITT G4 (with unbroken table lines) — saving >50% time!
        const gray2Bit = await run2BitGray(102);
        if (gray2Bit && gray2Bit.dpi >= 118) {
          chosen = gray2Bit;
        } else if (gray2Bit) {
          // Only switch to 1-bit if it beats 2-bit by >= 46 DPI
          const g4Better = await run1BitCcitt(gray2Bit.dpi + 46);
          chosen = g4Better ?? gray2Bit;
        } else {
          chosen = (await run1BitCcitt())!;
        }
      }
    }

    emitProgress('finalize', 'Rendering verification previews…', 0.95, {
      currentDpi: chosen.dpi,
    });
    await yieldToMainThread();
    const compressedPageDataUrls = await chosen.buildPreviews();
    emitProgress('finalize', 'Output PDF ready', 1, { currentDpi: chosen.dpi });

    let note: string | undefined;
    if (!chosen.hitTarget) {
      note = `Reached minimum legible floor (${(chosen.byteLength / 1024).toFixed(1)} KB for ${pageCount} pages). Try Crisp B&W mode or a slightly larger target.`;
    } else if (chosen.dpi < 85 && colorMode !== 'crisp-bw') {
      note = `Low resolution (${chosen.dpi} DPI for ${pageCount} pages in ${colorMode} mode). Switch to Auto or Crisp B&W for 2–3× sharper readable text at this target size.`;
    }

    return {
      pdfBytes: chosen.pdfBytes,
      byteLength: chosen.byteLength,
      targetBytes,
      hitTarget: chosen.hitTarget,
      dpi: chosen.dpi,
      quality: chosen.quality,
      colorMode,
      priority,
      codec: chosen.codec,
      codecLabel: chosen.codecLabel,
      outputPixels: chosen.outputPixels,
      passes: allPasses,
      durationMs: Math.round(performance.now() - startedAt),
      compressedPageDataUrls,
      note,
    };
  } finally {
    await cleanupPdfDocument(loadingTask, pdfDoc);
  }
}

