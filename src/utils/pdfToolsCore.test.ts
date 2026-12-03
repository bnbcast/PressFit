import test from 'node:test';
import assert from 'node:assert/strict';
import { PDFDocument, StandardFonts } from 'pdf-lib';
import {
  applyWatermarkAndPageNumbers,
  buildSplitEveryNChunks,
  formatPageNumberLabel,
  mergePdfBuffers,
  organizePdfBuffer,
  parsePageRangeExpression,
  readPdfMetadata,
  splitPdfBuffer,
  updateOrStripPdfMetadata,
} from './pdfToolsCore';
import { computeCrc32, createZipArchive } from './zipArchive';

async function createTestPdf(pageCount: number, title = ''): Promise<Uint8Array> {
  const doc = await PDFDocument.create();
  if (title) {
    doc.setTitle(title);
    doc.setAuthor('Test Author');
    doc.setCreator('Scanner Utility');
  }
  const font = await doc.embedFont(StandardFonts.Helvetica);
  for (let i = 0; i < pageCount; i++) {
    const page = doc.addPage([595, 842]);
    page.drawText(`Page ${i + 1}`, { x: 40, y: 780, size: 16, font });
  }
  return doc.save();
}

test('parsePageRangeExpression parses valid single pages, ranges, and empty-all fallback', () => {
  const res = parsePageRangeExpression('1-3, 5, 8-9', 10);
  assert.equal(res.valid, true);
  assert.deepEqual(res.indices, [0, 1, 2, 4, 7, 8]);
  assert.equal(res.groups.length, 3);
  assert.equal(res.groups[0].label, '1-3');

  const all = parsePageRangeExpression('', 4, { allowEmptyAll: true });
  assert.equal(all.valid, true);
  assert.deepEqual(all.indices, [0, 1, 2, 3]);
});

test('parsePageRangeExpression rejects out-of-bounds, reversed, and malformed ranges', () => {
  assert.equal(parsePageRangeExpression('0-2', 5).valid, false);
  assert.equal(parsePageRangeExpression('1-7', 5).valid, false);
  assert.equal(parsePageRangeExpression('4-2', 5).valid, false);
  assert.equal(parsePageRangeExpression('1, abc', 5).valid, false);
  assert.equal(parsePageRangeExpression('', 5).valid, false);
});

test('buildSplitEveryNChunks partitions page counts cleanly', () => {
  const chunks = buildSplitEveryNChunks(7, 3);
  assert.deepEqual(
    chunks.map((c) => c.indices),
    [
      [0, 1, 2],
      [3, 4, 5],
      [6],
    ]
  );
  assert.deepEqual(
    chunks.map((c) => c.label),
    ['p1-3', 'p4-6', 'p7']
  );
});

test('mergePdfBuffers combines multiple PDFs with optional page subsets', async () => {
  const a = await createTestPdf(4);
  const b = await createTestPdf(3);

  const merged = await mergePdfBuffers([
    { name: 'a.pdf', bytes: a, pageRange: '1-2' },
    { name: 'b.pdf', bytes: b },
  ]);

  assert.equal(merged.pageCount, 5);
  const loaded = await PDFDocument.load(merged.bytes);
  assert.equal(loaded.getPageCount(), 5);
});

test('splitPdfBuffer splits by custom ranges and every-N chunks accurately', async () => {
  const src = await createTestPdf(6);

  const byRanges = await splitPdfBuffer({
    sourceName: 'packet.pdf',
    sourceBytes: src,
    mode: 'ranges',
    rangeExpression: '1-2, 5-6',
  });
  assert.equal(byRanges.length, 2);
  assert.equal(byRanges[0].pageCount, 2);
  assert.equal(byRanges[1].pageCount, 2);

  const extractedOne = await splitPdfBuffer({
    sourceName: 'packet.pdf',
    sourceBytes: src,
    mode: 'ranges',
    rangeExpression: '1, 4, 6',
    mergeRangesIntoSinglePdf: true,
  });
  assert.equal(extractedOne.length, 1);
  assert.equal(extractedOne[0].pageCount, 3);

  const everyTwo = await splitPdfBuffer({
    sourceName: 'packet.pdf',
    sourceBytes: src,
    mode: 'every-n',
    everyN: 2,
  });
  assert.equal(everyTwo.length, 3);
});

