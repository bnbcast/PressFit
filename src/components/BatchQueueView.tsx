import { useMemo, useState } from 'react';
import {
  AlertTriangle,
  CheckCircle2,
  Combine,
  Download,
  Eye,
  FilePenLine,
  Files,
  FileUp,
  Loader2,
  Search,
  Trash2,
} from 'lucide-react';
import type { PdfQueueItem, PdfToolId, QueueItemStatus } from '../types/pdf';
import { clampProgressPercent, computeBatchProgress } from '../utils/compressionProgress';
import { calculateReductionPercent, formatBytes } from '../utils/formatters';

interface BatchQueueViewProps {
  items: PdfQueueItem[];
  activeId: string | null;
  targetLabel: string;
  canCompressAll: boolean;
  isCompressingAny: boolean;
  onInspectItem: (id: string) => void;
  onOpenInEditor: (item: PdfQueueItem) => void;
  onOpenTool: (tool: PdfToolId) => void;
  onCompressAll: () => void;
  onDownloadItem: (item: PdfQueueItem) => void;
  onDownloadAll: () => void;
  onRemoveItem: (id: string) => void;
  onClearAll: () => void;
  onSingleUploadClick: () => void;
  onBulkUploadClick: () => void;
  onFilesSelected: (files: FileList | File[]) => void;
}

type StatusFilter = 'all' | QueueItemStatus;

