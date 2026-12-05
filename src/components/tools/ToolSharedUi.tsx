import { useRef, useState } from 'react';
import {
  ArrowRight,
  CheckCircle2,
  Download,
  Files,
  FileText,
  FileUp,
  Loader2,
  X,
} from 'lucide-react';
import type { PdfQueueItem } from '../../types/pdf';
import { formatBytes } from '../../utils/formatters';

interface ToolDropZoneProps {
  title: string;
  subtitle: string;
  accept: string;
  multiple?: boolean;
  buttonLabel: string;
  singleButtonLabel?: string;
  disabled?: boolean;
  sessionQueue?: PdfQueueItem[];
  onFilesPicked: (files: File[]) => void;
  onSessionItemPicked?: (item: PdfQueueItem) => void;
  onLoadAllSessionItems?: (items: PdfQueueItem[]) => void;
}

export function ToolDropZone({
  title,
  subtitle,
  accept,
  multiple = false,
  buttonLabel,
  singleButtonLabel,
  disabled = false,
  sessionQueue,
  onFilesPicked,
  onSessionItemPicked,
  onLoadAllSessionItems,
}: ToolDropZoneProps) {
  const bulkInputRef = useRef<HTMLInputElement | null>(null);
  const singleInputRef = useRef<HTMLInputElement | null>(null);
  const [isDragOver, setIsDragOver] = useState(false);

  const handleDrop = (e: React.DragEvent<HTMLDivElement>) => {
    e.preventDefault();
    setIsDragOver(false);
    if (disabled) return;
    const files = Array.from(e.dataTransfer.files ?? []);
    if (files.length > 0) {
      onFilesPicked(multiple ? files : [files[0]]);
    }
  };

  return (
    <div className="space-y-4">
      <div
        onDragOver={(e) => {
          e.preventDefault();
          if (!disabled) setIsDragOver(true);
        }}
        onDragLeave={(e) => {
          e.preventDefault();
          setIsDragOver(false);
        }}
        onDrop={handleDrop}
        className={`flex flex-col items-center justify-center rounded-2xl border-2 border-dashed px-4 py-7 text-center transition-colors duration-150 sm:px-6 sm:py-10 ${
          isDragOver
            ? 'border-[#1D4ED8] bg-blue-50/50'
            : 'border-[#CBD5E1] bg-[#F9FAFB] hover:border-[#94A3B8]'
        }`}
      >
        <input
          ref={bulkInputRef}
          type="file"
          accept={accept}
          multiple={multiple}
          className="sr-only"
          onChange={(e) => {
            const list = Array.from(e.target.files ?? []);
            if (list.length > 0) {
              onFilesPicked(multiple ? list : [list[0]]);
            }
            e.target.value = '';
          }}
        />
        {multiple && (
          <input
            ref={singleInputRef}
            type="file"
            accept={accept}
            className="sr-only"
            onChange={(e) => {
              const list = Array.from(e.target.files ?? []);
              if (list.length > 0) {
                onFilesPicked([list[0]]);
              }
              e.target.value = '';
            }}
          />
        )}
        <div className="mb-3.5 flex h-11 w-11 items-center justify-center rounded-xl border border-[#E4E7EC] bg-white text-[#1D4ED8]">
          {multiple ? (
            <Files className="h-5 w-5" aria-hidden="true" />
          ) : (
            <FileUp className="h-5 w-5" aria-hidden="true" />
          )}
        </div>
        <p className="font-display text-base font-semibold text-[#111827]">{title}</p>
        <p className="mt-1 max-w-md text-xs text-[#6B7280]">{subtitle}</p>
        <div className="mt-5 flex w-full flex-col items-stretch justify-center gap-2 sm:w-auto sm:flex-row sm:flex-wrap sm:items-center sm:gap-2.5">
          {multiple ? (
            <>
              <button
                type="button"
                disabled={disabled}
                onClick={() => bulkInputRef.current?.click()}
                className="inline-flex min-h-[40px] w-full items-center justify-center gap-1.5 rounded-xl bg-[#1D4ED8] px-4 py-2 text-sm font-semibold text-white shadow-[0_1px_2px_rgba(29,78,216,0.28)] transition-all duration-150 hover:bg-[#1E40AF] active:scale-[0.98] disabled:opacity-50 whitespace-nowrap sm:w-auto focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#1D4ED8]"
              >
                <Files className="h-4 w-4" aria-hidden="true" />
                <span>{buttonLabel}</span>
              </button>
              <button
                type="button"
                disabled={disabled}
                onClick={() => singleInputRef.current?.click()}
                className="inline-flex min-h-[40px] w-full items-center justify-center gap-1.5 rounded-xl border border-black/[0.09] bg-white px-4 py-2 text-sm font-medium text-[#111827] transition-all duration-150 hover:bg-[#F3F4F6] active:scale-[0.98] disabled:opacity-50 whitespace-nowrap sm:w-auto focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#1D4ED8]"
              >
                <FileUp className="h-4 w-4 text-[#4B5563]" aria-hidden="true" />
                <span>{singleButtonLabel ?? 'Single File'}</span>
              </button>
            </>
          ) : (
            <button
              type="button"
              disabled={disabled}
              onClick={() => bulkInputRef.current?.click()}
              className="inline-flex min-h-[40px] w-full items-center justify-center gap-1.5 rounded-xl bg-[#1D4ED8] px-4 py-2 text-sm font-semibold text-white shadow-[0_1px_2px_rgba(29,78,216,0.28)] transition-all duration-150 hover:bg-[#1E40AF] active:scale-[0.98] disabled:opacity-50 whitespace-nowrap sm:w-auto focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#1D4ED8]"
            >
              <FileUp className="h-4 w-4" aria-hidden="true" />
              <span>{buttonLabel}</span>
            </button>
          )}
        </div>
      </div>

      {sessionQueue && sessionQueue.length > 0 && onSessionItemPicked && (
        <div className="rounded-lg border border-[#E4E7EC] bg-[#F9FAFB] p-4">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <p className="text-xs font-semibold text-[#111827]">
              Or load from your active session files
            </p>
            {multiple && sessionQueue.length > 1 && onLoadAllSessionItems && (
              <button
                type="button"
                disabled={disabled}
                onClick={() => onLoadAllSessionItems(sessionQueue)}
                className="inline-flex min-h-[30px] items-center gap-1.5 rounded-md border border-[#1D4ED8] bg-[#EFF6FF] px-2.5 py-1 text-xs font-semibold text-[#1D4ED8] transition-colors hover:bg-[#DBEAFE] disabled:opacity-50 whitespace-nowrap"
              >
                <Files className="h-3.5 w-3.5" aria-hidden="true" />
                <span>Load all {sessionQueue.length} session files</span>
              </button>
            )}
          </div>
          <div className="mt-2.5 flex flex-wrap gap-2">
            {sessionQueue.map((item) => (
              <button
                key={item.id}
                type="button"
                disabled={disabled}
                onClick={() => onSessionItemPicked(item)}
                className="inline-flex min-h-[36px] max-w-full items-center gap-2 rounded-xl border border-[#D0D5DD] bg-white px-3 py-1.5 text-xs font-medium text-[#111827] transition-colors hover:border-[#1D4ED8] hover:text-[#1D4ED8] disabled:opacity-50 sm:max-w-[280px] focus-visible:outline-2 focus-visible:outline-[#1D4ED8]"
              >
                <FileText className="h-3.5 w-3.5 shrink-0 text-[#4B5563]" aria-hidden="true" />
                <span className="truncate">{item.name}</span>
                <span className="shrink-0 font-mono text-[11px] text-[#6B7280] tabular-nums">
                  {item.pageCount}p · {formatBytes(item.originalSize)}
                </span>
              </button>
            ))}
          </div>
        </div>
      )}
    </div>
  );
}

