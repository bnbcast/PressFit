import type { CompressionPriority, ScanColorMode, SolverPassLog } from '../types/pdf';

export interface SolverCandidate<TPayload = unknown> {
  dpi: number;
  quality: number;
  bytes: number;
  payload: TPayload;
}

export interface SolverOptions<TPayload = unknown> {
  targetBytes: number;
  pageCount: number;
  priority: CompressionPriority;
  codecLabel?: string;
  /**
   * Encodes all pages at a specific DPI and JPEG quality (0.05..0.95)
   * and returns the exact assembled PDF byte size + opaque payload.
   */
  encode: (dpi: number, quality: number) => Promise<{ bytes: number; payload: TPayload }>;
  onPass?: (log: SolverPassLog, progressRatio: number) => void;
}

export interface DpiOnlySolverOptions<TPayload = unknown> {
  targetBytes: number;
  dpiLadder: number[];
  codecLabel: string;
  /**
   * Encodes all pages with a discrete lossless-bitdepth codec (CCITT G4 1-bit, 2-bit Flate,
   * or 4-bit Indexed 16-Color) at the given DPI.
   */
  encodeAtDpi: (dpi: number) => Promise<{ bytes: number; payload: TPayload }>;
  onPass?: (log: SolverPassLog, progressRatio: number) => void;
}

export interface SolverOutcome<TPayload = unknown> {
  best: SolverCandidate<TPayload>;
  hitTarget: boolean;
  passes: SolverPassLog[];
}

export const DISCRETE_DPI_LADDER = [
  260, 240, 224, 208, 194, 180, 168, 156, 146, 136, 126, 118, 110, 102, 94, 86, 78, 70, 62, 54, 48,
];

/**
 * Returns the ordered candidate DPI tiers (highest to lowest) and quality floors
 * tailored to the user's priority mode for continuous JPEG encoding.
 */
export function getCompressionProfile(priority: CompressionPriority): {
  dpiTiers: number[];
  cleanMinQuality: number;
  absoluteMinQuality: number;
  maxQuality: number;
} {
  switch (priority) {
    case 'sharp-text':
      // Prefers retaining crisp higher DPI even at slightly stronger JPEG quantization
      return {
        dpiTiers: [180, 154, 132, 114, 98, 84, 72, 60, 50, 42, 34],
        cleanMinQuality: 0.28,
        absoluteMinQuality: 0.14,
        maxQuality: 0.9,
      };
    case 'smooth-photos':
      // Steps down DPI sooner so photos/stamps stay free of blocky DCT artifacts
      return {
        dpiTiers: [160, 136, 116, 98, 84, 70, 58, 48, 40, 32],
        cleanMinQuality: 0.46,
        absoluteMinQuality: 0.18,
        maxQuality: 0.92,
      };
    case 'balanced':
    default:
      return {
        dpiTiers: [168, 144, 124, 106, 92, 78, 66, 55, 45, 36],
        cleanMinQuality: 0.35,
        absoluteMinQuality: 0.15,
        maxQuality: 0.92,
      };
  }
}

/**
 * Estimates a smart starting index in the DPI tier ladder based on bytes available per page,
 * saving unnecessary high-DPI renders when fitting many pages into 100 KB or 200 KB.
 */
export function estimateStartingDpiIndex(
  targetBytes: number,
  pageCount: number,
  dpiTiers: number[]
): number {
  const safePages = Math.max(1, pageCount);
  const kbPerPage = targetBytes / 1024 / safePages;

  let desiredDpi: number;
  if (kbPerPage >= 350) {
    desiredDpi = 168;
  } else if (kbPerPage >= 180) {
    desiredDpi = 144;
  } else if (kbPerPage >= 95) {
    desiredDpi = 116;
  } else if (kbPerPage >= 55) {
    desiredDpi = 96;
  } else if (kbPerPage >= 30) {
    desiredDpi = 78;
  } else if (kbPerPage >= 18) {
    desiredDpi = 64;
  } else {
    desiredDpi = 48;
  }

  let closestIdx = 0;
  let smallestDiff = Infinity;
  for (let i = 0; i < dpiTiers.length; i++) {
    const diff = Math.abs(dpiTiers[i] - desiredDpi);
    if (diff < smallestDiff) {
      smallestDiff = diff;
      closestIdx = i;
    }
  }
  return closestIdx;
}

