import { useCallback, useEffect, useRef, useState } from 'react';
import { FilePenLine, FileText, Upload } from 'lucide-react';
import type { FileEditHistoryRecord } from '../types/editor';
import type { PdfQueueItem, SessionRetention } from '../types/pdf';
import {
  formatBytes,
  isAllowedUploadImageFile,
  MAX_UPLOAD_FILE_BYTES,
} from '../utils/formatters';
import { convertImageFileToPdfBytes } from '../utils/pdfEditorRender';
import type { PersistedEditorDraft, SessionMeta } from '../utils/sessionStorage';
import { DirectPdfPageEditor } from './editor/DirectPdfPageEditor';

export interface ExternalEditorOpenRequest {
  filename: string;
  bytes: Uint8Array;
  mode?: 'pdf-canvas';
  nonce: number;
}

interface PdfEditorStudioViewProps {
  isActive: boolean;
  sessionQueue: PdfQueueItem[];
  externalOpenRequest?: ExternalEditorOpenRequest | null;
  restoredDraft?: PersistedEditorDraft | null;
  restoredTabs?: PersistedEditorDraft[];
  restoredActiveTabFileKey?: string | null;
  savedFileHistories?: Record<string, FileEditHistoryRecord>;
  sessionResetNonce?: number;
  sessionRetention?: SessionRetention;
  sessionMeta?: SessionMeta | null;
  isSavingSession?: boolean;
  onEditorStateChange?: (draft: PersistedEditorDraft | null) => void;
  onEditorTabsChange?: (tabs: PersistedEditorDraft[], activeFileKey: string | null) => void;
  onFileHistoryChange?: (record: FileEditHistoryRecord) => void;
  onEnableAutosave?: () => void;
  onFlushAutosaveNow?: () => void;
  onSendPdfToCompressor: (filename: string, bytes: Uint8Array) => void;
  onSavePdfToSession?: (filename: string, bytes: Uint8Array) => Promise<void> | void;
}

const ACCEPTED_CANVAS_TYPES =
  'application/pdf,.pdf,image/png,image/jpeg,image/webp,.png,.jpg,.jpeg,.webp';

