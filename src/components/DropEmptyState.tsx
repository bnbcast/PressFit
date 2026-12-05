import { useState } from 'react';
import {
  Combine,
  FilePenLine,
  Files,
  FileUp,
  ImagePlus,
  LayoutGrid,
  Loader2,
  Scissors,
  Shield,
  Stamp,
} from 'lucide-react';
import type { PdfToolId } from '../types/pdf';

interface DropEmptyStateProps {
  onFilesSelected: (files: FileList | File[]) => void;
  isLoadingFiles: boolean;
  loadProgress?: { message: string; ratio: number } | null;
  onSingleUploadClick: () => void;
  onBulkUploadClick: () => void;
  onOpenTool: (tool: PdfToolId) => void;
  onOpenEditor: () => void;
}

const QUICK_TOOL_LINKS: Array<{
  id: PdfToolId;
  label: string;
  icon: typeof Combine;
}> = [
  { id: 'merge', label: 'Merge PDFs', icon: Combine },
  { id: 'split', label: 'Split & Extract', icon: Scissors },
  { id: 'organize', label: 'Page Organizer', icon: LayoutGrid },
  { id: 'images-to-pdf', label: 'Images to PDF', icon: ImagePlus },
  { id: 'watermark', label: 'Watermark', icon: Stamp },
  { id: 'metadata', label: 'Metadata', icon: Shield },
];

export function DropEmptyState({
  onFilesSelected,
  isLoadingFiles,
  loadProgress,
  onSingleUploadClick,
  onBulkUploadClick,
  onOpenTool,
  onOpenEditor,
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
      className="mac-card flex flex-col gap-5 p-4 sm:gap-7 sm:p-8 lg:p-10"
    >
      {/* Headline & concise value statement */}
      <div className="max-w-2xl space-y-2">
        <h1 className="font-display text-xl font-bold tracking-tight text-[#111827] text-balance sm:text-3xl">
          Shrink scanned PDFs to an exact KB target.
        </h1>
        <p className="text-xs leading-relaxed text-[#4B5563] sm:text-[15px]">
          Upload one PDF or a bulk batch to fit strict portal ceilings like 200 KB or 100 KB,
          then inspect readability or chain into the PDF Editor and toolkit. Everything runs
          locally in your browser.
        </p>
      </div>

      {/* Primary Dropzone with explicit Single vs Bulk Upload */}
      <div
        onDragOver={handleDragOver}
        onDragLeave={handleDragLeave}
        onDrop={handleDrop}
        className={`flex flex-col items-center justify-center rounded-2xl border-2 border-dashed px-4 py-7 text-center transition-all duration-150 sm:px-6 sm:py-11 ${
          isDragOver
            ? 'border-[#1D4ED8] bg-blue-50/60'
            : 'border-[#CBD5E1]/90 bg-[#F9FAFB] hover:border-[#94A3B8]'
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
          {isLoadingFiles
            ? 'Inspecting uploaded PDF pages…'
            : 'Drop one PDF or a bulk folder of PDFs here'}
        </p>
        <p className="mt-1 text-xs text-[#6B7280]">
          Single document or multi-file batch · Shared automatically across Compress, Editor &amp; Tools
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

        <div className="mt-5 flex w-full flex-col items-stretch justify-center gap-2.5 sm:mt-6 sm:w-auto sm:flex-row sm:flex-wrap sm:items-center sm:gap-3">
          <button
            type="button"
            onClick={onSingleUploadClick}
            disabled={isLoadingFiles}
            data-testid="single-pdf-upload-btn"
            className="inline-flex min-h-[42px] w-full items-center justify-center gap-2 rounded-xl bg-[#1D4ED8] px-5 py-2.5 text-sm font-semibold text-white shadow-[0_1px_2px_rgba(29,78,216,0.28)] transition-all duration-150 hover:bg-[#1E40AF] active:scale-[0.98] disabled:opacity-50 whitespace-nowrap sm:w-auto focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#1D4ED8]"
          >
            <FileUp className="h-4 w-4" aria-hidden="true" />
            <span>Single PDF Upload</span>
          </button>

          <button
            type="button"
            onClick={onBulkUploadClick}
            disabled={isLoadingFiles}
            data-testid="bulk-pdf-upload-btn"
            className="inline-flex min-h-[42px] w-full items-center justify-center gap-2 rounded-xl border border-black/[0.09] bg-white px-5 py-2.5 text-sm font-semibold text-[#111827] transition-all duration-150 hover:border-[#1D4ED8] hover:text-[#1D4ED8] active:scale-[0.98] disabled:opacity-50 whitespace-nowrap sm:w-auto focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#1D4ED8]"
          >
            <Files className="h-4 w-4 text-[#1D4ED8]" aria-hidden="true" />
            <span>Bulk Upload (Multiple PDFs)</span>
          </button>
        </div>
      </div>

      {/* Quick cross-tool launcher */}
      <div className="border-t border-[#ECEEF2] pt-5">
        <div className="flex flex-wrap items-center justify-between gap-1.5">
          <span className="text-xs font-semibold text-[#111827]">
            Or jump straight into another PDF tool
          </span>
          <span className="text-[11px] text-[#6B7280] sm:text-xs">
            Any files you upload stay available across all tools
          </span>
        </div>
        <div className="mt-3 grid grid-cols-2 gap-2 sm:flex sm:flex-wrap sm:items-center">
          <button
            type="button"
            onClick={onOpenEditor}
            className="inline-flex min-h-[36px] items-center justify-center gap-1.5 rounded-xl border border-[#BFDBFE] bg-[#EFF6FF] px-3 py-1.5 text-xs font-semibold text-[#1D4ED8] transition-colors hover:bg-[#DBEAFE] whitespace-nowrap sm:justify-start"
          >
            <FilePenLine className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
            <span>PDF Editor</span>
          </button>
          {QUICK_TOOL_LINKS.map((tool) => {
            const Icon = tool.icon;
            return (
              <button
                key={tool.id}
                type="button"
                onClick={() => onOpenTool(tool.id)}
                className="inline-flex min-h-[36px] items-center justify-center gap-1.5 rounded-xl border border-[#E4E7EC] bg-white px-2.5 py-1.5 text-xs font-medium text-[#374151] transition-colors hover:border-[#CBD5E1] hover:bg-[#F7F8FA] hover:text-[#111827] whitespace-nowrap sm:justify-start sm:px-3"
              >
                <Icon className="h-3.5 w-3.5 shrink-0 text-[#6B7280]" aria-hidden="true" />
                <span className="truncate">{tool.label}</span>
              </button>
            );
          })}
        </div>
      </div>

      {/* Unboxed 3-step editorial mechanism chain (no nested cards) */}
      <div className="grid grid-cols-1 gap-6 border-t border-[#ECEEF2] pt-6 md:grid-cols-3">
        <div>
          <h2 className="font-display text-sm font-semibold text-[#111827]">
            01. Exact byte budgeting
          </h2>
          <p className="mt-1.5 text-xs leading-relaxed text-[#4B5563]">
            Instead of guessing a quality slider, PressDocumentFit binary-searches DPI resolution
            and encoding modes against the real PDF output until it fits under your KB
            limit.
          </p>
        </div>

        <div>
          <h2 className="font-display text-sm font-semibold text-[#111827]">
            02. Crisp scan readability
          </h2>
          <p className="mt-1.5 text-xs leading-relaxed text-[#4B5563]">
            Adaptive background cleanup and sharp 1-bit text encoding keep small print,
            tables, and QR codes legible even when compressing multi-page scans to 200 KB.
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
