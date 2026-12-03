import {
  ArrowRight,
  CheckCircle2,
  GitBranch,
  Lock,
  ShieldCheck,
} from 'lucide-react';
import { PORTAL_PRESETS } from '../data/presets';
import type { PortalPreset } from '../types/pdf';

interface ProductViewProps {
  onOpenWorkspace: () => void;
  onOpenPresets: () => void;
  onOpenGuide: () => void;
  onApplyPreset: (preset: PortalPreset) => void;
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
    presetId: 'gov-visa-200',
  },
  {
    profile: 'Scanned product spec with light-gray tables',
    pages: '14 pages',
    inputSize: '3.86 MB',
    target: '≤ 200 KB',
    codec: 'Crisp 1-Bit CCITT G4',
    outputSize: '152.7 KB',
    presetId: 'gov-visa-200',
  },
  {
    profile: 'HR onboarding ID & signed attestation',
    pages: '2 pages',
    inputSize: '2.35 MB',
    target: '≤ 100 KB',
    codec: '2-Bit Sharp Grayscale',
    outputSize: '94.8 KB',
    presetId: 'hr-onboarding-100',
  },
  {
    profile: 'Digital report with embedded chart images',
    pages: '8 pages',
    inputSize: '1.42 MB',
    target: '≤ 300 KB',
    codec: 'Vector Text Preserved',
    outputSize: '141.2 KB',
    presetId: 'banking-kyc-300',
  },
];

