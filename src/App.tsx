import { lazy, Suspense, useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { ChevronDown, Download, FilePenLine, Files, FileUp, Loader2, SlidersHorizontal, Wrench, X } from 'lucide-react';
import { BrandMark } from './components/BrandMark';
import { ControlRail } from './components/ControlRail';
import { DropEmptyState } from './components/DropEmptyState';
import type { ExternalEditorOpenRequest } from './components/PdfEditorStudioView';
import { ProductView } from './components/ProductView';
import { TopBar } from './components/TopBar';
import type { FileEditHistoryRecord } from './types/editor';
import type {
  ActiveNavSection,
  CompressionSettings,
  PdfQueueItem,
  PdfToolId,
  PortalPreset,
  SessionRetention,
  WorkspaceFolder,
} from './types/pdf';
import { clampProgressPercent } from './utils/compressionProgress';
import { computeFileKey } from './utils/editorGitHistory';
import { buildRealComparePairFromQueueItem } from './remotion/videoCatalog';
import {
  loadBatchQueueModule,
  loadCompareInspectorModule,
  loadGuideViewModule,
  loadImageCompressorModule,
  loadPdfEditorModule,
  loadPdfEngineModule,
  loadPdfToolsModule,
  preloadSection,
  scheduleIdleSectionPreload,
} from './utils/tabPreloaders';
import {
  buildOutputFilename,
  formatBytes,
  formatTargetLabel,
  MAX_UPLOAD_FILE_BYTES,
  sanitizeDownloadFilename,
  validateTargetSize,
} from './utils/formatters';
import {
  deleteAllLocalBrowserData,
  getSavedSessionMeta,
  loadSessionSnapshot,
  saveNavigationState,
  saveSessionSnapshot,
  type PersistedEditorDraft,
  type SessionMeta,
} from './utils/sessionStorage';

const ImageCompressorView = lazy(() =>
  loadImageCompressorModule().then((m) => ({ default: m.ImageCompressorView }))
);
const PdfEditorStudioView = lazy(() =>
  loadPdfEditorModule().then((m) => ({ default: m.PdfEditorStudioView }))
);
const PdfToolsHubView = lazy(() =>
  loadPdfToolsModule().then((m) => ({ default: m.PdfToolsHubView }))
);
const BatchQueueView = lazy(() =>
  loadBatchQueueModule().then((m) => ({ default: m.BatchQueueView }))
);
const CompareInspector = lazy(() =>
  loadCompareInspectorModule().then((m) => ({ default: m.CompareInspector }))
);
const GuideView = lazy(() =>
  loadGuideViewModule().then((m) => ({ default: m.GuideView }))
);

function SectionLoadingFallback({ label }: { label: string }) {
  return (
    <div className="flex min-h-[260px] items-center justify-center rounded-xl border border-[#E4E7EC] bg-white p-8 text-sm text-[#4B5563]">
      <Loader2 className="mr-2.5 h-4 w-4 animate-spin text-[#1D4ED8]" aria-hidden="true" />
      <span>{label}</span>
    </div>
  );
}

const DEFAULT_SETTINGS: CompressionSettings = {
  targetValue: '200',
  targetUnit: 'KB',
  colorMode: 'auto',
  priority: 'balanced',
};

const BASE_DOC_TITLE = 'PressDocumentFit — Exact Target-Size PDF Compressor';

function triggerBlobDownload(bytes: Uint8Array, filename: string) {
  const safeCopy = new Uint8Array(bytes.byteLength);
  safeCopy.set(bytes);
  const blob = new Blob([safeCopy], { type: 'application/pdf' });
  const url = URL.createObjectURL(blob);
  const anchor = document.createElement('a');
  anchor.href = url;
  anchor.download = sanitizeDownloadFilename(filename, 'document.pdf');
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
  const [mountedSections, setMountedSections] = useState<Set<ActiveNavSection>>(
    () => new Set([activeSection])
  );
  const [activeTool, setActiveTool] = useState<PdfToolId>('merge');
  const [settings, setSettings] = useState<CompressionSettings>(DEFAULT_SETTINGS);
  const [queue, setQueue] = useState<PdfQueueItem[]>([]);
  const [folders, setFolders] = useState<WorkspaceFolder[]>([]);
  const [activeId, setActiveId] = useState<string | null>(null);
  const [isLoadingFiles, setIsLoadingFiles] = useState(false);
  const [loadProgress, setLoadProgress] = useState<{ message: string; ratio: number } | null>(
    null
  );
  const [uploadNotice, setUploadNotice] = useState<string | null>(null);
  const [handoffNotice, setHandoffNotice] = useState<string | null>(null);
  const [pendingEditorRequest, setPendingEditorRequest] =
    useState<ExternalEditorOpenRequest | null>(null);

  // Browser-local session persistence (Off / 1 Day / 1 Week)
  const [sessionRetention, setSessionRetention] = useState<SessionRetention>('1d');
  const [sessionMeta, setSessionMeta] = useState<SessionMeta | null>(null);
  const [sessionHydrated, setSessionHydrated] = useState(false);
  const [isSavingSession, setIsSavingSession] = useState(false);
  const [restoredEditorDraft, setRestoredEditorDraft] =
    useState<PersistedEditorDraft | null>(null);
  const [restoredEditorTabs, setRestoredEditorTabs] = useState<PersistedEditorDraft[]>([]);
  const [restoredActiveTabFileKey, setRestoredActiveTabFileKey] = useState<string | null>(null);
  const [editorDraft, setEditorDraft] = useState<PersistedEditorDraft | null>(null);
  const [editorTabs, setEditorTabs] = useState<PersistedEditorDraft[]>([]);
  const [activeTabFileKey, setActiveTabFileKey] = useState<string | null>(null);
  const [fileHistories, setFileHistories] = useState<Record<string, FileEditHistoryRecord>>({});
  const [sessionResetNonce, setSessionResetNonce] = useState(0);
  const [isAppFullscreen, setIsAppFullscreen] = useState(false);
  const [showMobileCompressSettings, setShowMobileCompressSettings] = useState(false);

  const singleFileInputRef = useRef<HTMLInputElement | null>(null);
  const bulkFileInputRef = useRef<HTMLInputElement | null>(null);
  const uploadTargetFolderIdRef = useRef<string | null>(null);
  const saveTimerRef = useRef<number | null>(null);
  const saveInFlightRef = useRef(false);
  const pendingSaveAfterRef = useRef<{ needed: boolean; retention?: SessionRetention }>({
    needed: false,
  });
  const wasAppNativeFsRef = useRef(false);

  useEffect(() => {
    const onFsChange = () => {
      if (document.fullscreenElement === document.documentElement) {
        wasAppNativeFsRef.current = true;
        setIsAppFullscreen(true);
      } else if (wasAppNativeFsRef.current && !document.fullscreenElement) {
        wasAppNativeFsRef.current = false;
        setIsAppFullscreen(false);
      }
    };
    document.addEventListener('fullscreenchange', onFsChange);
    return () => document.removeEventListener('fullscreenchange', onFsChange);
  }, []);

  const toggleAppFullscreen = useCallback(() => {
    setIsAppFullscreen((prev) => {
      const next = !prev;
      if (next) {
        if (
          !document.fullscreenElement &&
          document.documentElement.requestFullscreen
        ) {
          document.documentElement.requestFullscreen().catch(() => {
            wasAppNativeFsRef.current = false;
          });
        }
      } else if (document.fullscreenElement === document.documentElement) {
        wasAppNativeFsRef.current = false;
        document.exitFullscreen().catch(() => {});
      }
      return next;
    });
  }, []);

  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.defaultPrevented) return;
      if (e.key === 'F11') {
        e.preventDefault();
        toggleAppFullscreen();
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [toggleAppFullscreen]);

  useEffect(() => {
    setMountedSections((prev) => {
      if (prev.has(activeSection)) return prev;
      const next = new Set(prev);
      next.add(activeSection);
      return next;
    });
  }, [activeSection]);

  useEffect(() => {
    return scheduleIdleSectionPreload();
  }, []);

  useEffect(() => {
    if (!sessionHydrated) return;
    saveNavigationState(activeSection, activeTool);
  }, [activeSection, activeTool, sessionHydrated]);

  useEffect(() => {
    if (pendingEditorRequest || restoredEditorDraft || restoredEditorTabs.length > 0) {
      setMountedSections((prev) => {
        if (prev.has('editor')) return prev;
        const next = new Set(prev);
        next.add('editor');
        return next;
      });
    }
  }, [pendingEditorRequest, restoredEditorDraft, restoredEditorTabs]);

  const activeItem = queue.find((item) => item.id === activeId) ?? queue[0] ?? null;
  const compressingItem = queue.find((item) => item.status === 'compressing') ?? null;
  const isCompressingAny = Boolean(compressingItem);
  const targetValidation = validateTargetSize(settings.targetValue, settings.targetUnit);
  const targetLabel = formatTargetLabel(settings.targetValue, settings.targetUnit);
  const compareSourceItem = useMemo(
    () =>
      (activeId ? queue.find((item) => item.id === activeId && item.result) : null) ??
      queue.find((item) => Boolean(item.result)) ??
      null,
    [activeId, queue]
  );
  const workspaceComparePair = useMemo(
    () => buildRealComparePairFromQueueItem(compareSourceItem),
    [compareSourceItem]
  );

  // Hydrate saved browser-local session on initial mount
  useEffect(() => {
    let cancelled = false;
    void loadSessionSnapshot()
      .then((snapshot) => {
        if (cancelled) return;
        if (snapshot) {
          setSessionRetention(snapshot.retention);
          setSessionMeta({
            retention: snapshot.retention,
            savedAt: snapshot.savedAt,
            expiresAt: snapshot.expiresAt,
          });
          if (snapshot.settings) {
            setSettings({ ...DEFAULT_SETTINGS, ...snapshot.settings });
          }
          if (snapshot.activeTool) setActiveTool(snapshot.activeTool);
          setQueue(Array.isArray(snapshot.queue) ? snapshot.queue : []);
          setFolders(Array.isArray(snapshot.folders) ? snapshot.folders : []);
          setFileHistories(snapshot.fileHistories ?? {});
          setActiveId(snapshot.activeId ?? snapshot.queue?.[0]?.id ?? null);
          if (snapshot.editorDraft) {
            setRestoredEditorDraft(snapshot.editorDraft);
            setEditorDraft(snapshot.editorDraft);
          }
          if (snapshot.openTabs && snapshot.openTabs.length > 0) {
            setRestoredEditorTabs(snapshot.openTabs);
            setEditorTabs(snapshot.openTabs);
            setRestoredActiveTabFileKey(snapshot.activeTabFileKey ?? null);
            setActiveTabFileKey(snapshot.activeTabFileKey ?? null);
          }
          const params = new URLSearchParams(window.location.search);
          if (params.get('view') !== 'workspace' && snapshot.activeSection) {
            const rawSection = String(snapshot.activeSection);
            const validSections: ActiveNavSection[] = [
              'product',
              'workspace',
              'images',
              'editor',
              'tools',
              'queue',
              'guide',
            ];
            if (rawSection === 'presets') {
              setActiveSection('workspace');
            } else if (validSections.includes(rawSection as ActiveNavSection)) {
              setActiveSection(rawSection as ActiveNavSection);
            } else {
              setActiveSection('product');
            }
          }
        } else {
          const meta = getSavedSessionMeta();
          if (meta) {
            setSessionRetention(meta.retention);
            setSessionMeta(meta);
          }
        }
      })
      .finally(() => {
        if (!cancelled) setSessionHydrated(true);
      });
    return () => {
      cancelled = true;
    };
  }, []);

  const persistSessionNow = useCallback(
    async (retentionOverride?: SessionRetention) => {
      if (saveInFlightRef.current) {
        pendingSaveAfterRef.current = { needed: true, retention: retentionOverride };
        return;
      }
      saveInFlightRef.current = true;
      const targetRetention = retentionOverride ?? sessionRetention;
      setIsSavingSession(true);
      try {
        const meta = await saveSessionSnapshot({
          retention: targetRetention,
          settings,
          activeSection,
          activeTool,
          activeId,
          queue,
          folders,
          editorDraft,
          openTabs: editorTabs,
          activeTabFileKey,
          fileHistories,
        });
        setSessionMeta(meta);
      } finally {
        saveInFlightRef.current = false;
        setIsSavingSession(false);
        if (pendingSaveAfterRef.current.needed) {
          const nextRetention = pendingSaveAfterRef.current.retention;
          pendingSaveAfterRef.current = { needed: false };
          void persistSessionNow(nextRetention);
        }
      }
    },
    [
      activeId,
      activeSection,
      activeTabFileKey,
      activeTool,
      editorDraft,
      editorTabs,
      fileHistories,
      folders,
      queue,
      sessionRetention,
      settings,
    ]
  );

  // Debounced auto-save whenever open files, folders, edits, file histories, or settings change
  useEffect(() => {
    if (!sessionHydrated || isCompressingAny) return;
    if (sessionRetention === 'off') return;
    if (saveTimerRef.current) {
      window.clearTimeout(saveTimerRef.current);
    }
    saveTimerRef.current = window.setTimeout(() => {
      void persistSessionNow();
    }, 1200);
    return () => {
      if (saveTimerRef.current) {
        window.clearTimeout(saveTimerRef.current);
        saveTimerRef.current = null;
      }
    };
  }, [
    activeId,
    activeTabFileKey,
    editorDraft,
    editorTabs,
    fileHistories,
    folders,
    isCompressingAny,
    persistSessionNow,
    queue,
    sessionHydrated,
    sessionRetention,
    settings,
  ]);

  // Flush pending autosave immediately when the user switches away from the browser tab or closes the page
  useEffect(() => {
    if (!sessionHydrated || sessionRetention === 'off' || isCompressingAny) return;
    const flushNow = () => {
      if (saveTimerRef.current) {
        window.clearTimeout(saveTimerRef.current);
        saveTimerRef.current = null;
      }
      void persistSessionNow();
    };
    const onVisibility = () => {
      if (document.visibilityState === 'hidden') flushNow();
    };
    window.addEventListener('pagehide', flushNow);
    document.addEventListener('visibilitychange', onVisibility);
    return () => {
      window.removeEventListener('pagehide', flushNow);
      document.removeEventListener('visibilitychange', onVisibility);
    };
  }, [isCompressingAny, persistSessionNow, sessionHydrated, sessionRetention]);

  const handleEditorTabsChange = useCallback(
    (tabs: PersistedEditorDraft[], activeKey: string | null) => {
      setEditorTabs(tabs);
      setActiveTabFileKey(activeKey);
    },
    []
  );

  const handleFileHistoryChange = useCallback((record: FileEditHistoryRecord) => {
    setFileHistories((prev) => ({
      ...prev,
      [record.fileKey]: record,
    }));
    if (record.commits.length > 1) {
      const now = Date.now();
      setQueue((prev) =>
        prev.map((q) => {
          const qKey = q.fileKey ?? computeFileKey(q.name, q.originalBytes);
          if (qKey !== record.fileKey) return q;
          return {
            ...q,
            fileKey: qKey,
            lastEditedAt: now,
            lastModifiedAt: now,
            lastActionLabel: 'Edited in PDF Editor',
          };
        })
      );
    }
  }, []);

  const handleChangeSessionRetention = useCallback(
    (nextRetention: SessionRetention) => {
      setSessionRetention(nextRetention);
      void persistSessionNow(nextRetention);
    },
    [persistSessionNow]
  );

  const handleDeleteAllLocalData = useCallback(async () => {
    if (saveTimerRef.current) {
      window.clearTimeout(saveTimerRef.current);
      saveTimerRef.current = null;
    }
    await deleteAllLocalBrowserData();
    setQueue([]);
    setFolders([]);
    setFileHistories({});
    setActiveId(null);
    setSettings(DEFAULT_SETTINGS);
    setEditorDraft(null);
    setRestoredEditorDraft(null);
    setEditorTabs([]);
    setRestoredEditorTabs([]);
    setActiveTabFileKey(null);
    setRestoredActiveTabFileKey(null);
    setPendingEditorRequest(null);
    setSessionMeta(null);
    setUploadNotice(null);
    setHandoffNotice(null);
    setSessionResetNonce((n) => n + 1);
  }, []);

  // Sync live progress percentage to the browser tab title so users stay informed even in background tabs
  useEffect(() => {
    if (compressingItem) {
      const pct = Math.max(
        4,
        clampProgressPercent(
          compressingItem.progressState?.ratio ?? compressingItem.progressRatio ?? 0.06
        )
      );
      document.title = `${pct}% · Compressing… — PressDocumentFit`;
    } else {
      document.title = BASE_DOC_TITLE;
    }
    return () => {
      document.title = BASE_DOC_TITLE;
    };
  }, [compressingItem]);

  const openSingleFilePicker = useCallback((targetFolderId?: string | null) => {
    uploadTargetFolderIdRef.current = targetFolderId ?? null;
    singleFileInputRef.current?.click();
  }, []);

  const openBulkFilePicker = useCallback((targetFolderId?: string | null) => {
    uploadTargetFolderIdRef.current = targetFolderId ?? null;
    bulkFileInputRef.current?.click();
  }, []);

  const ingestPdfBuffer = useCallback(
    async (
      name: string,
      bytes: Uint8Array,
      onProgress?: (message: string, ratio: number) => void,
      folderId: string | null = null,
      actionLabel = 'Uploaded'
    ) => {
      const { inspectPdfBytes } = await loadPdfEngineModule();
      const inspected = await inspectPdfBytes(bytes, onProgress);
      const id = `${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;
      const now = Date.now();
      const newItem: PdfQueueItem = {
        id,
        fileKey: computeFileKey(name, bytes),
        name,
        originalBytes: bytes,
        originalSize: bytes.byteLength,
        pageCount: inspected.pageCount,
        hasNativeText: inspected.hasNativeText,
        pageDimensions: inspected.pageDimensions,
        originalPageDataUrls: inspected.originalPageDataUrls,
        status: 'ready',
        folderId,
        addedAt: now,
        lastModifiedAt: now,
        lastActionLabel: actionLabel,
      };
      return newItem;
    },
    []
  );

  const handleFilesSelected = useCallback(
    async (
      incoming: FileList | File[],
      options?: { stayOnCurrentSection?: boolean; targetFolderId?: string | null }
    ) => {
      const files = Array.from(incoming);
      if (files.length === 0) return;

      const stayHere = Boolean(options?.stayOnCurrentSection);
      const targetFolderId = options?.targetFolderId ?? null;
      setIsLoadingFiles(true);
      if (!stayHere) {
        setActiveSection((prev) => (prev === 'queue' ? 'queue' : 'workspace'));
      }
      setLoadProgress({ message: `Reading ${files[0].name}…`, ratio: 0.08 });
      setUploadNotice(null);

      let firstAddedId: string | null = null;
      const rejected: string[] = [];

      for (let i = 0; i < files.length; i++) {
        const file = files[i];
        const looksLikePdf =
          file.type === 'application/pdf' || file.name.toLowerCase().endsWith('.pdf');
        if (!looksLikePdf) {
          rejected.push(`${file.name} (not a PDF)`);
          continue;
        }
        if (file.size > MAX_UPLOAD_FILE_BYTES) {
          rejected.push(`${file.name} (exceeds 150 MB browser limit)`);
          continue;
        }
        try {
          const buffer = await file.arrayBuffer();
          const bytes = new Uint8Array(buffer);
          const item = await ingestPdfBuffer(
            file.name,
            bytes,
            (msg, ratio) => {
              const overallRatio = (i + ratio) / files.length;
              const prefix = files.length > 1 ? `(${i + 1}/${files.length}) ` : '';
              setLoadProgress({
                message: `${prefix}${file.name} · ${msg}`,
                ratio: overallRatio,
              });
            },
            targetFolderId,
            'Uploaded'
          );
          // Stream each file directly into the UI list as soon as it finishes parsing
          setQueue((prev) => [...prev, item]);
          if (firstAddedId === null) {
            firstAddedId = item.id;
            setActiveId(item.id);
            if (!stayHere) {
              setActiveSection((prev) => (prev === 'queue' ? 'queue' : 'workspace'));
            }
          }
        } catch {
          rejected.push(`${file.name} (could not be parsed as a valid PDF)`);
        }
      }

      if (rejected.length > 0) {
        setUploadNotice(`Skipped ${rejected.join(', ')}.`);
      }

      setIsLoadingFiles(false);
      setLoadProgress(null);
    },
    [ingestPdfBuffer]
  );

  const handleAddSessionFiles = useCallback(
    (incoming: FileList | File[]) => {
      void handleFilesSelected(incoming, { stayOnCurrentSection: true });
    },
    [handleFilesSelected]
  );

  const handleOpenInEditor = useCallback((item: PdfQueueItem) => {
    setPendingEditorRequest({
      filename: item.name,
      bytes: item.originalBytes,
      mode: 'pdf-canvas',
      nonce: Date.now(),
    });
    setActiveSection('editor');
  }, []);

  // Folder & File Organization Handlers
  const handleCreateFolder = useCallback((name: string) => {
    const trimmed = name.trim();
    const id = `fld-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`;
    const now = Date.now();
    const newFolder: WorkspaceFolder = {
      id,
      name: trimmed || 'Untitled Folder',
      createdAt: now,
      updatedAt: now,
    };
    setFolders((prev) => [...prev, newFolder]);
    return id;
  }, []);

  const handleRenameFolder = useCallback((folderId: string, name: string) => {
    const trimmed = name.trim();
    if (!trimmed) return;
    const now = Date.now();
    setFolders((prev) =>
      prev.map((f) => (f.id === folderId ? { ...f, name: trimmed, updatedAt: now } : f))
    );
  }, []);

  const handleDeleteFolder = useCallback((folderId: string) => {
    setFolders((prev) => prev.filter((f) => f.id !== folderId));
    const now = Date.now();
    setQueue((prev) =>
      prev.map((item) =>
        item.folderId === folderId
          ? { ...item, folderId: null, lastModifiedAt: now, lastActionLabel: 'Folder removed' }
          : item
      )
    );
  }, []);

  const handleMoveItemsToFolder = useCallback(
    (itemIds: string[], folderId: string | null) => {
      const idSet = new Set(itemIds);
      const now = Date.now();
      setQueue((prev) =>
        prev.map((item) =>
          idSet.has(item.id)
            ? {
                ...item,
                folderId,
                lastModifiedAt: now,
                lastActionLabel: folderId ? 'Moved to folder' : 'Moved to Unfiled',
              }
            : item
        )
      );
    },
    []
  );

  const handleRenameItem = useCallback((itemId: string, name: string) => {
    const trimmed = name.trim();
    if (!trimmed) return;
    const now = Date.now();
    setQueue((prev) =>
      prev.map((item) =>
        item.id === itemId
          ? { ...item, name: trimmed, lastModifiedAt: now, lastActionLabel: 'Renamed' }
          : item
      )
    );
  }, []);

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
        const { compressPdfToTargetSize } = await loadPdfEngineModule();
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

        const doneAt = Date.now();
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
                  lastCompressedAt: doneAt,
                  lastModifiedAt: doneAt,
                  lastActionLabel: 'Compressed',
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

  const handleCompressSelected = useCallback(
    async (itemIds: string[]) => {
      if (!targetValidation.valid || isCompressingAny || itemIds.length === 0) return;
      const idSet = new Set(itemIds);
      const targets = queue.filter((q) => idSet.has(q.id));
      for (const item of targets) {
        await compressItemById(item, settings);
      }
    },
    [compressItemById, isCompressingAny, queue, settings, targetValidation.valid]
  );

  const handleDownloadItem = useCallback((item: PdfQueueItem) => {
    if (!item.result) return;
    const filename = buildOutputFilename(item.name, item.result.targetBytes);
    triggerBlobDownload(item.result.pdfBytes, filename);
  }, []);

  const handleDownloadOriginalItem = useCallback((item: PdfQueueItem) => {
    triggerBlobDownload(item.originalBytes, item.name);
  }, []);

  const handleDownloadAll = useCallback(() => {
    const doneItems = queue.filter((item) => item.result);
    doneItems.forEach((item, idx) => {
      window.setTimeout(() => {
        handleDownloadItem(item);
      }, idx * 200);
    });
  }, [handleDownloadItem, queue]);

  const handleRestoreOriginalItem = useCallback((id: string) => {
    const now = Date.now();
    setQueue((prev) =>
      prev.map((item) =>
        item.id === id
          ? {
              ...item,
              status: 'ready',
              result: undefined,
              errorMessage: undefined,
              progressMessage: undefined,
              progressRatio: undefined,
              progressState: undefined,
              lastModifiedAt: now,
              lastActionLabel: 'Restored original',
            }
          : item
      )
    );
  }, []);

  const handleRestoreOriginalItems = useCallback((itemIds: string[]) => {
    const idSet = new Set(itemIds);
    const now = Date.now();
    setQueue((prev) =>
      prev.map((item) =>
        idSet.has(item.id)
          ? {
              ...item,
              status: 'ready',
              result: undefined,
              errorMessage: undefined,
              progressMessage: undefined,
              progressRatio: undefined,
              progressState: undefined,
              lastModifiedAt: now,
              lastActionLabel: 'Restored original',
            }
          : item
      )
    );
  }, []);

  const handleRemoveItem = useCallback((id: string) => {
    setQueue((prev) => {
      const next = prev.filter((item) => item.id !== id);
      setActiveId((currentActive) =>
        currentActive === id ? next[0]?.id ?? null : currentActive
      );
      return next;
    });
  }, []);

  const handleRemoveItems = useCallback((itemIds: string[]) => {
    const idSet = new Set(itemIds);
    setQueue((prev) => {
      const next = prev.filter((item) => !idSet.has(item.id));
      setActiveId((currentActive) =>
        currentActive && idSet.has(currentActive) ? next[0]?.id ?? null : currentActive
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

  const handleLaunchWithSettings = useCallback((next: CompressionSettings) => {
    setSettings(next);
    setActiveSection('workspace');
  }, []);

  const handleOpenTool = useCallback((tool: PdfToolId) => {
    setActiveTool(tool);
    setActiveSection('tools');
  }, []);

  const handleSendPdfToCompressor = useCallback(
    async (filename: string, bytes: Uint8Array) => {
      setIsLoadingFiles(true);
      setUploadNotice(null);
      setLoadProgress({ message: `Loading ${filename} into Compressor…`, ratio: 0.15 });
      setActiveSection('workspace');
      try {
        const item = await ingestPdfBuffer(
          filename,
          bytes,
          (msg, ratio) => {
            setLoadProgress({ message: `${filename} · ${msg}`, ratio });
          },
          null,
          'Sent from PDF Editor'
        );
        setQueue((prev) => [...prev, item]);
        setActiveId(item.id);
        setHandoffNotice(
          `Loaded "${filename}" (${formatBytes(bytes.byteLength)}, ${item.pageCount} ${
            item.pageCount === 1 ? 'page' : 'pages'
          }) — select your KB target and click Compress.`
        );
      } catch {
        setUploadNotice(`Could not load "${filename}" into the Compressor.`);
      } finally {
        setIsLoadingFiles(false);
        setLoadProgress(null);
      }
    },
    [ingestPdfBuffer]
  );

  const handleSavePdfToSession = useCallback(
    async (filename: string, bytes: Uint8Array) => {
      try {
        const item = await ingestPdfBuffer(filename, bytes, undefined, null, 'Saved from PDF Editor');
        setQueue((prev) => [...prev, item]);
        setActiveId(item.id);
      } catch {
        setUploadNotice(`Could not save "${filename}" to Files.`);
      }
    },
    [ingestPdfBuffer]
  );

  const handleInspectFromQueue = useCallback((id: string) => {
    setActiveId(id);
    setActiveSection('workspace');
  }, []);

  const canCompressActive = Boolean(activeItem) && targetValidation.valid && !isCompressingAny;
  const loadPct = Math.max(8, clampProgressPercent(loadProgress?.ratio ?? 0.25));

  return (
    <div className="flex min-h-screen flex-col bg-[#F5F5F7] text-[#111827]">
      {/* Hidden global file inputs (Single PDF + Bulk Multiple PDFs) */}
      <input
        ref={singleFileInputRef}
        type="file"
        accept="application/pdf,.pdf"
        className="sr-only"
        aria-label="Upload a single PDF file"
        onChange={(e) => {
          const targetFolderId = uploadTargetFolderIdRef.current;
          uploadTargetFolderIdRef.current = null;
          if (e.target.files) {
            void handleFilesSelected(e.target.files, {
              stayOnCurrentSection: activeSection === 'queue',
              targetFolderId,
            });
          }
          e.target.value = '';
        }}
      />
      <input
        ref={bulkFileInputRef}
        type="file"
        accept="application/pdf,.pdf"
        multiple
        className="sr-only"
        aria-label="Bulk upload multiple PDF files"
        onChange={(e) => {
          const targetFolderId = uploadTargetFolderIdRef.current;
          uploadTargetFolderIdRef.current = null;
          if (e.target.files) {
            void handleFilesSelected(e.target.files, {
              stayOnCurrentSection: activeSection === 'queue',
              targetFolderId,
            });
          }
          e.target.value = '';
        }}
      />

      <TopBar
        activeSection={activeSection}
        onSelectSection={setActiveSection}
        queueCount={queue.length}
        onAddPdfClick={() => openBulkFilePicker(null)}
        isFullscreen={isAppFullscreen}
        onToggleFullscreen={toggleAppFullscreen}
      />

      <main
        className={`mx-auto w-full flex-1 px-3 py-4 sm:px-6 sm:py-6 lg:px-8 ${
          isAppFullscreen ? 'max-w-none' : 'max-w-[1440px]'
        }`}
      >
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

        {/* Global loading progress banner while streaming PDFs across any tab */}
        {isLoadingFiles && (activeItem || activeSection !== 'workspace') && (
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

        {handoffNotice && activeSection === 'workspace' && (
          <div
            role="status"
            data-testid="compressor-handoff-banner"
            className="mb-5 flex items-center justify-between gap-3 rounded-lg border border-[#BFDBFE] bg-[#EFF6FF] px-4 py-3 text-xs font-medium text-[#1E3A8A]"
          >
            <span>{handoffNotice}</span>
            <button
              type="button"
              onClick={() => setHandoffNotice(null)}
              aria-label="Dismiss handoff notice"
              className="rounded p-1 hover:bg-blue-100"
            >
              <X className="h-3.5 w-3.5" aria-hidden="true" />
            </button>
          </div>
        )}

        {mountedSections.has('product') && (
          <div
            className={activeSection === 'product' ? '' : 'hidden'}
            aria-hidden={activeSection !== 'product'}
          >
            <ProductView
              isActive={activeSection === 'product'}
              onOpenWorkspace={() => setActiveSection('workspace')}
              onOpenEditor={() => setActiveSection('editor')}
              onOpenGuide={() => setActiveSection('guide')}
              onApplyPreset={handleApplyPreset}
              onLaunchWithSettings={handleLaunchWithSettings}
              onOpenTool={handleOpenTool}
              workspaceComparePair={workspaceComparePair}
            />
          </div>
        )}

        {/* Mount Image Compressor on first visit, then keep mounted across tab switches */}
        {mountedSections.has('images') && (
          <div
            className={activeSection === 'images' ? '' : 'hidden'}
            aria-hidden={activeSection !== 'images'}
          >
            <Suspense fallback={<SectionLoadingFallback label="Loading Image Compressor…" />}>
              <ImageCompressorView />
            </Suspense>
          </div>
        )}

        {/* Mount PDF Editor on first use, then keep mounted across tab switches so open documents & edits stay intact */}
        {mountedSections.has('editor') && (
          <div
            className={activeSection === 'editor' ? '' : 'hidden'}
            aria-hidden={activeSection !== 'editor'}
          >
            <Suspense fallback={<SectionLoadingFallback label="Loading PDF Editor Studio…" />}>
              <PdfEditorStudioView
                isActive={activeSection === 'editor'}
                sessionQueue={queue}
                externalOpenRequest={pendingEditorRequest}
                restoredDraft={restoredEditorDraft}
                restoredTabs={restoredEditorTabs}
                restoredActiveTabFileKey={restoredActiveTabFileKey}
                savedFileHistories={fileHistories}
                sessionResetNonce={sessionResetNonce}
                sessionRetention={sessionRetention}
                sessionMeta={sessionMeta}
                isSavingSession={isSavingSession}
                onEditorStateChange={setEditorDraft}
                onEditorTabsChange={handleEditorTabsChange}
                onFileHistoryChange={handleFileHistoryChange}
                onEnableAutosave={() => handleChangeSessionRetention('1d')}
                onFlushAutosaveNow={() => void persistSessionNow()}
                onSendPdfToCompressor={handleSendPdfToCompressor}
                onSavePdfToSession={handleSavePdfToSession}
              />
            </Suspense>
          </div>
        )}

        {/* Mount PDF Tools on first visit, then keep mounted across tab switches */}
        {mountedSections.has('tools') && (
          <div
            className={activeSection === 'tools' ? '' : 'hidden'}
            aria-hidden={activeSection !== 'tools'}
          >
            <Suspense fallback={<SectionLoadingFallback label="Loading PDF Toolkit…" />}>
              <PdfToolsHubView
                activeTool={activeTool}
                onSelectTool={setActiveTool}
                sessionQueue={queue}
                onAddSessionFiles={handleAddSessionFiles}
                isLoadingSessionFiles={isLoadingFiles}
                onSendPdfToCompressor={handleSendPdfToCompressor}
                onOpenCompressor={() => setActiveSection('workspace')}
                onOpenEditor={() => setActiveSection('editor')}
              />
            </Suspense>
          </div>
        )}

        {/* Keep Compressor Workspace mounted across tab switches so preview state stays intact */}
        <div
          className={
            activeSection === 'workspace'
              ? 'grid grid-cols-1 gap-4 lg:grid-cols-[344px_minmax(0,1fr)] lg:gap-6'
              : 'hidden'
          }
          aria-hidden={activeSection !== 'workspace'}
        >
          {/* Sticky Top Mobile Compress Bar (< lg) */}
          <div className="mac-card sticky top-[calc(var(--app-header-h,93px)+4px)] z-20 flex flex-col gap-2 p-2.5 lg:hidden">
            <div className="flex items-center justify-between gap-2">
              <div
                role="group"
                aria-label="Quick mobile target size"
                className="mac-segmented grid flex-1 grid-cols-3 gap-0.5 rounded-xl p-0.5"
              >
                {(
                  [
                    { label: '100 KB', value: '100', unit: 'KB' },
                    { label: '200 KB', value: '200', unit: 'KB' },
                    { label: '500 KB', value: '500', unit: 'KB' },
                  ] as const
                ).map((preset) => {
                  const selected =
                    settings.targetValue.trim() === preset.value &&
                    settings.targetUnit === preset.unit;
                  return (
                    <button
                      key={preset.label}
                      type="button"
                      onClick={() =>
                        setSettings((prev) => ({
                          ...prev,
                          targetValue: preset.value,
                          targetUnit: preset.unit,
                        }))
                      }
                      className={`min-h-[32px] rounded-lg px-1.5 py-1 font-mono text-[11px] font-medium transition-all duration-150 active:scale-[0.98] whitespace-nowrap ${
                        selected
                          ? 'mac-segmented-pill-active font-semibold text-[#1D4ED8]'
                          : 'text-[#4B5563]'
                      }`}
                    >
                      {preset.label}
                    </button>
                  );
                })}
              </div>
              <button
                type="button"
                aria-expanded={showMobileCompressSettings}
                onClick={() => setShowMobileCompressSettings((v) => !v)}
                className={`inline-flex min-h-[34px] shrink-0 items-center gap-1 rounded-xl border px-2.5 py-1 text-xs font-medium transition-all duration-150 active:scale-[0.98] whitespace-nowrap ${
                  showMobileCompressSettings
                    ? 'border-[#1D4ED8]/40 bg-[#EFF6FF] text-[#1D4ED8]'
                    : 'border-black/[0.08] bg-white text-[#374151]'
                }`}
              >
                <SlidersHorizontal className="h-3.5 w-3.5" aria-hidden="true" />
                <span>Settings</span>
                <ChevronDown
                  className={`h-3 w-3 transition-transform ${
                    showMobileCompressSettings ? 'rotate-180' : ''
                  }`}
                  aria-hidden="true"
                />
              </button>
            </div>

            {activeItem && (
              <div className="flex items-center gap-2">
                <button
                  type="button"
                  onClick={() => {
                    setShowMobileCompressSettings(false);
                    void handleCompressActive();
                  }}
                  disabled={!canCompressActive}
                  className="inline-flex min-h-[36px] flex-1 items-center justify-center gap-1.5 rounded-xl bg-[#1D4ED8] px-3.5 py-1.5 text-xs font-semibold text-white shadow-[0_1px_2px_rgba(29,78,216,0.28)] transition-all duration-150 hover:bg-[#1E40AF] active:scale-[0.98] disabled:cursor-not-allowed disabled:bg-[#94A3B8] whitespace-nowrap"
                >
                  {activeItem.status === 'compressing' ? (
                    <>
                      <Loader2 className="h-3.5 w-3.5 animate-spin" aria-hidden="true" />
                      <span>Compressing…</span>
                    </>
                  ) : (
                    <span>
                      {activeItem.result ? `Re-compress ≤ ${targetLabel}` : `Compress ≤ ${targetLabel}`}
                    </span>
                  )}
                </button>
                {activeItem.result && activeItem.status !== 'compressing' && (
                  <button
                    type="button"
                    onClick={() => handleDownloadItem(activeItem)}
                    className="inline-flex min-h-[36px] shrink-0 items-center justify-center gap-1.5 rounded-xl bg-[#111827] px-3.5 py-1.5 text-xs font-semibold text-white transition-all duration-150 hover:bg-[#1F2937] active:scale-[0.98] whitespace-nowrap"
                  >
                    <Download className="h-3.5 w-3.5" aria-hidden="true" />
                    <span>Save</span>
                  </button>
                )}
              </div>
            )}
          </div>

          <div
            className={
              showMobileCompressSettings
                ? 'fixed inset-0 z-50 flex items-center justify-center bg-black/35 p-3 backdrop-blur-[1px] lg:static lg:inset-auto lg:z-auto lg:order-1 lg:block lg:bg-transparent lg:p-0 lg:backdrop-blur-none'
                : 'hidden lg:order-1 lg:block'
            }
            onClick={(e) => {
              if (e.target === e.currentTarget) {
                setShowMobileCompressSettings(false);
              }
            }}
          >
            <div className="max-h-[calc(100dvh-24px)] w-full max-w-md overflow-y-auto overscroll-contain rounded-2xl shadow-xl lg:max-h-none lg:max-w-none lg:overflow-visible lg:shadow-none">
              <ControlRail
                settings={settings}
                onChangeSettings={setSettings}
                activeItem={activeItem}
                queueCount={queue.length}
                isCompressingAny={isCompressingAny}
                onCompressActive={() => {
                  setShowMobileCompressSettings(false);
                  handleCompressActive();
                }}
                onCompressAll={() => {
                  setShowMobileCompressSettings(false);
                  void handleCompressAll();
                }}
                onCloseMobile={() => setShowMobileCompressSettings(false)}
              />
            </div>
          </div>

          <div className="order-1 min-w-0 space-y-3.5 sm:space-y-4 lg:order-2">
            {/* Compact file selector strip + Single/Bulk Add + Cross-Tool shortcuts when files are loaded */}
            {queue.length > 0 && (
              <div className="mac-card flex flex-col gap-2 p-2 sm:flex-row sm:flex-wrap sm:items-center sm:justify-between">
                <div
                  role="tablist"
                  aria-label="Loaded PDF files"
                  className="flex min-w-0 flex-1 items-center gap-1.5 overflow-x-auto"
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
                        className={`flex min-h-[34px] max-w-[220px] items-center gap-2 rounded-lg px-2.5 py-1.5 text-xs font-medium transition-colors whitespace-nowrap shrink-0 sm:max-w-[240px] sm:px-3 focus-visible:outline-2 focus-visible:outline-[#1D4ED8] ${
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
                <div className="grid grid-cols-3 gap-1.5 sm:flex sm:flex-wrap sm:items-center sm:shrink-0">
                  <button
                    type="button"
                    onClick={() => openSingleFilePicker(null)}
                    disabled={isCompressingAny}
                    className="inline-flex min-h-[32px] items-center justify-center gap-1 rounded-lg border border-[#E4E7EC] px-2 py-1 text-xs font-medium text-[#374151] hover:bg-[#F7F8FA] disabled:opacity-45 whitespace-nowrap sm:px-2.5"
                  >
                    <FileUp className="h-3.5 w-3.5 text-[#6B7280]" aria-hidden="true" />
                    <span>+ Single</span>
                  </button>
                  <button
                    type="button"
                    onClick={() => openBulkFilePicker(null)}
                    disabled={isCompressingAny}
                    className="inline-flex min-h-[32px] items-center justify-center gap-1 rounded-lg border border-[#E4E7EC] px-2 py-1 text-xs font-medium text-[#374151] hover:border-[#1D4ED8] hover:text-[#1D4ED8] disabled:opacity-45 whitespace-nowrap sm:px-2.5"
                  >
                    <Files className="h-3.5 w-3.5 text-[#1D4ED8]" aria-hidden="true" />
                    <span>+ Bulk</span>
                  </button>
                  {activeItem && (
                    <button
                      type="button"
                      onClick={() => handleOpenInEditor(activeItem)}
                      className="inline-flex min-h-[32px] items-center justify-center gap-1 rounded-lg border border-[#BFDBFE] bg-[#EFF6FF] px-2 py-1 text-xs font-semibold text-[#1D4ED8] hover:bg-[#DBEAFE] whitespace-nowrap sm:px-2.5"
                    >
                      <FilePenLine className="h-3.5 w-3.5" aria-hidden="true" />
                      <span>Edit PDF</span>
                    </button>
                  )}
                  <button
                    type="button"
                    onClick={() => setActiveSection('tools')}
                    className="hidden sm:inline-flex min-h-[32px] items-center gap-1 rounded-lg border border-[#E4E7EC] px-2.5 py-1 text-xs font-medium text-[#374151] hover:bg-[#F7F8FA] whitespace-nowrap shrink-0"
                  >
                    <Wrench className="h-3.5 w-3.5 text-[#6B7280]" aria-hidden="true" />
                    <span>Tools</span>
                  </button>
                  <button
                    type="button"
                    onClick={() => setActiveSection('queue')}
                    className="hidden sm:inline-flex min-h-[32px] items-center rounded-lg border border-[#E4E7EC] px-2.5 py-1 text-xs font-medium text-[#374151] hover:bg-[#F7F8FA] whitespace-nowrap shrink-0"
                  >
                    Files ({queue.length})
                  </button>
                </div>
              </div>
            )}

            {activeItem ? (
              <Suspense fallback={<SectionLoadingFallback label="Loading comparison inspector…" />}>
                <CompareInspector
                  key={activeItem.id}
                  item={activeItem}
                  settings={settings}
                  targetLabel={targetLabel}
                  canCompress={canCompressActive}
                  onCompressActive={handleCompressActive}
                  onDownload={handleDownloadItem}
                  onRestoreOriginal={handleRestoreOriginalItem}
                  onRemove={handleRemoveItem}
                  onRecompressCrispBw={handleRecompressCrispBw}
                />
              </Suspense>
            ) : (
              <DropEmptyState
                onFilesSelected={handleFilesSelected}
                isLoadingFiles={isLoadingFiles}
                loadProgress={loadProgress}
                onSingleUploadClick={() => openSingleFilePicker(null)}
                onBulkUploadClick={() => openBulkFilePicker(null)}
                onOpenTool={handleOpenTool}
                onOpenEditor={() => setActiveSection('editor')}
              />
            )}
          </div>
        </div>

        {mountedSections.has('queue') && (
          <div
            className={activeSection === 'queue' ? '' : 'hidden'}
            aria-hidden={activeSection !== 'queue'}
          >
            <Suspense fallback={<SectionLoadingFallback label="Loading file queue…" />}>
              <BatchQueueView
                items={queue}
                folders={folders}
                fileHistories={fileHistories}
                activeId={activeItem?.id ?? null}
                targetLabel={targetLabel}
                canCompressAll={targetValidation.valid && !isCompressingAny && queue.length > 0}
                isCompressingAny={isCompressingAny}
                sessionRetention={sessionRetention}
                sessionMeta={sessionMeta}
                isSavingSession={isSavingSession}
                onChangeSessionRetention={handleChangeSessionRetention}
                onSaveSessionNow={() => void persistSessionNow()}
                onDeleteAllLocalData={handleDeleteAllLocalData}
                onCreateFolder={handleCreateFolder}
                onRenameFolder={handleRenameFolder}
                onDeleteFolder={handleDeleteFolder}
                onMoveItemsToFolder={handleMoveItemsToFolder}
                onRenameItem={handleRenameItem}
                onInspectItem={handleInspectFromQueue}
                onOpenInEditor={handleOpenInEditor}
                onOpenTool={handleOpenTool}
                onCompressAll={handleCompressAll}
                onCompressSelected={handleCompressSelected}
                onRestoreOriginal={handleRestoreOriginalItem}
                onRestoreOriginalItems={handleRestoreOriginalItems}
                onDownloadItem={handleDownloadItem}
                onDownloadOriginalItem={handleDownloadOriginalItem}
                onDownloadAll={handleDownloadAll}
                onRemoveItem={handleRemoveItem}
                onRemoveItems={handleRemoveItems}
                onClearAll={handleClearAll}
                onSingleUploadClick={openSingleFilePicker}
                onBulkUploadClick={openBulkFilePicker}
                onFilesSelected={handleFilesSelected}
              />
            </Suspense>
          </div>
        )}

        {mountedSections.has('guide') && (
          <div
            className={activeSection === 'guide' ? '' : 'hidden'}
            aria-hidden={activeSection !== 'guide'}
          >
            <Suspense fallback={<SectionLoadingFallback label="Loading compression guide…" />}>
              <GuideView onReturnToWorkspace={() => setActiveSection('workspace')} />
            </Suspense>
          </div>
        )}
      </main>

      <footer className="mac-glass hidden border-t border-black/[0.08] md:block lg:sticky lg:bottom-0 lg:z-30">
        <div
          className={`mx-auto flex flex-wrap items-center justify-between gap-2 px-3 py-2 text-xs text-[#6B7280] sm:gap-3 sm:px-6 sm:py-2.5 lg:px-8 ${
            isAppFullscreen ? 'max-w-none' : 'max-w-[1440px]'
          }`}
        >
          <div className="flex flex-wrap items-center gap-x-2.5 gap-y-1">
            <span className="inline-flex items-center gap-1.5 font-display font-semibold text-[#111827]">
              <BrandMark className="h-4 w-4 shrink-0" />
              <span>PressDocumentFit</span>
            </span>
            <span aria-hidden="true">·</span>
            <span className="hidden md:inline">Browser-local PDF workspace</span>
          </div>
          <nav
            aria-label="Bottom navigation"
            className="flex flex-wrap items-center gap-x-4 gap-y-1 sm:gap-x-5"
          >
            <button
              type="button"
              onClick={() => setActiveSection('product')}
              className={
                activeSection === 'product'
                  ? 'font-semibold text-[#1D4ED8]'
                  : 'hover:text-[#111827]'
              }
            >
              Product
            </button>
            <button
              type="button"
              onClick={() => setActiveSection('workspace')}
              className={
                activeSection === 'workspace'
                  ? 'font-semibold text-[#1D4ED8]'
                  : 'hover:text-[#111827]'
              }
            >
              Compress
            </button>
            <button
              type="button"
              onClick={() => setActiveSection('images')}
              onMouseEnter={() => preloadSection('images')}
              onFocus={() => preloadSection('images')}
              className={
                activeSection === 'images'
                  ? 'font-semibold text-[#1D4ED8]'
                  : 'hover:text-[#111827]'
              }
            >
              Images
            </button>
            <button
              type="button"
              onClick={() => setActiveSection('editor')}
              onMouseEnter={() => preloadSection('editor')}
              onFocus={() => preloadSection('editor')}
              className={
                activeSection === 'editor'
                  ? 'font-semibold text-[#1D4ED8]'
                  : 'hover:text-[#111827]'
              }
            >
              PDF Editor
            </button>
            <button
              type="button"
              onClick={() => setActiveSection('tools')}
              onMouseEnter={() => preloadSection('tools')}
              onFocus={() => preloadSection('tools')}
              className={
                activeSection === 'tools'
                  ? 'font-semibold text-[#1D4ED8]'
                  : 'hover:text-[#111827]'
              }
            >
              PDF Tools
            </button>
            <button
              type="button"
              onClick={() => setActiveSection('queue')}
              onMouseEnter={() => preloadSection('queue')}
              onFocus={() => preloadSection('queue')}
              className={
                activeSection === 'queue'
                  ? 'font-semibold text-[#1D4ED8]'
                  : 'hover:text-[#111827]'
              }
            >
              Files ({queue.length})
            </button>
            <button
              type="button"
              onClick={() => setActiveSection('guide')}
              onMouseEnter={() => preloadSection('guide')}
              onFocus={() => preloadSection('guide')}
              className={
                activeSection === 'guide'
                  ? 'font-semibold text-[#1D4ED8]'
                  : 'hover:text-[#111827]'
              }
            >
              How It Fits
            </button>
            <span className="hidden text-[#9CA3AF] xl:inline">·</span>
            <span className="hidden xl:inline">MIT License · 100% browser-local</span>
          </nav>
        </div>
      </footer>
    </div>
  );
}
