import { degrees, PDFDocument, rgb, StandardFonts } from 'pdf-lib';

/**
 * Pure, deterministic PDF structural operations & range parsers powered by pdf-lib.
 * Runs identically in browser memory and headless Node/Bun test suites.
 */

export interface PageRangeParseResult {
  valid: boolean;
  /** 0-based page indices in requested order */
  indices: number[];
  /** Individual groups separated by commas (useful for Split chunks) */
  groups: Array<{ label: string; indices: number[] }>;
  error?: string;
}

/**
 * Parses expressions like "1-3, 5, 8-10" against a 1..pageCount PDF.
 * Empty expressions default to all pages when allowEmptyAll is true.
 */
export function parsePageRangeExpression(
  expression: string,
  pageCount: number,
  options?: { allowEmptyAll?: boolean }
): PageRangeParseResult {
  const trimmed = expression.trim();
  if (pageCount < 1) {
    return { valid: false, indices: [], groups: [], error: 'Document has no pages.' };
  }

  if (!trimmed) {
    if (options?.allowEmptyAll) {
      const all = Array.from({ length: pageCount }, (_, i) => i);
      return {
        valid: true,
        indices: all,
        groups: [{ label: pageCount === 1 ? '1' : `1-${pageCount}`, indices: all }],
      };
    }
    return {
      valid: false,
      indices: [],
      groups: [],
      error: `Enter page numbers or ranges between 1 and ${pageCount} (for example: 1-3, 5).`,
    };
  }

  const tokens = trimmed
    .split(',')
    .map((t) => t.trim())
    .filter((t) => t.length > 0);

  if (tokens.length === 0) {
    return {
      valid: false,
      indices: [],
      groups: [],
      error: `Enter page numbers or ranges between 1 and ${pageCount}.`,
    };
  }

  const indices: number[] = [];
  const groups: Array<{ label: string; indices: number[] }> = [];

  for (const token of tokens) {
    const singleMatch = /^(\d+)$/.exec(token);
    if (singleMatch) {
      const pageNum = Number(singleMatch[1]);
      if (pageNum < 1 || pageNum > pageCount) {
        return {
          valid: false,
          indices: [],
          groups: [],
          error: `Page ${pageNum} is out of bounds (document has ${pageCount} ${pageCount === 1 ? 'page' : 'pages'}).`,
        };
      }
      indices.push(pageNum - 1);
      groups.push({ label: `${pageNum}`, indices: [pageNum - 1] });
      continue;
    }

    const rangeMatch = /^(\d+)\s*-\s*(\d+)$/.exec(token);
    if (rangeMatch) {
      const start = Number(rangeMatch[1]);
      const end = Number(rangeMatch[2]);
      if (start < 1 || end < 1 || start > pageCount || end > pageCount) {
        return {
          valid: false,
          indices: [],
          groups: [],
          error: `Range "${token}" is out of bounds (valid pages: 1–${pageCount}).`,
        };
      }
      if (start > end) {
        return {
          valid: false,
          indices: [],
          groups: [],
          error: `Range "${token}" has a start page greater than its end page.`,
        };
      }
      const groupIndices: number[] = [];
      for (let p = start; p <= end; p++) {
        indices.push(p - 1);
        groupIndices.push(p - 1);
      }
      groups.push({
        label: start === end ? `${start}` : `${start}-${end}`,
        indices: groupIndices,
      });
      continue;
    }

    return {
      valid: false,
      indices: [],
      groups: [],
      error: `Invalid syntax "${token}". Use comma-separated numbers or ranges like 1-3, 5.`,
    };
  }

  return { valid: true, indices, groups };
}

export function buildSplitEveryNChunks(
  pageCount: number,
  chunkSize: number
): Array<{ label: string; indices: number[] }> {
  const safeStep = Math.max(1, Math.min(pageCount, Math.floor(chunkSize)));
  const chunks: Array<{ label: string; indices: number[] }> = [];
  for (let start = 0; start < pageCount; start += safeStep) {
    const end = Math.min(pageCount - 1, start + safeStep - 1);
    const indices: number[] = [];
    for (let idx = start; idx <= end; idx++) {
      indices.push(idx);
    }
    const label = start === end ? `p${start + 1}` : `p${start + 1}-${end + 1}`;
    chunks.push({ label, indices });
  }
  return chunks;
}

export interface MergeSourceInput {
  name: string;
  bytes: Uint8Array;
  /** Optional range expression such as "1-3, 5"; empty includes all pages */
  pageRange?: string;
}

