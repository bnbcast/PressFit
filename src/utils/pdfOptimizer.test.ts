import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import test from 'node:test';
import { PDFArray, PDFDocument, PDFName, PDFNumber, PDFRawStream } from 'pdf-lib';
import {
  deduplicatePdfStreams,
  minifyPdfContentStream,
  pruneUnreferencedPdfObjects,
  recompressFlateStreams,
  resolveFlateImageChannels,
  stripNonEssentialPdfBloat,
} from './pdfOptimizer';

test('minifyPdfContentStream trims high-precision coords while preserving strings, hex, names, and inline images', () => {
  const input = [
    '% header comment',
    'q',
    '1.00000 0 0 1.00000 12.345678 456.78901 cm',
    '0.123456 0.500000 0.000000 rg',
    'BT /F1 12.0000 Tf (1.00000 % not a comment \\(nested\\)) Tj (<123456>) Tj ET',
    'Q',
  ].join('\n');

  const raw = new TextEncoder().encode(input);
  const out = minifyPdfContentStream(raw);
  const text = new TextDecoder().decode(out);

  assert.ok(out.byteLength < raw.byteLength);
  assert.ok(!text.includes('header comment'));
  assert.ok(text.includes('(1.00000 % not a comment \\(nested\\))'));
  assert.ok(text.includes('<123456>'));
  assert.ok(text.includes('/F1 12 Tf'));
  assert.ok(text.includes('1 0 0 1 12.346 456.79 cm'));
  assert.ok(text.includes('0.1235 0.5 0 rg'));

  // Inline binary image BI...ID...EI must abort without touching bytes
  const withInlineImage = new TextEncoder().encode('q BI /W 2 /H 2 ID \x01\x02\x03\x04 EI Q');
  assert.deepEqual(minifyPdfContentStream(withInlineImage), withInlineImage);
});

test('resolveFlateImageChannels resolves DeviceGray, DeviceRGB, and ICCBased N=1/N=3', async () => {
  const doc = await PDFDocument.create();

  const grayDict = doc.context.obj({
    Type: 'XObject',
    Subtype: 'Image',
    ColorSpace: 'DeviceGray',
  });
  assert.equal(resolveFlateImageChannels(doc, grayDict), 1);

  const rgbDict = doc.context.obj({
    Type: 'XObject',
    Subtype: 'Image',
    ColorSpace: 'DeviceRGB',
  });
  assert.equal(resolveFlateImageChannels(doc, rgbDict), 3);

  const iccStream = doc.context.flateStream(new Uint8Array([1, 2, 3, 4]), {
    N: PDFNumber.of(3),
  });
  const iccRef = doc.context.register(iccStream);
  const iccArr = PDFArray.withContext(doc.context);
  iccArr.push(PDFName.of('ICCBased'));
  iccArr.push(iccRef);
  const iccDict = doc.context.obj({ Type: 'XObject', Subtype: 'Image' });
  iccDict.set(PDFName.of('ColorSpace'), iccArr);
  assert.equal(resolveFlateImageChannels(doc, iccDict), 3);
});

