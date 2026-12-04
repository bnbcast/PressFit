import test from 'node:test';
import assert from 'node:assert/strict';
import { PDFDocument, StandardFonts } from 'pdf-lib';
import {
  applyAnnotationsToPdf,
  buildMatchedFontFamilyStack,
  compileRichDocToPdf,
  convertExtractedLinesToTiptapDoc,
  DEFAULT_PAGE_SETUP,
  EDITOR_TEMPLATES,
  findDetailedOccurrencesInPdfText,
  findMatchesInPdfText,
  hasFontFaceGlyphCoverage,
  normalizeDetectedFontCssName,
  replaceAllInPdfPages,
  replaceSingleOccurrenceInText,
  sanitizePdfText,
  wrapImageBytesAsPdf,
} from './pdfEditorCore';
import type {
  DetectedPdfTextRun,
  EditorShapeKind,
  PdfPageAnnotation,
  TiptapJsonNode,
} from '../types/editor';

async function createBasePdf(pages = 2): Promise<Uint8Array> {
  const doc = await PDFDocument.create();
  const font = await doc.embedFont(StandardFonts.Helvetica);
  for (let i = 0; i < pages; i++) {
    const page = doc.addPage([595, 842]);
    page.drawText(`Page ${i + 1} Original Contract Heading`, {
      x: 54,
      y: 760,
      size: 16,
      font,
    });
  }
  return doc.save();
}

test('sanitizePdfText normalizes smart punctuation safely for StandardFonts', () => {
  const out = sanitizePdfText('“Hello”—world… ≤ 200 KB → ✓');
  assert.equal(out, '"Hello"--world... <= 200 KB -> x');
});

test('compileRichDocToPdf generates valid multi-page vector PDF with mixed marks, lists, tables, and page breaks', async () => {
  const doc: TiptapJsonNode = {
    type: 'doc',
    content: [
      {
        type: 'heading',
        attrs: { level: 1 },
        content: [{ type: 'text', text: 'Quarterly Engineering Report' }],
      },
      {
        type: 'paragraph',
        attrs: { textAlign: 'justify' },
        content: [
          { type: 'text', text: 'Regular text with ' },
          { type: 'text', text: 'bold cobalt', marks: [{ type: 'bold' }, { type: 'textStyle', attrs: { color: '#1D4ED8' } }] },
          { type: 'text', text: ', ' },
          { type: 'text', text: 'highlighted italic', marks: [{ type: 'italic' }, { type: 'highlight', attrs: { color: '#FEF08A' } }] },
          { type: 'text', text: ', ' },
          { type: 'text', text: 'underlined link', marks: [{ type: 'link', attrs: { href: 'https://example.com' } }] },
          { type: 'text', text: ', and ' },
          { type: 'text', text: 'inlineCode()', marks: [{ type: 'code' }] },
          { type: 'text', text: '.' },
        ],
      },
      {
        type: 'taskList',
        content: [
          {
            type: 'taskItem',
            attrs: { checked: true },
            content: [{ type: 'paragraph', content: [{ type: 'text', text: 'Completed task item' }] }],
          },
          {
            type: 'taskItem',
            attrs: { checked: false },
            content: [{ type: 'paragraph', content: [{ type: 'text', text: 'Pending task item' }] }],
          },
        ],
      },
      {
        type: 'table',
        content: [
          {
            type: 'tableRow',
            content: [
              { type: 'tableHeader', content: [{ type: 'paragraph', content: [{ type: 'text', text: 'Item' }] }] },
              { type: 'tableHeader', content: [{ type: 'paragraph', content: [{ type: 'text', text: 'Target' }] }] },
            ],
          },
          {
            type: 'tableRow',
            content: [
              { type: 'tableCell', content: [{ type: 'paragraph', content: [{ type: 'text', text: 'Passport Scan' }] }] },
              { type: 'tableCell', content: [{ type: 'paragraph', content: [{ type: 'text', text: '200 KB' }] }] },
            ],
          },
        ],
      },
      { type: 'horizontalRule' },
      { type: 'pageBreak' },
      {
        type: 'heading',
        attrs: { level: 2 },
        content: [{ type: 'text', text: 'Appendix on Page Two' }],
      },
      {
        type: 'blockquote',
        content: [{ type: 'paragraph', content: [{ type: 'text', text: 'Quoted note on page two.' }] }],
      },
    ],
  };

  const compiled = await compileRichDocToPdf(doc, {
    ...DEFAULT_PAGE_SETUP,
    headerText: 'PressDocumentFit Confidential',
    footerText: 'Internal Draft',
    showPageNumbers: true,
  });

  assert.equal(compiled.pageCount, 2);
  assert.ok(compiled.pdfBytes.byteLength > 800);

  const reloaded = await PDFDocument.load(compiled.pdfBytes);
  assert.equal(reloaded.getPageCount(), 2);
});