export async function mergePdfBuffers(
  sources: MergeSourceInput[],
  onProgress?: (ratio: number, message: string) => void
): Promise<{ bytes: Uint8Array; pageCount: number }> {
  if (sources.length < 2) {
    throw new Error('Add at least two PDF files to merge.');
  }

  const merged = await PDFDocument.create();
  let totalPages = 0;

  for (let i = 0; i < sources.length; i++) {
    const src = sources[i];
    onProgress?.(
      0.1 + (i / sources.length) * 0.78,
      `Merging ${src.name} (${i + 1}/${sources.length})…`
    );
    const srcDoc = await PDFDocument.load(src.bytes, { ignoreEncryption: true });
    const count = srcDoc.getPageCount();
    const parsed = parsePageRangeExpression(src.pageRange ?? '', count, {
      allowEmptyAll: true,
    });
    if (!parsed.valid) {
      throw new Error(`${src.name}: ${parsed.error}`);
    }
    const copiedPages = await merged.copyPages(srcDoc, parsed.indices);
    for (const page of copiedPages) {
      merged.addPage(page);
      totalPages++;
    }
  }

  onProgress?.(0.95, 'Finalizing merged PDF…');
  const outBytes = await merged.save({ useObjectStreams: true });
  onProgress?.(1, 'Merge complete');
  return { bytes: outBytes, pageCount: totalPages };
}

export type SplitMode = 'ranges' | 'every-n' | 'single-pages';

export interface SplitChunkOutput {
  name: string;
  label: string;
  pageCount: number;
  bytes: Uint8Array;
}

export async function splitPdfBuffer(params: {
  sourceName: string;
  sourceBytes: Uint8Array;
  mode: SplitMode;
  rangeExpression?: string;
  everyN?: number;
  /** If true in 'ranges' mode, combines all selected ranges into one extracted PDF */
  mergeRangesIntoSinglePdf?: boolean;
  onProgress?: (ratio: number, message: string) => void;
}): Promise<SplitChunkOutput[]> {
  const {
    sourceName,
    sourceBytes,
    mode,
    rangeExpression = '',
    everyN = 1,
    mergeRangesIntoSinglePdf = false,
    onProgress,
  } = params;

  onProgress?.(0.08, 'Reading source PDF…');
  const srcDoc = await PDFDocument.load(sourceBytes, { ignoreEncryption: true });
  const pageCount = srcDoc.getPageCount();
  const baseName = sourceName.replace(/\.pdf$/i, '') || 'document';

  let chunks: Array<{ label: string; indices: number[] }> = [];

  if (mode === 'ranges') {
    const parsed = parsePageRangeExpression(rangeExpression, pageCount, {
      allowEmptyAll: false,
    });
    if (!parsed.valid) {
      throw new Error(parsed.error ?? 'Invalid page range.');
    }
    if (mergeRangesIntoSinglePdf) {
      chunks = [
        {
          label: `extracted-${parsed.indices.length}p`,
          indices: parsed.indices,
        },
      ];
    } else {
      chunks = parsed.groups.map((g) => ({
        label: `p${g.label}`,
        indices: g.indices,
      }));
    }
  } else if (mode === 'every-n') {
    chunks = buildSplitEveryNChunks(pageCount, everyN);
  } else {
    chunks = buildSplitEveryNChunks(pageCount, 1);
  }

  const outputs: SplitChunkOutput[] = [];
  for (let i = 0; i < chunks.length; i++) {
    const chunk = chunks[i];
    onProgress?.(
      0.15 + (i / chunks.length) * 0.8,
      `Building output ${i + 1} of ${chunks.length} (${chunk.label})…`
    );
    const outDoc = await PDFDocument.create();
    const copied = await outDoc.copyPages(srcDoc, chunk.indices);
    for (const page of copied) {
      outDoc.addPage(page);
    }
    const bytes = await outDoc.save({ useObjectStreams: true });
    outputs.push({
      name: `${baseName}-${chunk.label}.pdf`,
      label: chunk.label,
      pageCount: chunk.indices.length,
      bytes,
    });
  }

  onProgress?.(1, 'Split complete');
  return outputs;
}

export interface OrganizePageInstruction {
  /** 0-based source page index */
  sourceIndex: number;
  /** Additional clockwise rotation in degrees (0, 90, 180, 270) */
  rotationDeg: number;
}

