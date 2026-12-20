import { useCallback, useEffect, useRef, useState } from 'react';
import {
  CheckCircle2,
  ChevronDown,
  ChevronUp,
  Download,
  FileArchive,
  Files,
  FileUp,
  Image as ImageIcon,
  Loader2,
  RefreshCw,
  SlidersHorizontal,
  Trash2,
  X,
} from 'lucide-react';
import {
  buildCompressedImageFilename,
  DEFAULT_IMAGE_SETTINGS,
  IMAGE_QUICK_TARGETS,
  isSupportedCompressibleImage,
  resolveOutputFormat,
  type ImageCompressionSettings,
  type ImageOutputFormat,
  type ImageQualityMode,
  type ImageQueueItem,
} from '../utils/imageCompressorCore';
import {
  compressImageToTargetSize,
  inspectImageFile,
} from '../utils/imageCompressorEngine';
import {
  calculateReductionPercent,
  formatBytes,
  formatTargetLabel,
  MAX_UPLOAD_FILE_BYTES,
  sanitizeDownloadFilename,
  validateTargetSize,
} from '../utils/formatters';
import { createZipArchive } from '../utils/zipArchive';

type ImageInspectorMode = 'split' | 'side-by-side' | 'output';
type ImageZoomMode = 'fit' | '100' | '150';

const FORMAT_OPTIONS: Array<{ id: ImageOutputFormat; label: string; hint: string }> = [
  {
    id: 'same',
    label: 'Same',
    hint: 'Keeps the exact original file type (.jpg stays .jpg, .jpeg stays .jpeg, .png stays .png).',
  },
  { id: 'jpg', label: 'JPG', hint: 'Outputs as high-quality color .jpg (best for photos).' },
  { id: 'jpeg', label: 'JPEG', hint: 'Outputs as high-quality color .jpeg (identical codec to JPG).' },
  {
    id: 'png',
    label: 'PNG',
    hint: 'Lossless truecolor first; if over target, uses smart 256-color indexed PNG keeping transparency & sharpness.',
  },
  { id: 'webp', label: 'WebP', hint: 'Outputs as modern high-efficiency color .webp.' },
];

const QUALITY_MODES: Array<{ id: ImageQualityMode; label: string; hint: string }> = [
  {
    id: 'high-quality-color',
    label: 'High Quality',
    hint: 'Maximizes full-resolution color fidelity (Q78–97) before stepping down dimensions gently.',
  },
  {
    id: 'balanced-color',
    label: 'Balanced',
    hint: 'Tries slightly lower compression quality (Q68–95) to preserve even more pixel dimensions.',
  },
  {
    id: 'max-sharpness',
    label: 'Sharpest',
    hint: 'Protects razor-sharp edges & fine text (Q84–97 / no PNG dither) for screenshots and graphics.',
  },
];

function formatBadgeLabel(format: string): string {
  if (format === 'jpeg') return 'JPEG';
  if (format === 'jpg') return 'JPG';
  if (format === 'png') return 'PNG';
  if (format === 'webp') return 'WebP';
  return format.toUpperCase();
}

function triggerDownload(bytes: Uint8Array, filename: string, mimeType: string) {
  const safeCopy = new Uint8Array(bytes.byteLength);
  safeCopy.set(bytes);
  const blob = new Blob([safeCopy], { type: mimeType });
  const url = URL.createObjectURL(blob);
  const anchor = document.createElement('a');
  anchor.href = url;
  anchor.download = sanitizeDownloadFilename(filename, 'image');
  document.body.appendChild(anchor);
  anchor.click();
  document.body.removeChild(anchor);
  window.setTimeout(() => URL.revokeObjectURL(url), 1500);
}

const CHECKERBOARD_CLASS =
  'bg-[linear-gradient(45deg,#eef0f4_25%,transparent_25%),linear-gradient(-45deg,#eef0f4_25%,transparent_25%),linear-gradient(45deg,transparent_75%,#eef0f4_75%),linear-gradient(-45deg,transparent_75%,#eef0f4_75%)] bg-[length:16px_16px] bg-[position:0_0,0_8px,8px_-8px,-8px_0px] bg-white';

