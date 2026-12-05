import * as pdfjsLib from 'pdfjs-dist/legacy/build/pdf.mjs';
import pdfWorkerUrl from 'pdfjs-dist/legacy/build/pdf.worker.min.mjs?url';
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
  hasNonWhiteMrcBackground,
  pack1BitDeviceGray,
  pack2BitDeviceGray,
  prepareMrcColorLayers,
  quantizeIndexed16Color,
  quantizeIndexedDocumentColor,
  reversePngPredictor,
  smoothChromaForColorJpeg,
  type PageContentClassification,
  type PageContentKind,
} from './ccittG4';
import {
  chooseMasterRenderDpi,
  computeNormalizedRenderTarget,
  DISCRETE_DPI_LADDER,
  enhanceScanPixels,
  getInspectPreviewConfig,
  solveHighestFittingDpi,
  solveTargetCompression,
} from './compressionSolver';
import {
  compressFlateBytes,
  deduplicatePdfStreams,
  decodeFlateStreamBytes,
  pruneUnreferencedPdfObjects,
  recompressFlateStreams,
  resolveFlateImageChannels,
  stripNonEssentialPdfBloat,
} from './pdfOptimizer';
import {
  buildSymbolFontPdfFromBitmaps,
  type BinaryPageInput,
} from './symbolFontCodec';

pdfjsLib.GlobalWorkerOptions.workerSrc = pdfWorkerUrl;

const RAW_BASE_URL =
  typeof import.meta !== 'undefined' && import.meta.env?.BASE_URL
    ? import.meta.env.BASE_URL
    : '/';

const PDFJS_WASM_URL =
  typeof document !== 'undefined'
    ? new URL(`${RAW_BASE_URL}pdfjs-wasm/`, document.baseURI).href
    : `${RAW_BASE_URL}pdfjs-wasm/`;

interface RenderedPage {
  canvas: HTMLCanvasElement;
  width: number;
  height: number;
  widthPt: number;
  heightPt: number;
  pixelHash?: string;
  complexityScore?: number;
}

