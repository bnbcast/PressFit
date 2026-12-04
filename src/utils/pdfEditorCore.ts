import {
  PDFDocument,
  PDFName,
  PDFPage,
  PDFString,
  StandardFonts,
  concatTransformationMatrix,
  popGraphicsState,
  pushGraphicsState,
  rgb,
  type PDFFont,
  type RGB,
} from 'pdf-lib';
import type {
  AddTextAnnotation,
  DetectedPdfTextRun,
  EditorShapeKind,
  ImageAnnotation,
  PageSetupConfig,
  PdfDetailedSearchMatch,
  PdfFontFamily,
  PdfPageAnnotation,
  PdfSearchMatch,
  PdfTextAlign,
  ReplaceTextAnnotation,
  ShapeAnnotation,
  TiptapJsonNode,
  TiptapMark,
} from '../types/editor';
import { parseListPrefix } from './listContinuation';

export const DEFAULT_PAGE_SETUP: PageSetupConfig = {
  size: 'a4',
  orientation: 'portrait',
  margin: 'standard',
  lineHeight: 1.45,
  headerText: '',
  footerText: '',
  showPageNumbers: true,
};

export interface PageGeometry {
  widthPt: number;
  heightPt: number;
  marginPt: number;
  contentWidthPt: number;
}

export function getPageDimensionsPt(setup: PageSetupConfig): PageGeometry {
  const baseWidth = setup.size === 'letter' ? 612 : 595.28;
  const baseHeight = setup.size === 'letter' ? 792 : 841.89;
  const widthPt = setup.orientation === 'landscape' ? baseHeight : baseWidth;
  const heightPt = setup.orientation === 'landscape' ? baseWidth : baseHeight;
  const marginPt =
    setup.margin === 'narrow' ? 36 : setup.margin === 'wide' ? 72 : 54;
  return {
    widthPt,
    heightPt,
    marginPt,
    contentWidthPt: Math.max(120, widthPt - marginPt * 2),
  };
}

/**
 * Normalizes Unicode characters outside WinAnsi so pdf-lib StandardFonts
 * never throw encoding errors on smart quotes, dashes, bullets, or arrows.
 */
export function sanitizePdfText(input: string): string {
  return input
    .replace(/\u2018|\u2019/g, "'")
    .replace(/\u201C|\u201D/g, '"')
    .replace(/\u2013/g, '-')
    .replace(/\u2014/g, '--')
    .replace(/\u2026/g, '...')
    .replace(/\u2022/g, '*')
    .replace(/\u00A0/g, ' ')
    .replace(/\u2192/g, '->')
    .replace(/\u2190/g, '<-')
    .replace(/\u2264/g, '<=')
    .replace(/\u2265/g, '>=')
    .replace(/\u2713|\u2714/g, 'x')
    .replace(/\t/g, '    ')
    .replace(/[^\x20-\x7E\xA0-\xFF]/g, '?');
}

