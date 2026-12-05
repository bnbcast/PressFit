import { useMemo, useState } from 'react';
import { Download, Package } from 'lucide-react';
import { PDFDocument } from 'pdf-lib';
import type { PdfQueueItem } from '../../types/pdf';
import { formatBytes } from '../../utils/formatters';
import { parsePageRangeExpression } from '../../utils/pdfToolsCore';
import {
  exportPdfPagesToImages,
  triggerFileDownload,
  type ExportedPageImage,
} from '../../utils/pdfToolsRender';
import { createZipArchive } from '../../utils/zipArchive';
import { ToolDropZone, ToolProgressBar } from './ToolSharedUi';

interface PdfToImagesToolProps {
  sessionQueue: PdfQueueItem[];
}

const DPI_OPTIONS = [100, 150, 200, 300] as const;

export function PdfToImagesTool({ sessionQueue }: PdfToImagesToolProps) {
  const [source, setSource] = useState<{
    name: string;
    bytes: Uint8Array;
    pageCount: number;
  } | null>(null);
  const [format, setFormat] = useState<'png' | 'jpg'>('png');
  const [dpi, setDpi] = useState<number>(150);
  const [rangeInput, setRangeInput] = useState('');
  const [progress, setProgress] = useState<{ ratio: number; message: string } | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [exported, setExported] = useState<ExportedPageImage[]>([]);

  const loadPdf = async (name: string, bytes: Uint8Array) => {
    setError(null);
    setExported([]);
    try {
      const doc = await PDFDocument.load(bytes, { ignoreEncryption: true });
      setSource({ name, bytes, pageCount: doc.getPageCount() });
      setRangeInput('');
    } catch {
      setError(`Could not parse "${name}" as a valid PDF.`);
    }
  };

  const parsedRange = useMemo(() => {
    if (!source) return { valid: false, indices: [] as number[], error: '' };
    return parsePageRangeExpression(rangeInput, source.pageCount, {
      allowEmptyAll: true,
    });
  }, [rangeInput, source]);

  const handleExport = async () => {
    if (!source || !parsedRange.valid || progress) return;
    setError(null);
    setExported([]);
    setProgress({ ratio: 0.08, message: 'Rendering PDF pages to images…' });
    try {
      const results = await exportPdfPagesToImages({
        sourceName: source.name,
        pdfBytes: source.bytes,
        pageIndices: parsedRange.indices,
        format,
        dpi,
        onProgress: (ratio, message) => setProgress({ ratio, message }),
      });
      setExported(results);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to export PDF pages.');
    } finally {
      setProgress(null);
    }
  };

  const handleDownloadZip = () => {
    if (!source || exported.length === 0) return;
    const base = source.name.replace(/\.pdf$/i, '') || 'pdf-images';
    const zipBytes = createZipArchive(
      exported.map((img) => ({ name: img.name, data: img.bytes }))
    );
    triggerFileDownload(zipBytes, `${base}-${format}-${dpi}dpi.zip`, 'application/zip');
  };

  return (
    <div className="space-y-5">
      <div className="flex flex-wrap items-start justify-between gap-4 border-b border-[#ECEEF2] pb-4">
        <div>
          <h1 className="font-display text-xl font-bold tracking-tight text-[#111827]">
            PDF to Images
          </h1>
          <p className="mt-1 text-xs text-[#4B5563]">
            Rasterize PDF pages into crisp PNG or JPG images at 100–300 DPI for slide decks,
            portals, or image-only forms.
          </p>
        </div>
        {source && (
          <button
            type="button"
            onClick={() => {
              setSource(null);
              setExported([]);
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
          title="Drop a PDF to export pages as PNG or JPG"
          subtitle="Select all pages or specific ranges like 1-3, 5 and export at up to 300 DPI"
          accept="application/pdf,.pdf"
          buttonLabel="Select PDF File"
          sessionQueue={sessionQueue}
          onFilesPicked={(list) => {
            const f = list[0];
            if (f) f.arrayBuffer().then((buf) => void loadPdf(f.name, new Uint8Array(buf)));
          }}
          onSessionItemPicked={(item) => void loadPdf(item.name, item.originalBytes)}
        />
      ) : (
        <div className="space-y-4">
          <div className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-[#E4E7EC] bg-[#F9FAFB] px-4 py-3 text-xs">
            <span className="font-semibold text-[#111827]">{source.name}</span>
            <span className="font-mono text-[#4B5563] tabular-nums">
              {source.pageCount} {source.pageCount === 1 ? 'page' : 'pages'} ·{' '}
              {formatBytes(source.bytes.byteLength)}
            </span>
          </div>

          <div className="mac-card grid grid-cols-1 gap-4 p-4 sm:grid-cols-3 sm:p-5">
            <div className="space-y-1.5">
              <span className="block text-xs font-semibold text-[#111827]">Image format</span>
              <div
                role="group"
                aria-label="Output image format"
                className="mac-segmented grid grid-cols-2 gap-1 rounded-xl p-1"
              >
                {(['png', 'jpg'] as const).map((fmt) => (
                  <button
                    key={fmt}
                    type="button"
                    aria-pressed={format === fmt}
                    onClick={() => {
                      setFormat(fmt);
                      setExported([]);
                    }}
                    className={`min-h-[36px] rounded-lg font-mono text-xs font-medium uppercase transition-all duration-150 active:scale-[0.98] ${
                      format === fmt
                        ? 'mac-segmented-pill-active font-semibold'
                        : 'text-[#4B5563] hover:text-[#111827]'
                    }`}
                  >
                    {fmt}
                  </button>
                ))}
              </div>
            </div>

            <div className="space-y-1.5">
              <span className="block text-xs font-semibold text-[#111827]">
                Resolution (DPI)
              </span>
              <div
                role="group"
                aria-label="Export DPI"
                className="mac-segmented grid grid-cols-4 gap-1 rounded-xl p-1"
              >
                {DPI_OPTIONS.map((opt) => (
                  <button
                    key={opt}
                    type="button"
                    aria-pressed={dpi === opt}
                    onClick={() => {
                      setDpi(opt);
                      setExported([]);
                    }}
                    className={`min-h-[36px] rounded-lg font-mono text-xs font-medium tabular-nums transition-all duration-150 active:scale-[0.98] ${
                      dpi === opt
                        ? 'mac-segmented-pill-active font-semibold'
                        : 'text-[#4B5563] hover:text-[#111827]'
                    }`}
                  >
                    {opt}
                  </button>
                ))}
              </div>
            </div>

            <div className="space-y-1.5">
              <label
                htmlFor="pdf-to-img-range"
                className="block text-xs font-semibold text-[#111827]"
              >
                Pages (blank = all)
              </label>
              <input
                id="pdf-to-img-range"
                type="text"
                value={rangeInput}
                onChange={(e) => {
                  setRangeInput(e.target.value);
                  setExported([]);
                }}
                placeholder={`All (1–${source.pageCount})`}
                className="min-h-[38px] w-full rounded-lg border border-[#D0D5DD] bg-white px-3 py-1.5 font-mono text-xs text-[#111827] tabular-nums focus:border-[#1D4ED8] focus:outline-none focus:ring-2 focus:ring-blue-100"
              />
              {!parsedRange.valid && (
                <p className="text-[11px] text-[#DC2626]">{parsedRange.error}</p>
              )}
            </div>
          </div>

          <div className="flex justify-end">
            <button
              type="button"
              disabled={!parsedRange.valid || Boolean(progress)}
              onClick={() => void handleExport()}
              className="inline-flex min-h-[40px] w-full items-center justify-center rounded-xl bg-[#1D4ED8] px-5 py-2 text-sm font-semibold text-white shadow-[0_1px_2px_rgba(29,78,216,0.28)] transition-all duration-150 hover:bg-[#1E40AF] active:scale-[0.98] disabled:cursor-not-allowed disabled:bg-[#CBD5E1] disabled:text-[#64748B] whitespace-nowrap sm:w-auto"
            >
              Export {parsedRange.valid ? parsedRange.indices.length : 0}{' '}
              {parsedRange.indices.length === 1 ? 'Page' : 'Pages'} as {format.toUpperCase()}
            </button>
          </div>
        </div>
      )}

      {progress && <ToolProgressBar message={progress.message} ratio={progress.ratio} />}

      {exported.length > 0 && (
        <div className="space-y-4 rounded-xl border border-[#BBF7D0] bg-[#F0FDF4]/60 p-4">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div>
              <div className="text-sm font-semibold text-[#14532D]">
                {exported.length} {exported.length === 1 ? 'image ready' : 'images ready'}
              </div>
              <div className="font-mono text-xs text-[#166534] tabular-nums">
                {dpi} DPI · {format.toUpperCase()} · Total{' '}
                {formatBytes(exported.reduce((s, img) => s + img.bytes.byteLength, 0))}
              </div>
            </div>
            {exported.length > 1 && (
              <button
                type="button"
                onClick={handleDownloadZip}
                className="inline-flex min-h-[38px] w-full items-center justify-center gap-1.5 rounded-xl bg-[#111827] px-3.5 py-2 text-xs font-semibold text-white hover:bg-[#1F2937] whitespace-nowrap sm:w-auto"
              >
                <Package className="h-3.5 w-3.5" aria-hidden="true" />
                <span>Download All (.zip)</span>
              </button>
            )}
          </div>

          <div className="grid grid-cols-2 gap-3 sm:grid-cols-3 md:grid-cols-4">
            {exported.map((img) => (
              <div
                key={img.name}
                className="flex flex-col justify-between rounded-lg border border-[#BBF7D0] bg-white p-2.5"
              >
                <div className="flex h-36 items-center justify-center overflow-hidden rounded border border-[#ECEEF2] bg-[#F9FAFB] p-1.5">
                  <img
                    src={img.previewUrl}
                    alt={`Page ${img.pageNumber}`}
                    className="max-h-full max-w-full object-contain"
                  />
                </div>
                <div className="mt-2 space-y-1.5">
                  <div className="truncate font-mono text-[11px] font-semibold text-[#111827]">
                    Page {img.pageNumber}
                  </div>
                  <div className="font-mono text-[11px] text-[#6B7280] tabular-nums">
                    {img.widthPx}×{img.heightPx} · {formatBytes(img.bytes.byteLength)}
                  </div>
                  <button
                    type="button"
                    onClick={() => triggerFileDownload(img.bytes, img.name, img.mimeType)}
                    className="inline-flex h-7 w-full items-center justify-center gap-1 rounded-md border border-[#D0D5DD] bg-white text-xs font-medium text-[#111827] hover:bg-[#F3F4F6]"
                  >
                    <Download className="h-3 w-3" aria-hidden="true" />
                    <span>Save {format.toUpperCase()}</span>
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