/**
 * Pure binary-search DPI solver for lossless-bitdepth document codecs
 * (CCITT Group 4 1-bit, 2-bit Grayscale Flate, 4-bit Indexed 16-Color Flate).
 * Finds the HIGHEST pixel DPI in `dpiLadder` (sorted descending) whose assembled PDF
 * fits strictly `<= targetBytes` in only O(log N) passes (~4 passes!).
 */
export async function solveHighestFittingDpi<TPayload = unknown>(
  options: DpiOnlySolverOptions<TPayload>
): Promise<SolverOutcome<TPayload>> {
  const { targetBytes, dpiLadder, codecLabel, encodeAtDpi, onPass } = options;
  const passes: SolverPassLog[] = [];
  let bestFitting: SolverCandidate<TPayload> | null = null;
  let smallestOverall: SolverCandidate<TPayload> | null = null;

  const expectedPasses = Math.ceil(Math.log2(dpiLadder.length + 1)) + 1;

  const probe = async (dpi: number): Promise<SolverCandidate<TPayload>> => {
    const { bytes, payload } = await encodeAtDpi(dpi);
    const fits = bytes <= targetBytes;
    const candidate: SolverCandidate<TPayload> = { dpi, quality: 1, bytes, payload };

    if (!smallestOverall || bytes < smallestOverall.bytes) {
      smallestOverall = candidate;
    }
    if (fits && (!bestFitting || candidate.dpi > bestFitting.dpi)) {
      bestFitting = candidate;
    }

    const log: SolverPassLog = {
      pass: passes.length + 1,
      dpi,
      quality: 1,
      bytes,
      fits,
      codecLabel,
    };
    passes.push(log);
    onPass?.(log, Math.min(0.95, passes.length / expectedPasses));
    return candidate;
  };

  // dpiLadder is sorted highest DPI (index 0) -> lowest DPI (index N-1).
  // Byte size is monotonic with DPI (higher index => lower DPI => fewer bytes).
  let lowIdx = 0;
  let highIdx = dpiLadder.length - 1;

  while (lowIdx <= highIdx) {
    const midIdx = (lowIdx + highIdx) >> 1;
    const res = await probe(dpiLadder[midIdx]);
    if (res.bytes <= targetBytes) {
      // Fits! Try an even HIGHER DPI (smaller index)
      highIdx = midIdx - 1;
    } else {
      // Too big — step down to a lower DPI (larger index)
      lowIdx = midIdx + 1;
    }
  }

  const best = bestFitting ?? smallestOverall!;
  return {
    best,
    hitTarget: Boolean(bestFitting),
    passes,
  };
}

/**
 * Pure 2D Resolution + JPEG Quality solver.
 */
