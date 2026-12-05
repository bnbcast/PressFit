import { useState } from 'react';
import { ChevronDown, ChevronUp, Loader2, SlidersHorizontal } from 'lucide-react';
import { QUICK_SIZE_TARGETS } from '../data/presets';
import type {
  CompressionPriority,
  CompressionSettings,
  PdfQueueItem,
  ScanColorMode,
  SizeUnit,
} from '../types/pdf';
import { formatBytes, formatTargetLabel, validateTargetSize } from '../utils/formatters';

interface ControlRailProps {
  settings: CompressionSettings;
  onChangeSettings: (next: CompressionSettings) => void;
  activeItem: PdfQueueItem | null;
  queueCount: number;
  isCompressingAny: boolean;
  onCompressActive: () => void;
  onCompressAll: () => void;
  onCloseMobile?: () => void;
}

const COLOR_MODES: Array<{ id: ScanColorMode; label: string; hint: string }> = [
  {
    id: 'auto',
    label: 'Auto',
    hint: 'Preserves vector text when present, or picks 1-bit CCITT G4 / 16-color indexed / JPEG for maximum readable DPI.',
  },
  {
    id: 'color',
    label: 'Color',
    hint: 'Preserves full color stamps, diagrams & photos using 64/16-color indexed, MRC crisp-text layering, and clean JPEG.',
  },
  {
    id: 'grayscale',
    label: 'Gray',
    hint: 'Uses sharp 2-bit anti-aliased grayscale or sharpened JPEG so tables and signatures stay crisp.',
  },
  {
    id: 'crisp-bw',
    label: 'Crisp B&W',
    hint: 'Adaptive 1-bit CCITT Group 4 — packs 120–200 DPI razor-sharp text even for 10–20 page PDFs in 200 KB.',
  },
];

const PRIORITY_MODES: Array<{ id: CompressionPriority; label: string }> = [
  { id: 'balanced', label: 'Balanced' },
  { id: 'sharp-text', label: 'Sharp Text' },
  { id: 'smooth-photos', label: 'Photo Safe' },
];

