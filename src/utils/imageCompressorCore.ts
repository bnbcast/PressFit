import { BYTES_PER_KB, BYTES_PER_MB, sanitizeDownloadFilename } from './formatters';
import { computeCrc32 } from './zipArchive';

export type ImageFormatKind = 'jpg' | 'jpeg' | 'png' | 'webp';

export type ImageOutputFormat = 'same' | ImageFormatKind;

export type ImageQualityMode = 'high-quality-color' | 'balanced-color' | 'max-sharpness';

export interface ImageCompressionSettings {
  targetValue: string;
  targetUnit: 'KB' | 'MB';
  outputFormat: ImageOutputFormat;
  qualityMode: ImageQualityMode;
  autoCompressOnDrop: boolean;
}

export interface ImageSolverPass {
  pass: number;
  width: number;
  height: number;
  scale: number;
  quality?: number;
  colors?: number;
  bytes: number;
  fits: boolean;
  strategy: string;
}

export interface ImageCompressionResult {
  bytes: Uint8Array;
  byteLength: number;
  targetBytes: number;
  hitTarget: boolean;
  originalWidth: number;
  originalHeight: number;
  width: number;
  height: number;
  scale: number;
  quality?: number;
  colors?: number;
  outputFormat: ImageFormatKind;
  mimeType: string;
  ext: string;
  strategy: string;
  hasAlpha: boolean;
  alphaFlattenedToWhite: boolean;
  passes: ImageSolverPass[];
  durationMs: number;
  dataUrl: string;
  note?: string;
}

export interface ImageQueueItem {
  id: string;
  name: string;
  originalBytes: Uint8Array;
  originalSize: number;
  originalFormat: ImageFormatKind;
  originalMimeType: string;
  originalWidth: number;
  originalHeight: number;
  originalDataUrl: string;
  hasAlpha: boolean;
  status: 'ready' | 'compressing' | 'done' | 'error';
  progressMessage?: string;
  errorMessage?: string;
  result?: ImageCompressionResult;
}

export const DEFAULT_IMAGE_SETTINGS: ImageCompressionSettings = {
  targetValue: '500',
  targetUnit: 'KB',
  outputFormat: 'same',
  qualityMode: 'high-quality-color',
  autoCompressOnDrop: true,
};

export const IMAGE_QUICK_TARGETS: Array<{ label: string; value: string; unit: 'KB' | 'MB' }> = [
  { label: '100 KB', value: '100', unit: 'KB' },
  { label: '200 KB', value: '200', unit: 'KB' },
  { label: '500 KB', value: '500', unit: 'KB' },
  { label: '1 MB', value: '1', unit: 'MB' },
  { label: '2 MB', value: '2', unit: 'MB' },
];

/**
 * Checks whether a file is a supported raster image for compression (JPG, JPEG, PNG, WebP).
 * Explicitly rejects SVG/XML payloads.
 */
export function isSupportedCompressibleImage(file: { name: string; type?: string }): boolean {
  const mime = (file.type ?? '').toLowerCase();
  const lower = file.name.toLowerCase();
  if (mime.includes('svg') || lower.endsWith('.svg') || lower.endsWith('.svgz')) {
    return false;
  }
  if (
    mime === 'image/jpeg' ||
    mime === 'image/jpg' ||
    mime === 'image/png' ||
    mime === 'image/webp'
  ) {
    return true;
  }
  return /\.(jpe?g|png|webp)$/i.test(lower);
}

/**
 * Detects exact image format while preserving the distinction between `.jpg` and `.jpeg`
 * extensions so "same type" output matches the user's original file extension.
 */
export function detectImageFormat(filename: string, mimeType = ''): ImageFormatKind {
  const lowerName = filename.toLowerCase();
  if (lowerName.endsWith('.png')) return 'png';
  if (lowerName.endsWith('.webp')) return 'webp';
  if (lowerName.endsWith('.jpeg')) return 'jpeg';
  if (lowerName.endsWith('.jpg')) return 'jpg';

  const lowerMime = mimeType.toLowerCase();
  if (lowerMime === 'image/png') return 'png';
  if (lowerMime === 'image/webp') return 'webp';
  return 'jpg';
}

