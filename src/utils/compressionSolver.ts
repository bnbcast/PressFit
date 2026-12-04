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
  /** Optional minimum quality floor override for clean JPEG passes (prevents blocky 4:2:0 ringing). */
  minCleanQuality?: number;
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
   * or 4-bit Indexed 16-Color) at the given DPI. May optionally return `aborted: true`
   * when `abortAboveBytes` is exceeded partway through multi-page encoding.
   */
  encodeAtDpi: (
    dpi: number,
    abortAboveBytes?: number
  ) => Promise<{ bytes: number; payload: TPayload; aborted?: boolean }>;
  /** Optional integer midpoint probes between winning DPI and lowest failing DPI (default 0). */
  refineMidpointSteps?: number;
  onPass?: (log: SolverPassLog, progressRatio: number) => void;
}

export interface SolverOutcome<TPayload = unknown> {
  best: SolverCandidate<TPayload>;
  hitTarget: boolean;
  passes: SolverPassLog[];
}

export const DISCRETE_DPI_LADDER = [
  300, 272, 248, 224, 204, 186, 170, 156, 144, 136, 128, 120, 114, 108, 104, 100, 96, 92, 88, 84,
  80, 76, 72, 68, 64, 56, 48, 42, 36,
];

const A4_LONG_EDGE_PT = 842;
const OVERSIZED_MEDIABOX_THRESHOLD_PT = 1225; // Exceeds standard A3 (1191 pt) and Tabloid (1224 pt)
const MAX_CANVAS_EDGE_PX = 4096;
const MAX_CANVAS_PIXELS = 10_000_000; // 10 MP browser-safe ceiling per page

export interface NormalizedRenderTarget {
  scale: number;
  widthPx: number;
  heightPx: number;
  normalizedFromOversized: boolean;
}

/**
 * Computes safe, physically-normalized raster dimensions for a PDF page at a target DPI.
 *
 * Mobile scanner apps (CamScanner, Adobe Scan, photo-to-PDF exporters) frequently write raw
 * pixel counts (e.g. 1272×1800 pt or 2480×3508 pt) directly as the PDF MediaBox instead of
 * standard A4/Letter points (~595×842 pt). Scaling those raw MediaBoxes by `dpi / 72` creates
 * 4×–20× oversized canvases, causing browser memory exhaustion, multi-minute stalls, and missed
 * KB targets.
 *
 * When a page's long edge exceeds Tabloid/A3 (1225 pt), this normalizes the physical reference
 * long edge to A4 (842 pt) while preserving exact aspect ratio, and enforces browser-safe canvas
 * bounds (<= 4096 px per side and <= 10 MP per page).
 */
export function computeNormalizedRenderTarget(
  widthPt: number,
  heightPt: number,
  dpi: number
): NormalizedRenderTarget {
  const safeW = Math.max(1, widthPt);
  const safeH = Math.max(1, heightPt);
  const longEdgePt = Math.max(safeW, safeH);
  const normalizedFromOversized = longEdgePt > OVERSIZED_MEDIABOX_THRESHOLD_PT;
  const pointNormFactor = normalizedFromOversized ? A4_LONG_EDGE_PT / longEdgePt : 1;

  let scale = (dpi / 72) * pointNormFactor;
  let widthPx = safeW * scale;
  let heightPx = safeH * scale;

  const maxEdge = Math.max(widthPx, heightPx);
  if (maxEdge > MAX_CANVAS_EDGE_PX) {
    const edgeFactor = MAX_CANVAS_EDGE_PX / maxEdge;
    scale *= edgeFactor;
    widthPx *= edgeFactor;
    heightPx *= edgeFactor;
  }

  const area = widthPx * heightPx;
  if (area > MAX_CANVAS_PIXELS) {
    const areaFactor = Math.sqrt(MAX_CANVAS_PIXELS / area);
    scale *= areaFactor;
    widthPx *= areaFactor;
    heightPx *= areaFactor;
  }

  return {
    scale,
    widthPx: Math.max(1, Math.round(widthPx)),
    heightPx: Math.max(1, Math.round(heightPx)),
    normalizedFromOversized,
  };
}