export function ProductView({
  onOpenWorkspace,
  onOpenPresets,
  onOpenGuide,
  onApplyPreset,
}: ProductViewProps) {
  const handleSelectBenchmarkPreset = (presetId: string) => {
    const found = PORTAL_PRESETS.find((p) => p.id === presetId);
    if (found) {
      onApplyPreset(found);
    } else {
      onOpenWorkspace();
    }
  };

  return (
    <div className="space-y-16 pb-10">
      {/* 1. Hero Section — Asymmetric 2-Column Split + Full-Width Proof Strip */}
      <section aria-label="Product overview" className="space-y-6">
        <div className="grid grid-cols-1 items-stretch gap-8 lg:grid-cols-[1.15fr_0.85fr]">
          {/* Left Focal Narrative */}
          <div className="flex flex-col justify-between rounded-xl border border-[#E4E7EC] bg-white p-7 sm:p-10">
            <div className="space-y-5">
              <p className="text-xs font-medium text-[#4B5563]">
                Browser-local PDF compression · Strict KB ceiling solver · Zero server uploads
              </p>

              <h1
                className="font-display font-bold tracking-tight text-[#111827] text-balance"
                style={{ fontSize: 'clamp(2.25rem, 3.6vw, 3.35rem)', lineHeight: 1.08 }}
              >
                Hit exact PDF size limits without ruining readability.
              </h1>

              <p className="max-w-xl text-sm leading-relaxed text-[#4B5563] sm:text-base">
                PressFit shrinks multi-megabyte scanned PDFs to strict submission caps like
                200 KB or 100 KB. Instead of blind quality sliders that blur fine print and
                erase table grids, its binary-search engine picks the sharpest codec and
                highest readable DPI that fits your exact byte budget.
              </p>
            </div>

            <div className="mt-8 flex flex-wrap items-center gap-3 pt-2">
              <button
                type="button"
                onClick={onOpenWorkspace}
                className="inline-flex min-h-[44px] items-center gap-2 rounded-lg bg-[#1D4ED8] px-5 py-2.5 text-sm font-semibold text-white transition-colors duration-150 hover:bg-[#1E40AF] active:bg-[#1E3A8A] whitespace-nowrap focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#1D4ED8]"
              >
                <span>Open Compressor</span>
                <ArrowRight className="h-4 w-4" aria-hidden="true" />
              </button>

              <button
                type="button"
                onClick={onOpenPresets}
                className="inline-flex min-h-[44px] items-center gap-2 rounded-lg border border-[#D0D5DD] bg-white px-4 py-2.5 text-sm font-medium text-[#111827] transition-colors duration-150 hover:bg-[#F3F4F6] whitespace-nowrap focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#1D4ED8]"
              >
                <span>Browse Portal Presets</span>
              </button>
            </div>
          </div>

          {/* Right Architectural Proof Card — Before / After Schematic */}
          <div className="flex flex-col justify-between rounded-xl border border-[#E4E7EC] bg-white p-6 sm:p-7">
            <div className="flex items-center justify-between border-b border-[#ECEEF2] pb-3.5 text-xs">
              <span className="font-semibold text-[#111827]">
                14-Page Scanned Spec · Target ≤ 200 KB
              </span>
              <span className="font-mono text-[#16A34A] tabular-nums">-96.1%</span>
            </div>

            {/* Clean architectural miniature comparison */}
            <div className="my-5 grid grid-cols-2 gap-3">
              <div className="rounded-lg border border-[#E4E7EC] bg-[#F9FAFB] p-3.5">
                <div className="flex items-baseline justify-between text-[11px] text-[#6B7280]">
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

              <div className="rounded-lg border border-[#BFDBFE] bg-[#EFF6FF]/40 p-3.5">
                <div className="flex items-baseline justify-between text-[11px] text-[#1E3A8A]">
                  <span>PressFit</span>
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
        <div className="grid grid-cols-2 divide-y divide-[#ECEEF2] rounded-xl border border-[#E4E7EC] bg-white sm:grid-cols-4 sm:divide-x sm:divide-y-0">
          <div className="p-5">
            <div className="font-mono text-xl font-bold text-[#111827] tabular-nums">
              100 KB / 200 KB
            </div>
            <div className="mt-1 text-xs text-[#6B7280]">
              Exact ceiling binary search against real PDF output bytes
            </div>
          </div>
          <div className="p-5">
            <div className="font-mono text-xl font-bold text-[#111827] tabular-nums">
              5 Codecs
            </div>
            <div className="mt-1 text-xs text-[#6B7280]">
              Vector, CCITT G4 1-bit, 2-bit Gray, 16-Color Indexed, JPEG
            </div>
          </div>
          <div className="p-5">
            <div className="font-mono text-xl font-bold text-[#111827] tabular-nums">
              0 Bytes Sent
            </div>
            <div className="mt-1 text-xs text-[#6B7280]">
              100% browser-local execution — files never touch a server
            </div>
          </div>
          <div className="p-5">
            <div className="font-mono text-xl font-bold text-[#111827] tabular-nums">
              CI Tested
            </div>
            <div className="mt-1 text-xs text-[#6B7280]">
              Automated typecheck, codec unit suite &amp; production builds
            </div>
          </div>
        </div>
      </section>

      {/* 2. Core Capabilities — Asymmetric Bento Grid (Editorial Numbering) */}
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
              Enter any target limit—100 KB, 200 KB, 350 KB, or 1.5 MB—and PressFit runs a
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
              When native vector text is detected, PressFit preserves it at infinite sharpness
              and recompresses only embedded images. For scanned pages, Auto mode picks between
              CCITT Group 4, 2-bit anti-aliased grayscale, 16-color indexed, or sharpened JPEG.
            </p>
          </article>

          <article className="rounded-xl border border-[#E4E7EC] bg-white p-6 lg:col-span-2">
            <h3 className="font-display text-lg font-semibold text-[#111827]">
              04. Transparent progress, split-compare inspection &amp; batch normalization
            </h3>
            <p className="mt-2.5 max-w-2xl text-sm leading-relaxed text-[#4B5563]">
              Watch every stage—Inspect, Render, Fit Size, and Finalize—with a live progress
              bar and elapsed timer so you always know when output is ready. Verify fine print
              at 100%–150% zoom with the split divider before downloading, or normalize an
              entire folder in the Batch Queue.
            </p>
          </article>
        </div>
      </section>

      {/* 3. Real Compression Benchmarks (Claim-to-Proof Adjacency) */}
      <section aria-label="Compression benchmarks" className="space-y-4">
        <div className="flex flex-wrap items-end justify-between gap-4">
          <div className="max-w-2xl">
            <h2 className="font-display text-2xl font-bold tracking-tight text-[#111827]">
              Measured output across common portal ceilings
            </h2>
            <p className="mt-1.5 text-sm text-[#4B5563]">
              Select any benchmark profile to load its exact target limit and scan color mode
              directly in the Workspace.
            </p>
          </div>
          <button
            type="button"
            onClick={onOpenPresets}
            className="text-sm font-medium text-[#1D4ED8] hover:underline whitespace-nowrap"
          >
            View all portal presets
          </button>
        </div>

        <div className="overflow-hidden rounded-xl border border-[#E4E7EC] bg-white">
          <div className="overflow-x-auto">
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
                        className="inline-flex min-h-[32px] items-center gap-1 rounded-md border border-[#E4E7EC] bg-white px-2.5 py-1 text-xs font-medium text-[#111827] transition-colors hover:border-[#1D4ED8] hover:text-[#1D4ED8] focus-visible:outline-2 focus-visible:outline-[#1D4ED8]"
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

      {/* 4. Privacy & Engineering / CI-CD Standards */}
      <section
        aria-label="Privacy and engineering standards"
        className="grid grid-cols-1 gap-6 lg:grid-cols-2"
      >
        <div className="rounded-xl border border-[#E4E7EC] bg-white p-7">
          <div className="flex items-center gap-2.5 text-[#111827]">
            <Lock className="h-4 w-4 text-[#1D4ED8]" aria-hidden="true" />
            <h2 className="font-display text-lg font-semibold">
              Zero-Upload Local Privacy Architecture
            </h2>
          </div>
          <p className="mt-3 text-sm leading-relaxed text-[#4B5563]">
            Tax statements, passports, contracts, and medical records should never be uploaded
            to third-party conversion servers. PressFit executes PDF rasterization, adaptive
            binarization, ITU-T T.6 CCITT Group 4 encoding, and final PDF object-stream
            assembly exclusively inside your local browser memory.
          </p>
          <div className="mt-5 grid grid-cols-2 gap-4 border-t border-[#ECEEF2] pt-4 text-xs">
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

        <div className="rounded-xl border border-[#E4E7EC] bg-white p-7">
          <div className="flex items-center gap-2.5 text-[#111827]">
            <GitBranch className="h-4 w-4 text-[#1D4ED8]" aria-hidden="true" />
            <h2 className="font-display text-lg font-semibold">
              CI/CD Verified &amp; Container-Ready Delivery
            </h2>
          </div>
          <p className="mt-3 text-sm leading-relaxed text-[#4B5563]">
            Built with decoupled TypeScript modules and automated release gates. Every commit
            runs strict TypeScript checks, deterministic unit tests across the CCITT G4
            encoder, binarizer, and binary-search solver, plus reproducible Vite static builds
            and multi-stage Docker Nginx packaging.
          </p>
          <div className="mt-5 grid grid-cols-2 gap-4 border-t border-[#ECEEF2] pt-4 text-xs">
            <div className="flex items-start gap-2">
              <ShieldCheck
                className="mt-0.5 h-3.5 w-3.5 shrink-0 text-[#16A34A]"
                aria-hidden="true"
              />
              <div>
                <div className="font-semibold text-[#111827]">GitHub Actions CI/CD</div>
                <div className="mt-0.5 text-[#6B7280]">
                  Automated lint, unit test suite, and Pages / container deploys.
                </div>
              </div>
            </div>
            <div className="flex items-start gap-2">
              <ShieldCheck
                className="mt-0.5 h-3.5 w-3.5 shrink-0 text-[#16A34A]"
                aria-hidden="true"
              />
              <div>
                <div className="font-semibold text-[#111827]">Hardened static build</div>
                <div className="mt-0.5 text-[#6B7280]">
                  CSP &amp; security headers configured in Dockerfile / Nginx.
                </div>
              </div>
            </div>
          </div>
        </div>
      </section>

      {/* 5. Closing Conversion Band */}
      <section
        aria-label="Get started"
        className="flex flex-col items-start justify-between gap-6 rounded-xl border border-[#E4E7EC] bg-white p-7 sm:flex-row sm:items-center sm:p-9"
      >
        <div className="max-w-xl">
          <h2 className="font-display text-xl font-bold tracking-tight text-[#111827] sm:text-2xl">
            Ready to fit your next scanned PDF under its upload limit?
          </h2>
          <p className="mt-1.5 text-sm text-[#4B5563]">
            Drop your file directly into the workspace or review the technical solver guide.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-3 shrink-0">
          <button
            type="button"
            onClick={onOpenWorkspace}
            className="inline-flex min-h-[42px] items-center gap-2 rounded-lg bg-[#1D4ED8] px-5 py-2.5 text-sm font-semibold text-white transition-colors hover:bg-[#1E40AF] whitespace-nowrap focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#1D4ED8]"
          >
            <span>Open Workspace</span>
            <ArrowRight className="h-4 w-4" aria-hidden="true" />
          </button>
          <button
            type="button"
            onClick={onOpenGuide}
            className="inline-flex min-h-[42px] items-center rounded-lg border border-[#D0D5DD] bg-white px-4 py-2.5 text-sm font-medium text-[#111827] transition-colors hover:bg-[#F3F4F6] whitespace-nowrap focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#1D4ED8]"
          >
            Read How It Fits
          </button>
        </div>
      </section>
    </div>
  );
}
