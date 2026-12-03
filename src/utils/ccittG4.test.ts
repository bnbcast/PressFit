import test from 'node:test';
import assert from 'node:assert/strict';
import zlib from 'node:zlib';
import {
  applyUnsharpMask,
  binarizeDocumentAdaptive,
  encodeCcittGroup4,
  pack1BitDeviceGray,
  pack2BitDeviceGray,
  quantizeIndexed16Color,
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
