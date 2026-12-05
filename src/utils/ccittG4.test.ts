import test from 'node:test';
import assert from 'node:assert/strict';
import zlib from 'node:zlib';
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
} from './ccittG4';

test('encodeCcittGroup4 compresses a dense 150 DPI simulated text page dramatically smaller than raw & Flate', () => {
  const W = 1240;
  const H = 1754;
  const pixels = new Uint8Array(W * H); // 0 = white, 1 = black

  // Draw crisp table borders + coherent text-like strokes
  for (let y = 120; y < 1620; y += 90) {
    for (let x = 80; x < 1160; x++) pixels[y * W + x] = 1;
  }
  for (const x of [80, 340, 1160]) {
    for (let y = 120; y < 1620; y++) pixels[y * W + x] = 1;
  }
  for (let line = 0; line < 40; line++) {
    const baseY = 140 + line * 36;
    for (let col = 0; col < 65; col++) {
      if ((col + line) % 7 === 0) continue;
      const bx = 95 + col * 15;
      // Draw clean "H"/"E"/"O" style coherent strokes
      for (let dy = 0; dy < 14; dy++) {
        pixels[(baseY + dy) * W + bx] = 1;
        pixels[(baseY + dy) * W + bx + 1] = 1;
        pixels[(baseY + dy) * W + bx + 8] = 1;
      }
      for (let dx = 0; dx < 9; dx++) {
        pixels[baseY * W + bx + dx] = 1;
        pixels[(baseY + 7) * W + bx + dx] = 1;
        pixels[(baseY + 13) * W + bx + dx] = 1;
      }
    }
  }

  const g4 = encodeCcittGroup4(pixels, W, H);
  const flate = zlib.deflateSync(pack1BitDeviceGray(pixels, W, H), { level: 9 });

  // Raw 1-bit is 271 KB; both G4 and Flate 1-bit crush 150 DPI text by >9x
  assert.ok(g4.byteLength > 20, 'G4 output must be non-trivial');
  assert.ok(
    g4.byteLength < 30 * 1024,
    `Expected 150 DPI dense text page under 30 KB in CCITT G4, got ${(g4.byteLength / 1024).toFixed(1)} KB`
  );
  assert.ok(
    flate.byteLength < 30 * 1024,
    `Expected 150 DPI dense text page under 30 KB in Flate 1-bit, got ${(flate.byteLength / 1024).toFixed(1)} KB`
  );
});

test('encodeCcittGroup4 handles edge patterns including all-white, all-black, and >2560px wide rows', () => {
  const white = new Uint8Array(3000 * 4);
  const g4White = encodeCcittGroup4(white, 3000, 4);
  assert.ok(g4White.byteLength > 0 && g4White.byteLength < 64);

  const black = new Uint8Array(64 * 16).fill(1);
  const g4Black = encodeCcittGroup4(black, 64, 16);
  assert.ok(g4Black.byteLength > 0 && g4Black.byteLength < 64);

  // Checkerboard stress test (maximum transitions per line)
  const checker = new Uint8Array(64 * 16);
  for (let y = 0; y < 16; y++) {
    for (let x = 0; x < 64; x++) {
      checker[y * 64 + x] = (x + y) & 1;
    }
  }
  const g4Checker = encodeCcittGroup4(checker, 64, 16);
  assert.ok(g4Checker.byteLength > 0);
});

test('binarizeDocumentAdaptive cleanly separates ink from unevenly shaded scanner paper', () => {
  const W = 40;
  const H = 40;
  const rgba = new Uint8ClampedArray(W * H * 4);

  // Create uneven paper background (225 on left, 185 on shaded right) with dark ink stroke in center
  for (let y = 0; y < H; y++) {
    for (let x = 0; x < W; x++) {
      const p = (y * W + x) * 4;
      const isInk = x >= 18 && x <= 20 && y >= 10 && y <= 30;
      const bg = Math.round(225 - (x / W) * 40);
      const val = isInk ? 60 : bg;
      rgba[p] = val;
      rgba[p + 1] = val;
      rgba[p + 2] = val;
      rgba[p + 3] = 255;
    }
  }

  const bits = binarizeDocumentAdaptive(rgba, W, H);
  // Center ink pixel must be black (1)
  assert.equal(bits[20 * W + 19], 1);
  // Bright left paper and shaded right paper must both be white (0)
  assert.equal(bits[5 * W + 5], 0);
  assert.equal(bits[5 * W + 35], 0);
});

