import { useRef, useState } from 'react';
import {
  ArrowLeft,
  ArrowRight,
  Plus,
  RotateCw,
  Trash2,
} from 'lucide-react';
import {
  formatBytes,
  isAllowedUploadImageFile,
  MAX_UPLOAD_FILE_BYTES,
} from '../../utils/formatters';
import {
  buildPdfFromImages,
  type ImagePageMargin,
  type ImagePageOrientation,
  type ImagePageSize,
} from '../../utils/pdfToolsCore';
import {
  normalizeBrowserImageFile,
  triggerFileDownload,
  type NormalizedBrowserImage,
} from '../../utils/pdfToolsRender';
import {
  ToolDropZone,
  ToolProgressBar,
  ToolResultBanner,
} from './ToolSharedUi';

interface ImagesToPdfToolProps {
  onSendToCompressor: (filename: string, bytes: Uint8Array) => Promise<void>;
}

export function ImagesToPdfTool({ onSendToCompressor }: ImagesToPdfToolProps) {
  const [images, setImages] = useState<NormalizedBrowserImage[]>([]);
  const [pageSize, setPageSize] = useState<ImagePageSize>('a4');
  const [orientation, setOrientation] = useState<ImagePageOrientation>('auto');
  const [margin, setMargin] = useState<ImagePageMargin>('standard');
  const [outputName, setOutputName] = useState('scanned-images.pdf');
  const [progress, setProgress] = useState<{ ratio: number; message: string } | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [result, setResult] = useState<{
    name: string;
    bytes: Uint8Array;
    pageCount: number;
  } | null>(null);
  const [isSending, setIsSending] = useState(false);
  const addMoreRef = useRef<HTMLInputElement | null>(null);

  const handleAddImages = async (incoming: File[]) => {
    setError(null);
    setResult(null);
    const added: NormalizedBrowserImage[] = [];
    const failed: string[] = [];

    for (let i = 0; i < incoming.length; i++) {
      const file = incoming[i];
      if (!isAllowedUploadImageFile(file)) {
        failed.push(`${file.name} (unsupported image type)`);
        continue;
      }
      if (file.size > MAX_UPLOAD_FILE_BYTES) {
        failed.push(`${file.name} (exceeds 150 MB limit)`);
        continue;
      }
      setProgress({
        ratio: (i + 0.5) / incoming.length,
        message: `Loading ${file.name}…`,
      });
      try {
        const normalized = await normalizeBrowserImageFile(file);
        added.push(normalized);
      } catch {
        failed.push(`${file.name} (could not decode)`);
      }
    }

    setProgress(null);
    if (added.length > 0) {
      setImages((prev) => [...prev, ...added]);
    }
    if (failed.length > 0) {
      setError(`Skipped ${failed.join(', ')}.`);
    }
  };

  const moveImage = (idx: number, delta: -1 | 1) => {
    const target = idx + delta;
    if (target < 0 || target >= images.length) return;
    setResult(null);
    setImages((prev) => {
      const next = [...prev];
      const [item] = next.splice(idx, 1);
      next.splice(target, 0, item);
      return next;
    });
  };

  const rotateImage = (id: string) => {
    setResult(null);
    setImages((prev) =>
      prev.map((img) =>
        img.id === id ? { ...img, rotationDeg: (img.rotationDeg + 90) % 360 } : img
      )
    );
  };

  const removeImage = (id: string) => {
    setResult(null);
    setImages((prev) => prev.filter((img) => img.id !== id));
  };

  const handleCreatePdf = async () => {
    if (images.length === 0 || progress) return;
    setError(null);
    setResult(null);
    setProgress({ ratio: 0.1, message: 'Packing images into PDF…' });
    try {
      const built = await buildPdfFromImages({
        images: images.map((img) => ({
          name: img.name,
          mimeType: img.mimeType,
          bytes: img.bytes,
          rotationDeg: img.rotationDeg,
        })),
        pageSize,
        orientation,
        margin,
        onProgress: (ratio, message) => setProgress({ ratio, message }),
      });
      const cleanName = outputName.trim().toLowerCase().endsWith('.pdf')
        ? outputName.trim()
        : `${outputName.trim() || 'scanned-images'}.pdf`;
      setResult({
        name: cleanName,
        bytes: built.bytes,
        pageCount: built.pageCount,
      });
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to create PDF from images.');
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
            Images to PDF
          </h1>
          <p className="mt-1 text-xs text-[#4B5563]">
            Pack mobile scan photos (JPG, PNG, WebP) into a clean A4 or Letter PDF, then send
            straight to the Exact-Size Compressor to fit portal limits.
          </p>
        </div>
        {images.length > 0 && (
          <div className="font-mono text-xs text-[#4B5563] tabular-nums">
            {images.length} {images.length === 1 ? 'image' : 'images'} ·{' '}
            {formatBytes(images.reduce((s, img) => s + img.bytes.byteLength, 0))}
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

      {progress && <ToolProgressBar message={progress.message} ratio={progress.ratio} />}

      {images.length === 0 ? (
        <ToolDropZone
          title="Drop JPG, PNG, or WebP scan images"
          subtitle="Reorder pages, rotate sideways photos, and choose A4, US Letter, or Fit-to-Image sizing"
          accept="image/jpeg,image/png,image/webp,.jpg,.jpeg,.png,.webp"
          multiple
          buttonLabel="Bulk Upload Images"
          singleButtonLabel="Single Image"
          onFilesPicked={(list) => void handleAddImages(list)}
        />
      ) : (
        <div className="space-y-4">
          {/* Page layout settings */}
          <div className="mac-card grid grid-cols-1 gap-4 p-4 sm:grid-cols-3 sm:p-5">
            <div className="space-y-1.5">
              <span className="block text-xs font-semibold text-[#111827]">Page size</span>
              <div
                role="group"
                aria-label="Page size"
                className="mac-segmented grid grid-cols-3 gap-1 rounded-xl p-1"
              >
                {(
                  [
                    { id: 'a4', label: 'A4' },
                    { id: 'letter', label: 'Letter' },
                    { id: 'fit', label: 'Fit Image' },
                  ] as const
                ).map((opt) => (
                  <button
                    key={opt.id}
                    type="button"
                    aria-pressed={pageSize === opt.id}
                    onClick={() => {
                      setPageSize(opt.id);
                      setResult(null);
                    }}
                    className={`min-h-[34px] rounded-lg px-1 text-[11px] font-medium transition-all duration-150 whitespace-nowrap sm:px-2 sm:text-xs ${
                      pageSize === opt.id
                        ? 'mac-segmented-pill-active font-semibold'
                        : 'text-[#4B5563] hover:text-[#111827]'
                    }`}
                  >
                    {opt.label}
                  </button>
                ))}
              </div>
            </div>

            <div className="space-y-1.5">
              <span className="block text-xs font-semibold text-[#111827]">Orientation</span>
              <div
                role="group"
                aria-label="Orientation"
                className="mac-segmented grid grid-cols-3 gap-1 rounded-xl p-1"
              >
                {(
                  [
                    { id: 'auto', label: 'Auto' },
                    { id: 'portrait', label: 'Portrait' },
                    { id: 'landscape', label: 'Landscape' },
                  ] as const
                ).map((opt) => (
                  <button
                    key={opt.id}
                    type="button"
                    disabled={pageSize === 'fit'}
                    aria-pressed={orientation === opt.id}
                    onClick={() => {
                      setOrientation(opt.id);
                      setResult(null);
                    }}
                    className={`min-h-[34px] rounded-lg px-1 text-[11px] font-medium transition-all duration-150 whitespace-nowrap disabled:opacity-40 sm:px-1.5 sm:text-xs ${
                      orientation === opt.id
                        ? 'mac-segmented-pill-active font-semibold'
                        : 'text-[#4B5563] hover:text-[#111827]'
                    }`}
                  >
                    {opt.label}
                  </button>
                ))}
              </div>
            </div>

            <div className="space-y-1.5">
              <span className="block text-xs font-semibold text-[#111827]">Margin</span>
              <div
                role="group"
                aria-label="Margin"
                className="mac-segmented grid grid-cols-3 gap-1 rounded-xl p-1"
              >
                {(
                  [
                    { id: 'none', label: 'None' },
                    { id: 'standard', label: 'Standard' },
                    { id: 'wide', label: 'Wide' },
                  ] as const
                ).map((opt) => (
                  <button
                    key={opt.id}
                    type="button"
                    aria-pressed={margin === opt.id}
                    onClick={() => {
                      setMargin(opt.id);
                      setResult(null);
                    }}
                    className={`min-h-[34px] rounded-lg px-1 text-[11px] font-medium transition-all duration-150 whitespace-nowrap sm:px-2 sm:text-xs ${
                      margin === opt.id
                        ? 'mac-segmented-pill-active font-semibold'
                        : 'text-[#4B5563] hover:text-[#111827]'
                    }`}
                  >
                    {opt.label}
                  </button>
                ))}
              </div>
            </div>
          </div>

          {/* Add more & Clear toolbar */}
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div>
              <input
                ref={addMoreRef}
                type="file"
                accept="image/jpeg,image/png,image/webp,.jpg,.jpeg,.png,.webp"
                multiple
                className="sr-only"
                onChange={(e) => {
                  const list = Array.from(e.target.files ?? []);
                  if (list.length > 0) void handleAddImages(list);
                  e.target.value = '';
                }}
              />
              <button
                type="button"
                onClick={() => addMoreRef.current?.click()}
                className="inline-flex min-h-[36px] items-center gap-1.5 rounded-lg border border-[#D0D5DD] bg-white px-3 py-1.5 text-xs font-medium text-[#111827] hover:bg-[#F3F4F6] whitespace-nowrap"
              >
                <Plus className="h-3.5 w-3.5" aria-hidden="true" />
                <span>Add more images</span>
              </button>
            </div>
            <button
              type="button"
              onClick={() => {
                setImages([]);
                setResult(null);
              }}
              className="text-xs font-medium text-[#6B7280] hover:text-[#DC2626]"
            >
              Clear images
            </button>
          </div>

          {/* Image strip grid */}
          <div className="grid grid-cols-2 gap-2.5 sm:grid-cols-3 sm:gap-3.5 md:grid-cols-4">
            {images.map((img, idx) => (
              <div
                key={img.id}
                className="flex flex-col justify-between rounded-xl border border-[#E4E7EC] bg-white p-2.5 sm:p-3"
              >
                <div className="flex items-center justify-between gap-2 text-[11px] font-mono tabular-nums">
                  <span className="truncate font-semibold text-[#111827]">
                    #{idx + 1} · {img.name}
                  </span>
                </div>

                <div className="my-2 flex h-32 items-center justify-center overflow-hidden rounded-lg border border-[#ECEEF2] bg-[#F7F8FA] p-1.5 sm:my-2.5 sm:h-40 sm:p-2">
                  <img
                    src={img.previewUrl}
                    alt={img.name}
                    className="max-h-full max-w-full object-contain transition-transform duration-150"
                    style={{ transform: `rotate(${img.rotationDeg}deg)` }}
                  />
                </div>

                <div className="flex items-center justify-between border-t border-[#ECEEF2] pt-2">
                  <div className="flex items-center gap-0.5">
                    <button
                      type="button"
                      disabled={idx === 0}
                      onClick={() => moveImage(idx, -1)}
                      aria-label={`Move ${img.name} earlier`}
                      className="inline-flex h-7 w-7 items-center justify-center rounded text-[#4B5563] hover:bg-[#F3F4F6] disabled:opacity-30"
                    >
                      <ArrowLeft className="h-3.5 w-3.5" aria-hidden="true" />
                    </button>
                    <button
                      type="button"
                      disabled={idx === images.length - 1}
                      onClick={() => moveImage(idx, 1)}
                      aria-label={`Move ${img.name} later`}
                      className="inline-flex h-7 w-7 items-center justify-center rounded text-[#4B5563] hover:bg-[#F3F4F6] disabled:opacity-30"
                    >
                      <ArrowRight className="h-3.5 w-3.5" aria-hidden="true" />
                    </button>
                  </div>
                  <div className="flex items-center gap-0.5">
                    <button
                      type="button"
                      onClick={() => rotateImage(img.id)}
                      aria-label={`Rotate ${img.name} 90 degrees`}
                      className="inline-flex h-7 w-7 items-center justify-center rounded text-[#4B5563] hover:bg-[#F3F4F6]"
                    >
                      <RotateCw className="h-3.5 w-3.5" aria-hidden="true" />
                    </button>
                    <button
                      type="button"
                      onClick={() => removeImage(img.id)}
                      aria-label={`Remove ${img.name}`}
                      className="inline-flex h-7 w-7 items-center justify-center rounded text-[#6B7280] hover:bg-red-50 hover:text-[#DC2626]"
                    >
                      <Trash2 className="h-3.5 w-3.5" aria-hidden="true" />
                    </button>
                  </div>
                </div>
              </div>
            ))}
          </div>

          {/* Output bar */}
          <div className="flex flex-col gap-3 rounded-xl border border-[#E4E7EC] bg-[#F9FAFB] p-3.5 sm:flex-row sm:items-end sm:justify-between sm:p-4">
            <div className="w-full flex-1 sm:max-w-sm">
              <label
                htmlFor="img-pdf-name"
                className="block text-xs font-medium text-[#374151]"
              >
                Output PDF filename
              </label>
              <input
                id="img-pdf-name"
                type="text"
                value={outputName}
                onChange={(e) => setOutputName(e.target.value)}
                className="mt-1 min-h-[38px] w-full rounded-lg border border-[#D0D5DD] bg-white px-3 py-1.5 font-mono text-xs text-[#111827] focus:border-[#1D4ED8] focus:outline-none focus:ring-2 focus:ring-blue-100"
              />
            </div>

            <button
              type="button"
              disabled={images.length === 0 || Boolean(progress)}
              onClick={() => void handleCreatePdf()}
              className="inline-flex min-h-[40px] w-full items-center justify-center rounded-xl bg-[#1D4ED8] px-5 py-2 text-sm font-semibold text-white shadow-[0_1px_2px_rgba(29,78,216,0.28)] transition-all duration-150 hover:bg-[#1E40AF] active:scale-[0.98] disabled:cursor-not-allowed disabled:bg-[#CBD5E1] disabled:text-[#64748B] whitespace-nowrap sm:w-auto"
            >
              Create PDF ({images.length} {images.length === 1 ? 'page' : 'pages'})
            </button>
          </div>
        </div>
      )}

      {result && (
        <ToolResultBanner
          filename={result.name}
          byteLength={result.bytes.byteLength}
          detailText={`${result.pageCount} image ${result.pageCount === 1 ? 'page' : 'pages'}`}
          onDownload={() => triggerFileDownload(result.bytes, result.name, 'application/pdf')}
          onSendToCompressor={() => void handleSend()}
          isSendingToCompressor={isSending}
        />
      )}
    </div>
  );
}
