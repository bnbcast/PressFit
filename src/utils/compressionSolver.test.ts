import test from 'node:test';
import assert from 'node:assert/strict';
import {
  chooseMasterRenderDpi,
  computeNormalizedRenderTarget,
  DISCRETE_DPI_LADDER,
  enhanceScanPixels,
  estimateStartingDpiIndex,
  getCompressionProfile,
  getInspectPreviewConfig,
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

test('computeNormalizedRenderTarget preserves standard A4/Letter/A3 sizes and normalizes oversized CamScanner MediaBoxes', () => {
  // Standard A4 portrait at 150 DPI -> 1240 x 1754 px (not normalized)
  const a4 = computeNormalizedRenderTarget(595.28, 841.89, 150);
  assert.equal(a4.normalizedFromOversized, false);
  assert.equal(a4.widthPx, 1240);
  assert.equal(a4.heightPx, 1754);

  // Standard A3 stays untouched (long edge 1191 pt <= 1225 pt)
  const a3 = computeNormalizedRenderTarget(841.89, 1190.55, 100);
  assert.equal(a3.normalizedFromOversized, false);
  assert.equal(a3.heightPx, 1654);

  // CamScanner 1272x1800 pt portrait & 1800x1272 pt landscape normalized back to A4 physical scale
  const camPortrait = computeNormalizedRenderTarget(1272, 1800, 150);
  assert.equal(camPortrait.normalizedFromOversized, true);
  assert.equal(camPortrait.widthPx, 1240);
  assert.equal(camPortrait.heightPx, 1754);

  const camLandscape = computeNormalizedRenderTarget(1800, 1272, 104);
  assert.equal(camLandscape.normalizedFromOversized, true);
  assert.equal(camLandscape.widthPx, 1216);
  assert.equal(camLandscape.heightPx, 859);
  assert.ok(
    Math.abs(camLandscape.widthPx / camLandscape.heightPx - 1800 / 1272) < 0.01,
    'Landscape aspect ratio must be preserved'
  );

  // Extreme phone photo-to-PDF MediaBox (3024x4032 pt) never exceeds safe canvas limits
  const phoneScan = computeNormalizedRenderTarget(3024, 4032, 240);
  assert.equal(phoneScan.normalizedFromOversized, true);
  assert.ok(Math.max(phoneScan.widthPx, phoneScan.heightPx) <= 4096);
  assert.ok(phoneScan.widthPx * phoneScan.heightPx <= 10_000_000);
});

test('chooseMasterRenderDpi scales down master DPI on dense multi-page tight-budget packets', () => {
  const smallDoc = chooseMasterRenderDpi(2, 500 * 1024, 'auto', 'balanced');
  const tight16Pages = chooseMasterRenderDpi(16, 200 * 1024, 'auto', 'balanced');
  const huge50Pages = chooseMasterRenderDpi(50, 500 * 1024, 'auto', 'balanced');

  assert.equal(smallDoc, 224);
  assert.equal(tight16Pages, 156);
  assert.ok(huge50Pages <= 132);
});

test('chooseMasterRenderDpi gives color mode full sharp-text master DPI parity with auto', () => {
  assert.equal(
    chooseMasterRenderDpi(2, 500 * 1024, 'color', 'balanced'),
    chooseMasterRenderDpi(2, 500 * 1024, 'auto', 'balanced')
  );
  assert.equal(
    chooseMasterRenderDpi(10, 200 * 1024, 'color', 'sharp-text'),
    chooseMasterRenderDpi(10, 200 * 1024, 'auto', 'sharp-text')
  );
  // smooth-photos keeps a lower master ceiling than balanced/sharp-text
  const smoothColorDpi = chooseMasterRenderDpi(2, 500 * 1024, 'color', 'smooth-photos');
  assert.ok(smoothColorDpi <= 204 && smoothColorDpi < 224);
});

test('solveTargetCompression honors optional minCleanQuality override', async () => {
  const targetBytes = 135 * 1024;
  const outcome = await solveTargetCompression({
    targetBytes,
    pageCount: 3,
    priority: 'balanced',
    minCleanQuality: 0.48,
    encode: createRealisticScanModel(3),
  });

  assert.equal(outcome.hitTarget, true);
  assert.ok(outcome.best.bytes <= targetBytes);
  // At minCleanQuality = 0.48, either quality stays >= 0.48 (on fitting DPI) or falls to lowest floor
  assert.ok(outcome.best.quality >= 0.48 || outcome.best.dpi === 36);
});

test('solveHighestFittingDpi honors early-abort estimates and never aborts lowest ladder DPI when needed', async () => {
  const targetBytes = 100 * 1024;
  const ladder = [144, 108, 72, 48, 36];
  const calls: Array<{ dpi: number; aborted: boolean }> = [];

  const outcome = await solveHighestFittingDpi({
    targetBytes,
    dpiLadder: ladder,
    codecLabel: '1-bit',
    encodeAtDpi: async (dpi, abortAboveBytes) => {
      const simulatedBytes = dpi * 1600;
      const shouldAbort = abortAboveBytes !== undefined && simulatedBytes > abortAboveBytes;
      calls.push({ dpi, aborted: shouldAbort });
      return {
        bytes: simulatedBytes,
        payload: { dpi },
        aborted: shouldAbort,
      };
    },
  });

  assert.equal(outcome.hitTarget, true);
  assert.equal(outcome.best.dpi, 48);
  assert.ok(calls.some((c) => c.dpi === 72 && c.aborted), 'Oversized upper probe should abort early');

  // When nothing fits even at lowest DPI, lowest DPI must receive abortAboveBytes === undefined
  let lowestAbortArg: number | undefined = 123;
  const missOutcome = await solveHighestFittingDpi({
    targetBytes: 10 * 1024,
    dpiLadder: [72, 48, 36],
    codecLabel: '1-bit',
    encodeAtDpi: async (dpi, abortAboveBytes) => {
      if (dpi === 36) lowestAbortArg = abortAboveBytes;
      const simulatedBytes = dpi * 1000;
      const shouldAbort = abortAboveBytes !== undefined && simulatedBytes > abortAboveBytes;
      return { bytes: simulatedBytes, payload: { dpi }, aborted: shouldAbort };
    },
  });

  assert.equal(missOutcome.hitTarget, false);
  assert.equal(lowestAbortArg, undefined);
  assert.equal(missOutcome.best.dpi, 36);
});

test('chooseMasterRenderDpi caps 104-page tight budgets safely while keeping small docs sharp', () => {
  const mega104 = chooseMasterRenderDpi(104, 200 * 1024, 'color', 'balanced');
  assert.ok(mega104 <= 114, `Expected <= 114 DPI for 104 pages in 200 KB, got ${mega104}`);
});

test('solveHighestFittingDpi refines integer DPI above discrete rung when refineMidpointSteps > 0', async () => {
  const targetBytes = 100 * 1024;
  const ladder = [144, 108, 72, 48, 36];
  const outcome = await solveHighestFittingDpi({
    targetBytes,
    dpiLadder: ladder,
    codecLabel: '1-bit',
    refineMidpointSteps: 3,
    encodeAtDpi: async (dpi, abortAboveBytes) => {
      // 48 DPI = 76.8 KB (fits cleanly with slack), 72 DPI = 115.2 KB (overflows), max fitting integer is 64 DPI
      const simulatedBytes = dpi * 1600;
      const shouldAbort = abortAboveBytes !== undefined && simulatedBytes > abortAboveBytes;
      return { bytes: simulatedBytes, payload: { dpi }, aborted: shouldAbort };
    },
  });

  assert.equal(outcome.hitTarget, true);
  assert.ok(outcome.best.bytes <= targetBytes);
  assert.ok(
    outcome.best.dpi > 48 && outcome.best.dpi <= 64,
    `Expected refined integer DPI in (48, 64], got ${outcome.best.dpi}`
  );
});

test('getInspectPreviewConfig maintains crisp preview resolution across short and multi-page PDFs', () => {
  const shortCfg = getInspectPreviewConfig(2);
  const mediumCfg = getInspectPreviewConfig(20);
  const denseCfg = getInspectPreviewConfig(104);

  assert.ok(shortCfg.dpi >= 150 && shortCfg.jpegQuality >= 0.9);
  assert.ok(mediumCfg.dpi >= 132 && mediumCfg.jpegQuality >= 0.9);
  assert.ok(denseCfg.dpi >= 110 && denseCfg.jpegQuality >= 0.88);
});