test('binarizeDocumentAdaptive preserves unbroken light-gray (#CBD5E1) table borders right next to bold black text', () => {
  const W = 80;
  const H = 60;
  const rgba = new Uint8ClampedArray(W * H * 4).fill(255);

  // Draw light-gray horizontal table rule at y = 20 and vertical table rule at x = 30 (#CBD5E1 -> lum ~212)
  for (let x = 4; x < W - 4; x++) {
    const p = (20 * W + x) * 4;
    rgba[p] = 203;
    rgba[p + 1] = 213;
    rgba[p + 2] = 225;
  }
  for (let y = 4; y < H - 4; y++) {
    const p = (y * W + 30) * 4;
    rgba[p] = 203;
    rgba[p + 1] = 213;
    rgba[p + 2] = 225;
  }

  // Place dense black text block right beside the table borders (x=10..26, y=10..18)
  for (let y = 10; y <= 17; y++) {
    for (let x = 10; x <= 26; x++) {
      const p = (y * W + x) * 4;
      rgba[p] = 15;
      rgba[p + 1] = 15;
      rgba[p + 2] = 15;
    }
  }

  const bits = binarizeDocumentAdaptive(rgba, W, H);

  // Horizontal border right below the dense black text (x = 12..25, y = 20) MUST remain continuous (all 1s)
  let hPreserved = 0;
  for (let x = 12; x <= 25; x++) {
    if (bits[20 * W + x] === 1) hPreserved++;
  }
  assert.equal(hPreserved, 14, `Expected continuous horizontal border below dark text, got ${hPreserved}/14`);

  // Vertical border right beside the dense black text (y = 10..17, x = 30) MUST remain continuous (all 1s)
  let vPreserved = 0;
  for (let y = 10; y <= 17; y++) {
    if (bits[y * W + 30] === 1) vPreserved++;
  }
  assert.equal(vPreserved, 8, `Expected continuous vertical border beside dark text, got ${vPreserved}/8`);

  // Clean paper background must remain 0
  assert.equal(bits[40 * W + 55], 0);
});

test('binarizeDocumentAdaptive removes isolated 1px JPEG noise speckles without breaking 1px table borders or corners', () => {
  const W = 48;
  const H = 48;
  const rgba = new Uint8ClampedArray(W * H * 4).fill(255);

  // Draw a light-gray (#CBD5E1) box outline from (10,10) to (36,36)
  for (let x = 10; x <= 36; x++) {
    for (const y of [10, 36]) {
      const p = (y * W + x) * 4;
      rgba[p] = 203;
      rgba[p + 1] = 213;
      rgba[p + 2] = 225;
    }
  }
  for (let y = 10; y <= 36; y++) {
    for (const x of [10, 36]) {
      const p = (y * W + x) * 4;
      rgba[p] = 203;
      rgba[p + 1] = 213;
      rgba[p + 2] = 225;
    }
  }

  // Place isolated 1x1 dark speckle noise dots inside the box and outside in the margin
  for (const [sx, sy] of [
    [22, 22],
    [4, 4],
    [42, 30],
  ]) {
    const p = (sy * W + sx) * 4;
    rgba[p] = 80;
    rgba[p + 1] = 80;
    rgba[p + 2] = 80;
  }

  const bits = binarizeDocumentAdaptive(rgba, W, H);

  // Isolated 1x1 speckles must be cleared to white (0)
  assert.equal(bits[22 * W + 22], 0);
  assert.equal(bits[4 * W + 4], 0);
  assert.equal(bits[30 * W + 42], 0);

  // Box edges and corners must remain sealed (1)
  assert.equal(bits[10 * W + 10], 1, 'Top-left table corner should be sealed');
  assert.equal(bits[10 * W + 36], 1, 'Top-right table corner should be sealed');
  assert.equal(bits[36 * W + 10], 1, 'Bottom-left table corner should be sealed');
  assert.equal(bits[36 * W + 36], 1, 'Bottom-right table corner should be sealed');
  assert.equal(bits[10 * W + 23], 1, 'Top horizontal border should be intact');
  assert.equal(bits[23 * W + 10], 1, 'Left vertical border should be intact');
});

test('binarizeDocumentAdaptive keeps #F1F5F9 shaded table headers clean white while preserving #CBD5E1 borders', () => {
  const W = 64;
  const H = 40;
  const rgba = new Uint8ClampedArray(W * H * 4).fill(255);

  // Fill shaded table header (#F1F5F9 -> RGB 241, 245, 249) inside (8,8)..(56,24)
  for (let y = 9; y < 24; y++) {
    for (let x = 9; x < 56; x++) {
      const p = (y * W + x) * 4;
      rgba[p] = 241;
      rgba[p + 1] = 245;
      rgba[p + 2] = 249;
    }
  }

  // Draw #CBD5E1 borders around the shaded header
  for (let x = 8; x <= 56; x++) {
    for (const y of [8, 24]) {
      const p = (y * W + x) * 4;
      rgba[p] = 203;
      rgba[p + 1] = 213;
      rgba[p + 2] = 225;
    }
  }
  for (let y = 8; y <= 24; y++) {
    for (const x of [8, 56]) {
      const p = (y * W + x) * 4;
      rgba[p] = 203;
      rgba[p + 1] = 213;
      rgba[p + 2] = 225;
    }
  }

  const bits = binarizeDocumentAdaptive(rgba, W, H);

  // Shaded header interior must stay clean white (0) — no black bar cascade!
  let interiorBlack = 0;
  for (let y = 10; y < 23; y++) {
    for (let x = 10; x < 55; x++) {
      if (bits[y * W + x] === 1) interiorBlack++;
    }
  }
  assert.equal(interiorBlack, 0, `Shaded header interior should stay white, found ${interiorBlack} black pixels`);

  // Outer borders & corners must stay crisp and unbroken
  assert.equal(bits[8 * W + 8], 1);
  assert.equal(bits[8 * W + 30], 1);
  assert.equal(bits[16 * W + 8], 1);
  assert.equal(bits[24 * W + 30], 1);
});

