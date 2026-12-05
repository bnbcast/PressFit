import * as pdfjsLib from 'pdfjs-dist/legacy/build/pdf.mjs';
import pdfWorkerUrl from 'pdfjs-dist/legacy/build/pdf.worker.min.mjs?url';
import { sanitizeDownloadFilename } from './formatters';

pdfjsLib.GlobalWorkerOptions.workerSrc = pdfWorkerUrl;

const RAW_BASE_URL =
  typeof import.meta !== 'undefined' && import.meta.env?.BASE_URL
    ? import.meta.env.BASE_URL
    : '/';

const PDFJS_WASM_URL =
  typeof document !== 'undefined'
    ? new URL(`${RAW_BASE_URL}pdfjs-wasm/`, document.baseURI).href
    : `${RAW_BASE_URL}pdfjs-wasm/`;

function yieldToMainThread(): Promise<void> {
  return new Promise((resolve) => {
    window.setTimeout(resolve, 0);
  });
}

async function cleanupPdfDoc(
  loadingTask: pdfjsLib.PDFDocumentLoadingTask,
  pdfDoc: pdfjsLib.PDFDocumentProxy | null
) {
  try {
    if (pdfDoc) {
      await pdfDoc.cleanup();
    }
  } catch {
    // Best-effort cleanup
  }
  try {
    await loadingTask.destroy();
  } catch {
    // Best-effort cleanup
  }
}

export interface RenderedThumbnail {
  pageNumber: number; // 1-based
  dataUrl: string;
  widthPt: number;
  heightPt: number;
}

/**
 * Renders lightweight preview thumbnails for every page (or up to maxPages) of a PDF.
 */
export async function renderPdfThumbnails(
  pdfBytes: Uint8Array,
  options?: {
    targetWidthPx?: number;
    maxPages?: number;
    onProgress?: (ratio: number, message: string) => void;
  }
): Promise<{ pageCount: number; thumbnails: RenderedThumbnail[] }> {
  const targetWidthPx = options?.targetWidthPx ?? 240;
  const copy = new Uint8Array(pdfBytes.byteLength);
  copy.set(pdfBytes);

  const loadingTask = pdfjsLib.getDocument({
    data: copy,
    wasmUrl: PDFJS_WASM_URL,
    enableXfa: false,
  });
  let pdfDoc: pdfjsLib.PDFDocumentProxy | null = null;

  try {
    pdfDoc = await loadingTask.promise;
    const pageCount = pdfDoc.numPages;
    const limit = Math.min(pageCount, options?.maxPages ?? pageCount);
    const thumbnails: RenderedThumbnail[] = [];

    for (let p = 1; p <= limit; p++) {
      options?.onProgress?.(
        p / Math.max(limit, 1),
        `Rendering page ${p} of ${limit}…`
      );
      const page = await pdfDoc.getPage(p);
      const baseVp = page.getViewport({ scale: 1 });
      const scale = Math.min(1.5, targetWidthPx / Math.max(baseVp.width, 1));
      const vp = page.getViewport({ scale });

      const canvas = document.createElement('canvas');
      canvas.width = Math.max(1, Math.round(vp.width));
      canvas.height = Math.max(1, Math.round(vp.height));
      const ctx = canvas.getContext('2d');
      if (!ctx) throw new Error('Canvas 2D context unavailable.');

      ctx.fillStyle = '#FFFFFF';
      ctx.fillRect(0, 0, canvas.width, canvas.height);

      await page.render({ canvas, canvasContext: ctx, viewport: vp }).promise;
      thumbnails.push({
        pageNumber: p,
        dataUrl: canvas.toDataURL('image/jpeg', 0.78),
        widthPt: baseVp.width,
        heightPt: baseVp.height,
      });

      if (p % 3 === 0) {
        await yieldToMainThread();
      }
    }

    return { pageCount, thumbnails };
  } finally {
    await cleanupPdfDoc(loadingTask, pdfDoc);
  }
}

export interface ExportedPageImage {
  pageNumber: number;
  name: string;
  mimeType: 'image/png' | 'image/jpeg';
  bytes: Uint8Array;
  previewUrl: string;
  widthPx: number;
  heightPx: number;
}

