import assert from 'node:assert/strict';
import test from 'node:test';
import { PDFDocument } from 'pdf-lib';
import {
  buildSymbolFontPdfFromBitmaps,
  clusterGlyphSymbols,
  countEnclosedHoles,
  extractGlyphComponents,
  extractThinVectorRules,
  matchGlyphsStrictHausdorff,
  type ExtractedGlyph,
} from './symbolFontCodec';

function parseAsciiBitmap(rows: string[]): { w: number; h: number; bm: Uint8Array } {
  const h = rows.length;
  const w = rows[0].length;
  const bm = new Uint8Array(w * h);
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      if (rows[y][x] === '#') bm[y * w + x] = 1;
    }
  }
  return { w, h, bm };
}

function makeGlyphFromAscii(rows: string[]): ExtractedGlyph {
  const { w, h, bm } = parseAsciiBitmap(rows);
  let ink = 0;
  let sx = 0;
  let sy = 0;
  let q0 = 0;
  let q1 = 0;
  let q2 = 0;
  let q3 = 0;
  const mx = w * 0.5;
  const my = h * 0.5;
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      if (bm[y * w + x]) {
        ink++;
        sx += x;
        sy += y;
        if (y < my) {
          if (x < mx) q0++;
          else q1++;
        } else {
          if (x < mx) q2++;
          else q3++;
        }
      }
    }
  }
  return {
    x: 0,
    y: 0,
    w,
    h,
    bm,
    ink,
    cx: sx / ink,
    cy: sy / ink,
    q0,
    q1,
    q2,
    q3,
    holes: countEnclosedHoles(bm, w, h),
    symId: -1,
    dx: 0,
    dy: 0,
  };
}

test('extractThinVectorRules extracts thin table borders without slicing solid blocks', () => {
  const w = 100;
  const h = 80;
  const bits = new Uint8Array(w * h);

  // Draw a 2px-thick horizontal rule (length 60)
  for (let y = 10; y < 12; y++) {
    for (let x = 10; x < 70; x++) bits[y * w + x] = 1;
  }
  // Draw a 2px-thick vertical rule (length 50)
  for (let y = 10; y < 60; y++) {
    for (let x = 10; x < 12; x++) bits[y * w + x] = 1;
  }
  // Draw a solid 30x30 black block (logo/badge analog) that must NOT be sliced as a thin rule
  for (let y = 30; y < 60; y++) {
    for (let x = 40; x < 70; x++) bits[y * w + x] = 1;
  }

  const rules = extractThinVectorRules(bits, w, h, 24);
  assert.ok(rules.length >= 2, 'Expected both horizontal and vertical thin rules to be extracted');

  // Verify solid block center pixels remain intact in residual bitmap
  let solidRemaining = 0;
  for (let y = 36; y < 54; y++) {
    for (let x = 46; x < 64; x++) {
      solidRemaining += bits[y * w + x];
    }
  }
  assert.equal(solidRemaining, 18 * 18, 'Solid 30x30 block interior must not be sliced');
});

test('extractGlyphComponents splits touching letter pairs at true valley while keeping L intact', () => {
  const w = 80;
  const h = 40;
  const bits = new Uint8Array(w * h);

  // Touching pair "oo" (width 17, height 10) joined by a 1px bridge at x = 8
  const touchingPair = [
    '..####.....####..',
    '.##..##...##..##.',
    '##....##.##....##',
    '##....##.##....##',
    '##....#####....##',
    '##....##.##....##',
    '##....##.##....##',
    '.##..##...##..##.',
    '..####.....####..',
  ];
  for (let y = 0; y < touchingPair.length; y++) {
    for (let x = 0; x < touchingPair[y].length; x++) {
      if (touchingPair[y][x] === '#') bits[(5 + y) * w + (5 + x)] = 1;
    }
  }

  // Wide uppercase 'L' (width 14, height 11) with a flat 2px foot: no right peak above valley
  const wideL = [
    '##............',
    '##............',
    '##............',
    '##............',
    '##............',
    '##............',
    '##............',
    '##............',
    '##............',
    '##############',
    '##############',
  ];
  for (let y = 0; y < wideL.length; y++) {
    for (let x = 0; x < wideL[y].length; x++) {
      if (wideL[y][x] === '#') bits[(22 + y) * w + (10 + x)] = 1;
    }
  }

  const { glyphs } = extractGlyphComponents(bits, w, h, 36);
  const topGlyphs = glyphs.filter((g) => g.y < 20);
  const bottomGlyphs = glyphs.filter((g) => g.y >= 20);

  assert.equal(topGlyphs.length, 2, 'Touching "oo" pair should split cleanly into 2 glyphs');
  assert.equal(bottomGlyphs.length, 1, 'Wide "L" must NOT be split across its flat foot');
  assert.equal(bottomGlyphs[0].w, 14);
});