export async function organizePdfBuffer(
  sourceBytes: Uint8Array,
  instructions: OrganizePageInstruction[],
  onProgress?: (ratio: number, message: string) => void
): Promise<{ bytes: Uint8Array; pageCount: number }> {
  if (instructions.length === 0) {
    throw new Error('Keep at least one page to build the organized PDF.');
  }

  onProgress?.(0.12, 'Loading source PDF…');
  const srcDoc = await PDFDocument.load(sourceBytes, { ignoreEncryption: true });
  const totalSrcPages = srcDoc.getPageCount();
  const outDoc = await PDFDocument.create();

  for (let i = 0; i < instructions.length; i++) {
    const item = instructions[i];
    if (item.sourceIndex < 0 || item.sourceIndex >= totalSrcPages) {
      throw new Error(`Page index ${item.sourceIndex + 1} is out of bounds.`);
    }
    onProgress?.(
      0.2 + (i / instructions.length) * 0.7,
      `Assembling page ${i + 1} of ${instructions.length}…`
    );
    const [copiedPage] = await outDoc.copyPages(srcDoc, [item.sourceIndex]);
    const existingAngle = copiedPage.getRotation().angle;
    const normalized = (((existingAngle + item.rotationDeg) % 360) + 360) % 360;
    if (normalized !== existingAngle) {
      copiedPage.setRotation(degrees(normalized));
    }
    outDoc.addPage(copiedPage);
  }

  onProgress?.(0.95, 'Saving organized PDF…');
  const outBytes = await outDoc.save({ useObjectStreams: true });
  onProgress?.(1, 'Organized PDF ready');
  return { bytes: outBytes, pageCount: instructions.length };
}

export type ImagePageSize = 'a4' | 'letter' | 'fit';
export type ImagePageOrientation = 'auto' | 'portrait' | 'landscape';
export type ImagePageMargin = 'none' | 'standard' | 'wide';

export interface ImagePdfItemInput {
  name: string;
  mimeType: 'image/jpeg' | 'image/png';
  bytes: Uint8Array;
  rotationDeg: number;
}

const PAGE_DIMS_PT: Record<'a4' | 'letter', { w: number; h: number }> = {
  a4: { w: 595.28, h: 841.89 },
  letter: { w: 612, h: 792 },
};

const MARGIN_PT: Record<ImagePageMargin, number> = {
  none: 0,
  standard: 28,
  wide: 54,
};

export async function buildPdfFromImages(params: {
  images: ImagePdfItemInput[];
  pageSize: ImagePageSize;
  orientation: ImagePageOrientation;
  margin: ImagePageMargin;
  onProgress?: (ratio: number, message: string) => void;
}): Promise<{ bytes: Uint8Array; pageCount: number }> {
  const { images, pageSize, orientation, margin, onProgress } = params;
  if (images.length === 0) {
    throw new Error('Add at least one image to create a PDF.');
  }

  const outDoc = await PDFDocument.create();
  const marginPt = MARGIN_PT[margin];

  for (let i = 0; i < images.length; i++) {
    const item = images[i];
    onProgress?.(
      0.1 + (i / images.length) * 0.8,
      `Embedding ${item.name} (${i + 1}/${images.length})…`
    );

    const embedded =
      item.mimeType === 'image/png'
        ? await outDoc.embedPng(item.bytes)
        : await outDoc.embedJpg(item.bytes);

    const rot = (((item.rotationDeg % 360) + 360) % 360) as 0 | 90 | 180 | 270;
    const swapped = rot === 90 || rot === 270;
    const effW = swapped ? embedded.height : embedded.width;
    const effH = swapped ? embedded.width : embedded.height;

    let pageW: number;
    let pageH: number;

    if (pageSize === 'fit') {
      // Scale pixel dimensions assuming 150 DPI if large, keeping readable PDF point size
      const scale = Math.min(1, 595.28 / Math.max(effW, 1));
      const drawW = effW * scale;
      const drawH = effH * scale;
      pageW = drawW + marginPt * 2;
      pageH = drawH + marginPt * 2;
    } else {
      const base = PAGE_DIMS_PT[pageSize];
      const useLandscape =
        orientation === 'landscape' ||
        (orientation === 'auto' && effW > effH);
      pageW = useLandscape ? base.h : base.w;
      pageH = useLandscape ? base.w : base.h;
    }

    const page = outDoc.addPage([pageW, pageH]);
    const availW = Math.max(10, pageW - marginPt * 2);
    const availH = Math.max(10, pageH - marginPt * 2);
    const fitScale = Math.min(availW / effW, availH / effH);
    const drawEffW = effW * fitScale;
    const drawEffH = effH * fitScale;

    const rawDrawW = embedded.width * fitScale;
    const rawDrawH = embedded.height * fitScale;
    const cx = pageW / 2;
    const cy = pageH / 2;

    // Position the rotated image centered inside [cx - drawEffW/2, cy - drawEffH/2]
    let x = cx - rawDrawW / 2;
    let y = cy - rawDrawH / 2;
    let pdfAngle = 0;

    if (rot === 90) {
      // 90° clockwise = -90° CCW in PDF coordinate space
      pdfAngle = -90;
      x = cx - drawEffW / 2;
      y = cy + drawEffH / 2;
    } else if (rot === 180) {
      pdfAngle = 180;
      x = cx + rawDrawW / 2;
      y = cy + rawDrawH / 2;
    } else if (rot === 270) {
      pdfAngle = 90;
      x = cx + drawEffW / 2;
      y = cy - drawEffH / 2;
    }

    page.drawImage(embedded, {
      x,
      y,
      width: rawDrawW,
      height: rawDrawH,
      rotate: degrees(pdfAngle),
    });
  }

  onProgress?.(0.95, 'Saving PDF…');
  const bytes = await outDoc.save({ useObjectStreams: true });
  onProgress?.(1, 'PDF created');
  return { bytes, pageCount: images.length };
}

