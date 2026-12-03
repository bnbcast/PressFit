import { useRef } from 'react';
import {
  ArrowRight,
  Combine,
  FileImage,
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
import type { PdfQueueItem, PdfToolId } from '../types/pdf';
import { ImagesToPdfTool } from './tools/ImagesToPdfTool';
import { MergePdfTool } from './tools/MergePdfTool';
import { MetadataCleanerTool } from './tools/MetadataCleanerTool';
import { PageOrganizerTool } from './tools/PageOrganizerTool';
import { PdfToImagesTool } from './tools/PdfToImagesTool';
import { SplitPdfTool } from './tools/SplitPdfTool';
import { WatermarkNumbersTool } from './tools/WatermarkNumbersTool';

interface PdfToolsHubViewProps {
  activeTool: PdfToolId;
  onSelectTool: (tool: PdfToolId) => void;
  sessionQueue: PdfQueueItem[];
  onAddSessionFiles: (files: FileList | File[]) => void;
  isLoadingSessionFiles?: boolean;
  onSendPdfToCompressor: (filename: string, bytes: Uint8Array) => Promise<void>;
  onOpenCompressor: () => void;
  onOpenEditor: () => void;
}

interface ToolNavEntry {
  id: PdfToolId;
  label: string;
  shortDesc: string;
  group: 'structure' | 'convert';
  icon: typeof Combine;
}

export const PDF_TOOL_CATALOG: ToolNavEntry[] = [
  {
    id: 'merge',
    label: 'Merge PDFs',
    shortDesc: 'Combine files & page subsets',
    group: 'structure',
    icon: Combine,
  },
  {
    id: 'split',
    label: 'Split & Extract',
    shortDesc: 'Ranges, every N, or single pages',
    group: 'structure',
    icon: Scissors,
  },
  {
    id: 'organize',
    label: 'Page Organizer',
    shortDesc: 'Reorder, rotate 90°, delete pages',
    group: 'structure',
    icon: LayoutGrid,
  },
  {
    id: 'images-to-pdf',
    label: 'Images to PDF',
    shortDesc: 'Pack JPG/PNG/WebP into PDF',
    group: 'convert',
    icon: ImagePlus,
  },
  {
    id: 'pdf-to-images',
    label: 'PDF to Images',
    shortDesc: 'Export pages as PNG or JPG',
    group: 'convert',
    icon: FileImage,
  },
  {
    id: 'watermark',
    label: 'Watermark & Numbers',
    shortDesc: 'Stamp text & page numbering',
    group: 'convert',
    icon: Stamp,
  },
  {
    id: 'metadata',
    label: 'Metadata & Privacy',
    shortDesc: 'Audit, edit, or strip PDF info',
    group: 'convert',
    icon: Shield,
  },
];

export function PdfToolsHubView({
  activeTool,
  onSelectTool,
  sessionQueue,
  onAddSessionFiles,
  isLoadingSessionFiles = false,
  onSendPdfToCompressor,
  onOpenCompressor,
  onOpenEditor,
}: PdfToolsHubViewProps) {
  const structureTools = PDF_TOOL_CATALOG.filter((t) => t.group === 'structure');
  const convertTools = PDF_TOOL_CATALOG.filter((t) => t.group === 'convert');
  const singleSessionInputRef = useRef<HTMLInputElement | null>(null);
  const bulkSessionInputRef = useRef<HTMLInputElement | null>(null);

  return (
    <div className="grid grid-cols-1 gap-6 lg:grid-cols-[260px_minmax(0,1fr)]">
      {/* Left Tool Rail */}
      <aside
        aria-label="PDF tools directory"
        className="flex flex-col gap-5 rounded-xl border border-[#E4E7EC] bg-white p-4 lg:sticky lg:top-[76px] lg:self-start"
      >
        <div className="border-b border-[#ECEEF2] pb-3">
          <h2 className="font-display text-sm font-bold text-[#111827]">PDF Toolkit</h2>
          <p className="mt-0.5 text-[11px] text-[#6B7280]">
            100% browser-local · Chain into Exact-Size Compressor
          </p>
        </div>

        {/* Shared Session Uploader (Single + Bulk) */}
        <div className="space-y-2 border-b border-[#ECEEF2] pb-4">
          <input
            ref={singleSessionInputRef}
            type="file"
            accept="application/pdf,.pdf"
            className="sr-only"
            aria-label="Upload a single PDF to shared session"
            onChange={(e) => {
              if (e.target.files && e.target.files.length > 0) {
                onAddSessionFiles(e.target.files);
              }
              e.target.value = '';
            }}
          />
          <input
            ref={bulkSessionInputRef}
            type="file"
            accept="application/pdf,.pdf"
            multiple
            className="sr-only"
            aria-label="Bulk upload PDFs to shared session"
            onChange={(e) => {
              if (e.target.files && e.target.files.length > 0) {
                onAddSessionFiles(e.target.files);
              }
              e.target.value = '';
            }}
          />
          <div className="flex items-center justify-between text-[11px]">
            <span className="font-semibold text-[#111827]">Session PDFs</span>
            <span className="font-mono text-[#6B7280] tabular-nums">
              {isLoadingSessionFiles ? (
                <span className="inline-flex items-center gap-1 text-[#1D4ED8]">
                  <Loader2 className="h-3 w-3 animate-spin" aria-hidden="true" />
                  Loading…
                </span>
              ) : (
                `${sessionQueue.length} loaded`
              )}
            </span>
          </div>
          <div className="grid grid-cols-2 gap-1.5">
            <button
              type="button"
              disabled={isLoadingSessionFiles}
              onClick={() => singleSessionInputRef.current?.click()}
              className="inline-flex min-h-[34px] items-center justify-center gap-1 rounded-lg border border-[#D0D5DD] bg-white px-2 py-1 text-[11px] font-medium text-[#111827] hover:bg-[#F7F8FA] disabled:opacity-50 whitespace-nowrap"
            >
              <FileUp className="h-3.5 w-3.5 text-[#4B5563]" aria-hidden="true" />
              <span>Single PDF</span>
            </button>
            <button
              type="button"
              disabled={isLoadingSessionFiles}
              onClick={() => bulkSessionInputRef.current?.click()}
              className="inline-flex min-h-[34px] items-center justify-center gap-1 rounded-lg bg-[#1D4ED8] px-2 py-1 text-[11px] font-semibold text-white hover:bg-[#1E40AF] disabled:opacity-50 whitespace-nowrap"
            >
              <Files className="h-3.5 w-3.5" aria-hidden="true" />
              <span>Bulk Upload</span>
            </button>
          </div>
        </div>

        <nav aria-label="PDF tool selector" className="space-y-4">
          <div className="space-y-1">
            <div className="px-2 text-[11px] font-semibold text-[#6B7280]">
              Structure &amp; Pages
            </div>
            {structureTools.map((tool) => {
              const Icon = tool.icon;
              const isActive = activeTool === tool.id;
              return (
                <button
                  key={tool.id}
                  type="button"
                  onClick={() => onSelectTool(tool.id)}
                  aria-current={isActive ? 'page' : undefined}
                  className={`flex w-full items-start gap-2.5 rounded-lg px-2.5 py-2 text-left transition-colors focus-visible:outline-2 focus-visible:outline-[#1D4ED8] ${
                    isActive
                      ? 'bg-[#EFF6FF] text-[#1D4ED8]'
                      : 'text-[#374151] hover:bg-[#F7F8FA] hover:text-[#111827]'
                  }`}
                >
                  <Icon
                    className={`mt-0.5 h-4 w-4 shrink-0 ${
                      isActive ? 'text-[#1D4ED8]' : 'text-[#6B7280]'
                    }`}
                    aria-hidden="true"
                  />
                  <div className="min-w-0">
                    <div className="text-xs font-semibold leading-tight">{tool.label}</div>
                    <div
                      className={`mt-0.5 text-[11px] leading-snug ${
                        isActive ? 'text-[#1E40AF]/80' : 'text-[#6B7280]'
                      }`}
                    >
                      {tool.shortDesc}
                    </div>
                  </div>
                </button>
              );
            })}
          </div>

          <div className="space-y-1 border-t border-[#ECEEF2] pt-3">
            <div className="px-2 text-[11px] font-semibold text-[#6B7280]">
              Convert &amp; Polish
            </div>
            {convertTools.map((tool) => {
              const Icon = tool.icon;
              const isActive = activeTool === tool.id;
              return (
                <button
                  key={tool.id}
                  type="button"
                  onClick={() => onSelectTool(tool.id)}
                  aria-current={isActive ? 'page' : undefined}
                  className={`flex w-full items-start gap-2.5 rounded-lg px-2.5 py-2 text-left transition-colors focus-visible:outline-2 focus-visible:outline-[#1D4ED8] ${
                    isActive
                      ? 'bg-[#EFF6FF] text-[#1D4ED8]'
                      : 'text-[#374151] hover:bg-[#F7F8FA] hover:text-[#111827]'
                  }`}
                >
                  <Icon
                    className={`mt-0.5 h-4 w-4 shrink-0 ${
                      isActive ? 'text-[#1D4ED8]' : 'text-[#6B7280]'
                    }`}
                    aria-hidden="true"
                  />
                  <div className="min-w-0">
                    <div className="text-xs font-semibold leading-tight">{tool.label}</div>
                    <div
                      className={`mt-0.5 text-[11px] leading-snug ${
                        isActive ? 'text-[#1E40AF]/80' : 'text-[#6B7280]'
                      }`}
                    >
                      {tool.shortDesc}
                    </div>
                  </div>
                </button>
              );
            })}
          </div>
        </nav>

        <div className="space-y-1.5 border-t border-[#ECEEF2] pt-3">
          <button
            type="button"
            onClick={onOpenCompressor}
            className="flex w-full items-center justify-between rounded-lg border border-[#E4E7EC] bg-[#F9FAFB] px-3 py-2 text-xs font-medium text-[#111827] transition-colors hover:border-[#1D4ED8] hover:text-[#1D4ED8]"
          >
            <span>Exact-Size Compressor</span>
            <ArrowRight className="h-3.5 w-3.5" aria-hidden="true" />
          </button>
          <button
            type="button"
            onClick={onOpenEditor}
            className="flex w-full items-center justify-between rounded-lg border border-[#E4E7EC] bg-[#F9FAFB] px-3 py-2 text-xs font-medium text-[#111827] transition-colors hover:border-[#1D4ED8] hover:text-[#1D4ED8]"
          >
            <span className="inline-flex items-center gap-1.5">
              <FilePenLine className="h-3.5 w-3.5 text-[#1D4ED8]" aria-hidden="true" />
              <span>PDF Text Editor</span>
            </span>
            <ArrowRight className="h-3.5 w-3.5" aria-hidden="true" />
          </button>
        </div>
      </aside>

      {/* Active Tool Stage */}
      <section
        aria-label="Active PDF tool workspace"
        className="min-w-0 rounded-xl border border-[#E4E7EC] bg-white p-5 sm:p-7"
      >
        {activeTool === 'merge' && (
          <MergePdfTool
            sessionQueue={sessionQueue}
            onSendToCompressor={onSendPdfToCompressor}
          />
        )}
        {activeTool === 'split' && (
          <SplitPdfTool
            sessionQueue={sessionQueue}
            onSendToCompressor={onSendPdfToCompressor}
          />
        )}
        {activeTool === 'organize' && (
          <PageOrganizerTool
            sessionQueue={sessionQueue}
            onSendToCompressor={onSendPdfToCompressor}
          />
        )}
        {activeTool === 'images-to-pdf' && (
          <ImagesToPdfTool onSendToCompressor={onSendPdfToCompressor} />
        )}
        {activeTool === 'pdf-to-images' && (
          <PdfToImagesTool sessionQueue={sessionQueue} />
        )}
        {activeTool === 'watermark' && (
          <WatermarkNumbersTool
            sessionQueue={sessionQueue}
            onSendToCompressor={onSendPdfToCompressor}
          />
        )}
        {activeTool === 'metadata' && (
          <MetadataCleanerTool
            sessionQueue={sessionQueue}
            onSendToCompressor={onSendPdfToCompressor}
          />
        )}
      </section>
    </div>
  );
}