interface EncodedRasterPayload {
  pdfBytes: Uint8Array;
  buildPreviewUrls: () => string[] | Promise<string[]>;
  outputPixels?: { width: number; height: number };
  aborted?: boolean;
  estimatedBytes?: number;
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

function indexedPaletteToPreviewDataUrl(
  palette: Uint8Array,
  packed: Uint8Array,
  width: number,
  height: number,
  bpc: 4 | 8 = 4
): string {
  const rgba = new Uint8ClampedArray(width * height * 4);
  if (bpc === 4) {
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
  } else {
    for (let y = 0; y < height; y++) {
      const srcRow = y * width;
      const dstRow = y * width;
      for (let x = 0; x < width; x++) {
        const idx = packed[srcRow + x];
        const p = (dstRow + x) * 4;
        rgba[p] = palette[idx * 3];
        rgba[p + 1] = palette[idx * 3 + 1];
        rgba[p + 2] = palette[idx * 3 + 2];
        rgba[p + 3] = 255;
      }
    }
  }
  return pixelsToPreviewDataUrl(rgba, width, height);
}

async function mrcLayersToPreviewDataUrl(
  bgJpg: Uint8Array,
  maskBits: Uint8Array,
  width: number,
  height: number
): Promise<string> {
  const c = document.createElement('canvas');
  c.width = width;
  c.height = height;
  const ctx = c.getContext('2d', { willReadFrequently: true });
  if (!ctx) return '';

  ctx.fillStyle = '#FFFFFF';
  ctx.fillRect(0, 0, width, height);

  try {
    const safeCopy = new Uint8Array(bgJpg.byteLength);
    safeCopy.set(bgJpg);
    const blob = new Blob([safeCopy], { type: 'image/jpeg' });
    const bitmap = await createImageBitmap(blob);
    ctx.imageSmoothingEnabled = true;
    ctx.imageSmoothingQuality = 'high';
    ctx.drawImage(bitmap, 0, 0, width, height);
    bitmap.close();
  } catch {
    // Fallback leaves white background if bitmap decoding is unavailable
  }

  const imgData = ctx.getImageData(0, 0, width, height);
  const d = imgData.data;
  for (let i = 0; i < maskBits.length; i++) {
    if (maskBits[i] === 1) {
      const p = i * 4;
      d[p] = 10;
      d[p + 1] = 10;
      d[p + 2] = 12;
      d[p + 3] = 255;
    }
  }
  ctx.putImageData(imgData, 0, 0);
  const url = c.toDataURL('image/png');
  c.width = 0;
  c.height = 0;
  return url;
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
    try {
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
    } finally {
      if (typeof page.cleanup === 'function') {
        page.cleanup();
      }
    }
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

function getPagePixelSignature(p: RenderedPage, rgba?: Uint8ClampedArray): string {
  if (p.pixelHash) return `${p.width}x${p.height}:${p.pixelHash}`;
  let data = rgba;
  if (!data) {
    const ctx = p.canvas.getContext('2d', { willReadFrequently: true });
    if (!ctx) return `${p.width}x${p.height}:unique_${Math.random()}`;
    data = ctx.getImageData(0, 0, p.width, p.height).data;
  }
  let h1 = 0x811c9dc5;
  let h2 = 0x01000193;
  for (let i = 0; i < data.length; i++) {
    const b = data[i];
    h1 ^= b;
    h1 = Math.imul(h1, 0x01000193) >>> 0;
    h2 ^= (b + (i & 255)) & 0xff;
    h2 = Math.imul(h2, 0x85ebca6b) >>> 0;
  }
  p.pixelHash = `${h1.toString(16)}_${h2.toString(16)}`;
  return `${p.width}x${p.height}:${p.pixelHash}`;
}

function getSharedContentStreamRef(
  outDoc: PDFDocument,
  cache: Map<string, ReturnType<PDFDocument['context']['register']>>,
  key: string,
  operatorText: string
) {
  const existing = cache.get(key);
  if (existing) return existing;
  const stream =
    operatorText.length < 72
      ? outDoc.context.stream(operatorText)
      : outDoc.context.flateStream(operatorText);
  const ref = outDoc.context.register(stream);
  cache.set(key, ref);
  return ref;
}

function formatPtShort(n: number): string {
  const s = n.toFixed(2);
  return s.replace(/\.?0+$/, '') || '0';
}

function attachImageXObjectPage(
  outDoc: PDFDocument,
  imgRef: ReturnType<PDFDocument['context']['register']>,
  widthPt: number,
  heightPt: number,
  contentCache?: Map<string, ReturnType<PDFDocument['context']['register']>>
) {
  const page = outDoc.addPage([widthPt, heightPt]);
  page.node.set(
    PDFName.of('Resources'),
    outDoc.context.obj({ XObject: { Im0: imgRef } })
  );
  const wStr = formatPtShort(widthPt);
  const hStr = formatPtShort(heightPt);
  const ops = `${wStr} 0 0 ${hStr} 0 0 cm /Im0 Do`;
  const contentRef = contentCache
    ? getSharedContentStreamRef(outDoc, contentCache, `single:${wStr}x${hStr}`, ops)
    : outDoc.context.register(outDoc.context.stream(ops));
  page.node.set(PDFName.of('Contents'), contentRef);
}

/**
 * Builds the smallest spec-compliant PDF `/FlateDecode` image XObject by comparing:
 * 1. Raw packed scanlines with `/FlateDecode`
 * 2. RFC 2083 PNG Optimal Row Predicted scanlines (`/DecodeParms << /Predictor 15 ... >>`)
 *
 * Guarantees output size is ALWAYS `<=` raw Flate, maximizing achievable DPI under strict caps.
 */
async function createOptimalFlateImageStreamAsync(
  outDoc: PDFDocument,
  packed: Uint8Array,
  width: number,
  height: number,
  bpc: 1 | 2 | 4 | 8,
  colorSpace: PDFName | PDFArray
) {
  const rowBytes = Math.ceil((width * bpc) / 8);
  const predicted = applyPngOptimalPredictor(packed, rowBytes, height);

  const [rawFlateBytes, predFlateBytes] = await Promise.all([
    compressFlateBytes(outDoc, packed),
    compressFlateBytes(outDoc, predicted),
  ]);

  if (predFlateBytes.byteLength + 45 < rawFlateBytes.byteLength) {
    const decodeParms = PDFDict.withContext(outDoc.context);
    decodeParms.set(PDFName.of('Predictor'), PDFNumber.of(15));
    decodeParms.set(PDFName.of('Colors'), PDFNumber.of(1));
    decodeParms.set(PDFName.of('BitsPerComponent'), PDFNumber.of(bpc));
    decodeParms.set(PDFName.of('Columns'), PDFNumber.of(width));

    return outDoc.context.stream(predFlateBytes, {
      Type: PDFName.of('XObject'),
      Subtype: PDFName.of('Image'),
      Width: width,
      Height: height,
      ColorSpace: colorSpace,
      BitsPerComponent: bpc,
      Filter: PDFName.of('FlateDecode'),
      DecodeParms: decodeParms,
      Interpolate: PDFBool.True,
    });
  }

  return outDoc.context.stream(rawFlateBytes, {
    Type: PDFName.of('XObject'),
    Subtype: PDFName.of('Image'),
    Width: width,
    Height: height,
    ColorSpace: colorSpace,
    BitsPerComponent: bpc,
    Filter: PDFName.of('FlateDecode'),
    Interpolate: PDFBool.True,
  });
}

function createIndexedColorSpace(
  outDoc: PDFDocument,
  palette: Uint8Array,
  colorCount: number
): PDFArray {
  const hexPalette = PDFHexString.of(
    Array.from(palette)
      .map((b) => b.toString(16).padStart(2, '0'))
      .join('')
  );
  const colorSpace = PDFArray.withContext(outDoc.context);
  colorSpace.push(PDFName.of('Indexed'));
  colorSpace.push(PDFName.of('DeviceRGB'));
  colorSpace.push(PDFNumber.of(Math.max(0, colorCount - 1)));
  colorSpace.push(hexPalette);
  return colorSpace;
}

async function create1BitStreamAndSourceAsync(
  outDoc: PDFDocument,
  p: RenderedPage,
  rgba: Uint8ClampedArray
): Promise<{
  stream: ReturnType<PDFDocument['context']['stream']>;
  packed: Uint8Array;
  width: number;
  height: number;
}> {
  const bits = binarizeDocumentAdaptive(rgba, p.width, p.height);
  const g4Bytes = encodeCcittGroup4(bits, p.width, p.height);
  const flateRaw = pack1BitDeviceGray(bits, p.width, p.height);

  let bestFlateStream: Awaited<ReturnType<typeof createOptimalFlateImageStreamAsync>> | null = null;
  if (g4Bytes.byteLength > flateRaw.byteLength * 0.25) {
    bestFlateStream = await createOptimalFlateImageStreamAsync(
      outDoc,
      flateRaw,
      p.width,
      p.height,
      1,
      PDFName.of('DeviceGray')
    );
  }

  let stream: ReturnType<PDFDocument['context']['stream']>;
  if (!bestFlateStream || g4Bytes.byteLength <= bestFlateStream.getContentsSize()) {
    const decodeParms = PDFDict.withContext(outDoc.context);
    decodeParms.set(PDFName.of('K'), PDFNumber.of(-1));
    decodeParms.set(PDFName.of('Columns'), PDFNumber.of(p.width));
    decodeParms.set(PDFName.of('Rows'), PDFNumber.of(p.height));
    decodeParms.set(PDFName.of('BlackIs1'), PDFBool.False);

    stream = outDoc.context.stream(g4Bytes, {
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
  } else {
    stream = bestFlateStream;
  }

  return { stream, packed: flateRaw, width: p.width, height: p.height };
}

interface MrcEncodedMaskPayload {
  kind: 'ccitt' | 'flate-raw' | 'flate-pred';
  bytes: Uint8Array;
}

function build1BitMaskStreamFromPayload(
  outDoc: PDFDocument,
  payload: MrcEncodedMaskPayload,
  width: number,
  height: number
) {
  const decodeArr = PDFArray.withContext(outDoc.context);
  decodeArr.push(PDFNumber.of(0));
  decodeArr.push(PDFNumber.of(1));

  if (payload.kind === 'ccitt') {
    const decodeParms = PDFDict.withContext(outDoc.context);
    decodeParms.set(PDFName.of('K'), PDFNumber.of(-1));
    decodeParms.set(PDFName.of('Columns'), PDFNumber.of(width));
    decodeParms.set(PDFName.of('Rows'), PDFNumber.of(height));
    decodeParms.set(PDFName.of('BlackIs1'), PDFBool.False);
    return outDoc.context.stream(payload.bytes, {
      Type: PDFName.of('XObject'),
      Subtype: PDFName.of('Image'),
      Width: width,
      Height: height,
      ImageMask: PDFBool.True,
      BitsPerComponent: 1,
      Decode: decodeArr,
      Filter: PDFName.of('CCITTFaxDecode'),
      DecodeParms: decodeParms,
    });
  }

  if (payload.kind === 'flate-pred') {
    const decodeParms = PDFDict.withContext(outDoc.context);
    decodeParms.set(PDFName.of('Predictor'), PDFNumber.of(15));
    decodeParms.set(PDFName.of('Colors'), PDFNumber.of(1));
    decodeParms.set(PDFName.of('BitsPerComponent'), PDFNumber.of(1));
    decodeParms.set(PDFName.of('Columns'), PDFNumber.of(width));
    return outDoc.context.stream(payload.bytes, {
      Type: PDFName.of('XObject'),
      Subtype: PDFName.of('Image'),
      Width: width,
      Height: height,
      ImageMask: PDFBool.True,
      BitsPerComponent: 1,
      Decode: decodeArr,
      Filter: PDFName.of('FlateDecode'),
      DecodeParms: decodeParms,
    });
  }

  return outDoc.context.stream(payload.bytes, {
    Type: PDFName.of('XObject'),
    Subtype: PDFName.of('Image'),
    Width: width,
    Height: height,
    ImageMask: PDFBool.True,
    BitsPerComponent: 1,
    Decode: decodeArr,
    Filter: PDFName.of('FlateDecode'),
  });
}

async function createOptimal1BitImageMaskStreamAsync(
  outDoc: PDFDocument,
  bits: Uint8Array,
  width: number,
  height: number,
  prepared?: MrcPreparedPageLayer
) {
  if (prepared?.encodedMask) {
    return build1BitMaskStreamFromPayload(outDoc, prepared.encodedMask, width, height);
  }

  const g4Bytes = encodeCcittGroup4(bits, width, height);
  const flateRaw = pack1BitDeviceGray(bits, width, height);

  let bestFlatePayload: MrcEncodedMaskPayload | null = null;
  if (g4Bytes.byteLength > flateRaw.byteLength * 0.25) {
    const rowBytes = Math.ceil(width / 8);
    const predicted = applyPngOptimalPredictor(flateRaw, rowBytes, height);
    const [rawFlateBytes, predFlateBytes] = await Promise.all([
      compressFlateBytes(outDoc, flateRaw),
      compressFlateBytes(outDoc, predicted),
    ]);

    bestFlatePayload =
      predFlateBytes.byteLength + 45 < rawFlateBytes.byteLength
        ? { kind: 'flate-pred', bytes: predFlateBytes }
        : { kind: 'flate-raw', bytes: rawFlateBytes };
  }

  const winner: MrcEncodedMaskPayload =
    !bestFlatePayload || g4Bytes.byteLength <= bestFlatePayload.bytes.byteLength
      ? { kind: 'ccitt', bytes: g4Bytes }
      : bestFlatePayload;

  if (prepared) {
    prepared.encodedMask = winner;
  }
  return build1BitMaskStreamFromPayload(outDoc, winner, width, height);
}

interface MrcPreparedPageLayer {
  maskBits: Uint8Array;
  maskInkCount: number;
  bgRgba: Uint8ClampedArray;
  hasBg: boolean;
  encodedMask?: MrcEncodedMaskPayload;
  smallBgCache?: Map<string, ImageData>;
}

interface MrcCacheEntry {
  mode: 'jpeg' | 'mask-only' | 'mrc';
  bgRef?: ReturnType<PDFDocument['context']['register']>;
  maskRef?: ReturnType<PDFDocument['context']['register']>;
  streamBytes: number;
  previewFn: () => Promise<string>;
}

async function attachMrcColorPage(
  outDoc: PDFDocument,
  p: RenderedPage,
  bgQuality: number,
  mrcCache?: Map<string, MrcCacheEntry>,
  contentCache?: Map<string, ReturnType<PDFDocument['context']['register']>>,
  preparedCache?: Map<string, MrcPreparedPageLayer>,
  overrideBgScale?: number
): Promise<{ streamBytes: number; previewFn: () => Promise<string> }> {
  const sig = getPagePixelSignature(p);
  const cached = mrcCache?.get(sig);
  if (cached) {
    const wStr = formatPtShort(p.widthPt);
    const hStr = formatPtShort(p.heightPt);
    const page = outDoc.addPage([p.widthPt, p.heightPt]);
    if (cached.mode === 'jpeg' || cached.mode === 'mask-only') {
      const ref = cached.bgRef ?? cached.maskRef!;
      page.node.set(PDFName.of('Resources'), outDoc.context.obj({ XObject: { Im0: ref } }));
      const ops =
        cached.mode === 'mask-only'
          ? `0.04 0.04 0.05 rg ${wStr} 0 0 ${hStr} 0 0 cm /Im0 Do`
          : `${wStr} 0 0 ${hStr} 0 0 cm /Im0 Do`;
      const contentRef = contentCache
        ? getSharedContentStreamRef(outDoc, contentCache, `${cached.mode}:${wStr}x${hStr}`, ops)
        : outDoc.context.register(outDoc.context.stream(ops));
      page.node.set(PDFName.of('Contents'), contentRef);
    } else {
      page.node.set(
        PDFName.of('Resources'),
        outDoc.context.obj({
          XObject: {
            ImBg: cached.bgRef!,
            ImMask: cached.maskRef!,
          },
        })
      );
      const ops =
        `${wStr} 0 0 ${hStr} 0 0 cm /ImBg Do\n` +
        `0.04 0.04 0.05 rg\n` +
        `${wStr} 0 0 ${hStr} 0 0 cm /ImMask Do`;
      const contentRef = contentCache
        ? getSharedContentStreamRef(outDoc, contentCache, `mrc:${wStr}x${hStr}`, ops)
        : outDoc.context.register(outDoc.context.stream(ops));
      page.node.set(PDFName.of('Contents'), contentRef);
    }
    return { streamBytes: 0, previewFn: cached.previewFn };
  }

  const total = p.width * p.height;
  let prepared = preparedCache?.get(sig);
  if (!prepared) {
    const ctx = p.canvas.getContext('2d', { willReadFrequently: true });
    if (!ctx) throw new Error('Canvas 2D context unavailable.');
    const imgData = ctx.getImageData(0, 0, p.width, p.height);
    const { maskBits, maskInkCount, bgRgba } = prepareMrcColorLayers(
      imgData.data,
      p.width,
      p.height
    );
    const hasBg =
      maskInkCount >= total * 0.0015 && hasNonWhiteMrcBackground(bgRgba, p.width, p.height);
    prepared = { maskBits, maskInkCount, bgRgba, hasBg };
    preparedCache?.set(sig, prepared);
  }
  const { maskBits, maskInkCount, bgRgba, hasBg } = prepared;

  // If the page has almost zero crisp dark text on light paper (e.g. full-bleed photo),
  // skip the 1-bit mask layer and encode cleanly as a single high-clarity JPEG page.
  if (maskInkCount < total * 0.0015) {
    const photoQ =
      bgQuality <= 0.42
        ? Math.max(0.18, bgQuality + 0.04)
        : Math.min(0.84, bgQuality + 0.08);
    const jpg = await encodeJpegPageBytes(p, photoQ, false, 0.22, 'gentle');
    const embedded = await outDoc.embedJpg(jpg);
    attachImageXObjectPage(outDoc, embedded.ref, p.widthPt, p.heightPt, contentCache);
    let cachedUrl: string | null = null;
    const previewFn = async () => {
      if (cachedUrl === null) cachedUrl = uint8ToDataUrl(jpg);
      return cachedUrl;
    };
    mrcCache?.set(sig, {
      mode: 'jpeg',
      bgRef: embedded.ref,
      streamBytes: jpg.byteLength,
      previewFn,
    });
    return { streamBytes: jpg.byteLength, previewFn };
  }

  const maskStream = await createOptimal1BitImageMaskStreamAsync(
    outDoc,
    maskBits,
    p.width,
    p.height,
    prepared
  );
  const maskSize = maskStream.getContentsSize();
  const maskRef = outDoc.context.register(maskStream);

  // If the inpainted background has zero meaningful non-white content, omit ImBg cleanly
  if (!hasBg) {
    const wStr = formatPtShort(p.widthPt);
    const hStr = formatPtShort(p.heightPt);
    const page = outDoc.addPage([p.widthPt, p.heightPt]);
    page.node.set(PDFName.of('Resources'), outDoc.context.obj({ XObject: { Im0: maskRef } }));
    const ops = `0.04 0.04 0.05 rg ${wStr} 0 0 ${hStr} 0 0 cm /Im0 Do`;
    const contentRef = contentCache
      ? getSharedContentStreamRef(outDoc, contentCache, `mask-only:${wStr}x${hStr}`, ops)
      : outDoc.context.register(outDoc.context.stream(ops));
    page.node.set(PDFName.of('Contents'), contentRef);
    let cachedUrl: string | null = null;
    const previewFn = async () => {
      if (cachedUrl === null) cachedUrl = binaryBitsToPreviewDataUrl(maskBits, p.width, p.height);
      return cachedUrl;
    };
    mrcCache?.set(sig, {
      mode: 'mask-only',
      maskRef,
      streamBytes: maskSize,
      previewFn,
    });
    return { streamBytes: maskSize, previewFn };
  }

  const safeBgQuality = Math.max(0.16, Math.min(0.92, bgQuality));
  // Higher continuous bgScale curve keeps colored stamps, headings, white-on-dark headers & photos crisp
  const defaultBgScale = Math.max(0.42, Math.min(0.95, 0.28 + safeBgQuality * 0.74));
  const bgScale = overrideBgScale ?? defaultBgScale;
  const bgW = Math.max(36, Math.round(p.width * bgScale));
  const bgH = Math.max(36, Math.round(p.height * bgScale));
  const smallBgKey = `${bgW}x${bgH}`;
  const cachedSmallBg = prepared.smallBgCache?.get(smallBgKey);

  let smallBgCanvas: HTMLCanvasElement | null = null;
  let fullBgCanvas: HTMLCanvasElement | null = null;
  let bgJpg: Uint8Array;
  try {
    if (cachedSmallBg) {
      smallBgCanvas = document.createElement('canvas');
      smallBgCanvas.width = bgW;
      smallBgCanvas.height = bgH;
      const smallCtx = smallBgCanvas.getContext('2d');
      if (!smallCtx) throw new Error('Canvas 2D context unavailable.');
      smallCtx.putImageData(cachedSmallBg, 0, 0);
    } else {
      fullBgCanvas = document.createElement('canvas');
      fullBgCanvas.width = p.width;
      fullBgCanvas.height = p.height;
      const fullBgCtx = fullBgCanvas.getContext('2d');
      if (!fullBgCtx) throw new Error('Canvas 2D context unavailable.');
      fullBgCtx.putImageData(new ImageData(new Uint8ClampedArray(bgRgba), p.width, p.height), 0, 0);

      smallBgCanvas = downsampleCanvasHighQuality(fullBgCanvas, bgW, bgH);
      if (bgW >= 16 && bgH >= 16) {
        const smallCtx = smallBgCanvas.getContext('2d', { willReadFrequently: true });
        if (smallCtx) {
          const bgImg = smallCtx.getImageData(0, 0, bgW, bgH);
          cleanScanPaperForJpeg(bgImg.data, bgW, bgH, 'gentle');
          smoothChromaForColorJpeg(bgImg.data, bgW, bgH);
          if (bgScale < 0.96) {
            applyUnsharpMask(bgImg.data, bgW, bgH, 0.3);
          }
          smallCtx.putImageData(bgImg, 0, 0);
          if (!prepared.smallBgCache) prepared.smallBgCache = new Map();
          prepared.smallBgCache.set(smallBgKey, bgImg);
        }
      }
    }
    bgJpg = await canvasToJpegBytes(smallBgCanvas, safeBgQuality);
  } finally {
    if (fullBgCanvas) {
      fullBgCanvas.width = 0;
      fullBgCanvas.height = 0;
    }
    if (smallBgCanvas) {
      smallBgCanvas.width = 0;
      smallBgCanvas.height = 0;
    }
  }

  const embeddedBg = await outDoc.embedJpg(bgJpg);
  const wStr = formatPtShort(p.widthPt);
  const hStr = formatPtShort(p.heightPt);
  const page = outDoc.addPage([p.widthPt, p.heightPt]);
  page.node.set(
    PDFName.of('Resources'),
    outDoc.context.obj({
      XObject: {
        ImBg: embeddedBg.ref,
        ImMask: maskRef,
      },
    })
  );
  const ops =
    `${wStr} 0 0 ${hStr} 0 0 cm /ImBg Do\n` +
    `0.04 0.04 0.05 rg\n` +
    `${wStr} 0 0 ${hStr} 0 0 cm /ImMask Do`;
  const contentRef = contentCache
    ? getSharedContentStreamRef(outDoc, contentCache, `mrc:${wStr}x${hStr}`, ops)
    : outDoc.context.register(outDoc.context.stream(ops));
  page.node.set(PDFName.of('Contents'), contentRef);

  let cachedUrl: string | null = null;
  const previewFn = async () => {
    if (cachedUrl === null) {
      cachedUrl = await mrcLayersToPreviewDataUrl(bgJpg, maskBits, p.width, p.height);
    }
    return cachedUrl;
  };
  const streamBytes = bgJpg.byteLength + maskSize;
  mrcCache?.set(sig, {
    mode: 'mrc',
    bgRef: embeddedBg.ref,
    maskRef,
    streamBytes,
    previewFn,
  });
  return { streamBytes, previewFn };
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
    } else {
      smoothChromaForColorJpeg(imgData.data, p.width, p.height);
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

function checkEarlyAbort(
  abortAboveBytes: number | undefined,
  accumulatedStreamBytes: number,
  processedPages: number,
  totalPages: number
): EncodedRasterPayload | null {
  if (abortAboveBytes === undefined) return null;
  // Conservative mathematical lower bound: already-compressed image streams cannot be shrunk by
  // object streams, plus >= 32 bytes/page catalog/page-dict/xref overhead.
  const lowerBound = accumulatedStreamBytes + totalPages * 32;
  if (lowerBound > abortAboveBytes) {
    const estimatedBytes = Math.round(
      (accumulatedStreamBytes * totalPages) / Math.max(1, processedPages) + totalPages * 105
    );
    return {
      pdfBytes: new Uint8Array(0),
      buildPreviewUrls: () => [],
      aborted: true,
      estimatedBytes: Math.max(lowerBound, estimatedBytes),
    };
  }
  return null;
}

/**
 * Builds a 1-bit monochrome PDF using ink-immune adaptive thresholding & directional
 * table-border preservation. Deduplicates identical pages and compares CCITT G4 vs PNG-Predicted Flate.
 */
async function buildPdf1BitCrisp(
  pages: RenderedPage[],
  abortAboveBytes?: number
): Promise<EncodedRasterPayload> {
  const outDoc = await PDFDocument.create();
  outDoc.setProducer('PressDocumentFit');
  outDoc.setCreator('PressDocumentFit');

  const contentCache = new Map<string, ReturnType<PDFDocument['context']['register']>>();
  const xobjCache = new Map<
    string,
    {
      ref: ReturnType<PDFDocument['context']['register']>;
      preview: { packed: Uint8Array; width: number; height: number };
    }
  >();
  const previewSources: Array<{ packed: Uint8Array; width: number; height: number }> = [];
  let accumulatedStreamBytes = 0;

  for (let i = 0; i < pages.length; i++) {
    const p = pages[i];
    const sig = getPagePixelSignature(p);
    let cached = xobjCache.get(sig);
    if (!cached) {
      const ctx = p.canvas.getContext('2d', { willReadFrequently: true });
      if (!ctx) throw new Error('Canvas 2D context unavailable.');
      const imgData = ctx.getImageData(0, 0, p.width, p.height);
      const created = await create1BitStreamAndSourceAsync(outDoc, p, imgData.data);
      accumulatedStreamBytes += created.stream.getContentsSize();
      const ref = outDoc.context.register(created.stream);
      cached = {
        ref,
        preview: { packed: created.packed, width: created.width, height: created.height },
      };
      xobjCache.set(sig, cached);
    }

    attachImageXObjectPage(outDoc, cached.ref, p.widthPt, p.heightPt, contentCache);
    previewSources.push(cached.preview);

    const aborted = checkEarlyAbort(abortAboveBytes, accumulatedStreamBytes, i + 1, pages.length);
    if (aborted) return aborted;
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
 */
async function buildPdfSymbolFont(
  pages: RenderedPage[],
  dpi: number
): Promise<EncodedRasterPayload> {
  const bitCache = new Map<string, Uint8Array>();
  const binaryPages: BinaryPageInput[] = [];
  for (let i = 0; i < pages.length; i++) {
    const p = pages[i];
    const sig = getPagePixelSignature(p);
    let bits = bitCache.get(sig);
    if (!bits) {
      const ctx = p.canvas.getContext('2d', { willReadFrequently: true });
      if (!ctx) throw new Error('Canvas 2D context unavailable.');
      const imgData = ctx.getImageData(0, 0, p.width, p.height);
      bits = binarizeDocumentAdaptive(imgData.data, p.width, p.height);
      bitCache.set(sig, bits);
    }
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
async function buildPdf2BitGrayscale(
  pages: RenderedPage[],
  abortAboveBytes?: number
): Promise<EncodedRasterPayload> {
  const outDoc = await PDFDocument.create();
  outDoc.setProducer('PressDocumentFit');
  outDoc.setCreator('PressDocumentFit');

  const contentCache = new Map<string, ReturnType<PDFDocument['context']['register']>>();
  const xobjCache = new Map<
    string,
    {
      ref: ReturnType<PDFDocument['context']['register']>;
      preview: { packed: Uint8Array; width: number; height: number };
    }
  >();
  const previewSources: Array<{ packed: Uint8Array; width: number; height: number }> = [];
  let accumulatedStreamBytes = 0;

  for (let i = 0; i < pages.length; i++) {
    const p = pages[i];
    const sig = getPagePixelSignature(p);
    let cached = xobjCache.get(sig);
    if (!cached) {
      const ctx = p.canvas.getContext('2d', { willReadFrequently: true });
      if (!ctx) throw new Error('Canvas 2D context unavailable.');
      const imgData = ctx.getImageData(0, 0, p.width, p.height);
      const packed = pack2BitDeviceGray(imgData.data, p.width, p.height);
      const stream = await createOptimalFlateImageStreamAsync(
        outDoc,
        packed,
        p.width,
        p.height,
        2,
        PDFName.of('DeviceGray')
      );
      accumulatedStreamBytes += stream.getContentsSize();
      const ref = outDoc.context.register(stream);
      cached = { ref, preview: { packed, width: p.width, height: p.height } };
      xobjCache.set(sig, cached);
    }

    attachImageXObjectPage(outDoc, cached.ref, p.widthPt, p.heightPt, contentCache);
    previewSources.push(cached.preview);

    const aborted = checkEarlyAbort(abortAboveBytes, accumulatedStreamBytes, i + 1, pages.length);
    if (aborted) return aborted;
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
 * Builds a crisp Indexed Color PDF (16-Color 4-bpc or 64-Color 8-bpc) using optimal PNG Predictor + page deduplication.
 */
async function buildPdfIndexedColorDoc(
  pages: RenderedPage[],
  maxColors: number,
  abortAboveBytes?: number
): Promise<EncodedRasterPayload> {
  const outDoc = await PDFDocument.create();
  outDoc.setProducer('PressDocumentFit');
  outDoc.setCreator('PressDocumentFit');

  const contentCache = new Map<string, ReturnType<PDFDocument['context']['register']>>();
  const xobjCache = new Map<
    string,
    {
      ref: ReturnType<PDFDocument['context']['register']>;
      preview: {
        palette: Uint8Array;
        packed: Uint8Array;
        width: number;
        height: number;
        bpc: 4 | 8;
      };
    }
  >();
  const previewSources: Array<{
    palette: Uint8Array;
    packed: Uint8Array;
    width: number;
    height: number;
    bpc: 4 | 8;
  }> = [];
  let accumulatedStreamBytes = 0;

  for (let i = 0; i < pages.length; i++) {
    const p = pages[i];
    const sig = getPagePixelSignature(p);
    let cached = xobjCache.get(sig);
    if (!cached) {
      const ctx = p.canvas.getContext('2d', { willReadFrequently: true });
      if (!ctx) throw new Error('Canvas 2D context unavailable.');
      const imgData = ctx.getImageData(0, 0, p.width, p.height);
      let palette: Uint8Array;
      let colorCount: number;
      let bpc: 4 | 8;
      let packedData: Uint8Array;
      if (maxColors <= 16) {
        const q = quantizeIndexed16Color(imgData.data, p.width, p.height);
        palette = q.palette;
        colorCount = 16;
        bpc = 4;
        packedData = q.packedData;
      } else {
        const q = quantizeIndexedDocumentColor(imgData.data, p.width, p.height, maxColors);
        palette = q.palette;
        colorCount = q.colorCount;
        bpc = q.bpc;
        packedData = q.packedData;
      }
      const colorSpace = createIndexedColorSpace(outDoc, palette, colorCount);
      const stream = await createOptimalFlateImageStreamAsync(
        outDoc,
        packedData,
        p.width,
        p.height,
        bpc,
        colorSpace
      );
      accumulatedStreamBytes += stream.getContentsSize();
      const ref = outDoc.context.register(stream);
      cached = {
        ref,
        preview: { palette, packed: packedData, width: p.width, height: p.height, bpc },
      };
      xobjCache.set(sig, cached);
    }

    attachImageXObjectPage(outDoc, cached.ref, p.widthPt, p.heightPt, contentCache);
    previewSources.push(cached.preview);

    const aborted = checkEarlyAbort(abortAboveBytes, accumulatedStreamBytes, i + 1, pages.length);
    if (aborted) return aborted;
    if ((i + 1) % 3 === 0) await yieldToMainThread();
  }

  const pdfBytes = await outDoc.save({ useObjectStreams: true });
  return {
    pdfBytes,
    buildPreviewUrls: () =>
      previewSources.map((s) =>
        indexedPaletteToPreviewDataUrl(s.palette, s.packed, s.width, s.height, s.bpc)
      ),
    outputPixels: pages[0] ? { width: pages[0].width, height: pages[0].height } : undefined,
  };
}

/**
 * Builds a Mixed Raster Content (MRC) Color PDF:
 * - Full-DPI 1-bit CCITT G4/Flate `/ImageMask true` foreground for razor-sharp dark text & table rules
 * - Smoothly downscaled, text-inpainted color JPEG background for photos, dark banners, stamps & colored headings.
 */
async function buildPdfMrcColor(
  pages: RenderedPage[],
  bgQuality: number,
  abortAboveBytes?: number,
  preparedCache?: Map<string, MrcPreparedPageLayer>,
  overrideBgScale?: number
): Promise<EncodedRasterPayload> {
  const outDoc = await PDFDocument.create();
  outDoc.setProducer('PressDocumentFit');
  outDoc.setCreator('PressDocumentFit');

  const mrcCache = new Map<string, MrcCacheEntry>();
  const contentCache = new Map<string, ReturnType<PDFDocument['context']['register']>>();
  const previewBuilders: Array<() => Promise<string>> = [];
  let accumulatedStreamBytes = 0;

  for (let i = 0; i < pages.length; i++) {
    const res = await attachMrcColorPage(
      outDoc,
      pages[i],
      bgQuality,
      mrcCache,
      contentCache,
      preparedCache,
      overrideBgScale
    );
    accumulatedStreamBytes += res.streamBytes;
    previewBuilders.push(res.previewFn);

    const aborted = checkEarlyAbort(abortAboveBytes, accumulatedStreamBytes, i + 1, pages.length);
    if (aborted) return aborted;
    if ((i + 1) % 2 === 0) await yieldToMainThread();
  }

  const pdfBytes = await outDoc.save({ useObjectStreams: true });
  return {
    pdfBytes,
    buildPreviewUrls: async () => {
      const urls: string[] = [];
      for (const fn of previewBuilders) {
        urls.push(await fn());
      }
      return urls;
    },
    outputPixels: pages[0] ? { width: pages[0].width, height: pages[0].height } : undefined,
  };
}

/**
 * Builds a Smart Per-Page Hybrid PDF for mixed B&W + color/photo packets:
 * - `'monochrome-text'` pages -> ultra-compact 2-bit Predicted Gray or 1-bit CCITT G4
 * - `'color-graphics'` pages -> crisp 64/16-Color Predicted Indexed (or compact MRC when useMrcForGraphics)
 * - `'photo-rich'` pages -> MRC Color (for crisp text + smooth photos) or Sharpened Color JPEG
 */
async function buildPdfHybridSmart(
  pages: RenderedPage[],
  pageKinds: PageContentKind[],
  monoMode: '2bit' | '1bit',
  photoJpegQuality: number,
  useMrcForPhotos = true,
  abortAboveBytes?: number,
  useMrcForGraphics = false,
  preparedCache?: Map<string, MrcPreparedPageLayer>,
  overrideBgScale?: number
): Promise<EncodedRasterPayload> {
  const outDoc = await PDFDocument.create();
  outDoc.setProducer('PressDocumentFit');
  outDoc.setCreator('PressDocumentFit');

  const contentCache = new Map<string, ReturnType<PDFDocument['context']['register']>>();
  const mrcCache = new Map<string, MrcCacheEntry>();
  const singleCache = new Map<
    string,
    {
      ref: ReturnType<PDFDocument['context']['register']>;
      previewFn: () => string;
    }
  >();
  const previewBuilders: Array<() => string | Promise<string>> = [];
  let accumulatedStreamBytes = 0;

  for (let i = 0; i < pages.length; i++) {
    const p = pages[i];
    const kind = pageKinds[i] ?? 'monochrome-text';
    const sig = `${kind}:${getPagePixelSignature(p)}`;

    if (kind === 'monochrome-text') {
      let cached = singleCache.get(sig);
      if (!cached) {
        const ctx = p.canvas.getContext('2d', { willReadFrequently: true });
        if (!ctx) throw new Error('Canvas 2D context unavailable.');
        const imgData = ctx.getImageData(0, 0, p.width, p.height);
        if (monoMode === '1bit') {
          const created = await create1BitStreamAndSourceAsync(outDoc, p, imgData.data);
          accumulatedStreamBytes += created.stream.getContentsSize();
          cached = {
            ref: outDoc.context.register(created.stream),
            previewFn: () => packed1BitToPreviewDataUrl(created.packed, created.width, created.height),
          };
        } else {
          const packed = pack2BitDeviceGray(imgData.data, p.width, p.height);
          const stream = await createOptimalFlateImageStreamAsync(
            outDoc,
            packed,
            p.width,
            p.height,
            2,
            PDFName.of('DeviceGray')
          );
          accumulatedStreamBytes += stream.getContentsSize();
          cached = {
            ref: outDoc.context.register(stream),
            previewFn: () => packed2BitToPreviewDataUrl(packed, p.width, p.height),
          };
        }
        singleCache.set(sig, cached);
      }
      attachImageXObjectPage(outDoc, cached.ref, p.widthPt, p.heightPt, contentCache);
      previewBuilders.push(cached.previewFn);
    } else if (kind === 'color-graphics' && !useMrcForGraphics) {
      let cached = singleCache.get(sig);
      if (!cached) {
        const ctx = p.canvas.getContext('2d', { willReadFrequently: true });
        if (!ctx) throw new Error('Canvas 2D context unavailable.');
        const imgData = ctx.getImageData(0, 0, p.width, p.height);
        const maxC = monoMode === '1bit' ? 16 : 64;
        const { palette, colorCount, bpc, packedData } = quantizeIndexedDocumentColor(
          imgData.data,
          p.width,
          p.height,
          maxC
        );
        const colorSpace = createIndexedColorSpace(outDoc, palette, colorCount);
        const stream = await createOptimalFlateImageStreamAsync(
          outDoc,
          packedData,
          p.width,
          p.height,
          bpc,
          colorSpace
        );
        accumulatedStreamBytes += stream.getContentsSize();
        cached = {
          ref: outDoc.context.register(stream),
          previewFn: () =>
            indexedPaletteToPreviewDataUrl(palette, packedData, p.width, p.height, bpc),
        };
        singleCache.set(sig, cached);
      }
      attachImageXObjectPage(outDoc, cached.ref, p.widthPt, p.heightPt, contentCache);
      previewBuilders.push(cached.previewFn);
    } else if (useMrcForPhotos || (kind === 'color-graphics' && useMrcForGraphics)) {
      const mrcRes = await attachMrcColorPage(
        outDoc,
        p,
        photoJpegQuality,
        mrcCache,
        contentCache,
        preparedCache,
        overrideBgScale
      );
      accumulatedStreamBytes += mrcRes.streamBytes;
      previewBuilders.push(mrcRes.previewFn);
    } else {
      let cached = singleCache.get(sig);
      if (!cached) {
        const jpg = await encodeJpegPageBytes(p, photoJpegQuality, false, 0.25, 'gentle');
        accumulatedStreamBytes += jpg.byteLength;
        const embedded = await outDoc.embedJpg(jpg);
        cached = {
          ref: embedded.ref,
          previewFn: () => uint8ToDataUrl(jpg),
        };
        singleCache.set(sig, cached);
      }
      attachImageXObjectPage(outDoc, cached.ref, p.widthPt, p.heightPt, contentCache);
      previewBuilders.push(cached.previewFn);
    }

    const aborted = checkEarlyAbort(abortAboveBytes, accumulatedStreamBytes, i + 1, pages.length);
    if (aborted) return aborted;
    if ((i + 1) % 3 === 0) await yieldToMainThread();
  }

  const pdfBytes = await outDoc.save({ useObjectStreams: true });
  return {
    pdfBytes,
    buildPreviewUrls: async () => {
      const urls: string[] = [];
      for (const fn of previewBuilders) {
        urls.push(await fn());
      }
      return urls;
    },
    outputPixels: pages[0] ? { width: pages[0].width, height: pages[0].height } : undefined,
  };
}

function getPageComplexityScore(p: RenderedPage): number {
  if (p.complexityScore !== undefined) return p.complexityScore;
  const ctx = p.canvas.getContext('2d', { willReadFrequently: true });
  if (!ctx) {
    p.complexityScore = 1;
    return 1;
  }
  const imgData = ctx.getImageData(0, 0, p.width, p.height).data;
  const w = p.width;
  const h = p.height;
  const stepX = Math.max(2, Math.floor(w / 96));
  const stepY = Math.max(2, Math.floor(h / 96));
  let samples = 0;
  let gradSum = 0;
  let edgeHits = 0;

  for (let y = 0; y < h - stepY; y += stepY) {
    for (let x = 0; x < w - stepX; x += stepX) {
      const i = (y * w + x) * 4;
      const right = (y * w + (x + stepX)) * 4;
      const down = ((y + stepY) * w + x) * 4;
      const lum = (77 * imgData[i] + 150 * imgData[i + 1] + 29 * imgData[i + 2]) >> 8;
      const lumR = (77 * imgData[right] + 150 * imgData[right + 1] + 29 * imgData[right + 2]) >> 8;
      const lumD = (77 * imgData[down] + 150 * imgData[down + 1] + 29 * imgData[down + 2]) >> 8;
      const g = Math.abs(lum - lumR) + Math.abs(lum - lumD);
      gradSum += g;
      if (g >= 36) edgeHits++;
      samples++;
    }
  }

  const avgGrad = samples > 0 ? gradSum / samples : 0;
  const edgeFrac = samples > 0 ? edgeHits / samples : 0;
  const score = avgGrad + edgeFrac * 45;
  p.complexityScore = score;
  return score;
}

/**
 * Builds a paper-cleaned, sharpened JPEG PDF from rendered pages (optionally grayscale-converted),
 * deduplicating identical pages across multi-page documents and applying monotonic Lagrange
 * complexity-weighted per-page quality allocation.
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
  const contentCache = new Map<string, ReturnType<PDFDocument['context']['register']>>();
  const jpgCache = new Map<string, { ref: ReturnType<PDFDocument['context']['register']>; jpg: Uint8Array }>();
  const pageJpegs: Uint8Array[] = [];

  // Fixed per-page quality offset strictly independent of `quality` so total bytes stay monotonic in `quality`
  const pageQualityOffsets = new Array<number>(pages.length).fill(0);
  if (pages.length >= 2) {
    const scores = pages.map((p) => getPageComplexityScore(p));
    let sum = 0;
    for (let i = 0; i < scores.length; i++) sum += scores[i];
    const mean = sum / scores.length;
    let varSum = 0;
    for (let i = 0; i < scores.length; i++) {
      const d = scores[i] - mean;
      varSum += d * d;
    }
    const std = Math.sqrt(varSum / scores.length);
    if (std > 1e-2) {
      for (let i = 0; i < scores.length; i++) {
        const z = (scores[i] - mean) / std;
        pageQualityOffsets[i] = Math.max(-0.05, Math.min(0.06, z * 0.032));
      }
    }
  }

  for (let i = 0; i < pages.length; i++) {
    const p = pages[i];
    const pageQ = Math.round(Math.max(0.1, Math.min(0.95, quality + pageQualityOffsets[i])) * 100) / 100;
    const sig = `${getPagePixelSignature(p)}@q${pageQ}`;
    let cached = jpgCache.get(sig);
    if (!cached) {
      const jpg = await encodeJpegPageBytes(
        p,
        pageQ,
        grayscale,
        sharpenAmount,
        paperCleanStrength
      );
      const embedded = await outDoc.embedJpg(jpg);
      cached = { ref: embedded.ref, jpg };
      jpgCache.set(sig, cached);
    }
    pageJpegs.push(cached.jpg);
    attachImageXObjectPage(outDoc, cached.ref, p.widthPt, p.heightPt, contentCache);
    if ((i + 1) % 3 === 0) await yieldToMainThread();
  }

  const pdfBytes = await outDoc.save({ useObjectStreams: true });
  return {
    pdfBytes,
    pageJpegs,
    outputPixels: pages[0] ? { width: pages[0].width, height: pages[0].height } : undefined,
  };
}

async function encodeCanvasForVectorMode(
  doc: PDFDocument,
  outCanvas: HTMLCanvasElement,
  quality: number,
  vecColorMode: 'color' | 'grayscale' | 'crisp-bw'
) {
  const nw = outCanvas.width;
  const nh = outCanvas.height;
  if (vecColorMode === 'crisp-bw') {
    const ctx = outCanvas.getContext('2d', { willReadFrequently: true });
    if (ctx) {
      const imgData = ctx.getImageData(0, 0, nw, nh);
      const bits = binarizeDocumentAdaptive(imgData.data, nw, nh);
      const g4Bytes = encodeCcittGroup4(bits, nw, nh);
      const flateRaw = pack1BitDeviceGray(bits, nw, nh);
      const flateStream =
        g4Bytes.byteLength > flateRaw.byteLength * 0.25
          ? await createOptimalFlateImageStreamAsync(
              doc,
              flateRaw,
              nw,
              nh,
              1,
              PDFName.of('DeviceGray')
            )
          : null;
      if (!flateStream || g4Bytes.byteLength <= flateStream.getContentsSize()) {
        const decodeParms = PDFDict.withContext(doc.context);
        decodeParms.set(PDFName.of('K'), PDFNumber.of(-1));
        decodeParms.set(PDFName.of('Columns'), PDFNumber.of(nw));
        decodeParms.set(PDFName.of('Rows'), PDFNumber.of(nh));
        decodeParms.set(PDFName.of('BlackIs1'), PDFBool.False);
        return {
          stream: doc.context.stream(g4Bytes, {
            Type: PDFName.of('XObject'),
            Subtype: PDFName.of('Image'),
            Width: nw,
            Height: nh,
            ColorSpace: PDFName.of('DeviceGray'),
            BitsPerComponent: 1,
            Filter: PDFName.of('CCITTFaxDecode'),
            DecodeParms: decodeParms,
            Interpolate: PDFBool.True,
          }),
          byteLength: g4Bytes.byteLength,
        };
      }
      return {
        stream: flateStream,
        byteLength: flateStream.getContentsSize(),
      };
    }
  }

  if (vecColorMode === 'grayscale') {
    const ctx = outCanvas.getContext('2d', { willReadFrequently: true });
    if (ctx) {
      const imgData = ctx.getImageData(0, 0, nw, nh);
      enhanceScanPixels(imgData.data, 'grayscale');
      ctx.putImageData(imgData, 0, 0);
    }
  } else {
    const ctx = outCanvas.getContext('2d', { willReadFrequently: true });
    if (ctx) {
      const imgData = ctx.getImageData(0, 0, nw, nh);
      const info = classifyPageContent(imgData.data, nw, nh);
      let indexedCandidate: {
        stream: Awaited<ReturnType<typeof createOptimalFlateImageStreamAsync>>;
        byteLength: number;
      } | null = null;
      if (info.kind !== 'photo-rich' && nw >= 16 && nh >= 16) {
        const q = quantizeIndexedDocumentColor(imgData.data, nw, nh, 64);
        const colorSpace = createIndexedColorSpace(doc, q.palette, q.colorCount);
        const idxStream = await createOptimalFlateImageStreamAsync(
          doc,
          q.packedData,
          nw,
          nh,
          q.bpc,
          colorSpace
        );
        indexedCandidate = {
          stream: idxStream,
          byteLength: idxStream.getContentsSize(),
        };
      }

      cleanScanPaperForJpeg(imgData.data, nw, nh, 'gentle');
      smoothChromaForColorJpeg(imgData.data, nw, nh);
      applyUnsharpMask(imgData.data, nw, nh, 0.28);
      ctx.putImageData(imgData, 0, 0);

      const newJpg = await canvasToJpegBytes(outCanvas, quality);
      if (indexedCandidate && indexedCandidate.byteLength <= newJpg.byteLength * 1.12) {
        return indexedCandidate;
      }
      return {
        stream: doc.context.stream(newJpg, {
          Type: PDFName.of('XObject'),
          Subtype: PDFName.of('Image'),
          Width: nw,
          Height: nh,
          ColorSpace: PDFName.of('DeviceRGB'),
          BitsPerComponent: 8,
          Filter: PDFName.of('DCTDecode'),
        }),
        byteLength: newJpg.byteLength,
      };
    }
  }

  const newJpg = await canvasToJpegBytes(outCanvas, quality);
  return {
    stream: doc.context.stream(newJpg, {
      Type: PDFName.of('XObject'),
      Subtype: PDFName.of('Image'),
      Width: nw,
      Height: nh,
      ColorSpace: PDFName.of('DeviceRGB'),
      BitsPerComponent: 8,
      Filter: PDFName.of('DCTDecode'),
    }),
    byteLength: newJpg.byteLength,
  };
}

/**
 * Re-encodes eligible embedded raster images in a deduplicated/minified vector PDF at `(maxDim, quality)`
 * and prunes orphaned ICC profiles / unused objects so vector text remains infinite DPI.
 */
async function buildVectorImageOptimizationCandidate(
  minifiedBytes: Uint8Array,
  maxDim: number,
  quality: number,
  vecColorMode: 'color' | 'grayscale' | 'crisp-bw' = 'color'
): Promise<{ pdfBytes: Uint8Array; modified: boolean }> {
  const doc = await PDFDocument.load(minifiedBytes, {
    ignoreEncryption: true,
    updateMetadata: false,
  });
  let modified = false;
  const minBytes = vecColorMode === 'color' ? 6 * 1024 : 512;

  for (const [ref, obj] of doc.context.enumerateIndirectObjects()) {
    if (!(obj instanceof PDFRawStream)) continue;
    const subtype = obj.dict.get(PDFName.of('Subtype'));
    if (subtype !== PDFName.of('Image')) continue;
    if (obj.dict.has(PDFName.of('SMask')) || obj.dict.has(PDFName.of('Mask'))) continue;
    if (obj.contents.byteLength < minBytes) continue;

    const rawFilter = obj.dict.get(PDFName.of('Filter'));
    const filter =
      rawFilter instanceof PDFArray && rawFilter.size() === 1 ? rawFilter.get(0) : rawFilter;

    if (filter === PDFName.of('DCTDecode')) {
      try {
        const safeCopy = new Uint8Array(obj.contents.byteLength);
        safeCopy.set(obj.contents);
        const blob = new Blob([safeCopy], { type: 'image/jpeg' });
        const bitmap = await createImageBitmap(blob);
        const scale = Math.min(1, maxDim / Math.max(bitmap.width, bitmap.height));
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
          const encoded = await encodeCanvasForVectorMode(doc, outCanvas, quality, vecColorMode);
          if (outCanvas !== srcCanvas) {
            outCanvas.width = 0;
            outCanvas.height = 0;
          }
          srcCanvas.width = 0;
          srcCanvas.height = 0;

          if (
            vecColorMode !== 'color' ||
            encoded.byteLength < obj.contents.byteLength * 0.94
          ) {
            doc.context.assign(ref, encoded.stream);
            modified = true;
          }
        }
        bitmap.close();
      } catch {
        // Leave any exotic DCT stream untouched
      }
    } else if (filter === PDFName.of('FlateDecode')) {
      try {
        const channels = resolveFlateImageChannels(doc, obj.dict);
        if (!channels) continue;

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

        const rawDecodeParms = obj.dict.get(PDFName.of('DecodeParms'));
        const decodeParms =
          rawDecodeParms instanceof PDFArray && rawDecodeParms.size() === 1
            ? rawDecodeParms.get(0)
            : rawDecodeParms;

        let predictor = 1;
        if (decodeParms instanceof PDFDict) {
          const predObj = decodeParms.get(PDFName.of('Predictor'));
          const colsObj = decodeParms.get(PDFName.of('Colors'));
          const colWObj = decodeParms.get(PDFName.of('Columns'));
          const dpBpcObj = decodeParms.get(PDFName.of('BitsPerComponent'));
          predictor = predObj instanceof PDFNumber ? predObj.asNumber() : 1;
          if (predictor !== 1 && (predictor < 10 || predictor > 15)) continue;
          if (colsObj instanceof PDFNumber && colsObj.asNumber() !== channels) continue;
          if (colWObj instanceof PDFNumber && colWObj.asNumber() !== imgW) continue;
          if (dpBpcObj instanceof PDFNumber && dpBpcObj.asNumber() !== 8) continue;
        } else if (rawDecodeParms !== undefined) {
          continue;
        }

        let inflated = await decodeFlateStreamBytes(obj);
        if (!inflated) continue;

        const rowBytes = imgW * channels;
        if (predictor >= 10 && predictor <= 15) {
          if (inflated.byteLength !== (rowBytes + 1) * imgH) continue;
          inflated = reversePngPredictor(inflated, rowBytes, imgH, channels);
        }

        const expectedLen = rowBytes * imgH;
        if (inflated.byteLength !== expectedLen) continue;

        const rgba = new Uint8ClampedArray(imgW * imgH * 4);
        if (channels === 3) {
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

        const scale = Math.min(1, maxDim / Math.max(imgW, imgH));
        const nw = Math.max(1, Math.round(imgW * scale));
        const nh = Math.max(1, Math.round(imgH * scale));
        const outCanvas =
          nw < imgW || nh < imgH
            ? downsampleCanvasHighQuality(srcCanvas, nw, nh)
            : srcCanvas;
        const encoded = await encodeCanvasForVectorMode(doc, outCanvas, quality, vecColorMode);
        if (outCanvas !== srcCanvas) {
          outCanvas.width = 0;
          outCanvas.height = 0;
        }
        srcCanvas.width = 0;
        srcCanvas.height = 0;

        if (
          vecColorMode !== 'color' ||
          encoded.byteLength < obj.contents.byteLength * 0.94
        ) {
          doc.context.assign(ref, encoded.stream);
          modified = true;
        }
      } catch {
        // Leave any non-standard Flate image stream untouched
      }
    }
  }

  if (!modified) {
    return { pdfBytes: minifiedBytes, modified: false };
  }

  deduplicatePdfStreams(doc);
  pruneUnreferencedPdfObjects(doc);
  const candidate = await doc.save({ useObjectStreams: true });
  return { pdfBytes: candidate, modified: true };
}

/**
 * Attempts lossless/vector-preserving optimization on PDFs that contain native selectable text:
 * 1. Deduplicates identical embedded images/streams + strips bloat + prunes unreachable objects + losslessly recompresses Flate streams
 * 2. Safely minifies vector content streams (and normalizes colors for grayscale / crisp-bw vector preservation)
 * 3. Binary-searches `(maxDim, quality)` + interpolates midpoint for embedded images while keeping vector text infinite-resolution.
 */
async function tryVectorPreservingOptimization(
  originalBytes: Uint8Array,
  targetBytes: number,
  colorMode: ScanColorMode = 'auto'
): Promise<Uint8Array | null> {
  const vecColorMode: 'color' | 'grayscale' | 'crisp-bw' =
    colorMode === 'crisp-bw' ? 'crisp-bw' : colorMode === 'grayscale' ? 'grayscale' : 'color';

  try {
    // Pass 1: Lossless structural deduplication + metadata strip + orphan pruning + max Flate recompression
    const cleanDoc = await PDFDocument.load(originalBytes, {
      ignoreEncryption: true,
      updateMetadata: false,
    });
    stripNonEssentialPdfBloat(cleanDoc, 'standard');
    deduplicatePdfStreams(cleanDoc);
    pruneUnreferencedPdfObjects(cleanDoc);
    await recompressFlateStreams(cleanDoc, {
      minifyContentStreams: vecColorMode !== 'color',
      contentColorMode: vecColorMode,
      onYield: yieldToMainThread,
    });
    const cleanBytes = await cleanDoc.save({ useObjectStreams: true });
    if (vecColorMode === 'color' && cleanBytes.byteLength <= targetBytes) {
      return cleanBytes;
    }

    // Pass 1.5: Safe content stream float/q-Q/identity-cm/whitespace minification
    if (vecColorMode === 'color') {
      await recompressFlateStreams(cleanDoc, {
        minifyContentStreams: true,
        contentColorMode: 'color',
        onYield: yieldToMainThread,
      });
    }
    pruneUnreferencedPdfObjects(cleanDoc);
    const minifiedBytes = vecColorMode === 'color' ? await cleanDoc.save({ useObjectStreams: true }) : cleanBytes;
    if (vecColorMode === 'color' && minifiedBytes.byteLength <= targetBytes) {
      return minifiedBytes;
    }

    if (vecColorMode === 'color' && minifiedBytes.byteLength <= targetBytes * 1.08) {
      stripNonEssentialPdfBloat(cleanDoc, 'aggressive');
      pruneUnreferencedPdfObjects(cleanDoc);
      const aggressiveBytes = await cleanDoc.save({ useObjectStreams: true });
      if (aggressiveBytes.byteLength <= targetBytes) {
        return aggressiveBytes;
      }
    }

    // Check total size of embedded images that can actually be recompressed
    const minImgCheckBytes = vecColorMode === 'color' ? 6 * 1024 : 512;
    let recompressibleImgBytes = 0;
    for (const [, obj] of cleanDoc.context.enumerateIndirectObjects()) {
      if (!(obj instanceof PDFRawStream)) continue;
      if (obj.dict.get(PDFName.of('Subtype')) !== PDFName.of('Image')) continue;
      if (obj.dict.has(PDFName.of('SMask')) || obj.dict.has(PDFName.of('Mask'))) continue;
      if (obj.contents.byteLength >= minImgCheckBytes) {
        recompressibleImgBytes += obj.contents.byteLength;
      }
    }

    if (vecColorMode !== 'color') {
      // Convert embedded images cleanly for grayscale / crisp-bw even when PDF has tiny/no images
      const hiResConv = await buildVectorImageOptimizationCandidate(
        minifiedBytes,
        1800,
        0.86,
        vecColorMode
      );
      if (hiResConv.pdfBytes.byteLength <= targetBytes) {
        return hiResConv.pdfBytes;
      }
    }

    if (recompressibleImgBytes === 0 || minifiedBytes.byteLength - recompressibleImgBytes > targetBytes * 1.04) {
      return null;
    }

    // Pass 2: Smooth O(log N) binary search over embedded image (maxDim, quality) ladder + midpoint refinement
    const presets: Array<{ maxDim: number; quality: number }> = [
      { maxDim: 1800, quality: 0.84 },
      { maxDim: 1620, quality: 0.78 },
      { maxDim: 1460, quality: 0.70 },
      { maxDim: 1320, quality: 0.62 },
      { maxDim: 1180, quality: 0.54 },
      { maxDim: 1040, quality: 0.46 },
      { maxDim: 920, quality: 0.40 },
      { maxDim: 800, quality: 0.34 },
      { maxDim: 680, quality: 0.29 },
      { maxDim: 560, quality: 0.24 },
      { maxDim: 440, quality: 0.20 },
    ];

    let lowIdx = 0; // highest quality/resolution
    let highIdx = presets.length - 1; // lowest size
    let bestFittingIdx = -1;
    let bestFittingBytes: Uint8Array | null = null;

    while (lowIdx <= highIdx) {
      const midIdx = (lowIdx + highIdx) >> 1;
      const preset = presets[midIdx];
      const res = await buildVectorImageOptimizationCandidate(
        minifiedBytes,
        preset.maxDim,
        preset.quality,
        vecColorMode
      );
      if ((res.modified || vecColorMode !== 'color') && res.pdfBytes.byteLength <= targetBytes) {
        bestFittingIdx = midIdx;
        bestFittingBytes = res.pdfBytes;
        highIdx = midIdx - 1; // try even higher image quality/dimension
      } else {
        lowIdx = midIdx + 1;
      }
    }

    if (!bestFittingBytes) {
      return null;
    }

    // Fine midpoint interpolation between winning preset and next higher preset if slack >= 5%
    if (bestFittingIdx > 0 && bestFittingBytes.byteLength < targetBytes * 0.95) {
      let loP = presets[bestFittingIdx];
      let hiP = presets[bestFittingIdx - 1];
      for (let step = 0; step < 2; step++) {
        if (bestFittingBytes.byteLength >= targetBytes * 0.985) break;
        const midDim = Math.round((loP.maxDim + hiP.maxDim) / 2);
        const midQ = Math.round(((loP.quality + hiP.quality) / 2) * 100) / 100;
        const midRes = await buildVectorImageOptimizationCandidate(
          minifiedBytes,
          midDim,
          midQ,
          vecColorMode
        );
        if ((midRes.modified || vecColorMode !== 'color') && midRes.pdfBytes.byteLength <= targetBytes) {
          bestFittingBytes = midRes.pdfBytes;
          loP = { maxDim: midDim, quality: midQ };
        } else {
          hiP = { maxDim: midDim, quality: midQ };
        }
      }
    }

    return bestFittingBytes;
  } catch {
    return null;
  }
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
  const loadingTask = pdfjsLib.getDocument({
    data: dataCopy,
    wasmUrl: PDFJS_WASM_URL,
    enableXfa: false,
  });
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

    const { dpi: previewDpi, jpegQuality: previewJpegQuality } =
      getInspectPreviewConfig(pageCount);
    const rendered = await renderPdfPagesAtDpi(pdfDoc, previewDpi, (pageNum, total) => {
      onProgress?.(
        `Reading page ${pageNum} of ${total}…`,
        0.15 + (pageNum / total) * 0.8
      );
    });
    let originalPageDataUrls: string[];
    let pageDimensions: PageDimensions[];
    try {
      originalPageDataUrls = rendered.map((p) =>
        p.canvas.toDataURL('image/jpeg', previewJpegQuality)
      );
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

/**
 * Renders a single PDF page on demand as a lossless PNG data URL at high DPI
 * so visible pages in CompareInspector display at razor-sharp Retina clarity.
 */
export async function renderSinglePdfPagePreviewDataUrl(
  pdfBytes: Uint8Array,
  pageIndex: number,
  dpi: number
): Promise<string> {
  const loadingTask = pdfjsLib.getDocument({
    data: pdfBytes.slice(),
    wasmUrl: PDFJS_WASM_URL,
    enableXfa: false,
  });
  const pdfDoc = await loadingTask.promise;
  try {
    const safePageNum = Math.max(1, Math.min(pdfDoc.numPages, pageIndex + 1));
    const page = await pdfDoc.getPage(safePageNum);
    try {
      const baseViewport = page.getViewport({ scale: 1 });
      const target = computeNormalizedRenderTarget(baseViewport.width, baseViewport.height, dpi);
      const viewport = page.getViewport({ scale: target.scale });
      const canvas = document.createElement('canvas');
      canvas.width = Math.max(1, Math.round(viewport.width));
      canvas.height = Math.max(1, Math.round(viewport.height));
      const ctx = canvas.getContext('2d', { willReadFrequently: true });
      if (!ctx) return '';
      ctx.fillStyle = '#FFFFFF';
      ctx.fillRect(0, 0, canvas.width, canvas.height);
      await page.render({ canvas, canvasContext: ctx, viewport }).promise;
      const url = canvas.toDataURL('image/png');
      canvas.width = 0;
      canvas.height = 0;
      return url;
    } finally {
      if (typeof page.cleanup === 'function') {
        page.cleanup();
      }
    }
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
  const loadingTask = pdfjsLib.getDocument({
    data: dataCopy,
    wasmUrl: PDFJS_WASM_URL,
    enableXfa: false,
  });
  const pdfDoc = await loadingTask.promise;

  try {
    const pageCount = pdfDoc.numPages;

    // 0. If original already fits under targetBytes and user wants Auto/Color, preserve original untouched
    if (
      originalBytes.byteLength <= targetBytes &&
      (colorMode === 'auto' || colorMode === 'color')
    ) {
      const { dpi: origPreviewDpi, jpegQuality: origPreviewQ } =
        getInspectPreviewConfig(pageCount);
      const rendered = await renderPdfPagesAtDpi(pdfDoc, origPreviewDpi, (pageNum, total) => {
        emitProgress(
          'finalize',
          `Preparing preview page ${pageNum} of ${total}…`,
          0.35 + (pageNum / total) * 0.6
        );
      });
      const previewUrls = rendered.map((p) =>
        p.canvas.toDataURL('image/jpeg', origPreviewQ)
      );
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

    // 1. Vector-Preserving Fast Path when PDF contains real selectable vector text (all 4 color modes!)
    if (hasNativeText) {
      emitProgress('solve', 'Preserving native vector text & optimizing embedded images…', 0.22);
      await yieldToMainThread();
      const vectorPdf = await tryVectorPreservingOptimization(originalBytes, targetBytes, colorMode);
      if (vectorPdf && vectorPdf.byteLength <= targetBytes) {
        bestFitBytesSoFar = vectorPdf.byteLength;
        passCounter = 1;
        const vecTask = pdfjsLib.getDocument({
          data: vectorPdf.slice(),
          wasmUrl: PDFJS_WASM_URL,
          enableXfa: false,
        });
        const vecDoc = await vecTask.promise;
        try {
          const { dpi: vecPreviewDpi, jpegQuality: vecPreviewQ } =
            getInspectPreviewConfig(pageCount);
          const rendered = await renderPdfPagesAtDpi(vecDoc, vecPreviewDpi, (pageNum, total) => {
            emitProgress(
              'finalize',
              `Rendering vector preview ${pageNum} of ${total}…`,
              0.68 + (pageNum / total) * 0.28
            );
          });
          const previewUrls = rendered.map((p) =>
            pageCount > 24
              ? p.canvas.toDataURL('image/jpeg', vecPreviewQ)
              : p.canvas.toDataURL('image/png')
          );
          releaseRenderedPages(rendered);
          emitProgress('finalize', 'Finalizing vector PDF…', 1);
          const vecLabel =
            colorMode === 'crisp-bw'
              ? 'Crisp B&W Vector Preserved'
              : colorMode === 'grayscale'
              ? 'Grayscale Vector Preserved'
              : 'Vector Text Preserved';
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
            codecLabel: vecLabel,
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

    const classifyAllPages = async (): Promise<PageContentClassification[]> => {
      const master = await ensureMasterPages();
      const infos: PageContentClassification[] = [];
      for (let i = 0; i < master.length; i++) {
        const p = master[i];
        const ctx = p.canvas.getContext('2d', { willReadFrequently: true });
        if (!ctx) {
          infos.push({
            kind: 'monochrome-text',
            colorRatio: 0,
            midtoneRatio: 0,
            maxBlockColorRatio: 0,
            hasLocalizedColor: false,
          });
        } else {
          const imgData = ctx.getImageData(0, 0, p.width, p.height);
          infos.push(classifyPageContent(imgData.data, p.width, p.height));
        }
        if ((i + 1) % 4 === 0) await yieldToMainThread();
      }
      return infos;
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

    const mrcPreparedCache = new Map<string, MrcPreparedPageLayer>();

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
      mrcMeta?: {
        baseBgQuality: number;
        overrideBgScale?: number;
        pageKinds?: PageContentKind[];
        monoMode?: '2bit' | '1bit';
        useMrcForPhotos?: boolean;
        useMrcForGraphics?: boolean;
      };
    }

    try {
      const runDiscreteCodec = async (opts: {
        codec: OutputCodec;
        codecLabel: string;
        logLabel: string;
        builder: (
          pages: RenderedPage[],
          dpi: number,
          abortAboveBytes?: number
        ) => Promise<EncodedRasterPayload>;
        minDpi?: number;
        maxDpi?: number;
        customLadder?: number[];
        mrcMeta?: FinalCandidate['mrcMeta'];
      }): Promise<FinalCandidate | null> => {
        const { codec, codecLabel, logLabel, builder, minDpi, maxDpi, customLadder, mrcMeta } = opts;
        const baseLadder = (customLadder ?? DISCRETE_DPI_LADDER).filter(
          (d) => maxDpi === undefined || d <= maxDpi
        );
        if (baseLadder.length === 0) return null;
        const refineSteps = customLadder === undefined ? 3 : 2;

        // Fast 1-pass floor check (with early-abort!) when caller requires a minimum readable DPI
        if (minDpi !== undefined) {
          const eligibleLadder = baseLadder.filter((d) => d >= minDpi);
          const floorDpi = eligibleLadder[eligibleLadder.length - 1];
          if (floorDpi === undefined) return null;

          const floorPages = await getPagesAtDpi(floorDpi);
          const floorBuilt = await builder(floorPages, floorDpi, targetBytes);
          const floorBytes = floorBuilt.aborted
            ? (floorBuilt.estimatedBytes ?? targetBytes + 1)
            : floorBuilt.pdfBytes.byteLength;
          const floorFits = !floorBuilt.aborted && floorBytes <= targetBytes;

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
              refineMidpointSteps: refineSteps,
              encodeAtDpi: async (dpi) => {
                const pages = await getPagesAtDpi(dpi);
                // Safe to abort every upper probe immediately above targetBytes since floorDpi already fits
                const built = await builder(pages, dpi, targetBytes);
                return {
                  bytes: built.aborted
                    ? (built.estimatedBytes ?? targetBytes + 1)
                    : built.pdfBytes.byteLength,
                  payload: built,
                  aborted: built.aborted,
                };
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
            buildPreviews: async () => await bestPayload.buildPreviewUrls(),
            mrcMeta,
          };
        }

        const outcome = await solveHighestFittingDpi<EncodedRasterPayload>({
          targetBytes,
          dpiLadder: baseLadder,
          codecLabel: logLabel,
          refineMidpointSteps: refineSteps,
          encodeAtDpi: async (dpi, abortAboveBytes) => {
            const pages = await getPagesAtDpi(dpi);
            const built = await builder(pages, dpi, abortAboveBytes);
            return {
              bytes: built.aborted
                ? (built.estimatedBytes ?? targetBytes + 1)
                : built.pdfBytes.byteLength,
              payload: built,
              aborted: built.aborted,
            };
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
          buildPreviews: async () => await outcome.best.payload.buildPreviewUrls(),
          mrcMeta,
        };
      };

      const run1BitCcitt = async (
        minDpi?: number,
        customLadder?: number[],
        maxDpi?: number
      ): Promise<FinalCandidate | null> =>
        runDiscreteCodec({
          codec: 'ccitt-g4-1bit',
          codecLabel: 'Crisp 1-Bit CCITT G4',
          logLabel: '1-bit G4',
          builder: (pages, _dpi, abortAboveBytes) => buildPdf1BitCrisp(pages, abortAboveBytes),
          minDpi,
          maxDpi,
          customLadder,
        });

      const runSymbolFont = async (
        minDpi?: number,
        maxDpi?: number
      ): Promise<FinalCandidate | null> => {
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
          refineMidpointSteps: 1,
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
          buildPreviews: async () => await outcome.best.payload.buildPreviewUrls(),
        };
      };

      /**
       * Selects the highest-resolution 1-bit representation: uses CCITT Group 4 when it already
       * achieves crisp >= 114 DPI, upgrades to shared Symbol Dictionary Type 3 fonts when beneficial,
       * and falls back to an ultra-compact sub-36 DPI G4 ladder only when massive docs miss target.
       */
      const runBest1Bit = async (): Promise<FinalCandidate> => {
        const g4 = (await run1BitCcitt())!;
        if (pageCount >= 2 && (!g4.hitTarget || g4.dpi < 114) && kbPerPage >= 5.5) {
          const minUpgradeDpi = g4.hitTarget ? Math.max(84, g4.dpi + 12) : 72;
          const capDpi = g4.hitTarget
            ? Math.min(masterDpi, Math.max(156, g4.dpi * 2 + 16))
            : masterDpi;
          const sym = await runSymbolFont(minUpgradeDpi, capDpi);
          if (sym && sym.hitTarget && (!g4.hitTarget || sym.dpi > g4.dpi)) {
            return sym;
          }
        }
        if (!g4.hitTarget) {
          const ultraCompact = await run1BitCcitt(undefined, [35, 34, 32, 30, 28, 26, 24]);
          if (ultraCompact) {
            return pickBetterCandidate(g4, ultraCompact);
          }
        }
        return g4;
      };

      const run2BitGray = async (
        minDpi?: number,
        customLadder?: number[],
        maxDpi?: number
      ): Promise<FinalCandidate | null> =>
        runDiscreteCodec({
          codec: 'flate-2bit-gray',
          codecLabel: '2-Bit Predicted Grayscale',
          logLabel: '2-bit Gray',
          builder: (pages, _dpi, abortAboveBytes) => buildPdf2BitGrayscale(pages, abortAboveBytes),
          minDpi,
          maxDpi,
          customLadder,
        });

      const runIndexed16Color = async (
        minDpi?: number,
        customLadder?: number[],
        maxDpi?: number
      ): Promise<FinalCandidate | null> =>
        runDiscreteCodec({
          codec: 'indexed-16-color',
          codecLabel: '16-Color Predicted Indexed',
          logLabel: '16-Color',
          builder: (pages, _dpi, abortAboveBytes) =>
            buildPdfIndexedColorDoc(pages, 16, abortAboveBytes),
          minDpi,
          maxDpi,
          customLadder,
        });

      const runIndexed32Color = async (
        minDpi?: number,
        customLadder?: number[],
        maxDpi?: number
      ): Promise<FinalCandidate | null> =>
        runDiscreteCodec({
          codec: 'indexed-32-color',
          codecLabel: '32-Color Predicted Indexed',
          logLabel: '32-Color',
          builder: (pages, _dpi, abortAboveBytes) =>
            buildPdfIndexedColorDoc(pages, 32, abortAboveBytes),
          minDpi,
          maxDpi,
          customLadder,
        });

      const runIndexed64Color = async (
        minDpi?: number,
        customLadder?: number[],
        maxDpi?: number
      ): Promise<FinalCandidate | null> =>
        runDiscreteCodec({
          codec: 'indexed-64-color',
          codecLabel: '64-Color Predicted Indexed',
          logLabel: '64-Color',
          builder: (pages, _dpi, abortAboveBytes) =>
            buildPdfIndexedColorDoc(pages, 64, abortAboveBytes),
          minDpi,
          maxDpi,
          customLadder,
        });

      const runIndexed128Color = async (
        minDpi?: number,
        customLadder?: number[],
        maxDpi?: number
      ): Promise<FinalCandidate | null> =>
        runDiscreteCodec({
          codec: 'indexed-128-color',
          codecLabel: '128-Color Predicted Indexed',
          logLabel: '128-Color',
          builder: (pages, _dpi, abortAboveBytes) =>
            buildPdfIndexedColorDoc(pages, 128, abortAboveBytes),
          minDpi,
          maxDpi,
          customLadder,
        });

      const runMrcColor = async (
        bgQuality: number,
        minDpi?: number,
        customLadder?: number[],
        maxDpi?: number,
        overrideBgScale?: number
      ): Promise<FinalCandidate | null> =>
        runDiscreteCodec({
          codec: 'mrc-color',
          codecLabel: 'MRC Crisp Text + Color',
          logLabel: 'MRC Color',
          builder: (pages, _dpi, abortAboveBytes) =>
            buildPdfMrcColor(pages, bgQuality, abortAboveBytes, mrcPreparedCache, overrideBgScale),
          minDpi,
          maxDpi,
          customLadder,
          mrcMeta: { baseBgQuality: bgQuality, overrideBgScale },
        });

      const runHybridSmart = async (
        pageKinds: PageContentKind[],
        monoMode: '2bit' | '1bit',
        photoJpegQuality: number,
        minDpi?: number,
        useMrcForPhotos = true,
        useMrcForGraphics = false,
        customLadder?: number[],
        maxDpi?: number
      ): Promise<FinalCandidate | null> =>
        runDiscreteCodec({
          codec: 'hybrid-smart',
          codecLabel:
            monoMode === '2bit'
              ? 'Smart Hybrid (2-Bit + Color)'
              : 'Smart Hybrid (1-Bit + Color)',
          logLabel: monoMode === '2bit' ? 'Hybrid 2-bit' : 'Hybrid 1-bit',
          builder: (pages, _dpi, abortAboveBytes) =>
            buildPdfHybridSmart(
              pages,
              pageKinds,
              monoMode,
              photoJpegQuality,
              useMrcForPhotos,
              abortAboveBytes,
              useMrcForGraphics,
              mrcPreparedCache
            ),
          minDpi,
          maxDpi,
          customLadder,
          mrcMeta: {
            baseBgQuality: photoJpegQuality,
            pageKinds,
            monoMode,
            useMrcForPhotos,
            useMrcForGraphics,
          },
        });

      const runSharpenedJpeg = async (
        grayscale: boolean,
        minCleanQualityOverride?: number
      ): Promise<FinalCandidate> => {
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
          minCleanQuality: minCleanQualityOverride,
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

      const pickBetterCandidate = (a: FinalCandidate, b: FinalCandidate): FinalCandidate => {
        if (a.hitTarget !== b.hitTarget) return a.hitTarget ? a : b;
        if (!a.hitTarget && !b.hitTarget) {
          return a.byteLength <= b.byteLength ? a : b;
        }
        // Score candidates by effective typographic sharpness + anti-aliased cleanliness at the achieved DPI
        const score = (c: FinalCandidate): number => {
          let s = c.dpi;
          if (c.codec === 'sharpened-jpeg') {
            if (c.quality < 0.42) {
              s -= 24;
            } else if (c.quality < 0.56) {
              s -= 15;
            } else if (c.quality < 0.64) {
              s -= 4;
            } else {
              s += 4;
            }
          } else if (c.codec === 'mrc-color' || c.codec === 'hybrid-smart') {
            s += c.dpi >= 144 ? 14 : c.quality >= 0.48 ? 4 : 1;
          } else if (c.codec === 'indexed-128-color') {
            s += 16;
          } else if (c.codec === 'indexed-64-color') {
            s += 14;
          } else if (c.codec === 'indexed-32-color') {
            s += 12;
          } else if (c.codec === 'indexed-16-color') {
            s += 5;
          } else if (c.codec === 'flate-2bit-gray') {
            s += 8;
          }
          return s;
        };
        return score(a) >= score(b) ? a : b;
      };

      let chosen: FinalCandidate;

      if (colorMode === 'crisp-bw') {
        chosen = await runBest1Bit();
      } else if (colorMode === 'grayscale') {
        if (priority === 'smooth-photos') {
          chosen = await runSharpenedJpeg(true);
          if (!chosen.hitTarget) {
            const fullGray2Bit = (await run2BitGray())!;
            chosen = pickBetterCandidate(chosen, fullGray2Bit);
          }
        } else {
          const gray2Bit = await run2BitGray(104);
          if (gray2Bit) {
            chosen = gray2Bit;
          } else if (kbPerPage >= 14) {
            const grayJpeg = await runSharpenedJpeg(true);
            if (grayJpeg.hitTarget && grayJpeg.dpi >= 80) {
              chosen = grayJpeg;
            } else {
              const fullGray2Bit = (await run2BitGray(undefined, undefined, 103))!;
              chosen =
                fullGray2Bit &&
                (!grayJpeg.hitTarget ||
                  (fullGray2Bit.hitTarget && grayJpeg.dpi <= fullGray2Bit.dpi + 12))
                  ? pickBetterCandidate(grayJpeg, fullGray2Bit)
                  : grayJpeg;
            }
          } else {
            chosen = (await run2BitGray(undefined, undefined, 103))!;
          }
        }
        if (!chosen.hitTarget) {
          const ultraGray = await run2BitGray(undefined, [35, 34, 32, 30, 28, 26, 24]);
          if (ultraGray) {
            chosen = pickBetterCandidate(chosen, ultraGray);
          }
        }
        // If 2-bit Grayscale still physically cannot fit under target (e.g. 104 pages in 200 KB),
        // guarantee target compliance with Crisp 1-Bit CCITT G4.
        if (!chosen.hitTarget) {
          const fallback1Bit = await run1BitCcitt(undefined, [36, 35, 34, 32, 30, 28, 26, 24]);
          if (fallback1Bit) {
            chosen = pickBetterCandidate(chosen, fallback1Bit);
          }
        }
      } else if (colorMode === 'color') {
        // Content-Aware High-Clarity Color Mode:
        // Preserves 100% of color stamps, signatures, diagrams & photos while matching Auto/Gray/BW sharpness!
        const pageInfos = await classifyAllPages();
        const strictKinds: PageContentKind[] = pageInfos.map((info) =>
          info.kind === 'monochrome-text' && !info.hasLocalizedColor && info.colorRatio < 0.0025
            ? 'monochrome-text'
            : info.kind === 'monochrome-text'
            ? 'color-graphics'
            : info.kind
        );
        const monoCount = strictKinds.filter((k) => k === 'monochrome-text').length;
        const photoCount = strictKinds.filter((k) => k === 'photo-rich').length;
        const colorGraphicsCount = strictKinds.filter((k) => k === 'color-graphics').length;
        const isAllPureMono = monoCount === pageCount;
        const hasSubstantialMono = monoCount >= Math.max(1, Math.floor(pageCount * 0.15));
        const isMixedPacket =
          pageCount >= 2 &&
          ((hasSubstantialMono && (photoCount > 0 || colorGraphicsCount > 0)) ||
            (photoCount > 0 && colorGraphicsCount > 0 && kbPerPage >= 16));
        const isColorGraphics =
          colorGraphicsCount > 0 &&
          (photoCount === 0 || (colorGraphicsCount > photoCount && priority !== 'smooth-photos'));

        if (isAllPureMono) {
          // Document has zero colored ink anywhere — deliver Auto/Gray crispness instead of blurry RGB JPEG
          const gray2Bit = await run2BitGray(104);
          if (gray2Bit && gray2Bit.dpi >= 120) {
            chosen = gray2Bit;
          } else if (gray2Bit) {
            const g4Better = await run1BitCcitt(gray2Bit.dpi + 36);
            chosen = g4Better ?? gray2Bit;
          } else {
            chosen = await runBest1Bit();
          }
        } else if (isMixedPacket) {
          // Mixed B&W + Color/Photo packet: store truly B&W pages compactly so color pages stay ultra-sharp!
          const useMrc = priority !== 'smooth-photos' || kbPerPage < 20;
          if (kbPerPage < 20) {
            const hybridBgQ = kbPerPage < 4 ? 0.34 : kbPerPage < 10 ? 0.44 : 0.54;
            const useMrcForGfx = kbPerPage < 16;
            const hybridMinDpi = kbPerPage < 6 ? 72 : 96;
            const hybrid1Bit = hasSubstantialMono
              ? await runHybridSmart(
                  strictKinds,
                  '1bit',
                  hybridBgQ,
                  hybridMinDpi,
                  true,
                  useMrcForGfx
                )
              : null;
            if (hybrid1Bit) {
              chosen = hybrid1Bit;
            } else {
              const mrcBgQ = kbPerPage < 4 ? 0.32 : kbPerPage < 10 ? 0.42 : 0.52;
              const fullHybrid = hasSubstantialMono
                ? await runHybridSmart(
                    strictKinds,
                    '1bit',
                    mrcBgQ,
                    undefined,
                    true,
                    useMrcForGfx,
                    undefined,
                    hybridMinDpi - 1
                  )
                : null;
              const mrcFallback = await runMrcColor(mrcBgQ);
              chosen =
                fullHybrid && mrcFallback
                  ? pickBetterCandidate(fullHybrid, mrcFallback)
                  : (mrcFallback ?? fullHybrid)!;
            }
          } else {
            const hybrid2Bit = await runHybridSmart(strictKinds, '2bit', 0.66, 104, useMrc);
            if (hybrid2Bit && hybrid2Bit.dpi >= 144) {
              chosen = hybrid2Bit;
            } else {
              const hybrid1Bit = await runHybridSmart(
                strictKinds,
                '1bit',
                0.58,
                hybrid2Bit ? hybrid2Bit.dpi + 20 : 92,
                true
              );
              if (hybrid1Bit && hybrid2Bit) {
                chosen = pickBetterCandidate(hybrid2Bit, hybrid1Bit);
              } else if (hybrid1Bit) {
                chosen = hybrid1Bit;
              } else if (hybrid2Bit) {
                chosen = hybrid2Bit;
              } else {
                const fullHybrid = await runHybridSmart(
                  strictKinds,
                  '1bit',
                  0.54,
                  undefined,
                  true,
                  true,
                  undefined,
                  91
                );
                const mrcFallback = await runMrcColor(0.58);
                chosen =
                  fullHybrid && mrcFallback
                    ? pickBetterCandidate(fullHybrid, mrcFallback)
                    : (mrcFallback ?? fullHybrid)!;
              }
            }
          }
        } else if (isColorGraphics) {
          if (priority === 'smooth-photos' && kbPerPage >= 75) {
            const jpegCand = await runSharpenedJpeg(false, 0.5);
            if (jpegCand.hitTarget && jpegCand.dpi >= 144 && jpegCand.quality >= 0.56) {
              chosen = jpegCand;
            } else {
              const mrcBetter = await runMrcColor(
                0.68,
                jpegCand.hitTarget ? Math.max(96, jpegCand.dpi + 4) : 96
              );
              const idx128 = await runIndexed128Color(
                jpegCand.hitTarget ? jpegCand.dpi + 8 : 108
              );
              let best = jpegCand;
              if (mrcBetter) best = pickBetterCandidate(best, mrcBetter);
              if (idx128) best = pickBetterCandidate(best, idx128);
              chosen = best;
            }
          } else if (kbPerPage < 24) {
            // Tight color budget (< 24 KB/page):
            // MRC Color encodes dark text/tables with crisp 1-bit CCITT G4 at high DPI while preserving color stamps & fills.
            const mrcFloor = kbPerPage < 6.5 ? undefined : 84;
            const mrcQ = kbPerPage < 2.5 ? 0.22 : kbPerPage < 6.5 ? 0.4 : kbPerPage < 12 ? 0.52 : 0.62;
            const mrcScale = kbPerPage < 2.5 ? 0.32 : undefined;
            const customDpi = kbPerPage < 6.5 ? [104, 84, 72, 60, 48, 42, 36, 32, 28, 24, 20] : undefined;
            const mrcCand = await runMrcColor(mrcQ, mrcFloor, customDpi, undefined, mrcScale);
            if (mrcCand && mrcCand.dpi >= 120) {
              chosen = mrcCand;
            } else if (mrcCand) {
              const idx16 = await runIndexed16Color(mrcCand.dpi + 16);
              chosen = idx16 ? pickBetterCandidate(mrcCand, idx16) : mrcCand;
            } else {
              const fullMrc = (await runMrcColor(0.5, undefined, undefined, 83))!;
              const minIdx16 = fullMrc.hitTarget ? Math.max(42, fullMrc.dpi) : undefined;
              const idx16Retry = await runIndexed16Color(minIdx16, undefined, 95);
              chosen = idx16Retry ? pickBetterCandidate(fullMrc, idx16Retry) : fullMrc;
            }
          } else {
            // Moderate-to-generous color graphics / stamped forms (>= 24 KB/page):
            // Prioritize smooth anti-aliased 128/64/32-Color Predicted Indexed first (matches Auto clarity)
            // and only engage MRC or 16-color if higher-palette Indexed cannot fit cleanly.
            const idx128 = kbPerPage >= 60 ? await runIndexed128Color(112) : null;
            if (idx128) {
              chosen = idx128;
            } else {
              const idx64 = await runIndexed64Color(104);
              if (idx64 && (priority !== 'sharp-text' || idx64.dpi >= 132)) {
                chosen = idx64;
              } else {
                const idx32 = await runIndexed32Color(104);
                if (idx32 && (priority !== 'sharp-text' || idx32.dpi >= 136)) {
                  chosen = idx64 ? pickBetterCandidate(idx64, idx32) : idx32;
                } else {
                  const baseIndexed = idx64 ?? idx32;
                  const mrcFloor = baseIndexed ? Math.max(108, baseIndexed.dpi + 12) : 96;
                  const mrcCand = await runMrcColor(kbPerPage >= 70 ? 0.68 : 0.62, mrcFloor);
                  if (baseIndexed && mrcCand) {
                    chosen = pickBetterCandidate(baseIndexed, mrcCand);
                  } else if (baseIndexed ?? mrcCand) {
                    chosen = (baseIndexed ?? mrcCand)!;
                  } else {
                    const idx16 = await runIndexed16Color(96);
                    if (idx16) {
                      chosen = idx16;
                    } else {
                      const fullMrc = (await runMrcColor(0.54, undefined, undefined, 95))!;
                      const minIdx16 = fullMrc.hitTarget ? Math.max(42, fullMrc.dpi) : undefined;
                      const idx16Retry = await runIndexed16Color(minIdx16, undefined, 95);
                      chosen = idx16Retry ? pickBetterCandidate(fullMrc, idx16Retry) : fullMrc;
                    }
                  }
                }
              }
            }
          }
        } else {
          // Photo-rich color documents (scanned color contracts with photos/stamps, IDs, brochures)
          if (priority === 'smooth-photos') {
            const jpegCand = await runSharpenedJpeg(false, kbPerPage < 15 ? 0.36 : 0.48);
            if (jpegCand.hitTarget && jpegCand.dpi >= 132 && jpegCand.quality >= 0.54) {
              chosen = jpegCand;
            } else {
              const mrcBetter = await runMrcColor(
                kbPerPage < 6 ? 0.4 : 0.66,
                jpegCand.hitTarget ? Math.max(84, jpegCand.dpi + 8) : undefined
              );
              chosen = mrcBetter ? pickBetterCandidate(mrcBetter, jpegCand) : jpegCand;
            }
          } else if (kbPerPage >= 34 && !(priority === 'sharp-text' && kbPerPage < 55)) {
            // At >= 34 KB/page, Clean Sharpened Color JPEG reaches >= 126 DPI Q >= 0.60 with smooth
            // anti-aliased text and natural photographic skin tones (outperforming binary 120 DPI MRC).
            const jpegCand = await runSharpenedJpeg(false, 0.5);
            if (jpegCand.hitTarget && jpegCand.dpi >= 126 && jpegCand.quality >= 0.6) {
              chosen = jpegCand;
            } else {
              const mrcBetter = await runMrcColor(
                kbPerPage >= 70 ? 0.68 : 0.6,
                jpegCand.hitTarget ? Math.max(96, jpegCand.dpi + 10) : 96
              );
              chosen = mrcBetter ? pickBetterCandidate(mrcBetter, jpegCand) : jpegCand;
            }
          } else {
            const mrc = await runMrcColor(kbPerPage < 6 ? 0.4 : kbPerPage < 22 ? 0.52 : 0.62, 84);
            if (mrc) {
              chosen = mrc;
            } else {
              const fullMrc = (await runMrcColor(kbPerPage < 6 ? 0.36 : 0.54, undefined, undefined, 83))!;
              if (fullMrc.hitTarget && fullMrc.dpi >= 56) {
                chosen = fullMrc;
              } else {
                const jpegCand = await runSharpenedJpeg(false, 0.38);
                chosen = pickBetterCandidate(fullMrc, jpegCand);
              }
            }
          }
        }

        // Ultra-tight multi-page color floor fallback (e.g. 104 pages into 100 KB / 200 KB)
        if (!chosen.hitTarget) {
          const ultraMrc = await runMrcColor(
            kbPerPage < 2.5 ? 0.2 : 0.34,
            undefined,
            [42, 36, 32, 28, 24, 20],
            undefined,
            kbPerPage < 2.5 ? 0.28 : undefined
          );
          if (ultraMrc) {
            chosen = pickBetterCandidate(chosen, ultraMrc);
          }
          if (!chosen.hitTarget) {
            const ultraIdx16 = await runIndexed16Color(undefined, [32, 28, 24, 20]);
            if (ultraIdx16) {
              chosen = pickBetterCandidate(chosen, ultraIdx16);
            }
          }
        }
      } else {
        // 'auto' — Content-Aware Best Clarity Mode:
        // Classifies every page once to pick the highest-sharpness codec per document type
        // (and per-page Smart Hybrid on mixed B&W + color/photo packets!).
        const pageInfos = await classifyAllPages();
        const pageKinds: PageContentKind[] = pageInfos.map((info) => info.kind);
        const monoCount = pageKinds.filter((k) => k === 'monochrome-text').length;
        const photoCount = pageKinds.filter((k) => k === 'photo-rich').length;
        const colorGraphicsCount = pageKinds.filter((k) => k === 'color-graphics').length;
        const isMixedPacket =
          pageCount >= 2 &&
          ((monoCount > 0 && (photoCount > 0 || colorGraphicsCount > 0)) ||
            (photoCount > 0 && colorGraphicsCount > 0));
        const isAllMonochrome = monoCount === pageCount;
        const isMostlyPhotos = photoCount >= Math.ceil(pageCount * 0.5);

        if (priority === 'smooth-photos' || (isMostlyPhotos && kbPerPage >= 24)) {
          const jpegCandidate = await runSharpenedJpeg(false);
          if (jpegCandidate.hitTarget && jpegCandidate.dpi >= 96) {
            chosen = jpegCandidate;
          } else if (priority !== 'smooth-photos') {
            const mrcBetter = await runMrcColor(
              0.6,
              jpegCandidate.hitTarget ? jpegCandidate.dpi + 14 : 80
            );
            if (mrcBetter) {
              chosen = mrcBetter;
            } else {
              const indexedCandidate = await runIndexed16Color(
                jpegCandidate.hitTarget ? jpegCandidate.dpi + 12 : 80
              );
              chosen = indexedCandidate ?? jpegCandidate;
            }
          } else {
            const mrcBetter = await runMrcColor(
              kbPerPage < 8 ? 0.38 : 0.62,
              jpegCandidate.hitTarget ? jpegCandidate.dpi + 16 : undefined
            );
            chosen = mrcBetter ? pickBetterCandidate(mrcBetter, jpegCandidate) : jpegCandidate;
            if (!chosen.hitTarget) {
              const crispFallback = await runBest1Bit();
              chosen = pickBetterCandidate(chosen, crispFallback);
            }
          }
        } else if (isMixedPacket) {
          // Mixed B&W + Color/Photo packet: save massive bytes on text pages so color pages stay sharp!
          if (kbPerPage < 20) {
            const hybridMinDpi = kbPerPage < 8 ? 72 : 96;
            const hybridBgQ = kbPerPage < 8 ? 0.4 : 0.52;
            const hybrid1Bit = await runHybridSmart(
              pageKinds,
              '1bit',
              hybridBgQ,
              hybridMinDpi,
              true,
              kbPerPage < 12
            );
            if (hybrid1Bit) {
              chosen = hybrid1Bit;
            } else {
              const gray2Bit = kbPerPage >= 5.5 && kbPerPage < 8 ? await run2BitGray(72) : null;
              chosen = gray2Bit ?? (await runBest1Bit());
            }
          } else {
            const hybrid2Bit = await runHybridSmart(pageKinds, '2bit', 0.62, 104, true);
            if (hybrid2Bit && hybrid2Bit.dpi >= 120) {
              chosen = hybrid2Bit;
            } else {
              const hybrid1Bit = await runHybridSmart(
                pageKinds,
                '1bit',
                0.54,
                hybrid2Bit ? hybrid2Bit.dpi + 28 : 96,
                true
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
            const idx128 = await runIndexed128Color(
              jpegCandidate.hitTarget ? jpegCandidate.dpi + 8 : 112
            );
            if (idx128) {
              chosen = idx128;
            } else {
              const idx64 = await runIndexed64Color(
                jpegCandidate.hitTarget ? jpegCandidate.dpi + 8 : 104
              );
              if (idx64) {
                chosen = idx64;
              } else {
                const indexedCandidate = await runIndexed32Color(
                  jpegCandidate.hitTarget ? jpegCandidate.dpi + 8 : 96
                );
                chosen = indexedCandidate ?? jpegCandidate;
              }
            }
          }
        } else if (kbPerPage >= 30) {
          // Medium budget with color graphics/stamps: 128/64/32/16-Color Predicted Indexed keeps diagrams razor-sharp
          const idx128 = kbPerPage >= 50 ? await runIndexed128Color(120) : null;
          if (idx128) {
            chosen = idx128;
          } else {
            const idx64 = await runIndexed64Color(120);
            if (idx64) {
              chosen = idx64;
            } else {
              const idx32 = await runIndexed32Color(112);
              if (idx32) {
                chosen = idx32;
              } else {
                const indexedCandidate = await runIndexed16Color(104);
                if (indexedCandidate) {
                  chosen = indexedCandidate;
                } else {
                  const mrc = await runMrcColor(0.56, 108);
                  if (mrc) {
                    chosen = mrc;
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
                }
              }
            }
          }
        } else {
          // Tight color document budget (e.g. 500 KB / 104 pages = 4.8 KB/page):
          // Try compact MRC Color at >= 72 DPI before stepping down to 2-bit Gray / Crisp 1-bit.
          const mrcCompact =
            kbPerPage >= 4.2 ? await runMrcColor(kbPerPage < 10 ? 0.42 : 0.52, 72) : null;
          if (mrcCompact) {
            chosen = mrcCompact;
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
      }

      // Joint MRC / Hybrid Optimization (Phase A: Foreground DPI Ascent + Phase B: Background Q Polish):
      // 1) For tight MRC / sharp-text Hybrid passes (< 84 DPI), test whether trading slightly lighter
      //    background JPEG quality/scale unlocks higher 1-bit foreground text DPI within targetBytes.
      // 2) Then binary-search bgQuality upward (up to 0.90) at the winning DPI using cached masks.
      if (
        chosen.hitTarget &&
        chosen.mrcMeta &&
        priority !== 'smooth-photos' &&
        chosen.dpi < 84 &&
        (chosen.codec === 'mrc-color' ||
          (chosen.codec === 'hybrid-smart' &&
            chosen.mrcMeta.useMrcForPhotos &&
            priority === 'sharp-text'))
      ) {
        let activeMeta = chosen.mrcMeta;
        const compactBgQ = Math.max(0.18, Math.round((activeMeta.baseBgQuality - 0.14) * 100) / 100);
        const baseScale =
          activeMeta.overrideBgScale ??
          Math.max(0.42, Math.min(0.95, 0.28 + Math.max(0.16, Math.min(0.92, activeMeta.baseBgQuality)) * 0.74));
        const compactScale = Math.max(0.32, Math.round((baseScale - 0.1) * 100) / 100);
        if (compactBgQ < activeMeta.baseBgQuality || compactScale < baseScale) {
          const ascentDeltas = chosen.dpi < 52 ? [4, 2, 1] : [3, 1];
          for (const delta of ascentDeltas) {
            const tryDpi = chosen.dpi + delta;
            if (tryDpi > masterDpi) continue;
            const tryPages = await getPagesAtDpi(tryDpi);
            const built =
              chosen.codec === 'mrc-color'
                ? await buildPdfMrcColor(
                    tryPages,
                    compactBgQ,
                    targetBytes,
                    mrcPreparedCache,
                    compactScale
                  )
                : await buildPdfHybridSmart(
                    tryPages,
                    activeMeta.pageKinds!,
                    activeMeta.monoMode ?? '1bit',
                    compactBgQ,
                    activeMeta.useMrcForPhotos ?? true,
                    targetBytes,
                    activeMeta.useMrcForGraphics ?? false,
                    mrcPreparedCache,
                    compactScale
                  );
            const builtBytes = built.aborted
              ? (built.estimatedBytes ?? targetBytes + 1)
              : built.pdfBytes.byteLength;
            const fits = !built.aborted && builtBytes <= targetBytes;
            appendPass(
              {
                pass: allPasses.length + 1,
                dpi: tryDpi,
                quality: compactBgQ,
                bytes: builtBytes,
                fits,
                codecLabel: `${chosen.codec === 'mrc-color' ? 'MRC' : 'Hybrid'} Ascent`,
              },
              0.91
            );
            if (fits) {
              activeMeta = {
                ...activeMeta,
                baseBgQuality: compactBgQ,
                overrideBgScale: compactScale,
              };
              chosen = {
                ...chosen,
                dpi: tryDpi,
                quality: compactBgQ,
                pdfBytes: built.pdfBytes,
                byteLength: builtBytes,
                outputPixels: built.outputPixels,
                buildPreviews: async () => await built.buildPreviewUrls(),
                mrcMeta: activeMeta,
              };
              break;
            }
          }
        }
      }

      if (
        chosen.hitTarget &&
        chosen.mrcMeta &&
        chosen.byteLength < targetBytes * 0.965 &&
        chosen.mrcMeta.baseBgQuality < 0.88
      ) {
        const meta = chosen.mrcMeta;
        const refinePages = await getPagesAtDpi(chosen.dpi);
        let loQ = meta.baseBgQuality;
        let hiQ = 0.9;
        for (let iter = 0; iter < 3; iter++) {
          if (hiQ - loQ < 0.025 || chosen.byteLength >= targetBytes * 0.975) break;
          const midQ = Math.round(((loQ + hiQ) / 2) * 100) / 100;
          if (midQ <= loQ) break;
          const refineScale =
            chosen.dpi >= 64 && midQ >= meta.baseBgQuality + 0.08
              ? undefined
              : meta.overrideBgScale;
          const built =
            chosen.codec === 'mrc-color'
              ? await buildPdfMrcColor(
                  refinePages,
                  midQ,
                  targetBytes,
                  mrcPreparedCache,
                  refineScale
                )
              : await buildPdfHybridSmart(
                  refinePages,
                  meta.pageKinds!,
                  meta.monoMode ?? '1bit',
                  midQ,
                  meta.useMrcForPhotos ?? true,
                  targetBytes,
                  meta.useMrcForGraphics ?? false,
                  mrcPreparedCache,
                  refineScale
                );
          const builtBytes = built.aborted
            ? (built.estimatedBytes ?? targetBytes + 1)
            : built.pdfBytes.byteLength;
          const fits = !built.aborted && builtBytes <= targetBytes;
          appendPass(
            {
              pass: allPasses.length + 1,
              dpi: chosen.dpi,
              quality: midQ,
              bytes: builtBytes,
              fits,
              codecLabel: `${chosen.codec === 'mrc-color' ? 'MRC' : 'Hybrid'} Q${Math.round(midQ * 100)}`,
            },
            0.92
          );
          if (fits && builtBytes > chosen.byteLength) {
            loQ = midQ;
            chosen = {
              ...chosen,
              quality: midQ,
              pdfBytes: built.pdfBytes,
              byteLength: builtBytes,
              buildPreviews: async () => await built.buildPreviewUrls(),
            };
          } else {
            hiQ = midQ;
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
        note =
          colorMode === 'auto'
            ? `Low resolution (${chosen.dpi} DPI for ${pageCount} pages). Switch to Crisp B&W for 2–3× sharper readable text at this target size.`
            : `Low resolution (${chosen.dpi} DPI for ${pageCount} pages in ${colorMode} mode). Switch to Auto or Crisp B&W for 2–3× sharper readable text at this target size.`;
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

