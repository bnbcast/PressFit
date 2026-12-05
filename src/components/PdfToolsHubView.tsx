import { useRef } from 'react';
import {
  ArrowRight,
  FilePenLine,
  Files,
  FileUp,
  Loader2,
} from 'lucide-react';
import { PDF_TOOL_CATALOG } from '../data/pdfToolCatalog';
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
    <div className="grid grid-cols-1 gap-4 lg:grid-cols-[260px_minmax(0,1fr)] lg:gap-6">
      {/* Left Tool Rail (compact mobile switcher on < lg, full sidebar on lg+) */}
      <aside
        aria-label="PDF tools directory"
        className="mac-card flex flex-col gap-3 p-3 sm:p-4 lg:sticky lg:top-[76px] lg:gap-5 lg:self-start"
      >
        <div className="flex items-center justify-between gap-2 lg:block lg:border-b lg:border-[#ECEEF2] lg:pb-3">
          <div>
            <h2 className="font-display text-sm font-bold text-[#111827]">PDF Toolkit</h2>
            <p className="hidden mt-0.5 text-[11px] text-[#6B7280] lg:block">
              100% browser-local · Chain into Exact-Size Compressor
            </p>
          </div>
          <div className="flex items-center gap-1.5 lg:hidden">
            <span className="font-mono text-[11px] text-[#6B7280] tabular-nums">
              {isLoadingSessionFiles ? (
                <span className="inline-flex items-center gap-1 text-[#1D4ED8]">
                  <Loader2 className="h-3 w-3 animate-spin" aria-hidden="true" />
                  Loading…
                </span>
              ) : (
                `${sessionQueue.length} PDF${sessionQueue.length === 1 ? '' : 's'}`
              )}
            </span>
            <button
              type="button"
              disabled={isLoadingSessionFiles}
              onClick={() => bulkSessionInputRef.current?.click()}
              className="inline-flex h-7 items-center gap-1 rounded-lg bg-[#1D4ED8] px-2.5 text-[11px] font-semibold text-white active:scale-[0.98] disabled:opacity-50 whitespace-nowrap"
            >
              <Files className="h-3 w-3" aria-hidden="true" />
              <span>+ Upload</span>
            </button>
          </div>
        </div>

        {/* Shared Session Uploader (hidden on mobile where header + Upload & tool dropzone handle uploads) */}
        <div className="hidden space-y-2 border-b border-[#ECEEF2] pb-4 lg:block">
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

        {/* Clean 2-col / wrapped pill switcher on mobile (< lg) so ALL 7 tools are immediately visible with zero hidden overflow */}
        <nav
          aria-label="PDF tool selector mobile"
          className="grid grid-cols-2 gap-1.5 sm:grid-cols-3 lg:hidden"
        >
          {PDF_TOOL_CATALOG.map((tool) => {
            const Icon = tool.icon;
            const isActive = activeTool === tool.id;
            return (
              <button
                key={tool.id}
                type="button"
                onClick={() => onSelectTool(tool.id)}
                aria-current={isActive ? 'page' : undefined}
                className={`inline-flex min-h-[36px] items-center gap-1.5 rounded-xl border px-2 py-1.5 text-left text-[11px] font-medium transition-all duration-150 active:scale-[0.98] last:col-span-2 sm:px-2.5 sm:text-xs sm:last:col-span-1 ${
                  isActive
                    ? 'border-[#1D4ED8] bg-[#EFF6FF] font-semibold text-[#1D4ED8] shadow-xs'
                    : 'border-black/[0.07] bg-[#F9FAFB] text-[#374151] hover:bg-white'
                }`}
              >
                <Icon
                  className={`h-3.5 w-3.5 shrink-0 ${
                    isActive ? 'text-[#1D4ED8]' : 'text-[#6B7280]'
                  }`}
                  aria-hidden="true"
                />
                <span className="truncate">{tool.label}</span>
              </button>
            );
          })}
        </nav>

        <nav aria-label="PDF tool selector" className="hidden space-y-4 lg:block">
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

        <div className="hidden space-y-1.5 border-t border-[#ECEEF2] pt-3 lg:block">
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
              <span>PDF Editor</span>
            </span>
            <ArrowRight className="h-3.5 w-3.5" aria-hidden="true" />
          </button>
        </div>
      </aside>

      {/* Active Tool Stage */}
      <section
        aria-label="Active PDF tool workspace"
        className="mac-card min-w-0 p-4 sm:p-7"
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
