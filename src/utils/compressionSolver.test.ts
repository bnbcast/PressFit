import test from 'node:test';
import assert from 'node:assert/strict';
import {
  DISCRETE_DPI_LADDER,
  enhanceScanPixels,
  estimateStartingDpiIndex,
  getCompressionProfile,
  solveHighestFittingDpi,
  solveTargetCompression,
} from './compressionSolver';

/**
 * Simulates a realistic 3-page scanned PDF (~1.8 MB at 200 DPI Q 0.90) where
 * encoded size scales roughly quadratically with DPI and non-linearly with JPEG quality.
 */
function createRealisticScanModel(pageCount: number) {
  return async (dpi: number, quality: number) => {
    const pdfOverhead = 1400 + pageCount * 580;
    const pixelFactor = (dpi / 150) * (dpi / 150);
    const qualityFactor = 0.14 + Math.pow(quality, 1.85) * 0.86;
    const perPageBytes = 240_000 * pixelFactor * qualityFactor;
    const bytes = Math.round(pdfOverhead + pageCount * perPageBytes);
    return { bytes, payload: { dpi, quality } };
  };
}

test('solveHighestFittingDpi finds highest fitting DPI for 14-page 1-bit G4 document under 200 KB in <= 5 passes', async () => {
  const targetBytes = 200 * 1024;
  // Realistic 14-page CCITT G4 model (~12.5 KB/page at 140 DPI)
  const outcome = await solveHighestFittingDpi({
    targetBytes,
    dpiLadder: DISCRETE_DPI_LADDER,
    codecLabel: '1-bit G4',
    encodeAtDpi: async (dpi) => {
      const bytes = Math.round(4000 + 14 * 12_500 * Math.pow(dpi / 140, 1.45));
      return { bytes, payload: { dpi } };
    },
  });

  assert.equal(outcome.hitTarget, true);
  assert.ok(outcome.best.bytes <= targetBytes);
  assert.ok(outcome.best.dpi >= 140, `Expected >= 140 DPI for 14-page G4 fit, got ${outcome.best.dpi}`);
  assert.ok(outcome.passes.length <= 5, `Expected O(log N) <= 5 passes, got ${outcome.passes.length}`);
});

test('solveTargetCompression fits 1.8 MB 3-page scan strictly under 200 KB with high utilization', async () => {
  const targetBytes = 200 * 1024;
  const outcome = await solveTargetCompression({
    targetBytes,
    pageCount: 3,
    priority: 'balanced',
    encode: createRealisticScanModel(3),
  });

  assert.equal(outcome.hitTarget, true);
  assert.ok(outcome.best.bytes <= targetBytes, `Expected ${outcome.best.bytes} <= ${targetBytes}`);
  assert.ok(
    outcome.best.bytes >= targetBytes * 0.85,
    `Expected tight budget utilization (>= 85%), got ${Math.round((outcome.best.bytes / targetBytes) * 100)}%`
  );
  assert.ok(outcome.passes.length <= 14, `Expected fast convergence, took ${outcome.passes.length} passes`);
});

test('solveTargetCompression fits 1.8 MB 3-page scan strictly under 100 KB by stepping DPI appropriately', async () => {
  const targetBytes = 100 * 1024;
  const outcome = await solveTargetCompression({
    targetBytes,
    pageCount: 3,
    priority: 'balanced',
    encode: createRealisticScanModel(3),
  });

  assert.equal(outcome.hitTarget, true);
  assert.ok(outcome.best.bytes <= targetBytes, `Expected ${outcome.best.bytes} <= ${targetBytes}`);
  assert.ok(outcome.best.dpi <= 108, `Expected lower DPI for 100 KB 3-page fit, got ${outcome.best.dpi}`);
  assert.ok(outcome.best.quality >= 0.35, `Expected clean JPEG quality, got ${outcome.best.quality}`);
});

test('solveTargetCompression reports hitTarget false when target is physically below floor', async () => {
  const targetBytes = 10 * 1024; // 10 KB for 12 dense scanned pages
  const outcome = await solveTargetCompression({
    targetBytes,
    pageCount: 12,
    priority: 'balanced',
    encode: createRealisticScanModel(12),
  });

  assert.equal(outcome.hitTarget, false);
  assert.ok(outcome.best.bytes > targetBytes);
  assert.equal(outcome.best.dpi, 36); // Lowest balanced DPI tier
});

test('sharp-text priority retains higher DPI than smooth-photos at the same budget', async () => {
  const targetBytes = 160 * 1024;
  const sharp = await solveTargetCompression({
    targetBytes,
    pageCount: 3,
    priority: 'sharp-text',
    encode: createRealisticScanModel(3),
  });
  const smooth = await solveTargetCompression({
    targetBytes,
    pageCount: 3,
    priority: 'smooth-photos',
    encode: createRealisticScanModel(3),
  });

  assert.equal(sharp.hitTarget, true);
  assert.equal(smooth.hitTarget, true);
  assert.ok(sharp.best.dpi >= smooth.best.dpi);
});

test('estimateStartingDpiIndex selects lower DPI index for tighter per-page budgets', () => {
  const { dpiTiers } = getCompressionProfile('balanced');
  const roomyIdx = estimateStartingDpiIndex(1024 * 1024, 1, dpiTiers);
  const tightIdx = estimateStartingDpiIndex(100 * 1024, 5, dpiTiers);
  assert.ok(tightIdx > roomyIdx);
});

test('enhanceScanPixels applies grayscale and crisp-bw normalization accurately', () => {
  // Pixel 1: dingy off-white scanner paper (225, 222, 215)
  // Pixel 2: dark charcoal ink (35, 38, 42)
  // Pixel 3: mid-tone red stamp (180, 50, 50)
  const grayInput = new Uint8ClampedArray([225, 222, 215, 255, 35, 38, 42, 255, 180, 50, 50, 255]);
  enhanceScanPixels(grayInput, 'grayscale');
  assert.equal(grayInput[0], grayInput[1]);
  assert.equal(grayInput[1], grayInput[2]);
  assert.equal(grayInput[8], grayInput[9]);
  assert.equal(grayInput[11], 255); // Alpha preserved

  const crispInput = new Uint8ClampedArray([225, 222, 215, 255, 35, 38, 42, 255]);
  enhanceScanPixels(crispInput, 'crisp-bw');
  assert.equal(crispInput[0], 255); // Paper background cleaned to pure white
  assert.equal(crispInput[4], 0); // Dark ink deepened to pure black
});