test('all built-in EDITOR_TEMPLATES compile cleanly to vector PDFs', async () => {
  for (const tpl of EDITOR_TEMPLATES) {
    const res = await compileRichDocToPdf(tpl.doc, DEFAULT_PAGE_SETUP);
    assert.ok(res.pageCount >= 1, `template ${tpl.id} should produce >= 1 page`);
    const loaded = await PDFDocument.load(res.pdfBytes);
    assert.equal(loaded.getPageCount(), res.pageCount);
  }
});

test('applyAnnotationsToPdf burns whiteout, highlight, replace-text, and add-text onto existing PDF', async () => {
  const base = await createBasePdf(2);
  const annotations: PdfPageAnnotation[] = [
    {
      id: 'w1',
      type: 'whiteout',
      pageIndex: 0,
      xPt: 50,
      yPt: 60,
      widthPt: 200,
      heightPt: 22,
      fillColor: '#FFFFFF',
    },
    {
      id: 'h1',
      type: 'highlight',
      pageIndex: 0,
      xPt: 50,
      yPt: 110,
      widthPt: 180,
      heightPt: 16,
      color: '#FDE047',
      opacity: 0.35,
    },
    {
      id: 'r1',
      type: 'replace-text',
      pageIndex: 0,
      maskXPt: 54,
      maskYPt: 66,
      maskWidthPt: 220,
      maskHeightPt: 18,
      maskColor: '#FFFFFF',
      xPt: 54,
      yPt: 66,
      widthPt: 260,
      text: 'Revised Contract Heading',
      fontSizePt: 16,
      fontFamily: 'helvetica',
      bold: true,
      italic: false,
      underline: true,
      color: '#1D4ED8',
    },
    {
      id: 'a1',
      type: 'add-text',
      pageIndex: 1,
      xPt: 72,
      yPt: 140,
      widthPt: 220,
      text: 'Added note on page two',
      fontSizePt: 12,
      fontFamily: 'times',
      bold: false,
      italic: true,
      underline: false,
      color: '#111827',
      backgroundColor: '#F8FAFC',
      align: 'center',
    },
  ];

  const edited = await applyAnnotationsToPdf(base, annotations);
  const reloaded = await PDFDocument.load(edited);
  assert.equal(reloaded.getPageCount(), 2);
  assert.ok(edited.byteLength > base.byteLength);
});

test('findMatchesInPdfText and replaceAllInPdfPages work across native runs and annotations', () => {
  const runs: DetectedPdfTextRun[] = [
    {
      id: 'p0-r0',
      pageIndex: 0,
      xPt: 50,
      yPt: 80,
      widthPt: 150,
      heightPt: 14,
      text: 'Acme Corp Agreement with Acme',
      fontSizePt: 11,
      fontFamily: 'helvetica',
    },
    {
      id: 'p1-r0',
      pageIndex: 1,
      xPt: 50,
      yPt: 80,
      widthPt: 150,
      heightPt: 14,
      text: 'Signed by acme representative',
      fontSizePt: 11,
      fontFamily: 'helvetica',
    },
  ];

  const found = findMatchesInPdfText(runs, [], 'acme', false);
  assert.equal(found.length, 2);
  assert.equal(found[0].count, 2);
  assert.equal(found[1].count, 1);

  const replaced = replaceAllInPdfPages(runs, [], 'acme', 'PressDocumentFit', false);
  assert.equal(replaced.replacementsCount, 3);
  assert.equal(replaced.annotations.length, 2);
  assert.equal(
    (replaced.annotations[0] as Extract<PdfPageAnnotation, { type: 'replace-text' }>).text,
    'PressDocumentFit Corp Agreement with PressDocumentFit'
  );
  assert.equal(
    (replaced.annotations[1] as Extract<PdfPageAnnotation, { type: 'replace-text' }>).text,
    'Signed by PressDocumentFit representative'
  );
});