export function resolveOutputFormat(
  originalFormat: ImageFormatKind,
  outputFormat: ImageOutputFormat
): { format: ImageFormatKind; mimeType: string; ext: string; label: string } {
  const format = outputFormat === 'same' ? originalFormat : outputFormat;
  switch (format) {
    case 'png':
      return { format: 'png', mimeType: 'image/png', ext: 'png', label: 'PNG' };
    case 'webp':
      return { format: 'webp', mimeType: 'image/webp', ext: 'webp', label: 'WebP' };
    case 'jpeg':
      return { format: 'jpeg', mimeType: 'image/jpeg', ext: 'jpeg', label: 'JPEG' };
    case 'jpg':
    default:
      return { format: 'jpg', mimeType: 'image/jpeg', ext: 'jpg', label: 'JPG' };
  }
}

export function buildCompressedImageFilename(
  originalName: string,
  targetBytes: number,
  ext: string
): string {
  const safeOriginal = sanitizeDownloadFilename(originalName, `image.${ext}`);
  const base = safeOriginal.replace(/\.(jpe?g|png|webp|gif|bmp)$/i, '').trim() || 'image';
  const suffix =
    targetBytes >= BYTES_PER_MB
      ? `${(targetBytes / BYTES_PER_MB).toFixed(targetBytes % BYTES_PER_MB === 0 ? 0 : 1)}MB`
      : `${Math.round(targetBytes / BYTES_PER_KB)}KB`;
  return `${base}-${suffix}.${ext}`;
}

/**
 * Returns the lossy quality thresholds for each color quality mode.
 */
export function getLossyQualityBounds(mode: ImageQualityMode): {
  maxQuality: number;
  fullResMinQuality: number;
  scaledMinQuality: number;
  emergencyMinQuality: number;
} {
  switch (mode) {
    case 'max-sharpness':
      return {
        maxQuality: 0.97,
        fullResMinQuality: 0.84,
        scaledMinQuality: 0.78,
        emergencyMinQuality: 0.32,
      };
    case 'balanced-color':
      return {
        maxQuality: 0.95,
        fullResMinQuality: 0.68,
        scaledMinQuality: 0.6,
        emergencyMinQuality: 0.25,
      };
    case 'high-quality-color':
    default:
      return {
        maxQuality: 0.97,
        fullResMinQuality: 0.78,
        scaledMinQuality: 0.7,
        emergencyMinQuality: 0.28,
      };
  }
}

/**
 * Returns scale ladder used only when full resolution cannot hit the byte budget
 * while keeping high visual quality.
 */
export function getScaleLadder(): number[] {
  return [0.92, 0.85, 0.78, 0.7, 0.62, 0.54, 0.46, 0.38, 0.3, 0.24, 0.18, 0.14];
}

/**
 * Checks whether raw RGBA pixel data contains any non-opaque pixel (alpha < 252).
 */
export function hasTransparentPixels(rgba: Uint8ClampedArray): boolean {
  for (let i = 3; i < rgba.length; i += 4) {
    if (rgba[i] < 252) return true;
  }
  return false;
}

interface ColorBox {
  indices: number[];
  rMin: number;
  rMax: number;
  gMin: number;
  gMax: number;
  bMin: number;
  bMax: number;
  aMin: number;
  aMax: number;
  count: number;
}

/**
 * Fast RGBA median-cut palette quantizer with optional Floyd-Steinberg dithering.
 * Produces up to `maxColors` (e.g. 256) crisp, perceptually accurate palette colors
 * so full-resolution color PNGs stay vibrant and sharp under strict KB targets.
 */
