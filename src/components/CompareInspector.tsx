import { useEffect, useRef, useState } from 'react';
import {
  AlertTriangle,
  CheckCircle2,
  ChevronLeft,
  ChevronRight,
  Download,
  FileText,
  Loader2,
  RotateCcw,
  Trash2,
} from 'lucide-react';
import type { CompressionSettings, InspectorMode, PdfQueueItem } from '../types/pdf';
import { clampProgressPercent } from '../utils/compressionProgress';
import { calculateReductionPercent, formatBytes } from '../utils/formatters';
import { renderSinglePdfPagePreviewDataUrl } from '../utils/pdfEngine';
import { CompressionProgressBanner } from './CompressionProgressBanner';

interface CompareInspectorProps {
  item: PdfQueueItem;
  settings: CompressionSettings;
  targetLabel: string;
  canCompress: boolean;
  onCompressActive: () => void;
  onDownload: (item: PdfQueueItem) => void;
  onRestoreOriginal?: (id: string) => void;
  onRemove: (id: string) => void;
  onRecompressCrispBw?: () => void;
}

function formatCompactTime(ts?: number): string | null {
  if (!ts) return null;
  try {
    const d = new Date(ts);
    const now = new Date();
    const sameDay =
      d.getFullYear() === now.getFullYear() &&
      d.getMonth() === now.getMonth() &&
      d.getDate() === now.getDate();
    if (sameDay) {
      return d.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });
    }
    return (
      d.toLocaleDateString([], { month: 'short', day: 'numeric' }) +
      ' ' +
      d.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })
    );
  } catch {
    return null;
  }
}

type ZoomLevel = 'fit' | '100' | '150';
type PageLayoutMode = 'all' | 'single';

interface ComparePageCardProps {
  pageIdx: number;
  pageCount: number;
  originalSrc?: string;
  compressedSrc?: string;
  item: PdfQueueItem;
  hasResult: boolean;
  isCompressing: boolean;
  progressPercent: number;
  targetLabel: string;
  viewMode: InspectorMode;
  imageWidthClass: string;
  splitPercent: number;
  onChangeSplitPercent: (pct: number) => void;
  includeCanonicalSliderId: boolean;
}