/**
 * Chooses an efficient master rasterization DPI based on page count, per-page KB budget,
 * color mode, and priority so multi-page scans stay fast and well within browser memory limits.
 */
export function chooseMasterRenderDpi(
  pageCount: number,
  targetBytes: number,
  colorMode: ScanColorMode,
  priority: CompressionPriority
): number {
  const safePages = Math.max(1, pageCount);
  const kbPerPage = targetBytes / 1024 / safePages;

  let dpi: number;
  if (colorMode === 'crisp-bw') {
    dpi = kbPerPage < 18 ? 170 : kbPerPage < 45 ? 204 : 248;
  } else if (priority === 'smooth-photos') {
    dpi = kbPerPage < 22 ? 144 : kbPerPage < 55 ? 170 : 204;
  } else {
    dpi = kbPerPage < 18 ? 156 : kbPerPage < 45 ? 186 : 224;
  }

  if (safePages >= 75 && kbPerPage < 4) {
    dpi = Math.min(dpi, 114);
  } else if (safePages > 40) {
    dpi = Math.min(dpi, 132);
  } else if (safePages > 24) {
    dpi = Math.min(dpi, 156);
  } else if (safePages > 12) {
    dpi = Math.min(dpi, 170);
  }

  return dpi;
}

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
        dpiTiers: [204, 176, 152, 132, 114, 98, 84, 72, 60, 50, 42, 34],
        cleanMinQuality: 0.28,
        absoluteMinQuality: 0.14,
        maxQuality: 0.9,
      };
    case 'smooth-photos':
      // Steps down DPI sooner so photos/stamps stay free of blocky DCT artifacts
      return {
        dpiTiers: [180, 154, 132, 114, 98, 84, 70, 58, 48, 40, 32],
        cleanMinQuality: 0.46,
        absoluteMinQuality: 0.18,
        maxQuality: 0.92,
      };
    case 'balanced':
    default:
      return {
        dpiTiers: [192, 164, 140, 120, 102, 88, 76, 64, 54, 44, 36],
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
  const {
    targetBytes,
    dpiLadder,
    codecLabel,
    encodeAtDpi,
    refineMidpointSteps = 0,
    onPass,
  } = options;
  const passes: SolverPassLog[] = [];
  let bestFitting: SolverCandidate<TPayload> | null = null;
  let smallestOverall: SolverCandidate<TPayload> | null = null;
  let lowestFailDpi: number | null = null;

  const expectedPasses = Math.ceil(Math.log2(dpiLadder.length + 1)) + 1 + refineMidpointSteps;

  const lowestDpiInLadder = dpiLadder[dpiLadder.length - 1];

  const probe = async (dpi: number): Promise<SolverCandidate<TPayload> & { aborted: boolean }> => {
    const canAbort = Boolean(bestFitting) || (lowestDpiInLadder !== undefined && dpi > lowestDpiInLadder);
    const { bytes, payload, aborted = false } = await encodeAtDpi(
      dpi,
      canAbort ? targetBytes : undefined
    );
    const fits = !aborted && bytes <= targetBytes;
    const candidate: SolverCandidate<TPayload> & { aborted: boolean } = {
      dpi,
      quality: 1,
      bytes,
      payload,
      aborted,
    };

    if (!aborted && (!smallestOverall || bytes < smallestOverall.bytes)) {
      smallestOverall = candidate;
    }
    if (fits && (!bestFitting || candidate.dpi > bestFitting.dpi)) {
      bestFitting = candidate;
    } else if (!fits && (lowestFailDpi === null || dpi < lowestFailDpi)) {
      lowestFailDpi = dpi;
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
    if (!res.aborted && res.bytes <= targetBytes) {
      // Fits! Try an even HIGHER DPI (smaller index)
      highIdx = midIdx - 1;
    } else {
      // Too big — step down to a lower DPI (larger index)
      lowIdx = midIdx + 1;
    }
  }

  // Integer midpoint DPI refinement between winning rung and lowest failing rung
  const refinedStartBest = bestFitting as SolverCandidate<TPayload> | null;
  const refinedStartFailDpi = lowestFailDpi as number | null;
  if (
    refineMidpointSteps > 0 &&
    refinedStartBest !== null &&
    refinedStartFailDpi !== null &&
    refinedStartFailDpi - refinedStartBest.dpi >= 2 &&
    refinedStartBest.bytes < targetBytes * 0.97
  ) {
    let fitDpi = refinedStartBest.dpi;
    let fitBytes = refinedStartBest.bytes;
    let failDpi = refinedStartFailDpi;
    for (let step = 0; step < refineMidpointSteps; step++) {
      if (failDpi - fitDpi < 2 || fitBytes >= targetBytes * 0.985) break;
      const midDpi = Math.floor((fitDpi + failDpi) / 2);
      if (midDpi <= fitDpi || midDpi >= failDpi) break;
      const res = await probe(midDpi);
      if (!res.aborted && res.bytes <= targetBytes) {
        fitDpi = midDpi;
        fitBytes = res.bytes;
      } else {
        failDpi = midDpi;
      }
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
  const { targetBytes, pageCount, priority, codecLabel, minCleanQuality, encode, onPass } = options;
  const profile = getCompressionProfile(priority);
  const { dpiTiers, absoluteMinQuality, maxQuality } = profile;
  const cleanMinQuality =
    minCleanQuality !== undefined
      ? Math.max(profile.cleanMinQuality, Math.min(maxQuality - 0.05, minCleanQuality))
      : profile.cleanMinQuality;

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
    for (let iter = 0; iter < 6; iter++) {
      const midQ = (lowQ + highQ) / 2;
      if (Math.abs(highQ - lowQ) < 0.015) break;
      const res = await probe(lowestDpi, midQ);
      if (res.bytes <= targetBytes) {
        lowQ = res.quality;
        if (res.bytes >= targetBytes * 0.985) break;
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
    // If maxQuality fits comfortably with budget headroom, probe intermediate DPI above chosenDpi
    if (selectedTierIdx > 0 && highProbe.bytes < targetBytes * 0.92 && passes.length <= 10) {
      const nextUpperDpi = dpiTiers[selectedTierIdx - 1];
      const midDpi = Math.round((chosenDpi + nextUpperDpi) / 2);
      if (midDpi > chosenDpi && midDpi < nextUpperDpi) {
        const midLow = await probe(midDpi, cleanMinQuality);
        if (midLow.bytes <= targetBytes) {
          let lo = cleanMinQuality;
          let hi = maxQuality;
          for (let iter = 0; iter < 4 && passes.length < 13; iter++) {
            if (hi - lo < 0.02) break;
            const midQ = (lo + hi) / 2;
            const res = await probe(midDpi, midQ);
            if (res.bytes <= targetBytes) {
              lo = res.quality;
              if (res.bytes >= targetBytes * 0.985) break;
            } else {
              hi = res.quality;
            }
          }
        }
      }
    }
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
    for (let iter = 0; iter < 7 && passes.length < 14; iter++) {
      if (highQ - lowQ < 0.015) break;
      const midQ = (lowQ + highQ) / 2;
      const res = await probe(chosenDpi, midQ);
      if (res.bytes <= targetBytes) {
        lowQ = res.quality;
        if (res.bytes >= targetBytes * 0.988) break;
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

/**
 * Selects crisp display preview DPI and JPEG quality by page count so both original
 * document previews and vector-preserved previews remain sharp on HiDPI displays.
 */
export function getInspectPreviewConfig(pageCount: number): {
  dpi: number;
  jpegQuality: number;
} {
  if (pageCount > 36) {
    return { dpi: 112, jpegQuality: 0.88 };
  }
  if (pageCount > 8) {
    return { dpi: 136, jpegQuality: 0.9 };
  }
  return { dpi: 160, jpegQuality: 0.92 };
}