export type WatermarkColorKey = 'slate' | 'cobalt' | 'crimson';
export type PageNumberPosition =
  | 'bottom-right'
  | 'bottom-center'
  | 'bottom-left'
  | 'top-right';
export type PageNumberFormat = 'page-x-of-n' | 'x-slash-n' | 'x-only';

export interface WatermarkAndNumbersOptions {
  enableWatermark: boolean;
  watermarkText: string;
  watermarkOpacity: number; // 0.05..0.6
  watermarkFontSize: number; // 20..88
  watermarkAngle: number; // -45 or 0
  watermarkColor: WatermarkColorKey;
  enablePageNumbers: boolean;
  pageNumberPosition: PageNumberPosition;
  pageNumberFormat: PageNumberFormat;
  pageNumberStart: number;
  pageNumberMarginPt: number;
}

const WATERMARK_RGB: Record<WatermarkColorKey, [number, number, number]> = {
  slate: [0.22, 0.25, 0.32],
  cobalt: [0.11, 0.31, 0.85],
  crimson: [0.73, 0.11, 0.11],
};

export function formatPageNumberLabel(
  pageNumber: number,
  totalPages: number,
  format: PageNumberFormat
): string {
  if (format === 'page-x-of-n') return `Page ${pageNumber} of ${totalPages}`;
  if (format === 'x-slash-n') return `${pageNumber} / ${totalPages}`;
  return `${pageNumber}`;
}

export async function applyWatermarkAndPageNumbers(
  sourceBytes: Uint8Array,
  options: WatermarkAndNumbersOptions,
  onProgress?: (ratio: number, message: string) => void
): Promise<{ bytes: Uint8Array; pageCount: number }> {
  const hasWatermark =
    options.enableWatermark && options.watermarkText.trim().length > 0;
  const hasNumbers = options.enablePageNumbers;

  if (!hasWatermark && !hasNumbers) {
    throw new Error('Enable a text watermark or page numbers before applying.');
  }

  onProgress?.(0.1, 'Loading PDF…');
  const pdfDoc = await PDFDocument.load(sourceBytes, { ignoreEncryption: true });
  const fontBold = await pdfDoc.embedFont(StandardFonts.HelveticaBold);
  const fontRegular = await pdfDoc.embedFont(StandardFonts.Helvetica);

  const pages = pdfDoc.getPages();
  const totalPages = pages.length;
  const [r, g, b] = WATERMARK_RGB[options.watermarkColor];
  const watermarkText = options.watermarkText.trim();
  const safeOpacity = Math.max(0.05, Math.min(0.75, options.watermarkOpacity));
  const safeSize = Math.max(16, Math.min(96, options.watermarkFontSize));
  const startNum = Math.max(1, Math.floor(options.pageNumberStart || 1));
  const margin = Math.max(14, Math.min(72, options.pageNumberMarginPt || 26));

  for (let i = 0; i < totalPages; i++) {
    onProgress?.(
      0.15 + (i / totalPages) * 0.78,
      `Stamping page ${i + 1} of ${totalPages}…`
    );
    const page = pages[i];
    const { width, height } = page.getSize();

    if (hasWatermark) {
      const textWidth = fontBold.widthOfTextAtSize(watermarkText, safeSize);
      const rad = (options.watermarkAngle * Math.PI) / 180;
      const cos = Math.cos(rad);
      const sin = Math.sin(rad);
      // Center rotated text block accurately around the page midpoint
      const x = width / 2 - (textWidth / 2) * cos + (safeSize / 3) * sin;
      const y = height / 2 - (textWidth / 2) * sin - (safeSize / 3) * cos;

      page.drawText(watermarkText, {
        x,
        y,
        size: safeSize,
        font: fontBold,
        color: rgb(r, g, b),
        opacity: safeOpacity,
        rotate: degrees(options.watermarkAngle),
      });
    }

    if (hasNumbers) {
      const numSize = 10;
      const label = formatPageNumberLabel(
        startNum + i,
        startNum + totalPages - 1,
        options.pageNumberFormat
      );
      const labelWidth = fontRegular.widthOfTextAtSize(label, numSize);

      let x = width - margin - labelWidth;
      let y = margin;

      if (options.pageNumberPosition === 'bottom-center') {
        x = (width - labelWidth) / 2;
        y = margin;
      } else if (options.pageNumberPosition === 'bottom-left') {
        x = margin;
        y = margin;
      } else if (options.pageNumberPosition === 'top-right') {
        x = width - margin - labelWidth;
        y = height - margin - numSize;
      }

      page.drawText(label, {
        x,
        y,
        size: numSize,
        font: fontRegular,
        color: rgb(0.24, 0.27, 0.34),
      });
    }
  }

  onProgress?.(0.95, 'Saving stamped PDF…');
  const bytes = await pdfDoc.save({ useObjectStreams: true });
  onProgress?.(1, 'Stamping complete');
  return { bytes, pageCount: totalPages };
}