function ComparePageCard({
  pageIdx,
  pageCount,
  originalSrc,
  compressedSrc,
  item,
  hasResult,
  isCompressing,
  progressPercent,
  targetLabel,
  viewMode,
  imageWidthClass,
  splitPercent,
  onChangeSplitPercent,
  includeCanonicalSliderId,
}: ComparePageCardProps) {
  const splitBoxRef = useRef<HTMLDivElement | null>(null);
  const isDraggingRef = useRef(false);

  const updateSplitFromClientX = (clientX: number) => {
    const el = splitBoxRef.current;
    if (!el) return;
    const rect = el.getBoundingClientRect();
    if (rect.width <= 0) return;
    const pct = ((clientX - rect.left) / rect.width) * 100;
    onChangeSplitPercent(Math.min(96, Math.max(4, Math.round(pct))));
  };

  const handlePointerDown = (e: React.PointerEvent<HTMLDivElement>) => {
    isDraggingRef.current = true;
    e.currentTarget.setPointerCapture(e.pointerId);
    updateSplitFromClientX(e.clientX);
  };

  const handlePointerMove = (e: React.PointerEvent<HTMLDivElement>) => {
    if (!isDraggingRef.current) return;
    updateSplitFromClientX(e.clientX);
  };

  const handlePointerUp = () => {
    isDraggingRef.current = false;
  };

  const sliderId = includeCanonicalSliderId
    ? 'split-compare-slider'
    : `split-compare-slider-${pageIdx}`;

  if (!hasResult) {
    return (
      <div className="mx-auto flex flex-col items-center">
        <div className="mb-2 flex w-full max-w-[660px] items-center justify-between text-xs text-[#4B5563]">
          <span>
            {isCompressing
              ? `Page ${pageIdx + 1}${pageCount > 1 ? ` of ${pageCount}` : ''} · generating ≤ ${targetLabel} output (${progressPercent}%)`
              : `Original scan preview · Page ${pageIdx + 1}${pageCount > 1 ? ` / ${pageCount}` : ''}`}
          </span>
          <span className="font-mono tabular-nums">{formatBytes(item.originalSize)}</span>
        </div>
        <div
          className={`relative ${imageWidthClass} overflow-hidden rounded-md border border-[#D0D5DD] bg-white shadow-xs`}
        >
          {originalSrc && (
            <img
              src={originalSrc}
              alt={`Original scan page ${pageIdx + 1}`}
              loading={pageIdx < 2 ? 'eager' : 'lazy'}
              decoding="async"
              className={`block h-auto w-full select-none transition-opacity duration-200 ${
                isCompressing ? 'opacity-65' : 'opacity-100'
              }`}
              draggable={false}
            />
          )}
        </div>
      </div>
    );
  }

  if (viewMode === 'split') {
    return (
      <div className="mx-auto flex flex-col items-center gap-3">
        <div className="flex w-full max-w-[660px] flex-wrap items-center justify-between gap-1 text-[11px] text-[#4B5563] sm:text-xs">
          <span>
            Page {pageIdx + 1}
            {pageCount > 1 ? ` / ${pageCount}` : ''} · Original ({formatBytes(item.originalSize)})
          </span>
          <span className="font-mono text-[#16A34A] tabular-nums">
            Compressed ({formatBytes(item.result!.byteLength)})
          </span>
        </div>

        <div
          ref={splitBoxRef}
          onPointerDown={handlePointerDown}
          onPointerMove={handlePointerMove}
          onPointerUp={handlePointerUp}
          onPointerCancel={handlePointerUp}
          style={{ touchAction: 'none' }}
          className={`relative ${imageWidthClass} cursor-ew-resize select-none overflow-hidden rounded-md border border-[#D0D5DD] bg-white shadow-xs`}
        >
          <img
            src={compressedSrc}
            alt={`Compressed output page ${pageIdx + 1}`}
            loading={pageIdx < 2 ? 'eager' : 'lazy'}
            decoding="async"
            className="block h-auto w-full"
            draggable={false}
          />

          <img
            src={originalSrc}
            alt={`Original scan page ${pageIdx + 1}`}
            loading={pageIdx < 2 ? 'eager' : 'lazy'}
            decoding="async"
            className="pointer-events-none absolute inset-0 block h-full w-full object-cover"
            style={{
              clipPath: `inset(0 ${100 - splitPercent}% 0 0)`,
            }}
            draggable={false}
          />

          <div
            aria-hidden="true"
            className="pointer-events-none absolute inset-y-0 w-0.5 bg-[#1D4ED8]"
            style={{ left: `${splitPercent}%` }}
          >
            <div className="absolute top-1/2 -translate-x-1/2 -translate-y-1/2 rounded-full border-2 border-white bg-[#1D4ED8] px-1.5 py-2 text-[10px] font-semibold text-white shadow-sm">
              ⇆
            </div>
          </div>
        </div>

        <div className="flex w-full max-w-[660px] items-center gap-3">
          <label htmlFor={sliderId} className="text-xs text-[#4B5563] whitespace-nowrap">
            Compare divider
          </label>
          <input
            id={sliderId}
            type="range"
            min={4}
            max={96}
            value={splitPercent}
            onChange={(e) => onChangeSplitPercent(Number(e.target.value))}
            className="h-1.5 w-full cursor-pointer accent-[#1D4ED8]"
          />
          <span className="w-10 text-right font-mono text-xs text-[#6B7280] tabular-nums">
            {splitPercent}%
          </span>
        </div>
      </div>
    );
  }

  if (viewMode === 'side-by-side') {
    return (
      <div className="grid grid-cols-1 gap-4 lg:grid-cols-2">
        <div className="space-y-2">
          <div className="flex items-center justify-between text-xs text-[#4B5563]">
            <span className="font-medium text-[#111827]">
              Original scan · Page {pageIdx + 1}
            </span>
            <span className="font-mono tabular-nums">{formatBytes(item.originalSize)}</span>
          </div>
          <div className="overflow-hidden rounded-md border border-[#D0D5DD] bg-white shadow-xs">
            <img
              src={originalSrc}
              alt={`Original scan page ${pageIdx + 1}`}
              loading={pageIdx < 2 ? 'eager' : 'lazy'}
              decoding="async"
              className="block h-auto w-full"
              draggable={false}
            />
          </div>
        </div>

        <div className="space-y-2">
          <div className="flex items-center justify-between text-xs text-[#4B5563]">
            <span className="font-medium text-[#111827]">
              Compressed output · Page {pageIdx + 1}
            </span>
            <span className="font-mono text-[#16A34A] tabular-nums">
              {formatBytes(item.result!.byteLength)} · {item.result!.dpi} DPI
            </span>
          </div>
          <div className="overflow-hidden rounded-md border border-[#D0D5DD] bg-white shadow-xs">
            <img
              src={compressedSrc}
              alt={`Compressed output page ${pageIdx + 1}`}
              loading={pageIdx < 2 ? 'eager' : 'lazy'}
              decoding="async"
              className="block h-auto w-full"
              draggable={false}
            />
          </div>
        </div>
      </div>
    );
  }

  return (
    <div className="mx-auto flex flex-col items-center">
      <div className="mb-2 flex w-full max-w-[660px] items-center justify-between text-xs text-[#4B5563]">
        <span>Compressed output · Page {pageIdx + 1}</span>
        <span className="font-mono text-[#16A34A] tabular-nums">
          {formatBytes(item.result!.byteLength)} ·{' '}
          {item.result!.codec === 'vector-preserved'
            ? 'Vector ∞ DPI'
            : `${item.result!.dpi} DPI`}{' '}
          ·{' '}
          {item.result!.codec === 'sharpened-jpeg'
            ? `Q ${Math.round(item.result!.quality * 100)}%`
            : item.result!.codecLabel}
        </span>
      </div>
      <div
        className={`${imageWidthClass} overflow-hidden rounded-md border border-[#D0D5DD] bg-white shadow-xs`}
      >
        <img
          src={compressedSrc}
          alt={`Compressed output page ${pageIdx + 1}`}
          loading={pageIdx < 2 ? 'eager' : 'lazy'}
          decoding="async"
          className="block h-auto w-full"
          draggable={false}
        />
      </div>
    </div>
  );
}

