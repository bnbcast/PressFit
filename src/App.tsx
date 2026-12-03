import { useCallback, useEffect, useRef, useState } from 'react';
import { Loader2, X } from 'lucide-react';
import { BatchQueueView } from './components/BatchQueueView';
import { CompareInspector } from './components/CompareInspector';
import { ControlRail } from './components/ControlRail';
import { DropEmptyState } from './components/DropEmptyState';
import { GuideView } from './components/GuideView';
import { PresetsView } from './components/PresetsView';
import { ProductView } from './components/ProductView';
import { TopBar } from './components/TopBar';
import type {
  ActiveNavSection,
  CompressionSettings,
  PdfQueueItem,
  PortalPreset,
} from './types/pdf';
import { clampProgressPercent } from './utils/compressionProgress';
import {
  buildOutputFilename,
  formatBytes,
  formatTargetLabel,
  validateTargetSize,
} from './utils/formatters';
import {
  compressPdfToTargetSize,
  inspectPdfBytes,
} from './utils/pdfEngine';

const DEFAULT_SETTINGS: CompressionSettings = {
  targetValue: '200',
  targetUnit: 'KB',
  colorMode: 'auto',
  priority: 'balanced',
};

const BASE_DOC_TITLE = 'PressFit — Exact Target-Size PDF Compressor';

function triggerBlobDownload(bytes: Uint8Array, filename: string) {
  const safeCopy = new Uint8Array(bytes.byteLength);
  safeCopy.set(bytes);
  const blob = new Blob([safeCopy], { type: 'application/pdf' });
  const url = URL.createObjectURL(blob);
  const anchor = document.createElement('a');
  anchor.href = url;
  anchor.download = filename;
  document.body.appendChild(anchor);
  anchor.click();
  document.body.removeChild(anchor);
  window.setTimeout(() => URL.revokeObjectURL(url), 1500);
}