test('convertExtractedLinesToTiptapDoc converts multi-page runs into headings, paragraphs, and page breaks', () => {
  const pages: DetectedPdfTextRun[][] = [
    [
      {
        id: 'r1',
        pageIndex: 0,
        xPt: 54,
        yPt: 60,
        widthPt: 220,
        heightPt: 22,
        text: 'Executive Summary',
        fontSizePt: 19,
        fontFamily: 'helvetica',
      },
      {
        id: 'r2',
        pageIndex: 0,
        xPt: 54,
        yPt: 100,
        widthPt: 400,
        heightPt: 13,
        text: 'First line of body paragraph',
        fontSizePt: 11,
        fontFamily: 'helvetica',
      },
      {
        id: 'r3',
        pageIndex: 0,
        xPt: 54,
        yPt: 115,
        widthPt: 380,
        heightPt: 13,
        text: 'continues neatly here.',
        fontSizePt: 11,
        fontFamily: 'helvetica',
      },
    ],
    [
      {
        id: 'r4',
        pageIndex: 1,
        xPt: 54,
        yPt: 60,
        widthPt: 300,
        heightPt: 13,
        text: 'Second page paragraph text.',
        fontSizePt: 11,
        fontFamily: 'helvetica',
      },
    ],
  ];

  const doc = convertExtractedLinesToTiptapDoc(pages);
  assert.equal(doc.type, 'doc');
  assert.equal(doc.content?.[0].type, 'heading');
  assert.equal(doc.content?.[1].type, 'paragraph');
  assert.equal(doc.content?.[2].type, 'pageBreak');
  assert.equal(doc.content?.[3].type, 'paragraph');
});

// Minimal valid 1x1 red PNG image bytes
const TINY_PNG_BASE64 =
  'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==';
const TINY_PNG_BYTES = Uint8Array.from(Buffer.from(TINY_PNG_BASE64, 'base64'));
const TINY_PNG_DATA_URL = `data:image/png;base64,${TINY_PNG_BASE64}`;

test('wrapImageBytesAsPdf wraps PNG image into a proportional single-page PDF', async () => {
  const pdfBytes = await wrapImageBytesAsPdf(TINY_PNG_BYTES, 'png');
  const loaded = await PDFDocument.load(pdfBytes);
  assert.equal(loaded.getPageCount(), 1);
  const { width, height } = loaded.getPage(0).getSize();
  // 1x1 square image should produce a square page
  assert.ok(Math.abs(width - height) < 1, `expected square page, got ${width}x${height}`);
  assert.ok(width >= 120);
});

test('applyAnnotationsToPdf handles ImageAnnotation (place, move+mask, delete), all 7 vector Shapes, and text deletion', async () => {
  const base = await createBasePdf(1);
  const shapes: EditorShapeKind[] = ['rect', 'circle', 'line', 'arrow', 'check', 'cross', 'star'];

  const annotations: PdfPageAnnotation[] = [
    {
      id: 'img-move',
      type: 'image',
      pageIndex: 0,
      xPt: 260,
      yPt: 140,
      widthPt: 90,
      heightPt: 60,
      src: TINY_PNG_DATA_URL,
      opacity: 0.9,
      maskXPt: 40,
      maskYPt: 40,
      maskWidthPt: 80,
      maskHeightPt: 50,
      maskColor: '#F3F4F6',
      deleted: false,
    },
    {
      id: 'img-deleted',
      type: 'image',
      pageIndex: 0,
      xPt: 120,
      yPt: 200,
      widthPt: 60,
      heightPt: 60,
      src: TINY_PNG_DATA_URL,
      opacity: 1,
      maskXPt: 120,
      maskYPt: 200,
      maskWidthPt: 60,
      maskHeightPt: 60,
      maskColor: '#FFFFFF',
      deleted: true,
    },
    {
      id: 'rep-erased',
      type: 'replace-text',
      pageIndex: 0,
      maskXPt: 54,
      maskYPt: 66,
      maskWidthPt: 220,
      maskHeightPt: 18,
      maskColor: '#EFF6FF',
      xPt: 54,
      yPt: 66,
      widthPt: 220,
      text: '',
      fontSizePt: 14,
      fontFamily: 'helvetica',
      bold: false,
      italic: false,
      underline: false,
      color: '#111827',
    },
    ...shapes.map((kind, idx): PdfPageAnnotation => ({
      id: `shp-${kind}`,
      type: 'shape',
      pageIndex: 0,
      kind,
      xPt: 40 + idx * 65,
      yPt: 320,
      widthPt: 48,
      heightPt: 48,
      strokeColor: '#1D4ED8',
      fillColor: idx % 2 === 0 ? '#EFF6FF' : null,
      strokeWidth: 2,
      opacity: 0.95,
    })),
  ];

  const outBytes = await applyAnnotationsToPdf(base, annotations);
  const reloaded = await PDFDocument.load(outBytes);
  assert.equal(reloaded.getPageCount(), 1);
  assert.ok(outBytes.byteLength > base.byteLength);
});