export async function solveTargetCompression<TPayload = unknown>(
  options: SolverOptions<TPayload>
): Promise<SolverOutcome<TPayload>> {
  const { targetBytes, pageCount, priority, codecLabel, encode, onPass } = options;
  const profile = getCompressionProfile(priority);
  const { dpiTiers, cleanMinQuality, absoluteMinQuality, maxQuality } = profile;

  const passes: SolverPassLog[] = [];
  let bestFitting: SolverCandidate<TPayload> | null = null;
  let smallestOverall: SolverCandidate<TPayload> | null = null;

  const maxExpectedPasses = 12;

  const probe = async (dpi: number, rawQuality: number): Promise<SolverCandidate<TPayload>> => {
    const quality = Math.round(Math.min(0.95, Math.max(0.08, rawQuality)) * 100) / 100;
    const { bytes, payload } = await encode(dpi, quality);
    const fits = bytes <= targetBytes;

    const candidate: SolverCandidate<TPayload> = { dpi, quality, bytes, payload };

    if (!smallestOverall || bytes < smallestOverall.bytes) {
      smallestOverall = candidate;
    }

    if (fits) {
      if (
        !bestFitting ||
        candidate.dpi > bestFitting.dpi ||
        (candidate.dpi === bestFitting.dpi && candidate.quality > bestFitting.quality) ||
        (candidate.dpi === bestFitting.dpi &&
          candidate.quality === bestFitting.quality &&
          candidate.bytes > bestFitting.bytes)
      ) {
        bestFitting = candidate;
      }
    }

    const log: SolverPassLog = {
      pass: passes.length + 1,
      dpi,
      quality,
      bytes,
      fits,
      codecLabel,
    };
    passes.push(log);
    onPass?.(log, Math.min(0.94, passes.length / maxExpectedPasses));

    return candidate;
  };

  let tierIdx = estimateStartingDpiIndex(targetBytes, pageCount, dpiTiers);

  let selectedTierIdx = -1;
  let knownLowFit: SolverCandidate<TPayload> | null = null;
  let knownHighFail = false;

  const initialLow = await probe(dpiTiers[tierIdx], cleanMinQuality);

  if (initialLow.bytes <= targetBytes) {
    selectedTierIdx = tierIdx;
    knownLowFit = initialLow;

    while (selectedTierIdx > 0) {
      const upperIdx = selectedTierIdx - 1;
      const upperLow = await probe(dpiTiers[upperIdx], cleanMinQuality);
      if (upperLow.bytes <= targetBytes) {
        selectedTierIdx = upperIdx;
        knownLowFit = upperLow;
      } else {
        break;
      }
    }
  } else {
    for (let i = tierIdx + 1; i < dpiTiers.length; i++) {
      const candidate = await probe(dpiTiers[i], cleanMinQuality);
      if (candidate.bytes <= targetBytes) {
        selectedTierIdx = i;
        knownLowFit = candidate;
        break;
      }
    }
  }

  if (selectedTierIdx === -1) {
    const lowestDpi = dpiTiers[dpiTiers.length - 1];
    const floorCandidate = await probe(lowestDpi, absoluteMinQuality);
    if (floorCandidate.bytes > targetBytes) {
      return {
        best: smallestOverall ?? floorCandidate,
        hitTarget: false,
        passes,
      };
    }

    let lowQ = absoluteMinQuality;
    let highQ = cleanMinQuality;
    for (let iter = 0; iter < 5; iter++) {
      const midQ = (lowQ + highQ) / 2;
      if (Math.abs(highQ - lowQ) < 0.02) break;
      const res = await probe(lowestDpi, midQ);
      if (res.bytes <= targetBytes) {
        lowQ = res.quality;
        if (res.bytes >= targetBytes * 0.95) break;
      } else {
        highQ = res.quality;
      }
    }

    return {
      best: bestFitting ?? floorCandidate,
      hitTarget: Boolean(bestFitting),
      passes,
    };
  }

  const chosenDpi = dpiTiers[selectedTierIdx];
  const highProbe = await probe(chosenDpi, maxQuality);
  if (highProbe.bytes <= targetBytes) {
    return {
      best: bestFitting ?? highProbe,
      hitTarget: true,
      passes,
    };
  }
  knownHighFail = true;

  if (knownLowFit && knownHighFail) {
    let lowQ = cleanMinQuality;
    let highQ = maxQuality;
    for (let iter = 0; iter < 5; iter++) {
      if (highQ - lowQ < 0.025) break;
      const midQ = (lowQ + highQ) / 2;
      const res = await probe(chosenDpi, midQ);
      if (res.bytes <= targetBytes) {
        lowQ = res.quality;
        if (res.bytes >= targetBytes * 0.955) break;
      } else {
        highQ = res.quality;
      }
    }
  }

  const finalCandidate = bestFitting ?? smallestOverall!;
  return {
    best: finalCandidate,
    hitTarget: finalCandidate.bytes <= targetBytes,
    passes,
  };
}

/**
 * Applies deterministic, pure-math pixel processing for scanned documents:
 * - 'color' / 'auto': leaves pixel data untouched.
 * - 'grayscale': converts to perceptual ITU-R BT.601 luminance grayscale.
 * - 'crisp-bw': brightens gray scanner paper backgrounds to pure white and deepens dark ink.
 */
export function enhanceScanPixels(
  data: Uint8ClampedArray,
  mode: ScanColorMode
): Uint8ClampedArray {
  if (mode === 'color' || mode === 'auto') {
    return data;
  }

  const len = data.length;
  if (mode === 'grayscale') {
    for (let i = 0; i < len; i += 4) {
      const lum = Math.round(0.299 * data[i] + 0.587 * data[i + 1] + 0.114 * data[i + 2]);
      data[i] = lum;
      data[i + 1] = lum;
      data[i + 2] = lum;
    }
    return data;
  }

  const blackPoint = 48;
  const whitePoint = 208;
  const span = whitePoint - blackPoint;

  for (let i = 0; i < len; i += 4) {
    const lum = 0.299 * data[i] + 0.587 * data[i + 1] + 0.114 * data[i + 2];
    let normalized: number;
    if (lum <= blackPoint) {
      normalized = 0;
    } else if (lum >= whitePoint) {
      normalized = 255;
    } else {
      const t = (lum - blackPoint) / span;
      const curved = t * t * (3 - 2 * t);
      normalized = Math.round(curved * 255);
    }
    data[i] = normalized;
    data[i + 1] = normalized;
    data[i + 2] = normalized;
  }

  return data;
}