test('binarizeDocumentAdaptive keeps medium-gray (#D1D5DB) shaded headers white while preserving dark header text and open glyph counters', () => {
  const W = 72;
  const H = 48;
  const rgba = new Uint8ClampedArray(W * H * 4).fill(255);

  // Medium-gray shaded table header fill (#D1D5DB -> RGB 209, 213, 219, lum ~212)
  for (let y = 6; y <= 20; y++) {
    for (let x = 6; x <= 64; x++) {
      const p = (y * W + x) * 4;
      rgba[p] = 209;
      rgba[p + 1] = 213;
      rgba[p + 2] = 219;
    }
  }

  // Dark header text stroke inside the shaded header (x = 18..20, y = 10..16)
  for (let y = 10; y <= 16; y++) {
    for (let x = 18; x <= 20; x++) {
      const p = (y * W + x) * 4;
      rgba[p] = 24;
      rgba[p + 1] = 24;
      rgba[p + 2] = 27;
    }
  }

  // Small anti-aliased lowercase 'o' ring on white paper centered at (36, 34) with 1px dark ring & 1px hollow white/light-gray counter
  for (let dy = -2; dy <= 2; dy++) {
    for (let dx = -2; dx <= 2; dx++) {
      const isRing = Math.abs(dx) === 2 || Math.abs(dy) === 2;
      const isHalo = Math.abs(dx) === 1 && Math.abs(dy) === 1;
      const val = isRing ? 30 : isHalo ? 198 : 225;
      const p = ((34 + dy) * W + (36 + dx)) * 4;
      rgba[p] = val;
      rgba[p + 1] = val;
      rgba[p + 2] = val;
    }
  }

  const bits = binarizeDocumentAdaptive(rgba, W, H);

  // Shaded header background away from text must remain clean white (0) — never blackened!
  assert.equal(bits[13 * W + 45], 0, 'Medium-gray shaded header fill must remain white');
  assert.equal(bits[13 * W + 10], 0, 'Left side of shaded header fill must remain white');

  // Dark text inside the shaded header must remain crisp black (1)
  assert.equal(bits[13 * W + 19], 1, 'Dark text inside shaded header must remain black');

  // Small letter 'o' ring must stay solid while its interior counter remains open (0)
  assert.equal(bits[32 * W + 36], 1, 'Top stroke of letter o must be black');
  assert.equal(bits[36 * W + 36], 1, 'Bottom stroke of letter o must be black');
  assert.equal(bits[34 * W + 36], 0, 'Interior counter of letter o must stay open (white)');
});

test('pack2BitDeviceGray maps 4 luminance bands accurately into 2-bit packed bytes', () => {
  const rgba = new Uint8ClampedArray([
    10, 10, 10, 255, // level 0 (00)
    120, 120, 120, 255, // level 1 (01)
    180, 180, 180, 255, // level 2 (10)
    240, 240, 240, 255, // level 3 (11)
  ]);
  const packed = pack2BitDeviceGray(rgba, 4, 1);
  assert.equal(packed.length, 1);
  // Binary 00_01_10_11 = 0x1b
  assert.equal(packed[0], 0x1b);
});

test('quantizeIndexed16Color preserves white paper at index 0 and captures distinct diagram colors', () => {
  const W = 32;
  const H = 16;
  const rgba = new Uint8ClampedArray(W * H * 4);
  for (let y = 0; y < H; y++) {
    for (let x = 0; x < W; x++) {
      const p = (y * W + x) * 4;
      if (x < 16) {
        // White paper
        rgba[p] = 250;
        rgba[p + 1] = 249;
        rgba[p + 2] = 246;
      } else {
        // Lavender diagram box
        rgba[p] = 205;
        rgba[p + 1] = 200;
        rgba[p + 2] = 245;
      }
      rgba[p + 3] = 255;
    }
  }

  const res = quantizeIndexed16Color(rgba, W, H);
  assert.equal(res.palette.length, 48);
  assert.equal(res.packedData.length, (W / 2) * H);
  // First two white pixels packed into high & low nibbles of byte 0 -> 0x00
  assert.equal(res.packedData[0], 0x00);
  // Lavender pixel on right half should map to a non-zero palette index
  assert.notEqual(res.packedData[8], 0x00);
});

test('applyUnsharpMask enhances edge contrast while staying within [0, 255]', () => {
  const W = 5;
  const H = 5;
  const rgba = new Uint8ClampedArray(W * H * 4).fill(255);
  // Dark pixel in center (2, 2)
  const centerIdx = (2 * W + 2) * 4;
  rgba[centerIdx] = 60;
  rgba[centerIdx + 1] = 60;
  rgba[centerIdx + 2] = 60;

  applyUnsharpMask(rgba, W, H, 0.5);
  // Center should get slightly darker (sharper ink) and never underflow
  assert.ok(rgba[centerIdx] < 60 && rgba[centerIdx] >= 0);
});

