import * as pdfjsLib from 'pdfjs-dist';
import pdfWorkerUrl from 'pdfjs-dist/build/pdf.worker.min.mjs?url';
import type {
  DetectedPdfMediaItem,
  DetectedPdfTextRun,
  LoadedEditablePdf,
  LoadedEditablePdfPage,
  PdfFontFamily,
} from '../types/editor';
import { wrapImageBytesAsPdf } from './pdfEditorCore';

if (typeof window !== 'undefined' && pdfjsLib.GlobalWorkerOptions) {
  pdfjsLib.GlobalWorkerOptions.workerSrc = pdfWorkerUrl;
}

const PDFJS_WASM_URL =
  typeof import.meta !== 'undefined' && import.meta.env?.BASE_URL
    ? `${import.meta.env.BASE_URL}pdfjs-wasm/`
    : '/pdfjs-wasm/';

interface RawTextItem {
  str: string;
  transform: number[];
  width: number;
  height: number;
  fontName?: string;
}

interface TextStyleInfo {
  fontFamily?: string;
  ascent?: number;
  descent?: number;
}

function rgbToHex(r: number, g: number, b: number): string {
  const clamp = (n: number) => Math.max(0, Math.min(255, Math.round(n)));
  return (
    '#' +
    [clamp(r), clamp(g), clamp(b)]
      .map((v) => v.toString(16).padStart(2, '0'))
      .join('')
      .toUpperCase()
  );
}

function median(values: number[]): number {
  if (values.length === 0) return 255;
  const sorted = [...values].sort((a, b) => a - b);
  return sorted[Math.floor(sorted.length / 2)];
}

interface PdfJsFontObj {
  name?: string;
  loadedName?: string;
  fallbackName?: string;
  bold?: boolean;
  black?: boolean;
  italic?: boolean;
  missingFile?: boolean;
  isInvalidPDFjsFont?: boolean;
  cssFontInfo?: {
    fontFamily?: string;
    bold?: boolean;
    italic?: boolean;
  };
}

const CSS_BASE_FONT_MAP: Record<PdfFontFamily, string> = {
  helvetica: 'Arial, Helvetica, "Liberation Sans", sans-serif',
  times: '"Times New Roman", Times, "Liberation Serif", serif',
  courier: '"Courier New", Courier, "Liberation Mono", monospace',
};

/**
 * Strips PDF subset prefixes (e.g., "ABCDEF+Calibri-Bold") and style suffixes
 * so we get a clean system/web font name fallback for exact line metrics.
 */