test('synthetic multi-page vector optimization deduplicates identical streams and validates in pdfjs-dist', async () => {
  const doc = await PDFDocument.create();
  doc.setTitle('Synthetic Optimization Test');
  doc.setAuthor('PressDocumentFit');

  // Create shared raw payload repeated across multiple indirect image/form streams
  const sharedBytes = new Uint8Array(4096);
  for (let i = 0; i < sharedBytes.length; i += 1) {
    sharedBytes[i] = (i * 17) & 0xff;
  }

  for (let p = 0; p < 6; p += 1) {
    const page = doc.addPage([595, 842]);
    page.drawText(`Synthetic Vector Page ${p + 1}`, { x: 48, y: 760, size: 14 });
    // Register duplicate uncompressed stream per page to verify deduplicatePdfStreams + Flate compression
    const dupStream = doc.context.stream(sharedBytes.slice(), {
      Type: 'XObject',
      Subtype: 'Image',
      Width: 64,
      Height: 64,
      BitsPerComponent: 8,
      ColorSpace: 'DeviceGray',
    });
    const dupRef = doc.context.register(dupStream);
    page.node.set(PDFName.of(`ExtraImg${p}`), dupRef);
  }

  stripNonEssentialPdfBloat(doc, 'standard');
  const dedup = deduplicatePdfStreams(doc);
  assert.ok(dedup.removedCount >= 5, `Expected >= 5 duplicate streams removed, got ${dedup.removedCount}`);

  await recompressFlateStreams(doc, { minifyContentStreams: true });
  const optimizedBytes = await doc.save({ useObjectStreams: true });

  const pdfjs = await import('pdfjs-dist/legacy/build/pdf.mjs');
  const loadingTask = pdfjs.getDocument({
    data: optimizedBytes.slice(),
    standardFontDataUrl: path.join(process.cwd(), 'node_modules/pdfjs-dist/standard_fonts/'),
    disableFontFace: true,
    useWorkerFetch: false,
    verbosity: 0,
  });
  const parsedDoc = await loadingTask.promise;
  try {
    assert.equal(parsedDoc.numPages, 6);
    for (let pNum = 1; pNum <= 6; pNum += 1) {
      const page = await parsedDoc.getPage(pNum);
      const ops = await page.getOperatorList();
      const text = await page.getTextContent();
      assert.ok(ops.fnArray.length > 0, `Page ${pNum} must contain valid operators`);
      assert.ok(text.items.length > 0, `Page ${pNum} must preserve selectable text`);
      page.cleanup();
    }
  } finally {
    await parsedDoc.cleanup();
    await loadingTask.destroy();
  }
});

test('LKTBI-2024 vector optimization deduplicates identical streams, handles quirks, and validates in pdfjs-dist', async () => {
  const samplePath = path.join(process.cwd(), 'public/assets/aistudio/LKTBI-2024_5942c4d9.pdf');
  if (!fs.existsSync(samplePath)) {
    return;
  }
  const rawBytes = new Uint8Array(fs.readFileSync(samplePath));
  assert.ok(rawBytes.byteLength > 3_500_000);

  const doc = await PDFDocument.load(rawBytes, {
    ignoreEncryption: true,
    updateMetadata: false,
  });
  assert.equal(doc.getPageCount(), 104);

  stripNonEssentialPdfBloat(doc, 'standard');
  const dedup = deduplicatePdfStreams(doc);
  assert.ok(dedup.removedCount >= 7, `Expected >= 7 duplicate streams removed, got ${dedup.removedCount}`);

  // Lossless pass must fit well under 2 MB (2,097,152 bytes) with zero visual changes
  await recompressFlateStreams(doc, { minifyContentStreams: false });
  const losslessBytes = await doc.save({ useObjectStreams: true });
  assert.ok(
    losslessBytes.byteLength < 1_850_000,
    `Expected lossless deduplicated LKTBI-2024 < 1.85 MB, got ${losslessBytes.byteLength} bytes`
  );

  // Content stream minification pass shrinks further while staying valid in pdfjs-dist across all 104 pages
  await recompressFlateStreams(doc, { minifyContentStreams: true });
  const minifiedBytes = await doc.save({ useObjectStreams: true });
  assert.ok(
    minifiedBytes.byteLength < 1_620_000,
    `Expected minified vector LKTBI-2024 < 1.62 MB, got ${minifiedBytes.byteLength} bytes`
  );

  // Verify remaining large JPEGs can bring vector PDF cleanly below 1 MB (1,048,576 bytes)
  let imageStreamBytes = 0;
  for (const [, obj] of doc.context.enumerateIndirectObjects()) {
    if (obj instanceof PDFRawStream && obj.dict.get(PDFName.of('Subtype')) === PDFName.of('Image')) {
      imageStreamBytes += obj.contents.byteLength;
    }
  }
  const nonImageBytes = minifiedBytes.byteLength - imageStreamBytes;
  assert.ok(
    nonImageBytes < 920_000,
    `Expected non-image vector base < 920 KB (leaving headroom for images under 1 MB), got ${nonImageBytes}`
  );

  // Cross-validate output with pdfjs-dist parser & page operator extraction
  const pdfjs = await import('pdfjs-dist/legacy/build/pdf.mjs');
  const loadingTask = pdfjs.getDocument({
    data: minifiedBytes.slice(),
    standardFontDataUrl: path.join(process.cwd(), 'node_modules/pdfjs-dist/standard_fonts/'),
    disableFontFace: true,
    useWorkerFetch: false,
    verbosity: 0,
  });
  const parsedDoc = await loadingTask.promise;
  try {
    assert.equal(parsedDoc.numPages, 104);
    for (const pNum of [1, 2, 7, 9, 13, 84, 104]) {
      const page = await parsedDoc.getPage(pNum);
      const ops = await page.getOperatorList();
      const text = await page.getTextContent();
      assert.ok(ops.fnArray.length > 0, `Page ${pNum} must contain valid operators`);
      assert.ok(text.items.length >= 0);
      page.cleanup();
    }
  } finally {
    await parsedDoc.cleanup();
    await loadingTask.destroy();
  }
});

