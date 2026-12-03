import { ArrowRight } from 'lucide-react';
import { PORTAL_PRESETS } from '../data/presets';
import type { CompressionSettings, PortalPreset } from '../types/pdf';

interface PresetsViewProps {
  currentSettings: CompressionSettings;
  onApplyPreset: (preset: PortalPreset) => void;
}

const COLOR_LABELS = {
  auto: 'Auto Smart',
  color: 'Color',
  grayscale: 'Grayscale',
  'crisp-bw': 'Crisp B&W',
} as const;

const PRIORITY_LABELS = {
  balanced: 'Balanced',
  'sharp-text': 'Sharp Text',
  'smooth-photos': 'Photo Safe',
} as const;

export function PresetsView({ currentSettings, onApplyPreset }: PresetsViewProps) {
  return (
    <section aria-label="Portal compression presets" className="space-y-6">
      <div className="max-w-2xl space-y-1.5">
        <h1 className="font-display text-2xl font-bold tracking-tight text-[#111827] text-balance">
          Portal Target Presets
        </h1>
        <p className="text-sm leading-relaxed text-[#4B5563]">
          Apply calibrated target budgets and scan color profiles matched to strict
          government, university, and banking upload ceilings.
        </p>
      </div>

      <div className="grid grid-cols-1 gap-4 md:grid-cols-2">
        {PORTAL_PRESETS.map((preset) => {
          const isCurrent =
            currentSettings.targetValue === preset.targetValue &&
            currentSettings.targetUnit === preset.targetUnit &&
            currentSettings.colorMode === preset.colorMode &&
            currentSettings.priority === preset.priority;

          return (
            <div
              key={preset.id}
              className={`flex flex-col justify-between gap-5 rounded-xl border bg-white p-5 transition-colors ${
                isCurrent ? 'border-[#1D4ED8]' : 'border-[#E4E7EC]'
              }`}
            >
              <div className="space-y-2.5">
                <div className="flex items-baseline justify-between gap-4">
                  <h2 className="font-display text-base font-semibold text-[#111827]">
                    {preset.title}
                  </h2>
                  <span className="font-mono text-sm font-semibold text-[#1D4ED8] tabular-nums whitespace-nowrap">
                    ≤ {preset.targetValue} {preset.targetUnit}
                  </span>
                </div>

                <div className="flex flex-wrap items-center gap-1.5 text-xs text-[#6B7280]">
                  <span>{COLOR_LABELS[preset.colorMode]}</span>
                  <span aria-hidden="true">·</span>
                  <span>{PRIORITY_LABELS[preset.priority]}</span>
                  <span aria-hidden="true">·</span>
                  <span>{preset.organizationContext}</span>
                </div>

                <p className="text-xs leading-relaxed text-[#4B5563]">
                  {preset.description}
                </p>
              </div>

              <div className="flex items-center justify-between border-t border-[#ECEEF2] pt-3.5">
                <span className="text-xs text-[#6B7280]">
                  {isCurrent ? 'Currently active in Workspace' : 'Ready to apply'}
                </span>
                <button
                  type="button"
                  onClick={() => onApplyPreset(preset)}
                  className="inline-flex min-h-[38px] items-center gap-1.5 rounded-lg bg-[#111827] px-3.5 py-1.5 text-xs font-semibold text-white transition-colors hover:bg-[#1D4ED8] whitespace-nowrap focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#1D4ED8]"
                >
                  <span>Use {preset.targetValue} {preset.targetUnit} preset</span>
                  <ArrowRight className="h-3.5 w-3.5" aria-hidden="true" />
                </button>
              </div>
            </div>
          );
        })}
      </div>
    </section>
  );
}