export function PdfEditorStudioView({
  isActive,
  sessionQueue,
  externalOpenRequest,
  restoredDraft,
  restoredTabs,
  restoredActiveTabFileKey,
  savedFileHistories,
  sessionResetNonce = 0,
  sessionRetention,
  sessionMeta,
  isSavingSession,
  onEditorStateChange,
  onEditorTabsChange,
  onFileHistoryChange,
  onEnableAutosave,
  onFlushAutosaveNow,
  onSendPdfToCompressor,
  onSavePdfToSession,
}: PdfEditorStudioViewProps) {
  const [isDragOverBar, setIsDragOverBar] = useState(false);
  const [uploadNotice, setUploadNotice] = useState<string | null>(null);
  const [hasActiveCanvasDoc, setHasActiveCanvasDoc] = useState(false);
  const [canvasPdfFile, setCanvasPdfFile] = useState<{
    filename: string;
    bytes: Uint8Array;
    sourceKind?: 'pdf' | 'image';
    nonce: number;
  } | null>(null);
  const [canvasPdfFiles, setCanvasPdfFiles] = useState<{
    files: Array<{
      filename: string;
      bytes: Uint8Array;
      sourceKind?: 'pdf' | 'image';
    }>;
    nonce: number;
  } | null>(null);

  const editPagesInputRef = useRef<HTMLInputElement | null>(null);
  const lastExternalNonceRef = useRef<number>(0);

  useEffect(() => {
    if (!externalOpenRequest || externalOpenRequest.nonce === lastExternalNonceRef.current) return;
    lastExternalNonceRef.current = externalOpenRequest.nonce;
    setUploadNotice(null);
    setCanvasPdfFile({
      filename: externalOpenRequest.filename,
      bytes: externalOpenRequest.bytes,
      sourceKind: 'pdf',
      nonce: externalOpenRequest.nonce,
    });
  }, [externalOpenRequest]);

  const handleCanvasDocStateChange = useCallback((hasDoc: boolean) => {
    setHasActiveCanvasDoc(hasDoc);
  }, []);

  const openFilesForEditing = useCallback(async (incoming: File[]) => {
    if (incoming.length === 0) return;
    const prepared: Array<{
      filename: string;
      bytes: Uint8Array;
      sourceKind?: 'pdf' | 'image';
    }> = [];
    const rejected: string[] = [];

    for (const file of incoming) {
      const lower = file.name.toLowerCase();
      const looksPdf = file.type === 'application/pdf' || lower.endsWith('.pdf');
      const looksImage = isAllowedUploadImageFile(file);

      if (file.size > MAX_UPLOAD_FILE_BYTES) {
        rejected.push(`${file.name} (exceeds 150 MB limit)`);
        continue;
      }

      if (looksPdf) {
        const bytes = new Uint8Array(await file.arrayBuffer());
        prepared.push({ filename: file.name, bytes, sourceKind: 'pdf' });
      } else if (looksImage) {
        try {
          const converted = await convertImageFileToPdfBytes(file);
          prepared.push({
            filename: converted.filename,
            bytes: converted.bytes,
            sourceKind: 'image',
          });
        } catch {
          rejected.push(file.name);
        }
      } else {
        rejected.push(file.name);
      }
    }

    if (prepared.length > 0) {
      setUploadNotice(
        rejected.length > 0
          ? `Skipped unsupported file(s): ${rejected.join(', ')}.`
          : null
      );
      if (prepared.length === 1) {
        setCanvasPdfFile({
          filename: prepared[0].filename,
          bytes: prepared[0].bytes,
          sourceKind: prepared[0].sourceKind,
          nonce: Date.now(),
        });
      } else {
        setCanvasPdfFiles({
          files: prepared,
          nonce: Date.now(),
        });
      }
    } else if (rejected.length > 0) {
      setUploadNotice(
        `"${rejected.join(', ')}" not supported. Please choose PDF (.pdf) or image (.png, .jpg, .webp) files.`
      );
    }
  }, []);

  const openSessionItem = useCallback((item: PdfQueueItem) => {
    setUploadNotice(null);
    setCanvasPdfFile({
      filename: item.name,
      bytes: item.originalBytes,
      sourceKind: 'pdf',
      nonce: Date.now(),
    });
  }, []);

  const handleBarDrop = (e: React.DragEvent<HTMLDivElement>) => {
    e.preventDefault();
    setIsDragOverBar(false);
    const files = Array.from(e.dataTransfer.files ?? []);
    if (files.length > 0) {
      void openFilesForEditing(files);
    }
  };

  // Keep the workspace spacious once an imported PDF/image is open on the live page canvas
  const showImportBanner = !hasActiveCanvasDoc;

  return (
    <div className="space-y-3.5">
      {/* Hidden upload input */}
      <input
        ref={editPagesInputRef}
        type="file"
        multiple
        accept={ACCEPTED_CANVAS_TYPES}
        className="sr-only"
        aria-label="Upload PDF or image files to edit visually"
        onChange={(e) => {
          const list = Array.from(e.target.files ?? []);
          if (list.length > 0) void openFilesForEditing(list);
          e.target.value = '';
        }}
      />

      {/* Compact Studio Header (auto-hides on mobile once a document is open so canvas starts immediately) */}
      <div
        className={`flex-wrap items-center justify-between gap-2 sm:gap-3 ${
          hasActiveCanvasDoc ? 'hidden md:flex' : 'flex'
        }`}
      >
        <div>
          <h1 className="font-display text-lg font-bold tracking-tight text-[#111827] sm:text-2xl">
            Edit PDF &amp; Images
          </h1>
          <p
            className={`mt-0.5 text-xs text-[#6B7280] sm:text-sm ${
              hasActiveCanvasDoc ? 'hidden sm:block' : ''
            }`}
          >
            Click any text to edit in its matched font, size, color, and style, open multiple files side-by-side in tabs, or insert shapes &amp; images — 100% browser-local.
          </p>
        </div>
      </div>

      {/* Prominent Upload / Session Picker Bar (auto-collapses when actively editing on PDF canvas) */}
      {showImportBanner && (
        <div
          data-testid="editor-pdf-import-bar"
          onDragOver={(e) => {
            e.preventDefault();
            setIsDragOverBar(true);
          }}
          onDragLeave={(e) => {
            e.preventDefault();
            setIsDragOverBar(false);
          }}
          onDrop={handleBarDrop}
          className={`rounded-2xl border border-dashed p-3.5 transition-colors sm:px-4 sm:py-3 ${
            isDragOverBar
              ? 'border-[#1D4ED8] bg-[#EFF6FF]'
              : 'border-[#CBD5E1] bg-white'
          }`}
        >
          <div className="flex flex-col gap-3 sm:flex-row sm:flex-wrap sm:items-center sm:justify-between">
            <div className="flex items-center gap-3 min-w-0">
              <div className="flex h-9 w-9 shrink-0 items-center justify-center rounded-xl border border-[#E4E7EC] bg-[#F9FAFB] text-[#1D4ED8]">
                <Upload className="h-4 w-4" aria-hidden="true" />
              </div>
              <div className="min-w-0">
                <div className="text-xs font-semibold text-[#111827]">
                  Drop or upload PDF(s) or image(s) (PNG, JPG, WebP) to edit in-place
                </div>
                <div className="text-[11px] text-[#6B7280]">
                  Matched fonts, sizes, colors &amp; styles · Open multiple files in tabs · Save locally or send to Compressor
                </div>
              </div>
            </div>

            <div className="flex w-full flex-wrap items-center gap-2 sm:w-auto">
              <button
                type="button"
                data-testid="editor-upload-edit-pages-btn"
                onClick={() => editPagesInputRef.current?.click()}
                className="inline-flex min-h-[38px] w-full items-center justify-center gap-1.5 rounded-xl bg-[#1D4ED8] px-3.5 py-1.5 text-xs font-semibold text-white shadow-[0_1px_2px_rgba(29,78,216,0.28)] transition-colors hover:bg-[#1E40AF] whitespace-nowrap sm:min-h-[34px] sm:w-auto"
              >
                <FilePenLine className="h-3.5 w-3.5" aria-hidden="true" />
                <span>Upload PDF / Image to Edit</span>
              </button>
            </div>
          </div>

          {sessionQueue.length > 0 && (
            <div className="mt-2.5 flex flex-wrap items-center gap-2 border-t border-[#ECEEF2] pt-2.5">
              <span className="text-[11px] font-medium text-[#6B7280] whitespace-nowrap">
                Open from session files:
              </span>
              {sessionQueue.slice(0, 6).map((item) => (
                <button
                  key={item.id}
                  type="button"
                  onClick={() => openSessionItem(item)}
                  className="inline-flex max-w-[240px] items-center gap-1.5 rounded-md border border-[#E4E7EC] bg-[#F9FAFB] px-2.5 py-1 text-[11px] font-medium text-[#111827] transition-colors hover:border-[#1D4ED8] hover:bg-[#EFF6FF] hover:text-[#1D4ED8]"
                >
                  <FileText className="h-3 w-3 shrink-0 text-[#4B5563]" aria-hidden="true" />
                  <span className="truncate">{item.name}</span>
                  <span className="shrink-0 font-mono text-[10px] text-[#6B7280] tabular-nums">
                    {item.pageCount}p · {formatBytes(item.originalSize)}
                  </span>
                </button>
              ))}
            </div>
          )}

          {uploadNotice && (
            <p role="alert" className="mt-2 text-xs font-medium text-[#B91C1C]">
              {uploadNotice}
            </p>
          )}
        </div>
      )}

      <DirectPdfPageEditor
        isActive={isActive}
        sessionQueue={sessionQueue}
        externalPdfFile={canvasPdfFile}
        externalPdfFiles={canvasPdfFiles}
        restoredDraft={restoredDraft}
        restoredTabs={restoredTabs}
        restoredActiveTabFileKey={restoredActiveTabFileKey}
        savedFileHistories={savedFileHistories}
        sessionResetNonce={sessionResetNonce}
        sessionRetention={sessionRetention}
        sessionMeta={sessionMeta}
        isSavingSession={isSavingSession}
        onEditorStateChange={onEditorStateChange}
        onEditorTabsChange={onEditorTabsChange}
        onFileHistoryChange={onFileHistoryChange}
        onEnableAutosave={onEnableAutosave}
        onFlushAutosaveNow={onFlushAutosaveNow}
        onSendPdfToCompressor={onSendPdfToCompressor}
        onSavePdfToSession={onSavePdfToSession}
        onDocumentStateChange={handleCanvasDocStateChange}
      />
    </div>
  );
}