test('organizePdfBuffer reorders, duplicates, deletes, and rotates pages accurately', async () => {
  const src = await createTestPdf(4);
  const result = await organizePdfBuffer(src, [
    { sourceIndex: 2, rotationDeg: 90 },
    { sourceIndex: 0, rotationDeg: 180 },
    { sourceIndex: 0, rotationDeg: 0 },
  ]);

  assert.equal(result.pageCount, 3);
  const doc = await PDFDocument.load(result.bytes);
  assert.equal(doc.getPageCount(), 3);
  assert.equal(doc.getPage(0).getRotation().angle, 90);
  assert.equal(doc.getPage(1).getRotation().angle, 180);
  assert.equal(doc.getPage(2).getRotation().angle, 0);
});

test('applyWatermarkAndPageNumbers stamps PDF pages cleanly and formats labels', async () => {
  assert.equal(formatPageNumberLabel(2, 5, 'page-x-of-n'), 'Page 2 of 5');
  assert.equal(formatPageNumberLabel(2, 5, 'x-slash-n'), '2 / 5');
  assert.equal(formatPageNumberLabel(2, 5, 'x-only'), '2');

  const src = await createTestPdf(2);
  const stamped = await applyWatermarkAndPageNumbers(src, {
    enableWatermark: true,
    watermarkText: 'CONFIDENTIAL',
    watermarkOpacity: 0.25,
    watermarkFontSize: 44,
    watermarkAngle: -45,
    watermarkColor: 'cobalt',
    enablePageNumbers: true,
    pageNumberPosition: 'bottom-right',
    pageNumberFormat: 'page-x-of-n',
    pageNumberStart: 1,
    pageNumberMarginPt: 24,
  });

  assert.equal(stamped.pageCount, 2);
  assert.ok(stamped.bytes.byteLength > src.byteLength);
});

test('readPdfMetadata and updateOrStripPdfMetadata edit and strip metadata cleanly', async () => {
  const src = await createTestPdf(2, 'Quarterly Tax Statement');
  const initial = await readPdfMetadata(src);
  assert.equal(initial.metadata.title, 'Quarterly Tax Statement');
  assert.equal(initial.metadata.author, 'Test Author');
  assert.ok(initial.populatedCount >= 3);

  const updated = await updateOrStripPdfMetadata(src, 'update', {
    title: 'Clean Filing',
    author: 'Operations Desk',
    subject: '2026 Return',
    keywords: 'tax, filing',
    creator: 'PressDocumentFit',
    producer: 'PressDocumentFit',
  });
  const afterUpdate = await readPdfMetadata(updated.bytes);
  assert.equal(afterUpdate.metadata.title, 'Clean Filing');
  assert.equal(afterUpdate.metadata.author, 'Operations Desk');

  const stripped = await updateOrStripPdfMetadata(src, 'strip');
  const afterStrip = await readPdfMetadata(stripped.bytes);
  assert.equal(afterStrip.metadata.title, '');
  assert.equal(afterStrip.metadata.author, '');
  assert.equal(afterStrip.metadata.creator, '');
  assert.equal(afterStrip.pageCount, 2);
});

test('createZipArchive writes valid PKZIP signatures and IEEE CRC-32 checksum', () => {
  const hello = new TextEncoder().encode('123456789');
  // Standard IEEE CRC-32 check vector for ASCII "123456789" is 0xCBF43926
  assert.equal(computeCrc32(hello), 0xcbf43926);

  const zip = createZipArchive([
    { name: 'page-1.png', data: new Uint8Array([1, 2, 3, 4]) },
    { name: 'page-1.png', data: new Uint8Array([5, 6, 7]) },
  ]);
  const view = new DataView(zip.buffer, zip.byteOffset, zip.byteLength);
  // Local file header signature PK\x03\x04
  assert.equal(view.getUint32(0, true), 0x04034b50);
  // End of central directory signature PK\x05\x06 at tail - 22
  assert.equal(view.getUint32(zip.length - 22, true), 0x06054b50);
  // Total entries in EOCD = 2
  assert.equal(view.getUint16(zip.length - 12, true), 2);
});