export function ControlRail({
  settings,
  onChangeSettings,
  activeItem,
  queueCount,
  isCompressingAny,
  onCompressActive,
  onCompressAll,
  onCloseMobile,
}: ControlRailProps) {
  const [showPasses, setShowPasses] = useState(false);

  const validation = validateTargetSize(settings.targetValue, settings.targetUnit);
  const targetLabel = formatTargetLabel(settings.targetValue, settings.targetUnit);
  const activeColorHint =
    COLOR_MODES.find((m) => m.id === settings.colorMode)?.hint ?? '';

  const isCompressingActive = activeItem?.status === 'compressing';
  const canCompressActive = Boolean(activeItem) && validation.valid && !isCompressingAny;
  const canCompressAll = queueCount > 1 && validation.valid && !isCompressingAny;

  const handleQuickTarget = (value: string, unit: SizeUnit) => {
    onChangeSettings({
      ...settings,
      targetValue: value,
      targetUnit: unit,
    });
  };

  return (
    <aside
      aria-label="Compression controls"
      className="mac-card flex flex-col gap-3.5 p-3.5 sm:gap-5 sm:p-5 lg:sticky lg:top-[76px] lg:max-h-[calc(100vh-140px)] lg:overflow-y-auto lg:self-start"
    >
      <div className="flex items-center justify-between border-b border-black/[0.07] pb-2.5 sm:pb-4">
        <div className="flex items-center gap-2">
          <SlidersHorizontal className="h-4 w-4 text-[#4B5563]" aria-hidden="true" />
          <h2 className="font-display text-base font-semibold text-[#111827]">
            Target Size Settings
          </h2>
        </div>
        <div className="flex items-center gap-2">
          {activeItem && (
            <span className="font-mono text-xs text-[#6B7280] tabular-nums">
              {activeItem.pageCount} {activeItem.pageCount === 1 ? 'page' : 'pages'}
            </span>
          )}
          {onCloseMobile && (
            <button
              type="button"
              onClick={onCloseMobile}
              className="rounded-lg border border-black/[0.08] bg-[#F5F5F7] px-2.5 py-1 text-xs font-semibold text-[#111827] lg:hidden"
            >
              Done
            </button>
          )}
        </div>
      </div>

      {/* Section 1: Exact Target File Size */}
      <div className="space-y-3">
        <div className="flex items-baseline justify-between">
          <label
            htmlFor="target-size-input"
            className="text-sm font-medium text-[#111827]"
          >
            Maximum output size
          </label>
          <span className="font-mono text-xs text-[#6B7280] tabular-nums">
            {validation.valid ? `≤ ${formatBytes(validation.targetBytes)}` : 'Invalid'}
          </span>
        </div>

        {/* Quick target buttons */}
        <div
          role="group"
          aria-label="Quick target sizes"
          className="mac-segmented grid grid-cols-5 gap-0.5 rounded-xl p-1 sm:gap-1"
        >
          {QUICK_SIZE_TARGETS.map((preset) => {
            const selected =
              settings.targetValue.trim() === preset.value &&
              settings.targetUnit === preset.unit;
            return (
              <button
                key={preset.label}
                type="button"
                onClick={() => handleQuickTarget(preset.value, preset.unit)}
                aria-pressed={selected}
                className={`min-h-[34px] rounded-lg px-0.5 py-1.5 font-mono text-[10px] font-medium transition-all duration-150 active:scale-[0.98] whitespace-nowrap min-[360px]:px-1 min-[360px]:text-[11px] focus-visible:outline-2 focus-visible:outline-offset-1 focus-visible:outline-[#1D4ED8] ${
                  selected
                    ? 'mac-segmented-pill-active font-semibold'
                    : 'text-[#4B5563] hover:text-[#111827]'
                }`}
              >
                {preset.label}
              </button>
            );
          })}
        </div>

        {/* Custom exact numeric target */}
        <div className="flex items-stretch gap-2">
          <input
            id="target-size-input"
            type="number"
            inputMode="decimal"
            min="10"
            step="any"
            value={settings.targetValue}
            onChange={(e) =>
              onChangeSettings({ ...settings, targetValue: e.target.value })
            }
            aria-invalid={!validation.valid}
            aria-describedby={!validation.valid ? 'target-size-error' : 'target-size-help'}
            placeholder="200"
            className={`min-h-[42px] w-full rounded-lg border bg-white px-3 py-2 font-mono text-sm text-[#111827] tabular-nums transition-colors focus:outline-none focus:ring-2 ${
              validation.valid
                ? 'border-[#D0D5DD] focus:border-[#1D4ED8] focus:ring-blue-100'
                : 'border-[#DC2626] focus:border-[#DC2626] focus:ring-red-100'
            }`}
          />
          <div
            role="group"
            aria-label="Size unit"
            className="flex shrink-0 rounded-lg border border-[#D0D5DD] bg-[#F7F8FA] p-0.5"
          >
            {(['KB', 'MB'] as const).map((unit) => {
              const active = settings.targetUnit === unit;
              return (
                <button
                  key={unit}
                  type="button"
                  onClick={() => onChangeSettings({ ...settings, targetUnit: unit })}
                  aria-pressed={active}
                  className={`min-w-[44px] rounded-md px-2.5 text-xs font-medium transition-colors focus-visible:outline-2 focus-visible:outline-[#1D4ED8] ${
                    active
                      ? 'bg-white text-[#111827] shadow-xs'
                      : 'text-[#6B7280] hover:text-[#111827]'
                  }`}
                >
                  {unit}
                </button>
              );
            })}
          </div>
        </div>

        {!validation.valid ? (
          <p
            id="target-size-error"
            role="alert"
            className="text-xs font-medium text-[#DC2626]"
          >
            {validation.error}
          </p>
        ) : (
          <p id="target-size-help" className="text-xs text-[#6B7280]">
            Solver fits the final PDF strictly at or below {targetLabel}.
          </p>
        )}
      </div>

      {/* Divider */}
      <div className="h-px bg-[#ECEEF2]" />

      {/* Section 2: Scan Color Mode */}
      <div className="space-y-2.5">
        <span className="block text-sm font-medium text-[#111827]">
          Scan color profile
        </span>
        <div
          role="group"
          aria-label="Scan color profile"
          className="mac-segmented grid grid-cols-2 gap-1 rounded-xl p-1 sm:grid-cols-4"
        >
          {COLOR_MODES.map((mode) => {
            const active = settings.colorMode === mode.id;
            return (
              <button
                key={mode.id}
                type="button"
                onClick={() => onChangeSettings({ ...settings, colorMode: mode.id })}
                aria-pressed={active}
                className={`min-h-[36px] rounded-lg px-1.5 py-1.5 text-xs font-medium transition-all duration-150 active:scale-[0.98] whitespace-nowrap focus-visible:outline-2 focus-visible:outline-offset-1 focus-visible:outline-[#1D4ED8] ${
                  active
                    ? 'mac-segmented-pill-active font-semibold'
                    : 'text-[#4B5563] hover:text-[#111827]'
                }`}
              >
                {mode.label}
              </button>
            );
          })}
        </div>
        <p className="text-xs leading-relaxed text-[#6B7280]">{activeColorHint}</p>
      </div>

      {/* Section 3: Resolution vs Smoothness Priority */}
      <div className="space-y-2.5">
        <span className="block text-sm font-medium text-[#111827]">
          Compression priority
        </span>
        <div
          role="group"
          aria-label="Compression priority"
          className="mac-segmented grid grid-cols-3 gap-1 rounded-xl p-1"
        >
          {PRIORITY_MODES.map((prio) => {
            const active = settings.priority === prio.id;
            return (
              <button
                key={prio.id}
                type="button"
                onClick={() => onChangeSettings({ ...settings, priority: prio.id })}
                aria-pressed={active}
                className={`min-h-[36px] rounded-lg px-2 py-1.5 text-xs font-medium transition-all duration-150 active:scale-[0.98] whitespace-nowrap focus-visible:outline-2 focus-visible:outline-offset-1 focus-visible:outline-[#1D4ED8] ${
                  active
                    ? 'mac-segmented-pill-active font-semibold'
                    : 'text-[#4B5563] hover:text-[#111827]'
                }`}
              >
                {prio.label}
              </button>
            );
          })}
        </div>
      </div>

      {/* Primary Action */}
      <div className="space-y-2.5 pt-1">
        <button
          type="button"
          onClick={onCompressActive}
          disabled={!canCompressActive}
          className="flex min-h-[44px] w-full items-center justify-center gap-2 rounded-lg bg-[#1D4ED8] px-4 py-2.5 text-sm font-semibold text-white transition-colors duration-150 hover:bg-[#1E40AF] disabled:cursor-not-allowed disabled:bg-[#CBD5E1] disabled:text-[#64748B] whitespace-nowrap focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#1D4ED8]"
        >
          {isCompressingActive ? (
            <>
              <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" />
              <span>Fitting to {targetLabel}…</span>
            </>
          ) : (
            <span>
              {activeItem
                ? `Compress to ${targetLabel}`
                : 'Add a PDF to compress'}
            </span>
          )}
        </button>

        {queueCount > 1 && (
          <button
            type="button"
            onClick={onCompressAll}
            disabled={!canCompressAll}
            className="flex min-h-[40px] w-full items-center justify-center rounded-lg border border-[#D0D5DD] bg-white px-4 py-2 text-sm font-medium text-[#111827] transition-colors hover:bg-[#F7F8FA] disabled:cursor-not-allowed disabled:opacity-50 whitespace-nowrap focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#1D4ED8]"
          >
            Compress all {queueCount} files to {targetLabel}
          </button>
        )}

        {/* Live solver progress */}
        {isCompressingActive && (
          <div className="space-y-1.5 pt-1" aria-live="polite">
            <div className="flex items-center justify-between font-mono text-[11px] tabular-nums">
              <span className="text-[#4B5563]">Progress</span>
              <span className="font-semibold text-[#1D4ED8]">
                {Math.max(4, Math.round((activeItem.progressState?.ratio ?? activeItem.progressRatio ?? 0.06) * 100))}%
              </span>
            </div>
            <div
              role="progressbar"
              aria-label="Compression progress"
              aria-valuemin={0}
              aria-valuemax={100}
              aria-valuenow={Math.max(
                4,
                Math.round((activeItem.progressState?.ratio ?? activeItem.progressRatio ?? 0.06) * 100)
              )}
              className="h-2 w-full overflow-hidden rounded-full bg-[#E4E7EC]"
            >
              <div
                className="h-full rounded-full bg-[#1D4ED8] transition-all duration-200 ease-out"
                style={{
                  width: `${Math.max(
                    4,
                    Math.round((activeItem.progressState?.ratio ?? activeItem.progressRatio ?? 0.06) * 100)
                  )}%`,
                }}
              />
            </div>
            <p className="font-mono text-[11px] text-[#4B5563] tabular-nums">
              {activeItem.progressState?.message || activeItem.progressMessage || 'Initializing solver…'}
            </p>
          </div>
        )}
      </div>

      {/* Expandable solver pass trace when a compressed result exists */}
      {activeItem?.result && activeItem.result.passes.length > 0 && (
        <div className="border-t border-[#ECEEF2] pt-3">
          <button
            type="button"
            onClick={() => setShowPasses((prev) => !prev)}
            aria-expanded={showPasses}
            className="flex w-full items-center justify-between text-xs font-medium text-[#4B5563] hover:text-[#111827] focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#1D4ED8]"
          >
            <span>
              Solver trace ({activeItem.result.passes.length} passes ·{' '}
              {(activeItem.result.durationMs / 1000).toFixed(2)}s)
            </span>
            {showPasses ? (
              <ChevronUp className="h-3.5 w-3.5" aria-hidden="true" />
            ) : (
              <ChevronDown className="h-3.5 w-3.5" aria-hidden="true" />
            )}
          </button>

          {showPasses && (
            <div className="mt-2.5 max-h-44 overflow-y-auto rounded-lg border border-[#ECEEF2] bg-[#F9FAFB] p-2">
              <table className="w-full font-mono text-[11px] tabular-nums">
                <thead>
                  <tr className="border-b border-[#E4E7EC] text-[#6B7280]">
                    <th className="py-1 text-left font-medium">#</th>
                    <th className="py-1 text-left font-medium">Mode</th>
                    <th className="py-1 text-right font-medium">DPI</th>
                    <th className="py-1 text-right font-medium">Size</th>
                  </tr>
                </thead>
                <tbody>
                  {activeItem.result.passes.map((p) => (
                    <tr
                      key={p.pass}
                      className="border-b border-[#F1F3F6] last:border-none"
                    >
                      <td className="py-1 text-[#6B7280]">{p.pass}</td>
                      <td className="py-1 text-left text-[#4B5563]">
                        {p.codecLabel ?? `Q ${Math.round(p.quality * 100)}%`}
                      </td>
                      <td className="py-1 text-right text-[#111827]">{p.dpi}</td>
                      <td
                        className={`py-1 text-right font-medium ${
                          p.fits ? 'text-[#16A34A]' : 'text-[#6B7280]'
                        }`}
                      >
                        {formatBytes(p.bytes)}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </div>
      )}
    </aside>
  );
}