interface ToolProgressBarProps {
  message: string;
  ratio: number;
}

export function ToolProgressBar({ message, ratio }: ToolProgressBarProps) {
  const pct = Math.max(6, Math.min(100, Math.round(ratio * 100)));
  return (
    <div
      aria-live="polite"
      className="rounded-xl border border-[#BFDBFE] bg-[#EFF6FF]/60 p-4"
    >
      <div className="flex items-center justify-between gap-3 text-xs">
        <span className="inline-flex items-center gap-2 font-medium text-[#1E3A8A]">
          <Loader2 className="h-3.5 w-3.5 animate-spin text-[#1D4ED8]" aria-hidden="true" />
          <span>{message}</span>
        </span>
        <span className="font-mono font-semibold text-[#1D4ED8] tabular-nums">{pct}%</span>
      </div>
      <div
        role="progressbar"
        aria-label={message}
        aria-valuemin={0}
        aria-valuemax={100}
        aria-valuenow={pct}
        className="mt-2.5 h-2 w-full overflow-hidden rounded-full bg-[#DBEAFE]"
      >
        <div
          className="h-full rounded-full bg-[#1D4ED8] transition-all duration-200 ease-out"
          style={{ width: `${pct}%` }}
        />
      </div>
    </div>
  );
}

interface ToolResultBannerProps {
  filename: string;
  byteLength: number;
  detailText: string;
  onDownload: () => void;
  onSendToCompressor: () => void;
  onSaveToSession?: () => void;
  onDismiss?: () => void;
  compact?: boolean;
  isSendingToCompressor?: boolean;
}