export function quantizeRgbaMedianCut(
  rgba: Uint8ClampedArray,
  width: number,
  height: number,
  maxColors: number,
  options?: { dither?: boolean }
): {
  palette: Uint8Array; // length = colorCount * 4 (R,G,B,A)
  indexed: Uint8Array; // length = width * height
  colorCount: number;
} {
  const pixelCount = width * height;
  const clampedMax = Math.max(2, Math.min(256, Math.round(maxColors)));
  const dither = options?.dither ?? true;

  // Subsample evenly for ultra-fast palette building on multi-megapixel images
  const targetSamples = 48_000;
  const step = Math.max(1, Math.floor(pixelCount / targetSamples));
  const samplesR: number[] = [];
  const samplesG: number[] = [];
  const samplesB: number[] = [];
  const samplesA: number[] = [];

  for (let p = 0; p < pixelCount; p += step) {
    const off = p * 4;
    const a = rgba[off + 3];
    if (a < 8) {
      samplesR.push(0);
      samplesG.push(0);
      samplesB.push(0);
      samplesA.push(0);
    } else {
      samplesR.push(rgba[off]);
      samplesG.push(rgba[off + 1]);
      samplesB.push(rgba[off + 2]);
      samplesA.push(a);
    }
  }

  // Deduplicate exact RGBA colors into weighted entries
  const colorCounts = new Map<number, number>();
  for (let i = 0; i < samplesR.length; i++) {
    // Use signed 32-bit key packed cleanly via >>> 0
    const key =
      (((samplesR[i] & 0xff) << 24) |
        ((samplesG[i] & 0xff) << 16) |
        ((samplesB[i] & 0xff) << 8) |
        (samplesA[i] & 0xff)) >>>
      0;
    colorCounts.set(key, (colorCounts.get(key) ?? 0) + 1);
  }

  const uR: number[] = [];
  const uG: number[] = [];
  const uB: number[] = [];
  const uA: number[] = [];
  const uW: number[] = [];
  const allIndices: number[] = [];

  let idx = 0;
  for (const [key, weight] of colorCounts) {
    uR.push((key >>> 24) & 0xff);
    uG.push((key >>> 16) & 0xff);
    uB.push((key >>> 8) & 0xff);
    uA.push(key & 0xff);
    uW.push(weight);
    allIndices.push(idx++);
  }

  const makeBox = (indices: number[]): ColorBox => {
    let rMin = 255;
    let rMax = 0;
    let gMin = 255;
    let gMax = 0;
    let bMin = 255;
    let bMax = 0;
    let aMin = 255;
    let aMax = 0;
    let count = 0;
    for (let i = 0; i < indices.length; i++) {
      const k = indices[i];
      const r = uR[k];
      const g = uG[k];
      const b = uB[k];
      const a = uA[k];
      if (r < rMin) rMin = r;
      if (r > rMax) rMax = r;
      if (g < gMin) gMin = g;
      if (g > gMax) gMax = g;
      if (b < bMin) bMin = b;
      if (b > bMax) bMax = b;
      if (a < aMin) aMin = a;
      if (a > aMax) aMax = a;
      count += uW[k];
    }
    return { indices, rMin, rMax, gMin, gMax, bMin, bMax, aMin, aMax, count };
  };

  let boxes: ColorBox[] = [];
  if (allIndices.length <= clampedMax) {
    boxes = allIndices.map((k) => makeBox([k]));
  } else {
    boxes = [makeBox(allIndices)];
    while (boxes.length < clampedMax) {
      // Pick the box with the largest perceptual weighted range * log(count)
      let bestIdx = -1;
      let bestScore = -1;
      let bestChannel: 0 | 1 | 2 | 3 = 0;

      for (let i = 0; i < boxes.length; i++) {
        const box = boxes[i];
        if (box.indices.length < 2) continue;
        // Weight channels loosely by human visual perception (G > R > B > A)
        const rRange = (box.rMax - box.rMin) * 1.0;
        const gRange = (box.gMax - box.gMin) * 1.25;
        const bRange = (box.bMax - box.bMin) * 0.85;
        const aRange = (box.aMax - box.aMin) * 1.1;
        const maxRange = Math.max(rRange, gRange, bRange, aRange);
        if (maxRange <= 0) continue;
        const score = maxRange * Math.pow(box.count, 0.35);
        if (score > bestScore) {
          bestScore = score;
          bestIdx = i;
          if (maxRange === gRange) bestChannel = 1;
          else if (maxRange === rRange) bestChannel = 0;
          else if (maxRange === bRange) bestChannel = 2;
          else bestChannel = 3;
        }
      }

      if (bestIdx === -1) break;
      const box = boxes[bestIdx];
      const arr = bestChannel === 0 ? uR : bestChannel === 1 ? uG : bestChannel === 2 ? uB : uA;
      box.indices.sort((a, b) => arr[a] - arr[b]);

      const halfWeight = box.count / 2;
      let acc = 0;
      let splitAt = 1;
      for (let i = 0; i < box.indices.length - 1; i++) {
        acc += uW[box.indices[i]];
        splitAt = i + 1;
        if (acc >= halfWeight) break;
      }

      const left = makeBox(box.indices.slice(0, splitAt));
      const right = makeBox(box.indices.slice(splitAt));
      boxes.splice(bestIdx, 1, left, right);
    }
  }

  const colorCount = boxes.length;
  const palette = new Uint8Array(colorCount * 4);
  for (let i = 0; i < colorCount; i++) {
    const box = boxes[i];
    let rSum = 0;
    let gSum = 0;
    let bSum = 0;
    let aSum = 0;
    let wSum = 0;
    for (let j = 0; j < box.indices.length; j++) {
      const k = box.indices[j];
      const w = uW[k];
      rSum += uR[k] * w;
      gSum += uG[k] * w;
      bSum += uB[k] * w;
      aSum += uA[k] * w;
      wSum += w;
    }
    const base = i * 4;
    if (wSum > 0) {
      palette[base] = Math.round(rSum / wSum);
      palette[base + 1] = Math.round(gSum / wSum);
      palette[base + 2] = Math.round(bSum / wSum);
      palette[base + 3] = Math.round(aSum / wSum);
    }
  }

  // Build nearest-color lookup with a tiny 12-bit quantized cache for speed
  const cache = new Int16Array(1 << 16).fill(-1);
  const findNearest = (r: number, g: number, b: number, a: number): number => {
    const cr = r < 0 ? 0 : r > 255 ? 255 : r;
    const cg = g < 0 ? 0 : g > 255 ? 255 : g;
    const cb = b < 0 ? 0 : b > 255 ? 255 : b;
    const ca = a < 0 ? 0 : a > 255 ? 255 : a;

    // 4-bit per channel cache key
    const cacheKey =
      ((cr >> 4) << 12) | ((cg >> 4) << 8) | ((cb >> 4) << 4) | (ca >> 4);
    const cached = cache[cacheKey];
    // Only return exact cache hit when colors are close (fast path for non-dithered)
    if (!dither && cached !== -1) {
      const pb = cached * 4;
      const dr0 = cr - palette[pb];
      const dg0 = cg - palette[pb + 1];
      const db0 = cb - palette[pb + 2];
      const da0 = ca - palette[pb + 3];
      if (dr0 * dr0 + dg0 * dg0 + db0 * db0 + da0 * da0 <= 64) {
        return cached;
      }
    }

    let best = 0;
    let bestDist = Infinity;
    for (let i = 0; i < colorCount; i++) {
      const pb = i * 4;
      const dr = cr - palette[pb];
      const dg = cg - palette[pb + 1];
      const db = cb - palette[pb + 2];
      const da = ca - palette[pb + 3];
      // Perceptually weighted Euclidean distance
      const dist = dr * dr * 0.299 + dg * dg * 0.587 + db * db * 0.114 + da * da * 0.8;
      if (dist < bestDist) {
        bestDist = dist;
        best = i;
        if (dist === 0) break;
      }
    }
    if (!dither) {
      cache[cacheKey] = best;
    }
    return best;
  };

  const indexed = new Uint8Array(pixelCount);

  if (!dither) {
    for (let p = 0; p < pixelCount; p++) {
      const off = p * 4;
      indexed[p] = findNearest(rgba[off], rgba[off + 1], rgba[off + 2], rgba[off + 3]);
    }
    return { palette, indexed, colorCount };
  }

  // Floyd-Steinberg error diffusion in Float32 (gentle 0.72 strength keeps PNGs super compressible)
  const errStrength = 0.72;
  const curr = new Float32Array(width * 4);
  const next = new Float32Array(width * 4);

  // Seed first row
  for (let x = 0; x < width; x++) {
    const off = x * 4;
    curr[off] = rgba[off];
    curr[off + 1] = rgba[off + 1];
    curr[off + 2] = rgba[off + 2];
    curr[off + 3] = rgba[off + 3];
  }

  for (let y = 0; y < height; y++) {
    // Load next row
    if (y + 1 < height) {
      const rowBase = (y + 1) * width * 4;
      for (let x = 0; x < width; x++) {
        const dst = x * 4;
        const src = rowBase + dst;
        next[dst] = rgba[src];
        next[dst + 1] = rgba[src + 1];
        next[dst + 2] = rgba[src + 2];
        next[dst + 3] = rgba[src + 3];
      }
    }

    const rowPixOffset = y * width;
    for (let x = 0; x < width; x++) {
      const o = x * 4;
      const r = curr[o];
      const g = curr[o + 1];
      const b = curr[o + 2];
      const a = curr[o + 3];

      const pIdx = findNearest(r, g, b, a);
      indexed[rowPixOffset + x] = pIdx;

      const pb = pIdx * 4;
      // Clamp diffusion on near-zero error to keep flat regions clean & highly compressible
      const er = (r - palette[pb]) * errStrength;
      const eg = (g - palette[pb + 1]) * errStrength;
      const eb = (b - palette[pb + 2]) * errStrength;
      const ea = (a - palette[pb + 3]) * errStrength;
      if (
        Math.abs(er) + Math.abs(eg) + Math.abs(eb) + Math.abs(ea) < 4
      ) {
        continue;
      }

      if (x + 1 < width) {
        const ro = (x + 1) * 4;
        curr[ro] += er * (7 / 16);
        curr[ro + 1] += eg * (7 / 16);
        curr[ro + 2] += eb * (7 / 16);
        curr[ro + 3] += ea * (7 / 16);
      }
      if (y + 1 < height) {
        if (x > 0) {
          const lo = (x - 1) * 4;
          next[lo] += er * (3 / 16);
          next[lo + 1] += eg * (3 / 16);
          next[lo + 2] += eb * (3 / 16);
          next[lo + 3] += ea * (3 / 16);
        }
        next[o] += er * (5 / 16);
        next[o + 1] += eg * (5 / 16);
        next[o + 2] += eb * (5 / 16);
        next[o + 3] += ea * (5 / 16);
        if (x + 1 < width) {
          const ro = (x + 1) * 4;
          next[ro] += er * (1 / 16);
          next[ro + 1] += eg * (1 / 16);
          next[ro + 2] += eb * (1 / 16);
          next[ro + 3] += ea * (1 / 16);
        }
      }
    }

    // Swap current and next rows
    const tmp = curr.slice();
    curr.set(next);
    next.set(tmp);
  }

  return { palette, indexed, colorCount };
}

