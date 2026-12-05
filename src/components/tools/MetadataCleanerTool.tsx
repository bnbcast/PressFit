import { useState } from 'react';
import { ShieldAlert, ShieldCheck } from 'lucide-react';
import type { PdfQueueItem } from '../../types/pdf';
import { formatBytes } from '../../utils/formatters';
import {
  readPdfMetadata,
  updateOrStripPdfMetadata,
  type PdfMetadataFields,
} from '../../utils/pdfToolsCore';
import { triggerFileDownload } from '../../utils/pdfToolsRender';
import {
  ToolDropZone,
  ToolProgressBar,
  ToolResultBanner,
} from './ToolSharedUi';

interface MetadataCleanerToolProps {
  sessionQueue: PdfQueueItem[];
  onSendToCompressor: (filename: string, bytes: Uint8Array) => Promise<void>;
}

const EDITABLE_FIELDS: Array<{
  key: keyof Pick<
    PdfMetadataFields,
    'title' | 'author' | 'subject' | 'keywords' | 'creator' | 'producer'
  >;
  label: string;
  placeholder: string;
}> = [
  { key: 'title', label: 'Document Title', placeholder: 'None set' },
  { key: 'author', label: 'Author', placeholder: 'None set' },
  { key: 'subject', label: 'Subject', placeholder: 'None set' },
  { key: 'keywords', label: 'Keywords (comma-separated)', placeholder: 'None set' },
  { key: 'creator', label: 'Creator Application', placeholder: 'None set' },
  { key: 'producer', label: 'PDF Producer', placeholder: 'None set' },
];

