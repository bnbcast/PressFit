import type { SizeUnit } from '../types/pdf';

export const BYTES_PER_KB = 1024;
export const BYTES_PER_MB = 1024 * 1024;

export interface TargetSizeValidation {
  valid: boolean;
  targetBytes: number;
  error?: string;
}

/**
 * Formats a byte length into a concise human-readable string (e.g. "1.84 MB", "194.2 KB").
 */
export function formatBytes(bytes: number): string {
  if (!Number.isFinite(bytes) || bytes < 0) return '0 B';
  if (bytes < BYTES_PER_KB) {
    return `${Math.round(bytes)} B`;
  }
  if (bytes < BYTES_PER_MB) {
    const kb = bytes / BYTES_PER_KB;
    return kb >= 100 ? `${kb.toFixed(1)} KB` : `${kb.toFixed(1)} KB`;
  }
  const mb = bytes / BYTES_PER_MB;
  return `${mb.toFixed(2)} MB`;
}

/**
 * Formats a target budget cleanly (e.g. "200 KB" or "1.5 MB").
 */
export function formatTargetLabel(value: string, unit: SizeUnit): string {
  const num = Number(value);
  if (!Number.isFinite(num) || num <= 0) {
    return `— ${unit}`;
  }
  const formatted = Number.isInteger(num) ? String(num) : num.toFixed(1);
  return `${formatted} ${unit}`;
}

/**
 * Validates user-entered target size and converts it to exact bytes.
 * Never silently substitutes a fallback when input is empty or invalid.
 */
export function validateTargetSize(rawValue: string, unit: SizeUnit): TargetSizeValidation {
  const trimmed = rawValue.trim();
  if (trimmed.length === 0) {
    return {
      valid: false,
      targetBytes: 0,
      error: 'Enter a target file size.',
    };
  }

  const parsed = Number(trimmed);
  if (!Number.isFinite(parsed) || Number.isNaN(parsed)) {
    return {
      valid: false,
      targetBytes: 0,
      error: 'Target size must be a valid number.',
    };
  }

  if (parsed <= 0) {
    return {
      valid: false,
      targetBytes: 0,
      error: 'Target size must be greater than zero.',
    };
  }

  const targetBytes = Math.round(
    unit === 'MB' ? parsed * BYTES_PER_MB : parsed * BYTES_PER_KB
  );

  if (targetBytes < 10 * BYTES_PER_KB) {
    return {
      valid: false,
      targetBytes: 0,
      error: 'Minimum supported target size is 10 KB.',
    };
  }

  if (targetBytes > 100 * BYTES_PER_MB) {
    return {
      valid: false,
      targetBytes: 0,
      error: 'Maximum supported target size is 100 MB.',
    };
  }

  return {
    valid: true,
    targetBytes,
  };
}

/**
 * Computes percentage size reduction (positive means smaller, 0 when unchanged or larger).
 */
export function calculateReductionPercent(originalBytes: number, compressedBytes: number): number {
  if (originalBytes <= 0 || compressedBytes <= 0) return 0;
  const pct = ((originalBytes - compressedBytes) / originalBytes) * 100;
  return Math.round(pct * 10) / 10;
}

export const MAX_UPLOAD_FILE_BYTES = 150 * BYTES_PER_MB;

/**
 * Strips path separators, traversal sequences, control characters, and reserved OS chars
 * so browser downloads and archives cannot emit unsafe filenames.
 */
export function sanitizeDownloadFilename(
  rawName: string,
  fallback = 'document.pdf'
): string {
  const withoutControls = rawName.replace(/[\u0000-\u001F\u007F]/g, '').trim();
  const baseSegment = withoutControls.split(/[\\/]+/).pop() ?? '';
  const cleaned = baseSegment
    .replace(/\.\.+/g, '.')
    .replace(/[:*?"<>|]+/g, '-')
    .replace(/^[._\s-]+/, '')
    .trim();
  if (!cleaned || cleaned === '.' || cleaned === '..') {
    return fallback;
  }
  return cleaned.slice(0, 180);
}

/**
 * Allows browser raster image uploads while rejecting SVG/scriptable XML image payloads.
 */
export function isAllowedUploadImageFile(file: { name: string; type?: string }): boolean {
  const mime = (file.type ?? '').toLowerCase();
  const lower = file.name.toLowerCase();
  if (mime.includes('svg') || lower.endsWith('.svg') || lower.endsWith('.svgz')) {
    return false;
  }
  if (
    mime === 'image/png' ||
    mime === 'image/jpeg' ||
    mime === 'image/jpg' ||
    mime === 'image/webp' ||
    mime === 'image/gif' ||
    mime === 'image/bmp'
  ) {
    return true;
  }
  return /\.(png|jpe?g|webp|gif|bmp)$/i.test(lower);
}

/**
 * Generates a clean downloadable filename reflecting the target size.
 */
export function buildOutputFilename(originalName: string, targetBytes: number): string {
  const safeOriginal = sanitizeDownloadFilename(originalName, 'document.pdf');
  const base = safeOriginal.replace(/\.pdf$/i, '').trim() || 'document';
  const suffix =
    targetBytes >= BYTES_PER_MB
      ? `${(targetBytes / BYTES_PER_MB).toFixed(targetBytes % BYTES_PER_MB === 0 ? 0 : 1)}MB`
      : `${Math.round(targetBytes / BYTES_PER_KB)}KB`;
  return `${base}-${suffix}.pdf`;
}