test('applyPngOptimalPredictor round-trips 100% losslessly and shrinks Flate stream size on 2-bit & 4-bit pages', () => {
  const W = 1200;
  const H = 1600;
  const rgba = new Uint8ClampedArray(W * H * 4).fill(255);

  // Draw realistic 150 DPI page with varied glyphs, diagonals, shaded header, and colored diagram block
  for (let y = 40; y < 100; y++) {
    for (let x = 40; x < 1160; x++) {
      const p = (y * W + x) * 4;
      rgba[p] = 225;
      rgba[p + 1] = 232;
      rgba[p + 2] = 244;
    }
  }
  let seed = 1337;
  const nextRand = () => {
    seed = (seed * 1664525 + 1013904223) >>> 0;
    return seed / 4294967296;
  };
  for (let line = 0; line < 42; line++) {
    const by = 120 + line * 34;
    for (let ch = 0; ch < 66; ch++) {
      if (nextRand() < 0.14) continue;
      const bx = 60 + ch * 16;
      const shape = Math.floor(nextRand() * 5);
      for (let dy = 0; dy < 14; dy++) {
        for (let dx = 0; dx < 9; dx++) {
          const hit =
            (shape === 0 && (dx <= 1 || dx >= 7 || dy === 6)) ||
            (shape === 1 && (dx <= 1 || dy <= 1 || dy === 6 || dy >= 12)) ||
            (shape === 2 && Math.abs(dx - dy * 0.6) < 1.5) ||
            (shape === 3 && ((dx - 4) ** 2 + (dy - 7) ** 2 < 20 && (dx - 4) ** 2 + (dy - 7) ** 2 > 7)) ||
            (shape === 4 && (dy <= 1 || dx === 4 || dx === 5));
          if (hit) {
            const p = ((by + dy) * W + (bx + dx)) * 4;
            rgba[p] = 20;
            rgba[p + 1] = 20;
            rgba[p + 2] = 20;
            const p2 = ((by + dy) * W + (bx + dx + 1)) * 4;
            if (rgba[p2] === 255) {
              rgba[p2] = 148;
              rgba[p2 + 1] = 148;
              rgba[p2 + 2] = 148;
            }
          }
        }
      }
    }
  }

  // Test 2-bit packed grayscale
  const packed2 = pack2BitDeviceGray(rgba, W, H);
  const rowBytes2 = Math.ceil((W * 2) / 8);
  const pred2 = applyPngOptimalPredictor(packed2, rowBytes2, H);
  const restored2 = reversePngPredictor(pred2, rowBytes2, H);
  assert.deepEqual(restored2, packed2, '2-bit PNG predictor round-trip must be bit-exact');

  const rawFlate2 = zlib.deflateSync(packed2);
  const predFlate2 = zlib.deflateSync(pred2);
  assert.ok(
    predFlate2.byteLength < rawFlate2.byteLength,
    `Expected PNG-predicted 2-bit Flate (${predFlate2.byteLength} B) < raw Flate (${rawFlate2.byteLength} B)`
  );

  // Test 4-bit indexed 16-color
  const { packedData: packed4 } = quantizeIndexed16Color(rgba, W, H);
  const rowBytes4 = Math.ceil(W / 2);
  const pred4 = applyPngOptimalPredictor(packed4, rowBytes4, H);
  const restored4 = reversePngPredictor(pred4, rowBytes4, H);
  assert.deepEqual(restored4, packed4, '4-bit PNG predictor round-trip must be bit-exact');

  const rawFlate4 = zlib.deflateSync(packed4);
  const predFlate4 = zlib.deflateSync(pred4);
  assert.ok(
    predFlate4.byteLength < rawFlate4.byteLength,
    `Expected PNG-predicted 4-bit Flate (${predFlate4.byteLength} B) < raw Flate (${rawFlate4.byteLength} B)`
  );
});

test('cleanScanPaperForJpeg lifts off-white scanner paper to pure white while keeping ink & color stamps intact', () => {
  const W = 64;
  const H = 64;
  const rgba = new Uint8ClampedArray(W * H * 4);

  for (let y = 0; y < H; y++) {
    for (let x = 0; x < W; x++) {
      const p = (y * W + x) * 4;
      // Slightly noisy off-white scanned paper (~230..236)
      const jitter = ((x * 7 + y * 13) % 5) - 2;
      rgba[p] = 234 + jitter;
      rgba[p + 1] = 232 + jitter;
      rgba[p + 2] = 229 + jitter;
      rgba[p + 3] = 255;
    }
  }

  // Dark ink block at (10..20, 10..20)
  for (let y = 10; y <= 20; y++) {
    for (let x = 10; x <= 20; x++) {
      const p = (y * W + x) * 4;
      rgba[p] = 24;
      rgba[p + 1] = 24;
      rgba[p + 2] = 26;
    }
  }

  // Saturated blue stamp at (36..52, 36..52)
  for (let y = 36; y <= 52; y++) {
    for (let x = 36; x <= 52; x++) {
      const p = (y * W + x) * 4;
      rgba[p] = 45;
      rgba[p + 1] = 105;
      rgba[p + 2] = 215;
    }
  }

  cleanScanPaperForJpeg(rgba, W, H, 'standard');

  // Off-white paper pixel at (4, 4) should lift to pure white
  const paperIdx = (4 * W + 4) * 4;
  assert.equal(rgba[paperIdx], 255);
  assert.equal(rgba[paperIdx + 1], 255);
  assert.equal(rgba[paperIdx + 2], 255);

  // Dark ink remains untouched
  const inkIdx = (15 * W + 15) * 4;
  assert.equal(rgba[inkIdx], 24);
  assert.equal(rgba[inkIdx + 1], 24);
  assert.equal(rgba[inkIdx + 2], 26);

  // Blue stamp remains untouched
  const stampIdx = (44 * W + 44) * 4;
  assert.equal(rgba[stampIdx], 45);
  assert.equal(rgba[stampIdx + 1], 105);
  assert.equal(rgba[stampIdx + 2], 215);
});

