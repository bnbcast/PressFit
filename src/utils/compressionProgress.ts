import type {
  CompressedResult,
  CompressionSettings,
  CompressionStage,
  PdfQueueItem,
} from '../types/pdf';
import { validateTargetSize } from './formatters';

export interface ProgressStageMeta {
  id: CompressionStage;
  label: string;
  detail: string;
}

export const PROGRESS_STAGES: ReadonlyArray<ProgressStageMeta> = [
  { id: 'inspect', label: 'Inspect', detail: 'Reading PDF structure & dimensions' },
  { id: 'render', label: 'Render', detail: 'Rasterizing pages at candidate DPI' },
  { id: 'solve', label: 'Fit Size', detail: 'Searching highest readable DPI under target' },
  { id: 'finalize', label: 'Finalize', detail: 'Assembling output PDF & previews' },
];

export function getStageIndex(stage: CompressionStage): number {
  const idx = PROGRESS_STAGES.findIndex((s) => s.id === stage);
  return idx >= 0 ? idx : 0;
}

export function clampProgressPercent(ratio: number | undefined): number {
  if (typeof ratio !== 'number' || !Number.isFinite(ratio)) return 0;
  return Math.max(0, Math.min(100, Math.round(ratio * 100)));
}

export function formatElapsedSeconds(ms: number): string {
  const safe = Math.max(0, ms);
  return `${(safe / 1000).toFixed(1)}s`;
}

/**
 * Returns true if the user edited target size, scan color profile, or priority
 * after the current compressed output was generated, so the UI can warn them
 * that the downloadable file still reflects the previous settings.
 */
export function isResultStaleForSettings(
  result: Pick<CompressedResult, 'targetBytes' | 'colorMode' | 'priority'> | undefined,
  settings: CompressionSettings
): boolean {
  if (!result) return false;
  const check = validateTargetSize(settings.targetValue, settings.targetUnit);
  if (!check.valid) return true;
  return (
    Math.abs(result.targetBytes - check.targetBytes) > 1 ||
    result.colorMode !== settings.colorMode ||
    result.priority !== settings.priority
  );
}

export interface BatchProgressSummary {
  totalCount: number;
  completedCount: number;
  compressingCount: number;
  percent: number;
  activeItemName: string | null;
  activeMessage: string | null;
}

export function computeBatchProgress(
  items: ReadonlyArray<
    Pick<PdfQueueItem, 'name' | 'status' | 'progressRatio' | 'progressMessage'>
  >
): BatchProgressSummary {
  const totalCount = items.length;
  if (totalCount === 0) {
    return {
      totalCount: 0,
      completedCount: 0,
      compressingCount: 0,
      percent: 0,
      activeItemName: null,
      activeMessage: null,
    };
  }

  let completedCount = 0;
  let compressingCount = 0;
  let ratioSum = 0;
  let activeItemName: string | null = null;
  let activeMessage: string | null = null;

  for (const item of items) {
    if (item.status === 'done') {
      completedCount++;
      ratioSum += 1;
    } else if (item.status === 'compressing') {
      compressingCount++;
      ratioSum += Math.max(0.05, Math.min(0.98, item.progressRatio ?? 0.1));
      if (!activeItemName) {
        activeItemName = item.name;
        activeMessage = item.progressMessage ?? 'Compressing…';
      }
    }
  }

  return {
    totalCount,
    completedCount,
    compressingCount,
    percent: Math.max(0, Math.min(100, Math.round((ratioSum / totalCount) * 100))),
    activeItemName,
    activeMessage,
  };
}
