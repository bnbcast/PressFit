import { lazy, Suspense, useMemo, useState } from 'react';
import {
  ArrowRight,
  CheckCircle2,
  ChevronDown,
  FileCheck2,
  FilePenLine,
  Film,
  Lock,
  ShieldCheck,
} from 'lucide-react';
import { PDF_TOOL_CATALOG } from '../data/pdfToolCatalog';
import { PORTAL_PRESETS, QUICK_SIZE_TARGETS } from '../data/presets';
import type { RealPdfComparePair } from '../remotion/videoCatalog';
import type {
  CompressionPriority,
  CompressionSettings,
  PdfToolId,
  PortalPreset,
  ScanColorMode,
  SizeUnit,
} from '../types/pdf';
import { loadRemotionShowcaseModule, preloadSection } from '../utils/tabPreloaders';
import { BrandMark } from './BrandMark';

const RemotionShowcaseSection = lazy(() =>
  loadRemotionShowcaseModule().then((m) => ({ default: m.RemotionShowcaseSection }))
);

interface ProductViewProps {
  isActive?: boolean;
  onOpenWorkspace: () => void;
  onOpenEditor: () => void;
  onOpenGuide: () => void;
  onApplyPreset: (preset: PortalPreset) => void;
  onLaunchWithSettings: (next: CompressionSettings) => void;
  onOpenTool: (tool: PdfToolId) => void;
  workspaceComparePair?: RealPdfComparePair | null;
}

interface BenchmarkRow {
  profile: string;
  pages: string;
  inputSize: string;
  target: string;
  codec: string;
  outputSize: string;
  presetId: string;
}

const BENCHMARKS: BenchmarkRow[] = [
  {
    profile: 'Stamped registration & tax packet',
    pages: '3 pages',
    inputSize: '1.84 MB',
    target: '≤ 200 KB',
    codec: '16-Color Crisp Indexed',
    outputSize: '186.4 KB',
    presetId: 'academic-200kb',
  },
  {
    profile: 'Scanned product spec with light-gray tables',
    pages: '14 pages',
    inputSize: '3.86 MB',
    target: '≤ 200 KB',
    codec: 'Crisp 1-Bit CCITT G4',
    outputSize: '152.7 KB',
    presetId: 'govt-100kb',
  },
  {
    profile: 'HR onboarding ID & signed attestation',
    pages: '2 pages',
    inputSize: '2.35 MB',
    target: '≤ 100 KB',
    codec: '2-Bit Sharp Grayscale',
    outputSize: '94.8 KB',
    presetId: 'govt-100kb',
  },
  {
    profile: 'Digital report with embedded chart images',
    pages: '8 pages',
    inputSize: '1.42 MB',
    target: '≤ 300 KB',
    codec: 'Vector Text Preserved',
    outputSize: '141.2 KB',
    presetId: 'banking-300kb',
  },
];

interface WorkflowCard {
  id: string;
  ceiling: string;
  title: string;
  documents: string;
  engineStrategy: string;
  presetId: string;
}

const SUBMISSION_WORKFLOWS: WorkflowCard[] = [
  {
    id: 'govt',
    ceiling: '≤ 100 KB',
    title: 'Government & Visa Portals',
    documents: 'Immigration forms, civil certificates, tax schedules',
    engineStrategy: 'Crisp 1-Bit CCITT G4 removes scanner gray noise so fine numerals stay sharp.',
    presetId: 'govt-100kb',
  },
  {
    id: 'academic',
    ceiling: '≤ 200 KB',
    title: 'University & Job Applications',
    documents: 'Academic transcripts, signed resumes, reference letters',
    engineStrategy: '2-Bit anti-aliased grayscale keeps dense tables and handwritten signatures intact.',
    presetId: 'academic-200kb',
  },
  {
    id: 'banking',
    ceiling: '≤ 300 KB',
    title: 'Banking & KYC Identity',
    documents: 'Passports, national IDs, official colored ink seals',
    engineStrategy: 'Color-safe routing preserves stamps and portraits without blowing past 300 KB.',
    presetId: 'banking-300kb',
  },
  {
    id: 'legal',
    ceiling: '≤ 500 KB',
    title: 'Contracts & Client Delivery',
    documents: 'Multi-page agreements, audited invoices, technical specs',
    engineStrategy: 'Strips bloated scanner streams while retaining print-grade clarity for sharing.',
    presetId: 'email-500kb',
  },
];

interface PipelineStep {
  step: string;
  title: string;
  detail: string;
}

const PIPELINE_STEPS: PipelineStep[] = [
  {
    step: '01',
    title: 'Inspect Structure',
    detail: 'Reads page count, exact A4/Letter dimensions, and detects native vector text vs. raster scans.',
  },
  {
    step: '02',
    title: 'Normalize & Clean',
    detail: 'Estimates paper luminance without ink contamination, preserves table ridges, and despeckles noise.',
  },
  {
    step: '03',
    title: 'Binary Search Fit',
    detail: 'Tests real assembled PDF bytes across a 21-step DPI ladder to maximize sharpness under your cap.',
  },
  {
    step: '04',
    title: 'Verify & Export',
    detail: 'Inspect at 100%–150% split zoom and save a standards-compliant PDF directly from local memory.',
  },
];

interface FaqItem {
  question: string;
  answer: string;
}

const FAQ_ITEMS: FaqItem[] = [
  {
    question: 'Why does PressDocumentFit stay legible at 100 KB or 200 KB when other compressors blur text?',
    answer:
      'Generic compressors lower JPEG quality across the whole page, which creates blocky artifacts around small fonts and erases faint table borders. PressDocumentFit detects document structure and automatically routes text-heavy scans to 1-bit ITU-T T.6 CCITT Group 4, 2-bit anti-aliased grayscale, or 16-color indexed codecs so it can afford much higher DPI inside the same byte ceiling.',
  },
  {
    question: 'Will thin light-gray table lines and shaded headers survive compression?',
    answer:
      'Yes. Our ink-immune background estimator separates gray paper noise from real strokes, while directional ridge detection reinforces horizontal and vertical 1 px table borders and corners without flooding light header fills.',
  },
  {
    question: 'Are my passports, tax returns, or signed contracts ever uploaded to a server?',
    answer:
      'Never. Every stage—PDF parsing, canvas rasterization, binarization, CCITT Group 4 encoding, and final PDF object assembly—executes strictly inside your browser memory. Closing the tab clears all document buffers immediately.',
  },
  {
    question: 'What happens if a very long color scan cannot physically fit inside 100 KB?',
    answer:
      'PressDocumentFit never silently breaks your file or leaves you guessing. If the target falls below the physical floor of the selected color mode, it delivers the smallest readable file it reached, flags the exact byte count clearly, and offers a one-click re-compression into Crisp B&W (CCITT G4) to fit under the cap.',
  },
  {
    question: 'Can I normalize multiple scanned PDFs to the same portal size cap at once?',
    answer:
      'Yes. Drop an entire folder of PDFs into the Workspace or Batch Queue, set one target ceiling (for example 200 KB), and compress all files sequentially with live per-file and overall batch progress bars.',
  },
];