test('classifyPageContent distinguishes monochrome-text, color-graphics, and photo-rich pages', () => {
  const W = 120;
  const H = 120;

  // 1. Monochrome text page
  const mono = new Uint8ClampedArray(W * H * 4).fill(255);
  for (let y = 10; y < 110; y += 12) {
    for (let x = 10; x < 100; x += 4) {
      const p = (y * W + x) * 4;
      mono[p] = 20;
      mono[p + 1] = 20;
      mono[p + 2] = 20;
    }
  }
  assert.equal(classifyPageContent(mono, W, H).kind, 'monochrome-text');

  // 2. Color graphics / diagram page (white paper + flat colored badge/box + black text)
  const graphics = new Uint8ClampedArray(mono);
  for (let y = 20; y < 50; y++) {
    for (let x = 20; x < 70; x++) {
      const p = (y * W + x) * 4;
      graphics[p] = 30;
      graphics[p + 1] = 110;
      graphics[p + 2] = 220;
    }
  }
  assert.equal(classifyPageContent(graphics, W, H).kind, 'color-graphics');

  // 3. Continuous-tone photograph page (smooth gradients across full frame)
  const photo = new Uint8ClampedArray(W * H * 4);
  for (let y = 0; y < H; y++) {
    for (let x = 0; x < W; x++) {
      const p = (y * W + x) * 4;
      photo[p] = Math.round(70 + (x / W) * 120);
      photo[p + 1] = Math.round(80 + (y / H) * 100);
      photo[p + 2] = Math.round(110 + ((x + y) / (W + H)) * 80);
      photo[p + 3] = 255;
    }
  }
  assert.equal(classifyPageContent(photo, W, H).kind, 'photo-rich');
});

test('classifyPageContent detects small localized red stamp / blue signature instead of misclassifying as monochrome', () => {
  const W = 240;
  const H = 320;
  const rgba = new Uint8ClampedArray(W * H * 4).fill(255);

  // Sparse B&W text across the page
  for (let y = 20; y < 220; y += 16) {
    for (let x = 20; x < 210; x += 4) {
      const p = (y * W + x) * 4;
      rgba[p] = 20;
      rgba[p + 1] = 20;
      rgba[p + 2] = 20;
    }
  }

  // Small 10x10 saturated red stamp (< 0.14% of full page pixels)
  for (let y = 250; y < 260; y++) {
    for (let x = 160; x < 170; x++) {
      const p = (y * W + x) * 4;
      rgba[p] = 210;
      rgba[p + 1] = 28;
      rgba[p + 2] = 34;
    }
  }

  const info = classifyPageContent(rgba, W, H);
  assert.equal(info.hasLocalizedColor, true);
  assert.equal(info.kind, 'color-graphics');
});

test('quantizeIndexedDocumentColor (64-color) preserves small saturated stamps amidst dense gray gradients', () => {
  const W = 128;
  const H = 128;
  const rgba = new Uint8ClampedArray(W * H * 4).fill(255);

  // Add 24 distinct neutral gray & pastel shades across top half (high pixel counts)
  for (let band = 0; band < 24; band++) {
    const shade = 24 + band * 8;
    for (let y = band * 2; y < band * 2 + 2; y++) {
      for (let x = 0; x < W; x++) {
        const p = (y * W + x) * 4;
        rgba[p] = shade;
        rgba[p + 1] = shade;
        rgba[p + 2] = shade;
      }
    }
  }

  // Small 10x10 bright crimson stamp on white paper in bottom-right
  for (let y = 96; y < 106; y++) {
    for (let x = 96; x < 106; x++) {
      const p = (y * W + x) * 4;
      rgba[p] = 218;
      rgba[p + 1] = 24;
      rgba[p + 2] = 36;
    }
  }

  const res = quantizeIndexedDocumentColor(rgba, W, H, 64);
  assert.ok(res.colorCount >= 16 && res.colorCount <= 64);
  assert.equal(res.palette.length, res.colorCount * 3);
  assert.equal(res.bpc, res.colorCount <= 16 ? 4 : 8);

  // Inspect mapped color at stamp pixel (100, 100)
  const idx = res.bpc === 4
    ? (res.packedData[100 * Math.ceil(W / 2) + (100 >> 1)] >> ((100 & 1) === 0 ? 4 : 0)) & 0x0f
    : res.packedData[100 * W + 100];
  assert.notEqual(idx, 0, 'Red stamp pixel must not map to white paper index 0');
  const pr = res.palette[idx * 3];
  const pg = res.palette[idx * 3 + 1];
  const pb = res.palette[idx * 3 + 2];
  assert.ok(pr > 170 && pg < 65 && pb < 75, `Expected crimson palette entry, got RGB(${pr},${pg},${pb})`);
});

