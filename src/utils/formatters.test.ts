import test from 'node:test';
import assert from 'node:assert/strict';
import {
  buildOutputFilename,
  calculateReductionPercent,
  formatBytes,
  formatTargetLabel,
  validateTargetSize,
} from './formatters';

test('formatBytes formats bytes, KB, and MB consistently', () => {
  assert.equal(formatBytes(512), '512 B');
  assert.equal(formatBytes(100 * 1024), '100.0 KB');
  assert.equal(formatBytes(194.6 * 1024), '194.6 KB');
  assert.equal(formatBytes(1.84 * 1024 * 1024), '1.84 MB');
  assert.equal(formatBytes(-5), '0 B');
});

test('validateTargetSize accepts valid KB and MB inputs', () => {
  const kb200 = validateTargetSize('200', 'KB');
  assert.equal(kb200.valid, true);
  assert.equal(kb200.targetBytes, 200 * 1024);

  const kb100 = validateTargetSize('100', 'KB');
  assert.equal(kb100.valid, true);
  assert.equal(kb100.targetBytes, 100 * 1024);

  const mb15 = validateTargetSize('1.5', 'MB');
  assert.equal(mb15.valid, true);
  assert.equal(mb15.targetBytes, Math.round(1.5 * 1024 * 1024));
});

test('validateTargetSize rejects empty, zero, negative, non-numeric, and out-of-range values', () => {
  assert.equal(validateTargetSize('', 'KB').valid, false);
  assert.equal(validateTargetSize('   ', 'KB').valid, false);
  assert.equal(validateTargetSize('0', 'KB').valid, false);
  assert.equal(validateTargetSize('-50', 'KB').valid, false);
  assert.equal(validateTargetSize('abc', 'KB').valid, false);
  assert.equal(validateTargetSize('5', 'KB').valid, false); // below 10 KB minimum
  assert.equal(validateTargetSize('150', 'MB').valid, false); // above 100 MB maximum
});

test('calculateReductionPercent computes accurate savings', () => {
  assert.equal(calculateReductionPercent(1_840_000, 194_000), 89.5);
  assert.equal(calculateReductionPercent(1_800_000, 100_000), 94.4);
  assert.equal(calculateReductionPercent(0, 100), 0);
});

test('buildOutputFilename appends clean target suffix', () => {
  assert.equal(buildOutputFilename('scanned-contract.pdf', 200 * 1024), 'scanned-contract-200KB.pdf');
  assert.equal(buildOutputFilename('ID_Scan.PDF', 100 * 1024), 'ID_Scan-100KB.pdf');
  assert.equal(buildOutputFilename('archive.pdf', 1024 * 1024), 'archive-1MB.pdf');
});

test('formatTargetLabel formats valid and invalid values', () => {
  assert.equal(formatTargetLabel('200', 'KB'), '200 KB');
  assert.equal(formatTargetLabel('1.5', 'MB'), '1.5 MB');
  assert.equal(formatTargetLabel('', 'KB'), '— KB');
});