type PageTier = 'short' | 'medium' | 'long';
type DocKind = 'tables' | 'stamped' | 'digital';

const PAGE_TIERS: Array<{ id: PageTier; label: string; avgPages: number }> = [
  { id: 'short', label: '1–3 pages', avgPages: 2 },
  { id: 'medium', label: '4–10 pages', avgPages: 7 },
  { id: 'long', label: '11–20 pages', avgPages: 14 },
];

const DOC_KINDS: Array<{ id: DocKind; label: string }> = [
  { id: 'tables', label: 'Forms & Tables' },
  { id: 'stamped', label: 'Color & Stamps' },
  { id: 'digital', label: 'Digital PDF' },
];

export function ProductView({
  isActive = true,
  onOpenWorkspace,
  onOpenEditor,
  onOpenGuide,
  onApplyPreset,
  onLaunchWithSettings,
  onOpenTool,
  workspaceComparePair = null,
}: ProductViewProps) {
  const [plannerTarget, setPlannerTarget] = useState<{ value: string; unit: SizeUnit }>({
    value: '200',
    unit: 'KB',
  });
  const [plannerPages, setPlannerPages] = useState<PageTier>('medium');
  const [plannerDocKind, setPlannerDocKind] = useState<DocKind>('tables');
  const [openFaqIdx, setOpenFaqIdx] = useState<number | null>(0);

  const handleSelectBenchmarkPreset = (presetId: string) => {
    const found = PORTAL_PRESETS.find((p) => p.id === presetId);
    if (found) {
      onApplyPreset(found);
    } else {
      onOpenWorkspace();
    }
  };

  const plannerRecommendation = useMemo(() => {
    const targetKb =
      plannerTarget.unit === 'MB'
        ? Number(plannerTarget.value) * 1024
        : Number(plannerTarget.value);
    const tier = PAGE_TIERS.find((t) => t.id === plannerPages) ?? PAGE_TIERS[1];
    const kbPerPage = targetKb / tier.avgPages;

    let colorMode: ScanColorMode = 'auto';
    let priority: CompressionPriority = 'balanced';
    let codecLabel = 'Crisp 1-Bit CCITT G4';
    let dpiRange = '150–200 DPI';
    let note = 'Adaptive binarization with table-ridge preservation keeps fine print sharp.';

    if (plannerDocKind === 'digital') {
      colorMode = 'auto';
      priority = 'sharp-text';
      codecLabel = 'Vector Text Preserved';
      dpiRange = 'Infinite text · 120–180 DPI images';
      note = 'Keeps native searchable fonts untouched and recompresses only embedded rasters.';
    } else if (plannerDocKind === 'stamped') {
      if (kbPerPage >= 90) {
        colorMode = 'color';
        priority = 'smooth-photos';
        codecLabel = 'Sharpened Color JPEG';
        dpiRange = '140–180 DPI';
        note = 'Full RGB fidelity for wet stamps, seals, and portrait IDs.';
      } else if (kbPerPage >= 30) {
        colorMode = 'color';
        priority = 'balanced';
        codecLabel = '64-Color / 16-Color Indexed';
        dpiRange = '135–185 DPI';
        note = 'Preserves red/blue official stamps and clean white paper at high DPI with zero JPEG ringing.';
      } else {
        colorMode = 'color';
        priority = 'sharp-text';
        codecLabel = 'MRC Crisp Text + Color';
        dpiRange = '115–155 DPI';
        note = 'Separates razor-sharp 1-bit text over a clean color layer to preserve stamps & signatures at tight caps.';
      }
    } else {
      // Forms & Tables
      if (kbPerPage >= 80) {
        colorMode = 'grayscale';
        priority = 'balanced';
        codecLabel = '2-Bit Sharp Grayscale';
        dpiRange = '160–210 DPI';
        note = 'Smooth anti-aliased strokes with zero background grain and clean table grids.';
      } else {
        colorMode = 'crisp-bw';
        priority = 'sharp-text';
        codecLabel = 'Crisp 1-Bit CCITT G4';
        dpiRange = kbPerPage >= 18 ? '150–195 DPI' : '115–150 DPI';
        note = 'Lossless bi-level fax encoding fits 10–20 dense tabular pages cleanly under cap.';
      }
    }

    return {
      kbPerPage,
      colorMode,
      priority,
      codecLabel,
      dpiRange,
      note,
      targetLabel: `${plannerTarget.value} ${plannerTarget.unit}`,
    };
  }, [plannerDocKind, plannerPages, plannerTarget]);

  const handleLaunchPlannedConfig = () => {
    onLaunchWithSettings({
      targetValue: plannerTarget.value,
      targetUnit: plannerTarget.unit,
      colorMode: plannerRecommendation.colorMode,
      priority: plannerRecommendation.priority,
    });
  };

  return (
    <div className="space-y-10 pb-8 sm:space-y-16 sm:pb-10">
      {/* 1. Hero Section — Asymmetric 2-Column Split + Full-Width Proof Strip */}
      <section aria-label="Product overview" className="space-y-4 sm:space-y-6">
        <div className="grid grid-cols-1 items-stretch gap-4 sm:gap-6 lg:grid-cols-[1.15fr_0.85fr] lg:gap-8">
          {/* Left Focal Narrative */}
          <div className="mac-card flex flex-col justify-between p-4 sm:p-8 lg:p-10">
            <div className="space-y-3.5 sm:space-y-5">
              <div className="hidden items-center gap-2.5 sm:flex">
                <BrandMark className="h-7 w-7 shrink-0" />
                <span className="font-display text-lg font-bold tracking-tight text-[#111827]">
                  PressDocumentFit
                </span>
              </div>

              <p className="text-[11px] font-medium text-[#4B5563] sm:text-xs">
                Browser-local PDF compression · Strict KB ceiling solver · Zero server uploads
              </p>

              <h1
                className="font-display font-bold tracking-tight text-[#111827] text-balance"
                style={{ fontSize: 'clamp(1.75rem, 4vw, 3.35rem)', lineHeight: 1.1 }}
              >
                Hit exact PDF size limits without ruining readability.
              </h1>

              <p className="max-w-xl text-sm leading-relaxed text-[#4B5563] sm:text-base">
                PressDocumentFit shrinks multi-megabyte scanned PDFs to strict submission caps like
                200 KB or 100 KB. Instead of blind quality sliders that blur fine print and
                erase table grids, its binary-search engine picks the sharpest codec and
                highest readable DPI that fits your exact byte budget.
              </p>
            </div>

            <div className="mt-5 flex flex-col gap-2 pt-2 sm:mt-8 sm:flex-row sm:flex-wrap sm:items-center sm:gap-3">
              <button
                type="button"
                onClick={onOpenWorkspace}
                className="inline-flex min-h-[42px] w-full items-center justify-center gap-2 rounded-xl bg-[#1D4ED8] px-5 py-2.5 text-sm font-semibold text-white shadow-[0_1px_2px_rgba(29,78,216,0.28),inset_0_1px_0_rgba(255,255,255,0.18)] transition-all duration-150 hover:bg-[#1E40AF] active:scale-[0.98] active:bg-[#1E3A8A] whitespace-nowrap sm:w-auto focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#1D4ED8]"
              >
                <span>Open Compressor</span>
                <ArrowRight className="h-4 w-4" aria-hidden="true" />
              </button>

              <div className="grid grid-cols-2 gap-2 sm:contents">
                <button
                  type="button"
                  onClick={onOpenEditor}
                  onMouseEnter={() => preloadSection('editor')}
                  onFocus={() => preloadSection('editor')}
                  className="inline-flex min-h-[40px] items-center justify-center gap-1.5 rounded-xl border border-black/[0.09] bg-white px-3 py-2 text-xs font-medium text-[#111827] shadow-[0_1px_2px_rgba(0,0,0,0.03)] transition-all duration-150 hover:bg-[#F5F5F7] active:scale-[0.98] whitespace-nowrap sm:min-h-[42px] sm:gap-2 sm:px-4 sm:py-2.5 sm:text-sm focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#1D4ED8]"
                >
                  <FilePenLine className="h-3.5 w-3.5 text-[#1D4ED8] sm:h-4 sm:w-4" aria-hidden="true" />
                  <span>PDF Editor</span>
                </button>

                <button
                  type="button"
                  onClick={() => {
                    document
                      .getElementById('showcase-films')
                      ?.scrollIntoView({ behavior: 'smooth', block: 'start' });
                  }}
                  className="inline-flex min-h-[40px] items-center justify-center gap-1.5 rounded-xl border border-black/[0.09] bg-white px-3 py-2 text-xs font-medium text-[#111827] shadow-[0_1px_2px_rgba(0,0,0,0.03)] transition-all duration-150 hover:bg-[#F5F5F7] active:scale-[0.98] whitespace-nowrap sm:min-h-[42px] sm:gap-2 sm:px-4 sm:py-2.5 sm:text-sm focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#1D4ED8]"
                >
                  <Film className="h-3.5 w-3.5 text-[#1D4ED8] sm:h-4 sm:w-4" aria-hidden="true" />
                  <span>30s Demo</span>
                </button>
              </div>
            </div>
          </div>

          {/* Right Architectural Proof Card — Before / After Schematic */}
          <div className="mac-card flex flex-col justify-between p-4 sm:p-7">
            <div className="flex items-center justify-between gap-2 border-b border-[#ECEEF2] pb-3 text-xs">
              <span className="truncate font-semibold text-[#111827]">
                14-Page Scanned Spec · ≤ 200 KB
              </span>
              <span className="shrink-0 font-mono font-semibold text-[#16A34A] tabular-nums">-96.1%</span>
            </div>

            {/* Clean architectural miniature comparison */}
            <div className="my-4 grid grid-cols-2 gap-2.5 sm:my-5 sm:gap-3">
              <div className="rounded-lg border border-[#E4E7EC] bg-[#F9FAFB] p-2.5 sm:p-3.5">
                <div className="flex flex-col gap-0.5 text-[11px] text-[#6B7280] sm:flex-row sm:items-baseline sm:justify-between">
                  <span>Original</span>
                  <span className="font-mono font-semibold text-[#111827] tabular-nums">
                    3.86 MB
                  </span>
                </div>
                <svg
                  viewBox="0 0 180 120"
                  role="img"
                  aria-label="Original dense multi-page scanned specification document"
                  className="mt-2.5 w-full rounded border border-[#E4E7EC] bg-white"
                >
                  <rect x="12" y="12" width="94" height="7" rx="1" fill="#1E293B" />
                  <rect x="12" y="24" width="66" height="4" rx="1" fill="#94A3B8" />
                  <rect x="12" y="36" width="156" height="14" fill="#F1F5F9" />
                  <rect
                    x="12"
                    y="36"
                    width="156"
                    height="68"
                    fill="none"
                    stroke="#CBD5E1"
                    strokeWidth="1.2"
                  />
                  <line x1="12" y1="50" x2="168" y2="50" stroke="#CBD5E1" strokeWidth="1.2" />
                  <line x1="12" y1="68" x2="168" y2="68" stroke="#E2E8F0" strokeWidth="1" />
                  <line x1="12" y1="86" x2="168" y2="86" stroke="#E2E8F0" strokeWidth="1" />
                  <line x1="56" y1="36" x2="56" y2="104" stroke="#CBD5E1" strokeWidth="1" />
                  <line x1="118" y1="36" x2="118" y2="104" stroke="#CBD5E1" strokeWidth="1" />
                  <rect x="18" y="41" width="24" height="4" fill="#0F172A" />
                  <rect x="64" y="41" width="40" height="4" fill="#0F172A" />
                  <rect x="125" y="41" width="32" height="4" fill="#0F172A" />
                  <rect x="18" y="57" width="28" height="3.5" fill="#475569" />
                  <rect x="64" y="57" width="44" height="3.5" fill="#475569" />
                  <rect x="125" y="57" width="30" height="3.5" fill="#475569" />
                  <rect x="18" y="75" width="28" height="3.5" fill="#475569" />
                  <rect x="64" y="75" width="38" height="3.5" fill="#475569" />
                  <rect x="125" y="75" width="34" height="3.5" fill="#475569" />
                  <rect x="18" y="93" width="28" height="3.5" fill="#475569" />
                  <rect x="64" y="93" width="42" height="3.5" fill="#475569" />
                  <rect x="125" y="93" width="26" height="3.5" fill="#475569" />
                </svg>
                <p className="mt-2 font-mono text-[11px] text-[#6B7280] tabular-nums">
                  150 DPI · Uncompressed scan
                </p>
              </div>

              <div className="rounded-lg border border-[#BFDBFE] bg-[#EFF6FF]/40 p-2.5 sm:p-3.5">
                <div className="flex flex-col gap-0.5 text-[11px] text-[#1E3A8A] sm:flex-row sm:items-baseline sm:justify-between">
                  <span className="truncate">PressDocumentFit</span>
                  <span className="font-mono font-semibold text-[#16A34A] tabular-nums">
                    152.7 KB
                  </span>
                </div>
                <svg
                  viewBox="0 0 180 120"
                  role="img"
                  aria-label="Compressed PDF preserving unbroken table borders and sharp text under 200 KB"
                  className="mt-2.5 w-full rounded border border-[#93C5FD] bg-white"
                >
                  <rect x="12" y="12" width="94" height="7" rx="0.5" fill="#0F172A" />
                  <rect x="12" y="24" width="66" height="4" rx="0.5" fill="#334155" />
                  <rect
                    x="12"
                    y="36"
                    width="156"
                    height="68"
                    fill="none"
                    stroke="#0F172A"
                    strokeWidth="1.2"
                  />
                  <line x1="12" y1="50" x2="168" y2="50" stroke="#0F172A" strokeWidth="1.2" />
                  <line x1="12" y1="68" x2="168" y2="68" stroke="#334155" strokeWidth="1" />
                  <line x1="12" y1="86" x2="168" y2="86" stroke="#334155" strokeWidth="1" />
                  <line x1="56" y1="36" x2="56" y2="104" stroke="#0F172A" strokeWidth="1" />
                  <line x1="118" y1="36" x2="118" y2="104" stroke="#0F172A" strokeWidth="1" />
                  <rect x="18" y="41" width="24" height="4" fill="#0F172A" />
                  <rect x="64" y="41" width="40" height="4" fill="#0F172A" />
                  <rect x="125" y="41" width="32" height="4" fill="#0F172A" />
                  <rect x="18" y="57" width="28" height="3.5" fill="#111827" />
                  <rect x="64" y="57" width="44" height="3.5" fill="#111827" />
                  <rect x="125" y="57" width="30" height="3.5" fill="#111827" />
                  <rect x="18" y="75" width="28" height="3.5" fill="#111827" />
                  <rect x="64" y="75" width="38" height="3.5" fill="#111827" />
                  <rect x="125" y="75" width="34" height="3.5" fill="#111827" />
                  <rect x="18" y="93" width="28" height="3.5" fill="#111827" />
                  <rect x="64" y="93" width="42" height="3.5" fill="#111827" />
                  <rect x="125" y="93" width="26" height="3.5" fill="#111827" />
                </svg>
                <p className="mt-2 font-mono text-[11px] text-[#1E3A8A] tabular-nums">
                  1-Bit CCITT G4 · Tables intact
                </p>
              </div>
            </div>

            <div className="flex items-center justify-between border-t border-[#ECEEF2] pt-3.5 text-xs text-[#4B5563]">
              <span className="inline-flex items-center gap-1.5 font-medium text-[#15803D]">
                <CheckCircle2 className="h-3.5 w-3.5" aria-hidden="true" />
                <span>Verified strictly ≤ 200.0 KB</span>
              </span>
              <span className="font-mono text-[#6B7280] tabular-nums">5 solver passes</span>
            </div>
          </div>
        </div>

        {/* Full-Width 4-Column Quantitative Proof Strip */}
        <div className="grid grid-cols-2 gap-px overflow-hidden rounded-2xl border border-black/[0.08] bg-[#ECEEF2] shadow-[0_1px_3px_rgba(15,23,42,0.04)] sm:grid-cols-4">
          <div className="bg-white p-3.5 sm:p-5">
            <div className="font-mono text-base font-bold text-[#111827] tabular-nums sm:text-xl">
              100 / 200 KB
            </div>
            <div className="mt-1 text-[11px] leading-snug text-[#6B7280] sm:text-xs">
              Exact ceiling binary search against real PDF output bytes
            </div>
          </div>
          <div className="bg-white p-3.5 sm:p-5">
            <div className="font-mono text-base font-bold text-[#111827] tabular-nums sm:text-xl">
              5 Codecs
            </div>
            <div className="mt-1 text-[11px] leading-snug text-[#6B7280] sm:text-xs">
              Vector, CCITT G4 1-bit, 2-bit Gray, 16-Color Indexed, JPEG
            </div>
          </div>
          <div className="bg-white p-3.5 sm:p-5">
            <div className="font-mono text-base font-bold text-[#111827] tabular-nums sm:text-xl">
              21-Step DPI
            </div>
            <div className="mt-1 text-[11px] leading-snug text-[#6B7280] sm:text-xs">
              Solves the highest readable resolution that fits your cap
            </div>
          </div>
          <div className="bg-white p-3.5 sm:p-5">
            <div className="font-mono text-base font-bold text-[#111827] tabular-nums sm:text-xl">
              0 Bytes Sent
            </div>
            <div className="mt-1 text-[11px] leading-snug text-[#6B7280] sm:text-xs">
              100% browser-local execution — files never touch a server
            </div>
          </div>
        </div>
      </section>

      {/* 2. Core Capabilities — Expanded 6-Card Asymmetric Bento Grid */}
      <section aria-label="Core capabilities" className="space-y-6">
        <div className="max-w-2xl">
          <h2 className="font-display text-2xl font-bold tracking-tight text-[#111827] text-balance sm:text-3xl">
            Engineered for strict upload portals and dense scanned documents.
          </h2>
          <p className="mt-2 text-sm leading-relaxed text-[#4B5563]">
            Government immigration forms, tax filings, bank KYC packets, and technical PRDs
            fail standard compressors because JPEG blurs small numerals at 200 KB.
          </p>
        </div>

        <div className="grid grid-cols-1 gap-4 lg:grid-cols-3">
          <article className="rounded-xl border border-[#E4E7EC] bg-white p-6 lg:col-span-2">
            <h3 className="font-display text-lg font-semibold text-[#111827]">
              01. Exact-byte binary search, not guesswork sliders
            </h3>
            <p className="mt-2.5 max-w-2xl text-sm leading-relaxed text-[#4B5563]">
              Enter any target limit—100 KB, 200 KB, 350 KB, or 1.5 MB—and PressDocumentFit runs a
              binary search over a 21-step DPI ladder and codec pipeline against the actual
              assembled PDF bytes. Every pass reports its exact DPI and output size in real
              time until the highest readable resolution fits cleanly under your cap.
            </p>
          </article>

          <article className="rounded-xl border border-[#E4E7EC] bg-white p-6">
            <h3 className="font-display text-lg font-semibold text-[#111827]">
              02. Unbroken table borders &amp; clean headers
            </h3>
            <p className="mt-2.5 text-sm leading-relaxed text-[#4B5563]">
              Ink-immune paper background estimation and directional ridge detection preserve
              thin light-gray table lines and diagram boxes right next to bold text, while
              despeckling removes JPEG ringing noise.
            </p>
          </article>

          <article className="rounded-xl border border-[#E4E7EC] bg-white p-6">
            <h3 className="font-display text-lg font-semibold text-[#111827]">
              03. Smart multi-codec clarity routing
            </h3>
            <p className="mt-2.5 text-sm leading-relaxed text-[#4B5563]">
              Auto mode evaluates your per-page byte budget and selects the optimal encoding
              between ITU-T T.6 CCITT Group 4, 2-bit anti-aliased grayscale, 16-color crisp
              indexed palettes, or unsharp-masked JPEG.
            </p>
          </article>

          <article className="rounded-xl border border-[#E4E7EC] bg-white p-6 lg:col-span-2">
            <h3 className="font-display text-lg font-semibold text-[#111827]">
              04. Native vector text preservation &amp; scanner stream cleanup
            </h3>
            <p className="mt-2.5 max-w-2xl text-sm leading-relaxed text-[#4B5563]">
              When a PDF contains selectable vector typography alongside heavy embedded charts
              or photos, PressDocumentFit preserves the vector text layer at infinite sharpness and
              recompresses only the image streams—eliminating unnecessary rasterization and
              bloat.
            </p>
          </article>

          <article className="rounded-xl border border-[#E4E7EC] bg-white p-6 lg:col-span-2">
            <h3 className="font-display text-lg font-semibold text-[#111827]">
              05. Transparent 4-stage progress &amp; split-compare zoom inspection
            </h3>
            <p className="mt-2.5 max-w-2xl text-sm leading-relaxed text-[#4B5563]">
              Track every stage—Inspect, Render, Fit Size, and Finalize—with a live progress
              bar, elapsed timer, and browser-tab status so you always know when output is
              ready. Drag the split divider at 100%–150% zoom to verify 8 pt numerals before
              downloading.
            </p>
          </article>

          <article className="rounded-xl border border-[#E4E7EC] bg-white p-6">
            <h3 className="font-display text-lg font-semibold text-[#111827]">
              06. Batch folder normalization &amp; portal presets
            </h3>
            <p className="mt-2.5 text-sm leading-relaxed text-[#4B5563]">
              Queue multiple scanned PDFs at once, apply one-click compliance profiles for
              visa, KYC, or academic portals, and export every fitted file with clean target
              filenames.
            </p>
          </article>
        </div>
      </section>

      {/* 2B. Complete Local PDF Toolkit Showcase */}
      <section aria-label="Browser-local PDF toolkit" className="space-y-4">
        <div className="flex flex-wrap items-end justify-between gap-4">
          <div className="max-w-2xl">
            <h2 className="font-display text-2xl font-bold tracking-tight text-[#111827]">
              Complete local PDF toolkit — chained into exact compression
            </h2>
            <p className="mt-1.5 text-sm text-[#4B5563]">
              Merge packets, extract page ranges, rotate sideways scans, pack photos into PDF,
              stamp watermarks, or strip private metadata—then send any output straight to the
              Exact-Size Compressor in one click.
            </p>
          </div>
          <button
            type="button"
            onClick={() => onOpenTool('merge')}
            onMouseEnter={() => preloadSection('tools')}
            onFocus={() => preloadSection('tools')}
            className="text-sm font-medium text-[#1D4ED8] hover:underline whitespace-nowrap"
          >
            Open PDF Tools Hub
          </button>
        </div>

        <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-4">
          <button
            type="button"
            onClick={onOpenEditor}
            onMouseEnter={() => preloadSection('editor')}
            onFocus={() => preloadSection('editor')}
            className="group flex flex-col justify-between rounded-xl border border-[#E4E7EC] bg-white p-5 text-left transition-colors hover:border-[#1D4ED8] focus-visible:outline-2 focus-visible:outline-[#1D4ED8]"
          >
            <div>
              <div className="flex items-center justify-between">
                <FilePenLine className="h-4 w-4 text-[#1D4ED8]" aria-hidden="true" />
                <ArrowRight
                  className="h-3.5 w-3.5 text-[#9CA3AF] transition-transform duration-150 group-hover:translate-x-0.5 group-hover:text-[#1D4ED8]"
                  aria-hidden="true"
                />
              </div>
              <h3 className="mt-3 font-display text-sm font-semibold text-[#111827]">
                PDF Editor
              </h3>
              <p className="mt-1 text-xs leading-relaxed text-[#6B7280]">
                Edit PDF text, images &amp; pages in-place
              </p>
            </div>
          </button>
          {PDF_TOOL_CATALOG.map((tool) => {
            const Icon = tool.icon;
            return (
              <button
                key={tool.id}
                type="button"
                onClick={() => onOpenTool(tool.id)}
                onMouseEnter={() => preloadSection('tools')}
                onFocus={() => preloadSection('tools')}
                className="group flex flex-col justify-between rounded-xl border border-[#E4E7EC] bg-white p-5 text-left transition-colors hover:border-[#1D4ED8] focus-visible:outline-2 focus-visible:outline-[#1D4ED8]"
              >
                <div>
                  <div className="flex items-center justify-between">
                    <Icon
                      className="h-4 w-4 text-[#1D4ED8]"
                      aria-hidden="true"
                    />
                    <ArrowRight
                      className="h-3.5 w-3.5 text-[#9CA3AF] transition-transform duration-150 group-hover:translate-x-0.5 group-hover:text-[#1D4ED8]"
                      aria-hidden="true"
                    />
                  </div>
                  <h3 className="mt-3 font-display text-sm font-semibold text-[#111827]">
                    {tool.label}
                  </h3>
                  <p className="mt-1 text-xs leading-relaxed text-[#6B7280]">
                    {tool.shortDesc}
                  </p>
                </div>
              </button>
            );
          })}
        </div>
      </section>

      {/* 3. Interactive Quick-Fit Target Planner */}
      <section aria-label="Interactive target planner" className="space-y-4">
        <div className="max-w-2xl">
          <h2 className="font-display text-2xl font-bold tracking-tight text-[#111827]">
            Plan your target ceiling before uploading
          </h2>
          <p className="mt-1.5 text-sm text-[#4B5563]">
            Preview how PressDocumentFit budgets bytes per page and selects a codec for your document
            profile, then launch the Workspace pre-configured.
          </p>
        </div>

        <div className="mac-card grid grid-cols-1 gap-5 p-4 sm:gap-6 sm:p-6 lg:grid-cols-[1.1fr_0.9fr] lg:p-7">
          {/* Interactive selectors */}
          <div className="space-y-4 sm:space-y-5">
            <div className="space-y-2">
              <span className="block text-xs font-semibold text-[#111827]">
                Portal size ceiling
              </span>
              <div
                role="group"
                aria-label="Choose target ceiling"
                className="mac-segmented grid grid-cols-5 gap-0.5 rounded-xl p-1 sm:gap-1"
              >
                {QUICK_SIZE_TARGETS.map((t) => {
                  const active =
                    plannerTarget.value === t.value && plannerTarget.unit === t.unit;
                  return (
                    <button
                      key={t.label}
                      type="button"
                      aria-pressed={active}
                      onClick={() => setPlannerTarget({ value: t.value, unit: t.unit })}
                      className={`min-h-[36px] rounded-lg px-0.5 font-mono text-[11px] font-medium transition-all duration-150 active:scale-[0.98] whitespace-nowrap sm:min-h-[38px] sm:px-2 sm:text-xs focus-visible:outline-2 focus-visible:outline-[#1D4ED8] ${
                        active
                          ? 'mac-segmented-pill-active font-semibold'
                          : 'text-[#4B5563] hover:text-[#111827]'
                      }`}
                    >
                      {t.label}
                    </button>
                  );
                })}
              </div>
            </div>

            <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
              <div className="space-y-2">
                <span className="block text-xs font-semibold text-[#111827]">
                  Approximate page count
                </span>
                <div
                  role="group"
                  aria-label="Choose page count range"
                  className="mac-segmented grid grid-cols-3 gap-0.5 rounded-xl p-1 sm:gap-1"
                >
                  {PAGE_TIERS.map((tier) => {
                    const active = plannerPages === tier.id;
                    return (
                      <button
                        key={tier.id}
                        type="button"
                        aria-pressed={active}
                        onClick={() => setPlannerPages(tier.id)}
                        className={`min-h-[36px] rounded-lg px-1 text-[11px] font-medium transition-all duration-150 active:scale-[0.98] whitespace-nowrap sm:min-h-[38px] sm:px-2 sm:text-xs focus-visible:outline-2 focus-visible:outline-[#1D4ED8] ${
                          active
                            ? 'mac-segmented-pill-active font-semibold'
                            : 'text-[#4B5563] hover:text-[#111827]'
                        }`}
                      >
                        {tier.label}
                      </button>
                    );
                  })}
                </div>
              </div>

              <div className="space-y-2">
                <span className="block text-xs font-semibold text-[#111827]">
                  Document type
                </span>
                <div
                  role="group"
                  aria-label="Choose document type"
                  className="mac-segmented grid grid-cols-3 gap-0.5 rounded-xl p-1 sm:gap-1"
                >
                  {DOC_KINDS.map((kind) => {
                    const active = plannerDocKind === kind.id;
                    return (
                      <button
                        key={kind.id}
                        type="button"
                        aria-pressed={active}
                        onClick={() => setPlannerDocKind(kind.id)}
                        className={`min-h-[36px] rounded-lg px-1 py-1 text-center text-[11px] font-medium leading-tight transition-all duration-150 active:scale-[0.98] sm:min-h-[38px] sm:px-2 sm:text-xs sm:whitespace-nowrap focus-visible:outline-2 focus-visible:outline-[#1D4ED8] ${
                          active
                            ? 'mac-segmented-pill-active font-semibold'
                            : 'text-[#4B5563] hover:text-[#111827]'
                        }`}
                      >
                        {kind.label}
                      </button>
                    );
                  })}
                </div>
              </div>
            </div>
          </div>

          {/* Calculated Engine Recommendation */}
          <div className="flex flex-col justify-between rounded-xl border border-[#E4E7EC] bg-[#F9FAFB] p-4 sm:p-5">
            <div className="space-y-3">
              <div className="flex items-baseline justify-between gap-2 border-b border-[#E4E7EC] pb-3">
                <span className="text-xs font-medium text-[#4B5563]">
                  Recommended engine path
                </span>
                <span className="shrink-0 font-mono text-xs font-semibold text-[#1D4ED8] tabular-nums">
                  ~{plannerRecommendation.kbPerPage.toFixed(1)} KB / pg
                </span>
              </div>

              <div className="grid grid-cols-2 gap-3 text-xs">
                <div>
                  <div className="text-[#6B7280]">Selected codec</div>
                  <div className="mt-0.5 font-semibold text-[#111827]">
                    {plannerRecommendation.codecLabel}
                  </div>
                </div>
                <div>
                  <div className="text-[#6B7280]">Expected clarity</div>
                  <div className="mt-0.5 font-mono font-semibold text-[#111827] tabular-nums">
                    {plannerRecommendation.dpiRange}
                  </div>
                </div>
              </div>

              <p className="text-xs leading-relaxed text-[#4B5563]">
                {plannerRecommendation.note}
              </p>
            </div>

            <div className="mt-5 pt-2">
              <button
                type="button"
                onClick={handleLaunchPlannedConfig}
                className="inline-flex min-h-[42px] w-full items-center justify-center gap-2 rounded-xl bg-[#1D4ED8] px-4 py-2 text-center text-xs font-semibold text-white shadow-[0_1px_2px_rgba(29,78,216,0.28)] transition-all duration-150 hover:bg-[#1E40AF] active:scale-[0.98] sm:whitespace-nowrap focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#1D4ED8]"
              >
                <span>
                  Open Workspace for ≤ {plannerRecommendation.targetLabel}
                </span>
                <ArrowRight className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
              </button>
            </div>
          </div>
        </div>
      </section>

      {/* 4. Built for Strict Submission Workflows */}
      <section aria-label="Submission workflows" className="space-y-4">
        <div className="flex flex-wrap items-end justify-between gap-4">
          <div className="max-w-2xl">
            <h2 className="font-display text-2xl font-bold tracking-tight text-[#111827]">
              Built for real submission portals
            </h2>
            <p className="mt-1.5 text-sm text-[#4B5563]">
              Pre-calibrated profiles match common institutional upload limits so you do not
              waste time testing settings manually.
            </p>
          </div>
          <button
            type="button"
            onClick={onOpenWorkspace}
            className="text-sm font-medium text-[#1D4ED8] hover:underline whitespace-nowrap"
          >
            Open Compressor
          </button>
        </div>

        <div className="grid grid-cols-1 gap-px overflow-hidden rounded-2xl border border-black/[0.08] bg-[#ECEEF2] shadow-[0_1px_3px_rgba(15,23,42,0.04)] sm:grid-cols-2 lg:grid-cols-4">
          {SUBMISSION_WORKFLOWS.map((wf) => (
            <div key={wf.id} className="flex flex-col justify-between bg-white p-4 sm:p-6">
              <div>
                <div className="font-mono text-xs font-semibold text-[#1D4ED8] tabular-nums">
                  {wf.ceiling}
                </div>
                <h3 className="mt-2 font-display text-base font-semibold text-[#111827]">
                  {wf.title}
                </h3>
                <p className="mt-1.5 text-xs font-medium text-[#374151]">{wf.documents}</p>
                <p className="mt-2 text-xs leading-relaxed text-[#6B7280]">
                  {wf.engineStrategy}
                </p>
              </div>
              <div className="mt-5 pt-2">
                <button
                  type="button"
                  onClick={() => handleSelectBenchmarkPreset(wf.presetId)}
                  className="inline-flex min-h-[34px] items-center gap-1 text-xs font-semibold text-[#1D4ED8] hover:text-[#1E40AF] hover:underline whitespace-nowrap focus-visible:outline-2 focus-visible:outline-[#1D4ED8]"
                >
                  <span>Load profile</span>
                  <ArrowRight className="h-3.5 w-3.5" aria-hidden="true" />
                </button>
              </div>
            </div>
          ))}
        </div>
      </section>

      {/* 5. Measured Compression Benchmarks (Claim-to-Proof Adjacency) */}
      <section aria-label="Compression benchmarks" className="space-y-4">
        <div className="max-w-2xl">
          <h2 className="font-display text-2xl font-bold tracking-tight text-[#111827]">
            Measured output across common portal ceilings
          </h2>
          <p className="mt-1.5 text-sm text-[#4B5563]">
            Select any benchmark profile to load its target limit and scan color mode directly
            in the Workspace.
          </p>
        </div>

        <div className="mac-card overflow-hidden">
          {/* Mobile stacked cards (< md) */}
          <div className="divide-y divide-[#ECEEF2] md:hidden">
            {BENCHMARKS.map((row) => (
              <div key={row.profile} className="space-y-2.5 p-4">
                <div className="flex items-start justify-between gap-2">
                  <div>
                    <div className="text-sm font-semibold text-[#111827]">{row.profile}</div>
                    <div className="text-xs text-[#6B7280]">{row.pages} · {row.codec}</div>
                  </div>
                  <span className="shrink-0 rounded-lg bg-[#F0FDF4] px-2 py-0.5 font-mono text-xs font-semibold text-[#16A34A] tabular-nums">
                    {row.outputSize}
                  </span>
                </div>
                <div className="flex items-center justify-between gap-2 pt-1 text-xs">
                  <span className="font-mono text-[#6B7280] tabular-nums">
                    {row.inputSize} → {row.target}
                  </span>
                  <button
                    type="button"
                    onClick={() => handleSelectBenchmarkPreset(row.presetId)}
                    className="inline-flex min-h-[32px] items-center gap-1 rounded-lg border border-black/[0.08] bg-white px-2.5 py-1 text-xs font-medium text-[#111827] transition-all duration-150 hover:border-[#1D4ED8] hover:text-[#1D4ED8] active:scale-[0.98] whitespace-nowrap"
                  >
                    <span>Use target</span>
                    <ArrowRight className="h-3 w-3" aria-hidden="true" />
                  </button>
                </div>
              </div>
            ))}
          </div>

          {/* Desktop table (md+) */}
          <div className="hidden overflow-x-auto md:block">
            <table className="w-full border-collapse text-left text-xs sm:text-sm">
              <thead>
                <tr className="border-b border-[#E4E7EC] bg-[#F9FAFB] text-[#6B7280]">
                  <th className="py-3 pr-4 pl-5 font-medium">Document Profile</th>
                  <th className="px-4 py-3 text-right font-medium">Input</th>
                  <th className="px-4 py-3 text-right font-medium">Ceiling</th>
                  <th className="px-4 py-3 font-medium">Selected Codec</th>
                  <th className="px-4 py-3 text-right font-medium">Output</th>
                  <th className="py-3 pr-5 pl-4 text-right font-medium">Preset</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-[#ECEEF2]">
                {BENCHMARKS.map((row) => (
                  <tr key={row.profile} className="hover:bg-[#F9FAFB]">
                    <td className="py-3.5 pr-4 pl-5">
                      <div className="font-medium text-[#111827]">{row.profile}</div>
                      <div className="text-xs text-[#6B7280]">{row.pages}</div>
                    </td>
                    <td className="px-4 py-3.5 text-right font-mono text-[#4B5563] tabular-nums whitespace-nowrap">
                      {row.inputSize}
                    </td>
                    <td className="px-4 py-3.5 text-right font-mono text-[#111827] tabular-nums whitespace-nowrap">
                      {row.target}
                    </td>
                    <td className="px-4 py-3.5 text-[#374151] whitespace-nowrap">
                      {row.codec}
                    </td>
                    <td className="px-4 py-3.5 text-right font-mono font-semibold text-[#16A34A] tabular-nums whitespace-nowrap">
                      {row.outputSize}
                    </td>
                    <td className="py-3.5 pr-5 pl-4 text-right whitespace-nowrap">
                      <button
                        type="button"
                        onClick={() => handleSelectBenchmarkPreset(row.presetId)}
                        className="inline-flex min-h-[32px] items-center gap-1 rounded-md border border-[#E4E7EC] bg-white px-2.5 py-1 text-xs font-medium text-[#111827] transition-colors hover:border-[#1D4ED8] hover:text-[#1D4ED8] whitespace-nowrap focus-visible:outline-2 focus-visible:outline-[#1D4ED8]"
                      >
                        <span>Use target</span>
                        <ArrowRight className="h-3 w-3" aria-hidden="true" />
                      </button>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      </section>

      {/* 6. 4-Stage Precision Pipeline */}
      <section aria-label="How the compression pipeline works" className="space-y-4">
        <div className="flex flex-wrap items-end justify-between gap-4">
          <div className="max-w-2xl">
            <h2 className="font-display text-2xl font-bold tracking-tight text-[#111827]">
              How the 4-stage precision solver works
            </h2>
            <p className="mt-1.5 text-sm text-[#4B5563]">
              Every compression pass is deterministic, observable in real time, and measured
              against final PDF bytes—never rough percentage estimates.
            </p>
          </div>
          <button
            type="button"
            onClick={onOpenGuide}
            className="text-sm font-medium text-[#1D4ED8] hover:underline whitespace-nowrap"
          >
            Read full technical guide
          </button>
        </div>

        <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-4">
          {PIPELINE_STEPS.map((item) => (
            <div
              key={item.step}
              className="rounded-xl border border-[#E4E7EC] bg-white p-5"
            >
              <div className="font-mono text-xs font-semibold text-[#1D4ED8] tabular-nums">
                Stage {item.step}
              </div>
              <h3 className="mt-2 font-display text-base font-semibold text-[#111827]">
                {item.title}
              </h3>
              <p className="mt-1.5 text-xs leading-relaxed text-[#4B5563]">{item.detail}</p>
            </div>
          ))}
        </div>
      </section>

      {/* 7. Privacy & Document Standards (Customer-Facing Trust Architecture) */}
      <section
        aria-label="Privacy and document compatibility standards"
        className="grid grid-cols-1 gap-4 sm:gap-6 lg:grid-cols-2"
      >
        <div className="mac-card p-5 sm:p-7">
          <div className="flex items-center gap-2.5 text-[#111827]">
            <Lock className="h-4 w-4 shrink-0 text-[#1D4ED8]" aria-hidden="true" />
            <h2 className="font-display text-base font-semibold sm:text-lg">
              Zero-Upload Local Privacy Architecture
            </h2>
          </div>
          <p className="mt-3 text-sm leading-relaxed text-[#4B5563]">
            Tax statements, passports, contracts, and medical records should never be uploaded
            to third-party conversion servers. PressDocumentFit executes PDF rasterization, adaptive
            binarization, ITU-T T.6 CCITT Group 4 encoding, and final PDF object-stream
            assembly exclusively inside your local browser memory.
          </p>
          <div className="mt-4 grid grid-cols-1 gap-3 border-t border-[#ECEEF2] pt-4 text-xs sm:mt-5 sm:grid-cols-2 sm:gap-4">
            <div>
              <div className="font-semibold text-[#111827]">No cloud storage</div>
              <div className="mt-0.5 text-[#6B7280]">
                Closing the tab clears all document buffers immediately.
              </div>
            </div>
            <div>
              <div className="font-semibold text-[#111827]">Offline-capable core</div>
              <div className="mt-0.5 text-[#6B7280]">
                Once loaded, compression runs with zero network calls.
              </div>
            </div>
          </div>
        </div>

        <div className="mac-card p-5 sm:p-7">
          <div className="flex items-center gap-2.5 text-[#111827]">
            <FileCheck2 className="h-4 w-4 shrink-0 text-[#1D4ED8]" aria-hidden="true" />
            <h2 className="font-display text-base font-semibold sm:text-lg">
              Standards-Compliant PDF Output &amp; Print Fidelity
            </h2>
          </div>
          <p className="mt-3 text-sm leading-relaxed text-[#4B5563]">
            Strict government and banking portals often reject malformed or non-standard PDFs.
            PressDocumentFit preserves exact original A4, US Letter, and mixed page orientations while
            stripping redundant scanner metadata to output clean, universally readable PDF 1.7
            files.
          </p>
          <div className="mt-4 grid grid-cols-1 gap-3 border-t border-[#ECEEF2] pt-4 text-xs sm:mt-5 sm:grid-cols-2 sm:gap-4">
            <div className="flex items-start gap-2">
              <ShieldCheck
                className="mt-0.5 h-3.5 w-3.5 shrink-0 text-[#16A34A]"
                aria-hidden="true"
              />
              <div>
                <div className="font-semibold text-[#111827]">Exact page geometry</div>
                <div className="mt-0.5 text-[#6B7280]">
                  Retains original point dimensions for accurate scaling and printing.
                </div>
              </div>
            </div>
            <div className="flex items-start gap-2">
              <ShieldCheck
                className="mt-0.5 h-3.5 w-3.5 shrink-0 text-[#16A34A]"
                aria-hidden="true"
              />
              <div>
                <div className="font-semibold text-[#111827]">Universal viewer support</div>
                <div className="mt-0.5 text-[#6B7280]">
                  Verified across Acrobat, Preview, Chrome, and portal validators.
                </div>
              </div>
            </div>
          </div>
        </div>
      </section>

      {/* 7B. Interactive Remotion Showcase Films (30s Launch Reel & 90s Walkthrough) */}
      <Suspense
        fallback={
          <section
            id="showcase-films"
            aria-label="Product showcase films"
            className="overflow-hidden rounded-xl border border-[#E4E7EC] bg-white p-6"
          >
            <div className="aspect-video w-full rounded-lg bg-[#F1F3F6]" />
          </section>
        }
      >
        <RemotionShowcaseSection
          workspaceComparePair={workspaceComparePair}
          onOpenWorkspace={onOpenWorkspace}
          isSectionActive={isActive}
        />
      </Suspense>

      {/* 8. Technical FAQ Accordion */}
      <section aria-label="Frequently asked questions" className="space-y-4">
        <div className="max-w-2xl">
          <h2 className="font-display text-2xl font-bold tracking-tight text-[#111827]">
            Common questions about exact-size compression
          </h2>
          <p className="mt-1.5 text-sm text-[#4B5563]">
            Clear technical answers on readability, privacy, and strict portal upload limits.
          </p>
        </div>

        <div className="mac-card divide-y divide-[#ECEEF2] overflow-hidden">
          {FAQ_ITEMS.map((item, idx) => {
            const isOpen = openFaqIdx === idx;
            return (
              <div key={item.question}>
                <button
                  type="button"
                  onClick={() => setOpenFaqIdx(isOpen ? null : idx)}
                  aria-expanded={isOpen}
                  className="flex w-full items-center justify-between gap-3 px-4 py-3.5 text-left text-sm font-semibold text-[#111827] transition-colors hover:bg-[#F9FAFB] sm:gap-4 sm:px-6 sm:py-4 focus-visible:outline-2 focus-visible:outline-offset-[-2px] focus-visible:outline-[#1D4ED8]"
                >
                  <span>{item.question}</span>
                  <ChevronDown
                    className={`h-4 w-4 shrink-0 text-[#6B7280] transition-transform duration-150 ${
                      isOpen ? 'rotate-180 text-[#1D4ED8]' : ''
                    }`}
                    aria-hidden="true"
                  />
                </button>
                {isOpen && (
                  <div className="px-4 pb-4 text-sm leading-relaxed text-[#4B5563] sm:px-6 sm:pb-5">
                    {item.answer}
                  </div>
                )}
              </div>
            );
          })}
        </div>
      </section>

      {/* 9. Closing Conversion Band */}
      <section
        aria-label="Get started"
        className="mac-card flex flex-col items-start justify-between gap-5 p-5 sm:flex-row sm:items-center sm:gap-6 sm:p-9"
      >
        <div className="max-w-xl">
          <h2 className="font-display text-xl font-bold tracking-tight text-[#111827] sm:text-2xl">
            Ready to fit your next scanned PDF under its upload limit?
          </h2>
          <p className="mt-1.5 text-sm text-[#4B5563]">
            Drop your file directly into the workspace or review the technical solver guide.
          </p>
        </div>

        <div className="flex w-full flex-col items-stretch gap-2.5 sm:w-auto sm:flex-row sm:items-center sm:gap-3 shrink-0">
          <button
            type="button"
            onClick={onOpenWorkspace}
            className="inline-flex min-h-[42px] items-center justify-center gap-2 rounded-xl bg-[#1D4ED8] px-5 py-2.5 text-sm font-semibold text-white shadow-[0_1px_2px_rgba(29,78,216,0.28)] transition-all duration-150 hover:bg-[#1E40AF] active:scale-[0.98] whitespace-nowrap focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#1D4ED8]"
          >
            <span>Open Workspace</span>
            <ArrowRight className="h-4 w-4" aria-hidden="true" />
          </button>
          <button
            type="button"
            onClick={onOpenGuide}
            className="inline-flex min-h-[42px] items-center justify-center rounded-xl border border-black/[0.09] bg-white px-4 py-2.5 text-sm font-medium text-[#111827] transition-all duration-150 hover:bg-[#F3F4F6] active:scale-[0.98] whitespace-nowrap focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#1D4ED8]"
          >
            Read How It Fits
          </button>
        </div>
      </section>
    </div>
  );
}