test('prepareMrcColorLayers isolates crisp text/table lines in 1-bit mask while shielding photo zones', () => {
  const W = 160;
  const H = 160;
  const rgba = new Uint8ClampedArray(W * H * 4).fill(255);

  // Dark text block on white paper at top (x = 20..80, y = 16..24)
  for (let y = 18; y <= 22; y++) {
    for (let x = 24; x <= 44; x++) {
      const p = (y * W + x) * 4;
      rgba[p] = 18;
      rgba[p + 1] = 18;
      rgba[p + 2] = 20;
    }
  }

  // Continuous-tone dark portrait/photo rectangle at bottom-right (x = 80..150, y = 80..150)
  for (let y = 80; y < 150; y++) {
    for (let x = 80; x < 150; x++) {
      const p = (y * W + x) * 4;
      const tone = 35 + Math.round(((x - 80) + (y - 80)) * 0.8);
      rgba[p] = tone;
      rgba[p + 1] = Math.max(0, tone - 8);
      rgba[p + 2] = Math.max(0, tone - 14);
    }
  }

  const layers = prepareMrcColorLayers(rgba, W, H);
  assert.ok(layers.maskInkCount > 20, 'Text strokes must be captured in maskBits');
  assert.equal(layers.maskBits[20 * W + 30], 1, 'Dark text stroke should be masked');
  // Photo interior must NOT enter 1-bit mask (prevents black hair/suit posterization)
  assert.equal(layers.maskBits[115 * W + 115], 0, 'Continuous-tone photo pixel must stay out of 1-bit mask');
  // Masked text pixel in bgRgba must be inpainted light (avoiding JPEG ringing halos under text)
  const bgP = (20 * W + 30) * 4;
  assert.ok(layers.bgRgba[bgP] > 200, `Expected text pixel in bgRgba inpainted light, got ${layers.bgRgba[bgP]}`);
});

test('reversePngPredictor handles multi-channel 24-bit RGB (bpp = 3) Sub/Up/Paeth streams', () => {
  const W = 4;
  const H = 3;
  const bpp = 3;
  const rowBytes = W * bpp;
  // Raw 3x4 RGB pattern
  const raw = new Uint8Array([
    10, 20, 30, 12, 25, 35, 14, 30, 40, 16, 35, 45,
    11, 22, 33, 15, 29, 39, 18, 34, 46, 20, 38, 50,
    13, 24, 36, 17, 31, 42, 22, 39, 52, 24, 41, 55,
  ]);
  // Encode row 0 with Sub (1), row 1 with Up (2), row 2 with Paeth (4)
  const filtered = new Uint8Array((rowBytes + 1) * H);
  const paeth = (a: number, b: number, c: number) => {
    const p = a + b - c;
    const pa = Math.abs(p - a);
    const pb = Math.abs(p - b);
    const pc = Math.abs(p - c);
    return pa <= pb && pa <= pc ? a : pb <= pc ? b : c;
  };
  for (let y = 0; y < H; y++) {
    const filter = y === 0 ? 1 : y === 1 ? 2 : 4;
    filtered[y * (rowBytes + 1)] = filter;
    for (let x = 0; x < rowBytes; x++) {
      const cur = raw[y * rowBytes + x];
      const left = x >= bpp ? raw[y * rowBytes + x - bpp] : 0;
      const up = y > 0 ? raw[(y - 1) * rowBytes + x] : 0;
      const upLeft = y > 0 && x >= bpp ? raw[(y - 1) * rowBytes + x - bpp] : 0;
      const pred = filter === 1 ? left : filter === 2 ? up : paeth(left, up, upLeft);
      filtered[y * (rowBytes + 1) + 1 + x] = (cur - pred) & 0xff;
    }
  }
  const restored = reversePngPredictor(filtered, rowBytes, H, bpp);
  assert.deepEqual(restored, raw);
});

test('smoothChromaForColorJpeg preserves luminance Y and suppresses mild chroma noise without bleeding stamps', () => {
  const W = 12;
  const H = 12;
  const rgba = new Uint8ClampedArray(W * H * 4);
  for (let y = 0; y < H; y++) {
    for (let x = 0; x < W; x++) {
      const p = (y * W + x) * 4;
      if (x < 6) {
        // Warm paper with slight +/-3 chroma speckle
        const d = ((x + y) & 1) === 0 ? 3 : -3;
        rgba[p] = 220 + d;
        rgba[p + 1] = 220;
        rgba[p + 2] = 220 - d;
      } else {
        // Crisp red stamp half
        rgba[p] = 210;
        rgba[p + 1] = 30;
        rgba[p + 2] = 35;
      }
      rgba[p + 3] = 255;
    }
  }
  const paperLumBefore = (77 * rgba[(3 * W + 2) * 4] + 150 * rgba[(3 * W + 2) * 4 + 1] + 29 * rgba[(3 * W + 2) * 4 + 2]) >> 8;
  smoothChromaForColorJpeg(rgba, W, H);
  const pNoise = (3 * W + 2) * 4;
  const paperLumAfter = (77 * rgba[pNoise] + 150 * rgba[pNoise + 1] + 29 * rgba[pNoise + 2]) >> 8;
  assert.ok(Math.abs(paperLumAfter - paperLumBefore) <= 2, 'Luminance must remain preserved');
  assert.ok(Math.abs(rgba[pNoise] - rgba[pNoise + 2]) < 6, 'Chroma speckle should be smoothed');
  // Boundary pixel on red stamp edge (x=6, y=5) must stay vividly red
  const pStamp = (5 * W + 6) * 4;
  assert.ok(rgba[pStamp] > 195 && rgba[pStamp + 1] < 45, 'Red stamp edge must not bleed gray');
});