export function BatchQueueView({
  items,
  activeId,
  targetLabel,
  canCompressAll,
  isCompressingAny,
  onInspectItem,
  onOpenInEditor,
  onOpenTool,
  onCompressAll,
  onDownloadItem,
  onDownloadAll,
  onRemoveItem,
  onClearAll,
  onSingleUploadClick,
  onBulkUploadClick,
  onFilesSelected,
}: BatchQueueViewProps) {
  const [searchQuery, setSearchQuery] = useState('');
  const [statusFilter, setStatusFilter] = useState<StatusFilter>('all');
  const [isDragOver, setIsDragOver] = useState(false);

  const handleDragOver = (e: React.DragEvent<HTMLElement>) => {
    e.preventDefault();
    setIsDragOver(true);
  };

  const handleDragLeave = (e: React.DragEvent<HTMLElement>) => {
    e.preventDefault();
    setIsDragOver(false);
  };

  const handleDrop = (e: React.DragEvent<HTMLElement>) => {
    e.preventDefault();
    setIsDragOver(false);
    if (e.dataTransfer.files && e.dataTransfer.files.length > 0) {
      onFilesSelected(e.dataTransfer.files);
    }
  };

  const filteredItems = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    return items.filter((item) => {
      const matchesQuery = q.length === 0 || item.name.toLowerCase().includes(q);
      const matchesStatus = statusFilter === 'all' || item.status === statusFilter;
      return matchesQuery && matchesStatus;
    });
  }, [items, searchQuery, statusFilter]);

  const batchProgress = useMemo(() => computeBatchProgress(items), [items]);
  const completedCount = batchProgress.completedCount;
  const totalOriginal = items.reduce((acc, i) => acc + i.originalSize, 0);
  const totalOutput = items.reduce((acc, i) => acc + (i.result?.byteLength ?? 0), 0);

  if (items.length === 0) {
    return (
      <section
        aria-label="Batch queue empty state"
        onDragOver={handleDragOver}
        onDragLeave={handleDragLeave}
        onDrop={handleDrop}
        className={`flex flex-col items-center justify-center rounded-xl border-2 border-dashed bg-white px-6 py-16 text-center transition-colors ${
          isDragOver ? 'border-[#1D4ED8] bg-blue-50/40' : 'border-[#CBD5E1]'
        }`}
      >
        <div className="mb-4 flex h-11 w-11 items-center justify-center rounded-xl border border-[#E4E7EC] bg-[#F9FAFB] text-[#1D4ED8]">
          <Files className="h-5 w-5" aria-hidden="true" />
        </div>
        <h1 className="font-display text-xl font-bold text-[#111827]">
          Drop PDFs here for bulk compression
        </h1>
        <p className="mt-2 max-w-md text-sm text-[#4B5563]">
          Upload multiple PDFs at once to compress every document to {targetLabel} in one pass,
          or reuse them across Merge, Split, Organizer, and PDF Editor.
        </p>
        <div className="mt-6 flex flex-wrap items-center justify-center gap-3">
          <button
            type="button"
            onClick={onBulkUploadClick}
            className="inline-flex min-h-[42px] items-center gap-2 rounded-lg bg-[#1D4ED8] px-5 py-2 text-sm font-semibold text-white hover:bg-[#1E40AF] whitespace-nowrap focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#1D4ED8]"
          >
            <Files className="h-4 w-4" aria-hidden="true" />
            <span>Bulk Upload (Multiple PDFs)</span>
          </button>
          <button
            type="button"
            onClick={onSingleUploadClick}
            className="inline-flex min-h-[42px] items-center gap-2 rounded-lg border border-[#D0D5DD] bg-white px-5 py-2 text-sm font-semibold text-[#111827] hover:bg-[#F7F8FA] whitespace-nowrap focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#1D4ED8]"
          >
            <FileUp className="h-4 w-4 text-[#4B5563]" aria-hidden="true" />
            <span>Single PDF Upload</span>
          </button>
        </div>
      </section>
    );
  }

  return (
    <section
      aria-label="Batch compression queue"
      onDragOver={handleDragOver}
      onDragLeave={handleDragLeave}
      onDrop={handleDrop}
      className="space-y-4"
    >
      <div
        className={`rounded-xl border bg-white transition-colors ${
          isDragOver ? 'border-[#1D4ED8] ring-2 ring-[#BFDBFE]' : 'border-[#E4E7EC]'
        }`}
      >
        {/* Header & Batch Controls */}
        <div className="flex flex-wrap items-center justify-between gap-4 border-b border-[#ECEEF2] px-5 py-4">
          <div>
            <h1 className="font-display text-lg font-bold text-[#111827]">
              Batch Compression Queue
            </h1>
            <p className="mt-0.5 text-xs text-[#6B7280] tabular-nums">
              {items.length} {items.length === 1 ? 'file' : 'files'} · Original total{' '}
              {formatBytes(totalOriginal)}
              {completedCount > 0 && ` · Compressed total ${formatBytes(totalOutput)}`} · Drag
              &amp; drop more PDFs anywhere here
            </p>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <button
              type="button"
              onClick={onSingleUploadClick}
              disabled={isCompressingAny}
              className="inline-flex min-h-[38px] items-center gap-1.5 rounded-lg border border-[#D0D5DD] bg-white px-3 py-1.5 text-xs font-medium text-[#111827] hover:bg-[#F7F8FA] disabled:opacity-45 whitespace-nowrap"
            >
              <FileUp className="h-3.5 w-3.5 text-[#4B5563]" aria-hidden="true" />
              <span>+ Single PDF</span>
            </button>

            <button
              type="button"
              onClick={onBulkUploadClick}
              disabled={isCompressingAny}
              className="inline-flex min-h-[38px] items-center gap-1.5 rounded-lg border border-[#D0D5DD] bg-white px-3 py-1.5 text-xs font-medium text-[#111827] hover:border-[#1D4ED8] hover:text-[#1D4ED8] disabled:opacity-45 whitespace-nowrap"
            >
              <Files className="h-3.5 w-3.5 text-[#1D4ED8]" aria-hidden="true" />
              <span>+ Bulk Upload</span>
            </button>

            <button
              type="button"
              onClick={onCompressAll}
              disabled={!canCompressAll}
              className="inline-flex min-h-[38px] items-center gap-1.5 rounded-lg bg-[#1D4ED8] px-4 py-1.5 text-xs font-semibold text-white hover:bg-[#1E40AF] disabled:cursor-not-allowed disabled:bg-[#CBD5E1] disabled:text-[#64748B] whitespace-nowrap focus-visible:outline-2 focus-visible:outline-[#1D4ED8]"
            >
              {isCompressingAny ? (
                <>
                  <Loader2 className="h-3.5 w-3.5 animate-spin" aria-hidden="true" />
                  <span>Compressing…</span>
                </>
              ) : (
                <span>Compress all to {targetLabel}</span>
              )}
            </button>

            <button
              type="button"
              onClick={onDownloadAll}
              disabled={completedCount === 0}
              className="inline-flex min-h-[38px] items-center gap-1.5 rounded-lg border border-[#D0D5DD] bg-white px-3.5 py-1.5 text-xs font-medium text-[#111827] hover:bg-[#F7F8FA] disabled:cursor-not-allowed disabled:opacity-45 whitespace-nowrap focus-visible:outline-2 focus-visible:outline-[#1D4ED8]"
            >
              <Download className="h-3.5 w-3.5" aria-hidden="true" />
              <span>Download all ({completedCount})</span>
            </button>

            {items.length >= 2 && (
              <button
                type="button"
                onClick={() => onOpenTool('merge')}
                className="inline-flex min-h-[38px] items-center gap-1.5 rounded-lg border border-[#BFDBFE] bg-[#EFF6FF] px-3 py-1.5 text-xs font-semibold text-[#1D4ED8] hover:bg-[#DBEAFE] whitespace-nowrap"
              >
                <Combine className="h-3.5 w-3.5" aria-hidden="true" />
                <span>Merge in Tools</span>
              </button>
            )}

            <button
              type="button"
              onClick={onClearAll}
              disabled={isCompressingAny}
              className="inline-flex min-h-[38px] items-center rounded-lg border border-[#E4E7EC] bg-white px-3 py-1.5 text-xs font-medium text-[#4B5563] hover:text-[#DC2626] disabled:opacity-45 whitespace-nowrap focus-visible:outline-2 focus-visible:outline-[#1D4ED8]"
            >
              Clear queue
            </button>
          </div>
        </div>

        {/* Live Batch Overall Progress Bar */}
        {isCompressingAny && (
          <div
            aria-live="polite"
            className="border-b border-[#BFDBFE] bg-[#EFF6FF]/60 px-5 py-3.5"
          >
            <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
              <div className="flex items-center gap-2 font-medium text-[#1E3A8A]">
                <Loader2 className="h-3.5 w-3.5 animate-spin text-[#1D4ED8]" aria-hidden="true" />
                <span>
                  Compressing {batchProgress.activeItemName ?? 'batch'} ({batchProgress.completedCount} of{' '}
                  {batchProgress.totalCount} complete)
                </span>
              </div>
              <span className="font-mono font-semibold text-[#1D4ED8] tabular-nums">
                {batchProgress.percent}%
              </span>
            </div>
            <div
              role="progressbar"
              aria-label="Batch compression progress"
              aria-valuemin={0}
              aria-valuemax={100}
              aria-valuenow={batchProgress.percent}
              className="mt-2 h-2 w-full overflow-hidden rounded-full bg-[#DBEAFE]"
            >
              <div
                className="h-full rounded-full bg-[#1D4ED8] transition-all duration-200 ease-out"
                style={{ width: `${Math.max(4, batchProgress.percent)}%` }}
              />
            </div>
            {batchProgress.activeMessage && (
              <p className="mt-1.5 font-mono text-[11px] text-[#3B82F6] tabular-nums">
                {batchProgress.activeMessage}
              </p>
            )}
          </div>
        )}

        {/* Search + Filter Toolbar */}
        <div className="flex flex-wrap items-center justify-between gap-3 border-b border-[#ECEEF2] bg-[#F9FAFB] px-5 py-2.5">
          <div className="relative w-full max-w-xs">
            <Search
              className="pointer-events-none absolute top-1/2 left-3 h-3.5 w-3.5 -translate-y-1/2 text-[#6B7280]"
              aria-hidden="true"
            />
            <input
              type="search"
              value={searchQuery}
              onChange={(e) => setSearchQuery(e.target.value)}
              aria-label="Filter files by filename"
              placeholder="Filter by filename…"
              className="min-h-[34px] w-full rounded-lg border border-[#D0D5DD] bg-white py-1 pr-3 pl-8 text-xs text-[#111827] focus:border-[#1D4ED8] focus:outline-none focus:ring-2 focus:ring-blue-100"
            />
          </div>

          <div
            role="group"
            aria-label="Filter queue by status"
            className="flex items-center gap-1 rounded-lg bg-[#ECEEF2] p-0.5"
          >
            {(
              [
                { id: 'all', label: 'All' },
                { id: 'ready', label: 'Pending' },
                { id: 'done', label: 'Compressed' },
              ] as const
            ).map((tab) => (
              <button
                key={tab.id}
                type="button"
                onClick={() => setStatusFilter(tab.id)}
                aria-pressed={statusFilter === tab.id}
                className={`min-h-[30px] rounded-md px-2.5 text-xs font-medium transition-colors whitespace-nowrap focus-visible:outline-2 focus-visible:outline-[#1D4ED8] ${
                  statusFilter === tab.id
                    ? 'bg-white text-[#111827] shadow-xs'
                    : 'text-[#4B5563] hover:text-[#111827]'
                }`}
              >
                {tab.label}
              </button>
            ))}
          </div>
        </div>

        {/* High-Density Data Grid */}
        <div className="overflow-x-auto">
          <table className="w-full border-collapse text-left text-xs">
            <thead>
              <tr className="border-b border-[#E4E7EC] bg-white text-[#6B7280]">
                <th className="py-2.5 pr-3 pl-5 font-medium">Document</th>
                <th className="px-3 py-2.5 text-right font-medium">Pages</th>
                <th className="px-3 py-2.5 text-right font-medium">Original</th>
                <th className="px-3 py-2.5 text-right font-medium">Output</th>
                <th className="px-3 py-2.5 text-right font-medium">Saved</th>
                <th className="px-3 py-2.5 font-medium">Status</th>
                <th className="py-2.5 pr-5 pl-3 text-right font-medium">Actions</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-[#F1F3F6]">
              {filteredItems.map((item) => {
                const reduction = item.result
                  ? calculateReductionPercent(item.originalSize, item.result.byteLength)
                  : null;
                const isSelected = item.id === activeId;
                return (
                  <tr
                    key={item.id}
                    className={`transition-colors hover:bg-[#F9FAFB] ${
                      isSelected ? 'bg-blue-50/40' : ''
                    }`}
                  >
                    <td className="max-w-[260px] py-2.5 pr-3 pl-5 font-medium text-[#111827]">
                      <div className="truncate">{item.name}</div>
                    </td>
                    <td className="px-3 py-2.5 text-right font-mono text-[#4B5563] tabular-nums">
                      {item.pageCount}
                    </td>
                    <td className="px-3 py-2.5 text-right font-mono text-[#111827] tabular-nums">
                      {formatBytes(item.originalSize)}
                    </td>
                    <td className="px-3 py-2.5 text-right font-mono font-semibold tabular-nums">
                      {item.result ? (
                        <span
                          className={
                            item.result.hitTarget ? 'text-[#16A34A]' : 'text-[#D97706]'
                          }
                        >
                          {formatBytes(item.result.byteLength)}
                        </span>
                      ) : (
                        <span className="text-[#9CA3AF]">—</span>
                      )}
                    </td>
                    <td className="px-3 py-2.5 text-right font-mono text-[#4B5563] tabular-nums">
                      {reduction !== null ? `-${reduction.toFixed(1)}%` : '—'}
                    </td>
                    <td className="px-3 py-2.5 whitespace-nowrap">
                      {item.status === 'compressing' ? (
                        <div className="flex min-w-[140px] flex-col gap-1">
                          <div className="flex items-center justify-between gap-2 text-[#1D4ED8]">
                            <span className="inline-flex items-center gap-1.5 font-medium">
                              <Loader2 className="h-3.5 w-3.5 animate-spin" aria-hidden="true" />
                              <span>Solving…</span>
                            </span>
                            <span className="font-mono text-[11px] font-semibold tabular-nums">
                              {Math.max(4, clampProgressPercent(item.progressState?.ratio ?? item.progressRatio))}%
                            </span>
                          </div>
                          <div className="h-1.5 w-full overflow-hidden rounded-full bg-[#E4E7EC]">
                            <div
                              className="h-full rounded-full bg-[#1D4ED8] transition-all duration-200"
                              style={{
                                width: `${Math.max(
                                  4,
                                  clampProgressPercent(item.progressState?.ratio ?? item.progressRatio)
                                )}%`,
                              }}
                            />
                          </div>
                        </div>
                      ) : item.status === 'done' && item.result ? (
                        item.result.hitTarget ? (
                          <span className="inline-flex items-center gap-1.5 text-[#15803D]">
                            <CheckCircle2 className="h-3.5 w-3.5" aria-hidden="true" />
                            <span>
                              Fits · {item.result.dpi} DPI
                            </span>
                          </span>
                        ) : (
                          <span className="inline-flex items-center gap-1.5 text-[#B45309]">
                            <AlertTriangle className="h-3.5 w-3.5" aria-hidden="true" />
                            <span>At floor</span>
                          </span>
                        )
                      ) : item.status === 'error' ? (
                        <span className="text-[#DC2626]">Failed</span>
                      ) : (
                        <span className="text-[#6B7280]">Ready</span>
                      )}
                    </td>
                    <td className="py-2.5 pr-5 pl-3 text-right">
                      <div className="inline-flex items-center justify-end gap-1.5">
                        <button
                          type="button"
                          onClick={() => onInspectItem(item.id)}
                          aria-label={`Inspect ${item.name}`}
                          className="inline-flex h-8 items-center gap-1 rounded-md border border-[#E4E7EC] bg-white px-2.5 text-xs font-medium text-[#374151] hover:bg-[#F3F4F6] whitespace-nowrap focus-visible:outline-2 focus-visible:outline-[#1D4ED8]"
                        >
                          <Eye className="h-3.5 w-3.5" aria-hidden="true" />
                          <span>Inspect</span>
                        </button>
                        <button
                          type="button"
                          onClick={() => onOpenInEditor(item)}
                          aria-label={`Edit ${item.name} in PDF Editor`}
                          className="inline-flex h-8 items-center gap-1 rounded-md border border-[#BFDBFE] bg-[#EFF6FF] px-2.5 text-xs font-medium text-[#1D4ED8] hover:bg-[#DBEAFE] whitespace-nowrap focus-visible:outline-2 focus-visible:outline-[#1D4ED8]"
                        >
                          <FilePenLine className="h-3.5 w-3.5" aria-hidden="true" />
                          <span>Edit</span>
                        </button>
                        <button
                          type="button"
                          disabled={!item.result}
                          onClick={() => onDownloadItem(item)}
                          aria-label={`Download ${item.name}`}
                          className="inline-flex h-8 items-center gap-1 rounded-md bg-[#111827] px-2.5 text-xs font-medium text-white hover:bg-[#1F2937] disabled:cursor-not-allowed disabled:bg-[#CBD5E1] disabled:text-[#64748B] whitespace-nowrap focus-visible:outline-2 focus-visible:outline-[#1D4ED8]"
                        >
                          <Download className="h-3.5 w-3.5" aria-hidden="true" />
                          <span>Save</span>
                        </button>
                        <button
                          type="button"
                          onClick={() => onRemoveItem(item.id)}
                          aria-label={`Remove ${item.name}`}
                          className="inline-flex h-8 w-8 items-center justify-center rounded-md border border-[#E4E7EC] bg-white text-[#6B7280] hover:text-[#DC2626] focus-visible:outline-2 focus-visible:outline-[#1D4ED8]"
                        >
                          <Trash2 className="h-3.5 w-3.5" aria-hidden="true" />
                        </button>
                      </div>
                    </td>
                  </tr>
                );
              })}

              {filteredItems.length === 0 && (
                <tr>
                  <td colSpan={7} className="py-8 text-center text-xs text-[#6B7280]">
                    No files match the current filter.
                  </td>
                </tr>
              )}
            </tbody>
          </table>
        </div>
      </div>
    </section>
  );
}
