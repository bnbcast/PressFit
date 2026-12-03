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
  applyPngOptimalPredictor,
  applyUnsharpMask,
  binarizeDocumentAdaptive,
  classifyPageContent,
  cleanScanPaperForJpeg,
  encodeCcittGroup4,
  pack1BitDeviceGray,
  pack2BitDeviceGray,
  quantizeIndexed16Color,
  type PageContentKind,
} from './ccittG4';
import {
  chooseMasterRenderDpi,
  computeNormalizedRenderTarget,
  DISCRETE_DPI_LADDER,
  enhanceScanPixels,
  solveHighestFittingDpi,
  solveTargetCompression,
} from './compressionSolver';
import {
  buildSymbolFontPdfFromBitmaps,
  type BinaryPageInput,
} from './symbolFontCodec';

pdfjsLib.GlobalWorkerOptions.workerSrc = pdfWorkerUrl;

const PDFJS_WASM_URL =
  typeof import.meta !== 'undefined' && import.meta.env?.BASE_URL
    ? `${import.meta.env.BASE_URL}pdfjs-wasm/`
    : '/pdfjs-wasm/';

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
  const url = c.toDataURL('image/png');
  c.width = 0;
  c.height = 0;
  return url;
}

function binaryBitsToPreviewDataUrl(
  bits: Uint8Array,
  width: number,
  height: number
): string {
  const rgba = new Uint8ClampedArray(width * height * 4);
  for (let i = 0; i < bits.length; i++) {
    const v = bits[i] ? 14 : 255;
    const p = i * 4;
    rgba[p] = v;
    rgba[p + 1] = v;
    rgba[p + 2] = v;
    rgba[p + 3] = 255;
  }
  return pixelsToPreviewDataUrl(rgba, width, height);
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

function releaseRenderedPages(pages: RenderedPage[]): void {
  for (const p of pages) {
    p.canvas.width = 0;
    p.canvas.height = 0;
  }
}

async function renderPdfPagesAtDpi(
  pdfDoc: pdfjsLib.PDFDocumentProxy,
  dpi: number,
  onPageRendered?: (pageNum: number, totalPages: number) => void
): Promise<RenderedPage[]> {
  const pages: RenderedPage[] = [];
  const totalPages = pdfDoc.numPages;

  for (let pageNum = 1; pageNum <= totalPages; pageNum++) {
    const page = await pdfDoc.getPage(pageNum);
    const baseViewport = page.getViewport({ scale: 1 });
    const target = computeNormalizedRenderTarget(baseViewport.width, baseViewport.height, dpi);
    const viewport = page.getViewport({ scale: target.scale });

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
    // Yield after every page so uploads stream and paint smoothly without freezing the UI
    await yieldToMainThread();
  }

  return pages;
}

/**
 * High-quality multi-step (mipmap) canvas downscaler.
 * Halves dimensions iteratively when scale < 0.5 so thin 1px table lines and small fonts
 * stay crisp without aliasing, running 3–5× faster than re-rendering pages through pdf.js.
 */
function downsampleCanvasHighQuality(
  srcCanvas: HTMLCanvasElement,
  targetWidth: number,
  targetHeight: number
): HTMLCanvasElement {
  let current = srcCanvas;
  let curW = srcCanvas.width;
  let curH = srcCanvas.height;

  while (curW * 0.5 > targetWidth && curH * 0.5 > targetHeight) {
    const nextW = Math.max(targetWidth, Math.round(curW * 0.5));
    const nextH = Math.max(targetHeight, Math.round(curH * 0.5));
    const stepCanvas = document.createElement('canvas');
    stepCanvas.width = nextW;
    stepCanvas.height = nextH;
    const stepCtx = stepCanvas.getContext('2d', { willReadFrequently: true });
    if (!stepCtx) break;
    stepCtx.imageSmoothingEnabled = true;
    stepCtx.imageSmoothingQuality = 'high';
    stepCtx.drawImage(current, 0, 0, nextW, nextH);
    if (current !== srcCanvas) {
      current.width = 0;
      current.height = 0;
    }
    current = stepCanvas;
    curW = nextW;
    curH = nextH;
  }

  const outCanvas = document.createElement('canvas');
  outCanvas.width = Math.max(1, targetWidth);
  outCanvas.height = Math.max(1, targetHeight);
  const outCtx = outCanvas.getContext('2d', { willReadFrequently: true });
  if (!outCtx) {
    throw new Error('Browser canvas 2D context is unavailable.');
  }
  outCtx.fillStyle = '#FFFFFF';
  outCtx.fillRect(0, 0, outCanvas.width, outCanvas.height);
  outCtx.imageSmoothingEnabled = true;
  outCtx.imageSmoothingQuality = 'high';
  outCtx.drawImage(current, 0, 0, outCanvas.width, outCanvas.height);
  if (current !== srcCanvas) {
    current.width = 0;
    current.height = 0;
  }
  return outCanvas;
}

function downsampleRenderedPages(
  masterPages: RenderedPage[],
  targetDpi: number
): RenderedPage[] {
  return masterPages.map((p) => {
    const target = computeNormalizedRenderTarget(p.widthPt, p.heightPt, targetDpi);
    const canvas = downsampleCanvasHighQuality(p.canvas, target.widthPx, target.heightPx);
    return {
      canvas,
      width: canvas.width,
      height: canvas.height,
      widthPt: p.widthPt,
      heightPt: p.heightPt,
    };
  });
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
 * Builds the smallest spec-compliant PDF `/FlateDecode` image XObject by comparing:
 * 1. Raw packed scanlines with `/FlateDecode`
 * 2. RFC 2083 PNG Optimal Row Predicted scanlines (`/DecodeParms << /Predictor 15 ... >>`)
 *
 * Guarantees output size is ALWAYS `<=` raw Flate, maximizing achievable DPI under strict caps.
 */
function createOptimalFlateImageStream(
  outDoc: PDFDocument,
  packed: Uint8Array,
  width: number,
  height: number,
  bpc: 1 | 2 | 4,
  colorSpace: PDFName | PDFArray
) {
  const rowBytes = Math.ceil((width * bpc) / 8);

  const rawStream = outDoc.context.flateStream(packed, {
    Type: PDFName.of('XObject'),
    Subtype: PDFName.of('Image'),
    Width: width,
    Height: height,
    ColorSpace: colorSpace,
    BitsPerComponent: bpc,
    Interpolate: PDFBool.True,
  });

  const predicted = applyPngOptimalPredictor(packed, rowBytes, height);
  const decodeParms = PDFDict.withContext(outDoc.context);
  decodeParms.set(PDFName.of('Predictor'), PDFNumber.of(15));
  decodeParms.set(PDFName.of('Colors'), PDFNumber.of(1));
  decodeParms.set(PDFName.of('BitsPerComponent'), PDFNumber.of(bpc));
  decodeParms.set(PDFName.of('Columns'), PDFNumber.of(width));

  const predStream = outDoc.context.flateStream(predicted, {
    Type: PDFName.of('XObject'),
    Subtype: PDFName.of('Image'),
    Width: width,
    Height: height,
    ColorSpace: colorSpace,
    BitsPerComponent: bpc,
    DecodeParms: decodeParms,
    Interpolate: PDFBool.True,
  });

  return predStream.getContentsSize() + 45 < rawStream.getContentsSize()
    ? predStream
    : rawStream;
}

function createIndexed16ColorSpace(outDoc: PDFDocument, palette: Uint8Array): PDFArray {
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
  return colorSpace;
}

function attach1BitPage(
  outDoc: PDFDocument,
  p: RenderedPage
): { packed: Uint8Array; width: number; height: number } {
  const ctx = p.canvas.getContext('2d', { willReadFrequently: true });
  if (!ctx) throw new Error('Canvas 2D context unavailable.');
  const imgData = ctx.getImageData(0, 0, p.width, p.height);
  const bits = binarizeDocumentAdaptive(imgData.data, p.width, p.height);

  const g4Bytes = encodeCcittGroup4(bits, p.width, p.height);
  const flateRaw = pack1BitDeviceGray(bits, p.width, p.height);

  // When CCITT Group 4 already achieves > 4:1 compression over raw 1-bit scanlines
  // (true for virtually all text & tabular pages), Flate cannot beat G4 — skip two costly
  // pure-JS deflate passes to double multi-page encoding speed with zero size penalty.
  let bestFlateStream: ReturnType<typeof createOptimalFlateImageStream> | null = null;
  if (g4Bytes.byteLength > flateRaw.byteLength * 0.25) {
    bestFlateStream = createOptimalFlateImageStream(
      outDoc,
      flateRaw,
      p.width,
      p.height,
      1,
      PDFName.of('DeviceGray')
    );
  }

  if (!bestFlateStream || g4Bytes.byteLength <= bestFlateStream.getContentsSize()) {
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
    attachImageXObjectPage(outDoc, bestFlateStream, p.widthPt, p.heightPt);
  }

  return { packed: flateRaw, width: p.width, height: p.height };
}

function attach2BitGrayPage(
  outDoc: PDFDocument,
  p: RenderedPage
): { packed: Uint8Array; width: number; height: number } {
  const ctx = p.canvas.getContext('2d', { willReadFrequently: true });
  if (!ctx) throw new Error('Canvas 2D context unavailable.');
  const imgData = ctx.getImageData(0, 0, p.width, p.height);
  const packed = pack2BitDeviceGray(imgData.data, p.width, p.height);

  const stream = createOptimalFlateImageStream(
    outDoc,
    packed,
    p.width,
    p.height,
    2,
    PDFName.of('DeviceGray')
  );
  attachImageXObjectPage(outDoc, stream, p.widthPt, p.heightPt);

  return { packed, width: p.width, height: p.height };
}

function attachIndexed16ColorPage(
  outDoc: PDFDocument,
  p: RenderedPage
): { palette: Uint8Array; packed: Uint8Array; width: number; height: number } {
  const ctx = p.canvas.getContext('2d', { willReadFrequently: true });
  if (!ctx) throw new Error('Canvas 2D context unavailable.');
  const imgData = ctx.getImageData(0, 0, p.width, p.height);
  const { palette, packedData } = quantizeIndexed16Color(imgData.data, p.width, p.height);
  const colorSpace = createIndexed16ColorSpace(outDoc, palette);

  const stream = createOptimalFlateImageStream(
    outDoc,
    packedData,
    p.width,
    p.height,
    4,
    colorSpace
  );
  attachImageXObjectPage(outDoc, stream, p.widthPt, p.heightPt);

  return { palette, packed: packedData, width: p.width, height: p.height };
}

async function encodeJpegPageBytes(
  p: RenderedPage,
  quality: number,
  grayscale: boolean,
  sharpenAmount: number,
  paperCleanStrength: 'gentle' | 'standard' | 'none'
): Promise<Uint8Array> {
  const workCanvas = document.createElement('canvas');
  workCanvas.width = p.width;
  workCanvas.height = p.height;
  const ctx = workCanvas.getContext('2d', { willReadFrequently: true });
  if (!ctx) throw new Error('Canvas 2D context unavailable.');
  ctx.drawImage(p.canvas, 0, 0);

  if (grayscale || sharpenAmount > 0 || paperCleanStrength !== 'none') {
    const imgData = ctx.getImageData(0, 0, p.width, p.height);
    if (paperCleanStrength !== 'none') {
      cleanScanPaperForJpeg(imgData.data, p.width, p.height, paperCleanStrength);
    }
    if (grayscale) {
      enhanceScanPixels(imgData.data, 'grayscale');
    }
    if (sharpenAmount > 0) {
      applyUnsharpMask(imgData.data, p.width, p.height, sharpenAmount);
    }
    ctx.putImageData(imgData, 0, 0);
  }

  const jpg = await canvasToJpegBytes(workCanvas, quality);
  workCanvas.width = 0;
  workCanvas.height = 0;
  return jpg;
}

/**
 * Builds a 1-bit monochrome PDF using ink-immune adaptive thresholding & directional
 * table-border preservation. For each page, compares CCITT Group 4 (ITU-T T.6) against
 * PNG-Predicted 1-bit Flate, automatically embedding whichever stream is smaller.
 */
async function buildPdf1BitCrisp(pages: RenderedPage[]): Promise<EncodedRasterPayload> {
  const outDoc = await PDFDocument.create();
  outDoc.setProducer('PressDocumentFit');
  outDoc.setCreator('PressDocumentFit');

  const previewSources: Array<{ packed: Uint8Array; width: number; height: number }> = [];
  for (let i = 0; i < pages.length; i++) {
    previewSources.push(attach1BitPage(outDoc, pages[i]));
    if ((i + 1) % 3 === 0) await yieldToMainThread();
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
 * Builds a high-DPI 1-bit PDF using JBIG2-style shared Symbol Dictionary Type 3 Bitmap Fonts,
 * crisp vector table rules, and a tight-cropped CCITT G4/Flate residual layer.
 * Unlocks ~1.8×–2.2× sharper readable resolution on multi-page scanned text PDFs under tight KB caps.
 */
async function buildPdfSymbolFont(
  pages: RenderedPage[],
  dpi: number
): Promise<EncodedRasterPayload> {
  const binaryPages: BinaryPageInput[] = [];
  for (let i = 0; i < pages.length; i++) {
    const p = pages[i];
    const ctx = p.canvas.getContext('2d', { willReadFrequently: true });
    if (!ctx) throw new Error('Canvas 2D context unavailable.');
    const imgData = ctx.getImageData(0, 0, p.width, p.height);
    const bits = binarizeDocumentAdaptive(imgData.data, p.width, p.height);
    binaryPages.push({
      width: p.width,
      height: p.height,
      widthPt: p.widthPt,
      heightPt: p.heightPt,
      bits,
    });
    if ((i + 1) % 3 === 0) await yieldToMainThread();
  }

  const built = await buildSymbolFontPdfFromBitmaps(binaryPages, dpi, yieldToMainThread);
  return {
    pdfBytes: built.pdfBytes,
    buildPreviewUrls: () =>
      built.reconstructedPages.map((rp) =>
        binaryBitsToPreviewDataUrl(rp.bits, rp.width, rp.height)
      ),
    outputPixels: pages[0] ? { width: pages[0].width, height: pages[0].height } : undefined,
  };
}

/**
 * Builds a crisp 2-bit (4-shade) anti-aliased grayscale PDF using optimal PNG-Predicted FlateDecode.
 */
async function buildPdf2BitGrayscale(pages: RenderedPage[]): Promise<EncodedRasterPayload> {
  const outDoc = await PDFDocument.create();
  outDoc.setProducer('PressDocumentFit');
  outDoc.setCreator('PressDocumentFit');

  const previewSources: Array<{ packed: Uint8Array; width: number; height: number }> = [];
  for (let i = 0; i < pages.length; i++) {
    previewSources.push(attach2BitGrayPage(outDoc, pages[i]));
    if ((i + 1) % 3 === 0) await yieldToMainThread();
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
 * Builds a crisp 4-bit Indexed 16-Color PDF using paper-normalized palette + PNG-Predicted FlateDecode.
 * Ideal for white-background PRDs, Mermaid diagrams, tables, and colored stamps.
 */
async function buildPdfIndexed16Color(pages: RenderedPage[]): Promise<EncodedRasterPayload> {
  const outDoc = await PDFDocument.create();
  outDoc.setProducer('PressDocumentFit');
  outDoc.setCreator('PressDocumentFit');

  const previewSources: Array<{
    palette: Uint8Array;
    packed: Uint8Array;
    width: number;
    height: number;
  }> = [];

  for (let i = 0; i < pages.length; i++) {
    previewSources.push(attachIndexed16ColorPage(outDoc, pages[i]));
    if ((i + 1) % 3 === 0) await yieldToMainThread();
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
 * Builds a Smart Per-Page Hybrid PDF for mixed B&W + color/photo packets:
 * - `'monochrome-text'` pages -> ultra-compact 2-bit Predicted Gray or 1-bit CCITT G4
 * - `'color-graphics'` pages -> crisp 4-bit 16-Color Predicted Indexed
 * - `'photo-rich'` pages -> paper-cleaned Sharpened JPEG
 */
async function buildPdfHybridSmart(
  pages: RenderedPage[],
  pageKinds: PageContentKind[],
  monoMode: '2bit' | '1bit',
  photoJpegQuality: number
): Promise<EncodedRasterPayload> {
  const outDoc = await PDFDocument.create();
  outDoc.setProducer('PressDocumentFit');
  outDoc.setCreator('PressDocumentFit');

  const previewBuilders: Array<() => string> = [];

  for (let i = 0; i < pages.length; i++) {
    const p = pages[i];
    const kind = pageKinds[i] ?? 'monochrome-text';

    if (kind === 'monochrome-text') {
      if (monoMode === '1bit') {
        const src = attach1BitPage(outDoc, p);
        previewBuilders.push(() => packed1BitToPreviewDataUrl(src.packed, src.width, src.height));
      } else {
        const src = attach2BitGrayPage(outDoc, p);
        previewBuilders.push(() => packed2BitToPreviewDataUrl(src.packed, src.width, src.height));
      }
    } else if (kind === 'color-graphics') {
      const src = attachIndexed16ColorPage(outDoc, p);
      previewBuilders.push(() =>
        indexed16ToPreviewDataUrl(src.palette, src.packed, src.width, src.height)
      );
    } else {
      const jpg = await encodeJpegPageBytes(p, photoJpegQuality, false, 0.25, 'gentle');
      const embedded = await outDoc.embedJpg(jpg);
      const page = outDoc.addPage([p.widthPt, p.heightPt]);
      page.drawImage(embedded, {
        x: 0,
        y: 0,
        width: p.widthPt,
        height: p.heightPt,
      });
      previewBuilders.push(() => uint8ToDataUrl(jpg));
    }

    if ((i + 1) % 3 === 0) await yieldToMainThread();
  }

  const pdfBytes = await outDoc.save({ useObjectStreams: true });
  return {
    pdfBytes,
    buildPreviewUrls: () => previewBuilders.map((fn) => fn()),
    outputPixels: pages[0] ? { width: pages[0].width, height: pages[0].height } : undefined,
  };
}

/**
 * Builds a paper-cleaned, sharpened JPEG PDF from rendered pages (optionally grayscale-converted).
 */
async function buildPdfSharpenedJpeg(
  pages: RenderedPage[],
  quality: number,
  grayscale: boolean,
  sharpenAmount: number,
  paperCleanStrength: 'gentle' | 'standard' = 'standard'
): Promise<{ pdfBytes: Uint8Array; pageJpegs: Uint8Array[]; outputPixels?: { width: number; height: number } }> {
  const outDoc = await PDFDocument.create();
  outDoc.setProducer('PressDocumentFit');
  outDoc.setCreator('PressDocumentFit');
  const pageJpegs: Uint8Array[] = [];

  for (const p of pages) {
    const jpg = await encodeJpegPageBytes(
      p,
      quality,
      grayscale,
      sharpenAmount,
      paperCleanStrength
    );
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

async function inflateZlibStream(compressed: Uint8Array): Promise<Uint8Array | null> {
  if (typeof DecompressionStream === 'undefined') return null;
  try {
    const safeCopy = new Uint8Array(compressed.byteLength);
    safeCopy.set(compressed);
    const ds = new DecompressionStream('deflate');
    const stream = new Blob([safeCopy]).stream().pipeThrough(ds);
    const buffer = await new Response(stream).arrayBuffer();
    return new Uint8Array(buffer);
  } catch {
    return null;
  }
}

function stripNonEssentialPdfBloat(doc: PDFDocument): void {
  try {
    doc.catalog.delete(PDFName.of('Metadata'));
    for (const page of doc.getPages()) {
      page.node.delete(PDFName.of('Thumb'));
      page.node.delete(PDFName.of('Metadata'));
    }
  } catch {
    // Ignore read-only / malformed catalog structures
  }
  doc.setProducer('PressDocumentFit');
  doc.setCreator('PressDocumentFit');
}

/**
 * Attempts lossless/vector-preserving optimization on PDFs that contain native selectable text:
 * strips non-essential XMP metadata & page thumbnails, enables object streams, and downscales/
 * recompresses heavy embedded JPEG (`/DCTDecode`) AND lossless RGB/Gray (`/FlateDecode`) image
 * XObjects in-place so vector text & lines remain infinite-resolution.
 */
async function tryVectorPreservingOptimization(
  originalBytes: Uint8Array,
  targetBytes: number
): Promise<Uint8Array | null> {
  try {
    // Pass 1: Pure structural compression (object streams + stripped XMP metadata & page thumbs)
    const cleanDoc = await PDFDocument.load(originalBytes, {
      ignoreEncryption: true,
      updateMetadata: false,
    });
    stripNonEssentialPdfBloat(cleanDoc);
    const cleanBytes = await cleanDoc.save({ useObjectStreams: true });
    if (cleanBytes.byteLength <= targetBytes) {
      return cleanBytes;
    }

    // Pass 2: Progressively downscale & recompress embedded DCTDecode & FlateDecode image XObjects
    // while leaving all vector text, fonts, and line art 100% untouched.
    const presets: Array<{ maxDim: number; quality: number }> = [
      { maxDim: 1440, quality: 0.74 },
      { maxDim: 1080, quality: 0.58 },
      { maxDim: 820, quality: 0.44 },
      { maxDim: 620, quality: 0.32 },
    ];

    for (const preset of presets) {
      const doc = await PDFDocument.load(originalBytes, {
        ignoreEncryption: true,
        updateMetadata: false,
      });
      stripNonEssentialPdfBloat(doc);
      let modified = false;

      for (const [ref, obj] of doc.context.enumerateIndirectObjects()) {
        if (!(obj instanceof PDFRawStream)) continue;
        const subtype = obj.dict.get(PDFName.of('Subtype'));
        if (subtype !== PDFName.of('Image')) continue;
        if (obj.dict.has(PDFName.of('SMask')) || obj.dict.has(PDFName.of('Mask'))) continue;
        if (obj.contents.byteLength < 10 * 1024) continue;

        const rawFilter = obj.dict.get(PDFName.of('Filter'));
        const filter =
          rawFilter instanceof PDFArray && rawFilter.size() === 1 ? rawFilter.get(0) : rawFilter;

        if (filter === PDFName.of('DCTDecode')) {
          try {
            const safeCopy = new Uint8Array(obj.contents.byteLength);
            safeCopy.set(obj.contents);
            const blob = new Blob([safeCopy], { type: 'image/jpeg' });
            const bitmap = await createImageBitmap(blob);
            const scale = Math.min(1, preset.maxDim / Math.max(bitmap.width, bitmap.height));
            const nw = Math.max(1, Math.round(bitmap.width * scale));
            const nh = Math.max(1, Math.round(bitmap.height * scale));
            const srcCanvas = document.createElement('canvas');
            srcCanvas.width = bitmap.width;
            srcCanvas.height = bitmap.height;
            const srcCtx = srcCanvas.getContext('2d');
            if (srcCtx) {
              srcCtx.drawImage(bitmap, 0, 0);
              const outCanvas =
                nw < bitmap.width || nh < bitmap.height
                  ? downsampleCanvasHighQuality(srcCanvas, nw, nh)
                  : srcCanvas;
              const newJpg = await canvasToJpegBytes(outCanvas, preset.quality);
              if (outCanvas !== srcCanvas) {
                outCanvas.width = 0;
                outCanvas.height = 0;
              }
              srcCanvas.width = 0;
              srcCanvas.height = 0;

              if (newJpg.byteLength < obj.contents.byteLength * 0.9) {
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
            // Leave any exotic DCT stream untouched
          }
        } else if (
          filter === PDFName.of('FlateDecode') &&
          !obj.dict.has(PDFName.of('DecodeParms'))
        ) {
          // Recompress large uncompressed/Flate 8-bpc RGB or Grayscale screenshots/photos
          // commonly embedded by Google Docs, Word, Figma, or Chrome Print-to-PDF.
          try {
            const colorSpace = obj.dict.get(PDFName.of('ColorSpace'));
            const isRgb = colorSpace === PDFName.of('DeviceRGB');
            const isGray = colorSpace === PDFName.of('DeviceGray');
            if (!isRgb && !isGray) continue;

            const bpcObj = obj.dict.get(PDFName.of('BitsPerComponent'));
            const wObj = obj.dict.get(PDFName.of('Width'));
            const hObj = obj.dict.get(PDFName.of('Height'));
            if (
              !(bpcObj instanceof PDFNumber) ||
              bpcObj.asNumber() !== 8 ||
              !(wObj instanceof PDFNumber) ||
              !(hObj instanceof PDFNumber)
            ) {
              continue;
            }
            const imgW = wObj.asNumber();
            const imgH = hObj.asNumber();
            if (imgW < 64 || imgH < 64 || imgW * imgH > 16_000_000) continue;

            const inflated = await inflateZlibStream(obj.contents);
            const expectedLen = imgW * imgH * (isRgb ? 3 : 1);
            if (!inflated || inflated.byteLength !== expectedLen) continue;

            const rgba = new Uint8ClampedArray(imgW * imgH * 4);
            if (isRgb) {
              for (let s = 0, d = 0; s < inflated.length; s += 3, d += 4) {
                rgba[d] = inflated[s];
                rgba[d + 1] = inflated[s + 1];
                rgba[d + 2] = inflated[s + 2];
                rgba[d + 3] = 255;
              }
            } else {
              for (let s = 0, d = 0; s < inflated.length; s++, d += 4) {
                const v = inflated[s];
                rgba[d] = v;
                rgba[d + 1] = v;
                rgba[d + 2] = v;
                rgba[d + 3] = 255;
              }
            }

            const srcCanvas = document.createElement('canvas');
            srcCanvas.width = imgW;
            srcCanvas.height = imgH;
            const srcCtx = srcCanvas.getContext('2d');
            if (!srcCtx) continue;
            srcCtx.putImageData(new ImageData(rgba, imgW, imgH), 0, 0);

            const scale = Math.min(1, preset.maxDim / Math.max(imgW, imgH));
            const nw = Math.max(1, Math.round(imgW * scale));
            const nh = Math.max(1, Math.round(imgH * scale));
            const outCanvas =
              nw < imgW || nh < imgH
                ? downsampleCanvasHighQuality(srcCanvas, nw, nh)
                : srcCanvas;
            const newJpg = await canvasToJpegBytes(outCanvas, preset.quality);
            if (outCanvas !== srcCanvas) {
              outCanvas.width = 0;
              outCanvas.height = 0;
            }
            srcCanvas.width = 0;
            srcCanvas.height = 0;

            if (newJpg.byteLength < obj.contents.byteLength * 0.9) {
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
          } catch {
            // Leave any non-standard Flate image stream untouched
          }
        }
      }

      if (!modified) break;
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
  const loadingTask = pdfjsLib.getDocument({ data: dataCopy, wasmUrl: PDFJS_WASM_URL });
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

    const previewDpi = pageCount > 8 ? 72 : 90;
    const rendered = await renderPdfPagesAtDpi(pdfDoc, previewDpi, (pageNum, total) => {
      onProgress?.(
        `Reading page ${pageNum} of ${total}…`,
        0.15 + (pageNum / total) * 0.8
      );
    });
    let originalPageDataUrls: string[];
    let pageDimensions: PageDimensions[];
    try {
      originalPageDataUrls = rendered.map((p) => p.canvas.toDataURL('image/jpeg', 0.78));
      pageDimensions = rendered.map((p) => ({
        widthPt: p.widthPt,
        heightPt: p.heightPt,
      }));
    } finally {
      releaseRenderedPages(rendered);
    }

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
  const loadingTask = pdfjsLib.getDocument({ data: dataCopy, wasmUrl: PDFJS_WASM_URL });
  const pdfDoc = await loadingTask.promise;

  try {
    const pageCount = pdfDoc.numPages;

    // 0. If original already fits under targetBytes and user wants Auto/Color, preserve original untouched
    if (
      originalBytes.byteLength <= targetBytes &&
      (colorMode === 'auto' || colorMode === 'color')
    ) {
      const rendered = await renderPdfPagesAtDpi(pdfDoc, pageCount > 12 ? 96 : 112, (pageNum, total) => {
        emitProgress(
          'finalize',
          `Preparing preview page ${pageNum} of ${total}…`,
          0.35 + (pageNum / total) * 0.6
        );
      });
      const previewUrls = rendered.map((p) => p.canvas.toDataURL('image/jpeg', 0.9));
      releaseRenderedPages(rendered);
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
        const vecTask = pdfjsLib.getDocument({
          data: vectorPdf.slice(),
          wasmUrl: PDFJS_WASM_URL,
        });
        const vecDoc = await vecTask.promise;
        try {
          const rendered = await renderPdfPagesAtDpi(vecDoc, pageCount > 12 ? 96 : 118, (pageNum, total) => {
            emitProgress(
              'finalize',
              `Rendering vector preview ${pageNum} of ${total}…`,
              0.68 + (pageNum / total) * 0.28
            );
          });
          const previewUrls = rendered.map((p) => p.canvas.toDataURL('image/png'));
          releaseRenderedPages(rendered);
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

    const kbPerPage = targetBytes / 1024 / Math.max(1, pageCount);

    // Master high-res render + bounded LRU multi-step mipmap cache:
    // Renders pages through pdf.js ONCE at a memory-safe masterDpi, then downscales lower
    // DPI probes in milliseconds while keeping at most 2 derived DPI sets resident in GPU RAM.
    const pageCache = new Map<number, RenderedPage[]>();
    const masterDpi = chooseMasterRenderDpi(pageCount, targetBytes, colorMode, priority);

    const cacheDerivedPages = (dpi: number, pages: RenderedPage[]) => {
      pageCache.set(dpi, pages);
      // Keep masterDpi + at most 2 most recent derived DPI entries to prevent OOM on long PDFs
      if (pageCache.size > 3) {
        for (const [cachedDpi, cachedPages] of pageCache.entries()) {
          if (cachedDpi === masterDpi || cachedDpi === dpi) continue;
          releaseRenderedPages(cachedPages);
          pageCache.delete(cachedDpi);
          if (pageCache.size <= 3) break;
        }
      }
    };

    let masterPages: RenderedPage[] | null = null;
    const ensureMasterPages = async (): Promise<RenderedPage[]> => {
      if (masterPages) return masterPages;
      emitProgress(
        'render',
        `Rendering ${pageCount} ${pageCount === 1 ? 'page' : 'pages'} at ${masterDpi} DPI master…`,
        0.1,
        { currentDpi: masterDpi }
      );
      masterPages = await renderPdfPagesAtDpi(pdfDoc, masterDpi, (pageNum, total) => {
        emitProgress(
          'render',
          `Rendering master page ${pageNum}/${total}…`,
          0.1 + (pageNum / total) * 0.16,
          { currentDpi: masterDpi }
        );
      });
      pageCache.set(masterDpi, masterPages);
      return masterPages;
    };

    const getPagesAtDpi = async (dpi: number): Promise<RenderedPage[]> => {
      const cached = pageCache.get(dpi);
      if (cached) {
        // Refresh LRU position
        pageCache.delete(dpi);
        pageCache.set(dpi, cached);
        return cached;
      }

      const master = await ensureMasterPages();
      if (dpi === masterDpi) return master;

      if (dpi < masterDpi) {
        const downscaled = downsampleRenderedPages(master, dpi);
        cacheDerivedPages(dpi, downscaled);
        await yieldToMainThread();
        return downscaled;
      }

      // Only invoke pdf.js again if a clean document can fit at ultra-high DPI (> masterDpi)
      emitProgress(
        'solve',
        `Rendering ultra-sharp ${dpi} DPI master…`,
        Math.min(0.84, highWaterRatio + 0.04),
        { currentDpi: dpi }
      );
      const hiRes = await renderPdfPagesAtDpi(pdfDoc, dpi);
      cacheDerivedPages(dpi, hiRes);
      return hiRes;
    };

    const classifyAllPages = async (): Promise<PageContentKind[]> => {
      const master = await ensureMasterPages();
      const kinds: PageContentKind[] = [];
      for (let i = 0; i < master.length; i++) {
        const p = master[i];
        const ctx = p.canvas.getContext('2d', { willReadFrequently: true });
        if (!ctx) {
          kinds.push('monochrome-text');
        } else {
          const imgData = ctx.getImageData(0, 0, p.width, p.height);
          kinds.push(classifyPageContent(imgData.data, p.width, p.height).kind);
        }
        if ((i + 1) % 4 === 0) await yieldToMainThread();
      }
      return kinds;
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
        Math.min(0.92, 0.28 + ratio * 0.62),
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

    try {
      const runDiscreteCodec = async (opts: {
        codec: OutputCodec;
        codecLabel: string;
        logLabel: string;
        builder: (pages: RenderedPage[], dpi: number) => Promise<EncodedRasterPayload>;
        minDpi?: number;
        maxDpi?: number;
      }): Promise<FinalCandidate | null> => {
        const { codec, codecLabel, logLabel, builder, minDpi, maxDpi } = opts;
        const baseLadder =
          maxDpi !== undefined
            ? DISCRETE_DPI_LADDER.filter((d) => d <= maxDpi)
            : DISCRETE_DPI_LADDER;

        // Fast 1-pass floor check when caller requires a minimum readable DPI
        if (minDpi !== undefined) {
          const eligibleLadder = baseLadder.filter((d) => d >= minDpi);
          const floorDpi = eligibleLadder[eligibleLadder.length - 1];
          if (floorDpi === undefined) return null;

          const floorPages = await getPagesAtDpi(floorDpi);
          const floorBuilt = await builder(floorPages, floorDpi);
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
                const built = await builder(pages, dpi);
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
          dpiLadder: baseLadder,
          codecLabel: logLabel,
          encodeAtDpi: async (dpi) => {
            const pages = await getPagesAtDpi(dpi);
            const built = await builder(pages, dpi);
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
          builder: (pages) => buildPdf1BitCrisp(pages),
          minDpi,
        });

      const runSymbolFont = async (
        minDpi?: number,
        maxDpi?: number
      ): Promise<FinalCandidate | null> => {
        // Symbol-dictionary compression works best at >= 96 DPI where letters stay cleanly separated;
        // below ~96 DPI touching characters inflate the residual layer, making size non-monotonic.
        const ladder = DISCRETE_DPI_LADDER.filter(
          (d) =>
            (maxDpi === undefined || d <= maxDpi) &&
            (minDpi === undefined || d >= minDpi)
        );
        if (ladder.length === 0) return null;

        const outcome = await solveHighestFittingDpi<EncodedRasterPayload>({
          targetBytes,
          dpiLadder: ladder,
          codecLabel: 'Symbol Font',
          encodeAtDpi: async (dpi) => {
            const pages = await getPagesAtDpi(dpi);
            const built = await buildPdfSymbolFont(pages, dpi);
            return { bytes: built.pdfBytes.byteLength, payload: built };
          },
          onPass: appendPass,
        });

        if (!outcome.hitTarget) return null;
        return {
          codec: 'symbol-font-1bit',
          codecLabel: 'Crisp Symbol Font (1-Bit)',
          dpi: outcome.best.dpi,
          quality: 1,
          pdfBytes: outcome.best.payload.pdfBytes,
          byteLength: outcome.best.bytes,
          hitTarget: true,
          outputPixels: outcome.best.payload.outputPixels,
          buildPreviews: async () => outcome.best.payload.buildPreviewUrls(),
        };
      };

      /**
       * Selects the highest-resolution 1-bit representation: uses CCITT Group 4 when it already
       * achieves crisp >= 114 DPI, and automatically upgrades to shared Symbol Dictionary Type 3
       * fonts on dense multi-page documents where plain CCITT G4 drops below 114 DPI.
       */
      const runBest1Bit = async (): Promise<FinalCandidate> => {
        const g4 = (await run1BitCcitt())!;
        if (pageCount >= 2 && (!g4.hitTarget || g4.dpi < 114)) {
          const minUpgradeDpi = g4.hitTarget ? Math.max(96, g4.dpi + 16) : 84;
          const capDpi = Math.min(masterDpi, Math.max(156, g4.dpi * 2 + 24));
          const sym = await runSymbolFont(minUpgradeDpi, capDpi);
          if (sym && sym.hitTarget && (!g4.hitTarget || sym.dpi > g4.dpi)) {
            return sym;
          }
        }
        return g4;
      };

      const run2BitGray = async (minDpi?: number): Promise<FinalCandidate | null> =>
        runDiscreteCodec({
          codec: 'flate-2bit-gray',
          codecLabel: '2-Bit Predicted Grayscale',
          logLabel: '2-bit Gray',
          builder: buildPdf2BitGrayscale,
          minDpi,
        });

      const runIndexed16Color = async (minDpi?: number): Promise<FinalCandidate | null> =>
        runDiscreteCodec({
          codec: 'indexed-16-color',
          codecLabel: '16-Color Predicted Indexed',
          logLabel: '16-Color',
          builder: buildPdfIndexed16Color,
          minDpi,
        });

      const runHybridSmart = async (
        pageKinds: PageContentKind[],
        monoMode: '2bit' | '1bit',
        photoJpegQuality: number,
        minDpi?: number
      ): Promise<FinalCandidate | null> =>
        runDiscreteCodec({
          codec: 'hybrid-smart',
          codecLabel:
            monoMode === '2bit'
              ? 'Smart Hybrid (2-Bit + Color)'
              : 'Smart Hybrid (1-Bit + Color)',
          logLabel: monoMode === '2bit' ? 'Hybrid 2-bit' : 'Hybrid 1-bit',
          builder: (pages) =>
            buildPdfHybridSmart(pages, pageKinds, monoMode, photoJpegQuality),
          minDpi,
        });

      const runSharpenedJpeg = async (grayscale: boolean): Promise<FinalCandidate> => {
        const sharpenAmount = priority === 'smooth-photos' ? 0.15 : 0.42;
        const paperCleanStrength = priority === 'smooth-photos' ? 'gentle' : 'standard';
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
            const built = await buildPdfSharpenedJpeg(
              pages,
              quality,
              grayscale,
              sharpenAmount,
              paperCleanStrength
            );
            return { bytes: built.pdfBytes.byteLength, payload: built };
          },
          onPass: appendPass,
        });
        return {
          codec: 'sharpened-jpeg',
          codecLabel: grayscale ? 'Clean Sharpened Gray JPEG' : 'Clean Sharpened Color JPEG',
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

      if (colorMode === 'crisp-bw') {
        chosen = await runBest1Bit();
      } else if (colorMode === 'grayscale') {
        if (priority === 'smooth-photos') {
          chosen = await runSharpenedJpeg(true);
        } else {
          const gray2Bit = await run2BitGray(104);
          if (gray2Bit) {
            chosen = gray2Bit;
          } else {
            const grayJpeg = await runSharpenedJpeg(true);
            if (grayJpeg.hitTarget && grayJpeg.dpi >= 80) {
              chosen = grayJpeg;
            } else {
              const fullGray2Bit = (await run2BitGray())!;
              chosen =
                grayJpeg.hitTarget &&
                (!fullGray2Bit.hitTarget || grayJpeg.dpi > fullGray2Bit.dpi + 12)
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
          // If Color JPEG drops below 104 DPI (text starts blurring), probe 16-Color Predicted Indexed above JPEG DPI
          if (!jpegCandidate.hitTarget || jpegCandidate.dpi < 104) {
            const indexedCandidate = await runIndexed16Color(
              jpegCandidate.hitTarget ? jpegCandidate.dpi + 8 : undefined
            );
            chosen =
              indexedCandidate && indexedCandidate.hitTarget ? indexedCandidate : jpegCandidate;
          } else {
            chosen = jpegCandidate;
          }
        }
      } else {
        // 'auto' — Content-Aware Best Clarity Mode:
        // Classifies every page once to pick the highest-sharpness codec per document type
        // (and per-page Smart Hybrid on mixed B&W + color/photo packets!).
        const pageKinds = await classifyAllPages();
        const monoCount = pageKinds.filter((k) => k === 'monochrome-text').length;
        const photoCount = pageKinds.filter((k) => k === 'photo-rich').length;
        const colorGraphicsCount = pageKinds.filter((k) => k === 'color-graphics').length;
        const isMixedPacket =
          pageCount >= 2 && monoCount > 0 && (photoCount > 0 || colorGraphicsCount > 0);
        const isAllMonochrome = monoCount === pageCount;
        const isMostlyPhotos = photoCount >= Math.ceil(pageCount * 0.5);

        if (priority === 'smooth-photos' || (isMostlyPhotos && kbPerPage >= 24)) {
          const jpegCandidate = await runSharpenedJpeg(false);
          if (jpegCandidate.hitTarget && jpegCandidate.dpi >= 64) {
            chosen = jpegCandidate;
          } else {
            const indexedCandidate = await runIndexed16Color(
              jpegCandidate.hitTarget ? jpegCandidate.dpi + 12 : 80
            );
            chosen = indexedCandidate ?? jpegCandidate;
          }
        } else if (isMixedPacket) {
          // Mixed B&W + Color/Photo packet: save massive bytes on text pages so color pages stay sharp!
          if (kbPerPage < 20) {
            // Ultra-tight multi-page budget (e.g. 16 pages into 200 KB): try Hybrid 1-Bit first;
            // if plain Hybrid drops below 96 DPI, upgrade to high-DPI Symbol Font / 1-Bit for razor-sharp text.
            const hybrid1Bit = await runHybridSmart(pageKinds, '1bit', 0.5, 96);
            chosen = hybrid1Bit ?? (await runBest1Bit());
          } else {
            const hybrid2Bit = await runHybridSmart(pageKinds, '2bit', 0.62, 104);
            if (hybrid2Bit && hybrid2Bit.dpi >= 120) {
              chosen = hybrid2Bit;
            } else {
              const hybrid1Bit = await runHybridSmart(
                pageKinds,
                '1bit',
                0.52,
                hybrid2Bit ? hybrid2Bit.dpi + 28 : 96
              );
              if (hybrid1Bit) {
                chosen = hybrid1Bit;
              } else if (hybrid2Bit) {
                chosen = hybrid2Bit;
              } else {
                const gray2Bit = await run2BitGray(104);
                chosen = gray2Bit ?? (await runBest1Bit());
              }
            }
          }
        } else if (isAllMonochrome) {
          // Pure B&W text/table documents look far sharper in PNG-Predicted 2-Bit Grayscale
          // (up to 300 DPI, zero JPEG halos) or Symbol Font / CCITT G4 when tight budgets demand higher DPI.
          const gray2Bit = await run2BitGray(104);
          if (gray2Bit && gray2Bit.dpi >= 120) {
            chosen = gray2Bit;
          } else if (gray2Bit) {
            const g4Better = await run1BitCcitt(gray2Bit.dpi + 36);
            chosen = g4Better ?? gray2Bit;
          } else {
            chosen = await runBest1Bit();
          }
        } else if (kbPerPage >= 85) {
          const jpegCandidate = await runSharpenedJpeg(false);
          if (jpegCandidate.hitTarget && jpegCandidate.dpi >= 132) {
            chosen = jpegCandidate;
          } else {
            const indexedCandidate = await runIndexed16Color(
              jpegCandidate.hitTarget ? jpegCandidate.dpi + 8 : 96
            );
            chosen = indexedCandidate ?? jpegCandidate;
          }
        } else if (kbPerPage >= 30) {
          // Medium budget with color graphics/stamps: PNG-Predicted 16-Color Indexed keeps diagrams razor-sharp
          const indexedCandidate = await runIndexed16Color(112);
          if (indexedCandidate) {
            chosen = indexedCandidate;
          } else {
            const gray2Bit = await run2BitGray(112);
            if (gray2Bit && gray2Bit.dpi >= 120) {
              chosen = gray2Bit;
            } else if (gray2Bit) {
              const g4Better = await run1BitCcitt(gray2Bit.dpi + 32);
              chosen = g4Better ?? gray2Bit;
            } else {
              chosen = await runBest1Bit();
            }
          }
        } else {
          const gray2Bit = await run2BitGray(104);
          if (gray2Bit && gray2Bit.dpi >= 120) {
            chosen = gray2Bit;
          } else if (gray2Bit) {
            const g4Better = await run1BitCcitt(gray2Bit.dpi + 44);
            chosen = g4Better ?? gray2Bit;
          } else {
            chosen = await runBest1Bit();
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
      } else if (
        chosen.dpi < 85 &&
        colorMode !== 'crisp-bw' &&
        chosen.codec !== 'ccitt-g4-1bit' &&
        chosen.codec !== 'symbol-font-1bit'
      ) {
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
      // Release intermediate offscreen canvas GPU buffers promptly
      for (const pages of pageCache.values()) {
        releaseRenderedPages(pages);
      }
      pageCache.clear();
    }
  } finally {
    await cleanupPdfDocument(loadingTask, pdfDoc);
  }
}