export function parseHexColorRgb(color: string | undefined | null, fallback = '#111827'): RGB {
  const raw = (color || fallback).trim();
  const hexMatch = /^#([0-9a-f]{3}|[0-9a-f]{6})$/i.exec(raw);
  if (hexMatch) {
    let hex = hexMatch[1];
    if (hex.length === 3) {
      hex = hex
        .split('')
        .map((c) => c + c)
        .join('');
    }
    const r = parseInt(hex.slice(0, 2), 16) / 255;
    const g = parseInt(hex.slice(2, 4), 16) / 255;
    const b = parseInt(hex.slice(4, 6), 16) / 255;
    return rgb(r, g, b);
  }
  const rgbMatch = /^rgba?\(\s*(\d+)\s*,\s*(\d+)\s*,\s*(\d+)/i.exec(raw);
  if (rgbMatch) {
    return rgb(
      Math.min(255, Number(rgbMatch[1])) / 255,
      Math.min(255, Number(rgbMatch[2])) / 255,
      Math.min(255, Number(rgbMatch[3])) / 255
    );
  }
  if (raw !== fallback) {
    return parseHexColorRgb(fallback, '#111827');
  }
  return rgb(0.067, 0.094, 0.153);
}

export function normalizeFontFamilyName(raw: unknown): PdfFontFamily {
  const str = typeof raw === 'string' ? raw.toLowerCase() : '';
  if (str.includes('serif') || str.includes('times') || str.includes('georgia')) {
    return 'times';
  }
  if (
    str.includes('mono') ||
    str.includes('courier') ||
    str.includes('consolas') ||
    str.includes('menlo')
  ) {
    return 'courier';
  }
  return 'helvetica';
}

const CSS_BASE_FONT_MAP: Record<PdfFontFamily, string> = {
  helvetica: 'Arial, Helvetica, "Liberation Sans", sans-serif',
  times: '"Times New Roman", Times, "Liberation Serif", serif',
  courier: '"Courier New", Courier, "Liberation Mono", "DejaVu Sans Mono", monospace',
};

const FONT_COVERAGE_CANVAS_SIZE = 32;
const fontFaceGlyphCache = new Map<string, boolean>();
let fontCoverageCanvasA: HTMLCanvasElement | null = null;
let fontCoverageCanvasB: HTMLCanvasElement | null = null;

function getFontFaceStatus(fontFaceName: string | undefined): 'loaded' | 'loading' | 'none' {
  if (!fontFaceName || typeof document === 'undefined' || !document.fonts) return 'none';
  const normalizedTarget = fontFaceName.replace(/^["']|["']$/g, '').trim();
  if (!normalizedTarget) return 'none';
  let foundLoading = false;
  for (const face of document.fonts) {
    if (face.family.replace(/^["']|["']$/g, '').trim() === normalizedTarget) {
      if (face.status === 'loaded') return 'loaded';
      if (face.status === 'loading') foundLoading = true;
    }
  }
  return foundLoading ? 'loading' : 'none';
}

export function isFontFaceLoadedInDocument(fontFaceName: string | undefined): boolean {
  return getFontFaceStatus(fontFaceName) !== 'none';
}

function isCharCoveredByFontFace(fontFaceName: string, ch: string): boolean {
  const safeFace = fontFaceName.replace(/["']/g, '').trim();
  if (!safeFace || !ch) return false;
  const cacheKey = `${safeFace}\0${ch}`;
  const cached = fontFaceGlyphCache.get(cacheKey);
  if (cached !== undefined) return cached;

  if (typeof document === 'undefined') {
    return false;
  }

  if (!fontCoverageCanvasA) {
    fontCoverageCanvasA = document.createElement('canvas');
    fontCoverageCanvasA.width = FONT_COVERAGE_CANVAS_SIZE;
    fontCoverageCanvasA.height = FONT_COVERAGE_CANVAS_SIZE;
  }
  if (!fontCoverageCanvasB) {
    fontCoverageCanvasB = document.createElement('canvas');
    fontCoverageCanvasB.width = FONT_COVERAGE_CANVAS_SIZE;
    fontCoverageCanvasB.height = FONT_COVERAGE_CANVAS_SIZE;
  }
  const ctxA = fontCoverageCanvasA.getContext('2d', { willReadFrequently: true });
  const ctxB = fontCoverageCanvasB.getContext('2d', { willReadFrequently: true });
  if (!ctxA || !ctxB) return false;

  const fontA = `20px "${safeFace}", "Courier New", monospace`;
  const fontB = `20px "${safeFace}", "Arial", sans-serif`;

  ctxA.font = fontA;
  ctxB.font = fontB;
  const wA = ctxA.measureText(ch).width;
  const wB = ctxB.measureText(ch).width;
  const faceReady = getFontFaceStatus(safeFace) === 'loaded';
  if (Math.abs(wA - wB) > 0.05) {
    if (faceReady) fontFaceGlyphCache.set(cacheKey, false);
    return false;
  }

  ctxA.clearRect(0, 0, FONT_COVERAGE_CANVAS_SIZE, FONT_COVERAGE_CANVAS_SIZE);
  ctxB.clearRect(0, 0, FONT_COVERAGE_CANVAS_SIZE, FONT_COVERAGE_CANVAS_SIZE);
  ctxA.fillStyle = '#000000';
  ctxB.fillStyle = '#000000';
  ctxA.textBaseline = 'top';
  ctxB.textBaseline = 'top';
  ctxA.fillText(ch, 2, 2);
  ctxB.fillText(ch, 2, 2);

  const dataA = ctxA.getImageData(0, 0, FONT_COVERAGE_CANVAS_SIZE, FONT_COVERAGE_CANVAS_SIZE).data;
  const dataB = ctxB.getImageData(0, 0, FONT_COVERAGE_CANVAS_SIZE, FONT_COVERAGE_CANVAS_SIZE).data;

  let same = true;
  for (let i = 3; i < dataA.length; i += 4) {
    if (Math.abs(dataA[i] - dataB[i]) > 4) {
      same = false;
      break;
    }
  }
  if (faceReady) {
    fontFaceGlyphCache.set(cacheKey, same);
  }
  return same;
}

/**
 * Checks whether every visible (non-whitespace) glyph in `text` exists inside the
 * PDF's embedded subset FontFace. If any newly typed character (like "7" in a PDF
 * subset font that only embedded "2026") is missing, returns false so the editor
 * renders the entire box uniformly instead of falling back per-character.
 */
export function hasFontFaceGlyphCoverage(
  loadedFontFaceName: string | undefined,
  text: string
): boolean {
  if (!loadedFontFaceName || !text) return false;
  if (!isFontFaceLoadedInDocument(loadedFontFaceName)) return false;

  for (const ch of text) {
    if (/\s/.test(ch)) continue;
    if (!isCharCoveredByFontFace(loadedFontFaceName, ch)) {
      return false;
    }
  }
  return true;
}

export function detectMonospaceViaFontFace(fontFaceName: string): boolean {
  if (typeof document === 'undefined' || !isFontFaceLoadedInDocument(fontFaceName)) return false;
  if (!fontCoverageCanvasA) {
    fontCoverageCanvasA = document.createElement('canvas');
    fontCoverageCanvasA.width = FONT_COVERAGE_CANVAS_SIZE;
    fontCoverageCanvasA.height = FONT_COVERAGE_CANVAS_SIZE;
  }
  const ctx = fontCoverageCanvasA.getContext('2d', { willReadFrequently: true });
  if (!ctx) return false;
  const safeFace = fontFaceName.replace(/["']/g, '').trim();
  ctx.font = `20px "${safeFace}", sans-serif`;

  const pairs: Array<[string, string]> = [
    ['i', 'W'],
    ['l', 'M'],
    ['I', 'M'],
    ['.', 'W'],
    [':', 'M'],
    ['/', 'M'],
  ];
  for (const [narrow, wide] of pairs) {
    if (
      isCharCoveredByFontFace(safeFace, narrow) &&
      isCharCoveredByFontFace(safeFace, wide)
    ) {
      const wn = ctx.measureText(narrow).width;
      const ww = ctx.measureText(wide).width;
      if (ww > 0 && Math.abs(ww - wn) / ww < 0.08) {
        return true;
      }
      return false;
    }
  }
  return false;
}

/**
 * Strips PDF subset prefixes (e.g., "ABCDEF+Calibri-BoldMT") and style suffixes
 * so we get a clean system/web font name fallback for exact line metrics.
 */
export function normalizeDetectedFontCssName(rawName?: string): string {
  if (!rawName) return '';
  let name = rawName.replace(/^[A-Z]{6}\+/, '').replace(/["']/g, '').trim();
  if (!name) return '';
  name = name.split(',')[0].trim();
  let prev = '';
  while (name !== prev) {
    prev = name;
    name = name
      .replace(
        /(?:[-_\s](?:BoldItalic|BoldOblique|ExtraBold|UltraBold|ExtraLight|UltraLight|SemiBold|DemiBold|Condensed|Bold|Italic|Oblique|Regular|Roman|Book|Medium|Light|Thin|Black|Heavy|Cond|PSMT|MT|PS|BT|Std|\d{3})|(?:BoldItalic|BoldOblique|ExtraBold|UltraBold|ExtraLight|UltraLight|SemiBold|DemiBold|Condensed|Bold|Italic|Oblique|Regular|Medium|Light|Thin|Black|Heavy|Cond|PSMT|MT|PS|BT|Std|\d{3}))$/i,
        ''
      )
      .trim();
  }
  if (
    !name ||
    /^(g_d\d+_f\d+|f\d+|font\d+|tt\d+|sans-serif|serif|monospace|cursive|fantasy|system-ui|ui-sans-serif|ui-serif|ui-monospace)$/i.test(
      name
    )
  ) {
    return '';
  }
  const lower = name.toLowerCase().replace(/[\s_-]+/g, '');
  if (lower.includes('timesnewroman') || lower === 'times') return 'Times New Roman';
  if (lower.includes('liberationmono')) return 'Liberation Mono';
  if (lower.includes('dejavusansmono')) return 'DejaVu Sans Mono';
  if (lower.includes('nimbusmono')) return 'Courier New';
  if (lower.includes('couriernew') || lower === 'courier' || lower === 'courierstd') {
    return 'Courier New';
  }
  if (lower.includes('liberationsans')) return 'Liberation Sans';
  if (lower.includes('liberationserif')) return 'Liberation Serif';
  if (lower.includes('dejavusans')) return 'DejaVu Sans';
  if (lower.includes('dejavuserif')) return 'DejaVu Serif';
  if (lower.includes('arialnarrow')) return 'Arial Narrow';
  if (lower.includes('arialblack')) return 'Arial Black';
  if (lower.includes('arial')) return 'Arial';
  if (lower.includes('calibri')) return 'Calibri';
  if (lower.includes('cambria')) return 'Cambria';
  if (lower.includes('candara')) return 'Candara';
  if (lower.includes('consolas')) return 'Consolas';
  if (lower.includes('corbel')) return 'Corbel';
  if (lower.includes('garamond')) return 'Garamond';
  if (lower.includes('georgia')) return 'Georgia';
  if (lower.includes('helveticaneue')) return 'Helvetica Neue';
  if (lower.includes('helvetica')) return 'Helvetica';
  if (lower.includes('sourcesanspro')) return 'Source Sans Pro';
  if (lower.includes('sourcesans3')) return 'Source Sans 3';
  if (lower.includes('sourceserifpro')) return 'Source Serif Pro';
  if (lower.includes('sourcecodepro')) return 'Source Code Pro';
  if (lower.includes('opensans')) return 'Open Sans';
  if (lower.includes('ptsans')) return 'PT Sans';
  if (lower.includes('ptserif')) return 'PT Serif';
  if (lower.includes('ibmplexsans')) return 'IBM Plex Sans';
  if (lower.includes('ibmplexserif')) return 'IBM Plex Serif';
  if (lower.includes('ibmplexmono')) return 'IBM Plex Mono';
  if (lower.includes('notosans')) return 'Noto Sans';
  if (lower.includes('notoserif')) return 'Noto Serif';
  if (lower.includes('palatinolinotype')) return 'Palatino Linotype';
  if (lower.includes('bookantiqua')) return 'Book Antiqua';
  if (lower.includes('centurygothic')) return 'Century Gothic';
  if (lower.includes('lucidaconsole')) return 'Lucida Console';
  if (lower.includes('verdana')) return 'Verdana';
  if (lower.includes('tahoma')) return 'Tahoma';
  if (lower.includes('trebuchet')) return 'Trebuchet MS';
  if (lower.includes('segoe')) return 'Segoe UI';
  if (lower.includes('roboto')) return 'Roboto';
  if (lower.includes('inter')) return 'Inter';
  if (lower.includes('lato')) return 'Lato';
  if (lower.includes('poppins')) return 'Poppins';
  if (lower.includes('montserrat')) return 'Montserrat';
  if (lower.includes('aptos')) return 'Aptos';

  // Split CamelCase font identifiers (e.g. "WorkSans" -> "Work Sans") so OS font lookup succeeds
  return name.replace(/([a-z])([A-Z])/g, '$1 $2').trim();
}

const METRIC_EQUIVALENT_WEB_FONTS: Record<string, string[]> = {
  'Source Sans Pro': ['"Source Sans 3"'],
  'Source Serif Pro': ['"Source Serif 4"'],
  Calibri: ['"Carlito"'],
  Cambria: ['"Caladea"'],
  'Times New Roman': ['"Caladea"'],
  'Source Code Pro': ['"JetBrains Mono"'],
};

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
  const baseStack = CSS_BASE_FONT_MAP[fontFamily];
  if (
    cleanDetected &&
    !baseStack.toLowerCase().startsWith(`"${cleanDetected.toLowerCase()}"`) &&
    !baseStack.toLowerCase().startsWith(`${cleanDetected.toLowerCase()},`)
  ) {
    parts.push(`"${cleanDetected}"`);
  }
  if (cleanDetected && METRIC_EQUIVALENT_WEB_FONTS[cleanDetected]) {
    for (const eq of METRIC_EQUIVALENT_WEB_FONTS[cleanDetected]) {
      parts.push(eq);
    }
  }
  parts.push(baseStack);
  return parts.join(', ');
}

export function measureCssBaselineRatio(fontCss: string, lineHeightRatio = 1.12): number {
  if (typeof document === 'undefined') return 0.89;
  if (!fontCoverageCanvasA) {
    fontCoverageCanvasA = document.createElement('canvas');
    fontCoverageCanvasA.width = FONT_COVERAGE_CANVAS_SIZE;
    fontCoverageCanvasA.height = FONT_COVERAGE_CANVAS_SIZE;
  }
  const ctx = fontCoverageCanvasA.getContext('2d', { willReadFrequently: true });
  if (!ctx) return 0.89;
  const testSize = 40;
  ctx.font = fontCss.replace(/\b\d+(?:\.\d+)?px\b/, `${testSize}px`);
  const m = ctx.measureText('Hg');
  if (
    typeof m.fontBoundingBoxAscent === 'number' &&
    typeof m.fontBoundingBoxDescent === 'number' &&
    m.fontBoundingBoxAscent > 0
  ) {
    const contentH = m.fontBoundingBoxAscent + m.fontBoundingBoxDescent;
    const halfLeading = (lineHeightRatio * testSize - contentH) / 2;
    const ratio = (halfLeading + m.fontBoundingBoxAscent) / testSize;
    if (ratio > 0.65 && ratio < 1.15) return ratio;
  }
  return 0.89;
}

export interface FontFallbackCompensation {
  fallbackFontSizePt?: number;
  fallbackScaleX?: number;
  fallbackLetterSpacingEm?: number;
}

/**
 * Computes optical cap-height and width/scale compensation for the fallback CSS font stack
 * so switching away from an embedded PDF subset font keeps exact visual size and width.
 */
export function computeFontFallbackCompensation(params: {
  text: string;
  targetWidthPt: number;
  fontSizePt: number;
  fontFamily: PdfFontFamily;
  detectedFontName?: string;
  loadedFontFaceName?: string;
  bold: boolean;
  italic: boolean;
  baseScaleX?: number;
}): FontFallbackCompensation {
  const {
    text,
    targetWidthPt,
    fontSizePt,
    fontFamily,
    detectedFontName,
    loadedFontFaceName,
    bold,
    italic,
    baseScaleX = 1,
  } = params;
  if (typeof document === 'undefined' || !text.trim() || targetWidthPt <= 0 || fontSizePt <= 0) {
    return {};
  }
  if (!fontCoverageCanvasA) {
    fontCoverageCanvasA = document.createElement('canvas');
    fontCoverageCanvasA.width = FONT_COVERAGE_CANVAS_SIZE;
    fontCoverageCanvasA.height = FONT_COVERAGE_CANVAS_SIZE;
  }
  const ctx = fontCoverageCanvasA.getContext('2d', { willReadFrequently: true });
  if (!ctx) return {};

  const fallbackStack = buildMatchedFontFamilyStack(fontFamily, detectedFontName, undefined);
  const weightPrefix = `${italic ? 'italic ' : ''}${bold ? '700 ' : '400 '}`;
  let fallbackFontSizePt: number | undefined;

  if (loadedFontFaceName && isFontFaceLoadedInDocument(loadedFontFaceName)) {
    const safeFace = loadedFontFaceName.replace(/["']/g, '').trim();
    const preferredProbes = ['H', 'E', 'M', 'A', 'B', 'K', 'N', 'R', 'S', 'T', '0', '8'];
    let probe = preferredProbes.find((c) => text.includes(c) && isCharCoveredByFontFace(safeFace, c));
    if (!probe) {
      for (const ch of text) {
        if (/[A-Z0-9]/.test(ch) && isCharCoveredByFontFace(safeFace, ch)) {
          probe = ch;
          break;
        }
      }
    }
    if (probe) {
      const testPx = 40;
      ctx.font = `${testPx}px "${safeFace}", ${fallbackStack}`;
      const faceAscent = ctx.measureText(probe).actualBoundingBoxAscent;
      ctx.font = `${weightPrefix}${testPx}px ${fallbackStack}`;
      const fbAscent = ctx.measureText(probe).actualBoundingBoxAscent;
      if (faceAscent > 8 && fbAscent > 8) {
        const heightRatio = faceAscent / fbAscent;
        if (Math.abs(heightRatio - 1) > 0.045) {
          const clampedRatio = Math.max(0.84, Math.min(1.15, heightRatio));
          fallbackFontSizePt = Math.max(6, Number((fontSizePt * clampedRatio).toFixed(2)));
        }
      }
    }
  }

  const effectiveSizePt = fallbackFontSizePt ?? fontSizePt;
  ctx.font = `${weightPrefix}${effectiveSizePt}px ${fallbackStack}`;
  const fallbackWidthPt = ctx.measureText(text).width;
  if (fallbackWidthPt <= 0) {
    return { fallbackFontSizePt };
  }

  const widthRatio = targetWidthPt / fallbackWidthPt;
  let fallbackScaleX: number | undefined;
  let fallbackLetterSpacingEm: number | undefined;

  if (Math.abs(widthRatio - 1) > 0.025) {
    const targetScale = Math.max(0.75, Math.min(1.22, widthRatio));
    if (Math.abs(targetScale - 1) > 0.025) {
      fallbackScaleX = Number(targetScale.toFixed(3));
    }
  } else if (baseScaleX !== 1) {
    fallbackScaleX = baseScaleX;
  }

  if (fallbackScaleX === undefined && text.length >= 2) {
    const deltaPerCharPt = (targetWidthPt - fallbackWidthPt) / Math.max(1, text.length - 1);
    const rawEm = deltaPerCharPt / Math.max(6, effectiveSizePt);
    const clampedEm = Math.max(-0.02, Math.min(0.02, rawEm));
    if (Math.abs(clampedEm) >= 0.002) {
      fallbackLetterSpacingEm = Number(clampedEm.toFixed(4));
    }
  }

  return {
    fallbackFontSizePt,
    fallbackScaleX,
    fallbackLetterSpacingEm,
  };
}

export function parseFontSizePt(raw: unknown, fallback: number): number {
  if (typeof raw === 'number' && Number.isFinite(raw)) {
    return Math.min(48, Math.max(7, raw));
  }
  if (typeof raw === 'string') {
    const num = parseFloat(raw);
    if (Number.isFinite(num)) {
      // Convert px CSS font sizes to pt if explicitly px
      const pt = raw.toLowerCase().includes('px') ? num * 0.75 : num;
      return Math.min(48, Math.max(7, pt));
    }
  }
  return fallback;
}

interface FontRegistry {
  helvetica: { regular: PDFFont; bold: PDFFont; italic: PDFFont; boldItalic: PDFFont };
  times: { regular: PDFFont; bold: PDFFont; italic: PDFFont; boldItalic: PDFFont };
  courier: { regular: PDFFont; bold: PDFFont; italic: PDFFont; boldItalic: PDFFont };
}

async function embedFontRegistry(doc: PDFDocument): Promise<FontRegistry> {
  const [
    hReg,
    hBold,
    hItalic,
    hBI,
    tReg,
    tBold,
    tItalic,
    tBI,
    cReg,
    cBold,
    cItalic,
    cBI,
  ] = await Promise.all([
    doc.embedFont(StandardFonts.Helvetica),
    doc.embedFont(StandardFonts.HelveticaBold),
    doc.embedFont(StandardFonts.HelveticaOblique),
    doc.embedFont(StandardFonts.HelveticaBoldOblique),
    doc.embedFont(StandardFonts.TimesRoman),
    doc.embedFont(StandardFonts.TimesRomanBold),
    doc.embedFont(StandardFonts.TimesRomanItalic),
    doc.embedFont(StandardFonts.TimesRomanBoldItalic),
    doc.embedFont(StandardFonts.Courier),
    doc.embedFont(StandardFonts.CourierBold),
    doc.embedFont(StandardFonts.CourierOblique),
    doc.embedFont(StandardFonts.CourierBoldOblique),
  ]);
  return {
    helvetica: { regular: hReg, bold: hBold, italic: hItalic, boldItalic: hBI },
    times: { regular: tReg, bold: tBold, italic: tItalic, boldItalic: tBI },
    courier: { regular: cReg, bold: cBold, italic: cItalic, boldItalic: cBI },
  };
}

function pickFont(
  registry: FontRegistry,
  family: PdfFontFamily,
  bold: boolean,
  italic: boolean
): PDFFont {
  const group = registry[family] ?? registry.helvetica;
  if (bold && italic) return group.boldItalic;
  if (bold) return group.bold;
  if (italic) return group.italic;
  return group.regular;
}

interface InlineRun {
  text: string;
  fontFamily: PdfFontFamily;
  fontSizePt: number;
  bold: boolean;
  italic: boolean;
  underline: boolean;
  strike: boolean;
  code: boolean;
  subscript: boolean;
  superscript: boolean;
  color: string;
  highlight: string | null;
  href: string | null;
  hardBreak?: boolean;
}

interface BaseTextStyle {
  fontFamily: PdfFontFamily;
  fontSizePt: number;
  bold: boolean;
  italic: boolean;
  color: string;
}

function extractInlineRuns(
  nodes: TiptapJsonNode[] | undefined,
  base: BaseTextStyle
): InlineRun[] {
  const runs: InlineRun[] = [];
  if (!nodes) return runs;

  for (const node of nodes) {
    if (node.type === 'hardBreak') {
      runs.push({
        text: '',
        fontFamily: base.fontFamily,
        fontSizePt: base.fontSizePt,
        bold: base.bold,
        italic: base.italic,
        underline: false,
        strike: false,
        code: false,
        subscript: false,
        superscript: false,
        color: base.color,
        highlight: null,
        href: null,
        hardBreak: true,
      });
      continue;
    }

    if (node.type === 'text' && typeof node.text === 'string') {
      const marks: TiptapMark[] = node.marks ?? [];
      let fontFamily = base.fontFamily;
      let fontSizePt = base.fontSizePt;
      let bold = base.bold;
      let italic = base.italic;
      let underline = false;
      let strike = false;
      let code = false;
      let subscript = false;
      let superscript = false;
      let color = base.color;
      let highlight: string | null = null;
      let href: string | null = null;

      for (const mark of marks) {
        if (mark.type === 'bold') bold = true;
        if (mark.type === 'italic') italic = true;
        if (mark.type === 'underline') underline = true;
        if (mark.type === 'strike') strike = true;
        if (mark.type === 'code') {
          code = true;
          fontFamily = 'courier';
          fontSizePt = Math.max(8.5, fontSizePt * 0.92);
          highlight = highlight ?? '#F1F5F9';
        }
        if (mark.type === 'subscript') subscript = true;
        if (mark.type === 'superscript') superscript = true;
        if (mark.type === 'highlight') {
          const c = mark.attrs?.color;
          highlight = typeof c === 'string' && c ? c : '#FEF08A';
        }
        if (mark.type === 'link') {
          const url = mark.attrs?.href;
          if (typeof url === 'string' && url.trim()) {
            href = url.trim();
            color = '#1D4ED8';
            underline = true;
          }
        }
        if (mark.type === 'textStyle') {
          if (mark.attrs?.fontFamily) {
            fontFamily = normalizeFontFamilyName(mark.attrs.fontFamily);
          }
          if (mark.attrs?.fontSize) {
            fontSizePt = parseFontSizePt(mark.attrs.fontSize, fontSizePt);
          }
          if (typeof mark.attrs?.color === 'string' && mark.attrs.color) {
            color = mark.attrs.color;
          }
        }
      }

      if (subscript || superscript) {
        fontSizePt = Math.max(7.5, fontSizePt * 0.72);
      }

      runs.push({
        text: sanitizePdfText(node.text),
        fontFamily,
        fontSizePt,
        bold,
        italic,
        underline,
        strike,
        code,
        subscript,
        superscript,
        color,
        highlight,
        href,
      });
    } else if (node.content) {
      runs.push(...extractInlineRuns(node.content, base));
    }
  }

  return runs;
}

interface MeasuredToken {
  run: InlineRun;
  text: string;
  font: PDFFont;
  width: number;
  isSpace: boolean;
}

interface WrappedLine {
  tokens: MeasuredToken[];
  width: number;
  maxFontSize: number;
  isLastLine: boolean;
}

function wrapInlineRuns(
  runs: InlineRun[],
  maxWidth: number,
  registry: FontRegistry,
  fallbackFontSize: number
): WrappedLine[] {
  const lines: WrappedLine[] = [];
  let currentTokens: MeasuredToken[] = [];
  let currentWidth = 0;
  let currentMaxSize = fallbackFontSize;

  const pushLine = (isLastLine: boolean) => {
    while (currentTokens.length > 0 && currentTokens[currentTokens.length - 1].isSpace) {
      const removed = currentTokens.pop()!;
      currentWidth -= removed.width;
    }
    lines.push({
      tokens: currentTokens,
      width: Math.max(0, currentWidth),
      maxFontSize: currentMaxSize,
      isLastLine,
    });
    currentTokens = [];
    currentWidth = 0;
    currentMaxSize = fallbackFontSize;
  };

  for (const run of runs) {
    if (run.hardBreak) {
      pushLine(true);
      continue;
    }
    const font = pickFont(registry, run.fontFamily, run.bold, run.italic);
    const parts = run.text.split(/(\s+)/);

    for (const part of parts) {
      if (!part) continue;
      const isSpace = /^\s+$/.test(part);
      if (isSpace && currentTokens.length === 0) continue;

      const partWidth = font.widthOfTextAtSize(part, run.fontSizePt);

      if (currentTokens.length > 0 && currentWidth + partWidth > maxWidth && !isSpace) {
        pushLine(false);
      }

      // Break extremely long unbroken tokens (like URLs) across lines cleanly
      if (!isSpace && partWidth > maxWidth) {
        let chunk = '';
        for (const ch of part) {
          const next = chunk + ch;
          const nextW = font.widthOfTextAtSize(next, run.fontSizePt);
          if (chunk && currentWidth + nextW > maxWidth) {
            const chunkW = font.widthOfTextAtSize(chunk, run.fontSizePt);
            currentTokens.push({ run, text: chunk, font, width: chunkW, isSpace: false });
            currentWidth += chunkW;
            currentMaxSize = Math.max(currentMaxSize, run.fontSizePt);
            pushLine(false);
            chunk = ch;
          } else {
            chunk = next;
          }
        }
        if (chunk) {
          const chunkW = font.widthOfTextAtSize(chunk, run.fontSizePt);
          currentTokens.push({ run, text: chunk, font, width: chunkW, isSpace: false });
          currentWidth += chunkW;
          currentMaxSize = Math.max(currentMaxSize, run.fontSizePt);
        }
        continue;
      }

      currentTokens.push({ run, text: part, font, width: partWidth, isSpace });
      currentWidth += partWidth;
      currentMaxSize = Math.max(currentMaxSize, run.fontSizePt);
    }
  }

  if (currentTokens.length > 0 || lines.length === 0) {
    pushLine(true);
  } else if (lines.length > 0) {
    lines[lines.length - 1].isLastLine = true;
  }

  return lines;
}

function addLinkAnnotation(
  doc: PDFDocument,
  page: PDFPage,
  x: number,
  y: number,
  width: number,
  height: number,
  uri: string
) {
  if (!/^https?:\/\/|^mailto:/i.test(uri)) return;
  const linkAnnot = doc.context.obj({
    Type: 'Annot',
    Subtype: 'Link',
    Rect: [x, y, x + width, y + height],
    Border: [0, 0, 0],
    A: {
      Type: 'Action',
      S: 'URI',
      URI: PDFString.of(uri),
    },
  });
  const ref = doc.context.register(linkAnnot);
  const existing = page.node.get(PDFName.of('Annots'));
  if (existing) {
    const arr = page.node.Annots();
    arr?.push(ref);
  } else {
    page.node.set(PDFName.of('Annots'), doc.context.obj([ref]));
  }
}

function parseDataUrlImage(dataUrl: string): { mime: 'png' | 'jpeg'; bytes: Uint8Array } | null {
  const match = /^data:image\/(png|jpe?g);base64,(.+)$/i.exec(dataUrl.trim());
  if (!match) return null;
  const mime = match[1].toLowerCase() === 'png' ? 'png' : 'jpeg';
  const b64 = match[2];
  let binary = '';
  if (typeof atob === 'function') {
    binary = atob(b64);
  } else if (typeof Buffer !== 'undefined') {
    const buf = Buffer.from(b64, 'base64');
    return { mime, bytes: new Uint8Array(buf.buffer, buf.byteOffset, buf.byteLength) };
  } else {
    return null;
  }
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i++) {
    bytes[i] = binary.charCodeAt(i);
  }
  return { mime, bytes };
}

export interface CompiledRichDocResult {
  pdfBytes: Uint8Array;
  pageCount: number;
}

/**
 * Compiles a Tiptap/ProseMirror JSON document AST directly into a crisp,
 * multi-page selectable vector PDF using pdf-lib.
 */
export async function compileRichDocToPdf(
  docJson: TiptapJsonNode,
  setup: PageSetupConfig = DEFAULT_PAGE_SETUP
): Promise<CompiledRichDocResult> {
  const pdfDoc = await PDFDocument.create();
  pdfDoc.setCreator('PressDocumentFit PDF Editor');
  pdfDoc.setProducer('PressDocumentFit Browser-Local Vector Engine');
  pdfDoc.setCreationDate(new Date());

  const registry = await embedFontRegistry(pdfDoc);
  const geom = getPageDimensionsPt(setup);
  const topHeaderReserve = setup.headerText.trim() ? 18 : 0;
  const bottomFooterReserve = setup.footerText.trim() || setup.showPageNumbers ? 22 : 0;
  const topStartY = geom.heightPt - geom.marginPt - topHeaderReserve;
  const bottomLimitY = geom.marginPt + bottomFooterReserve;
  const lineHeightFactor = Math.min(2.2, Math.max(1.05, setup.lineHeight || 1.45));

  const pages: PDFPage[] = [];
  let currentPage = pdfDoc.addPage([geom.widthPt, geom.heightPt]);
  pages.push(currentPage);
  let cursorY = topStartY;

  const startNewPage = () => {
    currentPage = pdfDoc.addPage([geom.widthPt, geom.heightPt]);
    pages.push(currentPage);
    cursorY = topStartY;
  };

  const ensureSpace = (neededHeight: number) => {
    if (cursorY - neededHeight < bottomLimitY && cursorY < topStartY - 10) {
      startNewPage();
    }
  };

  const drawWrappedLines = (
    lines: WrappedLine[],
    xLeft: number,
    availWidth: number,
    align: PdfTextAlign,
    lineMultiplier: number,
    options?: {
      firstLinePrefix?: { text: string; font: PDFFont; size: number; color: RGB; xOffset: number };
      checkbox?: { checked: boolean; x: number; size: number };
      leftBarColor?: RGB;
      leftBarX?: number;
    }
  ) => {
    lines.forEach((line, lineIdx) => {
      const lineStep = line.maxFontSize * lineMultiplier;
      ensureSpace(lineStep);
      const baselineY = cursorY - line.maxFontSize * 0.85;

      if (options?.leftBarColor && options.leftBarX !== undefined) {
        currentPage.drawRectangle({
          x: options.leftBarX,
          y: cursorY - lineStep,
          width: 2.5,
          height: lineStep,
          color: options.leftBarColor,
        });
      }

      if (lineIdx === 0 && options?.firstLinePrefix) {
        const p = options.firstLinePrefix;
        currentPage.drawText(p.text, {
          x: xLeft - p.xOffset,
          y: baselineY,
          size: p.size,
          font: p.font,
          color: p.color,
        });
      }

      if (lineIdx === 0 && options?.checkbox) {
        const cb = options.checkbox;
        const boxY = baselineY - 1;
        currentPage.drawRectangle({
          x: cb.x,
          y: boxY,
          width: cb.size,
          height: cb.size,
          borderColor: cb.checked ? rgb(0.114, 0.306, 0.847) : rgb(0.58, 0.64, 0.72),
          borderWidth: 0.9,
          color: cb.checked ? rgb(0.114, 0.306, 0.847) : rgb(1, 1, 1),
        });
        if (cb.checked) {
          currentPage.drawLine({
            start: { x: cb.x + cb.size * 0.22, y: boxY + cb.size * 0.48 },
            end: { x: cb.x + cb.size * 0.44, y: boxY + cb.size * 0.24 },
            thickness: 1.2,
            color: rgb(1, 1, 1),
          });
          currentPage.drawLine({
            start: { x: cb.x + cb.size * 0.44, y: boxY + cb.size * 0.24 },
            end: { x: cb.x + cb.size * 0.8, y: boxY + cb.size * 0.76 },
            thickness: 1.2,
            color: rgb(1, 1, 1),
          });
        }
      }

      let x = xLeft;
      let extraSpaceGap = 0;
      if (align === 'center') {
        x = xLeft + Math.max(0, (availWidth - line.width) / 2);
      } else if (align === 'right') {
        x = xLeft + Math.max(0, availWidth - line.width);
      } else if (align === 'justify' && !line.isLastLine) {
        const spaceCount = line.tokens.filter((t) => t.isSpace).length;
        if (spaceCount > 0 && availWidth > line.width) {
          extraSpaceGap = Math.min(10, (availWidth - line.width) / spaceCount);
        }
      }

      for (const tok of line.tokens) {
        const drawW = tok.width + (tok.isSpace ? extraSpaceGap : 0);
        const yOffset = tok.run.superscript
          ? tok.run.fontSizePt * 0.42
          : tok.run.subscript
          ? -tok.run.fontSizePt * 0.22
          : 0;
        const yPos = baselineY + yOffset;

        if (tok.run.highlight && !tok.isSpace) {
          currentPage.drawRectangle({
            x: x - 1,
            y: yPos - tok.run.fontSizePt * 0.2,
            width: tok.width + 2,
            height: tok.run.fontSizePt * 1.15,
            color: parseHexColorRgb(tok.run.highlight, '#FEF08A'),
          });
        }

        if (!tok.isSpace) {
          const textColor = parseHexColorRgb(tok.run.color);
          currentPage.drawText(tok.text, {
            x,
            y: yPos,
            size: tok.run.fontSizePt,
            font: tok.font,
            color: textColor,
          });

          if (tok.run.underline) {
            currentPage.drawLine({
              start: { x, y: yPos - 1.5 },
              end: { x: x + tok.width, y: yPos - 1.5 },
              thickness: Math.max(0.6, tok.run.fontSizePt * 0.06),
              color: textColor,
            });
          }

          if (tok.run.strike) {
            currentPage.drawLine({
              start: { x, y: yPos + tok.run.fontSizePt * 0.32 },
              end: { x: x + tok.width, y: yPos + tok.run.fontSizePt * 0.32 },
              thickness: Math.max(0.6, tok.run.fontSizePt * 0.06),
              color: textColor,
            });
          }

          if (tok.run.href) {
            addLinkAnnotation(
              pdfDoc,
              currentPage,
              x,
              yPos - 2,
              tok.width,
              tok.run.fontSizePt * 1.15,
              tok.run.href
            );
          }
        }

        x += drawW;
      }

      cursorY -= lineStep;
    });
  };

  const renderNodes = async (
    nodes: TiptapJsonNode[] | undefined,
    indentPt: number,
    inBlockquote = false
  ) => {
    if (!nodes) return;

    for (const node of nodes) {
      const xLeft = geom.marginPt + indentPt;
      const availWidth = Math.max(80, geom.contentWidthPt - indentPt);
      const rawAlign = node.attrs?.textAlign;
      const align: PdfTextAlign =
        rawAlign === 'center' || rawAlign === 'right' || rawAlign === 'justify'
          ? rawAlign
          : 'left';

      if (node.type === 'pageBreak') {
        startNewPage();
        continue;
      }

      if (node.type === 'horizontalRule') {
        ensureSpace(16);
        cursorY -= 6;
        currentPage.drawLine({
          start: { x: xLeft, y: cursorY },
          end: { x: xLeft + availWidth, y: cursorY },
          thickness: 0.75,
          color: rgb(0.82, 0.85, 0.89),
        });
        cursorY -= 10;
        continue;
      }

      if (node.type === 'heading') {
        const level = Number(node.attrs?.level ?? 1);
        const headingSize = level === 1 ? 20 : level === 2 ? 15.5 : 12.5;
        const spaceBefore = level === 1 ? 10 : 8;
        const spaceAfter = level === 1 ? 6 : 4;
        if (cursorY < topStartY - 2) {
          cursorY -= spaceBefore;
        }
        const runs = extractInlineRuns(node.content, {
          fontFamily: 'helvetica',
          fontSizePt: headingSize,
          bold: true,
          italic: false,
          color: '#111827',
        });
        const lines = wrapInlineRuns(runs, availWidth, registry, headingSize);
        drawWrappedLines(lines, xLeft, availWidth, align, 1.26, {
          leftBarColor: inBlockquote ? rgb(0.114, 0.306, 0.847) : undefined,
          leftBarX: inBlockquote ? xLeft - 10 : undefined,
        });
        cursorY -= spaceAfter;
        continue;
      }

      if (node.type === 'paragraph') {
        const runs = extractInlineRuns(node.content, {
          fontFamily: 'helvetica',
          fontSizePt: 11,
          bold: false,
          italic: inBlockquote,
          color: inBlockquote ? '#374151' : '#111827',
        });
        const isEmpty = runs.length === 0 || runs.every((r) => !r.text && !r.hardBreak);
        if (isEmpty) {
          ensureSpace(11 * lineHeightFactor);
          cursorY -= 9;
          continue;
        }
        const lines = wrapInlineRuns(runs, availWidth, registry, 11);
        drawWrappedLines(lines, xLeft, availWidth, align, lineHeightFactor, {
          leftBarColor: inBlockquote ? rgb(0.8, 0.84, 0.88) : undefined,
          leftBarX: inBlockquote ? xLeft - 10 : undefined,
        });
        cursorY -= 6;
        continue;
      }

      if (node.type === 'blockquote') {
        cursorY -= 2;
        await renderNodes(node.content, indentPt + 16, true);
        cursorY -= 4;
        continue;
      }

      if (node.type === 'codeBlock') {
        const codeText = sanitizePdfText(
          (node.content ?? []).map((c) => c.text ?? '').join('')
        );
        const rawLines = codeText.split('\n');
        const monoFont = registry.courier.regular;
        const fontSize = 9.5;
        const pad = 8;
        const wrappedCodeLines: string[] = [];
        for (const rawLine of rawLines) {
          const runs = [
            {
              text: rawLine || ' ',
              fontFamily: 'courier' as PdfFontFamily,
              fontSizePt: fontSize,
              bold: false,
              italic: false,
              underline: false,
              strike: false,
              code: true,
              subscript: false,
              superscript: false,
              color: '#1F2937',
              highlight: null,
              href: null,
            },
          ];
          const wLines = wrapInlineRuns(runs, availWidth - pad * 2, registry, fontSize);
          for (const wl of wLines) {
            wrappedCodeLines.push(wl.tokens.map((t) => t.text).join(''));
          }
        }
        const lineStep = fontSize * 1.38;
        const boxHeight = wrappedCodeLines.length * lineStep + pad * 2;
        ensureSpace(Math.min(boxHeight, topStartY - bottomLimitY));
        currentPage.drawRectangle({
          x: xLeft,
          y: cursorY - boxHeight,
          width: availWidth,
          height: boxHeight,
          color: rgb(0.969, 0.973, 0.98),
          borderColor: rgb(0.894, 0.906, 0.925),
          borderWidth: 0.75,
        });
        let codeY = cursorY - pad - fontSize * 0.85;
        for (const cl of wrappedCodeLines) {
          currentPage.drawText(cl, {
            x: xLeft + pad,
            y: codeY,
            size: fontSize,
            font: monoFont,
            color: rgb(0.12, 0.16, 0.22),
          });
          codeY -= lineStep;
        }
        cursorY -= boxHeight + 8;
        continue;
      }

      if (node.type === 'bulletList' || node.type === 'orderedList' || node.type === 'taskList') {
        const items = node.content ?? [];
        const startNum = Number(node.attrs?.start ?? 1);
        for (let idx = 0; idx < items.length; idx++) {
          const item = items[idx];
          const itemIndent = indentPt + 18;
          const itemX = geom.marginPt + itemIndent;
          const itemWidth = Math.max(80, geom.contentWidthPt - itemIndent);
          const itemChildren = item.content ?? [];
          const isTask = node.type === 'taskList' || item.type === 'taskItem';
          const checked = Boolean(item.attrs?.checked);

          for (let cIdx = 0; cIdx < itemChildren.length; cIdx++) {
            const child = itemChildren[cIdx];
            if (child.type === 'paragraph') {
              const runs = extractInlineRuns(child.content, {
                fontFamily: 'helvetica',
                fontSizePt: 11,
                bold: false,
                italic: false,
                color: checked ? '#6B7280' : '#111827',
              });
              const lines = wrapInlineRuns(runs, itemWidth, registry, 11);
              const markerText =
                node.type === 'orderedList' ? `${startNum + idx}.` : '-';
              drawWrappedLines(lines, itemX, itemWidth, 'left', lineHeightFactor, {
                firstLinePrefix:
                  cIdx === 0 && !isTask
                    ? {
                        text: markerText,
                        font: registry.helvetica.bold,
                        size: 10.5,
                        color: rgb(0.29, 0.33, 0.39),
                        xOffset: 13,
                      }
                    : undefined,
                checkbox:
                  cIdx === 0 && isTask
                    ? { checked, x: itemX - 15, size: 8.5 }
                    : undefined,
              });
              cursorY -= 3;
            } else {
              await renderNodes([child], itemIndent, inBlockquote);
            }
          }
        }
        cursorY -= 4;
        continue;
      }

      if (node.type === 'table') {
        const rows = node.content ?? [];
        if (rows.length === 0) continue;
        const maxCols = Math.max(
          1,
          ...rows.map((r) => (r.content ?? []).length)
        );
        const colWidth = availWidth / maxCols;
        const cellPadX = 6;
        const cellPadY = 5;

        for (const row of rows) {
          const cells = row.content ?? [];
          const preparedCells = cells.map((cell) => {
            const isHeader = cell.type === 'tableHeader';
            const runs = extractInlineRuns(cell.content, {
              fontFamily: 'helvetica',
              fontSizePt: isHeader ? 10 : 9.8,
              bold: isHeader,
              italic: false,
              color: '#111827',
            });
            const lines = wrapInlineRuns(
              runs,
              Math.max(24, colWidth - cellPadX * 2),
              registry,
              isHeader ? 10 : 9.8
            );
            const height =
              lines.reduce((acc, l) => acc + l.maxFontSize * 1.32, 0) + cellPadY * 2;
            return { isHeader, lines, height };
          });

          const rowHeight = Math.max(22, ...preparedCells.map((c) => c.height));
          ensureSpace(rowHeight);
          const rowTopY = cursorY;

          for (let colIdx = 0; colIdx < maxCols; colIdx++) {
            const cellX = xLeft + colIdx * colWidth;
            const prepared = preparedCells[colIdx];
            const isHeader = prepared?.isHeader ?? false;

            currentPage.drawRectangle({
              x: cellX,
              y: rowTopY - rowHeight,
              width: colWidth,
              height: rowHeight,
              color: isHeader ? rgb(0.953, 0.961, 0.976) : rgb(1, 1, 1),
              borderColor: rgb(0.78, 0.81, 0.85),
              borderWidth: 0.7,
            });

            if (prepared) {
              let cellY = rowTopY - cellPadY;
              for (const line of prepared.lines) {
                const baselineY = cellY - line.maxFontSize * 0.85;
                let tx = cellX + cellPadX;
                for (const tok of line.tokens) {
                  if (!tok.isSpace) {
                    currentPage.drawText(tok.text, {
                      x: tx,
                      y: baselineY,
                      size: tok.run.fontSizePt,
                      font: tok.font,
                      color: parseHexColorRgb(tok.run.color),
                    });
                  }
                  tx += tok.width;
                }
                cellY -= line.maxFontSize * 1.32;
              }
            }
          }

          cursorY -= rowHeight;
        }
        cursorY -= 10;
        continue;
      }

      if (node.type === 'image') {
        const src = typeof node.attrs?.src === 'string' ? node.attrs.src : '';
        const parsed = parseDataUrlImage(src);
        if (parsed) {
          try {
            const embedded =
              parsed.mime === 'png'
                ? await pdfDoc.embedPng(parsed.bytes)
                : await pdfDoc.embedJpg(parsed.bytes);
            const maxImgW = availWidth;
            const maxImgH = Math.max(120, (topStartY - bottomLimitY) * 0.55);
            const scale = Math.min(1, maxImgW / embedded.width, maxImgH / embedded.height);
            const drawW = embedded.width * scale;
            const drawH = embedded.height * scale;
            ensureSpace(drawH + 10);
            const drawX = xLeft + (availWidth - drawW) / 2;
            currentPage.drawImage(embedded, {
              x: drawX,
              y: cursorY - drawH,
              width: drawW,
              height: drawH,
            });
            cursorY -= drawH + 12;
          } catch {
            // Skip malformed image payloads gracefully
          }
        }
        continue;
      }

      if (node.content) {
        await renderNodes(node.content, indentPt, inBlockquote);
      }
    }
  };

  await renderNodes(docJson.content, 0, false);

  // Stamp optional running header, footer, and page numbers
  const totalPages = pages.length;
  const headerClean = sanitizePdfText(setup.headerText.trim());
  const footerClean = sanitizePdfText(setup.footerText.trim());
  const chromeFont = registry.helvetica.regular;
  const chromeColor = rgb(0.42, 0.45, 0.5);

  pages.forEach((page, idx) => {
    if (headerClean) {
      page.drawText(headerClean, {
        x: geom.marginPt,
        y: geom.heightPt - geom.marginPt + 6,
        size: 8.5,
        font: chromeFont,
        color: chromeColor,
      });
    }
    if (footerClean) {
      page.drawText(footerClean, {
        x: geom.marginPt,
        y: geom.marginPt - 14,
        size: 8.5,
        font: chromeFont,
        color: chromeColor,
      });
    }
    if (setup.showPageNumbers) {
      const label = `Page ${idx + 1} of ${totalPages}`;
      const labelW = chromeFont.widthOfTextAtSize(label, 8.5);
      page.drawText(label, {
        x: geom.widthPt - geom.marginPt - labelW,
        y: geom.marginPt - 14,
        size: 8.5,
        font: chromeFont,
        color: chromeColor,
      });
    }
  });

  const pdfBytes = await pdfDoc.save({ useObjectStreams: true });
  return { pdfBytes, pageCount: totalPages };
}

/**
 * Wraps a raw PNG or JPEG image into a crisp, proportional single-page PDF so images
 * (screenshots, scans, certificates, flyers) can be edited directly in the PDF Editor
 * with full text, cutout, icon, and export capabilities.
 */
export async function wrapImageBytesAsPdf(
  imageBytes: Uint8Array,
  mime: 'png' | 'jpeg'
): Promise<Uint8Array> {
  const pdfDoc = await PDFDocument.create();
  pdfDoc.setCreator('PressDocumentFit PDF Editor');
  pdfDoc.setProducer('PressDocumentFit Browser-Local Engine');
  const embedded =
    mime === 'png'
      ? await pdfDoc.embedPng(imageBytes)
      : await pdfDoc.embedJpg(imageBytes);

  // Fit naturally onto an A4-scaled sheet while preserving exact image aspect ratio
  const maxLongEdgePt = 841.89;
  const maxShortEdgePt = 595.28;
  const isLandscape = embedded.width > embedded.height;
  const targetMaxW = isLandscape ? maxLongEdgePt : maxShortEdgePt;
  const targetMaxH = isLandscape ? maxShortEdgePt : maxLongEdgePt;
  const scale = Math.min(targetMaxW / embedded.width, targetMaxH / embedded.height);
  const pageW = Math.max(120, Math.round(embedded.width * scale * 100) / 100);
  const pageH = Math.max(120, Math.round(embedded.height * scale * 100) / 100);

  const page = pdfDoc.addPage([pageW, pageH]);
  page.drawImage(embedded, {
    x: 0,
    y: 0,
    width: pageW,
    height: pageH,
  });
  return pdfDoc.save({ useObjectStreams: true });
}

function drawVectorShapeAnnotation(
  page: PDFPage,
  annot: ShapeAnnotation,
  pageHeight: number
) {
  const x = annot.xPt;
  const y = pageHeight - annot.yPt - annot.heightPt;
  const w = Math.max(4, annot.widthPt);
  const h = Math.max(4, annot.heightPt);
  const strokeColor = parseHexColorRgb(annot.strokeColor, '#1D4ED8');
  const fillColor = annot.fillColor ? parseHexColorRgb(annot.fillColor, '#EFF6FF') : undefined;
  const opacity = Math.min(1, Math.max(0.05, annot.opacity));
  const strokeWidth = Math.max(0.75, Math.min(12, annot.strokeWidth));
  const kind: EditorShapeKind = annot.kind;

  if (kind === 'rect') {
    page.drawRectangle({
      x,
      y,
      width: w,
      height: h,
      color: fillColor,
      borderColor: strokeColor,
      borderWidth: strokeWidth,
      opacity,
      borderOpacity: opacity,
    });
    return;
  }

  if (kind === 'circle') {
    page.drawEllipse({
      x: x + w / 2,
      y: y + h / 2,
      xScale: w / 2,
      yScale: h / 2,
      color: fillColor,
      borderColor: strokeColor,
      borderWidth: strokeWidth,
      opacity,
      borderOpacity: opacity,
    });
    return;
  }

  if (kind === 'line') {
    page.drawLine({
      start: { x, y: y + h / 2 },
      end: { x: x + w, y: y + h / 2 },
      thickness: strokeWidth,
      color: strokeColor,
      opacity,
    });
    return;
  }

  if (kind === 'arrow') {
    const midY = y + h / 2;
    const headLen = Math.min(w * 0.35, Math.max(8, h * 0.45));
    const headHalfH = Math.min(h * 0.45, headLen * 0.72);
    page.drawLine({
      start: { x, y: midY },
      end: { x: x + w - strokeWidth * 0.5, y: midY },
      thickness: strokeWidth,
      color: strokeColor,
      opacity,
    });
    page.drawLine({
      start: { x: x + w - headLen, y: midY + headHalfH },
      end: { x: x + w, y: midY },
      thickness: strokeWidth,
      color: strokeColor,
      opacity,
    });
    page.drawLine({
      start: { x: x + w - headLen, y: midY - headHalfH },
      end: { x: x + w, y: midY },
      thickness: strokeWidth,
      color: strokeColor,
      opacity,
    });
    return;
  }

  if (kind === 'check') {
    if (fillColor) {
      page.drawEllipse({
        x: x + w / 2,
        y: y + h / 2,
        xScale: w / 2,
        yScale: h / 2,
        color: fillColor,
        opacity,
      });
    }
    page.drawLine({
      start: { x: x + w * 0.2, y: y + h * 0.52 },
      end: { x: x + w * 0.42, y: y + h * 0.28 },
      thickness: strokeWidth,
      color: strokeColor,
      opacity,
    });
    page.drawLine({
      start: { x: x + w * 0.42, y: y + h * 0.28 },
      end: { x: x + w * 0.82, y: y + h * 0.76 },
      thickness: strokeWidth,
      color: strokeColor,
      opacity,
    });
    return;
  }

  if (kind === 'cross') {
    if (fillColor) {
      page.drawEllipse({
        x: x + w / 2,
        y: y + h / 2,
        xScale: w / 2,
        yScale: h / 2,
        color: fillColor,
        opacity,
      });
    }
    page.drawLine({
      start: { x: x + w * 0.22, y: y + h * 0.22 },
      end: { x: x + w * 0.78, y: y + h * 0.78 },
      thickness: strokeWidth,
      color: strokeColor,
      opacity,
    });
    page.drawLine({
      start: { x: x + w * 0.78, y: y + h * 0.22 },
      end: { x: x + w * 0.22, y: y + h * 0.78 },
      thickness: strokeWidth,
      color: strokeColor,
      opacity,
    });
    return;
  }

  // 5-point vector star
  const cx = x + w / 2;
  const cy = y + h / 2;
  const outerRx = w * 0.48;
  const outerRy = h * 0.48;
  const innerRx = outerRx * 0.42;
  const innerRy = outerRy * 0.42;
  const pts: Array<{ px: number; py: number }> = [];
  for (let i = 0; i < 10; i++) {
    const angle = Math.PI / 2 + (i * Math.PI) / 5;
    const rx = i % 2 === 0 ? outerRx : innerRx;
    const ry = i % 2 === 0 ? outerRy : innerRy;
    pts.push({ px: cx + Math.cos(angle) * rx, py: cy + Math.sin(angle) * ry });
  }
  const pathParts = pts
    .map((p, idx) => `${idx === 0 ? 'M' : 'L'} ${(p.px - x).toFixed(2)} ${(y + h - p.py).toFixed(2)}`)
    .join(' ');
  page.drawSvgPath(`${pathParts} Z`, {
    x,
    y: y + h,
    color: fillColor,
    borderColor: strokeColor,
    borderWidth: strokeWidth,
    opacity,
    borderOpacity: opacity,
  });
}

/**
 * Burns user annotations (whiteout covers, translucent highlights, in-place
 * text replacements, added text boxes, images/media replacements, and vector
 * icons/shapes) directly onto an existing PDF using pdf-lib primitives.
 */
export async function applyAnnotationsToPdf(
  originalBytes: Uint8Array,
  annotations: PdfPageAnnotation[]
): Promise<Uint8Array> {
  const pdfDoc = await PDFDocument.load(originalBytes, { ignoreEncryption: true });
  const registry = await embedFontRegistry(pdfDoc);
  const pages = pdfDoc.getPages();

  // Layer order: whiteout & media/text masks -> images -> shapes -> highlights -> text
  const layerOrder: Record<PdfPageAnnotation['type'], number> = {
    whiteout: 1,
    image: 2,
    shape: 3,
    highlight: 4,
    'replace-text': 5,
    'add-text': 6,
  };
  const sorted = [...annotations].sort(
    (a, b) => layerOrder[a.type] - layerOrder[b.type]
  );

  for (const annot of sorted) {
    const page = pages[annot.pageIndex];
    if (!page) continue;
    const { height: pageHeight } = page.getSize();

    if (annot.type === 'whiteout') {
      const pdfY = pageHeight - annot.yPt - annot.heightPt;
      page.drawRectangle({
        x: annot.xPt,
        y: pdfY,
        width: annot.widthPt,
        height: annot.heightPt,
        color: parseHexColorRgb(annot.fillColor, '#FFFFFF'),
      });
      continue;
    }

    if (annot.type === 'image') {
      const imgAnnot = annot as ImageAnnotation;
      // Erase original media spot cleanly if this annotation moved, replaced, or deleted a PDF image/region
      if (
        imgAnnot.maskXPt !== undefined &&
        imgAnnot.maskYPt !== undefined &&
        imgAnnot.maskWidthPt !== undefined &&
        imgAnnot.maskHeightPt !== undefined
      ) {
        const maskPdfY = pageHeight - imgAnnot.maskYPt - imgAnnot.maskHeightPt;
        page.drawRectangle({
          x: imgAnnot.maskXPt - 1,
          y: maskPdfY - 1,
          width: imgAnnot.maskWidthPt + 2,
          height: imgAnnot.maskHeightPt + 2,
          color: parseHexColorRgb(imgAnnot.maskColor, '#FFFFFF'),
        });
      }
      if (!imgAnnot.deleted && imgAnnot.src) {
        const parsed = parseDataUrlImage(imgAnnot.src);
        if (parsed) {
          try {
            const embedded =
              parsed.mime === 'png'
                ? await pdfDoc.embedPng(parsed.bytes)
                : await pdfDoc.embedJpg(parsed.bytes);
            const pdfY = pageHeight - imgAnnot.yPt - imgAnnot.heightPt;
            page.drawImage(embedded, {
              x: imgAnnot.xPt,
              y: pdfY,
              width: imgAnnot.widthPt,
              height: imgAnnot.heightPt,
              opacity: Math.min(1, Math.max(0.05, imgAnnot.opacity)),
            });
          } catch {
            // Skip malformed image data cleanly
          }
        }
      }
      continue;
    }

    if (annot.type === 'shape') {
      drawVectorShapeAnnotation(page, annot, pageHeight);
      continue;
    }

    if (annot.type === 'highlight') {
      const pdfY = pageHeight - annot.yPt - annot.heightPt;
      page.drawRectangle({
        x: annot.xPt,
        y: pdfY,
        width: annot.widthPt,
        height: annot.heightPt,
        color: parseHexColorRgb(annot.color, '#FDE047'),
        opacity: Math.min(0.85, Math.max(0.1, annot.opacity)),
      });
      continue;
    }

    if (annot.type === 'replace-text') {
      const maskPdfY = pageHeight - annot.maskYPt - annot.maskHeightPt;
      page.drawRectangle({
        x: annot.maskXPt - 1.5,
        y: maskPdfY - 1.5,
        width: annot.maskWidthPt + 3,
        height: annot.maskHeightPt + 3,
        color: parseHexColorRgb(annot.maskColor, '#FFFFFF'),
      });
      if (!annot.text.trim()) {
        continue;
      }
      const font = pickFont(registry, annot.fontFamily, annot.bold, annot.italic);
      const color = parseHexColorRgb(annot.color, '#111827');
      const exportSizePt = annot.fallbackFontSizePt ?? annot.fontSizePt;
      const rawScaleX = annot.scaleX ?? 1;
      const activeScaleX =
        Math.abs(rawScaleX - 1) > 0.02 ? Math.max(0.6, Math.min(1.4, rawScaleX)) : 1;
      const cleanLines = sanitizePdfText(annot.text).split('\n');
      const isMultiLineOrList =
        cleanLines.length > 1 || Boolean(parseListPrefix(annot.text));
      const lineStep = exportSizePt * (isMultiLineOrList ? 1.48 : 1.18);
      let yTop = annot.yPt;

      for (const rawLine of cleanLines) {
        const wrapped = wrapInlineRuns(
          [
            {
              text: rawLine,
              fontFamily: annot.fontFamily,
              fontSizePt: exportSizePt,
              bold: annot.bold,
              italic: annot.italic,
              underline: annot.underline,
              strike: Boolean(annot.strike),
              code: false,
              subscript: false,
              superscript: false,
              color: annot.color,
              highlight: null,
              href: null,
            },
          ],
          Math.max(40, annot.widthPt / activeScaleX),
          registry,
          exportSizePt
        );
        for (const wl of wrapped) {
          const lineText = wl.tokens.map((t) => t.text).join('');
          const baselineY = pageHeight - yTop - exportSizePt * 0.88;
          if (lineText) {
            const rawTw = font.widthOfTextAtSize(lineText, exportSizePt);
            const tw = rawTw * activeScaleX;
            let drawX = annot.xPt;
            if (annot.align === 'center') {
              drawX = annot.xPt + Math.max(0, (annot.widthPt - tw) / 2);
            } else if (annot.align === 'right') {
              drawX = annot.xPt + Math.max(0, annot.widthPt - tw);
            }
            if (activeScaleX !== 1) {
              page.pushOperators(
                pushGraphicsState(),
                concatTransformationMatrix(activeScaleX, 0, 0, 1, drawX * (1 - activeScaleX), 0)
              );
            }
            page.drawText(lineText, {
              x: drawX,
              y: baselineY,
              size: exportSizePt,
              font,
              color,
            });
            if (activeScaleX !== 1) {
              page.pushOperators(popGraphicsState());
            }
            if (annot.underline) {
              page.drawLine({
                start: { x: drawX, y: baselineY - 1.5 },
                end: { x: drawX + tw, y: baselineY - 1.5 },
                thickness: 0.7,
                color,
              });
            }
            if (annot.strike) {
              page.drawLine({
                start: { x: drawX, y: baselineY + exportSizePt * 0.32 },
                end: { x: drawX + tw, y: baselineY + exportSizePt * 0.32 },
                thickness: 0.7,
                color,
              });
            }
          }
          yTop += lineStep;
        }
      }
      continue;
    }

    if (annot.type === 'add-text') {
      if (!annot.text.trim() && !annot.backgroundColor) {
        continue;
      }
      const font = pickFont(registry, annot.fontFamily, annot.bold, annot.italic);
      const color = parseHexColorRgb(annot.color, '#111827');
      const exportSizePt = annot.fallbackFontSizePt ?? annot.fontSizePt;
      const rawScaleX = annot.scaleX ?? 1;
      const activeScaleX =
        Math.abs(rawScaleX - 1) > 0.02 ? Math.max(0.6, Math.min(1.4, rawScaleX)) : 1;
      const splitLines = sanitizePdfText(annot.text).split('\n');
      const isMultiLineOrList =
        splitLines.length > 1 || Boolean(parseListPrefix(annot.text));
      const lineStep = exportSizePt * (isMultiLineOrList ? 1.48 : 1.3);
      const wrappedLines: string[] = [];
      for (const rawLine of splitLines) {
        const wrapped = wrapInlineRuns(
          [
            {
              text: rawLine,
              fontFamily: annot.fontFamily,
              fontSizePt: exportSizePt,
              bold: annot.bold,
              italic: annot.italic,
              underline: annot.underline,
              strike: Boolean(annot.strike),
              code: false,
              subscript: false,
              superscript: false,
              color: annot.color,
              highlight: null,
              href: null,
            },
          ],
          Math.max(40, (annot.widthPt - 6) / activeScaleX),
          registry,
          exportSizePt
        );
        for (const wl of wrapped) {
          wrappedLines.push(wl.tokens.map((t) => t.text).join(''));
        }
      }

      if (annot.backgroundColor) {
        const boxHeight = Math.max(exportSizePt + 8, wrappedLines.length * lineStep + 6);
        page.drawRectangle({
          x: annot.xPt - 3,
          y: pageHeight - annot.yPt - boxHeight + 2,
          width: annot.widthPt + 6,
          height: boxHeight,
          color: parseHexColorRgb(annot.backgroundColor, '#FFFFFF'),
        });
      }

      let yTop = annot.yPt;
      for (const lineText of wrappedLines) {
        const rawTw = font.widthOfTextAtSize(lineText, exportSizePt);
        const tw = rawTw * activeScaleX;
        let drawX = annot.xPt;
        if (annot.align === 'center') {
          drawX = annot.xPt + Math.max(0, (annot.widthPt - tw) / 2);
        } else if (annot.align === 'right') {
          drawX = annot.xPt + Math.max(0, annot.widthPt - tw);
        }
        const baselineY = pageHeight - yTop - exportSizePt * 0.88;
        if (lineText) {
          if (activeScaleX !== 1) {
            page.pushOperators(
              pushGraphicsState(),
              concatTransformationMatrix(activeScaleX, 0, 0, 1, drawX * (1 - activeScaleX), 0)
            );
          }
          page.drawText(lineText, {
            x: drawX,
            y: baselineY,
            size: exportSizePt,
            font,
            color,
          });
          if (activeScaleX !== 1) {
            page.pushOperators(popGraphicsState());
          }
          if (annot.underline) {
            page.drawLine({
              start: { x: drawX, y: baselineY - 1.5 },
              end: { x: drawX + tw, y: baselineY - 1.5 },
              thickness: 0.7,
              color,
            });
          }
          if (annot.strike) {
            page.drawLine({
              start: { x: drawX, y: baselineY + exportSizePt * 0.32 },
              end: { x: drawX + tw, y: baselineY + exportSizePt * 0.32 },
              thickness: 0.7,
              color,
            });
          }
        }
        yTop += lineStep;
      }
    }
  }

  return pdfDoc.save({ useObjectStreams: true });
}

function escapeRegExp(value: string): string {
  return value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

export function findMatchesInPdfText(
  runs: DetectedPdfTextRun[],
  annotations: PdfPageAnnotation[],
  query: string,
  caseSensitive = false
): PdfSearchMatch[] {
  const trimmed = query.trim();
  if (!trimmed) return [];
  const regex = new RegExp(escapeRegExp(trimmed), caseSensitive ? 'g' : 'gi');
  const replacedRunIds = new Set(
    annotations
      .filter((a): a is ReplaceTextAnnotation => a.type === 'replace-text' && Boolean(a.originalRunId))
      .map((a) => a.originalRunId!)
  );

  const matches: PdfSearchMatch[] = [];

  for (const run of runs) {
    if (replacedRunIds.has(run.id)) continue;
    const found = run.text.match(regex);
    if (found && found.length > 0) {
      matches.push({
        id: `run-${run.id}`,
        pageIndex: run.pageIndex,
        source: 'native-run',
        targetId: run.id,
        previewText: run.text,
        count: found.length,
      });
    }
  }

  for (const annot of annotations) {
    if (annot.type !== 'replace-text' && annot.type !== 'add-text') continue;
    const found = annot.text.match(regex);
    if (found && found.length > 0) {
      matches.push({
        id: `annot-${annot.id}`,
        pageIndex: annot.pageIndex,
        source: 'annotation',
        targetId: annot.id,
        previewText: annot.text,
        count: found.length,
      });
    }
  }

  return matches.sort((a, b) => a.pageIndex - b.pageIndex);
}

/**
 * Enumerates every individual match occurrence across all PDF pages (both native runs
 * and editable annotations) in natural reading order for Google Docs-style Find/Replace.
 */
export function findDetailedOccurrencesInPdfText(
  runs: DetectedPdfTextRun[],
  annotations: PdfPageAnnotation[],
  query: string,
  caseSensitive = false
): PdfDetailedSearchMatch[] {
  const trimmed = query.trim();
  if (!trimmed) return [];
  const regex = new RegExp(escapeRegExp(trimmed), caseSensitive ? 'g' : 'gi');
  const replacedRunIds = new Set(
    annotations
      .filter(
        (a): a is ReplaceTextAnnotation =>
          a.type === 'replace-text' && Boolean(a.originalRunId)
      )
      .map((a) => a.originalRunId!)
  );

  const results: PdfDetailedSearchMatch[] = [];

  for (const run of runs) {
    if (replacedRunIds.has(run.id)) continue;
    regex.lastIndex = 0;
    const totalLen = Math.max(1, run.text.length);
    let m: RegExpExecArray | null;
    let occIdx = 0;
    while ((m = regex.exec(run.text)) !== null) {
      const charStart = m.index;
      const matchText = m[0];
      const charEnd = charStart + matchText.length;
      const startRatio = charStart / totalLen;
      const spanRatio = Math.max(0.04, matchText.length / totalLen);
      results.push({
        id: `occ-run-${run.id}-${occIdx}`,
        pageIndex: run.pageIndex,
        source: 'native-run',
        targetId: run.id,
        occurrenceIndex: occIdx,
        charStart,
        charEnd,
        fullText: run.text,
        matchText,
        xPt: run.xPt,
        yPt: run.yPt,
        widthPt: run.widthPt,
        heightPt: run.heightPt,
        highlightXPt: run.xPt + run.widthPt * startRatio,
        highlightYPt: run.yPt,
        highlightWidthPt: Math.max(8, run.widthPt * spanRatio),
        highlightHeightPt: Math.max(run.heightPt, run.fontSizePt * 1.15),
      });
      occIdx += 1;
      if (matchText.length === 0) break;
    }
  }

  for (const annot of annotations) {
    if (annot.type !== 'replace-text' && annot.type !== 'add-text') continue;
    const typed = annot as ReplaceTextAnnotation | AddTextAnnotation;
    if (!typed.text) continue;
    regex.lastIndex = 0;
    const lines = typed.text.split('\n');
    const isMultiLine = lines.length > 1 || Boolean(parseListPrefix(typed.text));
    const lineH = typed.fontSizePt * (isMultiLine ? 1.48 : 1.15);

    let m: RegExpExecArray | null;
    let occIdx = 0;
    while ((m = regex.exec(typed.text)) !== null) {
      const charStart = m.index;
      const matchText = m[0];
      const charEnd = charStart + matchText.length;

      // Locate which visual line this match falls on and its relative X offset
      const beforeText = typed.text.slice(0, charStart);
      const lineIdx = beforeText.split('\n').length - 1;
      const lineStart = beforeText.lastIndexOf('\n') + 1;
      const currentLineText = lines[lineIdx] ?? typed.text;
      const lineLen = Math.max(1, currentLineText.length);
      const colStart = Math.max(0, charStart - lineStart);
      const estCharW = typed.fontSizePt * 0.54;
      const estLineW = Math.min(typed.widthPt, Math.max(24, lineLen * estCharW));
      const startRatio = Math.min(0.95, colStart / lineLen);
      const spanRatio = Math.max(0.05, Math.min(1 - startRatio, matchText.length / lineLen));

      results.push({
        id: `occ-annot-${typed.id}-${occIdx}`,
        pageIndex: typed.pageIndex,
        source: 'annotation',
        targetId: typed.id,
        occurrenceIndex: occIdx,
        charStart,
        charEnd,
        fullText: typed.text,
        matchText,
        xPt: typed.xPt,
        yPt: typed.yPt,
        widthPt: typed.widthPt,
        heightPt: Math.max(lineH, lines.length * lineH),
        highlightXPt: typed.xPt + estLineW * startRatio,
        highlightYPt: typed.yPt + lineIdx * lineH,
        highlightWidthPt: Math.max(8, estLineW * spanRatio),
        highlightHeightPt: Math.max(12, typed.fontSizePt * 1.2),
      });
      occIdx += 1;
      if (matchText.length === 0) break;
    }
  }

  return results.sort((a, b) => {
    if (a.pageIndex !== b.pageIndex) return a.pageIndex - b.pageIndex;
    if (Math.abs(a.highlightYPt - b.highlightYPt) > 4) {
      return a.highlightYPt - b.highlightYPt;
    }
    if (Math.abs(a.highlightXPt - b.highlightXPt) > 2) {
      return a.highlightXPt - b.highlightXPt;
    }
    return a.charStart - b.charStart;
  });
}

export function replaceSingleOccurrenceInText(
  text: string,
  charStart: number,
  charEnd: number,
  replacement: string
): string {
  const safeStart = Math.max(0, Math.min(text.length, charStart));
  const safeEnd = Math.max(safeStart, Math.min(text.length, charEnd));
  return text.slice(0, safeStart) + replacement + text.slice(safeEnd);
}

export function replaceAllInPdfPages(
  runs: DetectedPdfTextRun[],
  annotations: PdfPageAnnotation[],
  query: string,
  replacement: string,
  caseSensitive = false
): { annotations: PdfPageAnnotation[]; replacementsCount: number } {
  const trimmed = query.trim();
  if (!trimmed) return { annotations, replacementsCount: 0 };
  const regex = new RegExp(escapeRegExp(trimmed), caseSensitive ? 'g' : 'gi');
  let replacementsCount = 0;

  const replacedRunIds = new Set(
    annotations
      .filter((a): a is ReplaceTextAnnotation => a.type === 'replace-text' && Boolean(a.originalRunId))
      .map((a) => a.originalRunId!)
  );

  const nextAnnotations: PdfPageAnnotation[] = annotations.map((annot) => {
    if (annot.type === 'replace-text' || annot.type === 'add-text') {
      const found = annot.text.match(regex);
      if (found && found.length > 0) {
        replacementsCount += found.length;
        return { ...annot, text: annot.text.replace(regex, replacement) };
      }
    }
    return annot;
  });

  for (const run of runs) {
    if (replacedRunIds.has(run.id)) continue;
    const found = run.text.match(regex);
    if (found && found.length > 0) {
      replacementsCount += found.length;
      nextAnnotations.push({
        id: `rep-${run.id}-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
        type: 'replace-text',
        pageIndex: run.pageIndex,
        originalRunId: run.id,
        maskXPt: run.xPt,
        maskYPt: run.yPt,
        maskWidthPt: run.widthPt,
        maskHeightPt: run.heightPt,
        maskColor: run.backgroundColor ?? '#FFFFFF',
        xPt: run.xPt,
        yPt: run.baselineYPt !== undefined ? Math.max(0, run.baselineYPt - run.fontSizePt * 0.89) : run.yPt,
        widthPt: Math.max(run.widthPt + 40, 140),
        text: run.text.replace(regex, replacement),
        fontSizePt: run.fontSizePt,
        fontFamily: run.fontFamily,
        detectedFontName: run.detectedFontName,
        loadedFontFaceName: run.loadedFontFaceName,
        scaleX: run.scaleX,
        bold: Boolean(run.bold),
        italic: Boolean(run.italic),
        underline: false,
        color: run.color ?? '#111827',
      });
    }
  }

  return { annotations: nextAnnotations, replacementsCount };
}

/**
 * Converts extracted native PDF text runs (grouped per page) into structured
 * Tiptap headings, paragraphs, and page breaks for seamless Docs Writer editing.
 */
function buildMarksForRun(run: DetectedPdfTextRun, skipBold = false): TiptapMark[] | undefined {
  const marks: TiptapMark[] = [];
  if (run.bold && !skipBold) marks.push({ type: 'bold' });
  if (run.italic) marks.push({ type: 'italic' });
  const styleAttrs: Record<string, string> = {};
  if (run.color && run.color.toUpperCase() !== '#111827' && run.color.toUpperCase() !== '#000000') {
    styleAttrs.color = run.color;
  }
  if (run.fontFamily === 'times') {
    styleAttrs.fontFamily = 'Georgia, serif';
  } else if (run.fontFamily === 'courier') {
    styleAttrs.fontFamily = '"IBM Plex Mono", monospace';
  }
  if (Object.keys(styleAttrs).length > 0) {
    marks.push({ type: 'textStyle', attrs: styleAttrs });
  }
  return marks.length > 0 ? marks : undefined;
}

export function convertExtractedLinesToTiptapDoc(
  pagesRuns: DetectedPdfTextRun[][]
): TiptapJsonNode {
  const content: TiptapJsonNode[] = [];
  const allFontSizes = pagesRuns
    .flat()
    .map((r) => r.fontSizePt)
    .filter((s) => s > 0)
    .sort((a, b) => a - b);
  const medianSize =
    allFontSizes.length > 0 ? allFontSizes[Math.floor(allFontSizes.length / 2)] : 11;

  pagesRuns.forEach((runs, pageIdx) => {
    if (pageIdx > 0 && content.length > 0) {
      content.push({ type: 'pageBreak' });
    }

    const sorted = [...runs].sort((a, b) =>
      Math.abs(a.yPt - b.yPt) < 4 ? a.xPt - b.xPt : a.yPt - b.yPt
    );

    let paragraphNodes: TiptapJsonNode[] = [];
    let lastY = -1;

    const flushParagraph = () => {
      if (paragraphNodes.length > 0) {
        content.push({
          type: 'paragraph',
          content: paragraphNodes,
        });
      }
      paragraphNodes = [];
    };

    for (const run of sorted) {
      const clean = run.text.trim();
      if (!clean) continue;

      const isLargeHeading = run.fontSizePt >= medianSize * 1.45 && clean.length <= 110;
      const isSubHeading =
        !isLargeHeading && run.fontSizePt >= medianSize * 1.2 && clean.length <= 90;

      if (isLargeHeading || isSubHeading) {
        flushParagraph();
        const marks = buildMarksForRun(run, true);
        content.push({
          type: 'heading',
          attrs: { level: isLargeHeading ? 1 : 2 },
          content: [{ type: 'text', text: clean, ...(marks ? { marks } : {}) }],
        });
        lastY = run.yPt + run.heightPt;
        continue;
      }

      const gap = lastY >= 0 ? run.yPt - lastY : 0;
      if (lastY >= 0 && gap > run.fontSizePt * 1.55) {
        flushParagraph();
      }
      if (paragraphNodes.length > 0) {
        paragraphNodes.push({ type: 'text', text: ' ' });
      }
      const marks = buildMarksForRun(run);
      paragraphNodes.push({
        type: 'text',
        text: clean,
        ...(marks ? { marks } : {}),
      });
      lastY = run.yPt + run.heightPt;
    }

    flushParagraph();
  });

  if (content.length === 0) {
    content.push({
      type: 'paragraph',
      content: [
        {
          type: 'text',
          text: 'No selectable text layer was found in this PDF (it may be a raster scan). You can start typing here or switch to Edit Existing PDF to lift graphics, mask regions, and add formatted text directly.',
        },
      ],
    });
  }

  return { type: 'doc', content };
}

export interface EditorTemplate {
  id: string;
  label: string;
  description: string;
  title: string;
  doc: TiptapJsonNode;
}

export const EDITOR_TEMPLATES: EditorTemplate[] = [
  {
    id: 'blank',
    label: 'Blank Document',
    description: 'Clean A4 sheet ready for writing',
    title: 'Untitled Document',
    doc: {
      type: 'doc',
      content: [
        {
          type: 'heading',
          attrs: { level: 1 },
          content: [{ type: 'text', text: 'Untitled Document' }],
        },
        {
          type: 'paragraph',
          content: [
            {
              type: 'text',
              text: 'Start writing with full inline formatting, headings, checklists, tables, and images. Export as a crisp vector PDF or send straight to the Exact-Size Compressor.',
            },
          ],
        },
      ],
    },
  },
  {
    id: 'letter',
    label: 'Formal Letter',
    description: 'Official cover letter or portal attestation',
    title: 'Official Application Letter',
    doc: {
      type: 'doc',
      content: [
        {
          type: 'paragraph',
          attrs: { textAlign: 'right' },
          content: [
            {
              type: 'text',
              text: 'December 3, 2026',
              marks: [{ type: 'textStyle', attrs: { color: '#4B5563' } }],
            },
          ],
        },
        {
          type: 'heading',
          attrs: { level: 1 },
          content: [{ type: 'text', text: 'Letter of Verification & Submission' }],
        },
        {
          type: 'paragraph',
          content: [{ type: 'text', text: 'To the Admissions & Review Committee,' }],
        },
        {
          type: 'paragraph',
          content: [
            {
              type: 'text',
              text: 'Please find enclosed the complete supporting packet for application reference ',
            },
            {
              type: 'text',
              text: 'APP-2026-8419',
              marks: [{ type: 'bold' }],
            },
            {
              type: 'text',
              text: '. All enclosed documents have been formatted to meet the strict ',
            },
            {
              type: 'text',
              text: '200 KB portal limit',
              marks: [{ type: 'highlight', attrs: { color: '#FEF08A' } }],
            },
            { type: 'text', text: ' while preserving full legibility.' },
          ],
        },
        {
          type: 'bulletList',
          content: [
            {
              type: 'listItem',
              content: [
                {
                  type: 'paragraph',
                  content: [{ type: 'text', text: 'Signed identity verification and proof of residency' }],
                },
              ],
            },
            {
              type: 'listItem',
              content: [
                {
                  type: 'paragraph',
                  content: [{ type: 'text', text: 'Certified transcripts and enrollment confirmation' }],
                },
              ],
            },
          ],
        },
        {
          type: 'paragraph',
          content: [{ type: 'text', text: 'Sincerely,' }],
        },
        {
          type: 'paragraph',
          content: [{ type: 'text', text: 'Alex Rivera', marks: [{ type: 'bold' }] }],
        },
      ],
    },
  },
  {
    id: 'spec',
    label: 'Technical Spec / PRD',
    description: 'Structured headings, checklist, and metrics table',
    title: 'Product Specification Brief',
    doc: {
      type: 'doc',
      content: [
        {
          type: 'heading',
          attrs: { level: 1 },
          content: [{ type: 'text', text: 'Q4 Document Pipeline Specification' }],
        },
        {
          type: 'paragraph',
          content: [
            { type: 'text', text: 'Status: ', marks: [{ type: 'bold' }] },
            {
              type: 'text',
              text: 'Ready for Review',
              marks: [{ type: 'textStyle', attrs: { color: '#1D4ED8' } }, { type: 'bold' }],
            },
            { type: 'text', text: '  |  Owner: Engineering Operations' },
          ],
        },
        {
          type: 'heading',
          attrs: { level: 2 },
          content: [{ type: 'text', text: '1. Deliverable Requirements' }],
        },
        {
          type: 'taskList',
          content: [
            {
              type: 'taskItem',
              attrs: { checked: true },
              content: [
                {
                  type: 'paragraph',
                  content: [{ type: 'text', text: 'Vector text preservation across all generated PDFs' }],
                },
              ],
            },
            {
              type: 'taskItem',
              attrs: { checked: false },
              content: [
                {
                  type: 'paragraph',
                  content: [{ type: 'text', text: 'Final file size verified strictly below 200 KB' }],
                },
              ],
            },
          ],
        },
        {
          type: 'heading',
          attrs: { level: 2 },
          content: [{ type: 'text', text: '2. Acceptance Targets' }],
        },
        {
          type: 'table',
          content: [
            {
              type: 'tableRow',
              content: [
                { type: 'tableHeader', content: [{ type: 'paragraph', content: [{ type: 'text', text: 'Portal Type' }] }] },
                { type: 'tableHeader', content: [{ type: 'paragraph', content: [{ type: 'text', text: 'Size Cap' }] }] },
                { type: 'tableHeader', content: [{ type: 'paragraph', content: [{ type: 'text', text: 'Recommended Codec' }] }] },
              ],
            },
            {
              type: 'tableRow',
              content: [
                { type: 'tableCell', content: [{ type: 'paragraph', content: [{ type: 'text', text: 'Visa & Civil Forms' }] }] },
                { type: 'tableCell', content: [{ type: 'paragraph', content: [{ type: 'text', text: '<= 100 KB' }] }] },
                { type: 'tableCell', content: [{ type: 'paragraph', content: [{ type: 'text', text: '1-Bit CCITT Group 4' }] }] },
              ],
            },
            {
              type: 'tableRow',
              content: [
                { type: 'tableCell', content: [{ type: 'paragraph', content: [{ type: 'text', text: 'KYC Identity & Seals' }] }] },
                { type: 'tableCell', content: [{ type: 'paragraph', content: [{ type: 'text', text: '<= 300 KB' }] }] },
                { type: 'tableCell', content: [{ type: 'paragraph', content: [{ type: 'text', text: '16-Color Crisp Indexed' }] }] },
              ],
            },
          ],
        },
      ],
    },
  },
  {
    id: 'notes',
    label: 'Meeting Notes',
    description: 'Action items, decisions, and follow-ups',
    title: 'Project Sync Notes',
    doc: {
      type: 'doc',
      content: [
        {
          type: 'heading',
          attrs: { level: 1 },
          content: [{ type: 'text', text: 'Weekly Design & Release Sync' }],
        },
        {
          type: 'blockquote',
          content: [
            {
              type: 'paragraph',
              content: [
                {
                  type: 'text',
                  text: 'Goal: Finalize browser-local PDF editing and confirm all exports compress cleanly below 200 KB.',
                },
              ],
            },
          ],
        },
        {
          type: 'heading',
          attrs: { level: 2 },
          content: [{ type: 'text', text: 'Action Items' }],
        },
        {
          type: 'taskList',
          content: [
            {
              type: 'taskItem',
              attrs: { checked: true },
              content: [{ type: 'paragraph', content: [{ type: 'text', text: 'Verify inline bold, italic, and table export to vector PDF' }] }],
            },
            {
              type: 'taskItem',
              attrs: { checked: false },
              content: [{ type: 'paragraph', content: [{ type: 'text', text: 'Review signed onboarding packet in Direct PDF Editor' }] }],
            },
          ],
        },
      ],
    },
  },
];
