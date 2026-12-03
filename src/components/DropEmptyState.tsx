import { useState } from 'react';
import { FileUp, Loader2 } from 'lucide-react';

interface DropEmptyStateProps {
  onFilesSelected: (files: FileList | File[]) => void;
  isLoadingFiles: boolean;
  loadProgress?: { message: string; ratio: number } | null;
  onBrowseClick: () => void;
}

export function DropEmptyState({
  onFilesSelected,
  isLoadingFiles,
  loadProgress,
  onBrowseClick,
}: DropEmptyStateProps) {
  const [isDragOver, setIsDragOver] = useState(false);

  const handleDragOver = (e: React.DragEvent<HTMLDivElement>) => {
    e.preventDefault();
    setIsDragOver(true);
  };

  const handleDragLeave = (e: React.DragEvent<HTMLDivElement>) => {
    e.preventDefault();
    setIsDragOver(false);
  };

  const handleDrop = (e: React.DragEvent<HTMLDivElement>) => {
    e.preventDefault();
    setIsDragOver(false);
    if (e.dataTransfer.files && e.dataTransfer.files.length > 0) {
      onFilesSelected(e.dataTransfer.files);
    }
  };

  const isBusy = isLoadingFiles;
  const loadPct = Math.max(
    8,
    Math.min(100, Math.round((loadProgress?.ratio ?? 0.25) * 100))
  );

  return (
    <section
      aria-label="Upload scanned PDF"
      className="flex flex-col gap-8 rounded-xl border border-[#E4E7EC] bg-white p-6 sm:p-10"
    >
      {/* Headline & concise value statement */}
      <div className="max-w-2xl space-y-2.5">
        <h1 className="font-display text-2xl font-bold tracking-tight text-[#111827] text-balance sm:text-3xl">
          Shrink scanned PDFs to an exact KB target.
        </h1>
        <p className="text-sm leading-relaxed text-[#4B5563] sm:text-[15px]">
          Turn bulky 1.8 MB or 5 MB scanned documents into clean, legible PDFs that fit
          strict portal ceilings like 200 KB or 100 KB. Everything runs locally in your
          browser—your files never leave your device.
        </p>
      </div>

      {/* Primary Dropzone */}
      <div
        onDragOver={handleDragOver}
        onDragLeave={handleDragLeave}
        onDrop={handleDrop}
        className={`flex flex-col items-center justify-center rounded-xl border-2 border-dashed px-6 py-12 text-center transition-colors duration-150 ${
          isDragOver
            ? 'border-[#1D4ED8] bg-blue-50/50'
            : 'border-[#CBD5E1] bg-[#F9FAFB] hover:border-[#94A3B8]'
        }`}
      >
        <div className="mb-4 flex h-12 w-12 items-center justify-center rounded-xl border border-[#E4E7EC] bg-white text-[#1D4ED8]">
          {isBusy ? (
            <Loader2 className="h-5 w-5 animate-spin" aria-hidden="true" />
          ) : (
            <FileUp className="h-5 w-5" aria-hidden="true" />
          )}
        </div>

        <p className="font-display text-base font-semibold text-[#111827]">
          {isLoadingFiles ? 'Inspecting uploaded PDF pages…' : 'Drop scanned PDF files here'}
        </p>
        <p className="mt-1 text-xs text-[#6B7280]">
          Single document or multi-file batch · Original page dimensions preserved
        </p>

        {isBusy && (
          <div className="mt-4 w-full max-w-sm space-y-1.5" aria-live="polite">
            <div className="flex items-center justify-between font-mono text-[11px] tabular-nums">
              <span className="truncate text-[#4B5563]">
                {loadProgress?.message ?? 'Preparing document…'}
              </span>
              <span className="font-semibold text-[#1D4ED8]">{loadPct}%</span>
            </div>
            <div
              role="progressbar"
              aria-label="Document loading progress"
              aria-valuemin={0}
              aria-valuemax={100}
              aria-valuenow={loadPct}
              className="h-2 w-full overflow-hidden rounded-full bg-[#E4E7EC]"
            >
              <div
                className="h-full rounded-full bg-[#1D4ED8] transition-all duration-200 ease-out"
                style={{ width: `${loadPct}%` }}
              />
            </div>
          </div>
        )}

        <div className="mt-6 flex flex-wrap items-center justify-center gap-3">
          <button
            type="button"
            onClick={onBrowseClick}
            disabled={isLoadingFiles}
            className="inline-flex min-h-[42px] items-center justify-center rounded-lg bg-[#1D4ED8] px-5 py-2.5 text-sm font-semibold text-white transition-colors hover:bg-[#1E40AF] disabled:opacity-50 whitespace-nowrap focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#1D4ED8]"
          >
            Select PDF File
          </button>
        </div>
      </div>

      {/* Unboxed 3-step editorial mechanism chain (no nested cards) */}
      <div className="grid grid-cols-1 gap-6 border-t border-[#ECEEF2] pt-6 md:grid-cols-3">
        <div>
          <h2 className="font-display text-sm font-semibold text-[#111827]">
            01. Exact byte budgeting
          </h2>
          <p className="mt-1.5 text-xs leading-relaxed text-[#4B5563]">
            Instead of guessing a quality slider, PressFit binary-searches DPI resolution
            and JPEG quantization against the real PDF output until it fits under your KB
            limit.
          </p>
        </div>

        <div>
          <h2 className="font-display text-sm font-semibold text-[#111827]">
            02. Scanner grain cleanup
          </h2>
          <p className="mt-1.5 text-xs leading-relaxed text-[#4B5563]">
            Switch to Grayscale or Crisp Scan to normalize noisy paper backgrounds to pure
            white, freeing byte budget so fine print stays readable even at 100 KB.
          </p>
        </div>

        <div>
          <h2 className="font-display text-sm font-semibold text-[#111827]">
            03. Visual legibility check
          </h2>
          <p className="mt-1.5 text-xs leading-relaxed text-[#4B5563]">
            Inspect original vs. compressed pages side by side or with the split divider
            at 100%–150% zoom before downloading your finished file.
          </p>
        </div>
      </div>
    </section>
  );
}
