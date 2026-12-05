import { useState } from 'react';
import {
  ArrowLeft,
  ArrowRight,
  Copy,
  RotateCcw,
  RotateCw,
  Trash2,
  Undo2,
} from 'lucide-react';
import type { PdfQueueItem } from '../../types/pdf';
import { formatBytes } from '../../utils/formatters';
import { organizePdfBuffer } from '../../utils/pdfToolsCore';
import {
  renderPdfThumbnails,
  triggerFileDownload,
} from '../../utils/pdfToolsRender';
import {
  ToolDropZone,
  ToolProgressBar,
  ToolResultBanner,
} from './ToolSharedUi';

interface PageCardState {
  instanceId: string;
  sourceIndex: number; // 0-based
  originalPageNumber: number; // 1-based
  thumbnailUrl: string;
  rotationDeg: number; // 0 | 90 | 180 | 270
  deleted: boolean;
}

interface PageOrganizerToolProps {
  sessionQueue: PdfQueueItem[];
  onSendToCompressor: (filename: string, bytes: Uint8Array) => Promise<void>;
}

export function PageOrganizerTool({
  sessionQueue,
  onSendToCompressor,
}: PageOrganizerToolProps) {
  const [source, setSource] = useState<{
    name: string;
    bytes: Uint8Array;
    pageCount: number;
  } | null>(null);
  const [cards, setCards] = useState<PageCardState[]>([]);
  const [initialCards, setInitialCards] = useState<PageCardState[]>([]);
  const [progress, setProgress] = useState<{ ratio: number; message: string } | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [result, setResult] = useState<{
    name: string;
    bytes: Uint8Array;
    pageCount: number;
  } | null>(null);
  const [isSending, setIsSending] = useState(false);

  const loadBytes = async (name: string, bytes: Uint8Array) => {
    setError(null);
    setResult(null);
    setProgress({ ratio: 0.1, message: 'Rendering page thumbnails…' });
    try {
      const rendered = await renderPdfThumbnails(bytes, {
        targetWidthPx: 220,
        onProgress: (ratio, message) => setProgress({ ratio, message }),
      });
      const built: PageCardState[] = rendered.thumbnails.map((t, idx) => ({
        instanceId: `p-${idx}-${Date.now()}`,
        sourceIndex: idx,
        originalPageNumber: t.pageNumber,
        thumbnailUrl: t.dataUrl,
        rotationDeg: 0,
        deleted: false,
      }));
      setSource({ name, bytes, pageCount: rendered.pageCount });
      setCards(built);
      setInitialCards(built);
    } catch {
      setError(`Could not render "${name}" as a valid PDF.`);
    } finally {
      setProgress(null);
    }
  };

  const keptCards = cards.filter((c) => !c.deleted);

  const rotateCard = (instanceId: string, delta: 90 | -90) => {
    setResult(null);
    setCards((prev) =>
      prev.map((c) =>
        c.instanceId === instanceId
          ? { ...c, rotationDeg: (((c.rotationDeg + delta) % 360) + 360) % 360 }
          : c
      )
    );
  };

  const rotateAllKept = (delta: 90 | -90) => {
    setResult(null);
    setCards((prev) =>
      prev.map((c) =>
        !c.deleted
          ? { ...c, rotationDeg: (((c.rotationDeg + delta) % 360) + 360) % 360 }
          : c
      )
    );
  };

  const moveCard = (index: number, delta: -1 | 1) => {
    const target = index + delta;
    if (target < 0 || target >= cards.length) return;
    setResult(null);
    setCards((prev) => {
      const next = [...prev];
      const [moved] = next.splice(index, 1);
      next.splice(target, 0, moved);
      return next;
    });
  };

  const duplicateCard = (index: number) => {
    setResult(null);
    setCards((prev) => {
      const item = prev[index];
      const clone: PageCardState = {
        ...item,
        instanceId: `dup-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
        deleted: false,
      };
      const next = [...prev];
      next.splice(index + 1, 0, clone);
      return next;
    });
  };

  const toggleDelete = (instanceId: string) => {
    setResult(null);
    setCards((prev) =>
      prev.map((c) => (c.instanceId === instanceId ? { ...c, deleted: !c.deleted } : c))
    );
  };

  const handleBuild = async () => {
    if (!source || keptCards.length === 0 || progress) return;
    setError(null);
    setResult(null);
    setProgress({ ratio: 0.1, message: 'Assembling organized PDF…' });
    try {
      const out = await organizePdfBuffer(
        source.bytes,
        keptCards.map((c) => ({
          sourceIndex: c.sourceIndex,
          rotationDeg: c.rotationDeg,
        })),
        (ratio, message) => setProgress({ ratio, message })
      );
      const base = source.name.replace(/\.pdf$/i, '') || 'document';
      setResult({
        name: `${base}-organized.pdf`,
        bytes: out.bytes,
        pageCount: out.pageCount,
      });
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to assemble organized PDF.');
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
            Page Organizer
          </h1>
          <p className="mt-1 text-xs text-[#4B5563]">
            Visually reorder pages, fix sideways scans with 90° rotation, duplicate, or drop
            blank cover pages before compressing.
          </p>
        </div>
        {source && (
          <button
            type="button"
            onClick={() => {
              setSource(null);
              setCards([]);
              setInitialCards([]);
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
          title="Drop a PDF to reorder, rotate, or delete pages"
          subtitle="Thumbnails are rendered locally so you can inspect every page before exporting"
          accept="application/pdf,.pdf"
          buttonLabel="Select PDF File"
          sessionQueue={sessionQueue}
          onFilesPicked={(list) => {
            const f = list[0];
            if (f) {
              f.arrayBuffer().then((buf) => void loadBytes(f.name, new Uint8Array(buf)));
            }
          }}
          onSessionItemPicked={(item) => void loadBytes(item.name, item.originalBytes)}
        />
      )}

      {source && cards.length > 0 && (
        <div className="space-y-4">
          {/* Bulk toolbar */}
          <div className="flex flex-col gap-3 rounded-xl border border-[#E4E7EC] bg-[#F9FAFB] p-3.5 sm:flex-row sm:flex-wrap sm:items-center sm:justify-between sm:px-4 sm:py-3">
            <div className="min-w-0 font-mono text-xs text-[#374151] tabular-nums">
              <span className="truncate font-semibold text-[#111827]">{source.name}</span> · Keeping{' '}
              <span className="font-semibold text-[#1D4ED8]">{keptCards.length}</span>/{cards.length}p ·{' '}
              {formatBytes(source.bytes.byteLength)}
            </div>

            <div className="flex flex-col gap-2 sm:flex-row sm:flex-wrap sm:items-center">
              <div className="grid grid-cols-3 gap-1.5 sm:contents">
                <button
                  type="button"
                  onClick={() => rotateAllKept(-90)}
                  className="inline-flex h-8 items-center justify-center gap-1 rounded-lg border border-[#D0D5DD] bg-white px-2 text-[11px] font-medium text-[#374151] hover:bg-[#F3F4F6] whitespace-nowrap sm:px-2.5 sm:text-xs"
                >
                  <RotateCcw className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
                  <span className="sm:hidden">Left</span>
                  <span className="hidden sm:inline">Rotate all left</span>
                </button>
                <button
                  type="button"
                  onClick={() => rotateAllKept(90)}
                  className="inline-flex h-8 items-center justify-center gap-1 rounded-lg border border-[#D0D5DD] bg-white px-2 text-[11px] font-medium text-[#374151] hover:bg-[#F3F4F6] whitespace-nowrap sm:px-2.5 sm:text-xs"
                >
                  <RotateCw className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
                  <span className="sm:hidden">Right</span>
                  <span className="hidden sm:inline">Rotate all right</span>
                </button>
                <button
                  type="button"
                  onClick={() => {
                    setCards(initialCards);
                    setResult(null);
                  }}
                  className="inline-flex h-8 items-center justify-center gap-1 rounded-lg border border-[#E4E7EC] bg-white px-2 text-[11px] font-medium text-[#4B5563] hover:text-[#111827] whitespace-nowrap sm:px-2.5 sm:text-xs"
                >
                  <Undo2 className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
                  <span>Reset</span>
                </button>
              </div>
              <button
                type="button"
                disabled={keptCards.length === 0 || Boolean(progress)}
                onClick={() => void handleBuild()}
                className="inline-flex h-9 w-full items-center justify-center rounded-xl bg-[#1D4ED8] px-3.5 text-xs font-semibold text-white shadow-[0_1px_2px_rgba(29,78,216,0.28)] transition-all duration-150 hover:bg-[#1E40AF] active:scale-[0.98] disabled:cursor-not-allowed disabled:bg-[#CBD5E1] disabled:text-[#64748B] whitespace-nowrap sm:h-8 sm:w-auto"
              >
                Build Organized PDF ({keptCards.length}p)
              </button>
            </div>
          </div>

          {result && (
            <ToolResultBanner
              filename={result.name}
              byteLength={result.bytes.byteLength}
              detailText={`${result.pageCount} organized pages`}
              onDownload={() =>
                triggerFileDownload(result.bytes, result.name, 'application/pdf')
              }
              onSendToCompressor={() => void handleSendToCompressor()}
              isSendingToCompressor={isSending}
            />
          )}

          {/* Visual page thumbnail grid */}
          <div className="grid grid-cols-2 gap-2.5 sm:grid-cols-3 sm:gap-3.5 md:grid-cols-4">
            {cards.map((card, idx) => (
              <div
                key={card.instanceId}
                className={`flex flex-col justify-between rounded-xl border p-2.5 transition-colors sm:p-3 ${
                  card.deleted
                    ? 'border-red-200 bg-red-50/40 opacity-65'
                    : 'border-[#E4E7EC] bg-white'
                }`}
              >
                <div className="flex items-center justify-between text-[11px] font-mono tabular-nums">
                  <span className="truncate font-semibold text-[#111827]">
                    #{idx + 1}{' '}
                    <span className="font-normal text-[#6B7280]">
                      (p.{card.originalPageNumber})
                    </span>
                  </span>
                  {card.rotationDeg !== 0 && (
                    <span className="shrink-0 text-[#1D4ED8]">{card.rotationDeg}°</span>
                  )}
                </div>

                <div className="my-2 flex h-32 items-center justify-center overflow-hidden rounded-lg border border-[#ECEEF2] bg-[#F7F8FA] p-1.5 sm:my-2.5 sm:h-44 sm:p-2">
                  <img
                    src={card.thumbnailUrl}
                    alt={`Page ${card.originalPageNumber}`}
                    className="max-h-full max-w-full object-contain transition-transform duration-150"
                    style={{ transform: `rotate(${card.rotationDeg}deg)` }}
                  />
                </div>

                <div className="flex flex-wrap items-center justify-between gap-1 border-t border-[#ECEEF2] pt-2">
                  <div className="flex items-center gap-0.5">
                    <button
                      type="button"
                      disabled={idx === 0}
                      onClick={() => moveCard(idx, -1)}
                      aria-label={`Move page ${idx + 1} earlier`}
                      title="Move earlier"
                      className="inline-flex h-7 w-7 items-center justify-center rounded text-[#4B5563] hover:bg-[#F3F4F6] disabled:opacity-30"
                    >
                      <ArrowLeft className="h-3.5 w-3.5" aria-hidden="true" />
                    </button>
                    <button
                      type="button"
                      disabled={idx === cards.length - 1}
                      onClick={() => moveCard(idx, 1)}
                      aria-label={`Move page ${idx + 1} later`}
                      title="Move later"
                      className="inline-flex h-7 w-7 items-center justify-center rounded text-[#4B5563] hover:bg-[#F3F4F6] disabled:opacity-30"
                    >
                      <ArrowRight className="h-3.5 w-3.5" aria-hidden="true" />
                    </button>
                  </div>

                  <div className="flex items-center gap-0.5">
                    <button
                      type="button"
                      disabled={card.deleted}
                      onClick={() => rotateCard(card.instanceId, -90)}
                      aria-label={`Rotate page ${idx + 1} left`}
                      title="Rotate left 90°"
                      className="inline-flex h-7 w-7 items-center justify-center rounded text-[#4B5563] hover:bg-[#F3F4F6] disabled:opacity-30"
                    >
                      <RotateCcw className="h-3.5 w-3.5" aria-hidden="true" />
                    </button>
                    <button
                      type="button"
                      disabled={card.deleted}
                      onClick={() => rotateCard(card.instanceId, 90)}
                      aria-label={`Rotate page ${idx + 1} right`}
                      title="Rotate right 90°"
                      className="inline-flex h-7 w-7 items-center justify-center rounded text-[#4B5563] hover:bg-[#F3F4F6] disabled:opacity-30"
                    >
                      <RotateCw className="h-3.5 w-3.5" aria-hidden="true" />
                    </button>
                    <button
                      type="button"
                      disabled={card.deleted}
                      onClick={() => duplicateCard(idx)}
                      aria-label={`Duplicate page ${idx + 1}`}
                      title="Duplicate page"
                      className="inline-flex h-7 w-7 items-center justify-center rounded text-[#4B5563] hover:bg-[#F3F4F6] disabled:opacity-30"
                    >
                      <Copy className="h-3.5 w-3.5" aria-hidden="true" />
                    </button>
                    <button
                      type="button"
                      onClick={() => toggleDelete(card.instanceId)}
                      aria-label={
                        card.deleted ? `Restore page ${idx + 1}` : `Delete page ${idx + 1}`
                      }
                      title={card.deleted ? 'Restore page' : 'Delete page'}
                      className={`inline-flex h-7 w-7 items-center justify-center rounded ${
                        card.deleted
                          ? 'text-[#1D4ED8] hover:bg-blue-50'
                          : 'text-[#6B7280] hover:bg-red-50 hover:text-[#DC2626]'
                      }`}
                    >
                      {card.deleted ? (
                        <Undo2 className="h-3.5 w-3.5" aria-hidden="true" />
                      ) : (
                        <Trash2 className="h-3.5 w-3.5" aria-hidden="true" />
                      )}
                    </button>
                  </div>
                </div>
              </div>
            ))}
          </div>
        </div>
      )}
    </div>
  );
}
