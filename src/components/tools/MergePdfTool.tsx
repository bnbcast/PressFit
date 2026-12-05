import { useRef, useState } from 'react';
import { ArrowDown, ArrowUp, Plus, Trash2 } from 'lucide-react';
import { PDFDocument } from 'pdf-lib';
import type { PdfQueueItem } from '../../types/pdf';
import { formatBytes } from '../../utils/formatters';
import {
  mergePdfBuffers,
  parsePageRangeExpression,
} from '../../utils/pdfToolsCore';
import { triggerFileDownload } from '../../utils/pdfToolsRender';
import {
  ToolDropZone,
  ToolProgressBar,
  ToolResultBanner,
} from './ToolSharedUi';

interface MergeFileEntry {
  id: string;
  name: string;
  bytes: Uint8Array;
  pageCount: number;
  pageRange: string;
}

interface MergePdfToolProps {
  sessionQueue: PdfQueueItem[];
  onSendToCompressor: (filename: string, bytes: Uint8Array) => Promise<void>;
}

export function MergePdfTool({
  sessionQueue,
  onSendToCompressor,
}: MergePdfToolProps) {
  const [files, setFiles] = useState<MergeFileEntry[]>([]);
  const [outputFilename, setOutputFilename] = useState('merged-document.pdf');
  const [progress, setProgress] = useState<{ ratio: number; message: string } | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [result, setResult] = useState<{
    name: string;
    bytes: Uint8Array;
    pageCount: number;
  } | null>(null);
  const [isSending, setIsSending] = useState(false);
  const addMoreInputRef = useRef<HTMLInputElement | null>(null);

  const addPdfFiles = async (incoming: File[]) => {
    setError(null);
    setResult(null);
    const added: MergeFileEntry[] = [];
    const failed: string[] = [];

    for (const f of incoming) {
      const looksPdf = f.type === 'application/pdf' || f.name.toLowerCase().endsWith('.pdf');
      if (!looksPdf) {
        failed.push(`${f.name} (not a PDF)`);
        continue;
      }
      try {
        const bytes = new Uint8Array(await f.arrayBuffer());
        const doc = await PDFDocument.load(bytes, { ignoreEncryption: true });
        added.push({
          id: `${Date.now()}-${Math.random().toString(36).slice(2, 8)}`,
          name: f.name,
          bytes,
          pageCount: doc.getPageCount(),
          pageRange: '',
        });
      } catch {
        failed.push(`${f.name} (could not be read)`);
      }
    }

    if (added.length > 0) {
      setFiles((prev) => [...prev, ...added]);
    }
    if (failed.length > 0) {
      setError(`Skipped ${failed.join(', ')}.`);
    }
  };

  const addSessionItem = (item: PdfQueueItem) => {
    setError(null);
    setResult(null);
    setFiles((prev) => [
      ...prev,
      {
        id: `${Date.now()}-${Math.random().toString(36).slice(2, 8)}`,
        name: item.name,
        bytes: item.originalBytes,
        pageCount: item.pageCount,
        pageRange: '',
      },
    ]);
  };

  const moveItem = (index: number, delta: -1 | 1) => {
    const target = index + delta;
    if (target < 0 || target >= files.length) return;
    setResult(null);
    setFiles((prev) => {
      const next = [...prev];
      const [moved] = next.splice(index, 1);
      next.splice(target, 0, moved);
      return next;
    });
  };

  const updateRange = (id: string, value: string) => {
    setResult(null);
    setFiles((prev) =>
      prev.map((item) => (item.id === id ? { ...item, pageRange: value } : item))
    );
  };

  const removeItem = (id: string) => {
    setResult(null);
    setFiles((prev) => prev.filter((item) => item.id !== id));
  };

  const rangeValidations = files.map((item) =>
    parsePageRangeExpression(item.pageRange, item.pageCount, { allowEmptyAll: true })
  );
  const allValid = files.length >= 2 && rangeValidations.every((v) => v.valid);
  const totalSelectedPages = rangeValidations.reduce(
    (sum, v) => sum + (v.valid ? v.indices.length : 0),
    0
  );

  const handleMerge = async () => {
    if (!allValid || progress) return;
    setError(null);
    setResult(null);
    setProgress({ ratio: 0.08, message: 'Preparing files for merge…' });
    try {
      const merged = await mergePdfBuffers(
        files.map((f) => ({
          name: f.name,
          bytes: f.bytes,
          pageRange: f.pageRange,
        })),
        (ratio, message) => setProgress({ ratio, message })
      );
      const cleanName = outputFilename.trim().toLowerCase().endsWith('.pdf')
        ? outputFilename.trim()
        : `${outputFilename.trim() || 'merged-document'}.pdf`;
      setResult({
        name: cleanName,
        bytes: merged.bytes,
        pageCount: merged.pageCount,
      });
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to merge these PDFs.');
    } finally {
      setProgress(null);
    }
  };

  const handleSendToCompressor = async () => {
    if (!result || isSending) return;
    setIsSending(true);
    try {
      await onSendToCompressor(result.name, result.bytes);
    } finally {
      setIsSending(false);
    }
  };

  return (
    <div className="space-y-5">
      <div className="flex flex-wrap items-start justify-between gap-4 border-b border-[#ECEEF2] pb-4">
        <div>
          <h1 className="font-display text-xl font-bold tracking-tight text-[#111827]">
            Merge PDFs
          </h1>
          <p className="mt-1 text-xs text-[#4B5563]">
            Combine multiple PDF files into one ordered packet, with optional page subsets per
            document.
          </p>
        </div>
        {files.length > 0 && (
          <div className="font-mono text-xs text-[#4B5563] tabular-nums">
            {files.length} files · {totalSelectedPages} total pages
          </div>
        )}
      </div>

      {error && (
        <div
          role="alert"
          className="rounded-lg border border-red-200 bg-red-50 px-4 py-3 text-xs font-medium text-[#B91C1C]"
        >
          {error}
        </div>
      )}

      {files.length === 0 ? (
        <ToolDropZone
          title="Drop 2 or more PDF files to merge"
          subtitle="Reorder documents and optionally pick page subsets like 1-3, 5 per file"
          accept="application/pdf,.pdf"
          multiple
          buttonLabel="Bulk Upload PDFs"
          singleButtonLabel="Single PDF"
          sessionQueue={sessionQueue}
          onFilesPicked={(picked) => void addPdfFiles(picked)}
          onSessionItemPicked={addSessionItem}
          onLoadAllSessionItems={(items) => {
            setError(null);
            setResult(null);
            setFiles((prev) => [
              ...prev,
              ...items.map((item, idx) => ({
                id: `${Date.now()}-${idx}-${Math.random().toString(36).slice(2, 6)}`,
                name: item.name,
                bytes: item.originalBytes,
                pageCount: item.pageCount,
                pageRange: '',
              })),
            ]);
          }}
        />
      ) : (
        <div className="space-y-4">
          {/* Action toolbar */}
          <div className="flex flex-wrap items-center justify-between gap-2.5 sm:gap-3">
            <div className="flex min-w-0 w-full flex-wrap items-center gap-2 sm:w-auto">
              <input
                ref={addMoreInputRef}
                type="file"
                accept="application/pdf,.pdf"
                multiple
                className="sr-only"
                onChange={(e) => {
                  const list = Array.from(e.target.files ?? []);
                  if (list.length > 0) void addPdfFiles(list);
                  e.target.value = '';
                }}
              />
              <button
                type="button"
                onClick={() => addMoreInputRef.current?.click()}
                className="inline-flex min-h-[36px] shrink-0 items-center gap-1.5 rounded-lg border border-[#D0D5DD] bg-white px-3 py-1.5 text-xs font-medium text-[#111827] hover:bg-[#F3F4F6] whitespace-nowrap focus-visible:outline-2 focus-visible:outline-[#1D4ED8]"
              >
                <Plus className="h-3.5 w-3.5" aria-hidden="true" />
                <span>Add more PDFs</span>
              </button>

              {sessionQueue.length > 0 && (
                <select
                  aria-label="Add a session PDF to merge list"
                  defaultValue=""
                  onChange={(e) => {
                    const found = sessionQueue.find((q) => q.id === e.target.value);
                    if (found) addSessionItem(found);
                    e.target.value = '';
                  }}
                  className="min-h-[36px] w-full max-w-full min-w-0 truncate rounded-lg border border-[#D0D5DD] bg-white px-3 py-1.5 text-xs text-[#374151] focus:border-[#1D4ED8] focus:outline-none sm:w-auto sm:max-w-[260px]"
                >
                  <option value="" disabled>
                    + Add from session…
                  </option>
                  {sessionQueue.map((q) => (
                    <option key={q.id} value={q.id}>
                      {q.name} ({q.pageCount}p)
                    </option>
                  ))}
                </select>
              )}
            </div>

            <button
              type="button"
              onClick={() => {
                setFiles([]);
                setResult(null);
                setError(null);
              }}
              className="text-xs font-medium text-[#6B7280] hover:text-[#DC2626]"
            >
              Clear list
            </button>
          </div>

          {/* Ordered PDF queue */}
          <div className="divide-y divide-[#ECEEF2] rounded-xl border border-[#E4E7EC] bg-white">
            {files.map((item, idx) => {
              const validation = rangeValidations[idx];
              return (
                <div
                  key={item.id}
                  className="flex flex-col gap-3 px-4 py-3.5 sm:flex-row sm:items-center sm:justify-between"
                >
                  <div className="flex min-w-0 items-center gap-3">
                    <span className="flex h-7 w-7 shrink-0 items-center justify-center rounded-md bg-[#F1F3F6] font-mono text-xs font-semibold text-[#374151] tabular-nums">
                      {idx + 1}
                    </span>
                    <div className="min-w-0">
                      <div className="truncate text-sm font-medium text-[#111827]">
                        {item.name}
                      </div>
                      <div className="font-mono text-[11px] text-[#6B7280] tabular-nums">
                        {item.pageCount} {item.pageCount === 1 ? 'page' : 'pages'} ·{' '}
                        {formatBytes(item.bytes.byteLength)}
                        {validation.valid && item.pageRange.trim() && (
                          <span className="text-[#1D4ED8]">
                            {' '}
                            · Including {validation.indices.length}p
                          </span>
                        )}
                      </div>
                    </div>
                  </div>

                  <div className="flex items-center gap-2">
                    <div className="min-w-0 flex-1 sm:w-40 sm:flex-none">
                      <input
                        type="text"
                        value={item.pageRange}
                        onChange={(e) => updateRange(item.id, e.target.value)}
                        aria-label={`Page subset for ${item.name}`}
                        placeholder={`All (1–${item.pageCount})`}
                        className={`min-h-[36px] w-full rounded-lg border px-2.5 py-1 font-mono text-xs tabular-nums focus:outline-none focus:ring-2 ${
                          validation.valid
                            ? 'border-[#D0D5DD] bg-[#F9FAFB] text-[#111827] focus:border-[#1D4ED8] focus:bg-white focus:ring-blue-100'
                            : 'border-[#DC2626] bg-red-50/40 text-[#991B1B] focus:ring-red-100'
                        }`}
                      />
                      {!validation.valid && (
                        <p className="mt-1 text-[11px] text-[#DC2626]">{validation.error}</p>
                      )}
                    </div>

                    <div className="flex shrink-0 items-center gap-1">
                      <button
                        type="button"
                        disabled={idx === 0}
                        onClick={() => moveItem(idx, -1)}
                        aria-label={`Move ${item.name} up`}
                        className="inline-flex h-9 w-9 items-center justify-center rounded-lg border border-[#E4E7EC] bg-white text-[#4B5563] hover:bg-[#F3F4F6] disabled:opacity-35 sm:h-8 sm:w-8"
                      >
                        <ArrowUp className="h-3.5 w-3.5" aria-hidden="true" />
                      </button>
                      <button
                        type="button"
                        disabled={idx === files.length - 1}
                        onClick={() => moveItem(idx, 1)}
                        aria-label={`Move ${item.name} down`}
                        className="inline-flex h-9 w-9 items-center justify-center rounded-lg border border-[#E4E7EC] bg-white text-[#4B5563] hover:bg-[#F3F4F6] disabled:opacity-35 sm:h-8 sm:w-8"
                      >
                        <ArrowDown className="h-3.5 w-3.5" aria-hidden="true" />
                      </button>
                      <button
                        type="button"
                        onClick={() => removeItem(item.id)}
                        aria-label={`Remove ${item.name}`}
                        className="inline-flex h-9 w-9 items-center justify-center rounded-lg border border-[#E4E7EC] bg-white text-[#6B7280] hover:text-[#DC2626] sm:h-8 sm:w-8"
                      >
                        <Trash2 className="h-3.5 w-3.5" aria-hidden="true" />
                      </button>
                    </div>
                  </div>
                </div>
              );
            })}
          </div>

          {/* Output name + primary Merge action */}
          <div className="flex flex-col gap-3 rounded-xl border border-[#E4E7EC] bg-[#F9FAFB] p-3.5 sm:flex-row sm:items-end sm:justify-between sm:p-4">
            <div className="w-full flex-1 sm:max-w-sm">
              <label
                htmlFor="merge-output-name"
                className="block text-xs font-medium text-[#374151]"
              >
                Output filename
              </label>
              <input
                id="merge-output-name"
                type="text"
                value={outputFilename}
                onChange={(e) => setOutputFilename(e.target.value)}
                className="mt-1 min-h-[38px] w-full rounded-lg border border-[#D0D5DD] bg-white px-3 py-1.5 font-mono text-xs text-[#111827] focus:border-[#1D4ED8] focus:outline-none focus:ring-2 focus:ring-blue-100"
              />
            </div>

            <button
              type="button"
              disabled={!allValid || Boolean(progress)}
              onClick={() => void handleMerge()}
              className="inline-flex min-h-[40px] w-full items-center justify-center rounded-xl bg-[#1D4ED8] px-5 py-2 text-sm font-semibold text-white shadow-[0_1px_2px_rgba(29,78,216,0.28)] transition-all duration-150 hover:bg-[#1E40AF] active:scale-[0.98] disabled:cursor-not-allowed disabled:bg-[#CBD5E1] disabled:text-[#64748B] whitespace-nowrap sm:w-auto focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#1D4ED8]"
            >
              {files.length < 2
                ? 'Add at least 2 PDFs to merge'
                : `Merge ${files.length} PDFs (${totalSelectedPages} pages)`}
            </button>
          </div>
        </div>
      )}

      {progress && <ToolProgressBar message={progress.message} ratio={progress.ratio} />}

      {result && (
        <ToolResultBanner
          filename={result.name}
          byteLength={result.bytes.byteLength}
          detailText={`${result.pageCount} merged pages`}
          onDownload={() => triggerFileDownload(result.bytes, result.name, 'application/pdf')}
          onSendToCompressor={() => void handleSendToCompressor()}
          isSendingToCompressor={isSending}
        />
      )}
    </div>
  );
}
