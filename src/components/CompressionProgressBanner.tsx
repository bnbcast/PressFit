import { useEffect, useState } from 'react';
import {
  ArrowRight,
  Check,
  Info,
  Loader2,
  RefreshCw,
} from 'lucide-react';
import type { CompressionSettings, PdfQueueItem } from '../types/pdf';
import {
  clampProgressPercent,
  formatElapsedSeconds,
  getStageIndex,
  isResultStaleForSettings,
  PROGRESS_STAGES,
} from '../utils/compressionProgress';
import { formatBytes } from '../utils/formatters';

interface CompressionProgressBannerProps {
  item: PdfQueueItem;
  settings: CompressionSettings;
  targetLabel: string;
  canCompress: boolean;
  onCompressActive: () => void;
}

const COLOR_MODE_LABELS: Record<CompressionSettings['colorMode'], string> = {
  auto: 'Auto',
  color: 'Color',
  grayscale: 'Gray',
  'crisp-bw': 'Crisp B&W',
};

export function CompressionProgressBanner({
  item,
  settings,
  targetLabel,
  canCompress,
  onCompressActive,
}: CompressionProgressBannerProps) {
  const isCompressing = item.status === 'compressing';
  const isReady = item.status === 'ready' && !item.result;
  const isStale =
    item.status === 'done' && isResultStaleForSettings(item.result, settings);

  const [elapsedMs, setElapsedMs] = useState(0);

  useEffect(() => {
    if (!isCompressing) {
      setElapsedMs(0);
      return;
    }
    const startedAt = item.progressState?.startedAt ?? Date.now();
    setElapsedMs(Math.max(0, Date.now() - startedAt));
    const timer = window.setInterval(() => {
      setElapsedMs(Math.max(0, Date.now() - startedAt));
    }, 200);
    return () => window.clearInterval(timer);
  }, [isCompressing, item.progressState?.startedAt]);

  if (isCompressing) {
    const percent = Math.max(
      4,
      clampProgressPercent(item.progressState?.ratio ?? item.progressRatio ?? 0.06)
    );
    const activeStage = item.progressState?.stage ?? 'inspect';
    const activeStageIdx = getStageIndex(activeStage);
    const message =
      item.progressState?.message ?? item.progressMessage ?? 'Preparing pages…';
    const bestFitBytes = item.progressState?.bestFitBytes;

    return (
      <div
        data-testid="compression-progress-banner"
        aria-live="polite"
        className="rounded-xl border border-[#BFDBFE] bg-white px-5 py-4"
      >
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex items-center gap-2.5">
            <Loader2
              className="h-4 w-4 shrink-0 animate-spin text-[#1D4ED8]"
              aria-hidden="true"
            />
            <span className="font-display text-sm font-semibold text-[#111827]">
              Building compressed PDF (≤ {targetLabel})
            </span>
          </div>

          <div className="flex items-center gap-3 font-mono text-xs tabular-nums">
            <span className="text-[#6B7280]">{formatElapsedSeconds(elapsedMs)}</span>
            <span aria-hidden="true" className="text-[#D0D5DD]">
              ·
            </span>
            <span className="font-semibold text-[#1D4ED8]">{percent}%</span>
          </div>
        </div>

        {/* Determinate Progress Track */}
        <div
          role="progressbar"
          aria-label="PDF compression progress"
          aria-valuemin={0}
          aria-valuemax={100}
          aria-valuenow={percent}
          aria-valuetext={`${percent}% — ${message}`}
          className="mt-3 h-2.5 w-full overflow-hidden rounded-full bg-[#E4E7EC]"
        >
          <div
            className="h-full rounded-full bg-[#1D4ED8] transition-all duration-200 ease-out"
            style={{ width: `${percent}%` }}
          />
        </div>

        {/* 4-Stage Milestone Stepper */}
        <ol className="mt-3.5 grid grid-cols-2 gap-2 sm:grid-cols-4">
          {PROGRESS_STAGES.map((stage, idx) => {
            const isDone = idx < activeStageIdx;
            const isCurrent = idx === activeStageIdx;
            return (
              <li
                key={stage.id}
                className={`flex items-center gap-2 rounded-lg border px-2.5 py-1.5 text-xs transition-colors ${
                  isCurrent
                    ? 'border-[#BFDBFE] bg-[#EFF6FF] font-medium text-[#1E3A8A]'
                    : isDone
                    ? 'border-[#ECEEF2] bg-[#F9FAFB] text-[#15803D]'
                    : 'border-[#ECEEF2] bg-white text-[#9CA3AF]'
                }`}
              >
                <span
                  className={`flex h-4 w-4 shrink-0 items-center justify-center rounded-full font-mono text-[10px] ${
                    isCurrent
                      ? 'bg-[#1D4ED8] text-white'
                      : isDone
                      ? 'bg-[#16A34A] text-white'
                      : 'bg-[#E4E7EC] text-[#6B7280]'
                  }`}
                >
                  {isDone ? (
                    <Check className="h-2.5 w-2.5" aria-hidden="true" />
                  ) : (
                    idx + 1
                  )}
                </span>
                <span className="truncate">{stage.label}</span>
              </li>
            );
          })}
        </ol>

        {/* Live status message & reassurance */}
        <div className="mt-3 flex flex-wrap items-center justify-between gap-2 text-xs">
          <span className="font-mono text-[#374151] tabular-nums">{message}</span>
          <span className="text-[#6B7280]">
            {bestFitBytes !== undefined
              ? `Best fit so far: ${formatBytes(bestFitBytes)} · Local browser processing`
              : 'Processing locally in your browser · Keep this tab open'}
          </span>
        </div>
      </div>
    );
  }

  if (isReady) {
    return (
      <div
        data-testid="output-not-ready-banner"
        role="status"
        className="flex flex-col gap-3 rounded-2xl border border-[#D0D5DD] bg-white px-3.5 py-3 sm:flex-row sm:items-center sm:justify-between sm:px-5 sm:py-3.5"
      >
        <div className="flex min-w-0 items-start gap-2.5">
          <Info
            className="mt-0.5 h-4 w-4 shrink-0 text-[#1D4ED8]"
            aria-hidden="true"
          />
          <div className="text-xs leading-relaxed">
            <span className="font-semibold text-[#111827]">
              Output PDF not generated yet.
            </span>{' '}
            <span className="text-[#4B5563]">
              You are previewing the original {formatBytes(item.originalSize)} scan (
              {item.pageCount} {item.pageCount === 1 ? 'page' : 'pages'}). Run
              compression to fit it under {targetLabel} and unlock Download PDF.
            </span>
          </div>
        </div>

        <button
          type="button"
          disabled={!canCompress}
          onClick={onCompressActive}
          className="inline-flex min-h-[38px] w-full shrink-0 items-center justify-center gap-1.5 rounded-xl bg-[#1D4ED8] px-3.5 py-1.5 text-xs font-semibold text-white transition-colors hover:bg-[#1E40AF] disabled:cursor-not-allowed disabled:bg-[#CBD5E1] disabled:text-[#64748B] whitespace-nowrap sm:min-h-[36px] sm:w-auto focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#1D4ED8]"
        >
          <span>Compress to {targetLabel}</span>
          <ArrowRight className="h-3.5 w-3.5" aria-hidden="true" />
        </button>
      </div>
    );
  }

  if (isStale && item.result) {
    return (
      <div
        data-testid="stale-settings-banner"
        role="status"
        className="flex flex-col gap-3 rounded-2xl border border-[#FDE68A] bg-[#FFFBEB] px-3.5 py-3 sm:flex-row sm:items-center sm:justify-between sm:px-5"
      >
        <div className="flex min-w-0 items-start gap-2.5 text-xs leading-relaxed text-[#92400E]">
          <RefreshCw
            className="mt-0.5 h-4 w-4 shrink-0 text-[#D97706]"
            aria-hidden="true"
          />
          <div>
            <span className="font-semibold text-[#78350F]">
              Settings updated ({targetLabel} · {COLOR_MODE_LABELS[settings.colorMode]}).
            </span>{' '}
            <span>
              The current downloadable output still uses your previous target (
              {formatBytes(item.result.targetBytes)}). Re-compress to generate an updated
              PDF.
            </span>
          </div>
        </div>

        <button
          type="button"
          disabled={!canCompress}
          onClick={onCompressActive}
          className="inline-flex min-h-[38px] w-full shrink-0 items-center justify-center gap-1.5 rounded-xl bg-[#111827] px-3.5 py-1.5 text-xs font-semibold text-white transition-colors hover:bg-[#1D4ED8] disabled:cursor-not-allowed disabled:opacity-50 whitespace-nowrap sm:min-h-[34px] sm:w-auto focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#1D4ED8]"
        >
          <RefreshCw className="h-3.5 w-3.5" aria-hidden="true" />
          <span>Re-compress to {targetLabel}</span>
        </button>
      </div>
    );
  }

  return null;
}
