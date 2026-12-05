import { useMemo, useState } from 'react';
import { ArrowRight, Download, Package } from 'lucide-react';
import { PDFDocument } from 'pdf-lib';
import type { PdfQueueItem } from '../../types/pdf';
import { formatBytes } from '../../utils/formatters';
import {
  buildSplitEveryNChunks,
  parsePageRangeExpression,
  splitPdfBuffer,
  type SplitChunkOutput,
  type SplitMode,
} from '../../utils/pdfToolsCore';
import { triggerFileDownload } from '../../utils/pdfToolsRender';
import { createZipArchive } from '../../utils/zipArchive';
import { ToolDropZone, ToolProgressBar } from './ToolSharedUi';

interface SplitPdfToolProps {
  sessionQueue: PdfQueueItem[];
  onSendToCompressor: (filename: string, bytes: Uint8Array) => Promise<void>;
}

interface LoadedSource {
  name: string;
  bytes: Uint8Array;
  pageCount: number;
}

export function SplitPdfTool({
  sessionQueue,
  onSendToCompressor,
}: SplitPdfToolProps) {
  const [source, setSource] = useState<LoadedSource | null>(null);
  const [mode, setMode] = useState<SplitMode>('ranges');
  const [rangeExpression, setRangeExpression] = useState('1-2');
  const [mergeRangesIntoSinglePdf, setMergeRangesIntoSinglePdf] = useState(false);
  const [everyN, setEveryN] = useState('2');
  const [progress, setProgress] = useState<{ ratio: number; message: string } | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [outputs, setOutputs] = useState<SplitChunkOutput[]>([]);
  const [sendingName, setSendingName] = useState<string | null>(null);

  const loadPdfFile = async (file: File) => {
    setError(null);
    setOutputs([]);
    try {
      const bytes = new Uint8Array(await file.arrayBuffer());
      const doc = await PDFDocument.load(bytes, { ignoreEncryption: true });
      const count = doc.getPageCount();
      setSource({ name: file.name, bytes, pageCount: count });
      setRangeExpression(count > 1 ? `1-${Math.ceil(count / 2)}` : '1');
    } catch {
      setError(`Could not parse "${file.name}" as a valid PDF.`);
    }
  };

  const loadSessionItem = (item: PdfQueueItem) => {
    setError(null);
    setOutputs([]);
    setSource({
      name: item.name,
      bytes: item.originalBytes,
      pageCount: item.pageCount,
    });
    setRangeExpression(item.pageCount > 1 ? `1-${Math.ceil(item.pageCount / 2)}` : '1');
  };

  const previewPlan = useMemo(() => {
    if (!source) return { valid: false, chunks: [] as Array<{ label: string; count: number }>, error: '' };
    if (mode === 'ranges') {
      const parsed = parsePageRangeExpression(rangeExpression, source.pageCount, {
        allowEmptyAll: false,
      });
      if (!parsed.valid) {
        return { valid: false, chunks: [], error: parsed.error ?? 'Invalid range.' };
      }
      if (mergeRangesIntoSinglePdf) {
        return {
          valid: true,
          chunks: [{ label: `Extracted (${parsed.indices.length}p)`, count: parsed.indices.length }],
          error: '',
        };
      }
      return {
        valid: true,
        chunks: parsed.groups.map((g) => ({
          label: `Pages ${g.label}`,
          count: g.indices.length,
        })),
        error: '',
      };
    }

    if (mode === 'every-n') {
      const n = Number(everyN);
      if (!Number.isFinite(n) || n < 1 || !Number.isInteger(n)) {
        return { valid: false, chunks: [], error: 'Enter a whole number ≥ 1.' };
      }
      const chunks = buildSplitEveryNChunks(source.pageCount, n);
      return {
        valid: true,
        chunks: chunks.map((c) => ({ label: c.label, count: c.indices.length })),
        error: '',
      };
    }

    const singles = buildSplitEveryNChunks(source.pageCount, 1);
    return {
      valid: true,
      chunks: singles.map((c) => ({ label: c.label, count: 1 })),
      error: '',
    };
  }, [everyN, mergeRangesIntoSinglePdf, mode, rangeExpression, source]);

  const handleSplit = async () => {
    if (!source || !previewPlan.valid || progress) return;
    setError(null);
    setOutputs([]);
    setProgress({ ratio: 0.08, message: 'Splitting PDF…' });
    try {
      const res = await splitPdfBuffer({
        sourceName: source.name,
        sourceBytes: source.bytes,
        mode,
        rangeExpression,
        everyN: Number(everyN) || 1,
        mergeRangesIntoSinglePdf,
        onProgress: (ratio, message) => setProgress({ ratio, message }),
      });
      setOutputs(res);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to split this PDF.');
    } finally {
      setProgress(null);
    }
  };

  const handleDownloadZip = () => {
    if (outputs.length === 0 || !source) return;
    const baseName = source.name.replace(/\.pdf$/i, '') || 'split-pdf';
    const zipBytes = createZipArchive(
      outputs.map((o) => ({ name: o.name, data: o.bytes }))
    );
    triggerFileDownload(zipBytes, `${baseName}-split.zip`, 'application/zip');
  };

  const handleSendChunk = async (chunk: SplitChunkOutput) => {
    setSendingName(chunk.name);
    try {
      await onSendToCompressor(chunk.name, chunk.bytes);
    } finally {
      setSendingName(null);
    }
  };

  return (
    <div className="space-y-5">
      <div className="flex flex-wrap items-start justify-between gap-4 border-b border-[#ECEEF2] pb-4">
        <div>
          <h1 className="font-display text-xl font-bold tracking-tight text-[#111827]">
            Split &amp; Extract PDF
          </h1>
          <p className="mt-1 text-xs text-[#4B5563]">
            Extract exact page ranges into one file, split into separate chunks, or burst every
            page into its own PDF.
          </p>
        </div>
        {source && (
          <button
            type="button"
            onClick={() => {
              setSource(null);
              setOutputs([]);
              setError(null);
            }}
            className="text-xs font-medium text-[#6B7280] hover:text-[#111827]"
          >
            Choose another PDF
          </button>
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

      {!source ? (
        <ToolDropZone
          title="Drop a PDF to split or extract pages"
          subtitle="Split by custom page ranges (1-3, 5, 7-9), every N pages, or individual pages"
          accept="application/pdf,.pdf"
          buttonLabel="Select PDF File"
          sessionQueue={sessionQueue}
          onFilesPicked={(list) => void loadPdfFile(list[0])}
          onSessionItemPicked={loadSessionItem}
        />
      ) : (
        <div className="space-y-4">
          {/* Loaded file summary */}
          <div className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-[#E4E7EC] bg-[#F9FAFB] px-3.5 py-2.5 text-xs sm:px-4 sm:py-3">
            <span className="min-w-0 truncate font-semibold text-[#111827]" title={source.name}>
              {source.name}
            </span>
            <span className="shrink-0 font-mono text-[#4B5563] tabular-nums">
              {source.pageCount} {source.pageCount === 1 ? 'page' : 'pages'} ·{' '}
              {formatBytes(source.bytes.byteLength)}
            </span>
          </div>

          {/* Mode selector & parameters */}
          <div className="mac-card space-y-4 p-4 sm:p-5">
            <div
              role="group"
              aria-label="Split mode"
              className="mac-segmented grid grid-cols-3 gap-0.5 rounded-xl p-1 sm:gap-1"
            >
              {(
                [
                  { id: 'ranges', label: 'Custom Ranges', short: 'Ranges' },
                  { id: 'every-n', label: 'Every N Pages', short: 'Every N' },
                  { id: 'single-pages', label: 'All Single Pages', short: 'Single' },
                ] as const
              ).map((opt) => (
                <button
                  key={opt.id}
                  type="button"
                  aria-pressed={mode === opt.id}
                  onClick={() => {
                    setMode(opt.id);
                    setOutputs([]);
                  }}
                  className={`min-h-[34px] rounded-lg px-1.5 text-[11px] font-medium transition-all duration-150 active:scale-[0.98] whitespace-nowrap sm:min-h-[36px] sm:px-2 sm:text-xs focus-visible:outline-2 focus-visible:outline-[#1D4ED8] ${
                    mode === opt.id
                      ? 'mac-segmented-pill-active font-semibold'
                      : 'text-[#4B5563] hover:text-[#111827]'
                  }`}
                >
                  <span className="sm:hidden">{opt.short}</span>
                  <span className="hidden sm:inline">{opt.label}</span>
                </button>
              ))}
            </div>

            {mode === 'ranges' && (
              <div className="space-y-3">
                <div>
                  <label
                    htmlFor="split-range-input"
                    className="block text-xs font-medium text-[#111827]"
                  >
                    Page ranges (1–{source.pageCount})
                  </label>
                  <input
                    id="split-range-input"
                    type="text"
                    value={rangeExpression}
                    onChange={(e) => {
                      setRangeExpression(e.target.value);
                      setOutputs([]);
                    }}
                    placeholder="e.g. 1-3, 5, 7-9"
                    className="mt-1.5 min-h-[40px] w-full rounded-lg border border-[#D0D5DD] bg-white px-3 py-2 font-mono text-sm text-[#111827] tabular-nums focus:border-[#1D4ED8] focus:outline-none focus:ring-2 focus:ring-blue-100"
                  />
                  {previewPlan.error && (
                    <p className="mt-1 text-xs font-medium text-[#DC2626]">
                      {previewPlan.error}
                    </p>
                  )}
                </div>

                <label className="flex items-center gap-2.5 text-xs text-[#374151]">
                  <input
                    type="checkbox"
                    checked={mergeRangesIntoSinglePdf}
                    onChange={(e) => {
                      setMergeRangesIntoSinglePdf(e.target.checked);
                      setOutputs([]);
                    }}
                    className="h-4 w-4 rounded border-[#D0D5DD] text-[#1D4ED8] focus:ring-[#1D4ED8]"
                  />
                  <span>
                    Extract all listed ranges into a single combined PDF (instead of separate
                    files per range)
                  </span>
                </label>
              </div>
            )}

            {mode === 'every-n' && (
              <div className="max-w-xs space-y-1.5">
                <label
                  htmlFor="split-every-n"
                  className="block text-xs font-medium text-[#111827]"
                >
                  Pages per output file
                </label>
                <input
                  id="split-every-n"
                  type="number"
                  min={1}
                  max={source.pageCount}
                  step={1}
                  value={everyN}
                  onChange={(e) => {
                    setEveryN(e.target.value);
                    setOutputs([]);
                  }}
                  className="min-h-[40px] w-full rounded-lg border border-[#D0D5DD] bg-white px-3 py-2 font-mono text-sm text-[#111827] tabular-nums focus:border-[#1D4ED8] focus:outline-none focus:ring-2 focus:ring-blue-100"
                />
                {previewPlan.error && (
                  <p className="text-xs font-medium text-[#DC2626]">{previewPlan.error}</p>
                )}
              </div>
            )}

            {mode === 'single-pages' && (
              <p className="text-xs text-[#4B5563]">
                Creates {source.pageCount} individual 1-page PDF files ready for single download
                or bundled ZIP export.
              </p>
            )}

            {/* Live chunk preview summary + Split action */}
            <div className="flex flex-col gap-3 border-t border-[#ECEEF2] pt-4 sm:flex-row sm:items-center sm:justify-between">
              <div className="font-mono text-xs text-[#4B5563] tabular-nums">
                {previewPlan.valid
                  ? `Will generate ${previewPlan.chunks.length} ${
                      previewPlan.chunks.length === 1 ? 'PDF file' : 'PDF files'
                    }: ${previewPlan.chunks
                      .slice(0, 5)
                      .map((c) => c.label)
                      .join(', ')}${previewPlan.chunks.length > 5 ? '…' : ''}`
                  : 'Enter a valid range to preview outputs'}
              </div>

              <button
                type="button"
                disabled={!previewPlan.valid || Boolean(progress)}
                onClick={() => void handleSplit()}
                className="inline-flex min-h-[40px] w-full items-center justify-center rounded-xl bg-[#1D4ED8] px-5 py-2 text-sm font-semibold text-white shadow-[0_1px_2px_rgba(29,78,216,0.28)] transition-all duration-150 hover:bg-[#1E40AF] active:scale-[0.98] disabled:cursor-not-allowed disabled:bg-[#CBD5E1] disabled:text-[#64748B] whitespace-nowrap sm:w-auto focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#1D4ED8]"
              >
                {previewPlan.chunks.length === 1
                  ? 'Extract PDF'
                  : `Split into ${previewPlan.chunks.length} PDFs`}
              </button>
            </div>
          </div>
        </div>
      )}

      {progress && <ToolProgressBar message={progress.message} ratio={progress.ratio} />}

      {outputs.length > 0 && (
        <div
          data-testid="split-results"
          className="space-y-3 rounded-xl border border-[#BBF7D0] bg-[#F0FDF4]/60 p-4"
        >
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div>
              <div className="text-sm font-semibold text-[#14532D]">
                {outputs.length} {outputs.length === 1 ? 'file ready' : 'split PDFs ready'}
              </div>
              <div className="font-mono text-xs text-[#166534] tabular-nums">
                Total size:{' '}
                {formatBytes(outputs.reduce((sum, o) => sum + o.bytes.byteLength, 0))}
              </div>
            </div>

            {outputs.length > 1 && (
              <button
                type="button"
                onClick={handleDownloadZip}
                className="inline-flex min-h-[38px] w-full items-center justify-center gap-1.5 rounded-xl bg-[#111827] px-3.5 py-2 text-xs font-semibold text-white hover:bg-[#1F2937] whitespace-nowrap sm:w-auto focus-visible:outline-2 focus-visible:outline-[#1D4ED8]"
              >
                <Package className="h-3.5 w-3.5" aria-hidden="true" />
                <span>Download All (.zip)</span>
              </button>
            )}
          </div>

          <div className="divide-y divide-[#DCFCE7] rounded-xl border border-[#BBF7D0] bg-white">
            {outputs.map((chunk) => (
              <div
                key={chunk.name}
                className="flex flex-col gap-2.5 px-3.5 py-3 text-xs sm:flex-row sm:items-center sm:justify-between sm:px-4"
              >
                <div className="min-w-0">
                  <div className="truncate font-medium text-[#111827]">{chunk.name}</div>
                  <div className="font-mono text-[11px] text-[#6B7280] tabular-nums">
                    {chunk.pageCount} {chunk.pageCount === 1 ? 'page' : 'pages'} ·{' '}
                    {formatBytes(chunk.bytes.byteLength)}
                  </div>
                </div>
                <div className="flex items-center gap-2 shrink-0">
                  <button
                    type="button"
                    onClick={() =>
                      triggerFileDownload(chunk.bytes, chunk.name, 'application/pdf')
                    }
                    className="inline-flex h-8 flex-1 items-center justify-center gap-1 rounded-lg border border-[#D0D5DD] bg-white px-2.5 text-xs font-medium text-[#111827] hover:bg-[#F3F4F6] whitespace-nowrap sm:flex-initial"
                  >
                    <Download className="h-3.5 w-3.5" aria-hidden="true" />
                    <span>Save</span>
                  </button>
                  <button
                    type="button"
                    disabled={sendingName === chunk.name}
                    onClick={() => void handleSendChunk(chunk)}
                    className="inline-flex h-8 flex-[2] items-center justify-center gap-1 rounded-lg bg-[#1D4ED8] px-2.5 text-xs font-semibold text-white hover:bg-[#1E40AF] disabled:opacity-50 whitespace-nowrap sm:flex-initial"
                  >
                    <span>Send to Compressor</span>
                    <ArrowRight className="h-3 w-3" aria-hidden="true" />
                  </button>
                </div>
              </div>
            ))}
          </div>
        </div>
      )}
    </div>
  );
}