export default function App() {
  const [activeSection, setActiveSection] = useState<ActiveNavSection>(() => {
    if (typeof window !== 'undefined') {
      const params = new URLSearchParams(window.location.search);
      if (params.get('view') === 'workspace') return 'workspace';
    }
    return 'product';
  });
  const [settings, setSettings] = useState<CompressionSettings>(DEFAULT_SETTINGS);
  const [queue, setQueue] = useState<PdfQueueItem[]>([]);
  const [activeId, setActiveId] = useState<string | null>(null);
  const [isLoadingFiles, setIsLoadingFiles] = useState(false);
  const [loadProgress, setLoadProgress] = useState<{ message: string; ratio: number } | null>(
    null
  );
  const [uploadNotice, setUploadNotice] = useState<string | null>(null);

  const fileInputRef = useRef<HTMLInputElement | null>(null);

  const activeItem = queue.find((item) => item.id === activeId) ?? queue[0] ?? null;
  const compressingItem = queue.find((item) => item.status === 'compressing') ?? null;
  const isCompressingAny = Boolean(compressingItem);
  const targetValidation = validateTargetSize(settings.targetValue, settings.targetUnit);
  const targetLabel = formatTargetLabel(settings.targetValue, settings.targetUnit);

  // Sync live progress percentage to the browser tab title so users stay informed even in background tabs
  useEffect(() => {
    if (compressingItem) {
      const pct = Math.max(
        4,
        clampProgressPercent(
          compressingItem.progressState?.ratio ?? compressingItem.progressRatio ?? 0.06
        )
      );
      document.title = `${pct}% · Compressing… — PressFit`;
    } else {
      document.title = BASE_DOC_TITLE;
    }
    return () => {
      document.title = BASE_DOC_TITLE;
    };
  }, [compressingItem]);

  const openFilePicker = useCallback(() => {
    fileInputRef.current?.click();
  }, []);

  const ingestPdfBuffer = useCallback(
    async (
      name: string,
      bytes: Uint8Array,
      onProgress?: (message: string, ratio: number) => void
    ) => {
      const inspected = await inspectPdfBytes(bytes, onProgress);
      const id = `${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;
      const newItem: PdfQueueItem = {
        id,
        name,
        originalBytes: bytes,
        originalSize: bytes.byteLength,
        pageCount: inspected.pageCount,
        hasNativeText: inspected.hasNativeText,
        pageDimensions: inspected.pageDimensions,
        originalPageDataUrls: inspected.originalPageDataUrls,
        status: 'ready',
      };
      return newItem;
    },
    []
  );

  const handleFilesSelected = useCallback(
    async (incoming: FileList | File[]) => {
      const files = Array.from(incoming);
      if (files.length === 0) return;

      setIsLoadingFiles(true);
      setActiveSection('workspace');
      setLoadProgress({ message: `Reading ${files[0].name}…`, ratio: 0.08 });
      setUploadNotice(null);

      const added: PdfQueueItem[] = [];
      const rejected: string[] = [];

      for (let i = 0; i < files.length; i++) {
        const file = files[i];
        const looksLikePdf =
          file.type === 'application/pdf' || file.name.toLowerCase().endsWith('.pdf');
        if (!looksLikePdf) {
          rejected.push(`${file.name} (not a PDF)`);
          continue;
        }
        try {
          const buffer = await file.arrayBuffer();
          const bytes = new Uint8Array(buffer);
          const item = await ingestPdfBuffer(file.name, bytes, (msg, ratio) => {
            const overallRatio = (i + ratio) / files.length;
            const prefix = files.length > 1 ? `(${i + 1}/${files.length}) ` : '';
            setLoadProgress({
              message: `${prefix}${file.name} · ${msg}`,
              ratio: overallRatio,
            });
          });
          added.push(item);
        } catch {
          rejected.push(`${file.name} (could not be parsed as a valid PDF)`);
        }
      }

      if (added.length > 0) {
        setQueue((prev) => [...prev, ...added]);
        setActiveId(added[0].id);
        setActiveSection('workspace');
      }

      if (rejected.length > 0) {
        setUploadNotice(`Skipped ${rejected.join(', ')}.`);
      }

      setIsLoadingFiles(false);
      setLoadProgress(null);
    },
    [ingestPdfBuffer]
  );

  const compressItemById = useCallback(
    async (itemToCompress: PdfQueueItem, currentSettings: CompressionSettings) => {
      const check = validateTargetSize(
        currentSettings.targetValue,
        currentSettings.targetUnit
      );
      if (!check.valid) return;

      const startedAt = Date.now();

      setQueue((prev) =>
        prev.map((q) =>
          q.id === itemToCompress.id
            ? {
                ...q,
                status: 'compressing',
                errorMessage: undefined,
                progressMessage: 'Inspecting PDF structure & page bounds…',
                progressRatio: 0.06,
                progressState: {
                  stage: 'inspect',
                  ratio: 0.06,
                  message: 'Inspecting PDF structure & page bounds…',
                  startedAt,
                },
              }
            : q
        )
      );

      try {
        const result = await compressPdfToTargetSize({
          originalBytes: itemToCompress.originalBytes,
          targetBytes: check.targetBytes,
          colorMode: currentSettings.colorMode,
          priority: currentSettings.priority,
          hasNativeText: itemToCompress.hasNativeText,
          onProgress: (event) => {
            setQueue((prev) =>
              prev.map((q) =>
                q.id === itemToCompress.id
                  ? {
                      ...q,
                      progressMessage: event.message,
                      progressRatio: event.ratio,
                      progressState: {
                        stage: event.stage,
                        ratio: event.ratio,
                        message: event.message,
                        passCount: event.passCount,
                        bestFitBytes: event.bestFitBytes,
                        currentDpi: event.currentDpi,
                        startedAt,
                      },
                    }
                  : q
              )
            );
          },
        });

        setQueue((prev) =>
          prev.map((q) =>
            q.id === itemToCompress.id
              ? {
                  ...q,
                  status: 'done',
                  result,
                  progressMessage: undefined,
                  progressRatio: 1,
                  progressState: undefined,
                }
              : q
          )
        );
      } catch (err) {
        setQueue((prev) =>
          prev.map((q) =>
            q.id === itemToCompress.id
              ? {
                  ...q,
                  status: 'error',
                  errorMessage:
                    err instanceof Error
                      ? err.message
                      : 'Failed to compress this PDF.',
                  progressMessage: undefined,
                  progressState: undefined,
                }
              : q
          )
        );
      }
    },
    []
  );

  const handleCompressActive = useCallback(() => {
    if (!activeItem || !targetValidation.valid || isCompressingAny) return;
    void compressItemById(activeItem, settings);
  }, [activeItem, compressItemById, isCompressingAny, settings, targetValidation.valid]);

  const handleRecompressCrispBw = useCallback(() => {
    if (!activeItem || !targetValidation.valid || isCompressingAny) return;
    const crispSettings: CompressionSettings = {
      ...settings,
      colorMode: 'crisp-bw',
    };
    setSettings(crispSettings);
    void compressItemById(activeItem, crispSettings);
  }, [activeItem, compressItemById, isCompressingAny, settings, targetValidation.valid]);

  const handleCompressAll = useCallback(async () => {
    if (!targetValidation.valid || isCompressingAny || queue.length === 0) return;
    for (const item of queue) {
      await compressItemById(item, settings);
    }
  }, [compressItemById, isCompressingAny, queue, settings, targetValidation.valid]);

  const handleDownloadItem = useCallback((item: PdfQueueItem) => {
    if (!item.result) return;
    const filename = buildOutputFilename(item.name, item.result.targetBytes);
    triggerBlobDownload(item.result.pdfBytes, filename);
  }, []);

  const handleDownloadAll = useCallback(() => {
    const doneItems = queue.filter((item) => item.result);
    doneItems.forEach((item, idx) => {
      window.setTimeout(() => {
        handleDownloadItem(item);
      }, idx * 200);
    });
  }, [handleDownloadItem, queue]);

  const handleRemoveItem = useCallback((id: string) => {
    setQueue((prev) => {
      const next = prev.filter((item) => item.id !== id);
      setActiveId((currentActive) =>
        currentActive === id ? next[0]?.id ?? null : currentActive
      );
      return next;
    });
  }, []);

  const handleClearAll = useCallback(() => {
    setQueue([]);
    setActiveId(null);
  }, []);

  const handleApplyPreset = useCallback((preset: PortalPreset) => {
    setSettings({
      targetValue: preset.targetValue,
      targetUnit: preset.targetUnit,
      colorMode: preset.colorMode,
      priority: preset.priority,
    });
    setActiveSection('workspace');
  }, []);

  const handleInspectFromQueue = useCallback((id: string) => {
    setActiveId(id);
    setActiveSection('workspace');
  }, []);

  const canCompressActive = Boolean(activeItem) && targetValidation.valid && !isCompressingAny;
  const loadPct = Math.max(8, clampProgressPercent(loadProgress?.ratio ?? 0.25));

  return (
    <div className="flex min-h-screen flex-col bg-[#F7F8FA] text-[#111827]">
      {/* Hidden global file input */}
      <input
        ref={fileInputRef}
        type="file"
        accept="application/pdf,.pdf"
        multiple
        className="sr-only"
        aria-label="Upload scanned PDF files"
        onChange={(e) => {
          if (e.target.files) {
            void handleFilesSelected(e.target.files);
          }
          e.target.value = '';
        }}
      />

      <TopBar
        activeSection={activeSection}
        onSelectSection={setActiveSection}
        queueCount={queue.length}
        onAddPdfClick={openFilePicker}
      />

      <main className="mx-auto w-full max-w-[1440px] flex-1 px-4 py-6 sm:px-6 lg:px-8">
        {uploadNotice && (
          <div
            role="alert"
            className="mb-5 flex items-center justify-between gap-3 rounded-lg border border-red-200 bg-red-50 px-4 py-3 text-xs font-medium text-[#B91C1C]"
          >
            <span>{uploadNotice}</span>
            <button
              type="button"
              onClick={() => setUploadNotice(null)}
              aria-label="Dismiss notice"
              className="rounded p-1 hover:bg-red-100"
            >
              <X className="h-3.5 w-3.5" aria-hidden="true" />
            </button>
          </div>
        )}

        {/* Top loading progress banner when adding new PDFs while Workspace already has items */}
        {isLoadingFiles && activeItem && activeSection === 'workspace' && (
          <div
            aria-live="polite"
            className="mb-5 rounded-xl border border-[#BFDBFE] bg-white px-5 py-3.5"
          >
            <div className="flex items-center justify-between gap-2 text-xs">
              <div className="flex items-center gap-2 font-medium text-[#111827]">
                <Loader2 className="h-3.5 w-3.5 animate-spin text-[#1D4ED8]" aria-hidden="true" />
                <span>{loadProgress?.message ?? 'Inspecting uploaded PDF…'}</span>
              </div>
              <span className="font-mono font-semibold text-[#1D4ED8] tabular-nums">
                {loadPct}%
              </span>
            </div>
            <div
              role="progressbar"
              aria-label="Reading PDF progress"
              aria-valuemin={0}
              aria-valuemax={100}
              aria-valuenow={loadPct}
              className="mt-2 h-2 w-full overflow-hidden rounded-full bg-[#E4E7EC]"
            >
              <div
                className="h-full rounded-full bg-[#1D4ED8] transition-all duration-200"
                style={{ width: `${loadPct}%` }}
              />
            </div>
          </div>
        )}

        {activeSection === 'product' && (
          <ProductView
            onOpenWorkspace={() => setActiveSection('workspace')}
            onOpenPresets={() => setActiveSection('presets')}
            onOpenGuide={() => setActiveSection('guide')}
            onApplyPreset={handleApplyPreset}
          />
        )}

        {activeSection === 'workspace' && (
          <div className="grid grid-cols-1 gap-6 lg:grid-cols-[344px_minmax(0,1fr)]">
            <ControlRail
              settings={settings}
              onChangeSettings={setSettings}
              activeItem={activeItem}
              queueCount={queue.length}
              isCompressingAny={isCompressingAny}
              onCompressActive={handleCompressActive}
              onCompressAll={handleCompressAll}
            />

            <div className="min-w-0 space-y-4">
              {/* Compact file selector strip when multiple files are loaded */}
              {queue.length > 1 && (
                <div
                  role="tablist"
                  aria-label="Loaded PDF files"
                  className="flex items-center gap-1.5 overflow-x-auto rounded-xl border border-[#E4E7EC] bg-white p-1.5"
                >
                  {queue.map((item) => {
                    const selected = activeItem?.id === item.id;
                    return (
                      <button
                        key={item.id}
                        type="button"
                        role="tab"
                        aria-selected={selected}
                        onClick={() => setActiveId(item.id)}
                        className={`flex min-h-[34px] max-w-[240px] items-center gap-2 rounded-lg px-3 py-1.5 text-xs font-medium transition-colors whitespace-nowrap shrink-0 focus-visible:outline-2 focus-visible:outline-[#1D4ED8] ${
                          selected
                            ? 'bg-[#111827] text-white'
                            : 'text-[#4B5563] hover:bg-[#F3F4F6] hover:text-[#111827]'
                        }`}
                      >
                        <span className="truncate">{item.name}</span>
                        <span
                          className={`font-mono text-[11px] tabular-nums ${
                            selected ? 'text-gray-300' : 'text-[#6B7280]'
                          }`}
                        >
                          {item.status === 'compressing'
                            ? `${Math.max(4, clampProgressPercent(item.progressRatio))}%`
                            : item.result
                            ? formatBytes(item.result.byteLength)
                            : formatBytes(item.originalSize)}
                        </span>
                      </button>
                    );
                  })}
                </div>
              )}

              {activeItem ? (
                <CompareInspector
                  key={activeItem.id}
                  item={activeItem}
                  settings={settings}
                  targetLabel={targetLabel}
                  canCompress={canCompressActive}
                  onCompressActive={handleCompressActive}
                  onDownload={handleDownloadItem}
                  onRemove={handleRemoveItem}
                  onRecompressCrispBw={handleRecompressCrispBw}
                />
              ) : (
                <DropEmptyState
                  onFilesSelected={handleFilesSelected}
                  isLoadingFiles={isLoadingFiles}
                  loadProgress={loadProgress}
                  onBrowseClick={openFilePicker}
                />
              )}
            </div>
          </div>
        )}

        {activeSection === 'queue' && (
          <BatchQueueView
            items={queue}
            activeId={activeItem?.id ?? null}
            targetLabel={targetLabel}
            canCompressAll={targetValidation.valid && !isCompressingAny && queue.length > 0}
            isCompressingAny={isCompressingAny}
            onInspectItem={handleInspectFromQueue}
            onCompressAll={handleCompressAll}
            onDownloadItem={handleDownloadItem}
            onDownloadAll={handleDownloadAll}
            onRemoveItem={handleRemoveItem}
            onClearAll={handleClearAll}
            onAddPdfClick={openFilePicker}
          />
        )}

        {activeSection === 'presets' && (
          <PresetsView
            currentSettings={settings}
            onApplyPreset={handleApplyPreset}
          />
        )}

        {activeSection === 'guide' && (
          <GuideView onReturnToWorkspace={() => setActiveSection('workspace')} />
        )}
      </main>

      <footer className="border-t border-[#E4E7EC] bg-white">
        <div className="mx-auto flex max-w-[1440px] flex-wrap items-center justify-between gap-4 px-4 py-4 text-xs text-[#6B7280] sm:px-6 lg:px-8">
          <div className="flex flex-wrap items-center gap-x-3 gap-y-1">
            <span className="font-display font-semibold text-[#111827]">PressFit</span>
            <span aria-hidden="true">·</span>
            <span>Browser-local exact target-size PDF compression</span>
          </div>
          <div className="flex flex-wrap items-center gap-5">
            <button
              type="button"
              onClick={() => setActiveSection('product')}
              className="hover:text-[#111827]"
            >
              Product
            </button>
            <button
              type="button"
              onClick={() => setActiveSection('workspace')}
              className="hover:text-[#111827]"
            >
              Workspace
            </button>
            <button
              type="button"
              onClick={() => setActiveSection('presets')}
              className="hover:text-[#111827]"
            >
              Presets
            </button>
            <button
              type="button"
              onClick={() => setActiveSection('guide')}
              className="hover:text-[#111827]"
            >
              How It Fits
            </button>
            <span className="hidden text-[#9CA3AF] sm:inline">·</span>
            <span>MIT License · No files uploaded</span>
          </div>
        </div>
      </footer>
    </div>
  );
}