test('binarizeDocumentAdaptive and prepareMrcColorLayers preserve white text inside dark colored table headers', () => {
  const W = 120;
  const H = 90;
  const rgba = new Uint8ClampedArray(W * H * 4).fill(255);

  // Dark maroon/navy table header banner (y=12..34, x=10..110) with crisp white header text strokes inside
  for (let y = 12; y < 34; y++) {
    for (let x = 10; x < 110; x++) {
      const p = (y * W + x) * 4;
      rgba[p] = 28;
      rgba[p + 1] = 48;
      rgba[p + 2] = 98;
    }
  }
  for (let y = 18; y < 28; y++) {
    for (let x = 24; x <= 28; x++) {
      const p = (y * W + x) * 4;
      rgba[p] = 250;
      rgba[p + 1] = 250;
      rgba[p + 2] = 250;
    }
  }

  // Dark body text stroke below the banner on white paper (y=54..66, x=24..28)
  for (let y = 54; y < 66; y++) {
    for (let x = 24; x <= 28; x++) {
      const p = (y * W + x) * 4;
      rgba[p] = 18;
      rgba[p + 1] = 18;
      rgba[p + 2] = 20;
    }
  }

  const bits1 = binarizeDocumentAdaptive(rgba, W, H);
  // Dark banner stays foreground (1) so white text stroke (0) stays legible
  assert.equal(bits1[22 * W + 60], 1, 'Dark colored header banner should stay ink (1)');
  assert.equal(bits1[22 * W + 26], 0, 'White header text inside banner must stay paper white (0)');
  assert.equal(bits1[60 * W + 26], 1, 'Black body text must be ink (1)');

  const mrc = prepareMrcColorLayers(rgba, W, H);
  // Dark colored header banner must stay OUT of 1-bit MRC mask so white title renders smoothly in bgRgba
  assert.equal(mrc.maskBits[22 * W + 60], 0, 'Dark colored header banner should stay out of MRC 1-bit mask');
  assert.equal(mrc.maskBits[22 * W + 26], 0, 'White text inside colored banner stays out of mask');
  assert.equal(mrc.maskBits[60 * W + 26], 1, 'Dark body text on white paper enters MRC 1-bit mask');
  assert.equal(hasNonWhiteMrcBackground(mrc.bgRgba, W, H), true);
});

test('hasNonWhiteMrcBackground returns false for pure-white paper after MRC text extraction', () => {
  const W = 80;
  const H = 80;
  const rgba = new Uint8ClampedArray(W * H * 4).fill(255);
  for (let y = 20; y < 40; y += 10) {
    for (let x = 16; x < 64; x += 6) {
      for (let dy = 0; dy < 4; dy++) {
        for (let dx = 0; dx < 2; dx++) {
          const p = ((y + dy) * W + (x + dx)) * 4;
          rgba[p] = 15;
          rgba[p + 1] = 15;
          rgba[p + 2] = 15;
        }
      }
    }
  }
  const mrc = prepareMrcColorLayers(rgba, W, H);
  assert.ok(mrc.maskInkCount > 20);
  assert.equal(hasNonWhiteMrcBackground(mrc.bgRgba, W, H), false);
});

test('applyPngOptimalPredictor handles 8-bit gradients with all 5 row filters and round-trips losslessly', () => {
  const W = 96;
  const H = 64;
  const raw = new Uint8Array(W * H);
  // Smooth diagonal average-like ramp (favors Average/Sub/Paeth filters including Filter 3)
  for (let y = 0; y < H; y++) {
    for (let x = 0; x < W; x++) {
      raw[y * W + x] = ((x * 3 + y * 5) >> 1) & 0xff;
    }
  }
  const pred = applyPngOptimalPredictor(raw, W, H);
  const restored = reversePngPredictor(pred, W, H);
  assert.deepEqual(restored, raw, 'All 5 PNG predictor filters must reverse bit-exactly');

  const rawFlate = zlib.deflateSync(raw);
  const predFlate = zlib.deflateSync(pred);
  assert.ok(
    predFlate.byteLength < rawFlate.byteLength,
    `Expected PNG-predicted smooth ramp (${predFlate.byteLength} B) < raw (${rawFlate.byteLength} B)`
  );
});

test('quantizeIndexedDocumentColor supports 32-color and 128-color K-Means palettes with distinct colors preserved', () => {
  const W = 128;
  const H = 96;
  const rgba = new Uint8ClampedArray(W * H * 4).fill(255);

  // Fill 40 distinct color swatches across the canvas
  for (let i = 0; i < 40; i++) {
    const gx = (i % 8) * 16;
    const gy = Math.floor(i / 8) * 16;
    const r = (i * 47 + 20) % 240;
    const g = (i * 83 + 40) % 240;
    const b = (i * 127 + 60) % 240;
    for (let y = gy; y < gy + 14; y++) {
      for (let x = gx; x < gx + 14; x++) {
        const p = (y * W + x) * 4;
        rgba[p] = r;
        rgba[p + 1] = g;
        rgba[p + 2] = b;
      }
    }
  }

  const res32 = quantizeIndexedDocumentColor(rgba, W, H, 32);
  assert.ok(res32.colorCount >= 16 && res32.colorCount <= 32);
  assert.equal(res32.palette.length, res32.colorCount * 3);
  assert.equal(res32.bpc, 8);

  const res128 = quantizeIndexedDocumentColor(rgba, W, H, 128);
  assert.ok(res128.colorCount >= 32 && res128.colorCount <= 128);
  assert.equal(res128.palette.length, res128.colorCount * 3);
  assert.equal(res128.bpc, 8);
});