test('replaceAllInPdfPages preserves detected bold, italic, ink color, and background mask color', () => {
  const runs: DetectedPdfTextRun[] = [
    {
      id: 'styled-run',
      pageIndex: 0,
      xPt: 60,
      yPt: 90,
      widthPt: 180,
      heightPt: 16,
      text: 'Status: Draft',
      fontSizePt: 13,
      fontFamily: 'times',
      bold: true,
      italic: true,
      color: '#B91C1C',
      backgroundColor: '#FEF2F2',
    },
  ];

  const res = replaceAllInPdfPages(runs, [], 'Draft', 'Approved', false);
  assert.equal(res.replacementsCount, 1);
  const annot = res.annotations[0] as Extract<PdfPageAnnotation, { type: 'replace-text' }>;
  assert.equal(annot.text, 'Status: Approved');
  assert.equal(annot.bold, true);
  assert.equal(annot.italic, true);
  assert.equal(annot.color, '#B91C1C');
  assert.equal(annot.maskColor, '#FEF2F2');
  assert.equal(annot.fontFamily, 'times');

  const tiptapDoc = convertExtractedLinesToTiptapDoc([runs]);
  const firstTextNode = tiptapDoc.content?.[0]?.content?.[0];
  assert.ok(firstTextNode?.marks?.some((m) => m.type === 'bold'));
  assert.ok(firstTextNode?.marks?.some((m) => m.type === 'italic'));
  assert.ok(
    firstTextNode?.marks?.some(
      (m) => m.type === 'textStyle' && m.attrs?.color === '#B91C1C'
    )
  );
});

test('findDetailedOccurrencesInPdfText enumerates multiple occurrences per line in reading order and replaceSingleOccurrenceInText targets exact slice', () => {
  const runs: DetectedPdfTextRun[] = [
    {
      id: 'p1-top',
      pageIndex: 1,
      xPt: 60,
      yPt: 80,
      widthPt: 200,
      heightPt: 14,
      text: 'Page 2 clause mentions Portal.',
      fontSizePt: 11,
      fontFamily: 'helvetica',
    },
    {
      id: 'p0-bottom',
      pageIndex: 0,
      xPt: 60,
      yPt: 220,
      widthPt: 240,
      heightPt: 14,
      text: 'Submit to Portal then verify Portal confirmation.',
      fontSizePt: 11,
      fontFamily: 'helvetica',
    },
    {
      id: 'p0-top',
      pageIndex: 0,
      xPt: 60,
      yPt: 60,
      widthPt: 160,
      heightPt: 14,
      text: 'Portal Instructions',
      fontSizePt: 14,
      fontFamily: 'helvetica',
    },
  ];

  const detailed = findDetailedOccurrencesInPdfText(runs, [], 'portal', false);
  assert.equal(detailed.length, 4);
  assert.equal(detailed[0].targetId, 'p0-top');
  assert.equal(detailed[1].targetId, 'p0-bottom');
  assert.equal(detailed[1].occurrenceIndex, 0);
  assert.equal(detailed[2].targetId, 'p0-bottom');
  assert.equal(detailed[2].occurrenceIndex, 1);
  assert.equal(detailed[3].targetId, 'p1-top');

  const secondOcc = detailed[2];
  const updated = replaceSingleOccurrenceInText(
    runs[1].text,
    secondOcc.charStart,
    secondOcc.charEnd,
    'Gateway'
  );
  assert.equal(updated, 'Submit to Portal then verify Gateway confirmation.');
});