export interface PdfMetadataFields {
  title: string;
  author: string;
  subject: string;
  keywords: string;
  creator: string;
  producer: string;
  creationDate: string;
  modificationDate: string;
}

export async function readPdfMetadata(
  sourceBytes: Uint8Array
): Promise<{ metadata: PdfMetadataFields; pageCount: number; populatedCount: number }> {
  const pdfDoc = await PDFDocument.load(sourceBytes, {
    ignoreEncryption: true,
    updateMetadata: false,
  });

  const creation = pdfDoc.getCreationDate();
  const modified = pdfDoc.getModificationDate();

  const metadata: PdfMetadataFields = {
    title: pdfDoc.getTitle() ?? '',
    author: pdfDoc.getAuthor() ?? '',
    subject: pdfDoc.getSubject() ?? '',
    keywords: pdfDoc.getKeywords() ?? '',
    creator: pdfDoc.getCreator() ?? '',
    producer: pdfDoc.getProducer() ?? '',
    creationDate: creation ? creation.toISOString().slice(0, 19).replace('T', ' ') : '',
    modificationDate: modified ? modified.toISOString().slice(0, 19).replace('T', ' ') : '',
  };

  const populatedCount = Object.values(metadata).filter((v) => v.trim().length > 0).length;

  return {
    metadata,
    pageCount: pdfDoc.getPageCount(),
    populatedCount,
  };
}

export async function updateOrStripPdfMetadata(
  sourceBytes: Uint8Array,
  mode: 'update' | 'strip',
  fields?: Pick<
    PdfMetadataFields,
    'title' | 'author' | 'subject' | 'keywords' | 'creator' | 'producer'
  >
): Promise<{ bytes: Uint8Array; pageCount: number }> {
  const pdfDoc = await PDFDocument.load(sourceBytes, {
    ignoreEncryption: true,
    updateMetadata: false,
  });

  if (mode === 'strip') {
    // Build a brand-new PDF copying only visual pages so all Info dictionary & XMP metadata are purged cleanly
    const cleanDoc = await PDFDocument.create();
    const indices = Array.from({ length: pdfDoc.getPageCount() }, (_, i) => i);
    const copied = await cleanDoc.copyPages(pdfDoc, indices);
    for (const page of copied) {
      cleanDoc.addPage(page);
    }
    cleanDoc.setTitle('');
    cleanDoc.setAuthor('');
    cleanDoc.setSubject('');
    cleanDoc.setKeywords([]);
    cleanDoc.setCreator('');
    cleanDoc.setProducer('');
    const bytes = await cleanDoc.save({ useObjectStreams: true });
    return { bytes, pageCount: indices.length };
  }

  const next = fields ?? {
    title: '',
    author: '',
    subject: '',
    keywords: '',
    creator: '',
    producer: '',
  };
  pdfDoc.setTitle(next.title.trim());
  pdfDoc.setAuthor(next.author.trim());
  pdfDoc.setSubject(next.subject.trim());
  pdfDoc.setKeywords(
    next.keywords
      .split(',')
      .map((k) => k.trim())
      .filter(Boolean)
  );
  pdfDoc.setCreator(next.creator.trim());
  pdfDoc.setProducer(next.producer.trim());
  pdfDoc.setModificationDate(new Date());

  const bytes = await pdfDoc.save({ useObjectStreams: true });
  return { bytes, pageCount: pdfDoc.getPageCount() };
}