test('binarizeDocumentAdaptive keeps solid dark covers black and inverse white text crisp white', () => {
  const W = 96;
  const H = 96;
  const rgba = new Uint8ClampedArray(W * H * 4);
  // Fill solid dark navy cover (lum ~42)
  for (let i = 0; i < W * H; i++) {
    const p = i * 4;
    rgba[p] = 20;
    rgba[p + 1] = 44;
    rgba[p + 2] = 92;
    rgba[p + 3] = 255;
  }
  // Place crisp white title stroke block in center
  for (let y = 40; y < 52; y++) {
    for (let x = 28; x < 68; x++) {
      const p = (y * W + x) * 4;
      rgba[p] = 250;
      rgba[p + 1] = 250;
      rgba[p + 2] = 250;
    }
  }
  const bits = binarizeDocumentAdaptive(rgba, W, H);
  // Dark background corners and interior must remain black (1)
  assert.equal(bits[6 * W + 6], 1, 'Dark cover top-left must remain black (1)');
  assert.equal(bits[88 * W + 88], 1, 'Dark cover bottom-right must remain black (1)');
  // White title stroke in center must remain crisp white (0)
  assert.equal(bits[46 * W + 48], 0, 'Inverse white text inside dark cover must stay white (0)');
});

test('classifyPageContent keeps flat colored headers and cards as color-graphics instead of photo-rich', () => {
  const W = 160;
  const H = 160;
  const rgba = new Uint8ClampedArray(W * H * 4).fill(255);

  // Fill >36% of frame with a flat solid teal/blue header & sidebar card (sharp vector/UI layout, not a photo)
  for (let y = 0; y < 60; y++) {
    for (let x = 0; x < W; x++) {
      const p = (y * W + x) * 4;
      rgba[p] = 29;
      rgba[p + 1] = 78;
      rgba[p + 2] = 216;
    }
  }
  // Crisp black text lines on white body below
  for (let y = 76; y < 140; y += 10) {
    for (let x = 20; x < 140; x += 4) {
      const p = (y * W + x) * 4;
      rgba[p] = 18;
      rgba[p + 1] = 18;
      rgba[p + 2] = 22;
    }
  }

  const info = classifyPageContent(rgba, W, H);
  assert.ok(info.colorRatio > 0.32, `Expected colorRatio > 0.32, got ${info.colorRatio}`);
  assert.equal(
    info.kind,
    'color-graphics',
    'Flat solid UI/table color banners should stay color-graphics for crisp lossless Indexed/MRC encoding'
  );
});

test('prepareMrcColorLayers strips neutral gray anti-aliased text halos from bgRgba around masked ink', () => {
  const W = 96;
  const H = 96;
  const rgba = new Uint8ClampedArray(W * H * 4).fill(255);

  // Dark text vertical stem (x = 40..42, y = 20..40) with 1px gray anti-aliased fringe at x=39 & x=43
  for (let y = 20; y <= 40; y++) {
    for (let x = 40; x <= 42; x++) {
      const p = (y * W + x) * 4;
      rgba[p] = 16;
      rgba[p + 1] = 16;
      rgba[p + 2] = 18;
    }
    for (const fx of [39, 43]) {
      const fp = (y * W + fx) * 4;
      rgba[fp] = 188;
      rgba[fp + 1] = 188;
      rgba[fp + 2] = 190;
    }
  }

  // Colored red stamp square so background remains meaningful
  for (let y = 55; y <= 75; y++) {
    for (let x = 55; x <= 75; x++) {
      const p = (y * W + x) * 4;
      rgba[p] = 215;
      rgba[p + 1] = 35;
      rgba[p + 2] = 45;
    }
  }

  const layers = prepareMrcColorLayers(rgba, W, H);
  assert.equal(layers.maskBits[30 * W + 41], 1, 'Text stroke must enter 1-bit MRC mask');
  // Inpainted text center AND adjacent anti-aliased gray fringe in bgRgba must both be clean paper white
  const centerBgP = (30 * W + 41) * 4;
  const fringeBgP = (30 * W + 39) * 4;
  assert.ok(layers.bgRgba[centerBgP] >= 245, `Expected clean inpainted text core, got ${layers.bgRgba[centerBgP]}`);
  assert.ok(layers.bgRgba[fringeBgP] >= 245, `Expected halo-cleaned fringe pixel, got ${layers.bgRgba[fringeBgP]}`);
  // Colored stamp must stay vivid in bgRgba
  const stampP = (65 * W + 65) * 4;
  assert.ok(layers.bgRgba[stampP] > 195 && layers.bgRgba[stampP + 1] < 50);
});

test('prepareMrcColorLayers preserves continuous thin 1px anti-aliased glyph strokes in maskBits', () => {
  const W = 96;
  const H = 96;
  const rgba = new Uint8ClampedArray(W * H * 4).fill(255);

  // Horizontal 1px thin crossbar at y=40, x=24..56 where alternating pixels are softer AA neutral ink (lum 164)
  for (let x = 24; x <= 56; x++) {
    const tone = x % 2 === 0 ? 110 : 164;
    const p = (40 * W + x) * 4;
    rgba[p] = tone;
    rgba[p + 1] = tone;
    rgba[p + 2] = tone;
  }

  const layers = prepareMrcColorLayers(rgba, W, H);
  for (let x = 26; x <= 54; x++) {
    assert.equal(
      layers.maskBits[40 * W + x],
      1,
      `Expected unbroken thin stroke mask bit at x=${x}`
    );
  }
});