/**
 * Builds a single PNG chunk: [length (4B)][type (4B)][data][CRC32 (4B)].
 */
function buildPngChunk(type: string, data: Uint8Array): Uint8Array {
  const chunk = new Uint8Array(12 + data.length);
  const view = new DataView(chunk.buffer);
  view.setUint32(0, data.length, false);
  for (let i = 0; i < 4; i++) {
    chunk[4 + i] = type.charCodeAt(i);
  }
  chunk.set(data, 8);
  const crc = computeCrc32(chunk.subarray(4, 8 + data.length));
  view.setUint32(8 + data.length, crc, false);
  return chunk;
}

/**
 * Assembles a valid indexed-color PNG (colorType=3) from a palette, indexed pixels,
 * and a zlib-compressed IDAT payload.
 */
export function assembleIndexedPng(
  width: number,
  height: number,
  palette: Uint8Array,
  indexed: Uint8Array,
  colorCount: number,
  compressedIdat: Uint8Array,
  includeAlpha: boolean
): Uint8Array {
  const signature = new Uint8Array([137, 80, 78, 71, 13, 10, 26, 10]);

  const ihdr = new Uint8Array(13);
  const ihdrView = new DataView(ihdr.buffer);
  ihdrView.setUint32(0, width, false);
  ihdrView.setUint32(4, height, false);
  ihdr[8] = 8; // bit depth 8
  ihdr[9] = 3; // color type 3 (indexed color)
  ihdr[10] = 0; // compression method: deflate
  ihdr[11] = 0; // filter method: adaptive
  ihdr[12] = 0; // interlace: none

  const plte = new Uint8Array(colorCount * 3);
  for (let i = 0; i < colorCount; i++) {
    plte[i * 3] = palette[i * 4];
    plte[i * 3 + 1] = palette[i * 4 + 1];
    plte[i * 3 + 2] = palette[i * 4 + 2];
  }

  const chunks: Uint8Array[] = [
    signature,
    buildPngChunk('IHDR', ihdr),
    buildPngChunk('PLTE', plte),
  ];

  if (includeAlpha) {
    // Trim trailing 255 alpha bytes to keep tRNS minimal
    let lastNonOpaque = -1;
    for (let i = colorCount - 1; i >= 0; i--) {
      if (palette[i * 4 + 3] < 255) {
        lastNonOpaque = i;
        break;
      }
    }
    if (lastNonOpaque >= 0) {
      const trns = new Uint8Array(lastNonOpaque + 1);
      for (let i = 0; i <= lastNonOpaque; i++) {
        trns[i] = palette[i * 4 + 3];
      }
      chunks.push(buildPngChunk('tRNS', trns));
    }
  }

  chunks.push(buildPngChunk('IDAT', compressedIdat));
  chunks.push(buildPngChunk('IEND', new Uint8Array(0)));

  let totalLength = 0;
  for (const c of chunks) totalLength += c.length;
  const out = new Uint8Array(totalLength);
  let offset = 0;
  for (const c of chunks) {
    out.set(c, offset);
    offset += c.length;
  }
  return out;
}

/**
 * Builds the raw filtered scanlines buffer (filter 0 per row) for an indexed PNG.
 */
export function buildIndexedScanlines(
  width: number,
  height: number,
  indexed: Uint8Array
): Uint8Array {
  const rowStride = 1 + width;
  const raw = new Uint8Array(rowStride * height);
  for (let y = 0; y < height; y++) {
    raw[y * rowStride] = 0; // filter type None
    raw.set(indexed.subarray(y * width, (y + 1) * width), y * rowStride + 1);
  }
  return raw;
}
