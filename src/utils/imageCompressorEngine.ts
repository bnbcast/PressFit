import {
  assembleIndexedPng,
  buildIndexedScanlines,
  detectImageFormat,
  getLossyQualityBounds,
  getScaleLadder,
  hasTransparentPixels,
  quantizeRgbaMedianCut,
  resolveOutputFormat,
  type ImageCompressionResult,
  type ImageCompressionSettings,
  type ImageFormatKind,
  type ImageQueueItem,
  type ImageSolverPass,
} from './imageCompressorCore';
import { formatBytes } from './formatters';

function bytesToDataUrl(bytes: Uint8Array, mimeType: string): Promise<string> {
  return new Promise((resolve, reject) => {
    const safeCopy = new Uint8Array(bytes.byteLength);
    safeCopy.set(bytes);
    const blob = new Blob([safeCopy], { type: mimeType });
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result));
    reader.onerror = () => reject(reader.error ?? new Error('Failed to create preview data URL.'));
    reader.readAsDataURL(blob);
  });
}

function loadBitmapOrImage(
  bytes: Uint8Array,
  mimeType: string
): Promise<{
  width: number;
  height: number;
  drawToCanvas: (ctx: CanvasRenderingContext2D, w: number, h: number) => void;
  dispose: () => void;
}> {
  return new Promise((resolve, reject) => {
    const safeCopy = new Uint8Array(bytes.byteLength);
    safeCopy.set(bytes);
    const blob = new Blob([safeCopy], { type: mimeType });
    const objectUrl = URL.createObjectURL(blob);
    const img = new Image();
    img.decoding = 'async';
    img.onload = () => {
      const width = img.naturalWidth || img.width;
      const height = img.naturalHeight || img.height;
      resolve({
        width,
        height,
        drawToCanvas: (ctx, w, h) => ctx.drawImage(img, 0, 0, w, h),
        dispose: () => URL.revokeObjectURL(objectUrl),
      });
    };
    img.onerror = () => {
      URL.revokeObjectURL(objectUrl);
      reject(new Error('Could not decode this image file in the browser.'));
    };
    img.src = objectUrl;
  });
}

function renderScaledCanvas(
  source: CanvasImageSource | { drawToCanvas: (ctx: CanvasRenderingContext2D, w: number, h: number) => void },
  srcW: number,
  srcH: number,
  targetW: number,
  targetH: number,
  flattenToWhite: boolean
): HTMLCanvasElement {
  const isCustom = typeof source === 'object' && source !== null && 'drawToCanvas' in source;

  // Multi-step progressive downscaling preserves crisp edges & small text when reducing > 40%
  let curW = srcW;
  let curH = srcH;
  let currentCanvas: HTMLCanvasElement | null = null;

  const drawStep = (w: number, h: number, useWhiteBg: boolean) => {
    const c = document.createElement('canvas');
    c.width = w;
    c.height = h;
    const ctx = c.getContext('2d');
    if (!ctx) throw new Error('Canvas 2D context is unavailable.');
    ctx.imageSmoothingEnabled = true;
    ctx.imageSmoothingQuality = 'high';
    if (useWhiteBg) {
      ctx.fillStyle = '#FFFFFF';
      ctx.fillRect(0, 0, w, h);
    }
    if (currentCanvas) {
      ctx.drawImage(currentCanvas, 0, 0, w, h);
    } else if (isCustom) {
      source.drawToCanvas(ctx, w, h);
    } else {
      ctx.drawImage(source as CanvasImageSource, 0, 0, w, h);
    }
    return c;
  };

  while (curW * 0.55 > targetW && curH * 0.55 > targetH) {
    curW = Math.max(targetW, Math.round(curW * 0.5));
    curH = Math.max(targetH, Math.round(curH * 0.5));
    currentCanvas = drawStep(curW, curH, flattenToWhite);
  }

  return drawStep(targetW, targetH, flattenToWhite);
}

function encodeCanvasToBytes(
  canvas: HTMLCanvasElement,
  mimeType: string,
  quality?: number
): Promise<Uint8Array> {
  return new Promise((resolve, reject) => {
    canvas.toBlob(
      async (blob) => {
        if (!blob) {
          reject(new Error(`Browser failed to encode ${mimeType}.`));
          return;
        }
        try {
          const buf = await blob.arrayBuffer();
          resolve(new Uint8Array(buf));
        } catch (err) {
          reject(err);
        }
      },
      mimeType,
      quality
    );
  });
}