export function MetadataCleanerTool({
  sessionQueue,
  onSendToCompressor,
}: MetadataCleanerToolProps) {
  const [source, setSource] = useState<{
    name: string;
    bytes: Uint8Array;
    pageCount: number;
    populatedCount: number;
  } | null>(null);
  const [fields, setFields] = useState<PdfMetadataFields>({
    title: '',
    author: '',
    subject: '',
    keywords: '',
    creator: '',
    producer: '',
    creationDate: '',
    modificationDate: '',
  });
  const [progress, setProgress] = useState<{ ratio: number; message: string } | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [result, setResult] = useState<{
    name: string;
    bytes: Uint8Array;
    detail: string;
  } | null>(null);
  const [isSending, setIsSending] = useState(false);

  const loadPdf = async (name: string, bytes: Uint8Array) => {
    setError(null);
    setResult(null);
    setProgress({ ratio: 0.35, message: 'Inspecting embedded PDF metadata…' });
    try {
      const inspected = await readPdfMetadata(bytes);
      setSource({
        name,
        bytes,
        pageCount: inspected.pageCount,
        populatedCount: inspected.populatedCount,
      });
      setFields(inspected.metadata);
    } catch {
      setError(`Could not inspect "${name}" as a valid PDF.`);
    } finally {
      setProgress(null);
    }
  };

  const handleAction = async (mode: 'update' | 'strip') => {
    if (!source || progress) return;
    setError(null);
    setResult(null);
    setProgress({
      ratio: 0.45,
      message:
        mode === 'strip'
          ? 'Rebuilding clean PDF without metadata…'
          : 'Saving updated metadata fields…',
    });
    try {
      const out = await updateOrStripPdfMetadata(source.bytes, mode, fields);
      const base = source.name.replace(/\.pdf$/i, '') || 'document';
      if (mode === 'strip') {
        const refreshed = await readPdfMetadata(out.bytes);
        setFields(refreshed.metadata);
        setSource((prev) =>
          prev
            ? { ...prev, populatedCount: refreshed.populatedCount }
            : prev
        );
      }
      setResult({
        name: mode === 'strip' ? `${base}-clean.pdf` : `${base}-updated.pdf`,
        bytes: out.bytes,
        detail:
          mode === 'strip'
            ? `All metadata stripped · ${out.pageCount} pages`
            : `Metadata updated · ${out.pageCount} pages`,
      });
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to update PDF metadata.');
    } finally {
      setProgress(null);
    }
  };

  const handleSend = async () => {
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
            Metadata &amp; Privacy Cleaner
          </h1>
          <p className="mt-1 text-xs text-[#4B5563]">
            Audit hidden author names, scanner models, and timestamps embedded inside PDFs—edit
            fields or strip all metadata in one click.
          </p>
        </div>
        {source && (
          <button
            type="button"
            onClick={() => {
              setSource(null);
              setResult(null);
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

      {progress && <ToolProgressBar message={progress.message} ratio={progress.ratio} />}

      {!source && !progress && (
        <ToolDropZone
          title="Drop a PDF to inspect or strip embedded metadata"
          subtitle="Checks Title, Author, Subject, Keywords, Creator software, Producer, and timestamps locally"
          accept="application/pdf,.pdf"
          buttonLabel="Select PDF File"
          sessionQueue={sessionQueue}
          onFilesPicked={(list) => {
            const f = list[0];
            if (f) f.arrayBuffer().then((buf) => void loadPdf(f.name, new Uint8Array(buf)));
          }}
          onSessionItemPicked={(item) => void loadPdf(item.name, item.originalBytes)}
        />
      )}

      {source && (
        <div className="space-y-4">
          {/* Privacy Audit Banner */}
          <div
            className={`flex flex-wrap items-center justify-between gap-2.5 rounded-xl border px-3.5 py-3 text-xs sm:px-4 sm:py-3.5 ${
              source.populatedCount > 0
                ? 'border-[#FDE68A] bg-[#FFFBEB]'
                : 'border-[#BBF7D0] bg-[#F0FDF4]'
            }`}
          >
            <div className="flex min-w-0 items-center gap-2.5">
              {source.populatedCount > 0 ? (
                <ShieldAlert className="h-4 w-4 shrink-0 text-[#D97706]" aria-hidden="true" />
              ) : (
                <ShieldCheck className="h-4 w-4 shrink-0 text-[#16A34A]" aria-hidden="true" />
              )}
              <div className="min-w-0">
                <div className="truncate font-semibold text-[#111827]">{source.name}</div>
                <div className="font-mono text-[11px] text-[#4B5563] tabular-nums">
                  {source.populatedCount > 0
                    ? `${source.populatedCount} embedded metadata ${
                        source.populatedCount === 1 ? 'field' : 'fields'
                      } detected`
                    : 'No identifying metadata fields detected'}
                </div>
              </div>
            </div>
            <span className="shrink-0 font-mono text-[#4B5563] tabular-nums">
              {source.pageCount}p · {formatBytes(source.bytes.byteLength)}
            </span>
          </div>

          {/* Editable Metadata Form */}
          <div className="mac-card space-y-4 p-4 sm:p-5">
            <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
              {EDITABLE_FIELDS.map((item) => (
                <div key={item.key}>
                  <label
                    htmlFor={`meta-${item.key}`}
                    className="block text-xs font-medium text-[#374151]"
                  >
                    {item.label}
                  </label>
                  <input
                    id={`meta-${item.key}`}
                    type="text"
                    value={fields[item.key]}
                    onChange={(e) => {
                      setResult(null);
                      setFields((prev) => ({ ...prev, [item.key]: e.target.value }));
                    }}
                    placeholder={item.placeholder}
                    className="mt-1 min-h-[38px] w-full rounded-lg border border-[#D0D5DD] bg-white px-3 py-1.5 text-xs text-[#111827] focus:border-[#1D4ED8] focus:outline-none focus:ring-2 focus:ring-blue-100"
                  />
                </div>
              ))}
            </div>

            <div className="grid grid-cols-1 gap-3 border-t border-[#ECEEF2] pt-3 text-xs sm:grid-cols-2">
              <div>
                <span className="text-[#6B7280]">Creation timestamp: </span>
                <span className="font-mono text-[#111827] tabular-nums">
                  {fields.creationDate || 'None'}
                </span>
              </div>
              <div>
                <span className="text-[#6B7280]">Last modified: </span>
                <span className="font-mono text-[#111827] tabular-nums">
                  {fields.modificationDate || 'None'}
                </span>
              </div>
            </div>

            <div className="flex flex-wrap items-center justify-between gap-3 border-t border-[#ECEEF2] pt-4">
              <button
                type="button"
                disabled={Boolean(progress)}
                onClick={() => void handleAction('strip')}
                className="inline-flex min-h-[40px] w-full items-center justify-center rounded-xl bg-[#1D4ED8] px-4 py-2 text-xs font-semibold text-white shadow-[0_1px_2px_rgba(29,78,216,0.28)] transition-all duration-150 hover:bg-[#1E40AF] active:scale-[0.98] disabled:opacity-50 whitespace-nowrap sm:w-auto"
              >
                Strip All Metadata (Privacy Clean)
              </button>

              <button
                type="button"
                disabled={Boolean(progress)}
                onClick={() => void handleAction('update')}
                className="inline-flex min-h-[40px] w-full items-center justify-center rounded-xl border border-black/[0.09] bg-white px-4 py-2 text-xs font-medium text-[#111827] transition-all duration-150 hover:bg-[#F3F4F6] active:scale-[0.98] disabled:opacity-50 whitespace-nowrap sm:w-auto"
              >
                Save Edited Fields
              </button>
            </div>
          </div>
        </div>
      )}

      {result && (
        <ToolResultBanner
          filename={result.name}
          byteLength={result.bytes.byteLength}
          detailText={result.detail}
          onDownload={() => triggerFileDownload(result.bytes, result.name, 'application/pdf')}
          onSendToCompressor={() => void handleSend()}
          isSendingToCompressor={isSending}
        />
      )}
    </div>
  );
}
