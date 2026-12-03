import { useCallback, useEffect, useRef, useState } from 'react';
import { FilePenLine, FileText, FileUp, Upload } from 'lucide-react';
import type { PdfEditorMode, TiptapJsonNode } from '../types/editor';
import type { PdfQueueItem } from '../types/pdf';
import { formatBytes } from '../utils/formatters';
import { convertImageFileToPdfBytes } from '../utils/pdfEditorRender';
import { DirectPdfPageEditor } from './editor/DirectPdfPageEditor';
import { DocsWriterEditor } from './editor/DocsWriterEditor';

export interface ExternalEditorOpenRequest {
  filename: string;
  bytes: Uint8Array;
  mode: PdfEditorMode;
  nonce: number;
}

interface PdfEditorStudioViewProps {
  sessionQueue: PdfQueueItem[];
  externalOpenRequest?: ExternalEditorOpenRequest | null;
  onSendPdfToCompressor: (filename: string, bytes: Uint8Array) => void;
}

const ACCEPTED_CANVAS_TYPES =
  'application/pdf,.pdf,image/png,image/jpeg,image/webp,.png,.jpg,.jpeg,.webp';

export function PdfEditorStudioView({
  sessionQueue,
  externalOpenRequest,
  onSendPdfToCompressor,
}: PdfEditorStudioViewProps) {
  const [mode, setMode] = useState<PdfEditorMode>('docs');
  const [isDragOverBar, setIsDragOverBar] = useState(false);
  const [uploadNotice, setUploadNotice] = useState<string | null>(null);
  const [hasActiveCanvasDoc, setHasActiveCanvasDoc] = useState(false);
  const [importedPayload, setImportedPayload] = useState<{
    title: string;
    doc: TiptapJsonNode;
    nonce: number;
  } | null>(null);
  const [docsImportFile, setDocsImportFile] = useState<{
    filename: string;
    bytes: Uint8Array;
    nonce: number;
  } | null>(null);
  const [canvasPdfFile, setCanvasPdfFile] = useState<{
    filename: string;
    bytes: Uint8Array;
    sourceKind?: 'pdf' | 'image';
    nonce: number;
  } | null>(null);

  const editPagesInputRef = useRef<HTMLInputElement | null>(null);
  const importDocsInputRef = useRef<HTMLInputElement | null>(null);
  const lastExternalNonceRef = useRef<number>(0);

  useEffect(() => {
    if (!externalOpenRequest || externalOpenRequest.nonce === lastExternalNonceRef.current) return;
    lastExternalNonceRef.current = externalOpenRequest.nonce;
    setUploadNotice(null);
    if (externalOpenRequest.mode === 'pdf-canvas') {
      setMode('pdf-canvas');
      setCanvasPdfFile({
        filename: externalOpenRequest.filename,
        bytes: externalOpenRequest.bytes,
        sourceKind: 'pdf',
        nonce: externalOpenRequest.nonce,
      });
    } else {
      setMode('docs');
      setDocsImportFile({
        filename: externalOpenRequest.filename,
        bytes: externalOpenRequest.bytes,
        nonce: externalOpenRequest.nonce,
      });
    }
  }, [externalOpenRequest]);

  const handleConvertPdfToDocs = useCallback((title: string, doc: TiptapJsonNode) => {
    setImportedPayload({ title, doc, nonce: Date.now() });
    setMode('docs');
  }, []);

  const handleCanvasDocStateChange = useCallback((hasDoc: boolean) => {
    setHasActiveCanvasDoc(hasDoc);
  }, []);

  const openFileInMode = useCallback(async (file: File, targetMode: PdfEditorMode) => {
    const lower = file.name.toLowerCase();
    const looksPdf = file.type === 'application/pdf' || lower.endsWith('.pdf');
    const looksImage =
      file.type.startsWith('image/') ||
      lower.endsWith('.png') ||
      lower.endsWith('.jpg') ||
      lower.endsWith('.jpeg') ||
      lower.endsWith('.webp');

    if (targetMode === 'docs') {
      if (!looksPdf) {
        setUploadNotice(
          looksImage
            ? 'Images open directly in Edit PDF / Image mode. Opening it there now…'
            : `"${file.name}" is not a PDF or image file.`
        );
        if (looksImage) {
          try {
            const converted = await convertImageFileToPdfBytes(file);
            setUploadNotice(null);
            setMode('pdf-canvas');
            setCanvasPdfFile({
              filename: converted.filename,
              bytes: converted.bytes,
              sourceKind: 'image',
              nonce: Date.now(),
            });
          } catch {
            setUploadNotice(`Could not import "${file.name}".`);
          }
        }
        return;
      }
      setUploadNotice(null);
      const bytes = new Uint8Array(await file.arrayBuffer());
      setMode('docs');
      setDocsImportFile({ filename: file.name, bytes, nonce: Date.now() });
      return;
    }

    if (looksPdf) {
      setUploadNotice(null);
      const bytes = new Uint8Array(await file.arrayBuffer());
      setMode('pdf-canvas');
      setCanvasPdfFile({
        filename: file.name,
        bytes,
        sourceKind: 'pdf',
        nonce: Date.now(),
      });
      return;
    }

    if (looksImage) {
      setUploadNotice(null);
      try {
        const converted = await convertImageFileToPdfBytes(file);
        setMode('pdf-canvas');
        setCanvasPdfFile({
          filename: converted.filename,
          bytes: converted.bytes,
          sourceKind: 'image',
          nonce: Date.now(),
        });
      } catch {
        setUploadNotice(`Could not convert "${file.name}" for editing.`);
      }
      return;
    }

    setUploadNotice(
      `"${file.name}" is not supported. Please choose a PDF (.pdf) or image (.png, .jpg, .webp).`
    );
  }, []);

  const openSessionItemInMode = useCallback((item: PdfQueueItem, targetMode: PdfEditorMode) => {
    setUploadNotice(null);
    const nonce = Date.now();
    if (targetMode === 'pdf-canvas') {
      setMode('pdf-canvas');
      setCanvasPdfFile({
        filename: item.name,
        bytes: item.originalBytes,
        sourceKind: 'pdf',
        nonce,
      });
    } else {
      setMode('docs');
      setDocsImportFile({ filename: item.name, bytes: item.originalBytes, nonce });
    }
  }, []);

  const handleBarDrop = (e: React.DragEvent<HTMLDivElement>) => {
    e.preventDefault();
    setIsDragOverBar(false);
    const file = e.dataTransfer.files?.[0];
    if (file) {
      void openFileInMode(file, 'pdf-canvas');
    }
  };

  // Keep the workspace spacious once an imported PDF/image is open on the live page canvas
  const showImportBanner = !(mode === 'pdf-canvas' && hasActiveCanvasDoc);

  return (
    <div className="space-y-3.5">
      {/* Hidden upload inputs for both editor modes */}
      <input
        ref={editPagesInputRef}
        type="file"
        accept={ACCEPTED_CANVAS_TYPES}
        className="sr-only"
        aria-label="Upload PDF or image to edit pages visually"
        onChange={(e) => {
          const f = e.target.files?.[0];
          if (f) void openFileInMode(f, 'pdf-canvas');
          e.target.value = '';
        }}
      />
      <input
        ref={importDocsInputRef}
        type="file"
        accept="application/pdf,.pdf"
        className="sr-only"
        aria-label="Import PDF text into Docs Writer"
        onChange={(e) => {
          const f = e.target.files?.[0];
          if (f) void openFileInMode(f, 'docs');
          e.target.value = '';
        }}
      />

      {/* Compact Studio Header & Mode Switcher */}
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="font-display text-xl font-bold tracking-tight text-[#111827] sm:text-2xl">
            PDF &amp; Document Editor
          </h1>
          <p className="mt-0.5 text-xs text-[#6B7280] sm:text-sm">
            Write rich Docs or edit imported PDFs &amp; images in-place — matched fonts, graphics, icons, and 100% browser-local export.
          </p>
        </div>

        <div
          role="tablist"
          aria-label="PDF Editor mode"
          className="inline-flex items-center gap-1 rounded-xl border border-[#E4E7EC] bg-white p-1"
        >
          <button
            type="button"
            role="tab"
            aria-selected={mode === 'docs'}
            onClick={() => setMode('docs')}
            className={`inline-flex min-h-[34px] items-center gap-1.5 rounded-lg px-3 py-1.5 text-xs font-semibold transition-colors whitespace-nowrap ${
              mode === 'docs'
                ? 'bg-[#1D4ED8] text-white'
                : 'text-[#4B5563] hover:bg-[#F7F8FA] hover:text-[#111827]'
            }`}
          >
            <FileText className="h-3.5 w-3.5" aria-hidden="true" />
            <span>Docs Writer</span>
          </button>
          <button
            type="button"
            role="tab"
            aria-selected={mode === 'pdf-canvas'}
            onClick={() => setMode('pdf-canvas')}
            className={`inline-flex min-h-[34px] items-center gap-1.5 rounded-lg px-3 py-1.5 text-xs font-semibold transition-colors whitespace-nowrap ${
              mode === 'pdf-canvas'
                ? 'bg-[#1D4ED8] text-white'
                : 'text-[#4B5563] hover:bg-[#F7F8FA] hover:text-[#111827]'
            }`}
          >
            <FilePenLine className="h-3.5 w-3.5" aria-hidden="true" />
            <span>Edit PDF / Image</span>
          </button>
        </div>
      </div>

      {/* Prominent Upload / Import Bar (auto-collapses when actively editing on PDF canvas) */}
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
          className={`rounded-xl border border-dashed px-4 py-3 transition-colors ${
            isDragOverBar
              ? 'border-[#1D4ED8] bg-[#EFF6FF]'
              : 'border-[#CBD5E1] bg-white'
          }`}
        >
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div className="flex items-center gap-3 min-w-0">
              <div className="flex h-9 w-9 shrink-0 items-center justify-center rounded-lg border border-[#E4E7EC] bg-[#F9FAFB] text-[#1D4ED8]">
                <Upload className="h-4 w-4" aria-hidden="true" />
              </div>
              <div className="min-w-0">
                <div className="text-xs font-semibold text-[#111827]">
                  Drop or upload a PDF or image (PNG, JPG, WebP) to edit like a document
                </div>
                <div className="text-[11px] text-[#6B7280]">
                  Click any text to edit in its matched font &amp; color, move or delete logos/media, or import PDF text into Docs Writer
                </div>
              </div>
            </div>

            <div className="flex flex-wrap items-center gap-2">
              <button
                type="button"
                data-testid="editor-upload-edit-pages-btn"
                onClick={() => editPagesInputRef.current?.click()}
                className="inline-flex min-h-[34px] items-center gap-1.5 rounded-lg bg-[#1D4ED8] px-3.5 py-1.5 text-xs font-semibold text-white transition-colors hover:bg-[#1E40AF] whitespace-nowrap"
              >
                <FilePenLine className="h-3.5 w-3.5" aria-hidden="true" />
                <span>Upload PDF / Image to Edit</span>
              </button>

              <button
                type="button"
                data-testid="editor-import-pdf-docs-btn"
                onClick={() => importDocsInputRef.current?.click()}
                className="inline-flex min-h-[34px] items-center gap-1.5 rounded-lg border border-[#D0D5DD] bg-white px-3 py-1.5 text-xs font-semibold text-[#111827] transition-colors hover:border-[#1D4ED8] hover:text-[#1D4ED8] whitespace-nowrap"
              >
                <FileUp className="h-3.5 w-3.5 text-[#1D4ED8]" aria-hidden="true" />
                <span>Import PDF Text to Docs</span>
              </button>
            </div>
          </div>

          {sessionQueue.length > 0 && (
            <div className="mt-2.5 flex flex-wrap items-center gap-2 border-t border-[#ECEEF2] pt-2.5">
              <span className="text-[11px] font-medium text-[#6B7280] whitespace-nowrap">
                Open session PDF ({mode === 'pdf-canvas' ? 'Edit Pages' : 'Import to Docs'}):
              </span>
              {sessionQueue.slice(0, 5).map((item) => (
                <button
                  key={item.id}
                  type="button"
                  onClick={() => openSessionItemInMode(item, mode)}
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

      {mode === 'docs' ? (
        <DocsWriterEditor
          sessionQueue={sessionQueue}
          importedPayload={importedPayload}
          externalPdfImportRequest={docsImportFile}
          onSendPdfToCompressor={onSendPdfToCompressor}
        />
      ) : (
        <DirectPdfPageEditor
          sessionQueue={sessionQueue}
          externalPdfFile={canvasPdfFile}
          onSendPdfToCompressor={onSendPdfToCompressor}
          onConvertToDocsWriter={handleConvertPdfToDocs}
          onDocumentStateChange={handleCanvasDocStateChange}
        />
      )}
    </div>
  );
}