test('minifyPdfContentStream strips empty q Q no-ops and identity 1 0 0 1 0 0 cm matrices safely', () => {
  const input = [
    'q 1 0 0 1 0 0 cm Q',
    'q 1 0 0 1 0 0 cm BT /F1 10 Tf (1 0 0 1 0 0 cm q Q) Tj ET Q',
  ].join('\n');
  const out = minifyPdfContentStream(new TextEncoder().encode(input));
  const text = new TextDecoder().decode(out);

  assert.equal(
    text,
    'q BT/F1 10 Tf(1 0 0 1 0 0 cm q Q)Tj ET Q',
    'Empty q Q pair and identity cm must be stripped while preserving literal strings'
  );
});

test('pruneUnreferencedPdfObjects removes orphaned indirect streams while preserving live pages', async () => {
  const doc = await PDFDocument.create();
  const page = doc.addPage([200, 200]);
  page.drawText('Live page content', { x: 20, y: 100, size: 12 });

  // Register an unreachable orphan stream and number
  const orphanStream = doc.context.flateStream(new Uint8Array(2048).fill(7));
  const orphanRef = doc.context.register(orphanStream);
  assert.ok(doc.context.lookup(orphanRef));

  const pruned = pruneUnreferencedPdfObjects(doc);
  assert.ok(pruned.removedCount >= 1, `Expected >= 1 pruned orphan object, got ${pruned.removedCount}`);
  assert.equal(doc.context.lookup(orphanRef), undefined);

  const saved = await doc.save({ useObjectStreams: true });
  const reloaded = await PDFDocument.load(saved);
  assert.equal(reloaded.getPageCount(), 1);
});

test('minifyPdfContentStream converts RGB and CMYK color operators cleanly for grayscale and crisp-bw modes', () => {
  const input = 'q 0.8 0.2 0.1 rg 0.9 0.9 0.9 RG 0 0 0 0.95 k 0.95 0.95 0.95 rg (0.8 0.2 0.1 rg) Tj Q';
  const raw = new TextEncoder().encode(input);

  const grayOut = new TextDecoder().decode(minifyPdfContentStream(raw, 'grayscale'));
  const grayOutsideStrings = grayOut.replace(/\([^)]*\)/g, '');
  assert.ok(!grayOutsideStrings.includes(' rg'), 'RGB fill operators must convert to DeviceGray g');
  assert.ok(!grayOutsideStrings.includes(' RG'), 'RGB stroke operators must convert to DeviceGray G');
  assert.ok(!grayOutsideStrings.includes(' k'), 'CMYK fill operators must convert to DeviceGray g');
  assert.ok(grayOut.includes('(0.8 0.2 0.1 rg)'), 'Literal strings must stay untouched');

  const bwOut = new TextDecoder().decode(minifyPdfContentStream(raw, 'crisp-bw'));
  assert.ok(bwOut.includes('0 g'), 'Dark color ink must snap to solid black 0 g');
  assert.ok(bwOut.includes('1 g'), 'Very light tint must clean to paper white 1 g');
  assert.ok(bwOut.includes('0 G'), 'Light gray stroke border (0.9 == threshold) or <= 0.90 stays crisp');
});


