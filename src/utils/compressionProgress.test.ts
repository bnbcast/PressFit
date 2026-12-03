import test from 'node:test';
import assert from 'node:assert/strict';
import {
  clampProgressPercent,
  computeBatchProgress,
  formatElapsedSeconds,
  getStageIndex,
  isResultStaleForSettings,
} from './compressionProgress';

test('getStageIndex maps each compression milestone in order', () => {
  assert.equal(getStageIndex('inspect'), 0);
  assert.equal(getStageIndex('render'), 1);
  assert.equal(getStageIndex('solve'), 2);
  assert.equal(getStageIndex('finalize'), 3);
});

test('clampProgressPercent normalizes ratios safely into 0..100', () => {
  assert.equal(clampProgressPercent(undefined), 0);
  assert.equal(clampProgressPercent(-0.2), 0);
  assert.equal(clampProgressPercent(0.456), 46);
  assert.equal(clampProgressPercent(1.4), 100);
});

test('formatElapsedSeconds formats millisecond durations cleanly', () => {
  assert.equal(formatElapsedSeconds(0), '0.0s');
  assert.equal(formatElapsedSeconds(4280), '4.3s');
  assert.equal(formatElapsedSeconds(-50), '0.0s');
});

test('isResultStaleForSettings detects target size, colorMode, and priority drift', () => {
  const baseResult = {
    targetBytes: 200 * 1024,
    colorMode: 'auto' as const,
    priority: 'balanced' as const,
  };

  assert.equal(
    isResultStaleForSettings(baseResult, {
      targetValue: '200',
      targetUnit: 'KB',
      colorMode: 'auto',
      priority: 'balanced',
    }),
    false
  );

  assert.equal(
    isResultStaleForSettings(baseResult, {
      targetValue: '100',
      targetUnit: 'KB',
      colorMode: 'auto',
      priority: 'balanced',
    }),
    true
  );

  assert.equal(
    isResultStaleForSettings(baseResult, {
      targetValue: '200',
      targetUnit: 'KB',
      colorMode: 'crisp-bw',
      priority: 'balanced',
    }),
    true
  );

  assert.equal(
    isResultStaleForSettings(undefined, {
      targetValue: '200',
      targetUnit: 'KB',
      colorMode: 'auto',
      priority: 'balanced',
    }),
    false
  );
});

test('computeBatchProgress aggregates queue progress accurately', () => {
  const summary = computeBatchProgress([
    { name: 'doc1.pdf', status: 'done', progressRatio: 1 },
    {
      name: 'doc2.pdf',
      status: 'compressing',
      progressRatio: 0.5,
      progressMessage: 'Pass 2 · 1-bit G4 · 126 DPI',
    },
    { name: 'doc3.pdf', status: 'ready' },
  ]);

  assert.equal(summary.totalCount, 3);
  assert.equal(summary.completedCount, 1);
  assert.equal(summary.compressingCount, 1);
  assert.equal(summary.percent, 50);
  assert.equal(summary.activeItemName, 'doc2.pdf');
  assert.equal(summary.activeMessage, 'Pass 2 · 1-bit G4 · 126 DPI');
});