async function deflateZlib(input: Uint8Array): Promise<Uint8Array | null> {
  if (typeof CompressionStream === 'undefined') return null;
  try {
    const cs = new CompressionStream('deflate');
    const writer = cs.writable.getWriter();
    const copy = new Uint8Array(input.byteLength);
    copy.set(input);
    const writePromise = writer.write(copy).then(() => writer.close());
    const resp = new Response(cs.readable);
    const [arrayBuf] = await Promise.all([resp.arrayBuffer(), writePromise]);
    return new Uint8Array(arrayBuf);
  } catch {
    return null;
  }
}

async function encodeIndexedPngFromCanvas(
  canvas: HTMLCanvasElement,
  maxColors: number,
  includeAlpha: boolean,
  dither: boolean
): Promise<Uint8Array | null> {
  const ctx = canvas.getContext('2d', { willReadFrequently: true });
  if (!ctx) return null;
  const imgData = ctx.getImageData(0, 0, canvas.width, canvas.height);
  const { palette, indexed, colorCount } = quantizeRgbaMedianCut(
    imgData.data,
    canvas.width,
    canvas.height,
    maxColors,
    { dither }
  );
  const scanlines = buildIndexedScanlines(canvas.width, canvas.height, indexed);
  const compressed = await deflateZlib(scanlines);
  if (!compressed) return null;
  return assembleIndexedPng(
    canvas.width,
    canvas.height,
    palette,
    indexed,
    colorCount,
    compressed,
    includeAlpha
  );
}

/**
 * Inspects an uploaded raster image file and returns a ready queue item with preview & metadata.
 */
export async function inspectImageFile(file: File): Promise<ImageQueueItem> {
  const buffer = await file.arrayBuffer();
  const bytes = new Uint8Array(buffer);
  const format = detectImageFormat(file.name, file.type);
  const resolved = resolveOutputFormat(format, 'same');
  const loaded = await loadBitmapOrImage(bytes, file.type || resolved.mimeType);

  let hasAlpha = false;
  let originalDataUrl = '';
  try {
    // Sample alpha cheaply on PNG/WebP (JPEG never has alpha)
    if (format === 'png' || format === 'webp') {
      const sampleScale = Math.min(1, 320 / Math.max(loaded.width, loaded.height, 1));
      const sw = Math.max(1, Math.round(loaded.width * sampleScale));
      const sh = Math.max(1, Math.round(loaded.height * sampleScale));
      const c = document.createElement('canvas');
      c.width = sw;
      c.height = sh;
      const ctx = c.getContext('2d', { willReadFrequently: true });
      if (ctx) {
        loaded.drawToCanvas(ctx, sw, sh);
        hasAlpha = hasTransparentPixels(ctx.getImageData(0, 0, sw, sh).data);
      }
    }
    originalDataUrl = await bytesToDataUrl(bytes, file.type || resolved.mimeType);
  } finally {
    loaded.dispose();
  }

  return {
    id: `img-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`,
    name: file.name,
    originalBytes: bytes,
    originalSize: bytes.byteLength,
    originalFormat: format,
    originalMimeType: file.type || resolved.mimeType,
    originalWidth: loaded.width,
    originalHeight: loaded.height,
    originalDataUrl,
    hasAlpha,
    status: 'ready',
  };
}

interface Candidate {
  bytes: Uint8Array;
  width: number;
  height: number;
  scale: number;
  quality?: number;
  colors?: number;
  strategy: string;
}

/**
 * Compresses a JPG, JPEG, PNG, or WebP image into the target format (default: same type)
 * strictly under `targetBytes` while preserving full color and maximizing visual quality.
 */