test('normalizeDetectedFontCssName strips PDF subset prefixes and stacked suffixes cleanly', () => {
  assert.equal(normalizeDetectedFontCssName('ABCDEF+CourierNewPS-BoldMT'), 'Courier New');
  assert.equal(normalizeDetectedFontCssName('XYZABC+LiberationMono-BoldItalic'), 'Liberation Mono');
  assert.equal(normalizeDetectedFontCssName('WFINQF+SourceSansPro-Bold'), 'Source Sans Pro');
  assert.equal(normalizeDetectedFontCssName('ABCDEF+ArialNarrow-Italic'), 'Arial Narrow');
  assert.equal(normalizeDetectedFontCssName('QWERTY+SegoeUI-SemiBold'), 'Segoe UI');
  assert.equal(normalizeDetectedFontCssName('TimesNewRomanPSMT'), 'Times New Roman');
  assert.equal(normalizeDetectedFontCssName('g_d0_f1'), '');
  assert.equal(normalizeDetectedFontCssName('sans-serif'), '');
  assert.equal(normalizeDetectedFontCssName('serif'), '');
  assert.equal(normalizeDetectedFontCssName('monospace'), '');
  assert.equal(normalizeDetectedFontCssName(''), '');
});

test('buildMatchedFontFamilyStack omits dropped loadedFontFaceName and preserves monospace/serif fallbacks', () => {
  const withFace = buildMatchedFontFamilyStack('courier', 'ABCDEF+CourierNewPS-BoldMT', 'g_d0_f2');
  assert.ok(withFace.startsWith('"g_d0_f2", "Courier New"'));
  assert.ok(withFace.includes('monospace'));

  const withoutFace = buildMatchedFontFamilyStack('courier', 'ABCDEF+CourierNewPS-BoldMT', undefined);
  assert.ok(!withoutFace.includes('g_d0_f2'));
  assert.ok(withoutFace.startsWith('"Courier New"'));
  assert.ok(withoutFace.includes('"Liberation Mono"'));
  assert.ok(withoutFace.endsWith('monospace'));

  const sourceSans = buildMatchedFontFamilyStack('helvetica', 'GYXKLX+SourceSansPro-Regular', 'g_d0_f2');
  assert.ok(sourceSans.startsWith('"g_d0_f2", "Source Sans Pro", "Source Sans 3"'));
  assert.ok(buildMatchedFontFamilyStack('helvetica', 'ABCDEF+Calibri-Bold').includes('"Carlito"'));
  assert.ok(buildMatchedFontFamilyStack('times', 'ABCDEF+Cambria').includes('"Caladea"'));
});

test('hasFontFaceGlyphCoverage returns false safely when no DOM or unloaded font face exists', () => {
  assert.equal(hasFontFaceGlyphCoverage('g_d0_f2', 'NOMOR : 2027'), false);
  assert.equal(hasFontFaceGlyphCoverage(undefined, '2027'), false);
  assert.equal(hasFontFaceGlyphCoverage('g_d0_f2', ''), false);
});

test('replaceAllInPdfPages and applyAnnotationsToPdf preserve detectedFontName, scaleX, and baselineYPt', async () => {
  const base = await createBasePdf(1);
  const runs: DetectedPdfTextRun[] = [
    {
      id: 'condensed-run',
      pageIndex: 0,
      xPt: 54,
      yPt: 60,
      widthPt: 180,
      heightPt: 14,
      baselineYPt: 72,
      text: 'SMK Jurusan Audio Video/',
      fontSizePt: 10,
      fontFamily: 'helvetica',
      detectedFontName: 'ABCDEF+Calibri-Bold',
      loadedFontFaceName: 'g_d0_f3',
      scaleX: 0.9,
      bold: true,
      italic: false,
      color: '#111827',
      backgroundColor: '#FFFFFF',
    },
  ];
  const res = replaceAllInPdfPages(runs, [], 'Jurusan Audio', 'Audio Video', false);
  assert.equal(res.replacementsCount, 1);
  const rep = res.annotations[0] as Extract<PdfPageAnnotation, { type: 'replace-text' }>;
  assert.equal(rep.detectedFontName, 'ABCDEF+Calibri-Bold');
  assert.equal(rep.loadedFontFaceName, 'g_d0_f3');
  assert.equal(rep.scaleX, 0.9);
  assert.ok(Math.abs(rep.yPt - (72 - 10 * 0.89)) < 0.05);

  const pdfBytes = await applyAnnotationsToPdf(base, [rep]);
  const reloaded = await PDFDocument.load(pdfBytes);
  assert.equal(reloaded.getPageCount(), 1);
  assert.ok(pdfBytes.byteLength > base.byteLength);
});