export function ImageCompressorView() {
  const [settings, setSettings] = useState<ImageCompressionSettings>(DEFAULT_IMAGE_SETTINGS);
  const [items, setItems] = useState<ImageQueueItem[]>([]);
  const [activeId, setActiveId] = useState<string | null>(null);
  const [isDragging, setIsDragging] = useState(false);
  const [isLoadingFiles, setIsLoadingFiles] = useState(false);
  const [isCompressingAny, setIsCompressingAny] = useState(false);
  const [notice, setNotice] = useState<string | null>(null);
  const [inspectorMode, setInspectorMode] = useState<ImageInspectorMode>('split');
  const [zoomMode, setZoomMode] = useState<ImageZoomMode>('fit');
  const [splitPercent, setSplitPercent] = useState(50);
  const [showPasses, setShowPasses] = useState(false);
  const [showMobileSettings, setShowMobileSettings] = useState(false);

  const singleInputRef = useRef<HTMLInputElement | null>(null);
  const bulkInputRef = useRef<HTMLInputElement | null>(null);
  const splitContainerRef = useRef<HTMLDivElement | null>(null);
  const draggingSliderRef = useRef(false);

  const activeItem = items.find((it) => it.id === activeId) ?? items[0] ?? null;
  const validation = validateTargetSize(settings.targetValue, settings.targetUnit);
  const targetLabel = formatTargetLabel(settings.targetValue, settings.targetUnit);
  const activeFormatHint =
    FORMAT_OPTIONS.find((f) => f.id === settings.outputFormat)?.hint ?? '';
  const activeQualityHint =
    QUALITY_MODES.find((q) => q.id === settings.qualityMode)?.hint ?? '';

  const doneItems = items.filter((it) => it.result);

  // Reset split slider gently when switching images
  useEffect(() => {
    setSplitPercent(50);
    setShowPasses(false);
  }, [activeId]);

  const compressOne = useCallback(
    async (targetItem: ImageQueueItem, currentSettings: ImageCompressionSettings) => {
      const check = validateTargetSize(currentSettings.targetValue, currentSettings.targetUnit);
      if (!check.valid) return;

      setItems((prev) =>
        prev.map((it) =>
          it.id === targetItem.id
            ? {
                ...it,
                status: 'compressing',
                errorMessage: undefined,
                progressMessage: 'Preparing high-quality color encoder…',
              }
            : it
        )
      );

      try {
        const result = await compressImageToTargetSize({
          item: targetItem,
          targetBytes: check.targetBytes,
          settings: currentSettings,
          onProgress: (message) => {
            setItems((prev) =>
              prev.map((it) =>
                it.id === targetItem.id ? { ...it, progressMessage: message } : it
              )
            );
          },
        });

        setItems((prev) =>
          prev.map((it) =>
            it.id === targetItem.id
              ? {
                  ...it,
                  status: 'done',
                  result,
                  progressMessage: undefined,
                }
              : it
          )
        );
      } catch (err) {
        setItems((prev) =>
          prev.map((it) =>
            it.id === targetItem.id
              ? {
                  ...it,
                  status: 'error',
                  errorMessage:
                    err instanceof Error ? err.message : 'Failed to compress this image.',
                  progressMessage: undefined,
                }
              : it
          )
        );
      }
    },
    []
  );

  const handleFilesSelected = useCallback(
    async (incoming: FileList | File[]) => {
      const files = Array.from(incoming);
      if (files.length === 0) return;

      setIsLoadingFiles(true);
      setNotice(null);
      const rejected: string[] = [];
      const newlyAdded: ImageQueueItem[] = [];

      for (const file of files) {
        if (!isSupportedCompressibleImage(file)) {
          rejected.push(`${file.name} (only JPG, JPEG, PNG, and WebP supported)`);
          continue;
        }
        if (file.size > MAX_UPLOAD_FILE_BYTES) {
          rejected.push(`${file.name} (exceeds 150 MB browser limit)`);
          continue;
        }
        try {
          const item = await inspectImageFile(file);
          newlyAdded.push(item);
          setItems((prev) => [...prev, item]);
          setActiveId((cur) => cur ?? item.id);
        } catch {
          rejected.push(`${file.name} (could not decode image)`);
        }
      }

      if (newlyAdded.length > 0) {
        setActiveId(newlyAdded[0].id);
      }
      if (rejected.length > 0) {
        setNotice(`Skipped ${rejected.join(', ')}.`);
      }
      setIsLoadingFiles(false);

      if (settings.autoCompressOnDrop && newlyAdded.length > 0 && validation.valid) {
        setIsCompressingAny(true);
        try {
          for (const item of newlyAdded) {
            await compressOne(item, settings);
          }
        } finally {
          setIsCompressingAny(false);
        }
      }
    },
    [compressOne, settings, validation.valid]
  );

  const handleCompressActive = useCallback(async () => {
    if (!activeItem || !validation.valid || isCompressingAny) return;
    setIsCompressingAny(true);
    try {
      await compressOne(activeItem, settings);
    } finally {
      setIsCompressingAny(false);
    }
  }, [activeItem, compressOne, isCompressingAny, settings, validation.valid]);

  const handleCompressAll = useCallback(async () => {
    if (!validation.valid || isCompressingAny || items.length === 0) return;
    setIsCompressingAny(true);
    try {
      for (const item of items) {
        await compressOne(item, settings);
      }
    } finally {
      setIsCompressingAny(false);
    }
  }, [compressOne, isCompressingAny, items, settings, validation.valid]);

  const handleDownloadOne = useCallback((item: ImageQueueItem) => {
    if (!item.result) return;
    const filename = buildCompressedImageFilename(
      item.name,
      item.result.targetBytes,
      item.result.ext
    );
    triggerDownload(item.result.bytes, filename, item.result.mimeType);
  }, []);

  const handleDownloadAllZip = useCallback(() => {
    if (doneItems.length === 0) return;
    if (doneItems.length === 1) {
      handleDownloadOne(doneItems[0]);
      return;
    }
    const entries = doneItems.map((it) => ({
      name: buildCompressedImageFilename(it.name, it.result!.targetBytes, it.result!.ext),
      data: it.result!.bytes,
    }));
    const zipBytes = createZipArchive(entries);
    const suffix = targetLabel.replace(/\s+/g, '');
    triggerDownload(zipBytes, `compressed-images-${suffix}.zip`, 'application/zip');
  }, [doneItems, handleDownloadOne, targetLabel]);

  const handleRemoveItem = useCallback((id: string) => {
    setItems((prev) => {
      const next = prev.filter((it) => it.id !== id);
      setActiveId((cur) => (cur === id ? next[0]?.id ?? null : cur));
      return next;
    });
  }, []);

  const handleClearAll = useCallback(() => {
    setItems([]);
    setActiveId(null);
    setNotice(null);
  }, []);

  const updateSplitFromClientX = useCallback((clientX: number) => {
    const el = splitContainerRef.current;
    if (!el) return;
    const rect = el.getBoundingClientRect();
    if (rect.width <= 0) return;
    const pct = ((clientX - rect.left) / rect.width) * 100;
    setSplitPercent(Math.max(2, Math.min(98, pct)));
  }, []);

  useEffect(() => {
    const onMove = (e: PointerEvent) => {
      if (!draggingSliderRef.current) return;
      updateSplitFromClientX(e.clientX);
    };
    const onUp = () => {
      draggingSliderRef.current = false;
    };
    window.addEventListener('pointermove', onMove);
    window.addEventListener('pointerup', onUp);
    window.addEventListener('pointercancel', onUp);
    return () => {
      window.removeEventListener('pointermove', onMove);
      window.removeEventListener('pointerup', onUp);
      window.removeEventListener('pointercancel', onUp);
    };
  }, [updateSplitFromClientX]);

  const isStale = Boolean(
    activeItem?.result &&
      (activeItem.result.targetBytes !== validation.targetBytes ||
        activeItem.result.outputFormat !==
          resolveOutputFormat(activeItem.originalFormat, settings.outputFormat).format)
  );

  const zoomWidthClass =
    zoomMode === '100'
      ? 'w-auto max-w-none'
      : zoomMode === '150'
      ? 'w-[150%] max-w-none'
      : 'w-full max-w-full';

  const controlRailContent = (
    <aside
      aria-label="Image compression controls"
      className="mac-card flex flex-col gap-4 p-4 sm:gap-5 sm:p-5 lg:sticky lg:top-[76px] lg:max-h-[calc(100vh-140px)] lg:overflow-y-auto lg:self-start"
    >
      <div className="flex items-center justify-between border-b border-black/[0.07] pb-3 sm:pb-4">
        <div className="flex items-center gap-2">
          <SlidersHorizontal className="h-4 w-4 text-[#4B5563]" aria-hidden="true" />
          <h2 className="font-display text-base font-semibold text-[#111827]">
            Image Target Settings
          </h2>
        </div>
        <div className="flex items-center gap-2">
          {items.length > 0 && (
            <span className="font-mono text-xs text-[#6B7280] tabular-nums">
              {items.length} {items.length === 1 ? 'image' : 'images'}
            </span>
          )}
          {showMobileSettings && (
            <button
              type="button"
              onClick={() => setShowMobileSettings(false)}
              className="rounded-lg border border-black/[0.08] bg-[#F5F5F7] px-2.5 py-1 text-xs font-semibold text-[#111827] lg:hidden"
            >
              Done
            </button>
          )}
        </div>
      </div>

      {/* Target file size */}
      <div className="space-y-3">
        <div className="flex items-baseline justify-between">
          <label
            htmlFor="img-target-size-input"
            className="text-sm font-medium text-[#111827]"
          >
            Maximum output size
          </label>
          <span className="font-mono text-xs font-semibold text-[#1D4ED8] tabular-nums">
            ≤ {targetLabel}
          </span>
        </div>

        <div className="flex items-stretch gap-2">
          <input
            id="img-target-size-input"
            type="number"
            min={1}
            step="any"
            inputMode="decimal"
            value={settings.targetValue}
            onChange={(e) =>
              setSettings((prev) => ({ ...prev, targetValue: e.target.value }))
            }
            placeholder="500"
            className="min-h-[40px] w-full rounded-xl border border-black/[0.12] bg-white px-3 font-mono text-sm font-semibold text-[#111827] tabular-nums outline-none transition-colors focus:border-[#1D4ED8] focus:ring-2 focus:ring-[#1D4ED8]/15"
          />
          <div
            role="group"
            aria-label="Target size unit"
            className="mac-segmented grid shrink-0 grid-cols-2 rounded-xl p-0.5"
          >
            {(['KB', 'MB'] as const).map((unit) => (
              <button
                key={unit}
                type="button"
                onClick={() => setSettings((prev) => ({ ...prev, targetUnit: unit }))}
                className={`min-h-[36px] rounded-lg px-3 font-mono text-xs font-semibold transition-all ${
                  settings.targetUnit === unit
                    ? 'mac-segmented-pill-active text-[#111827]'
                    : 'text-[#6B7280] hover:text-[#111827]'
                }`}
              >
                {unit}
              </button>
            ))}
          </div>
        </div>

        {!validation.valid && validation.error && (
          <p className="text-xs font-medium text-[#B91C1C]">{validation.error}</p>
        )}

        <div className="flex flex-wrap gap-1.5">
          {IMAGE_QUICK_TARGETS.map((preset) => {
            const selected =
              settings.targetValue.trim() === preset.value &&
              settings.targetUnit === preset.unit;
            return (
              <button
                key={preset.label}
                type="button"
                onClick={() =>
                  setSettings((prev) => ({
                    ...prev,
                    targetValue: preset.value,
                    targetUnit: preset.unit,
                  }))
                }
                className={`min-h-[30px] rounded-lg border px-2.5 font-mono text-[11px] font-semibold transition-all tabular-nums ${
                  selected
                    ? 'border-[#1D4ED8] bg-[#EFF6FF] text-[#1D4ED8]'
                    : 'border-black/[0.08] bg-white text-[#4B5563] hover:border-black/20 hover:text-[#111827]'
                }`}
              >
                {preset.label}
              </button>
            );
          })}
        </div>
      </div>

      {/* Output format */}
      <div className="space-y-2 border-t border-black/[0.07] pt-4">
        <span className="text-sm font-medium text-[#111827]">Output format</span>
        <div
          role="group"
          aria-label="Output image format"
          className="mac-segmented grid grid-cols-5 gap-0.5 rounded-xl p-0.5"
        >
          {FORMAT_OPTIONS.map((opt) => (
            <button
              key={opt.id}
              type="button"
              onClick={() => setSettings((prev) => ({ ...prev, outputFormat: opt.id }))}
              className={`min-h-[34px] rounded-lg px-1 text-[11px] font-semibold transition-all whitespace-nowrap ${
                settings.outputFormat === opt.id
                  ? 'mac-segmented-pill-active text-[#1D4ED8]'
                  : 'text-[#4B5563] hover:text-[#111827]'
              }`}
            >
              {opt.label}
            </button>
          ))}
        </div>
        <p className="text-[11px] leading-relaxed text-[#6B7280]">{activeFormatHint}</p>
      </div>

      {/* Color & Quality mode */}
      <div className="space-y-2 border-t border-black/[0.07] pt-4">
        <span className="text-sm font-medium text-[#111827]">Color quality priority</span>
        <div
          role="group"
          aria-label="Color quality mode"
          className="mac-segmented grid grid-cols-3 gap-0.5 rounded-xl p-0.5"
        >
          {QUALITY_MODES.map((opt) => (
            <button
              key={opt.id}
              type="button"
              onClick={() => setSettings((prev) => ({ ...prev, qualityMode: opt.id }))}
              className={`min-h-[34px] rounded-lg px-1.5 text-[11px] font-semibold transition-all whitespace-nowrap ${
                settings.qualityMode === opt.id
                  ? 'mac-segmented-pill-active text-[#111827]'
                  : 'text-[#4B5563] hover:text-[#111827]'
              }`}
            >
              {opt.label}
            </button>
          ))}
        </div>
        <p className="text-[11px] leading-relaxed text-[#6B7280]">{activeQualityHint}</p>
      </div>

      {/* Auto-compress toggle */}
      <div className="border-t border-black/[0.07] pt-3.5">
        <label className="flex cursor-pointer items-center justify-between gap-3">
          <span className="text-xs font-medium text-[#374151]">Auto-compress on upload</span>
          <input
            type="checkbox"
            checked={settings.autoCompressOnDrop}
            onChange={(e) =>
              setSettings((prev) => ({ ...prev, autoCompressOnDrop: e.target.checked }))
            }
            className="h-4 w-4 rounded border-gray-300 accent-[#1D4ED8]"
          />
        </label>
        <p className="mt-1 text-[11px] text-[#6B7280]">
          100% browser-local · full color preserved · EXIF metadata stripped to save space.
        </p>
      </div>

      {/* Primary action buttons */}
      <div className="space-y-2 border-t border-black/[0.07] pt-4">
        <button
          type="button"
          onClick={() => {
            setShowMobileSettings(false);
            void handleCompressActive();
          }}
          disabled={!activeItem || !validation.valid || isCompressingAny}
          className="inline-flex min-h-[42px] w-full items-center justify-center gap-2 rounded-xl bg-[#1D4ED8] px-4 py-2.5 text-sm font-semibold text-white shadow-[0_1px_2px_rgba(29,78,216,0.28),inset_0_1px_0_rgba(255,255,255,0.18)] transition-all hover:bg-[#1E40AF] active:scale-[0.99] disabled:cursor-not-allowed disabled:bg-[#94A3B8]"
        >
          {activeItem?.status === 'compressing' ? (
            <>
              <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" />
              <span>Compressing color…</span>
            </>
          ) : (
            <span>
              {activeItem?.result
                ? `Re-compress ≤ ${targetLabel}`
                : `Compress ≤ ${targetLabel}`}
            </span>
          )}
        </button>

        {items.length > 1 && (
          <button
            type="button"
            onClick={() => {
              setShowMobileSettings(false);
              void handleCompressAll();
            }}
            disabled={!validation.valid || isCompressingAny}
            className="inline-flex min-h-[38px] w-full items-center justify-center gap-1.5 rounded-xl border border-black/[0.1] bg-white px-3.5 py-2 text-xs font-semibold text-[#111827] transition-colors hover:bg-[#F3F4F6] disabled:opacity-50"
          >
            <RefreshCw className="h-3.5 w-3.5" aria-hidden="true" />
            <span>Compress All ({items.length})</span>
          </button>
        )}

        {doneItems.length > 1 && (
          <button
            type="button"
            onClick={handleDownloadAllZip}
            className="inline-flex min-h-[38px] w-full items-center justify-center gap-1.5 rounded-xl bg-[#111827] px-3.5 py-2 text-xs font-semibold text-white transition-colors hover:bg-[#1F2937]"
          >
            <FileArchive className="h-3.5 w-3.5" aria-hidden="true" />
            <span>Download All ({doneItems.length}) .zip</span>
          </button>
        )}
      </div>
    </aside>
  );

  return (
    <div className="grid grid-cols-1 gap-4 lg:grid-cols-[344px_minmax(0,1fr)] lg:gap-6">
      {/* Hidden file inputs */}
      <input
        ref={singleInputRef}
        type="file"
        accept="image/jpeg,image/jpg,image/png,image/webp,.jpg,.jpeg,.png,.webp"
        className="sr-only"
        aria-label="Upload a single image"
        onChange={(e) => {
          if (e.target.files) void handleFilesSelected(e.target.files);
          e.target.value = '';
        }}
      />
      <input
        ref={bulkInputRef}
        type="file"
        accept="image/jpeg,image/jpg,image/png,image/webp,.jpg,.jpeg,.png,.webp"
        multiple
        className="sr-only"
        aria-label="Upload multiple images"
        onChange={(e) => {
          if (e.target.files) void handleFilesSelected(e.target.files);
          e.target.value = '';
        }}
      />

      {/* Sticky mobile quick bar (< lg) */}
      <div className="mac-card sticky top-[calc(var(--app-header-h,93px)+4px)] z-20 flex flex-col gap-2 p-2.5 lg:hidden">
        <div className="flex items-center justify-between gap-2">
          <div className="mac-segmented grid flex-1 grid-cols-3 gap-0.5 rounded-xl p-0.5">
            {IMAGE_QUICK_TARGETS.slice(0, 3).map((preset) => {
              const selected =
                settings.targetValue.trim() === preset.value &&
                settings.targetUnit === preset.unit;
              return (
                <button
                  key={preset.label}
                  type="button"
                  onClick={() =>
                    setSettings((prev) => ({
                      ...prev,
                      targetValue: preset.value,
                      targetUnit: preset.unit,
                    }))
                  }
                  className={`min-h-[32px] rounded-lg px-1.5 py-1 font-mono text-[11px] font-medium whitespace-nowrap ${
                    selected
                      ? 'mac-segmented-pill-active font-semibold text-[#1D4ED8]'
                      : 'text-[#4B5563]'
                  }`}
                >
                  {preset.label}
                </button>
              );
            })}
          </div>
          <button
            type="button"
            aria-expanded={showMobileSettings}
            onClick={() => setShowMobileSettings((v) => !v)}
            className={`inline-flex min-h-[34px] shrink-0 items-center gap-1 rounded-xl border px-2.5 py-1 text-xs font-medium whitespace-nowrap ${
              showMobileSettings
                ? 'border-[#1D4ED8]/40 bg-[#EFF6FF] text-[#1D4ED8]'
                : 'border-black/[0.08] bg-white text-[#374151]'
            }`}
          >
            <SlidersHorizontal className="h-3.5 w-3.5" aria-hidden="true" />
            <span>Settings</span>
          </button>
        </div>
        {activeItem && (
          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={() => void handleCompressActive()}
              disabled={!validation.valid || isCompressingAny}
              className="inline-flex min-h-[36px] flex-1 items-center justify-center gap-1.5 rounded-xl bg-[#1D4ED8] px-3.5 py-1.5 text-xs font-semibold text-white disabled:bg-[#94A3B8]"
            >
              {activeItem.status === 'compressing' ? (
                <>
                  <Loader2 className="h-3.5 w-3.5 animate-spin" aria-hidden="true" />
                  <span>Compressing…</span>
                </>
              ) : (
                <span>
                  {activeItem.result
                    ? `Re-compress ≤ ${targetLabel}`
                    : `Compress ≤ ${targetLabel}`}
                </span>
              )}
            </button>
            {activeItem.result && activeItem.status !== 'compressing' && (
              <button
                type="button"
                onClick={() => handleDownloadOne(activeItem)}
                className="inline-flex min-h-[36px] shrink-0 items-center gap-1.5 rounded-xl bg-[#111827] px-3.5 py-1.5 text-xs font-semibold text-white"
              >
                <Download className="h-3.5 w-3.5" aria-hidden="true" />
                <span>Save</span>
              </button>
            )}
          </div>
        )}
      </div>

      {/* Left Control Rail */}
      <div
        className={
          showMobileSettings
            ? 'fixed inset-0 z-50 flex items-center justify-center bg-black/35 p-3 backdrop-blur-[1px] lg:static lg:inset-auto lg:z-auto lg:order-1 lg:block lg:bg-transparent lg:p-0 lg:backdrop-blur-none'
            : 'hidden lg:order-1 lg:block'
        }
        onClick={(e) => {
          if (e.target === e.currentTarget) setShowMobileSettings(false);
        }}
      >
        <div className="max-h-[calc(100dvh-24px)] w-full max-w-md overflow-y-auto overscroll-contain rounded-2xl shadow-xl lg:max-h-none lg:max-w-none lg:overflow-visible lg:shadow-none">
          {controlRailContent}
        </div>
      </div>

      {/* Right Main Area */}
      <div className="order-1 min-w-0 space-y-4 lg:order-2">
        {notice && (
          <div
            role="alert"
            className="flex items-center justify-between gap-3 rounded-xl border border-red-200 bg-red-50 px-4 py-3 text-xs font-medium text-[#B91C1C]"
          >
            <span>{notice}</span>
            <button
              type="button"
              onClick={() => setNotice(null)}
              aria-label="Dismiss notice"
              className="rounded p-1 hover:bg-red-100"
            >
              <X className="h-3.5 w-3.5" aria-hidden="true" />
            </button>
          </div>
        )}

        {/* Loaded image queue strip */}
        {items.length > 0 && (
          <div className="mac-card flex flex-col gap-2 p-2 sm:flex-row sm:flex-wrap sm:items-center sm:justify-between">
            <div
              role="tablist"
              aria-label="Loaded image files"
              className="flex min-w-0 flex-1 items-center gap-1.5 overflow-x-auto"
            >
              {items.map((item) => {
                const selected = activeItem?.id === item.id;
                return (
                  <button
                    key={item.id}
                    type="button"
                    role="tab"
                    aria-selected={selected}
                    onClick={() => setActiveId(item.id)}
                    className={`flex min-h-[38px] max-w-[230px] items-center gap-2 rounded-lg px-2 py-1 text-xs font-medium transition-colors whitespace-nowrap shrink-0 ${
                      selected
                        ? 'bg-[#111827] text-white'
                        : 'text-[#4B5563] hover:bg-[#F3F4F6] hover:text-[#111827]'
                    }`}
                  >
                    <img
                      src={item.originalDataUrl}
                      alt=""
                      className="h-6 w-6 shrink-0 rounded object-cover border border-black/10"
                    />
                    <span className="truncate">{item.name}</span>
                    <span
                      className={`font-mono text-[11px] tabular-nums ${
                        selected ? 'text-gray-300' : 'text-[#6B7280]'
                      }`}
                    >
                      {item.status === 'compressing'
                        ? '…'
                        : item.result
                        ? formatBytes(item.result.byteLength)
                        : formatBytes(item.originalSize)}
                    </span>
                  </button>
                );
              })}
            </div>

            <div className="flex flex-wrap items-center gap-1.5 shrink-0">
              <button
                type="button"
                onClick={() => singleInputRef.current?.click()}
                disabled={isCompressingAny}
                className="inline-flex min-h-[32px] items-center gap-1 rounded-lg border border-[#E4E7EC] px-2.5 py-1 text-xs font-medium text-[#374151] hover:bg-[#F7F8FA] disabled:opacity-45 whitespace-nowrap"
              >
                <FileUp className="h-3.5 w-3.5 text-[#6B7280]" aria-hidden="true" />
                <span>+ Single</span>
              </button>
              <button
                type="button"
                onClick={() => bulkInputRef.current?.click()}
                disabled={isCompressingAny}
                className="inline-flex min-h-[32px] items-center gap-1 rounded-lg border border-[#E4E7EC] px-2.5 py-1 text-xs font-medium text-[#374151] hover:border-[#1D4ED8] hover:text-[#1D4ED8] disabled:opacity-45 whitespace-nowrap"
              >
                <Files className="h-3.5 w-3.5 text-[#1D4ED8]" aria-hidden="true" />
                <span>+ Bulk</span>
              </button>
              <button
                type="button"
                onClick={handleClearAll}
                disabled={isCompressingAny}
                className="inline-flex min-h-[32px] items-center gap-1 rounded-lg border border-[#E4E7EC] px-2.5 py-1 text-xs font-medium text-[#6B7280] hover:border-red-200 hover:bg-red-50 hover:text-[#B91C1C] disabled:opacity-45 whitespace-nowrap"
              >
                <Trash2 className="h-3.5 w-3.5" aria-hidden="true" />
                <span>Clear</span>
              </button>
            </div>
          </div>
        )}

        {/* Empty drop state */}
        {!activeItem ? (
          <div
            onDragOver={(e) => {
              e.preventDefault();
              setIsDragging(true);
            }}
            onDragLeave={(e) => {
              e.preventDefault();
              setIsDragging(false);
            }}
            onDrop={(e) => {
              e.preventDefault();
              setIsDragging(false);
              if (e.dataTransfer.files?.length) {
                void handleFilesSelected(e.dataTransfer.files);
              }
            }}
            className={`mac-card flex min-h-[420px] flex-col items-center justify-center border-2 border-dashed p-6 text-center transition-colors sm:p-10 ${
              isDragging
                ? 'border-[#1D4ED8] bg-blue-50/50'
                : 'border-[#CBD5E1] bg-white hover:border-[#94A3B8]'
            }`}
          >
            <div className="mb-4 flex h-14 w-14 items-center justify-center rounded-2xl border border-[#BFDBFE] bg-[#EFF6FF] text-[#1D4ED8]">
              {isLoadingFiles ? (
                <Loader2 className="h-6 w-6 animate-spin" aria-hidden="true" />
              ) : (
                <ImageIcon className="h-6 w-6" aria-hidden="true" />
              )}
            </div>
            <h1 className="font-display text-xl font-bold tracking-tight text-[#111827] sm:text-2xl">
              Compress JPG, JPEG &amp; PNG under {targetLabel}
            </h1>
            <p className="mt-2 max-w-lg text-sm leading-relaxed text-[#4B5563]">
              Preserves full vibrant color and maximum sharpness while keeping your exact image
              format (<span className="font-mono font-semibold text-[#111827]">.jpg</span>,{' '}
              <span className="font-mono font-semibold text-[#111827]">.jpeg</span>,{' '}
              <span className="font-mono font-semibold text-[#111827]">.png</span>) or converting
              to another image type — 100% locally in your browser.
            </p>
            <div className="mt-6 flex w-full flex-col items-stretch justify-center gap-2.5 sm:w-auto sm:flex-row">
              <button
                type="button"
                disabled={isLoadingFiles}
                onClick={() => bulkInputRef.current?.click()}
                className="inline-flex min-h-[44px] items-center justify-center gap-2 rounded-xl bg-[#1D4ED8] px-5 py-2.5 text-sm font-semibold text-white shadow-[0_1px_2px_rgba(29,78,216,0.28)] transition-all hover:bg-[#1E40AF] active:scale-[0.98]"
              >
                <Files className="h-4 w-4" aria-hidden="true" />
                <span>Upload Images (JPG / PNG)</span>
              </button>
              <button
                type="button"
                disabled={isLoadingFiles}
                onClick={() => singleInputRef.current?.click()}
                className="inline-flex min-h-[44px] items-center justify-center gap-2 rounded-xl border border-black/[0.1] bg-white px-5 py-2.5 text-sm font-medium text-[#111827] transition-all hover:bg-[#F3F4F6] active:scale-[0.98]"
              >
                <FileUp className="h-4 w-4 text-[#4B5563]" aria-hidden="true" />
                <span>Single Image</span>
              </button>
            </div>
            <div className="mt-7 grid w-full max-w-xl grid-cols-1 gap-2.5 text-left sm:grid-cols-3">
              <div className="rounded-xl border border-black/[0.06] bg-[#F7F8FA] p-3">
                <p className="text-xs font-semibold text-[#111827]">Same Format Kept</p>
                <p className="mt-0.5 text-[11px] text-[#6B7280]">
                  JPG stays JPG, JPEG stays JPEG, PNG stays PNG with alpha.
                </p>
              </div>
              <div className="rounded-xl border border-black/[0.06] bg-[#F7F8FA] p-3">
                <p className="text-xs font-semibold text-[#111827]">Full-Color Smart Fit</p>
                <p className="mt-0.5 text-[11px] text-[#6B7280]">
                  Binary-searches Q97→Q78 at full resolution before scaling.
                </p>
              </div>
              <div className="rounded-xl border border-black/[0.06] bg-[#F7F8FA] p-3">
                <p className="text-xs font-semibold text-[#111827]">Zero Upload Privacy</p>
                <p className="mt-0.5 text-[11px] text-[#6B7280]">
                  Runs completely on your device. Batch zip download included.
                </p>
              </div>
            </div>
          </div>
        ) : (
          /* Visual Inspector & Results */
          <div className="mac-card overflow-hidden">
            {/* Header & Metric Summary */}
            <div className="flex flex-col gap-3 border-b border-black/[0.07] p-4 sm:flex-row sm:items-center sm:justify-between">
              <div className="min-w-0">
                <div className="flex flex-wrap items-center gap-2">
                  <h2 className="truncate font-display text-base font-semibold text-[#111827]">
                    {activeItem.name}
                  </h2>
                  <span className="rounded-md bg-[#F3F4F6] px-2 py-0.5 font-mono text-[11px] font-semibold text-[#374151]">
                    {formatBadgeLabel(activeItem.originalFormat)}
                    {activeItem.result
                      ? ` → ${formatBadgeLabel(activeItem.result.outputFormat)}`
                      : ''}
                  </span>
                  {activeItem.result?.hitTarget && (
                    <span className="inline-flex items-center gap-1 rounded-md bg-[#DCFCE7] px-2 py-0.5 font-mono text-[11px] font-semibold text-[#15803D]">
                      <CheckCircle2 className="h-3 w-3" aria-hidden="true" />
                      <span>≤ {formatBytes(activeItem.result.targetBytes)}</span>
                    </span>
                  )}
                </div>

                <div className="mt-1 flex flex-wrap items-center gap-x-3 gap-y-1 font-mono text-xs text-[#6B7280] tabular-nums">
                  <span>
                    {activeItem.originalWidth}×{activeItem.originalHeight} px
                    {activeItem.result &&
                      (activeItem.result.width !== activeItem.originalWidth ||
                        activeItem.result.height !== activeItem.originalHeight) && (
                        <>
                          {' '}→{' '}
                          <span className="font-semibold text-[#111827]">
                            {activeItem.result.width}×{activeItem.result.height} px
                          </span>
                        </>
                      )}
                  </span>
                  <span aria-hidden="true">·</span>
                  <span>
                    {formatBytes(activeItem.originalSize)}
                    {activeItem.result && (
                      <>
                        {' '}→{' '}
                        <span className="font-semibold text-[#111827]">
                          {formatBytes(activeItem.result.byteLength)}
                        </span>{' '}
                        {activeItem.result.byteLength < activeItem.originalSize && (
                          <span className="font-semibold text-[#15803D]">
                            (−
                            {calculateReductionPercent(
                              activeItem.originalSize,
                              activeItem.result.byteLength
                            )}
                            %)
                          </span>
                        )}
                      </>
                    )}
                  </span>
                  {activeItem.result && (
                    <>
                      <span aria-hidden="true">·</span>
                      <span className="text-[#374151]">{activeItem.result.strategy}</span>
                    </>
                  )}
                </div>
              </div>

              <div className="flex flex-wrap items-center gap-2 shrink-0">
                {activeItem.result && (
                  <button
                    type="button"
                    onClick={() => handleDownloadOne(activeItem)}
                    className="inline-flex min-h-[36px] items-center gap-1.5 rounded-xl bg-[#111827] px-3.5 py-1.5 text-xs font-semibold text-white transition-colors hover:bg-[#1F2937] whitespace-nowrap"
                  >
                    <Download className="h-3.5 w-3.5" aria-hidden="true" />
                    <span>Download .{activeItem.result.ext}</span>
                  </button>
                )}
                <button
                  type="button"
                  onClick={() => handleRemoveItem(activeItem.id)}
                  aria-label="Remove image"
                  title="Remove image"
                  className="inline-flex h-9 w-9 items-center justify-center rounded-xl border border-black/[0.08] bg-white text-[#6B7280] hover:border-red-200 hover:bg-red-50 hover:text-[#B91C1C]"
                >
                  <Trash2 className="h-4 w-4" aria-hidden="true" />
                </button>
              </div>
            </div>

            {/* Stale settings banner */}
            {isStale && activeItem.status !== 'compressing' && (
              <div className="flex flex-wrap items-center justify-between gap-2 border-b border-amber-200 bg-amber-50 px-4 py-2 text-xs text-amber-900">
                <span>
                  Settings changed ({targetLabel} ·{' '}
                  {settings.outputFormat === 'same'
                    ? 'Same type'
                    : formatBadgeLabel(settings.outputFormat)}
                  ). Re-compress to update this preview.
                </span>
                <button
                  type="button"
                  onClick={() => void handleCompressActive()}
                  disabled={!validation.valid || isCompressingAny}
                  className="rounded-lg bg-amber-600 px-2.5 py-1 font-semibold text-white hover:bg-amber-700 disabled:opacity-50"
                >
                  Re-compress
                </button>
              </div>
            )}

            {/* Status / note bar */}
            {activeItem.status === 'compressing' && (
              <div className="flex items-center gap-2 border-b border-[#BFDBFE] bg-[#EFF6FF] px-4 py-2.5 text-xs font-medium text-[#1E3A8A]">
                <Loader2 className="h-3.5 w-3.5 animate-spin text-[#1D4ED8]" aria-hidden="true" />
                <span>{activeItem.progressMessage ?? 'Compressing image…'}</span>
              </div>
            )}
            {activeItem.status === 'error' && activeItem.errorMessage && (
              <div className="border-b border-red-200 bg-red-50 px-4 py-2.5 text-xs font-medium text-[#B91C1C]">
                {activeItem.errorMessage}
              </div>
            )}
            {activeItem.result?.note && (
              <div className="border-b border-black/[0.06] bg-[#F7F8FA] px-4 py-2 text-xs text-[#4B5563]">
                {activeItem.result.note}
              </div>
            )}

            {/* Inspector Toolbar */}
            {activeItem.result && (
              <div className="flex flex-wrap items-center justify-between gap-2 border-b border-black/[0.07] bg-[#F9FAFB] px-4 py-2">
                <div className="mac-segmented inline-flex rounded-lg p-0.5">
                  {(
                    [
                      { id: 'split', label: 'Split' },
                      { id: 'side-by-side', label: 'Side by Side' },
                      { id: 'output', label: 'Output' },
                    ] as const
                  ).map((mode) => (
                    <button
                      key={mode.id}
                      type="button"
                      onClick={() => setInspectorMode(mode.id)}
                      className={`min-h-[28px] rounded-md px-2.5 text-[11px] font-semibold transition-all ${
                        inspectorMode === mode.id
                          ? 'mac-segmented-pill-active text-[#111827]'
                          : 'text-[#6B7280] hover:text-[#111827]'
                      }`}
                    >
                      {mode.label}
                    </button>
                  ))}
                </div>

                <div className="flex items-center gap-2">
                  <div className="mac-segmented inline-flex rounded-lg p-0.5">
                    {(['fit', '100', '150'] as const).map((z) => (
                      <button
                        key={z}
                        type="button"
                        onClick={() => setZoomMode(z)}
                        className={`min-h-[28px] rounded-md px-2 font-mono text-[11px] font-semibold transition-all ${
                          zoomMode === z
                            ? 'mac-segmented-pill-active text-[#111827]'
                            : 'text-[#6B7280] hover:text-[#111827]'
                        }`}
                      >
                        {z === 'fit' ? 'Fit' : `${z}%`}
                      </button>
                    ))}
                  </div>
                  <span className="hidden font-mono text-[11px] text-[#6B7280] sm:inline tabular-nums">
                    {activeItem.result.durationMs} ms
                  </span>
                </div>
              </div>
            )}

            {/* Preview Canvas */}
            <div className="overflow-auto bg-[#F1F3F5] p-3 sm:p-5">
              {!activeItem.result ? (
                <div className="flex flex-col items-center justify-center gap-3">
                  <div
                    className={`overflow-hidden rounded-xl border border-black/[0.08] shadow-xs ${
                      activeItem.hasAlpha ? CHECKERBOARD_CLASS : 'bg-white'
                    }`}
                  >
                    <img
                      src={activeItem.originalDataUrl}
                      alt={activeItem.name}
                      className="block max-h-[540px] w-auto object-contain"
                    />
                  </div>
                  {activeItem.status === 'ready' && (
                    <button
                      type="button"
                      onClick={() => void handleCompressActive()}
                      disabled={!validation.valid || isCompressingAny}
                      className="inline-flex min-h-[38px] items-center gap-2 rounded-xl bg-[#1D4ED8] px-4 py-2 text-xs font-semibold text-white hover:bg-[#1E40AF]"
                    >
                      Compress ≤ {targetLabel}
                    </button>
                  )}
                </div>
              ) : inspectorMode === 'split' ? (
                <div className="flex justify-center">
                  <div
                    ref={splitContainerRef}
                    onPointerDown={(e) => {
                      draggingSliderRef.current = true;
                      updateSplitFromClientX(e.clientX);
                    }}
                    className={`relative select-none overflow-hidden rounded-xl border border-black/[0.1] shadow-sm cursor-ew-resize ${
                      activeItem.hasAlpha ? CHECKERBOARD_CLASS : 'bg-white'
                    } ${zoomMode === 'fit' ? 'max-w-full' : 'shrink-0'}`}
                  >
                    {/* Base: Compressed Output */}
                    <img
                      src={activeItem.result.dataUrl}
                      alt={`Compressed ${activeItem.name}`}
                      draggable={false}
                      className={`block ${
                        zoomMode === 'fit' ? 'max-h-[560px] w-auto max-w-full' : zoomWidthClass
                      } object-contain`}
                    />
                    {/* Overlay: Original clipped from right */}
                    <img
                      src={activeItem.originalDataUrl}
                      alt={`Original ${activeItem.name}`}
                      draggable={false}
                      style={{ clipPath: `inset(0 ${100 - splitPercent}% 0 0)` }}
                      className="pointer-events-none absolute inset-0 h-full w-full object-contain"
                    />
                    {/* Labels */}
                    <span className="pointer-events-none absolute left-2.5 top-2.5 rounded-md bg-black/65 px-2 py-0.5 font-mono text-[10px] font-semibold text-white backdrop-blur-xs">
                      Original · {formatBytes(activeItem.originalSize)}
                    </span>
                    <span className="pointer-events-none absolute right-2.5 top-2.5 rounded-md bg-[#1D4ED8]/85 px-2 py-0.5 font-mono text-[10px] font-semibold text-white backdrop-blur-xs">
                      Output · {formatBytes(activeItem.result.byteLength)}
                    </span>
                    {/* Divider handle */}
                    <div
                      style={{ left: `${splitPercent}%` }}
                      className="pointer-events-none absolute inset-y-0 w-0.5 -translate-x-1/2 bg-white shadow-[0_0_6px_rgba(0,0,0,0.45)]"
                    >
                      <div className="absolute left-1/2 top-1/2 flex h-8 w-8 -translate-x-1/2 -translate-y-1/2 items-center justify-center rounded-full border border-black/10 bg-white text-[10px] font-bold text-[#111827] shadow-md">
                        ⇆
                      </div>
                    </div>
                  </div>
                </div>
              ) : inspectorMode === 'side-by-side' ? (
                <div className="grid grid-cols-1 gap-3 md:grid-cols-2">
                  <div className="space-y-1.5">
                    <p className="font-mono text-[11px] font-semibold text-[#4B5563]">
                      Original · {formatBytes(activeItem.originalSize)} ·{' '}
                      {activeItem.originalWidth}×{activeItem.originalHeight}
                    </p>
                    <div
                      className={`overflow-auto rounded-xl border border-black/[0.1] ${
                        activeItem.hasAlpha ? CHECKERBOARD_CLASS : 'bg-white'
                      }`}
                    >
                      <img
                        src={activeItem.originalDataUrl}
                        alt={`Original ${activeItem.name}`}
                        className={`block ${
                          zoomMode === 'fit' ? 'max-h-[480px] w-full' : zoomWidthClass
                        } object-contain`}
                      />
                    </div>
                  </div>
                  <div className="space-y-1.5">
                    <p className="font-mono text-[11px] font-semibold text-[#1D4ED8]">
                      Compressed · {formatBytes(activeItem.result.byteLength)} ·{' '}
                      {activeItem.result.width}×{activeItem.result.height}
                    </p>
                    <div
                      className={`overflow-auto rounded-xl border border-[#BFDBFE] ${
                        activeItem.hasAlpha && !activeItem.result.alphaFlattenedToWhite
                          ? CHECKERBOARD_CLASS
                          : 'bg-white'
                      }`}
                    >
                      <img
                        src={activeItem.result.dataUrl}
                        alt={`Compressed ${activeItem.name}`}
                        className={`block ${
                          zoomMode === 'fit' ? 'max-h-[480px] w-full' : zoomWidthClass
                        } object-contain`}
                      />
                    </div>
                  </div>
                </div>
              ) : (
                <div className="flex justify-center">
                  <div
                    className={`overflow-hidden rounded-xl border border-black/[0.1] shadow-sm ${
                      activeItem.hasAlpha && !activeItem.result.alphaFlattenedToWhite
                        ? CHECKERBOARD_CLASS
                        : 'bg-white'
                    }`}
                  >
                    <img
                      src={activeItem.result.dataUrl}
                      alt={`Compressed ${activeItem.name}`}
                      className={`block ${
                        zoomMode === 'fit' ? 'max-h-[560px] w-auto max-w-full' : zoomWidthClass
                      } object-contain`}
                    />
                  </div>
                </div>
              )}
            </div>

            {/* Collapsible Solver Pass Log */}
            {activeItem.result && activeItem.result.passes.length > 0 && (
              <div className="border-t border-black/[0.07] bg-white">
                <button
                  type="button"
                  onClick={() => setShowPasses((v) => !v)}
                  className="flex w-full items-center justify-between px-4 py-2.5 text-left text-xs font-medium text-[#4B5563] hover:bg-[#F9FAFB]"
                >
                  <span>
                    Compression passes ({activeItem.result.passes.length})
                  </span>
                  {showPasses ? (
                    <ChevronUp className="h-3.5 w-3.5" aria-hidden="true" />
                  ) : (
                    <ChevronDown className="h-3.5 w-3.5" aria-hidden="true" />
                  )}
                </button>
                {showPasses && (
                  <div className="overflow-x-auto border-t border-black/[0.06] px-4 py-2">
                    <table className="w-full min-w-[460px] text-left font-mono text-[11px] tabular-nums">
                      <thead>
                        <tr className="border-b border-black/[0.06] text-[#6B7280]">
                          <th className="py-1.5 pr-3">#</th>
                          <th className="py-1.5 pr-3">Strategy</th>
                          <th className="py-1.5 pr-3">Dimensions</th>
                          <th className="py-1.5 pr-3 text-right">Size</th>
                          <th className="py-1.5 text-right">Fits</th>
                        </tr>
                      </thead>
                      <tbody>
                        {activeItem.result.passes.map((p) => (
                          <tr key={p.pass} className="border-b border-black/[0.04] last:border-0">
                            <td className="py-1.5 pr-3 text-[#6B7280]">{p.pass}</td>
                            <td className="py-1.5 pr-3 text-[#111827]">{p.strategy}</td>
                            <td className="py-1.5 pr-3 text-[#4B5563]">
                              {p.width}×{p.height}
                            </td>
                            <td className="py-1.5 pr-3 text-right text-[#111827]">
                              {formatBytes(p.bytes)}
                            </td>
                            <td className="py-1.5 text-right font-semibold">
                              <span className={p.fits ? 'text-[#15803D]' : 'text-[#9CA3AF]'}>
                                {p.fits ? 'Yes' : 'Over'}
                              </span>
                            </td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                )}
              </div>
            )}
          </div>
        )}
      </div>
    </div>
  );
}
