import { useState } from 'react';
import type { PdfQueueItem } from '../../types/pdf';
import { formatBytes } from '../../utils/formatters';
import {
  applyWatermarkAndPageNumbers,
  formatPageNumberLabel,
  type PageNumberFormat,
  type PageNumberPosition,
  type WatermarkAndNumbersOptions,
  type WatermarkColorKey,
} from '../../utils/pdfToolsCore';
import {
  renderPdfThumbnails,
  triggerFileDownload,
} from '../../utils/pdfToolsRender';
import {
  ToolDropZone,
  ToolProgressBar,
  ToolResultBanner,
} from './ToolSharedUi';

interface WatermarkNumbersToolProps {
  sessionQueue: PdfQueueItem[];
  onSendToCompressor: (filename: string, bytes: Uint8Array) => Promise<void>;
}

const PREVIEW_COLORS: Record<WatermarkColorKey, string> = {
  slate: '#374151',
  cobalt: '#1D4ED8',
  crimson: '#B91C1C',
};

export function WatermarkNumbersTool({
  sessionQueue,
  onSendToCompressor,
}: WatermarkNumbersToolProps) {
  const [source, setSource] = useState<{
    name: string;
    bytes: Uint8Array;
    pageCount: number;
    firstPageUrl: string;
    firstPageAspect: number;
  } | null>(null);

  const [options, setOptions] = useState<WatermarkAndNumbersOptions>({
    enableWatermark: true,
    watermarkText: 'CONFIDENTIAL',
    watermarkOpacity: 0.22,
    watermarkFontSize: 44,
    watermarkAngle: -45,
    watermarkColor: 'slate',
    enablePageNumbers: true,
    pageNumberPosition: 'bottom-right',
    pageNumberFormat: 'page-x-of-n',
    pageNumberStart: 1,
    pageNumberMarginPt: 26,
  });

  const [progress, setProgress] = useState<{ ratio: number; message: string } | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [result, setResult] = useState<{
    name: string;
    bytes: Uint8Array;
    pageCount: number;
  } | null>(null);
  const [isSending, setIsSending] = useState(false);

  const loadPdf = async (name: string, bytes: Uint8Array) => {
    setError(null);
    setResult(null);
    setProgress({ ratio: 0.2, message: 'Rendering page 1 preview…' });
    try {
      const rendered = await renderPdfThumbnails(bytes, {
        targetWidthPx: 420,
        maxPages: 1,
      });
      const first = rendered.thumbnails[0];
      setSource({
        name,
        bytes,
        pageCount: rendered.pageCount,
        firstPageUrl: first?.dataUrl ?? '',
        firstPageAspect: first ? first.widthPt / Math.max(first.heightPt, 1) : 0.707,
      });
    } catch {
      setError(`Could not parse "${name}" as a valid PDF.`);
    } finally {
      setProgress(null);
    }
  };

  const canApply =
    Boolean(source) &&
    ((options.enableWatermark && options.watermarkText.trim().length > 0) ||
      options.enablePageNumbers);

  const handleApply = async () => {
    if (!source || !canApply || progress) return;
    setError(null);
    setResult(null);
    setProgress({ ratio: 0.1, message: 'Stamping PDF pages…' });
    try {
      const out = await applyWatermarkAndPageNumbers(
        source.bytes,
        options,
        (ratio, message) => setProgress({ ratio, message })
      );
      const base = source.name.replace(/\.pdf$/i, '') || 'document';
      setResult({
        name: `${base}-stamped.pdf`,
        bytes: out.bytes,
        pageCount: out.pageCount,
      });
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to stamp PDF.');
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

  const updateOpt = <K extends keyof WatermarkAndNumbersOptions>(
    key: K,
    value: WatermarkAndNumbersOptions[K]
  ) => {
    setResult(null);
    setOptions((prev) => ({ ...prev, [key]: value }));
  };

  const previewPageNumLabel = source
    ? formatPageNumberLabel(
        Math.max(1, options.pageNumberStart),
        Math.max(1, options.pageNumberStart) + source.pageCount - 1,
        options.pageNumberFormat
      )
    : 'Page 1 of 1';

  return (
    <div className="space-y-5">
      <div className="flex flex-wrap items-start justify-between gap-4 border-b border-[#ECEEF2] pb-4">
        <div>
          <h1 className="font-display text-xl font-bold tracking-tight text-[#111827]">
            Watermark &amp; Page Numbers
          </h1>
          <p className="mt-1 text-xs text-[#4B5563]">
            Stamp a clean diagonal watermark and/or consistent page numbering across every page
            with live placement preview.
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
          title="Drop a PDF to add a watermark or page numbers"
          subtitle="Preview exact placement on page 1 before stamping all pages locally"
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
        <div className="grid grid-cols-1 gap-6 lg:grid-cols-[1fr_0.95fr]">
          {/* Controls Column */}
          <div className="mac-card space-y-5 p-4 sm:p-5">
            {/* Watermark Controls */}
            <div className="space-y-3">
              <label className="flex items-center justify-between text-sm font-semibold text-[#111827]">
                <span>Text Watermark</span>
                <input
                  type="checkbox"
                  checked={options.enableWatermark}
                  onChange={(e) => updateOpt('enableWatermark', e.target.checked)}
                  className="h-4 w-4 rounded border-[#D0D5DD] text-[#1D4ED8] focus:ring-[#1D4ED8]"
                />
              </label>

              {options.enableWatermark && (
                <div className="space-y-3 pt-1">
                  <div>
                    <label
                      htmlFor="wm-text"
                      className="block text-xs font-medium text-[#374151]"
                    >
                      Watermark text
                    </label>
                    <input
                      id="wm-text"
                      type="text"
                      value={options.watermarkText}
                      onChange={(e) => updateOpt('watermarkText', e.target.value)}
                      placeholder="CONFIDENTIAL"
                      className="mt-1 min-h-[38px] w-full rounded-lg border border-[#D0D5DD] bg-white px-3 py-1.5 text-sm text-[#111827] focus:border-[#1D4ED8] focus:outline-none focus:ring-2 focus:ring-blue-100"
                    />
                  </div>

                  <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                    <div>
                      <div className="flex items-center justify-between text-xs text-[#374151]">
                        <label htmlFor="wm-opacity">Opacity</label>
                        <span className="font-mono tabular-nums">
                          {Math.round(options.watermarkOpacity * 100)}%
                        </span>
                      </div>
                      <input
                        id="wm-opacity"
                        type="range"
                        min={0.08}
                        max={0.6}
                        step={0.02}
                        value={options.watermarkOpacity}
                        onChange={(e) => updateOpt('watermarkOpacity', Number(e.target.value))}
                        className="mt-1.5 w-full accent-[#1D4ED8]"
                      />
                    </div>
                    <div>
                      <div className="flex items-center justify-between text-xs text-[#374151]">
                        <label htmlFor="wm-size">Size</label>
                        <span className="font-mono tabular-nums">
                          {options.watermarkFontSize} pt
                        </span>
                      </div>
                      <input
                        id="wm-size"
                        type="range"
                        min={20}
                        max={84}
                        step={2}
                        value={options.watermarkFontSize}
                        onChange={(e) =>
                          updateOpt('watermarkFontSize', Number(e.target.value))
                        }
                        className="mt-1.5 w-full accent-[#1D4ED8]"
                      />
                    </div>
                  </div>

                  <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                    <div className="space-y-1">
                      <span className="block text-xs font-medium text-[#374151]">Angle</span>
                      <div className="mac-segmented grid grid-cols-2 gap-1 rounded-xl p-1">
                        {[
                          { val: -45, label: 'Diagonal' },
                          { val: 0, label: 'Horizontal' },
                        ].map((a) => (
                          <button
                            key={a.val}
                            type="button"
                            aria-pressed={options.watermarkAngle === a.val}
                            onClick={() => updateOpt('watermarkAngle', a.val)}
                            className={`min-h-[32px] rounded-lg text-xs font-medium transition-all duration-150 ${
                              options.watermarkAngle === a.val
                                ? 'mac-segmented-pill-active font-semibold'
                                : 'text-[#4B5563]'
                            }`}
                          >
                            {a.label}
                          </button>
                        ))}
                      </div>
                    </div>

                    <div className="space-y-1">
                      <span className="block text-xs font-medium text-[#374151]">Ink color</span>
                      <div className="mac-segmented grid grid-cols-3 gap-1 rounded-xl p-1">
                        {(
                          [
                            { id: 'slate', label: 'Slate' },
                            { id: 'cobalt', label: 'Cobalt' },
                            { id: 'crimson', label: 'Red' },
                          ] as const
                        ).map((c) => (
                          <button
                            key={c.id}
                            type="button"
                            aria-pressed={options.watermarkColor === c.id}
                            onClick={() => updateOpt('watermarkColor', c.id)}
                            className={`min-h-[32px] rounded-lg text-xs font-medium transition-all duration-150 ${
                              options.watermarkColor === c.id
                                ? 'mac-segmented-pill-active font-semibold'
                                : 'text-[#4B5563]'
                            }`}
                          >
                            {c.label}
                          </button>
                        ))}
                      </div>
                    </div>
                  </div>
                </div>
              )}
            </div>

            <div className="h-px bg-[#ECEEF2]" />

            {/* Page Number Controls */}
            <div className="space-y-3">
              <label className="flex items-center justify-between text-sm font-semibold text-[#111827]">
                <span>Page Numbers</span>
                <input
                  type="checkbox"
                  checked={options.enablePageNumbers}
                  onChange={(e) => updateOpt('enablePageNumbers', e.target.checked)}
                  className="h-4 w-4 rounded border-[#D0D5DD] text-[#1D4ED8] focus:ring-[#1D4ED8]"
                />
              </label>

              {options.enablePageNumbers && (
                <div className="space-y-3 pt-1">
                  <div className="space-y-1">
                    <span className="block text-xs font-medium text-[#374151]">Position</span>
                    <div className="mac-segmented grid grid-cols-2 gap-1 rounded-xl p-1 sm:grid-cols-4">
                      {(
                        [
                          { id: 'bottom-left', label: 'Bottom L' },
                          { id: 'bottom-center', label: 'Bottom C' },
                          { id: 'bottom-right', label: 'Bottom R' },
                          { id: 'top-right', label: 'Top R' },
                        ] as Array<{ id: PageNumberPosition; label: string }>
                      ).map((pos) => (
                        <button
                          key={pos.id}
                          type="button"
                          aria-pressed={options.pageNumberPosition === pos.id}
                          onClick={() => updateOpt('pageNumberPosition', pos.id)}
                          className={`min-h-[32px] rounded-lg px-1.5 text-xs font-medium transition-all duration-150 whitespace-nowrap ${
                            options.pageNumberPosition === pos.id
                              ? 'mac-segmented-pill-active font-semibold'
                              : 'text-[#4B5563]'
                          }`}
                        >
                          {pos.label}
                        </button>
                      ))}
                    </div>
                  </div>

                  <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                    <div className="space-y-1">
                      <span className="block text-xs font-medium text-[#374151]">Format</span>
                      <div className="mac-segmented grid grid-cols-3 gap-1 rounded-xl p-1">
                        {(
                          [
                            { id: 'page-x-of-n', label: 'Page 1/N' },
                            { id: 'x-slash-n', label: '1 / N' },
                            { id: 'x-only', label: '1' },
                          ] as Array<{ id: PageNumberFormat; label: string }>
                        ).map((fmt) => (
                          <button
                            key={fmt.id}
                            type="button"
                            aria-pressed={options.pageNumberFormat === fmt.id}
                            onClick={() => updateOpt('pageNumberFormat', fmt.id)}
                            className={`min-h-[32px] rounded-lg px-1 text-[11px] font-medium transition-all duration-150 whitespace-nowrap ${
                              options.pageNumberFormat === fmt.id
                                ? 'mac-segmented-pill-active font-semibold'
                                : 'text-[#4B5563]'
                            }`}
                          >
                            {fmt.label}
                          </button>
                        ))}
                      </div>
                    </div>

                    <div>
                      <label
                        htmlFor="pn-start"
                        className="block text-xs font-medium text-[#374151]"
                      >
                        Start numbering at
                      </label>
                      <input
                        id="pn-start"
                        type="number"
                        min={1}
                        step={1}
                        value={options.pageNumberStart}
                        onChange={(e) =>
                          updateOpt('pageNumberStart', Math.max(1, Number(e.target.value) || 1))
                        }
                        className="mt-1 min-h-[36px] w-full rounded-lg border border-[#D0D5DD] bg-white px-3 py-1 font-mono text-xs text-[#111827] tabular-nums focus:border-[#1D4ED8] focus:outline-none"
                      />
                    </div>
                  </div>
                </div>
              )}
            </div>

            <button
              type="button"
              disabled={!canApply || Boolean(progress)}
              onClick={() => void handleApply()}
              className="flex min-h-[42px] w-full items-center justify-center rounded-lg bg-[#1D4ED8] px-4 py-2 text-sm font-semibold text-white transition-colors hover:bg-[#1E40AF] disabled:cursor-not-allowed disabled:bg-[#CBD5E1] disabled:text-[#64748B]"
            >
              Apply to {source.pageCount} {source.pageCount === 1 ? 'Page' : 'Pages'}
            </button>
          </div>

          {/* Live First-Page Preview */}
          <div className="mac-card flex flex-col justify-between bg-[#F9FAFB] p-4 sm:p-5">
            <div className="mb-3 flex items-center justify-between text-xs text-[#4B5563]">
              <span className="font-semibold text-[#111827]">Live Page 1 Preview</span>
              <span className="font-mono tabular-nums">
                {source.pageCount}p · {formatBytes(source.bytes.byteLength)}
              </span>
            </div>

            <div className="flex flex-1 items-center justify-center">
              <div
                className="relative w-full max-w-[260px] overflow-hidden rounded-lg border border-[#D0D5DD] bg-white shadow-xs sm:max-w-[340px]"
                style={{ aspectRatio: `${source.firstPageAspect}` }}
              >
                {source.firstPageUrl && (
                  <img
                    src={source.firstPageUrl}
                    alt="First page preview"
                    className="h-full w-full object-contain"
                  />
                )}

                {options.enableWatermark && options.watermarkText.trim() && (
                  <div
                    aria-hidden="true"
                    className="pointer-events-none absolute inset-0 flex items-center justify-center overflow-hidden select-none"
                  >
                    <span
                      className="font-bold tracking-wider whitespace-nowrap"
                      style={{
                        color: PREVIEW_COLORS[options.watermarkColor],
                        opacity: options.watermarkOpacity,
                        fontSize: `${Math.max(12, Math.round(options.watermarkFontSize * 0.56))}px`,
                        transform: `rotate(${-options.watermarkAngle}deg)`,
                      }}
                    >
                      {options.watermarkText}
                    </span>
                  </div>
                )}

                {options.enablePageNumbers && (
                  <div
                    aria-hidden="true"
                    className={`pointer-events-none absolute font-mono text-[10px] font-medium text-[#374151] select-none ${
                      options.pageNumberPosition === 'bottom-right'
                        ? 'right-3 bottom-2.5'
                        : options.pageNumberPosition === 'bottom-center'
                        ? 'bottom-2.5 left-1/2 -translate-x-1/2'
                        : options.pageNumberPosition === 'bottom-left'
                        ? 'bottom-2.5 left-3'
                        : 'top-2.5 right-3'
                    }`}
                  >
                    {previewPageNumLabel}
                  </div>
                )}
              </div>
            </div>
          </div>
        </div>
      )}

      {result && (
        <ToolResultBanner
          filename={result.name}
          byteLength={result.bytes.byteLength}
          detailText={`Stamped ${result.pageCount} ${result.pageCount === 1 ? 'page' : 'pages'}`}
          onDownload={() => triggerFileDownload(result.bytes, result.name, 'application/pdf')}
          onSendToCompressor={() => void handleSend()}
          isSendingToCompressor={isSending}
        />
      )}
    </div>
  );
}