function canvasToBytes(
  canvas: HTMLCanvasElement,
  mimeType: 'image/png' | 'image/jpeg',
  quality: number
): Promise<Uint8Array> {
  return new Promise((resolve, reject) => {
    canvas.toBlob(
      (blob) => {
        if (!blob) {
          reject(new Error('Failed to encode canvas image.'));
          return;
        }
        blob
          .arrayBuffer()
          .then((buf) => resolve(new Uint8Array(buf)))
          .catch(reject);
      },
      mimeType,
      mimeType === 'image/jpeg' ? quality : undefined
    );
  });
}

/**
 * Exports selected 0-based page indices from a PDF into PNG or JPG buffers at the chosen DPI.
 */
export async function exportPdfPagesToImages(params: {
  sourceName: string;
  pdfBytes: Uint8Array;
  pageIndices: number[];
  format: 'png' | 'jpg';
  dpi: number;
  jpgQuality?: number;
  onProgress?: (ratio: number, message: string) => void;
}): Promise<ExportedPageImage[]> {
  const {
    sourceName,
    pdfBytes,
    pageIndices,
    format,
    dpi,
    jpgQuality = 0.9,
    onProgress,
  } = params;

  const baseName = sourceName.replace(/\.pdf$/i, '') || 'document';
  const mimeType: 'image/png' | 'image/jpeg' =
    format === 'png' ? 'image/png' : 'image/jpeg';
  const ext = format === 'png' ? 'png' : 'jpg';

  const copy = new Uint8Array(pdfBytes.byteLength);
  copy.set(pdfBytes);

  const loadingTask = pdfjsLib.getDocument({
    data: copy,
    wasmUrl: PDFJS_WASM_URL,
    enableXfa: false,
  });
  let pdfDoc: pdfjsLib.PDFDocumentProxy | null = null;

  try {
    pdfDoc = await loadingTask.promise;
    const results: ExportedPageImage[] = [];

    for (let i = 0; i < pageIndices.length; i++) {
      const pageNum = pageIndices[i] + 1;
      onProgress?.(
        (i + 0.25) / Math.max(pageIndices.length, 1),
        `Exporting page ${pageNum} at ${dpi} DPI (${i + 1}/${pageIndices.length})…`
      );

      const page = await pdfDoc.getPage(pageNum);
      const scale = dpi / 72;
      const vp = page.getViewport({ scale });

      const canvas = document.createElement('canvas');
      canvas.width = Math.max(1, Math.round(vp.width));
      canvas.height = Math.max(1, Math.round(vp.height));
      const ctx = canvas.getContext('2d');
      if (!ctx) throw new Error('Canvas 2D context unavailable.');

      ctx.fillStyle = '#FFFFFF';
      ctx.fillRect(0, 0, canvas.width, canvas.height);

      await page.render({ canvas, canvasContext: ctx, viewport: vp }).promise;
      const bytes = await canvasToBytes(canvas, mimeType, jpgQuality);

      // Lightweight thumbnail data URL for the preview gallery
      const thumbCanvas = document.createElement('canvas');
      const thumbScale = Math.min(1, 260 / Math.max(canvas.width, 1));
      thumbCanvas.width = Math.max(1, Math.round(canvas.width * thumbScale));
      thumbCanvas.height = Math.max(1, Math.round(canvas.height * thumbScale));
      const thumbCtx = thumbCanvas.getContext('2d');
      if (thumbCtx) {
        thumbCtx.drawImage(canvas, 0, 0, thumbCanvas.width, thumbCanvas.height);
      }

      const paddedNum = String(pageNum).padStart(
        Math.max(2, String(pdfDoc.numPages).length),
        '0'
      );

      results.push({
        pageNumber: pageNum,
        name: `${baseName}-page-${paddedNum}.${ext}`,
        mimeType,
        bytes,
        previewUrl: thumbCtx
          ? thumbCanvas.toDataURL('image/jpeg', 0.8)
          : canvas.toDataURL('image/jpeg', 0.7),
        widthPx: canvas.width,
        heightPx: canvas.height,
      });

      await yieldToMainThread();
    }

    onProgress?.(1, 'Image export complete');
    return results;
  } finally {
    await cleanupPdfDoc(loadingTask, pdfDoc);
  }
}