export function normalizeDetectedFontCssName(rawName?: string): string {
  if (!rawName) return '';
  let name = rawName.replace(/^[A-Z]{6}\+/, '').replace(/["']/g, '').trim();
  if (!name) return '';
  // Remove PostScript MT/PS suffix noise and comma style attributes
  name = name.split(',')[0].trim();
  name = name
    .replace(/[-_](BoldItalic|BoldOblique|Bold|Italic|Oblique|Regular|Medium|SemiBold|DemiBold|Light|Thin|Black|PSMT|MT|PS)$/i, '')
    .trim();
  if (!name || /^(g_d\d+_f\d+|f\d+|font\d+)$/i.test(name)) {
    return '';
  }
  const lower = name.toLowerCase();
  if (lower.includes('timesnewroman')) return 'Times New Roman';
  if (lower.includes('arial')) return 'Arial';
  if (lower.includes('calibri')) return 'Calibri';
  if (lower.includes('cambria')) return 'Cambria';
  if (lower.includes('garamond')) return 'Garamond';
  if (lower.includes('georgia')) return 'Georgia';
  if (lower.includes('couriernew')) return 'Courier New';
  if (lower.includes('helvetica')) return 'Helvetica';
  if (lower.includes('verdana')) return 'Verdana';
  if (lower.includes('tahoma')) return 'Tahoma';
  if (lower.includes('trebuchet')) return 'Trebuchet MS';
  if (lower.includes('segoe')) return 'Segoe UI';
  if (lower.includes('roboto')) return 'Roboto';
  if (lower.includes('inter')) return 'Inter';
  return name;
}

export function buildMatchedFontFamilyStack(
  fontFamily: PdfFontFamily,
  detectedFontName?: string,
  loadedFontFaceName?: string
): string {
  const parts: string[] = [];
  if (loadedFontFaceName) {
    parts.push(`"${loadedFontFaceName.replace(/["']/g, '')}"`);
  }
  const cleanDetected = normalizeDetectedFontCssName(detectedFontName);
  if (cleanDetected) {
    parts.push(`"${cleanDetected}"`);
  }
  parts.push(CSS_BASE_FONT_MAP[fontFamily]);
  return parts.join(', ');
}

function isFontFaceLoadedInDocument(fontFaceName: string | undefined): boolean {
  if (!fontFaceName || typeof document === 'undefined' || !document.fonts) return false;
  for (const face of document.fonts) {
    if (
      face.family.replace(/^["']|["']$/g, '') === fontFaceName &&
      (face.status === 'loaded' || face.status === 'loading')
    ) {
      return true;
    }
  }
  return false;
}

function guessFontInfo(
  fontName: string | undefined,
  styleInfo: TextStyleInfo | undefined,
  fontObj: PdfJsFontObj | null | undefined,
  transform: number[]
): {
  fontFamily: PdfFontFamily;
  bold: boolean;
  italic: boolean;
  detectedFontName: string;
  loadedFontFaceName?: string;
  hasExplicitWeight: boolean;
} {
  const resolvedFontObjName = fontObj?.name;
  const cssFamily = fontObj?.cssFontInfo?.fontFamily ?? '';
  const combined = `${fontName ?? ''} ${styleInfo?.fontFamily ?? ''} ${resolvedFontObjName ?? ''} ${cssFamily} ${fontObj?.fallbackName ?? ''}`.toLowerCase();

  let fontFamily: PdfFontFamily = 'helvetica';
  if (
    fontObj?.fallbackName === 'serif' ||
    ((combined.includes('times') ||
      combined.includes('serif') ||
      combined.includes('garamond') ||
      combined.includes('georgia') ||
      combined.includes('cambria') ||
      combined.includes('palatino') ||
      combined.includes('minion') ||
      combined.includes('baskerville') ||
      combined.includes('charter')) &&
      !combined.includes('sans-serif') &&
      !combined.includes('sans'))
  ) {
    fontFamily = 'times';
  } else if (
    fontObj?.fallbackName === 'monospace' ||
    combined.includes('cour') ||
    combined.includes('mono') ||
    combined.includes('consol') ||
    combined.includes('menlo') ||
    combined.includes('code') ||
    combined.includes('inconsolata')
  ) {
    fontFamily = 'courier';
  }

  const nameIndicatesBold =
    combined.includes('bold') ||
    combined.includes('black') ||
    combined.includes('heavy') ||
    combined.includes('semibold') ||
    combined.includes('demi') ||
    combined.includes('extrabold') ||
    /[-_]bd($|[^a-z])/.test(combined) ||
    /-b($|[^a-z])/.test(combined) ||
    /,bold/.test(combined);

  const nameIndicatesRegular =
    combined.includes('regular') ||
    combined.includes('roman') ||
    combined.includes('book') ||
    combined.includes('light') ||
    combined.includes('thin');

  const bold = Boolean(
    fontObj?.bold ||
      fontObj?.black ||
      fontObj?.cssFontInfo?.bold ||
      nameIndicatesBold
  );

  // Detect italic from PDF.js font object, font name, or affine shear (transform[2] / transform[3])
  const shearRatio =
    Math.abs(transform[3]) > 0.01 ? Math.abs(transform[2] / transform[3]) : 0;
  const italic = Boolean(
    fontObj?.italic ||
      fontObj?.cssFontInfo?.italic ||
      combined.includes('italic') ||
      combined.includes('oblique') ||
      combined.includes('slant') ||
      /[-_]it($|[^a-z])/.test(combined) ||
      shearRatio > 0.1
  );

  const candidateLoadedName =
    fontObj && !fontObj.missingFile && !fontObj.isInvalidPDFjsFont
      ? fontObj.loadedName || fontName
      : undefined;
  const loadedFontFaceName = isFontFaceLoadedInDocument(candidateLoadedName)
    ? candidateLoadedName
    : undefined;

  return {
    fontFamily,
    bold,
    italic,
    detectedFontName: resolvedFontObjName || styleInfo?.fontFamily || fontName || 'Helvetica',
    loadedFontFaceName,
    hasExplicitWeight: Boolean(
      fontObj?.bold !== undefined ||
        fontObj?.black !== undefined ||
        nameIndicatesBold ||
        nameIndicatesRegular
    ),
  };
}

/**
 * Samples the surrounding background fill color and interior ink color of a PDF point box
 * from an already-rendered page canvas so in-place edits and whiteouts blend seamlessly
 * into colored headers, shaded tables, and cream paper.
 */
export function sampleRegionColorsFromCanvas(
  canvas: HTMLCanvasElement,
  pageWidthPt: number,
  pageHeightPt: number,
  xPt: number,
  yPt: number,
  widthPt: number,
  heightPt: number
): { backgroundColor: string; inkColor: string; boldHint: boolean } {
  const ctx = canvas.getContext('2d', { willReadFrequently: true });
  if (!ctx || pageWidthPt <= 0 || pageHeightPt <= 0) {
    return { backgroundColor: '#FFFFFF', inkColor: '#111827', boldHint: false };
  }

  const scaleX = canvas.width / pageWidthPt;
  const scaleY = canvas.height / pageHeightPt;

  const rx = Math.max(0, Math.floor(xPt * scaleX));
  const ry = Math.max(0, Math.floor(yPt * scaleY));
  const rw = Math.max(4, Math.min(canvas.width - rx, Math.ceil(widthPt * scaleX)));
  const rh = Math.max(4, Math.min(canvas.height - ry, Math.ceil(heightPt * scaleY)));

  const pad = Math.max(2, Math.round(Math.min(scaleX, scaleY) * 2.5));
  const sx = Math.max(0, rx - pad);
  const sy = Math.max(0, ry - pad);
  const sw = Math.min(canvas.width - sx, rw + pad * 2);
  const sh = Math.min(canvas.height - sy, rh + pad * 2);

  if (sw <= 0 || sh <= 0) {
    return { backgroundColor: '#FFFFFF', inkColor: '#111827', boldHint: false };
  }

  const imgData = ctx.getImageData(sx, sy, sw, sh).data;

  // Sample perimeter pixels (outside the tight text rect) to estimate background fill
  const bgR: number[] = [];
  const bgG: number[] = [];
  const bgB: number[] = [];

  const innerLeft = rx - sx;
  const innerTop = ry - sy;
  const innerRight = innerLeft + rw;
  const innerBottom = innerTop + rh;

  const step = Math.max(1, Math.floor(Math.max(sw, sh) / 48));
  for (let py = 0; py < sh; py += step) {
    for (let px = 0; px < sw; px += step) {
      const isPerimeter =
        px < innerLeft || px >= innerRight || py < innerTop || py >= innerBottom;
      if (!isPerimeter) continue;
      const idx = (py * sw + px) * 4;
      bgR.push(imgData[idx]);
      bgG.push(imgData[idx + 1]);
      bgB.push(imgData[idx + 2]);
    }
  }

  // Fallback to box corners if box touches canvas edge with no perimeter
  if (bgR.length < 4) {
    const corners = [
      [0, 0],
      [sw - 1, 0],
      [0, sh - 1],
      [sw - 1, sh - 1],
    ];
    for (const [cx, cy] of corners) {
      const idx = (cy * sw + cx) * 4;
      bgR.push(imgData[idx]);
      bgG.push(imgData[idx + 1]);
      bgB.push(imgData[idx + 2]);
    }
  }

  let mBgR = median(bgR);
  let mBgG = median(bgG);
  let mBgB = median(bgB);

  // Snap near-pure white paper (#FAFAFA..#FFFFFF) to crisp #FFFFFF
  if (mBgR >= 248 && mBgG >= 248 && mBgB >= 248) {
    mBgR = 255;
    mBgG = 255;
    mBgB = 255;
  }
  const backgroundColor = rgbToHex(mBgR, mBgG, mBgB);

  // Sample interior pixels that contrast with backgroundColor to find exact core glyph ink color
  const inkPixels: Array<{ r: number; g: number; b: number; dist: number }> = [];
  let sampledInteriorCount = 0;
  let strongInkCount = 0;

  const iStepX = Math.max(1, Math.floor(rw / 300));
  const iStepY = 1;
  for (let py = Math.max(0, innerTop); py < Math.min(sh, innerBottom); py += iStepY) {
    for (let px = Math.max(0, innerLeft); px < Math.min(sw, innerRight); px += iStepX) {
      sampledInteriorCount++;
      const idx = (py * sw + px) * 4;
      const r = imgData[idx];
      const g = imgData[idx + 1];
      const b = imgData[idx + 2];
      const dist = Math.hypot(r - mBgR, g - mBgG, b - mBgB);
      if (dist > 28) {
        strongInkCount++;
        inkPixels.push({ r, g, b, dist });
      }
    }
  }

  let inkColor = mBgR + mBgG + mBgB < 380 ? '#FFFFFF' : '#000000';
  if (inkPixels.length >= 2) {
    // Take top 20% highest-contrast pixels (core glyph interiors, immune to anti-aliased gray fringes)
    inkPixels.sort((a, b) => b.dist - a.dist);
    const core = inkPixels.slice(0, Math.max(2, Math.ceil(inkPixels.length * 0.2)));
    const iR = median(core.map((p) => p.r));
    const iG = median(core.map((p) => p.g));
    const iB = median(core.map((p) => p.b));
    if (iR < 18 && iG < 18 && iB < 18) {
      inkColor = '#000000';
    } else if (iR > 244 && iG > 244 && iB > 244) {
      inkColor = '#FFFFFF';
    } else {
      inkColor = rgbToHex(iR, iG, iB);
    }
  }

  const inkDensity = sampledInteriorCount > 0 ? strongInkCount / sampledInteriorCount : 0;
  return {
    backgroundColor,
    inkColor,
    boldHint: inkDensity > 0.42,
  };
}

function multiplyTransform(m1: number[], m2: number[]): number[] {
  return [
    m1[0] * m2[0] + m1[2] * m2[1],
    m1[1] * m2[0] + m1[3] * m2[1],
    m1[0] * m2[2] + m1[2] * m2[3],
    m1[1] * m2[2] + m1[3] * m2[3],
    m1[0] * m2[4] + m1[2] * m2[5] + m1[4],
    m1[1] * m2[4] + m1[3] * m2[5] + m1[5],
  ];
}

function transformPoint(m: number[], x: number, y: number): [number, number] {
  return [m[0] * x + m[2] * y + m[4], m[1] * x + m[3] * y + m[5]];
}

function cropCanvasRegionToPng(
  canvas: HTMLCanvasElement,
  pageWidthPt: number,
  pageHeightPt: number,
  xPt: number,
  yPt: number,
  widthPt: number,
  heightPt: number
): string {
  const scaleX = canvas.width / Math.max(pageWidthPt, 1);
  const scaleY = canvas.height / Math.max(pageHeightPt, 1);
  const sx = Math.max(0, Math.floor(xPt * scaleX));
  const sy = Math.max(0, Math.floor(yPt * scaleY));
  const sw = Math.max(2, Math.min(canvas.width - sx, Math.ceil(widthPt * scaleX)));
  const sh = Math.max(2, Math.min(canvas.height - sy, Math.ceil(heightPt * scaleY)));

  const out = document.createElement('canvas');
  out.width = sw;
  out.height = sh;
  const oCtx = out.getContext('2d');
  if (oCtx) {
    oCtx.drawImage(canvas, sx, sy, sw, sh, 0, 0, sw, sh);
  }
  return out.toDataURL('image/png');
}

/**
 * Inspects a PDF page's operator list to locate embedded logos, photos, stamps, and graphics
 * with their exact bounding boxes in top-left PDF points, crops crisp previews, and samples
 * surrounding background fill colors for seamless moving or 1-click deletion.
 */
async function extractDetectedMediaFromPage(
  page: pdfjsLib.PDFPageProxy,
  pageIndex: number,
  baseViewportTransform: number[],
  pageWidthPt: number,
  pageHeightPt: number,
  renderedCanvas: HTMLCanvasElement
): Promise<DetectedPdfMediaItem[]> {
  try {
    const opList = await page.getOperatorList();
    const OPS = pdfjsLib.OPS as Record<string, number>;
    const stack: number[][] = [];
    let ctm = [...baseViewportTransform];

    const rawBoxes: Array<{ xPt: number; yPt: number; widthPt: number; heightPt: number }> = [];

    for (let k = 0; k < opList.fnArray.length; k++) {
      const fn = opList.fnArray[k];
      const args = opList.argsArray[k];

      if (fn === OPS.save) {
        stack.push([...ctm]);
      } else if (fn === OPS.restore) {
        const popped = stack.pop();
        if (popped) ctm = popped;
      } else if (fn === OPS.transform && Array.isArray(args) && args.length >= 6) {
        ctm = multiplyTransform(ctm, args as number[]);
      } else if (fn === OPS.paintFormXObjectBegin) {
        stack.push([...ctm]);
        if (Array.isArray(args) && Array.isArray(args[0]) && args[0].length >= 6) {
          ctm = multiplyTransform(ctm, args[0] as number[]);
        }
      } else if (fn === OPS.paintFormXObjectEnd) {
        const popped = stack.pop();
        if (popped) ctm = popped;
      } else if (
        fn === OPS.paintImageXObject ||
        fn === OPS.paintInlineImageXObject ||
        fn === OPS.paintImageMaskXObject ||
        fn === OPS.paintImageXObjectRepeat
      ) {
        const p0 = transformPoint(ctm, 0, 0);
        const p1 = transformPoint(ctm, 1, 0);
        const p2 = transformPoint(ctm, 0, 1);
        const p3 = transformPoint(ctm, 1, 1);
        const minX = Math.max(0, Math.min(p0[0], p1[0], p2[0], p3[0]));
        const maxX = Math.min(pageWidthPt, Math.max(p0[0], p1[0], p2[0], p3[0]));
        const minY = Math.max(0, Math.min(p0[1], p1[1], p2[1], p3[1]));
        const maxY = Math.min(pageHeightPt, Math.max(p0[1], p1[1], p2[1], p3[1]));
        const w = maxX - minX;
        const h = maxY - minY;

        // Ignore tiny decorative specks (<14pt) and full-page scan backdrops (>88% of page)
        const isTooSmall = w < 14 || h < 14;
        const isFullPageBackdrop = w > pageWidthPt * 0.88 && h > pageHeightPt * 0.88;
        if (!isTooSmall && !isFullPageBackdrop) {
          rawBoxes.push({ xPt: minX, yPt: minY, widthPt: w, heightPt: h });
        }
      }
    }

    // Deduplicate overlapping identical image/mask rects
    const deduped: Array<{ xPt: number; yPt: number; widthPt: number; heightPt: number }> = [];
    for (const box of rawBoxes) {
      const duplicate = deduped.some(
        (existing) =>
          Math.abs(existing.xPt - box.xPt) < 4 &&
          Math.abs(existing.yPt - box.yPt) < 4 &&
          Math.abs(existing.widthPt - box.widthPt) < 6 &&
          Math.abs(existing.heightPt - box.heightPt) < 6
      );
      if (!duplicate) deduped.push(box);
    }

    // Cap to 32 media items per page for crisp interaction
    return deduped.slice(0, 32).map((box, idx) => {
      const sampled = sampleRegionColorsFromCanvas(
        renderedCanvas,
        pageWidthPt,
        pageHeightPt,
        box.xPt,
        box.yPt,
        box.widthPt,
        box.heightPt
      );
      const previewDataUrl = cropCanvasRegionToPng(
        renderedCanvas,
        pageWidthPt,
        pageHeightPt,
        box.xPt,
        box.yPt,
        box.widthPt,
        box.heightPt
      );
      return {
        id: `p${pageIndex}-m${idx}`,
        pageIndex,
        xPt: Math.round(box.xPt * 10) / 10,
        yPt: Math.round(box.yPt * 10) / 10,
        widthPt: Math.round(box.widthPt * 10) / 10,
        heightPt: Math.round(box.heightPt * 10) / 10,
        previewDataUrl,
        maskColor: sampled.backgroundColor,
        kind: 'image',
      };
    });
  } catch {
    return [];
  }
}

/**
 * Loads an existing PDF via pdfjs-dist, renders crisp page canvases + thumbnails,
 * detects native text runs with exact matched font/weight/italic/color/background,
 * and detects embedded images/logos for direct move/resize/replace/delete manipulation.
 */
export async function loadPdfForEditing(
  filename: string,
  bytes: Uint8Array,
  onProgress?: (ratio: number, message: string) => void,
  sourceKind: 'pdf' | 'image' = 'pdf'
): Promise<LoadedEditablePdf> {
  const copy = new Uint8Array(bytes.byteLength);
  copy.set(bytes);
  const loadingTask = pdfjsLib.getDocument({ data: copy, wasmUrl: PDFJS_WASM_URL });
  const pdf = await loadingTask.promise;
  const pageCount = pdf.numPages;
  const pages: LoadedEditablePdfPage[] = [];

  for (let i = 1; i <= pageCount; i++) {
    onProgress?.(i / (pageCount + 1), `Loading page ${i} of ${pageCount}…`);
    const page = await pdf.getPage(i);
    const baseViewport = page.getViewport({ scale: 1 });
    const widthPt = baseViewport.width;
    const heightPt = baseViewport.height;

    // Render crisp preview (up to 1.8x scale, capped at 1280px width for fast load + sharp text)
    const previewScale = Math.min(1.8, 1280 / Math.max(widthPt, 1));
    const previewViewport = page.getViewport({ scale: previewScale });
    const canvas = document.createElement('canvas');
    canvas.width = Math.max(1, Math.round(previewViewport.width));
    canvas.height = Math.max(1, Math.round(previewViewport.height));
    const ctx = canvas.getContext('2d', { willReadFrequently: true });
    if (ctx) {
      ctx.fillStyle = '#FFFFFF';
      ctx.fillRect(0, 0, canvas.width, canvas.height);
      await page.render({ canvasContext: ctx, viewport: previewViewport, canvas }).promise;
    }
    if (i === 1 && typeof document !== 'undefined' && document.fonts?.ready) {
      await document.fonts.ready;
    }
    const previewDataUrl = canvas.toDataURL('image/jpeg', 0.9);

    // Compact thumbnail by fast downsampling from the already-rendered page canvas (<1ms)
    const thumbScale = Math.min(0.45, 220 / Math.max(widthPt, 1));
    const thumbCanvas = document.createElement('canvas');
    thumbCanvas.width = Math.max(1, Math.round(widthPt * thumbScale));
    thumbCanvas.height = Math.max(1, Math.round(heightPt * thumbScale));
    const tCtx = thumbCanvas.getContext('2d');
    if (tCtx) {
      tCtx.fillStyle = '#FFFFFF';
      tCtx.fillRect(0, 0, thumbCanvas.width, thumbCanvas.height);
      tCtx.imageSmoothingEnabled = true;
      tCtx.imageSmoothingQuality = 'high';
      tCtx.drawImage(canvas, 0, 0, thumbCanvas.width, thumbCanvas.height);
    }
    const thumbnailDataUrl = thumbCanvas.toDataURL('image/jpeg', 0.78);
    thumbCanvas.width = 0;
    thumbCanvas.height = 0;

    // Extract native text runs with font style + pixel-sampled colors
    const textContent = await page.getTextContent();
    const stylesMap = (textContent.styles ?? {}) as Record<string, TextStyleInfo>;
    const rawItems: Array<{
      xPt: number;
      yPt: number;
      widthPt: number;
      heightPt: number;
      fontSizePt: number;
      text: string;
      fontFamily: PdfFontFamily;
      bold: boolean;
      italic: boolean;
      detectedFontName: string;
      loadedFontFaceName?: string;
      hasExplicitWeight: boolean;
    }> = [];

    for (const raw of textContent.items as RawTextItem[]) {
      if (!raw || typeof raw.str !== 'string' || !raw.str.trim()) continue;
      const t = raw.transform;
      if (!Array.isArray(t) || t.length < 6) continue;
      // Map PDF user-space text matrix into top-left viewport coordinates accurately
      const vt = multiplyTransform(baseViewport.transform, t);
      // Prefer vertical glyph scale (vt[2], vt[3]) or raw.height so horizontally condensed text stays full size
      const verticalScale = Math.hypot(vt[2], vt[3]) || Math.hypot(t[2], t[3]);
      const horizScale = Math.hypot(vt[0], vt[1]) || Math.hypot(t[0], t[1]);
      const fontSizePt = Math.max(
        6,
        Math.min(72, verticalScale || raw.height || horizScale || 11)
      );
      const styleEntry = raw.fontName ? stylesMap[raw.fontName] : undefined;
      const ascentRatio =
        styleEntry?.ascent && styleEntry.ascent > 0.55 && styleEntry.ascent < 1.15
          ? styleEntry.ascent
          : 0.88;
      const xPt = vt[4];
      const baselineTopY = vt[5];
      const heightPt = Math.max(fontSizePt * 1.15, raw.height || fontSizePt * 1.15);
      const topY = Math.max(0, baselineTopY - fontSizePt * ascentRatio);
      const itemWidthPt = Math.max(fontSizePt * 0.6, raw.width || raw.str.length * fontSizePt * 0.52);

      // Resolve the embedded PDF font's real descriptor + FontFace via page.commonObjs
      let fontObj: PdfJsFontObj | null = null;
      if (raw.fontName && page.commonObjs?.has(raw.fontName)) {
        try {
          fontObj = page.commonObjs.get(raw.fontName) as PdfJsFontObj | null;
        } catch {
          fontObj = null;
        }
      }

      const fontInfo = guessFontInfo(raw.fontName, styleEntry, fontObj, t);

      rawItems.push({
        xPt,
        yPt: topY,
        widthPt: itemWidthPt,
        heightPt,
        fontSizePt,
        text: raw.str,
        fontFamily: fontInfo.fontFamily,
        bold: fontInfo.bold,
        italic: fontInfo.italic,
        detectedFontName: fontInfo.detectedFontName,
        loadedFontFaceName: fontInfo.loadedFontFaceName,
        hasExplicitWeight: fontInfo.hasExplicitWeight,
      });
    }

    // Group adjacent spans on the same baseline with matching font, size, and style into editable lines
    rawItems.sort((a, b) =>
      Math.abs(a.yPt - b.yPt) <= Math.max(a.fontSizePt, b.fontSizePt) * 0.45
        ? a.xPt - b.xPt
        : a.yPt - b.yPt
    );

    const detectedRuns: Array<DetectedPdfTextRun & { _hasExplicitWeight?: boolean }> = [];
    for (const item of rawItems) {
      const prev = detectedRuns[detectedRuns.length - 1];
      const sameLine =
        prev &&
        Math.abs(prev.yPt - item.yPt) <= Math.max(prev.fontSizePt, item.fontSizePt) * 0.4 &&
        Math.abs(prev.fontSizePt - item.fontSizePt) <= 0.3 &&
        prev.fontFamily === item.fontFamily &&
        prev.loadedFontFaceName === item.loadedFontFaceName &&
        normalizeDetectedFontCssName(prev.detectedFontName) ===
          normalizeDetectedFontCssName(item.detectedFontName) &&
        Boolean(prev.bold) === item.bold &&
        Boolean(prev.italic) === item.italic &&
        item.xPt - (prev.xPt + prev.widthPt) <= prev.fontSizePt * 2.2 &&
        item.xPt >= prev.xPt - 4;

      if (sameLine && prev) {
        const gap = item.xPt - (prev.xPt + prev.widthPt);
        const spacer =
          gap > prev.fontSizePt * 0.18 && !prev.text.endsWith(' ') && !item.text.startsWith(' ')
            ? ' '
            : '';
        prev.text = `${prev.text}${spacer}${item.text}`;
        const rightEdge = Math.max(prev.xPt + prev.widthPt, item.xPt + item.widthPt);
        prev.widthPt = rightEdge - prev.xPt;
        prev.heightPt = Math.max(prev.heightPt, item.heightPt);
      } else {
        detectedRuns.push({
          id: `p${i - 1}-r${detectedRuns.length}`,
          pageIndex: i - 1,
          xPt: item.xPt,
          yPt: item.yPt,
          widthPt: item.widthPt,
          heightPt: item.heightPt,
          text: item.text,
          fontSizePt: Math.round(item.fontSizePt * 100) / 100,
          fontFamily: item.fontFamily,
          bold: item.bold,
          italic: item.italic,
          detectedFontName: item.detectedFontName,
          loadedFontFaceName: item.loadedFontFaceName,
          _hasExplicitWeight: item.hasExplicitWeight,
        });
      }
    }

    // Sample exact original ink & background fill colors for every detected text line
    for (const run of detectedRuns) {
      const sampled = sampleRegionColorsFromCanvas(
        canvas,
        widthPt,
        heightPt,
        run.xPt,
        run.yPt,
        run.widthPt,
        run.heightPt
      );
      run.color = sampled.inkColor;
      run.backgroundColor = sampled.backgroundColor;
      if (!run.bold && !run._hasExplicitWeight && sampled.boldHint && run.text.trim().length >= 3) {
        run.bold = true;
      }
      delete run._hasExplicitWeight;
    }

    // Detect embedded images/logos/photos (skip on single-image wrapped pages where user uses Lift Area)
    const detectedMedia =
      sourceKind === 'image'
        ? []
        : await extractDetectedMediaFromPage(
            page,
            i - 1,
            baseViewport.transform,
            widthPt,
            heightPt,
            canvas
          );

    pages.push({
      pageIndex: i - 1,
      widthPt,
      heightPt,
      previewDataUrl,
      thumbnailDataUrl,
      detectedRuns,
      detectedMedia,
      isRasterPage: detectedRuns.length === 0,
    });
    canvas.width = 0;
    canvas.height = 0;
    page.cleanup?.();
    // Yield between pages so editor remains silky smooth during multi-page opens
    await new Promise<void>((r) => window.setTimeout(r, 0));
  }

  await (pdf as unknown as { destroy?: () => Promise<void> }).destroy?.().catch(() => {});
  onProgress?.(1, 'Ready');
  return {
    filename,
    bytes,
    pageCount,
    pages,
    sourceKind,
  };
}

/**
 * Loads a data URL into an HTMLImageElement.
 */
function loadImageFromUrl(url: string): Promise<HTMLImageElement> {
  return new Promise((resolve, reject) => {
    const img = new Image();
    img.onload = () => resolve(img);
    img.onerror = () => reject(new Error('Failed to decode image.'));
    img.src = url;
  });
}

/**
 * Converts an uploaded image file (PNG, JPEG, WebP, etc.) into a clean proportional PDF
 * so users can edit images seamlessly inside the PDF Editor and save as PDF.
 */
export async function convertImageFileToPdfBytes(
  file: File
): Promise<{ filename: string; bytes: Uint8Array }> {
  const lower = file.name.toLowerCase();
  const isPng = file.type === 'image/png' || lower.endsWith('.png');
  const isJpeg = file.type === 'image/jpeg' || lower.endsWith('.jpg') || lower.endsWith('.jpeg');

  let imageBytes: Uint8Array;
  let mime: 'png' | 'jpeg';

  if (isPng || isJpeg) {
    imageBytes = new Uint8Array(await file.arrayBuffer());
    mime = isPng ? 'png' : 'jpeg';
  } else {
    // Transcode WebP / GIF / BMP via offscreen canvas into PNG
    const objectUrl = URL.createObjectURL(file);
    try {
      const img = await loadImageFromUrl(objectUrl);
      const canvas = document.createElement('canvas');
      canvas.width = Math.max(1, img.naturalWidth);
      canvas.height = Math.max(1, img.naturalHeight);
      const ctx = canvas.getContext('2d');
      if (ctx) {
        ctx.fillStyle = '#FFFFFF';
        ctx.fillRect(0, 0, canvas.width, canvas.height);
        ctx.drawImage(img, 0, 0);
      }
      const pngDataUrl = canvas.toDataURL('image/png');
      const base64 = pngDataUrl.split(',')[1] ?? '';
      const bin = atob(base64);
      imageBytes = new Uint8Array(bin.length);
      for (let i = 0; i < bin.length; i++) imageBytes[i] = bin.charCodeAt(i);
      mime = 'png';
    } finally {
      URL.revokeObjectURL(objectUrl);
    }
  }

  const pdfBytes = await wrapImageBytesAsPdf(imageBytes, mime);
  const stem = file.name.replace(/\.(png|jpe?g|webp|gif|bmp)$/i, '') || 'imported-image';
  return {
    filename: `${stem}.pdf`,
    bytes: pdfBytes,
  };
}

/**
 * Reads an image file (for Insert Image or Replace Media) and normalizes it to a PNG or JPEG
 * data URL along with its natural pixel dimensions.
 */
export async function readImageFileAsPdfReadyDataUrl(
  file: File
): Promise<{ src: string; widthPx: number; heightPx: number }> {
  const objectUrl = URL.createObjectURL(file);
  try {
    const img = await loadImageFromUrl(objectUrl);
    const widthPx = Math.max(1, img.naturalWidth);
    const heightPx = Math.max(1, img.naturalHeight);
    const lower = file.name.toLowerCase();
    const isJpeg = file.type === 'image/jpeg' || lower.endsWith('.jpg') || lower.endsWith('.jpeg');
    const isPng = file.type === 'image/png' || lower.endsWith('.png');

    if (isPng || isJpeg) {
      const dataUrl = await new Promise<string>((resolve, reject) => {
        const reader = new FileReader();
        reader.onload = () => resolve(String(reader.result ?? ''));
        reader.onerror = () => reject(new Error('Could not read image file.'));
        reader.readAsDataURL(file);
      });
      return { src: dataUrl, widthPx, heightPx };
    }

    const canvas = document.createElement('canvas');
    canvas.width = widthPx;
    canvas.height = heightPx;
    const ctx = canvas.getContext('2d');
    if (ctx) {
      ctx.drawImage(img, 0, 0);
    }
    return { src: canvas.toDataURL('image/png'), widthPx, heightPx };
  } finally {
    URL.revokeObjectURL(objectUrl);
  }
}

/**
 * Crops a rectangular region from a rendered page preview data URL and samples its surrounding
 * background color — powers "Smart Lift / Cut Area" so users can grab, move, resize, replace,
 * or delete any logo, stamp, icon, or photo on scanned PDFs and imported images.
 */
export async function cropRegionFromPreviewDataUrl(
  previewDataUrl: string,
  pageWidthPt: number,
  pageHeightPt: number,
  xPt: number,
  yPt: number,
  widthPt: number,
  heightPt: number
): Promise<{ src: string; maskColor: string }> {
  const img = await loadImageFromUrl(previewDataUrl);
  const canvas = document.createElement('canvas');
  canvas.width = Math.max(1, img.naturalWidth);
  canvas.height = Math.max(1, img.naturalHeight);
  const ctx = canvas.getContext('2d', { willReadFrequently: true });
  if (!ctx) return { src: previewDataUrl, maskColor: '#FFFFFF' };
  ctx.drawImage(img, 0, 0);

  const sampled = sampleRegionColorsFromCanvas(
    canvas,
    pageWidthPt,
    pageHeightPt,
    xPt,
    yPt,
    widthPt,
    heightPt
  );
  const src = cropCanvasRegionToPng(
    canvas,
    pageWidthPt,
    pageHeightPt,
    xPt,
    yPt,
    widthPt,
    heightPt
  );
  return { src, maskColor: sampled.backgroundColor };
}

/**
 * Samples background fill & ink color around a PDF point box from a page's preview image —
 * used for smart auto-matched Whiteout and double-click text placement on scans/images.
 */
export async function sampleRegionColorsFromPreviewDataUrl(
  previewDataUrl: string,
  pageWidthPt: number,
  pageHeightPt: number,
  xPt: number,
  yPt: number,
  widthPt: number,
  heightPt: number
): Promise<{ backgroundColor: string; inkColor: string }> {
  const img = await loadImageFromUrl(previewDataUrl);
  const canvas = document.createElement('canvas');
  canvas.width = Math.max(1, img.naturalWidth);
  canvas.height = Math.max(1, img.naturalHeight);
  const ctx = canvas.getContext('2d', { willReadFrequently: true });
  if (!ctx) return { backgroundColor: '#FFFFFF', inkColor: '#111827' };
  ctx.drawImage(img, 0, 0);
  const { backgroundColor, inkColor } = sampleRegionColorsFromCanvas(
    canvas,
    pageWidthPt,
    pageHeightPt,
    xPt,
    yPt,
    widthPt,
    heightPt
  );
  return { backgroundColor, inkColor };
}