export function ToolResultBanner({
  filename,
  byteLength,
  detailText,
  onDownload,
  onSendToCompressor,
  onSaveToSession,
  onDismiss,
  compact = false,
  isSendingToCompressor = false,
}: ToolResultBannerProps) {
  return (
    <div
      role="status"
      data-testid="tool-result-banner"
      className={`flex flex-col justify-between rounded-xl border sm:flex-row sm:items-center ${
        compact
          ? 'gap-3 border-[#86EFAC] bg-[#F0FDF4] px-3.5 py-2.5 shadow-[0_8px_24px_rgba(22,101,52,0.14)]'
          : 'gap-4 border-[#BBF7D0] bg-[#F0FDF4]/80 p-4'
      }`}
    >
      <div className="min-w-0 space-y-0.5">
        <div className="flex items-center gap-2 text-sm font-semibold text-[#14532D]">
          <CheckCircle2 className="h-4 w-4 shrink-0 text-[#16A34A]" aria-hidden="true" />
          <span className="truncate">{filename}</span>
        </div>
        <p className="font-mono text-xs text-[#166534] tabular-nums">
          {formatBytes(byteLength)} · {detailText}
        </p>
      </div>

      <div className="flex flex-wrap items-center gap-2 shrink-0">
        <button
          type="button"
          onClick={onDownload}
          className={`inline-flex flex-1 items-center justify-center gap-1.5 rounded-xl bg-[#111827] px-3.5 text-xs font-semibold text-white transition-colors hover:bg-[#1F2937] whitespace-nowrap sm:flex-initial focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#1D4ED8] ${
            compact ? 'min-h-[34px] py-1.5' : 'min-h-[38px] py-2'
          }`}
        >
          <Download className="h-3.5 w-3.5" aria-hidden="true" />
          <span>Download PDF</span>
        </button>

        {onSaveToSession && (
          <button
            type="button"
            onClick={onSaveToSession}
            className={`inline-flex flex-1 items-center justify-center gap-1.5 rounded-xl border border-[#16A34A] bg-white px-3.5 text-xs font-semibold text-[#15803D] transition-colors hover:bg-[#DCFCE7] whitespace-nowrap sm:flex-initial focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#16A34A] ${
              compact ? 'min-h-[34px] py-1.5' : 'min-h-[38px] py-2'
            }`}
          >
            <Files className="h-3.5 w-3.5" aria-hidden="true" />
            <span>Save to Files</span>
          </button>
        )}

        <button
          type="button"
          disabled={isSendingToCompressor}
          onClick={onSendToCompressor}
          className={`inline-flex flex-1 items-center justify-center gap-1.5 rounded-xl bg-[#1D4ED8] px-3.5 text-xs font-semibold text-white transition-colors hover:bg-[#1E40AF] disabled:opacity-50 whitespace-nowrap sm:flex-initial focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#1D4ED8] ${
            compact ? 'min-h-[34px] py-1.5' : 'min-h-[38px] py-2'
          }`}
        >
          {isSendingToCompressor ? (
            <>
              <Loader2 className="h-3.5 w-3.5 animate-spin" aria-hidden="true" />
              <span>Opening Compressor…</span>
            </>
          ) : (
            <>
              <span>Send to Compressor</span>
              <ArrowRight className="h-3.5 w-3.5" aria-hidden="true" />
            </>
          )}
        </button>

        {onDismiss && (
          <button
            type="button"
            onClick={onDismiss}
            aria-label="Dismiss save banner"
            title="Dismiss"
            className="inline-flex h-8 w-8 items-center justify-center rounded-lg text-[#166534] transition-colors hover:bg-[#DCFCE7] hover:text-[#14532D] focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#16A34A]"
          >
            <X className="h-4 w-4" aria-hidden="true" />
          </button>
        )}
      </div>
    </div>
  );
}