export function CompareInspector({
  item,
  settings,
  targetLabel,
  canCompress,
  onCompressActive,
  onDownload,
  onRestoreOriginal,
  onRemove,
  onRecompressCrispBw,
}: CompareInspectorProps) {
  const [pageIndex, setPageIndex] = useState(0);
  const [pageLayout, setPageLayout] = useState<PageLayoutMode>('all');
  const [viewMode, setViewMode] = useState<InspectorMode>('split');
  const [zoom, setZoom] = useState<ZoomLevel>('fit');
  const [splitPercent, setSplitPercent] = useState(50);
  const pageCardRefs = useRef<Array<HTMLDivElement | null>>([]);
  const [visiblePageSet, setVisiblePageSet] = useState<Set<number>>(() => new Set([0]));
  const [hiResOriginalUrls, setHiResOriginalUrls] = useState<Record<number, string>>({});
  const [hiResCompressedUrls, setHiResCompressedUrls] = useState<Record<number, string>>({});
  const hiResCacheOrderRef = useRef<number[]>([]);

  const safePageIndex = Math.min(pageIndex, Math.max(0, item.pageCount - 1));
  const compressedSrc = item.result?.compressedPageDataUrls[safePageIndex];
  const isCompressing = item.status === 'compressing';
  const progressPercent = Math.max(
    4,
    clampProgressPercent(item.progressState?.ratio ?? item.progressRatio ?? 0.06)
  );
  const hasResult = Boolean(item.result && compressedSrc) && !isCompressing;
  const hiResTargetDpi = zoom === '150' ? 216 : 172;
  const resultByteKey = item.result?.byteLength ?? 0;

  // Reset cached high-res overlays when document or result changes
  useEffect(() => {
    setHiResOriginalUrls({});
    setHiResCompressedUrls({});
    hiResCacheOrderRef.current = [];
  }, [item.id, resultByteKey, hiResTargetDpi]);

  // Observe visible page cards so long PDFs render crisp Retina previews only for pages near view
  useEffect(() => {
    setVisiblePageSet(new Set([safePageIndex]));
    if (typeof IntersectionObserver === 'undefined') return;
    const observer = new IntersectionObserver(
      (entries) => {
        setVisiblePageSet((prev) => {
          const next = new Set(prev);
          let changed = false;
          for (const entry of entries) {
            const idxAttr = (entry.target as HTMLElement).dataset.pageIdx;
            const idx = idxAttr !== undefined ? Number(idxAttr) : NaN;
            if (!Number.isFinite(idx)) continue;
            if (entry.isIntersecting) {
              if (!next.has(idx)) {
                next.add(idx);
                changed = true;
              }
            } else if (next.has(idx)) {
              next.delete(idx);
              changed = true;
            }
          }
          return changed ? next : prev;
        });
      },
      { rootMargin: '300px 0px' }
    );
    for (const el of pageCardRefs.current) {
      if (el) observer.observe(el);
    }
    return () => observer.disconnect();
  }, [item.id, item.pageCount, pageLayout, safePageIndex]);

  // Sequentially upgrade currently visible pages to lossless high-DPI PNG previews
  useEffect(() => {
    if (!item.originalBytes || item.originalBytes.byteLength === 0) return;
    let cancelled = false;
    const targets = Array.from(visiblePageSet)
      .filter((idx) => idx >= 0 && idx < item.pageCount)
      .sort((a, b) => Math.abs(a - safePageIndex) - Math.abs(b - safePageIndex));

    const canUpgradeCompressed = Boolean(
      item.result &&
        (item.result.codec === 'vector-preserved' || item.result.codec === 'original-lossless') &&
        item.result.pdfBytes.byteLength > 0
    );

    void (async () => {
      for (const idx of targets) {
        if (cancelled) return;
        const needsOrig = !hiResOriginalUrls[idx];
        const needsComp = canUpgradeCompressed && !hiResCompressedUrls[idx];
        if (!needsOrig && !needsComp) continue;
        try {
          if (needsOrig) {
            const origUrl = await renderSinglePdfPagePreviewDataUrl(
              item.originalBytes,
              idx,
              hiResTargetDpi
            );
            if (cancelled) return;
            if (origUrl) {
              setHiResOriginalUrls((prev) => {
                const next = { ...prev, [idx]: origUrl };
                const order = hiResCacheOrderRef.current.filter((k) => k !== idx);
                order.push(idx);
                while (order.length > 12) {
                  const evict = order.shift();
                  if (evict !== undefined) delete next[evict];
                }
                hiResCacheOrderRef.current = order;
                return next;
              });
            }
          }
          if (needsComp && item.result) {
            const compUrl = await renderSinglePdfPagePreviewDataUrl(
              item.result.pdfBytes,
              idx,
              hiResTargetDpi
            );
            if (cancelled) return;
            if (compUrl) {
              setHiResCompressedUrls((prev) => ({ ...prev, [idx]: compUrl }));
            }
          }
        } catch {
          // Keep standard inspected preview if on-demand render fails
        }
      }
    })();

    return () => {
      cancelled = true;
    };
  }, [
    hiResCompressedUrls,
    hiResOriginalUrls,
    hiResTargetDpi,
    item.originalBytes,
    item.pageCount,
    item.result,
    safePageIndex,
    visiblePageSet,
  ]);

  const reductionPct = item.result
    ? calculateReductionPercent(item.originalSize, item.result.byteLength)
    : 0;

  const imageWidthClass =
    zoom === 'fit'
      ? 'w-full max-w-[660px]'
      : zoom === '100'
      ? 'w-[760px] max-w-none'
      : 'w-[1080px] max-w-none';

  const jumpToPage = (nextIdx: number) => {
    const clamped = Math.max(0, Math.min(item.pageCount - 1, nextIdx));
    setPageIndex(clamped);
    if (pageLayout === 'all') {
      pageCardRefs.current[clamped]?.scrollIntoView({ behavior: 'smooth', block: 'start' });
    }
  };

  const renderedPageIndices =
    item.pageCount > 1 && pageLayout === 'all'
      ? Array.from({ length: item.pageCount }, (_, idx) => idx)
      : [safePageIndex];

  return (
    <section aria-label="Document preview and size metrics" className="flex flex-col gap-4">
      {/* Top File Header & Summary Metric Strip */}
      <div className="mac-card overflow-hidden">
        <div className="flex flex-col gap-3 border-b border-[#ECEEF2] px-3.5 py-3 sm:flex-row sm:flex-wrap sm:items-center sm:justify-between sm:px-5 sm:py-3.5">
          <div className="flex min-w-0 items-center gap-2">
            <FileText className="h-4 w-4 shrink-0 text-[#4B5563]" aria-hidden="true" />
            <h1 className="min-w-0 flex-1 truncate font-display text-sm font-semibold text-[#111827] sm:text-base">
              {item.name}
            </h1>
            <span className="shrink-0 font-mono text-[11px] text-[#6B7280] tabular-nums sm:text-xs">
              {item.pageCount}p
            </span>
            {(item.lastCompressedAt || item.addedAt) && (
              <span
                className="hidden text-[11px] text-[#6B7280] lg:inline tabular-nums"
                title={`Uploaded: ${item.addedAt ? new Date(item.addedAt).toLocaleString() : '—'}${
                  item.lastCompressedAt
                    ? ` · Compressed: ${new Date(item.lastCompressedAt).toLocaleString()}`
                    : ''
                }`}
              >
                {item.result && item.lastCompressedAt
                  ? `· Compressed ${formatCompactTime(item.lastCompressedAt)}`
                  : item.lastActionLabel === 'Restored original' && item.lastModifiedAt
                  ? `· Restored ${formatCompactTime(item.lastModifiedAt)}`
                  : item.addedAt
                  ? `· Uploaded ${formatCompactTime(item.addedAt)}`
                  : ''}
              </span>
            )}
          </div>

          <div className="flex flex-wrap items-center gap-2 shrink-0">
            {(hasResult || item.status === 'error') && onRestoreOriginal && (
              <button
                type="button"
                data-testid="restore-original-btn"
                disabled={isCompressing}
                onClick={() => onRestoreOriginal(item.id)}
                title="Revert back to the untouched original PDF"
                aria-label={`Restore original ${item.name}`}
                className="inline-flex min-h-[36px] flex-1 items-center justify-center gap-1.5 rounded-xl border border-amber-200 bg-amber-50 px-3 py-1.5 text-xs font-medium text-[#B45309] transition-colors hover:bg-amber-100 disabled:opacity-45 whitespace-nowrap sm:min-h-[38px] sm:flex-initial focus-visible:outline-2 focus-visible:outline-[#1D4ED8]"
              >
                <RotateCcw className="h-3.5 w-3.5" aria-hidden="true" />
                <span>Restore</span>
              </button>
            )}

            <button
              type="button"
              onClick={() => onRemove(item.id)}
              aria-label={`Remove ${item.name}`}
              className="inline-flex min-h-[36px] flex-1 items-center justify-center gap-1.5 rounded-xl border border-[#E4E7EC] bg-white px-3 py-1.5 text-xs font-medium text-[#4B5563] transition-colors hover:border-[#D0D5DD] hover:text-[#DC2626] whitespace-nowrap sm:min-h-[38px] sm:flex-initial focus-visible:outline-2 focus-visible:outline-[#1D4ED8]"
            >
              <Trash2 className="h-3.5 w-3.5" aria-hidden="true" />
              <span>Remove</span>
            </button>

            <button
              type="button"
              disabled={!item.result || isCompressing}
              onClick={() => onDownload(item)}
              title={
                isCompressing
                  ? 'Compression in progress — download unlocks when complete'
                  : !item.result
                  ? `Compress to ${targetLabel} first to unlock download`
                  : `Download compressed PDF (${formatBytes(item.result.byteLength)})`
              }
              className="inline-flex min-h-[36px] flex-[2] items-center justify-center gap-1.5 rounded-xl bg-[#111827] px-4 py-1.5 text-xs font-semibold text-white transition-colors hover:bg-[#1F2937] disabled:cursor-not-allowed disabled:bg-[#CBD5E1] disabled:text-[#64748B] whitespace-nowrap sm:min-h-[38px] sm:flex-initial focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#1D4ED8]"
            >
              {isCompressing ? (
                <>
                  <Loader2 className="h-3.5 w-3.5 animate-spin" aria-hidden="true" />
                  <span>Processing ({progressPercent}%)</span>
                </>
              ) : (
                <>
                  <Download className="h-3.5 w-3.5" aria-hidden="true" />
                  <span>Download PDF</span>
                </>
              )}
            </button>
          </div>
        </div>

        {/* Quantitative Metrics Strip (tabular numerals, crisp 2x2 / 4x1 grid) */}
        <div
          data-testid="metrics-strip"
          className="grid grid-cols-2 gap-px bg-[#ECEEF2] sm:grid-cols-4"
        >
          <div className="bg-white px-3.5 py-2.5 sm:px-5 sm:py-3.5">
            <div className="text-[11px] text-[#6B7280] sm:text-xs">Original size</div>
            <div className="mt-0.5 font-mono text-base font-semibold text-[#111827] tabular-nums sm:mt-1 sm:text-lg">
              {formatBytes(item.originalSize)}
            </div>
          </div>

          <div className="bg-white px-3.5 py-2.5 sm:px-5 sm:py-3.5">
            <div className="text-[11px] text-[#6B7280] sm:text-xs">Output size</div>
            <div
              data-testid="output-size-value"
              className={`mt-0.5 font-mono text-base font-semibold tabular-nums sm:mt-1 sm:text-lg ${
                isCompressing
                  ? 'text-[#1D4ED8]'
                  : item.result
                  ? item.result.hitTarget
                    ? 'text-[#16A34A]'
                    : 'text-[#D97706]'
                  : 'text-[#9CA3AF]'
              }`}
            >
              {isCompressing
                ? `${progressPercent}%`
                : item.result
                ? formatBytes(item.result.byteLength)
                : 'Not ready'}
            </div>
          </div>

          <div className="bg-white px-3.5 py-2.5 sm:px-5 sm:py-3.5">
            <div className="text-[11px] text-[#6B7280] sm:text-xs">Size reduction</div>
            <div className="mt-0.5 font-mono text-base font-semibold text-[#111827] tabular-nums sm:mt-1 sm:text-lg">
              {!isCompressing && item.result ? `-${reductionPct.toFixed(1)}%` : '—'}
            </div>
          </div>

          <div className="bg-white px-3.5 py-2.5 sm:px-5 sm:py-3.5">
            <div className="text-[11px] text-[#6B7280] sm:text-xs">Fit status</div>
            <div className="mt-0.5 flex items-center gap-1.5 text-xs font-medium sm:mt-1 sm:text-sm">
              {isCompressing ? (
                <>
                  <Loader2
                    className="h-4 w-4 shrink-0 animate-spin text-[#1D4ED8]"
                    aria-hidden="true"
                  />
                  <span className="truncate text-[#1D4ED8]">
                    Fitting to {targetLabel}…
                  </span>
                </>
              ) : item.result ? (
                item.result.hitTarget ? (
                  <>
                    <CheckCircle2
                      className="h-4 w-4 shrink-0 text-[#16A34A]"
                      aria-hidden="true"
                    />
                    <span className="text-[#15803D] tabular-nums">
                      Fits under {formatBytes(item.result.targetBytes)}
                    </span>
                  </>
                ) : (
                  <>
                    <AlertTriangle
                      className="h-4 w-4 shrink-0 text-[#D97706]"
                      aria-hidden="true"
                    />
                    <span className="text-[#B45309]">At minimum floor</span>
                  </>
                )
              ) : (
                <span className="text-[#6B7280]">Awaiting compression</span>
              )}
            </div>
          </div>
        </div>

        {/* Optional contextual note */}
        {!isCompressing && (item.result?.note || item.errorMessage) && (
          <div
            role={item.errorMessage ? 'alert' : 'status'}
            className={`flex flex-wrap items-center justify-between gap-2 border-t px-5 py-2.5 text-xs ${
              item.errorMessage
                ? 'border-red-100 bg-red-50/70 text-[#B91C1C]'
                : item.result?.codec === 'vector-preserved' ||
                  item.result?.codec === 'original-lossless'
                ? 'border-emerald-100 bg-emerald-50/60 text-[#166534]'
                : 'border-amber-100 bg-amber-50/70 text-[#92400E]'
            }`}
          >
            <span>{item.errorMessage ?? item.result?.note}</span>
            <div className="flex flex-wrap items-center gap-2">
              {item.result &&
                item.result.dpi < 85 &&
                item.result.codec !== 'vector-preserved' &&
                item.result.colorMode !== 'crisp-bw' &&
                onRecompressCrispBw && (
                  <button
                    type="button"
                    onClick={onRecompressCrispBw}
                    className="rounded-md bg-[#111827] px-2.5 py-1 text-xs font-medium text-white hover:bg-[#1D4ED8] whitespace-nowrap"
                  >
                    Re-compress in Crisp B&amp;W
                  </button>
                )}
              {onRestoreOriginal && (
                <button
                  type="button"
                  onClick={() => onRestoreOriginal(item.id)}
                  className="inline-flex items-center gap-1 rounded-md border border-amber-300 bg-white px-2.5 py-1 text-xs font-medium text-[#92400E] hover:bg-amber-50 whitespace-nowrap"
                >
                  <RotateCcw className="h-3 w-3" aria-hidden="true" />
                  <span>Restore Original</span>
                </button>
              )}
            </div>
          </div>
        )}
      </div>

      {/* Prominent Live Progress Bar / Output Not Ready Awareness Panel */}
      <CompressionProgressBanner
        item={item}
        settings={settings}
        targetLabel={targetLabel}
        canCompress={canCompress}
        onCompressActive={onCompressActive}
      />

      {/* Visual Legibility Inspector */}
      <div className="mac-card overflow-hidden">
        {/* Inspector Toolbar (sticky on desktop so it never collides with mobile sticky compress bar) */}
        <div className="flex flex-col gap-2.5 border-b border-[#ECEEF2] bg-white px-3 py-2.5 sm:flex-row sm:flex-wrap sm:items-center sm:justify-between sm:px-4 lg:sticky lg:top-[64px] lg:z-20 lg:rounded-t-2xl">
          {/* View Mode Switcher */}
          <div
            role="group"
            aria-label="Comparison view mode"
            className="mac-segmented grid w-full grid-cols-3 items-center gap-0.5 rounded-xl p-0.5 sm:flex sm:w-auto sm:gap-1 sm:p-1"
          >
            {(
              [
                { id: 'split', label: 'Split Compare', short: 'Split' },
                { id: 'side-by-side', label: 'Side by Side', short: 'Side by Side' },
                { id: 'output', label: 'Output Only', short: 'Output' },
              ] as const
            ).map((mode) => {
              const active = viewMode === mode.id;
              return (
                <button
                  key={mode.id}
                  type="button"
                  disabled={!hasResult && mode.id !== 'split'}
                  onClick={() => setViewMode(mode.id)}
                  aria-pressed={active}
                  className={`min-h-[30px] rounded-lg px-2 py-1 text-center text-[11px] font-medium transition-all duration-150 whitespace-nowrap disabled:opacity-45 sm:min-h-[32px] sm:px-2.5 sm:text-xs focus-visible:outline-2 focus-visible:outline-[#1D4ED8] ${
                    active
                      ? 'mac-segmented-pill-active font-semibold'
                      : 'text-[#4B5563] hover:text-[#111827]'
                  }`}
                >
                  <span className="sm:hidden">{mode.short}</span>
                  <span className="hidden sm:inline">{mode.label}</span>
                </button>
              );
            })}
          </div>

          {/* Output technical readouts */}
          {item.result && (
            <div className="hidden items-center gap-2 font-mono text-xs text-[#6B7280] tabular-nums xl:flex">
              <span>{item.result.codecLabel}</span>
              <span aria-hidden="true">·</span>
              <span>
                {item.result.codec === 'vector-preserved'
                  ? 'Vector ∞ DPI'
                  : `${item.result.dpi} DPI`}
              </span>
              {item.result.outputPixels && (
                <>
                  <span aria-hidden="true">·</span>
                  <span>
                    {item.result.outputPixels.width}×{item.result.outputPixels.height} px
                  </span>
                </>
              )}
            </div>
          )}

          {/* Zoom + Continuous Scroll Toggle + Pagination */}
          <div className="flex flex-wrap items-center gap-2.5">
            <div
              role="group"
              aria-label="Preview zoom"
              className="flex items-center gap-0.5 rounded-lg bg-[#F1F3F6] p-0.5"
            >
              {(['fit', '100', '150'] as const).map((level) => (
                <button
                  key={level}
                  type="button"
                  onClick={() => setZoom(level)}
                  aria-pressed={zoom === level}
                  className={`min-h-[30px] rounded-md px-2 font-mono text-xs font-medium transition-colors whitespace-nowrap focus-visible:outline-2 focus-visible:outline-[#1D4ED8] ${
                    zoom === level
                      ? 'bg-white text-[#111827] shadow-xs'
                      : 'text-[#4B5563] hover:text-[#111827]'
                  }`}
                >
                  {level === 'fit' ? 'Fit' : `${level}%`}
                </button>
              ))}
            </div>

            {item.pageCount > 1 && (
              <>
                <div
                  role="group"
                  aria-label="Document scroll layout"
                  className="flex items-center gap-0.5 rounded-lg bg-[#F1F3F6] p-0.5"
                >
                  {(['all', 'single'] as const).map((layout) => (
                    <button
                      key={layout}
                      type="button"
                      onClick={() => setPageLayout(layout)}
                      aria-pressed={pageLayout === layout}
                      className={`min-h-[30px] rounded-md px-2 text-xs font-medium transition-colors whitespace-nowrap focus-visible:outline-2 focus-visible:outline-[#1D4ED8] ${
                        pageLayout === layout
                          ? 'bg-white text-[#111827] shadow-xs'
                          : 'text-[#4B5563] hover:text-[#111827]'
                      }`}
                    >
                      {layout === 'all' ? 'All Pages' : 'Single'}
                    </button>
                  ))}
                </div>

                <div className="flex items-center gap-1.5">
                  <button
                    type="button"
                    onClick={() => jumpToPage(safePageIndex - 1)}
                    disabled={safePageIndex === 0}
                    aria-label="Previous page"
                    className="inline-flex h-8 w-8 items-center justify-center rounded-md border border-[#E4E7EC] bg-white text-[#374151] hover:bg-[#F7F8FA] disabled:opacity-40 focus-visible:outline-2 focus-visible:outline-[#1D4ED8]"
                  >
                    <ChevronLeft className="h-4 w-4" aria-hidden="true" />
                  </button>
                  <span className="font-mono text-xs text-[#374151] tabular-nums whitespace-nowrap">
                    Page {safePageIndex + 1} / {item.pageCount}
                  </span>
                  <button
                    type="button"
                    onClick={() => jumpToPage(safePageIndex + 1)}
                    disabled={safePageIndex >= item.pageCount - 1}
                    aria-label="Next page"
                    className="inline-flex h-8 w-8 items-center justify-center rounded-md border border-[#E4E7EC] bg-white text-[#374151] hover:bg-[#F7F8FA] disabled:opacity-40 focus-visible:outline-2 focus-visible:outline-[#1D4ED8]"
                  >
                    <ChevronRight className="h-4 w-4" aria-hidden="true" />
                  </button>
                </div>
              </>
            )}
          </div>
        </div>

        {/* Full-Height Viewport Canvas Area (no inner vertical scroll trap; main web scrollbar scrolls down all pages) */}
        <div
          data-testid="compare-inspector-viewport"
          className="overflow-x-auto rounded-b-2xl bg-[#EEF0F4] p-2.5 sm:p-6"
        >
          <div
            className={`${
              zoom === 'fit' ? 'w-full' : 'w-max min-w-full'
            } space-y-6 sm:space-y-8`}
          >
            {renderedPageIndices.map((idx) => (
              <div
                key={idx}
                data-page-idx={idx}
                ref={(el) => {
                  pageCardRefs.current[idx] = el;
                }}
                className="scroll-mt-[calc(var(--app-header-h,93px)+104px)] lg:scroll-mt-[132px]"
              >
                <ComparePageCard
                  pageIdx={idx}
                  pageCount={item.pageCount}
                  originalSrc={hiResOriginalUrls[idx] ?? item.originalPageDataUrls[idx]}
                  compressedSrc={
                    hiResCompressedUrls[idx] ?? item.result?.compressedPageDataUrls[idx]
                  }
                  item={item}
                  hasResult={Boolean(item.result && item.result.compressedPageDataUrls[idx]) && !isCompressing}
                  isCompressing={isCompressing}
                  progressPercent={progressPercent}
                  targetLabel={targetLabel}
                  viewMode={viewMode}
                  imageWidthClass={imageWidthClass}
                  splitPercent={splitPercent}
                  onChangeSplitPercent={setSplitPercent}
                  includeCanonicalSliderId={
                    pageLayout === 'single' ? idx === safePageIndex : idx === 0
                  }
                />
              </div>
            ))}
          </div>
        </div>
      </div>
    </section>
  );
}