export async function compressImageToTargetSize(params: {
  item: ImageQueueItem;
  targetBytes: number;
  settings: ImageCompressionSettings;
  onProgress?: (message: string) => void;
}): Promise<ImageCompressionResult> {
  const { item, targetBytes, settings, onProgress } = params;
  const startedAt = performance.now();
  const target = resolveOutputFormat(item.originalFormat, settings.outputFormat);
  const passes: ImageSolverPass[] = [];
  let passCounter = 0;

  const isSameMime =
    (item.originalFormat === 'jpg' || item.originalFormat === 'jpeg') &&
    (target.format === 'jpg' || target.format === 'jpeg')
      ? true
      : item.originalFormat === target.format;

  const alphaFlattenedToWhite =
    item.hasAlpha && (target.format === 'jpg' || target.format === 'jpeg');

  // If already in the exact desired format family AND strictly within the byte budget, preserve untouched!
  if (isSameMime && item.originalSize <= targetBytes) {
    const dataUrl = await bytesToDataUrl(item.originalBytes, target.mimeType);
    passes.push({
      pass: 1,
      width: item.originalWidth,
      height: item.originalHeight,
      scale: 1,
      bytes: item.originalSize,
      fits: true,
      strategy: 'Original preserved (already under target)',
    });
    return {
      bytes: item.originalBytes,
      byteLength: item.originalSize,
      targetBytes,
      hitTarget: true,
      originalWidth: item.originalWidth,
      originalHeight: item.originalHeight,
      width: item.originalWidth,
      height: item.originalHeight,
      scale: 1,
      outputFormat: target.format,
      mimeType: target.mimeType,
      ext: target.ext,
      strategy: 'Original kept (already under target)',
      hasAlpha: item.hasAlpha,
      alphaFlattenedToWhite: false,
      passes,
      durationMs: Math.round(performance.now() - startedAt),
      dataUrl,
      note: `Already ${formatBytes(item.originalSize)} (under ${formatBytes(targetBytes)}) — kept original bytes with zero quality loss.`,
    };
  }

  onProgress?.(`Decoding ${item.originalWidth}×${item.originalHeight} color image…`);
  const loaded = await loadBitmapOrImage(item.originalBytes, item.originalMimeType);

  const yieldTick = () => new Promise<void>((r) => window.setTimeout(r, 0));

  const tracker: { bestFit: Candidate | null; smallestOverall: Candidate | null } = {
    bestFit: null,
    smallestOverall: null,
  };

  const recordCandidate = (c: Candidate): boolean => {
    passCounter++;
    const fits = c.bytes.byteLength <= targetBytes;
    passes.push({
      pass: passCounter,
      width: c.width,
      height: c.height,
      scale: c.scale,
      quality: c.quality,
      colors: c.colors,
      bytes: c.bytes.byteLength,
      fits,
      strategy: c.strategy,
    });
    if (
      !tracker.smallestOverall ||
      c.bytes.byteLength < tracker.smallestOverall.bytes.byteLength
    ) {
      tracker.smallestOverall = c;
    }
    if (fits) {
      if (!tracker.bestFit) {
        tracker.bestFit = c;
      } else {
        // Prefer larger pixel area first; tie-break by higher quality / more colors / larger byte fill
        const bestArea = tracker.bestFit.width * tracker.bestFit.height;
        const cArea = c.width * c.height;
        if (cArea > bestArea) {
          tracker.bestFit = c;
        } else if (cArea === bestArea) {
          const bestScore =
            (tracker.bestFit.quality ?? 0) * 1000 + (tracker.bestFit.colors ?? 0);
          const cScore = (c.quality ?? 0) * 1000 + (c.colors ?? 0);
          if (
            cScore > bestScore ||
            (cScore === bestScore &&
              c.bytes.byteLength > tracker.bestFit.bytes.byteLength)
          ) {
            tracker.bestFit = c;
          }
        }
      }
    }
    return fits;
  };

  try {
    if (target.format === 'png') {
      // PNG pipeline: 1) lossless truecolor at full res, 2) indexed color (256→64) at full res,
      // 3) progressive high-quality scale steps with indexed color.
      const fullCanvas = renderScaledCanvas(
        loaded,
        loaded.width,
        loaded.height,
        loaded.width,
        loaded.height,
        false
      );

      onProgress?.('Testing lossless full-color PNG…');
      const losslessFull = await encodeCanvasToBytes(fullCanvas, 'image/png');
      const losslessFits = recordCandidate({
        bytes: losslessFull,
        width: loaded.width,
        height: loaded.height,
        scale: 1,
        strategy: 'Lossless truecolor PNG · full resolution',
      });

      if (!losslessFits) {
        const useDither = settings.qualityMode !== 'max-sharpness';
        const fullPaletteLadder =
          settings.qualityMode === 'high-quality-color'
            ? [256, 192, 128]
            : settings.qualityMode === 'max-sharpness'
            ? [256, 192]
            : [256, 160, 112, 80];

        for (const maxColors of fullPaletteLadder) {
          onProgress?.(`Optimizing full-resolution ${maxColors}-color PNG…`);
          await yieldTick();
          const quantized = await encodeIndexedPngFromCanvas(
            fullCanvas,
            maxColors,
            item.hasAlpha,
            useDither
          );
          if (!quantized) break;
          const fits = recordCandidate({
            bytes: quantized,
            width: loaded.width,
            height: loaded.height,
            scale: 1,
            colors: maxColors,
            strategy: `Smart ${maxColors}-color PNG · full resolution`,
          });
          if (fits) break;
        }
      }

      if (!tracker.bestFit) {
        const scales = getScaleLadder();
        const scaledPaletteLadder = [256, 192, 128, 96, 64];
        const useDither = settings.qualityMode !== 'max-sharpness';

        for (const scale of scales) {
          const w = Math.max(64, Math.round(loaded.width * scale));
          const h = Math.max(64, Math.round(loaded.height * scale));
          if (w === loaded.width && h === loaded.height) continue;

          onProgress?.(`Scaling PNG to ${w}×${h} (${Math.round(scale * 100)}%)…`);
          await yieldTick();
          const scaledCanvas = renderScaledCanvas(loaded, loaded.width, loaded.height, w, h, false);

          // Always check lossless at this scale first in case the image is very clean
          const losslessScaled = await encodeCanvasToBytes(scaledCanvas, 'image/png');
          if (
            recordCandidate({
              bytes: losslessScaled,
              width: w,
              height: h,
              scale,
              strategy: `Lossless truecolor PNG · ${Math.round(scale * 100)}% scale`,
            })
          ) {
            break;
          }

          let hitAtScale = false;
          for (const maxColors of scaledPaletteLadder) {
            await yieldTick();
            const qPng = await encodeIndexedPngFromCanvas(
              scaledCanvas,
              maxColors,
              item.hasAlpha,
              useDither
            );
            if (!qPng) break;
            if (
              recordCandidate({
                bytes: qPng,
                width: w,
                height: h,
                scale,
                colors: maxColors,
                strategy: `Smart ${maxColors}-color PNG · ${Math.round(scale * 100)}% scale`,
              })
            ) {
              hitAtScale = true;
              break;
            }
          }
          if (hitAtScale) break;
        }
      }

      // Emergency ultra-compact fallback so even tiny targets hit
      if (!tracker.bestFit) {
        for (const scale of [0.12, 0.09, 0.06]) {
          const w = Math.max(32, Math.round(loaded.width * scale));
          const h = Math.max(32, Math.round(loaded.height * scale));
          const scaledCanvas = renderScaledCanvas(loaded, loaded.width, loaded.height, w, h, false);
          const qPng = await encodeIndexedPngFromCanvas(scaledCanvas, 32, item.hasAlpha, false);
          if (qPng) {
            if (
              recordCandidate({
                bytes: qPng,
                width: w,
                height: h,
                scale,
                colors: 32,
                strategy: `Compact 32-color PNG · ${Math.round(scale * 100)}% scale`,
              })
            ) {
              break;
            }
          }
        }
      }
    } else {
      // Lossy color pipeline (JPG / JPEG / WebP):
      // 1) Binary search quality at FULL resolution first (highest perceptual color fidelity)
      // 2) Only step down scale gently when quality would dip below the mode's high-quality floor
      const bounds = getLossyQualityBounds(settings.qualityMode);
      const formatLabel: string = target.label;

      const binarySearchQuality = async (
        canvas: HTMLCanvasElement,
        width: number,
        height: number,
        scale: number,
        qLowInit: number,
        qHighInit: number
      ): Promise<Candidate | null> => {
        // Test max quality first — short-circuits immediately when already under target
        const highBytes = await encodeCanvasToBytes(canvas, target.mimeType, qHighInit);
        const highCand: Candidate = {
          bytes: highBytes,
          width,
          height,
          scale,
          quality: Math.round(qHighInit * 100),
          strategy: `${formatLabel} Q${Math.round(qHighInit * 100)} · ${
            scale === 1 ? 'full resolution' : `${Math.round(scale * 100)}% scale`
          }`,
        };
        if (recordCandidate(highCand)) {
          return highCand;
        }

        // Test floor quality — skip binary search cleanly if even floor exceeds target
        const lowBytes = await encodeCanvasToBytes(canvas, target.mimeType, qLowInit);
        const lowCand: Candidate = {
          bytes: lowBytes,
          width,
          height,
          scale,
          quality: Math.round(qLowInit * 100),
          strategy: `${formatLabel} Q${Math.round(qLowInit * 100)} · ${
            scale === 1 ? 'full resolution' : `${Math.round(scale * 100)}% scale`
          }`,
        };
        if (!recordCandidate(lowCand)) {
          return null;
        }

        let lo = qLowInit;
        let hi = qHighInit;
        let bestLocal: Candidate = lowCand;

        for (let iter = 0; iter < 5; iter++) {
          if (hi - lo < 0.025) break;
          const mid = Math.round(((lo + hi) / 2) * 100) / 100;
          await yieldTick();
          const midBytes = await encodeCanvasToBytes(canvas, target.mimeType, mid);
          const midCand: Candidate = {
            bytes: midBytes,
            width,
            height,
            scale,
            quality: Math.round(mid * 100),
            strategy: `${formatLabel} Q${Math.round(mid * 100)} · ${
              scale === 1 ? 'full resolution' : `${Math.round(scale * 100)}% scale`
            }`,
          };
          if (recordCandidate(midCand)) {
            bestLocal = midCand;
            lo = mid;
          } else {
            hi = mid;
          }
        }
        return bestLocal;
      };

      const fullCanvas = renderScaledCanvas(
        loaded,
        loaded.width,
        loaded.height,
        loaded.width,
        loaded.height,
        alphaFlattenedToWhite
      );

      onProgress?.(`Finding highest ${formatLabel} quality at full resolution…`);
      await binarySearchQuality(
        fullCanvas,
        loaded.width,
        loaded.height,
        1,
        bounds.fullResMinQuality,
        bounds.maxQuality
      );

      if (!tracker.bestFit) {
        const scales = getScaleLadder();
        for (const scale of scales) {
          const w = Math.max(64, Math.round(loaded.width * scale));
          const h = Math.max(64, Math.round(loaded.height * scale));
          if (w === loaded.width && h === loaded.height) continue;
          onProgress?.(`Tuning ${formatLabel} color quality at ${w}×${h} (${Math.round(scale * 100)}%)…`);
          await yieldTick();
          const scaledCanvas = renderScaledCanvas(
            loaded,
            loaded.width,
            loaded.height,
            w,
            h,
            alphaFlattenedToWhite
          );
          const found = await binarySearchQuality(
            scaledCanvas,
            w,
            h,
            scale,
            bounds.scaledMinQuality,
            Math.min(0.95, bounds.maxQuality)
          );
          if (found) break;
        }
      }

      // Emergency fallback for very tiny budgets on huge high-detail photos
      if (!tracker.bestFit) {
        for (const scale of [0.22, 0.16, 0.12, 0.08]) {
          const w = Math.max(48, Math.round(loaded.width * scale));
          const h = Math.max(48, Math.round(loaded.height * scale));
          const scaledCanvas = renderScaledCanvas(
            loaded,
            loaded.width,
            loaded.height,
            w,
            h,
            alphaFlattenedToWhite
          );
          const found = await binarySearchQuality(
            scaledCanvas,
            w,
            h,
            scale,
            bounds.emergencyMinQuality,
            bounds.scaledMinQuality
          );
          if (found) break;
        }
      }
    }
  } finally {
    loaded.dispose();
  }

  const chosen = tracker.bestFit ?? tracker.smallestOverall;
  if (!chosen) {
    throw new Error('Could not generate a compressed image output.');
  }

  const dataUrl = await bytesToDataUrl(chosen.bytes, target.mimeType);
  const hitTarget = chosen.bytes.byteLength <= targetBytes;

  let note: string | undefined;
  if (alphaFlattenedToWhite) {
    note = `Transparency was filled with clean white because ${target.label} does not support alpha.`;
  } else if (!hitTarget) {
    note = `Closest achievable result is ${formatBytes(chosen.bytes.byteLength)} for this target size. Try a slightly larger target or switch format to JPG/WebP.`;
  } else if (target.format === 'png' && chosen.colors) {
    note = `Used smart ${chosen.colors}-color palette quantization to keep full crispness and color under ${formatBytes(targetBytes)} as a real PNG.`;
  }

  return {
    bytes: chosen.bytes,
    byteLength: chosen.bytes.byteLength,
    targetBytes,
    hitTarget,
    originalWidth: item.originalWidth,
    originalHeight: item.originalHeight,
    width: chosen.width,
    height: chosen.height,
    scale: chosen.scale,
    quality: chosen.quality,
    colors: chosen.colors,
    outputFormat: target.format as ImageFormatKind,
    mimeType: target.mimeType,
    ext: target.ext,
    strategy: chosen.strategy,
    hasAlpha: item.hasAlpha,
    alphaFlattenedToWhite,
    passes,
    durationMs: Math.round(performance.now() - startedAt),
    dataUrl,
    note,
  };
}