export interface NormalizedBrowserImage {
  id: string;
  name: string;
  mimeType: 'image/jpeg' | 'image/png';
  bytes: Uint8Array;
  previewUrl: string;
  widthPx: number;
  heightPx: number;
  rotationDeg: number;
}

/**
 * Reads an uploaded JPG, PNG, or WebP image file into pdf-lib-compatible PNG/JPG bytes
 * plus a preview data URL and pixel dimensions.
 */
export async function normalizeBrowserImageFile(
  file: File
): Promise<NormalizedBrowserImage> {
  const id = `${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;
  const rawBuffer = await file.arrayBuffer();
  const rawBytes = new Uint8Array(rawBuffer);

  const objectUrl = URL.createObjectURL(file);
  try {
    const img = await new Promise<HTMLImageElement>((resolve, reject) => {
      const el = new Image();
      el.onload = () => resolve(el);
      el.onerror = () => reject(new Error(`Unable to decode image "${file.name}".`));
      el.src = objectUrl;
    });

    const widthPx = img.naturalWidth || img.width;
    const heightPx = img.naturalHeight || img.height;

    // Build compact thumbnail preview
    const thumbScale = Math.min(1, 240 / Math.max(widthPx, 1));
    const thumbCanvas = document.createElement('canvas');
    thumbCanvas.width = Math.max(1, Math.round(widthPx * thumbScale));
    thumbCanvas.height = Math.max(1, Math.round(heightPx * thumbScale));
    const tCtx = thumbCanvas.getContext('2d');
    if (tCtx) {
      tCtx.fillStyle = '#FFFFFF';
      tCtx.fillRect(0, 0, thumbCanvas.width, thumbCanvas.height);
      tCtx.drawImage(img, 0, 0, thumbCanvas.width, thumbCanvas.height);
    }
    const previewUrl = tCtx ? thumbCanvas.toDataURL('image/jpeg', 0.8) : '';

    const lower = file.name.toLowerCase();
    const isJpeg =
      file.type === 'image/jpeg' || lower.endsWith('.jpg') || lower.endsWith('.jpeg');
    const isPng = file.type === 'image/png' || lower.endsWith('.png');

    if (isJpeg || isPng) {
      return {
        id,
        name: file.name,
        mimeType: isPng ? 'image/png' : 'image/jpeg',
        bytes: rawBytes,
        previewUrl,
        widthPx,
        heightPx,
        rotationDeg: 0,
      };
    }

    // Convert WebP / BMP / GIF into clean JPEG bytes for pdf-lib embedding
    const convCanvas = document.createElement('canvas');
    convCanvas.width = widthPx;
    convCanvas.height = heightPx;
    const cCtx = convCanvas.getContext('2d');
    if (!cCtx) throw new Error('Canvas unavailable for image conversion.');
    cCtx.fillStyle = '#FFFFFF';
    cCtx.fillRect(0, 0, widthPx, heightPx);
    cCtx.drawImage(img, 0, 0);
    const convertedBytes = await canvasToBytes(convCanvas, 'image/jpeg', 0.92);

    return {
      id,
      name: file.name,
      mimeType: 'image/jpeg',
      bytes: convertedBytes,
      previewUrl,
      widthPx,
      heightPx,
      rotationDeg: 0,
    };
  } finally {
    URL.revokeObjectURL(objectUrl);
  }
}

export function triggerFileDownload(
  bytes: Uint8Array,
  filename: string,
  mimeType: string
) {
  const safeCopy = new Uint8Array(bytes.byteLength);
  safeCopy.set(bytes);
  const blob = new Blob([safeCopy], { type: mimeType });
  const url = URL.createObjectURL(blob);
  const anchor = document.createElement('a');
  anchor.href = url;
  anchor.download = sanitizeDownloadFilename(filename, 'document.pdf');
  document.body.appendChild(anchor);
  anchor.click();
  document.body.removeChild(anchor);
  window.setTimeout(() => URL.revokeObjectURL(url), 1500);
}