test('matchGlyphsStrictHausdorff matches 1px edge jitter and rejects e/c and 6/8 substitutions', () => {
  const letterE = makeGlyphFromAscii([
    '..#####..',
    '.##...##.',
    '##.....##',
    '#########',
    '##.......',
    '##.....##',
    '.##...##.',
    '..#####..',
  ]);

  // Same 'e' with 2 scattered 1px boundary jitter pixels (distance 1 from existing ink)
  const letterEJitter = makeGlyphFromAscii([
    '.######..',
    '.##...##.',
    '##.....##',
    '#########',
    '##.......',
    '##.....##',
    '.##...##.',
    '..######.',
  ]);

  // Letter 'c' (missing the horizontal crossbar of 'e')
  const letterC = makeGlyphFromAscii([
    '..#####..',
    '.##...##.',
    '##.....##',
    '##.......',
    '##.......',
    '##.....##',
    '.##...##.',
    '..#####..',
  ]);

  // Digit '6' vs digit '8' (differ in upper-right vertical stroke)
  const digit6 = makeGlyphFromAscii([
    '..#####..',
    '.##...##.',
    '##.......',
    '#######..',
    '##....##.',
    '##....##.',
    '.##..##..',
    '..####...',
  ]);
  const digit8 = makeGlyphFromAscii([
    '..#####..',
    '.##...##.',
    '##....##.',
    '.######..',
    '##....##.',
    '##....##.',
    '.##..##..',
    '..####...',
  ]);

  assert.notEqual(
    matchGlyphsStrictHausdorff(letterE, letterEJitter),
    null,
    'Identical glyph with minor 1px edge jitter should match'
  );
  assert.equal(
    matchGlyphsStrictHausdorff(letterE, letterC),
    null,
    'Hausdorff-1 gate must strictly reject "e" vs "c" substitution'
  );
  assert.equal(
    matchGlyphsStrictHausdorff(digit6, digit8),
    null,
    'Hausdorff-1 gate must strictly reject "6" vs "8" substitution'
  );
});

test('buildSymbolFontPdfFromBitmaps creates valid multi-page Type 3 symbol PDF with shared dictionary', async () => {
  const glyphA = parseAsciiBitmap([
    '...###...',
    '..##.##..',
    '.##...##.',
    '##.....##',
    '#########',
    '##.....##',
    '##.....##',
    '##.....##',
  ]);
  const glyphH = parseAsciiBitmap([
    '##.....##',
    '##.....##',
    '##.....##',
    '#########',
    '##.....##',
    '##.....##',
    '##.....##',
    '##.....##',
  ]);

  const w = 220;
  const h = 140;
  const pages = Array.from({ length: 4 }, () => {
    const bits = new Uint8Array(w * h);
    // Draw a thin horizontal table line across the page
    for (let x = 10; x < 210; x++) bits[12 * w + x] = 1;
    // Stamp 3 rows × 12 alternating A and H glyphs (36 glyphs/page => 144 instances across 4 pages)
    for (let row = 0; row < 3; row++) {
      for (let col = 0; col < 12; col++) {
        const g = (row + col) % 2 === 0 ? glyphA : glyphH;
        const ox = 14 + col * 16;
        const oy = 24 + row * 24;
        for (let y = 0; y < g.h; y++) {
          for (let x = 0; x < g.w; x++) {
            if (g.bm[y * g.w + x]) bits[(oy + y) * w + (ox + x)] = 1;
          }
        }
      }
    }
    return { width: w, height: h, widthPt: 595, heightPt: 842, bits };
  });

  const result = await buildSymbolFontPdfFromBitmaps(pages, 120);
  assert.equal(result.prototypeCount, 2, 'Should share exactly 2 prototypes ("A" and "H")');
  assert.equal(result.keptInstances, 144, 'All 144 character instances should be placed via Type 3 font');
  assert.equal(result.residualInstances, 0);
  assert.equal(result.reconstructedPages.length, 4);

  // Verify the output is a valid PDF that pdf-lib parses cleanly with 4 pages
  const parsed = await PDFDocument.load(result.pdfBytes);
  assert.equal(parsed.getPageCount(), 4);

  // Verify clustering sanity directly as well
  const extracted = pages.map((p) => {
    const copy = new Uint8Array(p.bits);
    extractThinVectorRules(copy, p.width, p.height, 24);
    return extractGlyphComponents(copy, p.width, p.height, 36).glyphs;
  });
  const protos = clusterGlyphSymbols(extracted, 36);
  assert.equal(protos.length, 2);
});

test('buildSymbolFontPdfFromBitmaps deduplicates identical residual artwork streams across pages', async () => {
  const w = 180;
  const h = 180;
  const makePageWithResidual = (seedOffset: number) => {
    const bits = new Uint8Array(w * h);
    // Large 140x140 high-entropy illustration block (exceeds maxGlyphSize so enters residual layer)
    let state = (seedOffset + 1) * 2654435761;
    for (let y = 20; y < 160; y++) {
      for (let x = 20; x < 160; x++) {
        state = (state * 1664525 + 1013904223) >>> 0;
        if ((state >>> 24) > 128) bits[y * w + x] = 1;
      }
    }
    return { width: w, height: h, widthPt: 595, heightPt: 842, bits };
  };

  const same8 = Array.from({ length: 8 }, () => makePageWithResidual(0));
  const distinct8 = Array.from({ length: 8 }, (_, idx) => makePageWithResidual(idx));

  const dedupPdf = await buildSymbolFontPdfFromBitmaps(same8, 120);
  const uniquePdf = await buildSymbolFontPdfFromBitmaps(distinct8, 120);

  const dedupDoc = await PDFDocument.load(dedupPdf.pdfBytes);
  const uniqueDoc = await PDFDocument.load(uniquePdf.pdfBytes);
  assert.ok(dedupDoc.getPageCount() === 8 && uniqueDoc.getPageCount() === 8);
  assert.ok(
    dedupPdf.pdfBytes.byteLength < uniquePdf.pdfBytes.byteLength * 0.4,
    `Expected residual dedup PDF (${dedupPdf.pdfBytes.byteLength} B) < 40% of unique PDF (${uniquePdf.pdfBytes.byteLength} B)`
  );
});

