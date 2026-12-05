import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import {
  AlignCenter,
  AlignLeft,
  AlignRight,
  ArrowRight,
  Bold,
  Check,
  ChevronLeft,
  ChevronRight,
  Circle,
  Copy,
  CornerDownLeft,
  Eraser,
  Eye,
  EyeOff,
  FileDown,
  FileText,
  FileUp,
  GripVertical,
  Highlighter,
  History,
  ImagePlus,
  Italic,
  ListOrdered,
  Loader2,
  Maximize2,
  Minimize2,
  Minus,
  MoreHorizontal,
  MousePointer2,
  Plus,
  Redo2,
  RotateCcw,
  Scissors,
  Search,
  Shapes,
  Sparkles,
  Square,
  Star,
  Strikethrough,
  Trash2,
  Type,
  Underline as UnderlineIcon,
  Undo2,
  X,
  ZoomIn,
} from 'lucide-react';
import type {
  AddTextAnnotation,
  DetectedPdfMediaItem,
  DetectedPdfTextRun,
  EditorShapeKind,
  FileEditHistoryRecord,
  HighlightAnnotation,
  ImageAnnotation,
  LoadedEditablePdf,
  LoadedEditablePdfPage,
  PdfDetailedSearchMatch,
  PdfFontFamily,
  PdfPageAnnotation,
  ReplaceTextAnnotation,
  ShapeAnnotation,
  WhiteoutAnnotation,
} from '../../types/editor';
import type { PdfQueueItem, SessionRetention } from '../../types/pdf';
import {
  annotationsEqual,
  appendHistoryCommit,
  checkoutHistoryCommit,
  cloneAnnotations,
  computeFileKey,
  createInitialHistoryRecord,
} from '../../utils/editorGitHistory';
import {
  computeEnterListContinuation,
  parseListPrefix,
  suggestNextListLinePrefix,
} from '../../utils/listContinuation';
import {
  isAllowedUploadImageFile,
  MAX_UPLOAD_FILE_BYTES,
} from '../../utils/formatters';
import {
  applyAnnotationsToPdf,
  computeFontFallbackCompensation,
  findDetailedOccurrencesInPdfText,
  measureCssBaselineRatio,
  replaceAllInPdfPages,
  replaceSingleOccurrenceInText,
} from '../../utils/pdfEditorCore';
import {
  buildMatchedFontFamilyStack,
  convertImageFileToPdfBytes,
  cropRegionFromPreviewDataUrl,
  hasFontFaceGlyphCoverage,
  loadPdfForEditing,
  readImageFileAsPdfReadyDataUrl,
  sampleRegionColorsFromPreviewDataUrl,
} from '../../utils/pdfEditorRender';
import { triggerFileDownload } from '../../utils/pdfToolsRender';
import type { PersistedEditorDraft, SessionMeta } from '../../utils/sessionStorage';
import { ToolDropZone, ToolProgressBar, ToolResultBanner } from '../tools/ToolSharedUi';
import { GitHistoryPanel } from './GitHistoryPanel';

type CanvasTool = 'select' | 'add-text' | 'lift' | 'whiteout' | 'highlight' | 'zoom-area';
const ZOOM_LEVELS: ReadonlyArray<number> = [50, 75, 100, 125, 150, 200, 250, 300];

let fontMeasureCanvas: HTMLCanvasElement | null = null;
function measureTextWidthPx(text: string, fontCss: string): number {
  if (typeof document === 'undefined' || !text) return 0;
  if (!fontMeasureCanvas) {
    fontMeasureCanvas = document.createElement('canvas');
  }
  const ctx = fontMeasureCanvas.getContext('2d');
  if (!ctx) return 0;
  ctx.font = fontCss;
  return ctx.measureText(text).width;
}

const TEXT_COLORS = ['#000000', '#111827', '#1D4ED8', '#B91C1C', '#15803D', '#4B5563', '#FFFFFF'];
const SHAPE_COLORS = ['#1D4ED8', '#111827', '#B91C1C', '#15803D', '#D97706', '#6D28D9'];
const WHITEOUT_COLORS = [
  { label: 'White', hex: '#FFFFFF' },
  { label: 'Paper', hex: '#FAFAF8' },
  { label: 'Gray', hex: '#F3F4F6' },
];
const HIGHLIGHT_SWATCHES = [
  { label: 'Yellow', hex: '#FDE047' },
  { label: 'Mint', hex: '#86EFAC' },
  { label: 'Sky', hex: '#7DD3FC' },
  { label: 'Rose', hex: '#FDA4AF' },
];

const SHAPE_OPTIONS: Array<{ kind: EditorShapeKind; label: string }> = [
  { kind: 'rect', label: 'Rectangle' },
  { kind: 'circle', label: 'Circle' },
  { kind: 'line', label: 'Line' },
  { kind: 'arrow', label: 'Arrow' },
  { kind: 'check', label: 'Checkmark' },
  { kind: 'cross', label: 'Cross' },
  { kind: 'star', label: 'Star' },
];

const ACCEPTED_IMPORT_TYPES =
  'application/pdf,.pdf,image/png,image/jpeg,image/webp,.png,.jpg,.jpeg,.webp';

interface HistoryState {
  past: PdfPageAnnotation[][];
  present: PdfPageAnnotation[];
  future: PdfPageAnnotation[][];
}

const EMPTY_HISTORY: HistoryState = { past: [], present: [], future: [] };

interface OpenDocTab {
  id: string;
  fileKey: string;
  loadedPdf: LoadedEditablePdf;
  activePageIndex: number;
  zoom: number;
  history: HistoryState;
  gitRecord: FileEditHistoryRecord;
  selectedId: string | null;
  previewCommitId: string | null;
  savedResult: {
    filename: string;
    bytes: Uint8Array;
    editCount: number;
  } | null;
}

interface DirectPdfPageEditorProps {
  isActive?: boolean;
  sessionQueue: PdfQueueItem[];
  externalPdfFile?: {
    filename: string;
    bytes: Uint8Array;
    sourceKind?: 'pdf' | 'image';
    nonce: number;
  } | null;
  externalPdfFiles?: {
    files: Array<{
      filename: string;
      bytes: Uint8Array;
      sourceKind?: 'pdf' | 'image';
    }>;
    nonce: number;
  } | null;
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
  onDocumentStateChange?: (hasDocument: boolean, filename?: string) => void;
}

function resyncRestoredAnnotations(
  annots: PdfPageAnnotation[],
  pages: LoadedEditablePdfPage[]
): PdfPageAnnotation[] {
  if (!annots.length || !pages.length) return annots;
  const runsById = new Map<string, DetectedPdfTextRun>();
  for (const pg of pages) {
    for (const run of pg.detectedRuns) {
      runsById.set(run.id, run);
    }
  }
  return annots.map((a) => {
    if (a.type !== 'replace-text' || !a.originalRunId) return a;
    const fresh = runsById.get(a.originalRunId);
    if (!fresh) return a;
    return {
      ...a,
      loadedFontFaceName: fresh.loadedFontFaceName,
      detectedFontName: fresh.detectedFontName ?? a.detectedFontName,
      scaleX: fresh.scaleX ?? a.scaleX,
    };
  });
}

function ShapeKindGlyph({ kind, className = 'h-3.5 w-3.5' }: { kind: EditorShapeKind; className?: string }) {
  if (kind === 'rect') return <Square className={className} aria-hidden="true" />;
  if (kind === 'circle') return <Circle className={className} aria-hidden="true" />;
  if (kind === 'line') return <Minus className={className} aria-hidden="true" />;
  if (kind === 'arrow') return <ArrowRight className={className} aria-hidden="true" />;
  if (kind === 'check') return <Check className={className} aria-hidden="true" />;
  if (kind === 'cross') return <X className={className} aria-hidden="true" />;
  return <Star className={className} aria-hidden="true" />;
}

function VectorShapeSvg({ shape }: { shape: ShapeAnnotation }) {
  const sw = Math.max(1.5, shape.strokeWidth);
  const fill = shape.fillColor ?? 'none';

  if (shape.kind === 'rect') {
    return (
      <svg viewBox="0 0 100 100" preserveAspectRatio="none" className="h-full w-full overflow-visible">
        <rect
          x="2"
          y="2"
          width="96"
          height="96"
          fill={fill}
          stroke={shape.strokeColor}
          strokeWidth={sw * 1.4}
          vectorEffect="non-scaling-stroke"
        />
      </svg>
    );
  }

  if (shape.kind === 'circle') {
    return (
      <svg viewBox="0 0 100 100" preserveAspectRatio="none" className="h-full w-full overflow-visible">
        <ellipse
          cx="50"
          cy="50"
          rx="48"
          ry="48"
          fill={fill}
          stroke={shape.strokeColor}
          strokeWidth={sw * 1.4}
          vectorEffect="non-scaling-stroke"
        />
      </svg>
    );
  }

  if (shape.kind === 'line') {
    return (
      <svg viewBox="0 0 100 24" preserveAspectRatio="none" className="h-full w-full overflow-visible">
        <line
          x1="0"
          y1="12"
          x2="100"
          y2="12"
          stroke={shape.strokeColor}
          strokeWidth={sw * 1.4}
          strokeLinecap="round"
          vectorEffect="non-scaling-stroke"
        />
      </svg>
    );
  }

  if (shape.kind === 'arrow') {
    return (
      <svg viewBox="0 0 100 40" preserveAspectRatio="none" className="h-full w-full overflow-visible">
        <line
          x1="2"
          y1="20"
          x2="96"
          y2="20"
          stroke={shape.strokeColor}
          strokeWidth={sw * 1.4}
          strokeLinecap="round"
          vectorEffect="non-scaling-stroke"
        />
        <polyline
          points="74,6 97,20 74,34"
          fill="none"
          stroke={shape.strokeColor}
          strokeWidth={sw * 1.4}
          strokeLinecap="round"
          strokeLinejoin="round"
          vectorEffect="non-scaling-stroke"
        />
      </svg>
    );
  }

  if (shape.kind === 'check') {
    return (
      <svg viewBox="0 0 100 100" className="h-full w-full overflow-visible">
        {shape.fillColor && <circle cx="50" cy="50" r="46" fill={shape.fillColor} />}
        <polyline
          points="20,52 42,72 82,24"
          fill="none"
          stroke={shape.strokeColor}
          strokeWidth={sw * 2.2}
          strokeLinecap="round"
          strokeLinejoin="round"
          vectorEffect="non-scaling-stroke"
        />
      </svg>
    );
  }

  if (shape.kind === 'cross') {
    return (
      <svg viewBox="0 0 100 100" className="h-full w-full overflow-visible">
        {shape.fillColor && <circle cx="50" cy="50" r="46" fill={shape.fillColor} />}
        <line
          x1="22"
          y1="22"
          x2="78"
          y2="78"
          stroke={shape.strokeColor}
          strokeWidth={sw * 2.2}
          strokeLinecap="round"
          vectorEffect="non-scaling-stroke"
        />
        <line
          x1="78"
          y1="22"
          x2="22"
          y2="78"
          stroke={shape.strokeColor}
          strokeWidth={sw * 2.2}
          strokeLinecap="round"
          vectorEffect="non-scaling-stroke"
        />
      </svg>
    );
  }

  // 5-point star matching pdf-lib drawVectorShapeAnnotation geometry
  const pts: string[] = [];
  for (let i = 0; i < 10; i++) {
    const angle = -Math.PI / 2 + (i * Math.PI) / 5;
    const r = i % 2 === 0 ? 46 : 19.3;
    pts.push(`${(50 + Math.cos(angle) * r).toFixed(1)},${(50 + Math.sin(angle) * r).toFixed(1)}`);
  }
  return (
    <svg viewBox="0 0 100 100" className="h-full w-full overflow-visible">
      <polygon
        points={pts.join(' ')}
        fill={fill}
        stroke={shape.strokeColor}
        strokeWidth={sw * 1.4}
        strokeLinejoin="round"
        vectorEffect="non-scaling-stroke"
      />
    </svg>
  );
}

export function DirectPdfPageEditor({
  isActive = true,
  sessionQueue,
  externalPdfFile,
  externalPdfFiles,
  restoredDraft,
  restoredTabs,
  restoredActiveTabFileKey,
  savedFileHistories,
  sessionResetNonce = 0,
  sessionRetention = '1d',
  sessionMeta = null,
  isSavingSession = false,
  onEditorStateChange,
  onEditorTabsChange,
  onFileHistoryChange,
  onEnableAutosave,
  onFlushAutosaveNow,
  onSendPdfToCompressor,
  onSavePdfToSession,
  onDocumentStateChange,
}: DirectPdfPageEditorProps) {
  const [openDocs, setOpenDocs] = useState<OpenDocTab[]>([]);
  const [activeDocId, setActiveDocId] = useState<string | null>(null);
  const [activeTool, setActiveTool] = useState<CanvasTool>('select');
  const [showRegions, setShowRegions] = useState(false);
  const [showShapeMenu, setShowShapeMenu] = useState(false);
  const [showHistoryPanel, setShowHistoryPanel] = useState(false);
  const [autoCommitEnabled, setAutoCommitEnabled] = useState(true);
  const [isFullscreen, setIsFullscreen] = useState(false);
  const [matchOriginalStyle, setMatchOriginalStyle] = useState(true);
  const [autoListContinuation, setAutoListContinuation] = useState(true);
  const [isDraggingOverlay, setIsDraggingOverlay] = useState(false);

  const activeDoc = useMemo(
    () => openDocs.find((d) => d.id === activeDocId) ?? openDocs[0] ?? null,
    [activeDocId, openDocs]
  );

  const loadedPdf = activeDoc?.loadedPdf ?? null;
  const activeFileKey = activeDoc?.fileKey ?? null;
  const activePageIndex = activeDoc?.activePageIndex ?? 0;
  const zoom = activeDoc?.zoom ?? 100;
  const [viewportWidth, setViewportWidth] = useState<number>(() =>
    typeof window !== 'undefined' ? Math.max(240, Math.round(window.innerWidth - 28)) : 780
  );
  const [showMobilePages, setShowMobilePages] = useState(false);
  const [showMobileOptions, setShowMobileOptions] = useState(false);
  const [showMobileMoreTools, setShowMobileMoreTools] = useState(false);
  const [isMobileInputFocused, setIsMobileInputFocused] = useState(false);
  const history = activeDoc?.history ?? EMPTY_HISTORY;
  const gitRecord = activeDoc?.gitRecord ?? null;
  const selectedId = activeDoc?.selectedId ?? null;
  const savedResult = activeDoc?.savedResult ?? null;
  const annotations = history.present;
  const previewCommitId = activeDoc?.previewCommitId ?? null;
  const previewCommit = useMemo(() => {
    if (!previewCommitId || !gitRecord) return null;
    return gitRecord.commits.find((c) => c.id === previewCommitId) ?? null;
  }, [gitRecord, previewCommitId]);
  const isPreviewingHistory = Boolean(previewCommit);
  const displayedAnnotations = previewCommit ? previewCommit.annotations : annotations;

  // Loading & Saving state
  const [loadingProgress, setLoadingProgress] = useState<{ ratio: number; label: string } | null>(
    null
  );
  const [isSaving, setIsSaving] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  // Cross-page Find & Replace state
  const [showFindBar, setShowFindBar] = useState(false);
  const [findQuery, setFindQuery] = useState('');
  const [replaceQuery, setReplaceQuery] = useState('');
  const [findCaseSensitive, setFindCaseSensitive] = useState(false);
  const [findIndex, setFindIndex] = useState(0);

  // Rubber-band drawing state for lift / whiteout / highlight / zoom-area
  const [drawDraft, setDrawDraft] = useState<{
    startXPt: number;
    startYPt: number;
    currXPt: number;
    currYPt: number;
  } | null>(null);

  // Drag-move / resize state
  const dragRef = useRef<{
    mode: 'move' | 'resize';
    id: string;
    startClientX: number;
    startClientY: number;
    origAnnot: PdfPageAnnotation;
    snapshotBeforeDrag: PdfPageAnnotation[];
    didMutate: boolean;
  } | null>(null);

  // Focus newly created text box automatically
  const pendingFocusIdRef = useRef<string | null>(null);
  const textareaRefs = useRef<Map<string, HTMLTextAreaElement>>(new Map());
  const textEditBaselineRef = useRef<{
    id: string;
    text: string;
    snapshot: PdfPageAnnotation[];
  } | null>(null);
  const copiedAnnotRef = useRef<PdfPageAnnotation | null>(null);

  const editorRootRef = useRef<HTMLDivElement | null>(null);
  const stageViewportRef = useRef<HTMLDivElement | null>(null);
  const canvasSurfaceRef = useRef<HTMLDivElement | null>(null);
  const pageStageWrapperRefs = useRef<Array<HTMLDivElement | null>>([]);
  const activeMatchRef = useRef<HTMLDivElement | null>(null);
  const findBarRef = useRef<HTMLDivElement | null>(null);
  const findInputRef = useRef<HTMLInputElement | null>(null);
  const openAnotherInputRef = useRef<HTMLInputElement | null>(null);
  const insertImageInputRef = useRef<HTMLInputElement | null>(null);
  const replaceImageInputRef = useRef<HTMLInputElement | null>(null);
  const lastExternalNonceRef = useRef<number>(0);
  const lastExternalBatchNonceRef = useRef<number>(0);
  const appliedRestoredDraftRef = useRef(false);
  const lastResetNonceRef = useRef<number>(sessionResetNonce);
  const savedFileHistoriesRef = useRef(savedFileHistories);
  savedFileHistoriesRef.current = savedFileHistories;
  const draftSyncTimerRef = useRef<number | null>(null);
  const openDocsRef = useRef<OpenDocTab[]>(openDocs);
  openDocsRef.current = openDocs;
  const activeDocIdRef = useRef<string | null>(activeDocId);
  activeDocIdRef.current = activeDocId;
  const pendingZoomAnchorRef = useRef<{
    oldZoom: number;
    newZoom: number;
    clientX: number;
    clientY: number;
  } | null>(null);
  const pendingBoxScrollRef = useRef<{
    centerXPt: number;
    centerYPt: number;
    zoom: number;
  } | null>(null);
  const pendingPageScrollPreserveRef = useRef<{
    pageIndex: number;
    prevTop: number;
  } | null>(null);
  const pinchZoomFloatRef = useRef<number | null>(null);
  const touchPinchRef = useRef<{
    startDist: number;
    startZoom: number;
    midX: number;
    midY: number;
  } | null>(null);
  const prePreviewPageRef = useRef<{ docId: string; pageIndex: number } | null>(null);

  const lastTextStyleRef = useRef<{
    fontFamily: PdfFontFamily;
    detectedFontName?: string;
    loadedFontFaceName?: string;
    fontSizePt: number;
    scaleX?: number;
    fallbackFontSizePt?: number;
    fallbackScaleX?: number;
    fallbackLetterSpacingEm?: number;
    bold: boolean;
    italic: boolean;
    underline?: boolean;
    strike?: boolean;
    color: string;
    align: 'left' | 'center' | 'right';
  } | null>(null);

  const updateActiveDoc = useCallback(
    (updater: (doc: OpenDocTab) => OpenDocTab) => {
      const targetId = activeDocIdRef.current ?? openDocsRef.current[0]?.id ?? null;
      if (!targetId) return;
      setOpenDocs((prev) => prev.map((d) => (d.id === targetId ? updater(d) : d)));
    },
    []
  );

  const setActivePageIndex = useCallback(
    (next: number | ((prev: number) => number)) => {
      updateActiveDoc((doc) => ({
        ...doc,
        activePageIndex:
          typeof next === 'function' ? next(doc.activePageIndex) : next,
      }));
    },
    [updateActiveDoc]
  );

  const setZoom = useCallback(
    (next: number | ((prev: number) => number)) => {
      updateActiveDoc((doc) => {
        const computed = typeof next === 'function' ? next(doc.zoom) : next;
        return {
          ...doc,
          zoom: Math.max(50, Math.min(300, Math.round(computed))),
        };
      });
    },
    [updateActiveDoc]
  );

  const setSelectedId = useCallback(
    (next: string | null | ((prev: string | null) => string | null)) => {
      updateActiveDoc((doc) => ({
        ...doc,
        selectedId: typeof next === 'function' ? next(doc.selectedId) : next,
      }));
    },
    [updateActiveDoc]
  );

  const setHistory = useCallback(
    (updater: (prev: HistoryState) => HistoryState) => {
      updateActiveDoc((doc) => ({
        ...doc,
        history: updater(doc.history),
      }));
    },
    [updateActiveDoc]
  );

  const setGitRecord = useCallback(
    (next: FileEditHistoryRecord | null) => {
      if (!next) return;
      updateActiveDoc((doc) => ({
        ...doc,
        gitRecord: next,
      }));
    },
    [updateActiveDoc]
  );

  const setSavedResult = useCallback(
    (
      next: { filename: string; bytes: Uint8Array; editCount: number } | null
    ) => {
      updateActiveDoc((doc) => ({
        ...doc,
        savedResult: next,
      }));
    },
    [updateActiveDoc]
  );

  const applyAnchoredZoom = useCallback(
    (targetZoom: number, clientX?: number, clientY?: number) => {
      const clampedFloat = Math.max(50, Math.min(300, targetZoom));
      pinchZoomFloatRef.current = clampedFloat;
      const clamped = Math.round(clampedFloat);
      const doc = openDocsRef.current.find((d) => d.id === activeDocIdRef.current) ?? openDocsRef.current[0];
      if (!doc || clamped === doc.zoom) return;
      const viewport = stageViewportRef.current;
      if (viewport) {
        const rect = viewport.getBoundingClientRect();
        pendingZoomAnchorRef.current = {
          oldZoom: doc.zoom,
          newZoom: clamped,
          clientX: clientX ?? rect.left + rect.width / 2,
          clientY: clientY ?? rect.top + rect.height / 2,
        };
      }
      setZoom(clamped);
    },
    [setZoom]
  );

  const blurFocusedField = useCallback(() => {
    const activeEl = document.activeElement;
    if (
      activeEl instanceof HTMLTextAreaElement ||
      activeEl instanceof HTMLInputElement ||
      activeEl instanceof HTMLSelectElement
    ) {
      activeEl.blur();
    }
  }, []);

  // Select element and clean up orphaned empty unfilled add-text boxes when leaving them
  const selectElement = useCallback(
    (nextId: string | null) => {
      updateActiveDoc((doc) => {
        const prevId = doc.selectedId;
        let nextHistory = doc.history;
        if (prevId && prevId !== nextId) {
          const orphan = doc.history.present.find(
            (a) =>
              a.id === prevId &&
              a.type === 'add-text' &&
              a.text.trim().length === 0 &&
              !a.backgroundColor
          );
          if (orphan) {
            nextHistory = {
              ...doc.history,
              present: doc.history.present.filter((a) => a.id !== prevId),
            };
          }
        }
        return {
          ...doc,
          selectedId: nextId,
          history: nextHistory,
        };
      });
    },
    [updateActiveDoc]
  );

  const activatePagePreservingViewport = useCallback(
    (targetPageIndex: number) => {
      blurFocusedField();
      const wrapperEl = pageStageWrapperRefs.current[targetPageIndex];
      if (wrapperEl) {
        pendingPageScrollPreserveRef.current = {
          pageIndex: targetPageIndex,
          prevTop: wrapperEl.getBoundingClientRect().top,
        };
      }
      setActivePageIndex(targetPageIndex);
      selectElement(null);
    },
    [blurFocusedField, selectElement, setActivePageIndex]
  );

  // Notify studio wrapper when a document is active so top clutter collapses
  useEffect(() => {
    onDocumentStateChange?.(Boolean(loadedPdf), loadedPdf?.filename);
  }, [loadedPdf, onDocumentStateChange]);

  // Reset editor documents when user clicks "Delete All Local Data"
  useEffect(() => {
    if (sessionResetNonce === lastResetNonceRef.current) return;
    lastResetNonceRef.current = sessionResetNonce;
    setOpenDocs([]);
    setActiveDocId(null);
    setErrorMsg(null);
    setShowHistoryPanel(false);
    setIsFullscreen(false);
    appliedRestoredDraftRef.current = false;
  }, [sessionResetNonce]);

  // Keep fullscreen state clean when user navigates away or exits native browser fullscreen
  useEffect(() => {
    if (!isActive && isFullscreen) {
      setIsFullscreen(false);
      if (document.fullscreenElement === editorRootRef.current) {
        document.exitFullscreen().catch(() => {});
      }
    }
  }, [isActive, isFullscreen]);

  const wasNativeFullscreenRef = useRef(false);

  useEffect(() => {
    const onFsChange = () => {
      if (document.fullscreenElement === editorRootRef.current) {
        wasNativeFullscreenRef.current = true;
      } else if (wasNativeFullscreenRef.current) {
        wasNativeFullscreenRef.current = false;
        setIsFullscreen(false);
      }
    };
    document.addEventListener('fullscreenchange', onFsChange);
    return () => document.removeEventListener('fullscreenchange', onFsChange);
  }, []);

  const toggleFullscreen = useCallback(() => {
    setIsFullscreen((prev) => {
      const next = !prev;
      if (next) {
        if (!document.fullscreenElement && editorRootRef.current?.requestFullscreen) {
          editorRootRef.current.requestFullscreen().catch(() => {
            wasNativeFullscreenRef.current = false;
          });
        }
      } else if (document.fullscreenElement === editorRootRef.current) {
        wasNativeFullscreenRef.current = false;
        document.exitFullscreen().catch(() => {});
      }
      return next;
    });
  }, []);

  const buildPersistedDrafts = useCallback((): {
    tabs: PersistedEditorDraft[];
    activeDraft: PersistedEditorDraft | null;
    activeKey: string | null;
  } => {
    const docs = openDocsRef.current;
    const currentId = activeDocIdRef.current;
    const tabs: PersistedEditorDraft[] = docs.map((d) => ({
      fileKey: d.fileKey,
      filename: d.loadedPdf.filename,
      bytes: d.loadedPdf.bytes,
      sourceKind: d.loadedPdf.sourceKind,
      annotations: d.history.present,
      activePageIndex: d.activePageIndex,
      zoom: d.zoom,
      gitHistory: d.gitRecord,
    }));
    const activeTab = docs.find((d) => d.id === currentId) ?? docs[0] ?? null;
    const activeDraft = activeTab
      ? tabs.find((t) => t.fileKey === activeTab.fileKey) ?? null
      : null;
    return {
      tabs,
      activeDraft,
      activeKey: activeTab?.fileKey ?? null,
    };
  }, []);

  const flushDraftSyncNow = useCallback(() => {
    if (draftSyncTimerRef.current) {
      window.clearTimeout(draftSyncTimerRef.current);
      draftSyncTimerRef.current = null;
    }
    const { tabs, activeDraft, activeKey } = buildPersistedDrafts();
    if (tabs.length === 0 && !appliedRestoredDraftRef.current) return;
    onEditorStateChange?.(activeDraft);
    onEditorTabsChange?.(tabs, activeKey);
  }, [buildPersistedDrafts, onEditorStateChange, onEditorTabsChange]);

  // Debounced sync of open document tabs + edits back to App session state (avoids keystroke lag)
  useEffect(() => {
    if (!onEditorStateChange && !onEditorTabsChange) return;
    if (openDocs.length === 0 && !appliedRestoredDraftRef.current) return;
    if (draftSyncTimerRef.current) {
      window.clearTimeout(draftSyncTimerRef.current);
    }
    draftSyncTimerRef.current = window.setTimeout(() => {
      draftSyncTimerRef.current = null;
      const { tabs, activeDraft, activeKey } = buildPersistedDrafts();
      onEditorStateChange?.(activeDraft);
      onEditorTabsChange?.(tabs, activeKey);
    }, 900);
    return () => {
      if (draftSyncTimerRef.current) {
        window.clearTimeout(draftSyncTimerRef.current);
        draftSyncTimerRef.current = null;
      }
    };
  }, [buildPersistedDrafts, onEditorStateChange, onEditorTabsChange, openDocs, activeDocId]);

  // Flush editor draft sync immediately when hiding/closing tab
  useEffect(() => {
    const onHide = () => {
      if (document.visibilityState === 'hidden') flushDraftSyncNow();
    };
    window.addEventListener('pagehide', flushDraftSyncNow);
    document.addEventListener('visibilitychange', onHide);
    return () => {
      window.removeEventListener('pagehide', flushDraftSyncNow);
      document.removeEventListener('visibilitychange', onHide);
    };
  }, [flushDraftSyncNow]);

  const closeDocTab = useCallback(
    (docId: string) => {
      blurFocusedField();
      setOpenDocs((prev) => {
        const idx = prev.findIndex((d) => d.id === docId);
        if (idx === -1) return prev;
        const next = prev.filter((d) => d.id !== docId);
        if (activeDocIdRef.current === docId) {
          const fallback = next[Math.min(idx, next.length - 1)] ?? null;
          setActiveDocId(fallback?.id ?? null);
        }
        return next;
      });
      window.setTimeout(() => flushDraftSyncNow(), 30);
    },
    [blurFocusedField, flushDraftSyncNow]
  );

  const commitAnnotations = useCallback(
    (updater: (prev: PdfPageAnnotation[]) => PdfPageAnnotation[]) => {
      updateActiveDoc((doc) => {
        const next = updater(doc.history.present);
        if (annotationsEqual(doc.history.present, next)) return doc;
        return {
          ...doc,
          history: {
            past: [...doc.history.past.slice(-60), cloneAnnotations(doc.history.present)],
            present: next,
            future: [],
          },
          savedResult: null,
        };
      });
    },
    [updateActiveDoc]
  );

  // Update in-place without pushing a history snapshot per keystroke/drag frame
  const updateAnnotationsSilent = useCallback(
    (updater: (prev: PdfPageAnnotation[]) => PdfPageAnnotation[]) => {
      updateActiveDoc((doc) => ({
        ...doc,
        history: {
          ...doc.history,
          present: updater(doc.history.present),
        },
        savedResult: null,
      }));
    },
    [updateActiveDoc]
  );

  const handleUndo = useCallback(() => {
    updateActiveDoc((doc) => {
      const h = doc.history;
      if (h.past.length === 0) return doc;
      const previous = h.past[h.past.length - 1];
      return {
        ...doc,
        history: {
          past: h.past.slice(0, -1),
          present: cloneAnnotations(previous),
          future: [cloneAnnotations(h.present), ...h.future],
        },
        savedResult: null,
      };
    });
  }, [updateActiveDoc]);

  const handleRedo = useCallback(() => {
    updateActiveDoc((doc) => {
      const h = doc.history;
      if (h.future.length === 0) return doc;
      const next = h.future[0];
      return {
        ...doc,
        history: {
          past: [...h.past, cloneAnnotations(h.present)],
          present: cloneAnnotations(next),
          future: h.future.slice(1),
        },
        savedResult: null,
      };
    });
  }, [updateActiveDoc]);

  // Git-style manual commit / auto-checkpoint helpers
  const headCommit = useMemo(() => {
    if (!gitRecord) return null;
    return (
      gitRecord.commits.find((c) => c.id === gitRecord.headCommitId) ??
      gitRecord.commits[0] ??
      null
    );
  }, [gitRecord]);

  const hasUncommittedGitChanges = useMemo(() => {
    if (!gitRecord) return false;
    return !annotationsEqual(headCommit?.annotations ?? [], annotations);
  }, [annotations, gitRecord, headCommit]);

  const handleManualCommit = useCallback(
    (message?: string) => {
      if (!gitRecord) return;
      const res = appendHistoryCommit(gitRecord, {
        annotations,
        activePageIndex,
        message,
        isAuto: false,
      });
      if (!res.commit) return;
      setGitRecord(res.record);
      onFileHistoryChange?.(res.record);
      onFlushAutosaveNow?.();
    },
    [activePageIndex, annotations, gitRecord, onFileHistoryChange, onFlushAutosaveNow]
  );

  const handlePreviewCommit = useCallback(
    (commitId: string | null) => {
      if (!activeDoc || !gitRecord || !loadedPdf) return;
      blurFocusedField();
      if (!commitId || activeDoc.previewCommitId === commitId) {
        const restore = prePreviewPageRef.current;
        prePreviewPageRef.current = null;
        updateActiveDoc((doc) => ({
          ...doc,
          previewCommitId: null,
          activePageIndex:
            restore && restore.docId === doc.id
              ? Math.max(0, Math.min(doc.loadedPdf.pageCount - 1, restore.pageIndex))
              : doc.activePageIndex,
        }));
        return;
      }
      const target = gitRecord.commits.find((c) => c.id === commitId);
      if (!target) return;
      if (!activeDoc.previewCommitId) {
        prePreviewPageRef.current = {
          docId: activeDoc.id,
          pageIndex: activeDoc.activePageIndex,
        };
      }
      updateActiveDoc((doc) => ({
        ...doc,
        previewCommitId: target.id,
        selectedId: null,
        activePageIndex: Math.max(
          0,
          Math.min(doc.loadedPdf.pageCount - 1, target.activePageIndex ?? doc.activePageIndex)
        ),
      }));
    },
    [activeDoc, blurFocusedField, gitRecord, loadedPdf, updateActiveDoc]
  );

  const handleCheckoutCommit = useCallback(
    (commitId: string) => {
      if (!gitRecord || !loadedPdf) return;
      blurFocusedField();
      prePreviewPageRef.current = null;
      const res = checkoutHistoryCommit(gitRecord, commitId);
      if (!res) return;
      const targetPage = Math.max(
        0,
        Math.min(loadedPdf.pageCount - 1, res.commit.activePageIndex ?? 0)
      );
      updateActiveDoc((doc) => ({
        ...doc,
        gitRecord: res.record,
        previewCommitId: null,
        selectedId: null,
        activePageIndex: targetPage,
        savedResult: null,
        history: annotationsEqual(doc.history.present, res.commit.annotations)
          ? doc.history
          : {
              past: [...doc.history.past.slice(-60), cloneAnnotations(doc.history.present)],
              present: cloneAnnotations(res.commit.annotations),
              future: [],
            },
      }));
      onFileHistoryChange?.(res.record);
      onFlushAutosaveNow?.();
    },
    [
      blurFocusedField,
      gitRecord,
      loadedPdf,
      onFileHistoryChange,
      onFlushAutosaveNow,
      updateActiveDoc,
    ]
  );

  const handleResetToInitial = useCallback(() => {
    const initial = gitRecord?.commits[0];
    if (initial) {
      handleCheckoutCommit(initial.id);
    }
  }, [gitRecord, handleCheckoutCommit]);

  // Automatic Git checkpoint commits when edits settle
  useEffect(() => {
    if (
      !loadedPdf ||
      !gitRecord ||
      !autoCommitEnabled ||
      !hasUncommittedGitChanges ||
      isPreviewingHistory ||
      isDraggingOverlay ||
      drawDraft !== null
    ) {
      return;
    }
    const timer = window.setTimeout(() => {
      const focused = document.activeElement;
      if (focused instanceof HTMLTextAreaElement) return;
      const res = appendHistoryCommit(gitRecord, {
        annotations,
        activePageIndex,
        isAuto: true,
      });
      if (res.commit) {
        setGitRecord(res.record);
        onFileHistoryChange?.(res.record);
      }
    }, 2200);
    return () => window.clearTimeout(timer);
  }, [
    activePageIndex,
    annotations,
    autoCommitEnabled,
    drawDraft,
    gitRecord,
    hasUncommittedGitChanges,
    isDraggingOverlay,
    isPreviewingHistory,
    loadedPdf,
    onFileHistoryChange,
    setGitRecord,
  ]);

  const selectedAnnotation = useMemo(
    () => annotations.find((a) => a.id === selectedId) ?? null,
    [annotations, selectedId]
  );

  // Track latest active text styling so newly added boxes / next list items inherit exact font, size, color & weight
  useEffect(() => {
    if (
      selectedAnnotation &&
      (selectedAnnotation.type === 'replace-text' || selectedAnnotation.type === 'add-text')
    ) {
      lastTextStyleRef.current = {
        fontFamily: selectedAnnotation.fontFamily,
        detectedFontName: selectedAnnotation.detectedFontName,
        loadedFontFaceName: selectedAnnotation.loadedFontFaceName,
        fontSizePt: selectedAnnotation.fontSizePt,
        scaleX: selectedAnnotation.scaleX,
        fallbackFontSizePt: selectedAnnotation.fallbackFontSizePt,
        fallbackScaleX: selectedAnnotation.fallbackScaleX,
        fallbackLetterSpacingEm: selectedAnnotation.fallbackLetterSpacingEm,
        bold: selectedAnnotation.bold,
        italic: selectedAnnotation.italic,
        underline: selectedAnnotation.underline,
        strike: selectedAnnotation.strike,
        color: selectedAnnotation.color,
        align: selectedAnnotation.align ?? 'left',
      };
    }
  }, [selectedAnnotation]);

  const patchSelected = useCallback(
    (patch: Record<string, unknown>) => {
      if (!selectedId) return;
      const clearsLoadedFace =
        'fontFamily' in patch || 'bold' in patch || 'italic' in patch;
      const clearsDetectedName = 'fontFamily' in patch;
      const clearsFallbackMetrics =
        'fontFamily' in patch || 'fontSizePt' in patch || 'bold' in patch || 'italic' in patch;
      commitAnnotations((prev) =>
        prev.map((a) => {
          if (a.id !== selectedId) return a;
          if (a.type === 'replace-text' || a.type === 'add-text') {
            return {
              ...a,
              ...patch,
              ...(clearsLoadedFace ? { loadedFontFaceName: undefined } : {}),
              ...(clearsDetectedName ? { detectedFontName: undefined, scaleX: undefined } : {}),
              ...(clearsFallbackMetrics
                ? {
                    fallbackFontSizePt: undefined,
                    fallbackScaleX: undefined,
                    fallbackLetterSpacingEm: undefined,
                  }
                : {}),
            } as PdfPageAnnotation;
          }
          return { ...a, ...patch } as PdfPageAnnotation;
        })
      );
    },
    [commitAnnotations, selectedId]
  );

  /**
   * Smart Delete:
   * - Native PDF text (`replace-text` with text): clears text while keeping matched background mask
   *   so the original PDF text disappears invisibly!
   * - Native PDF media / lifted scan graphic (`image` with mask): sets `deleted: true` so the original
   *   logo/photo vanishes cleanly behind its matched background mask!
   * - Newly added items (text box, inserted image, shape, whiteout, highlight): removes completely.
   */
  const handleDeleteSelected = useCallback(() => {
    if (!selectedId) return;
    const target = annotations.find((a) => a.id === selectedId);
    if (!target) return;

    blurFocusedField();
    if (textEditBaselineRef.current?.id === selectedId) {
      textEditBaselineRef.current = null;
    }

    if (target.type === 'replace-text' && target.text.trim().length > 0) {
      commitAnnotations((prev) =>
        prev.map((a) => (a.id === selectedId && a.type === 'replace-text' ? { ...a, text: '' } : a))
      );
      setSelectedId(null);
      return;
    }

    if (
      target.type === 'image' &&
      !target.deleted &&
      (target.originalMediaId || target.maskXPt !== undefined)
    ) {
      commitAnnotations((prev) =>
        prev.map((a) => (a.id === selectedId && a.type === 'image' ? { ...a, deleted: true } : a))
      );
      setSelectedId(null);
      return;
    }

    commitAnnotations((prev) => prev.filter((a) => a.id !== selectedId));
    setSelectedId(null);
  }, [annotations, blurFocusedField, commitAnnotations, selectedId]);

  /** Restore original PDF text or detected image by removing its replacement annotation */
  const handleRestoreSelectedOriginal = useCallback(() => {
    if (!selectedId) return;
    blurFocusedField();
    commitAnnotations((prev) => prev.filter((a) => a.id !== selectedId));
    setSelectedId(null);
  }, [blurFocusedField, commitAnnotations, selectedId]);

  const cloneForPasteOrDuplicate = useCallback(
    (source: PdfPageAnnotation, targetPageIndex: number, offsetPt: number): PdfPageAnnotation => {
      const copyId = `dup-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`;
      const pageObj = loadedPdf?.pages[targetPageIndex];
      const maxW = pageObj?.widthPt ?? 595;
      const maxH = pageObj?.heightPt ?? 842;

      if (source.type === 'replace-text') {
        return {
          id: copyId,
          type: 'add-text',
          pageIndex: targetPageIndex,
          xPt: Math.min(maxW - 40, source.xPt + offsetPt),
          yPt: Math.min(maxH - 20, source.yPt + offsetPt),
          widthPt: source.widthPt,
          text: source.text || 'Text',
          fontSizePt: source.fontSizePt,
          fontFamily: source.fontFamily,
          detectedFontName: matchOriginalStyle ? source.detectedFontName : undefined,
          loadedFontFaceName: matchOriginalStyle ? source.loadedFontFaceName : undefined,
          letterSpacingEm: matchOriginalStyle ? source.letterSpacingEm : undefined,
          bold: source.bold,
          italic: source.italic,
          underline: source.underline,
          strike: source.strike,
          color: source.color,
          backgroundColor: null,
          align: source.align ?? 'left',
        };
      }
      if (source.type === 'add-text') {
        return {
          ...source,
          id: copyId,
          pageIndex: targetPageIndex,
          xPt: Math.min(maxW - 40, source.xPt + offsetPt),
          yPt: Math.min(maxH - 20, source.yPt + offsetPt),
          detectedFontName: matchOriginalStyle ? source.detectedFontName : undefined,
          loadedFontFaceName: matchOriginalStyle ? source.loadedFontFaceName : undefined,
          letterSpacingEm: matchOriginalStyle ? source.letterSpacingEm : undefined,
        };
      }
      if (source.type === 'image') {
        return {
          id: copyId,
          type: 'image',
          pageIndex: targetPageIndex,
          xPt: Math.min(maxW - source.widthPt, source.xPt + offsetPt),
          yPt: Math.min(maxH - source.heightPt, source.yPt + offsetPt),
          widthPt: source.widthPt,
          heightPt: source.heightPt,
          src: source.src,
          opacity: source.opacity,
          label: source.label,
        };
      }
      return {
        ...source,
        id: copyId,
        pageIndex: targetPageIndex,
        xPt: Math.min(maxW - 30, source.xPt + offsetPt),
        yPt: Math.min(maxH - 20, source.yPt + offsetPt),
      };
    },
    [loadedPdf, matchOriginalStyle]
  );

  const handleDuplicateSelected = useCallback(() => {
    if (!selectedAnnotation) return;
    if (selectedAnnotation.type === 'image' && selectedAnnotation.deleted) return;
    const copy = cloneForPasteOrDuplicate(selectedAnnotation, selectedAnnotation.pageIndex, 14);
    commitAnnotations((prev) => [...prev, copy]);
    selectElement(copy.id);
  }, [cloneForPasteOrDuplicate, commitAnnotations, selectElement, selectedAnnotation]);

  const handleCopySelected = useCallback(() => {
    if (!selectedAnnotation) return;
    if (selectedAnnotation.type === 'image' && selectedAnnotation.deleted) return;
    copiedAnnotRef.current = { ...selectedAnnotation };
  }, [selectedAnnotation]);

  const handleCutSelected = useCallback(() => {
    if (isPreviewingHistory || !selectedAnnotation) return;
    if (selectedAnnotation.type === 'image' && selectedAnnotation.deleted) return;
    copiedAnnotRef.current = { ...selectedAnnotation };
    handleDeleteSelected();
  }, [handleDeleteSelected, isPreviewingHistory, selectedAnnotation]);

  const handlePasteCopied = useCallback(() => {
    if (isPreviewingHistory) return;
    const source = copiedAnnotRef.current;
    if (!source || !loadedPdf) return;
    const pasted = cloneForPasteOrDuplicate(source, activePageIndex, 18);
    copiedAnnotRef.current = pasted;
    commitAnnotations((prev) => [...prev, pasted]);
    selectElement(pasted.id);
  }, [
    activePageIndex,
    cloneForPasteOrDuplicate,
    commitAnnotations,
    isPreviewingHistory,
    loadedPdf,
    selectElement,
  ]);

  // Auto-focus newly created inline text box
  useEffect(() => {
    const focusId = pendingFocusIdRef.current;
    if (!focusId || selectedId !== focusId) return;
    const el = textareaRefs.current.get(focusId);
    if (el) {
      pendingFocusIdRef.current = null;
      el.focus({ preventScroll: true });
      const len = el.value.length;
      el.setSelectionRange(len, len);
    }
  }, [selectedId, annotations]);

  const handleSaveEditedPdf = useCallback(async () => {
    if (!loadedPdf || isSaving) return;
    setIsSaving(true);
    setErrorMsg(null);
    try {
      const outBytes = await applyAnnotationsToPdf(loadedPdf.bytes, annotations);
      const base = loadedPdf.filename.replace(/\.pdf$/i, '');
      setSavedResult({
        filename: `${base}-edited.pdf`,
        bytes: outBytes,
        editCount: annotations.length,
      });
      if (gitRecord && hasUncommittedGitChanges) {
        const res = appendHistoryCommit(gitRecord, {
          annotations,
          activePageIndex,
          message: 'Saved edited PDF',
          isAuto: false,
        });
        if (res.commit) {
          setGitRecord(res.record);
          onFileHistoryChange?.(res.record);
        }
      }
      flushDraftSyncNow();
      onFlushAutosaveNow?.();
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Failed to save edited PDF.');
    } finally {
      setIsSaving(false);
    }
  }, [
    activePageIndex,
    annotations,
    flushDraftSyncNow,
    gitRecord,
    hasUncommittedGitChanges,
    isSaving,
    loadedPdf,
    onFileHistoryChange,
    onFlushAutosaveNow,
    setGitRecord,
    setSavedResult,
  ]);

  // Comprehensive Keyboard shortcuts (Capture-phase Ctrl+F, 2-stage Esc, Delete, Shift+Del, Undo/Redo, Save, Commit, Copy/Paste, Formatting, Nudge, Tools, Zoom, Pages)
  useEffect(() => {
    if (!loadedPdf || !isActive) return;
    const onKeyDown = (e: KeyboardEvent) => {
      const target = e.target as HTMLElement | null;
      const isEditingInput =
        target?.tagName === 'TEXTAREA' ||
        target?.tagName === 'INPUT' ||
        target?.tagName === 'SELECT' ||
        Boolean(target?.isContentEditable);
      const mod = e.metaKey || e.ctrlKey;
      const keyLower = e.key.toLowerCase();

      if (e.key === 'F11') {
        e.preventDefault();
        toggleFullscreen();
        return;
      }

      if (e.key === 'Escape') {
        setShowShapeMenu(false);
        if (drawDraft) {
          setDrawDraft(null);
          return;
        }
        if (isEditingInput && target) {
          const insideFindBar = Boolean(findBarRef.current?.contains(target));
          target.blur();
          if (insideFindBar) {
            setShowFindBar(false);
          }
          // Keep selectedId intact when blurring annotation textarea/select so Del / Arrows / Ctrl+D work immediately!
          return;
        }
        if (isPreviewingHistory) {
          handlePreviewCommit(null);
          return;
        }
        if (showFindBar) {
          setShowFindBar(false);
          return;
        }
        if (selectedId) {
          selectElement(null);
          setActiveTool('select');
          return;
        }
        if (isFullscreen) {
          setIsFullscreen(false);
          if (document.fullscreenElement === editorRootRef.current) {
            document.exitFullscreen().catch(() => {});
          }
          return;
        }
        setActiveTool('select');
        return;
      }

      if (mod && keyLower === 'f') {
        e.preventDefault();
        e.stopPropagation();
        setShowFindBar(true);
        window.requestAnimationFrame(() => {
          findInputRef.current?.focus();
          findInputRef.current?.select();
        });
        return;
      }

      if (mod && keyLower === 's') {
        e.preventDefault();
        if (e.shiftKey) {
          if (!isPreviewingHistory) {
            blurFocusedField();
            handleManualCommit();
            setShowHistoryPanel(true);
          }
        } else {
          void handleSaveEditedPdf();
        }
        return;
      }

      const insideFindOrHistoryInput =
        Boolean(findBarRef.current?.contains(target)) ||
        (target?.tagName === 'INPUT' && !(target instanceof HTMLTextAreaElement));

      // Universal Ctrl+Z / Ctrl+Y / Ctrl+Shift+Z (works both on canvas elements and inside inline annotation textareas)
      if (mod && !insideFindOrHistoryInput && keyLower === 'z') {
        e.preventDefault();
        if (isPreviewingHistory) return;
        if (e.shiftKey) {
          blurFocusedField();
          handleRedo();
          return;
        }
        if (
          isEditingInput &&
          target instanceof HTMLTextAreaElement &&
          textEditBaselineRef.current &&
          textEditBaselineRef.current.id === selectedId &&
          target.value !== textEditBaselineRef.current.text
        ) {
          const base = textEditBaselineRef.current;
          textEditBaselineRef.current = null;
          target.blur();
          setHistory((h) => ({
            past: h.past,
            present: cloneAnnotations(base.snapshot),
            future: [cloneAnnotations(h.present), ...h.future],
          }));
          return;
        }
        blurFocusedField();
        handleUndo();
        return;
      }

      if (mod && !insideFindOrHistoryInput && keyLower === 'y') {
        e.preventDefault();
        if (isPreviewingHistory) return;
        blurFocusedField();
        handleRedo();
        return;
      }

      // Universal Ctrl+X: cuts selected text range if user highlighted text inside a field; otherwise cuts selected canvas element
      if (mod && !insideFindOrHistoryInput && keyLower === 'x') {
        const hasTextRangeSelection =
          isEditingInput &&
          (target instanceof HTMLTextAreaElement || target instanceof HTMLInputElement) &&
          (target.selectionStart ?? 0) !== (target.selectionEnd ?? 0);
        if (!hasTextRangeSelection && selectedId && !isPreviewingHistory) {
          e.preventDefault();
          handleCutSelected();
          return;
        }
      }

      // Docs-like formatting shortcuts right inside text boxes or when selected
      if (
        mod &&
        !isPreviewingHistory &&
        selectedAnnotation &&
        (selectedAnnotation.type === 'replace-text' || selectedAnnotation.type === 'add-text')
      ) {
        if (keyLower === 'b') {
          e.preventDefault();
          patchSelected({ bold: !selectedAnnotation.bold });
          return;
        }
        if (keyLower === 'i') {
          e.preventDefault();
          patchSelected({ italic: !selectedAnnotation.italic });
          return;
        }
        if (keyLower === 'u') {
          e.preventDefault();
          patchSelected({ underline: !selectedAnnotation.underline });
          return;
        }
      }

      // Shift+Delete deletes selected element immediately even while cursor is inside its textarea
      if (e.shiftKey && e.key === 'Delete' && selectedId && !isPreviewingHistory) {
        e.preventDefault();
        handleDeleteSelected();
        return;
      }

      if (isEditingInput) return;

      if (mod && keyLower === 'd' && selectedId && !isPreviewingHistory) {
        e.preventDefault();
        handleDuplicateSelected();
        return;
      }

      if (mod && keyLower === 'c' && selectedId) {
        e.preventDefault();
        handleCopySelected();
        return;
      }

      if (mod && keyLower === 'v' && copiedAnnotRef.current && !isPreviewingHistory) {
        e.preventDefault();
        handlePasteCopied();
        return;
      }

      if ((e.key === 'Delete' || e.key === 'Backspace') && selectedId && !isPreviewingHistory) {
        e.preventDefault();
        handleDeleteSelected();
        return;
      }

      if (
        selectedId &&
        !isPreviewingHistory &&
        (e.key === 'ArrowUp' ||
          e.key === 'ArrowDown' ||
          e.key === 'ArrowLeft' ||
          e.key === 'ArrowRight')
      ) {
        e.preventDefault();
        const step = e.shiftKey ? 8 : 1;
        const dx = e.key === 'ArrowLeft' ? -step : e.key === 'ArrowRight' ? step : 0;
        const dy = e.key === 'ArrowUp' ? -step : e.key === 'ArrowDown' ? step : 0;
        commitAnnotations((prev) =>
          prev.map((a) =>
            a.id === selectedId
              ? ({ ...a, xPt: Math.max(0, a.xPt + dx), yPt: Math.max(0, a.yPt + dy) } as PdfPageAnnotation)
              : a
          )
        );
        return;
      }

      // Single-key tool, page, & zoom shortcuts (when not holding Ctrl/Meta/Alt and not typing)
      if (!mod && !e.altKey) {
        if (keyLower === 'v') {
          setActiveTool('select');
          setShowShapeMenu(false);
          return;
        }
        if (keyLower === 't') {
          setActiveTool('add-text');
          setShowShapeMenu(false);
          return;
        }
        if (keyLower === 'z') {
          setActiveTool('zoom-area');
          setShowShapeMenu(false);
          return;
        }
        if (keyLower === 'l') {
          setActiveTool('lift');
          setShowShapeMenu(false);
          return;
        }
        if (keyLower === 'e') {
          setActiveTool('whiteout');
          setShowShapeMenu(false);
          return;
        }
        if (keyLower === 'h') {
          setActiveTool('highlight');
          setShowShapeMenu(false);
          return;
        }
        if (keyLower === 'r') {
          setShowRegions((v) => !v);
          return;
        }
        if (e.key === '[' || e.key === 'PageUp') {
          e.preventDefault();
          selectElement(null);
          setActivePageIndex((p) => Math.max(0, p - 1));
          return;
        }
        if (e.key === ']' || e.key === 'PageDown') {
          e.preventDefault();
          selectElement(null);
          setActivePageIndex((p) => Math.min(loadedPdf.pageCount - 1, p + 1));
          return;
        }
        if (e.key === '0') {
          applyAnchoredZoom(100);
          return;
        }
        if (e.key === '=' || e.key === '+') {
          const next = ZOOM_LEVELS.find((lvl) => lvl > zoom) ?? ZOOM_LEVELS[ZOOM_LEVELS.length - 1];
          applyAnchoredZoom(next);
          return;
        }
        if (e.key === '-') {
          const prevLevels = ZOOM_LEVELS.filter((lvl) => lvl < zoom);
          applyAnchoredZoom(prevLevels[prevLevels.length - 1] ?? ZOOM_LEVELS[0]);
        }
      }
    };
    window.addEventListener('keydown', onKeyDown, true);
    return () => window.removeEventListener('keydown', onKeyDown, true);
  }, [
    isActive,
    isFullscreen,
    isPreviewingHistory,
    loadedPdf,
    drawDraft,
    showFindBar,
    zoom,
    applyAnchoredZoom,
    blurFocusedField,
    handleManualCommit,
    handlePreviewCommit,
    handleSaveEditedPdf,
    handleUndo,
    handleRedo,
    handleCutSelected,
    handleDeleteSelected,
    handleDuplicateSelected,
    handleCopySelected,
    handlePasteCopied,
    commitAnnotations,
    patchSelected,
    selectElement,
    selectedAnnotation,
    selectedId,
    setActivePageIndex,
    setHistory,
    toggleFullscreen,
  ]);

  const loadPdfBytes = useCallback(
    async (
      filename: string,
      bytes: Uint8Array,
      sourceKind: 'pdf' | 'image' = 'pdf',
      options?: { activateTab?: boolean }
    ) => {
      const activateTab = options?.activateTab ?? true;
      const fileKey = computeFileKey(filename, bytes);
      const existingOpen = openDocsRef.current.find((d) => d.fileKey === fileKey);
      if (existingOpen) {
        if (activateTab) setActiveDocId(existingOpen.id);
        setErrorMsg(null);
        return;
      }

      setErrorMsg(null);
      setLoadingProgress({ ratio: 0.1, label: `Opening ${filename}…` });
      try {
        const parsed = await loadPdfForEditing(
          filename,
          bytes,
          (ratio, label) => {
            setLoadingProgress({ ratio, label });
          },
          sourceKind
        );
        const existingRecord = savedFileHistoriesRef.current?.[fileKey];
        const nextRecord =
          existingRecord && existingRecord.commits.length > 0
            ? existingRecord
            : createInitialHistoryRecord(fileKey, filename);
        const head =
          nextRecord.commits.find((c) => c.id === nextRecord.headCommitId) ??
          nextRecord.commits[nextRecord.commits.length - 1] ??
          null;
        const restoredAnnots = head
          ? resyncRestoredAnnotations(cloneAnnotations(head.annotations), parsed.pages)
          : [];
        const restoredPage = head
          ? Math.max(0, Math.min(parsed.pageCount - 1, head.activePageIndex ?? 0))
          : 0;

        if (!existingRecord) {
          onFileHistoryChange?.(nextRecord);
        }

        const tabId = `doc-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`;
        const newTab: OpenDocTab = {
          id: tabId,
          fileKey,
          loadedPdf: parsed,
          activePageIndex: restoredPage,
          zoom: 100,
          history: { past: [], present: restoredAnnots, future: [] },
          gitRecord: nextRecord,
          selectedId: null,
          previewCommitId: null,
          savedResult: null,
        };

        let targetId = tabId;
        setOpenDocs((prev) => {
          const dup = prev.find((d) => d.fileKey === fileKey);
          if (dup) {
            targetId = dup.id;
            return prev;
          }
          return [...prev, newTab];
        });
        if (activateTab) {
          setActiveDocId(targetId);
          setActiveTool('select');
        }
      } catch {
        setErrorMsg(`Could not open "${filename}". Please choose a valid PDF or image file.`);
      } finally {
        setLoadingProgress(null);
      }
    },
    [onFileHistoryChange]
  );

  const handleFilesSelected = useCallback(
    async (files: File[]) => {
      if (files.length === 0) return;
      for (let idx = 0; idx < files.length; idx++) {
        const target = files[idx];
        if (target.size > MAX_UPLOAD_FILE_BYTES) {
          setErrorMsg(`"${target.name}" exceeds the 150 MB browser limit.`);
          continue;
        }
        const lower = target.name.toLowerCase();
        const isPdf = target.type === 'application/pdf' || lower.endsWith('.pdf');
        const isImage = isAllowedUploadImageFile(target);

        if (isPdf) {
          const buf = await target.arrayBuffer();
          await loadPdfBytes(target.name, new Uint8Array(buf), 'pdf', {
            activateTab: idx === 0 || files.length === 1,
          });
        } else if (isImage) {
          setLoadingProgress({ ratio: 0.15, label: `Preparing image ${target.name}…` });
          try {
            const converted = await convertImageFileToPdfBytes(target);
            await loadPdfBytes(converted.filename, converted.bytes, 'image', {
              activateTab: idx === 0 || files.length === 1,
            });
          } catch {
            setErrorMsg(`Could not import "${target.name}". Try a PNG, JPG, or WebP image.`);
            setLoadingProgress(null);
          }
        } else {
          setErrorMsg('Please choose PDF (.pdf) or image (.png, .jpg, .webp) files.');
        }
      }
    },
    [loadPdfBytes]
  );

  // Restore saved multi-tab drafts (or legacy single restoredDraft) from browser session
  useEffect(() => {
    if (
      appliedRestoredDraftRef.current ||
      openDocsRef.current.length > 0 ||
      lastExternalNonceRef.current > 0
    ) {
      return;
    }
    const draftsToRestore: PersistedEditorDraft[] =
      restoredTabs && restoredTabs.length > 0
        ? restoredTabs
        : restoredDraft
        ? [restoredDraft]
        : [];
    if (draftsToRestore.length === 0) return;

    appliedRestoredDraftRef.current = true;
    let cancelled = false;

    void (async () => {
      const builtTabs: OpenDocTab[] = [];
      for (let i = 0; i < draftsToRestore.length; i++) {
        if (cancelled) return;
        const d = draftsToRestore[i];
        setLoadingProgress({
          ratio: 0.15 + (i / draftsToRestore.length) * 0.75,
          label: `Restoring ${d.filename}…`,
        });
        try {
          const parsed = await loadPdfForEditing(
            d.filename,
            d.bytes,
            (ratio, label) => {
              if (!cancelled) setLoadingProgress({ ratio, label });
            },
            d.sourceKind ?? 'pdf'
          );
          if (cancelled) return;
          const fileKey = d.fileKey ?? computeFileKey(d.filename, d.bytes);
          const restoredHistory =
            d.gitHistory ??
            savedFileHistoriesRef.current?.[fileKey] ??
            createInitialHistoryRecord(fileKey, d.filename);
          builtTabs.push({
            id: `doc-${Date.now()}-${i}-${Math.random().toString(36).slice(2, 6)}`,
            fileKey,
            loadedPdf: parsed,
            activePageIndex: Math.max(
              0,
              Math.min(parsed.pageCount - 1, d.activePageIndex ?? 0)
            ),
            zoom: d.zoom ?? 100,
            history: {
              past: [],
              present: resyncRestoredAnnotations(
                cloneAnnotations(d.annotations ?? []),
                parsed.pages
              ),
              future: [],
            },
            gitRecord: restoredHistory,
            selectedId: null,
            previewCommitId: null,
            savedResult: null,
          });
        } catch {
          // Ignore corrupted restored draft
        }
      }

      if (!cancelled && builtTabs.length > 0) {
        setOpenDocs(builtTabs);
        const preferred = restoredActiveTabFileKey
          ? builtTabs.find((t) => t.fileKey === restoredActiveTabFileKey)
          : builtTabs[0];
        setActiveDocId((preferred ?? builtTabs[0]).id);
      }
      if (!cancelled) setLoadingProgress(null);
    })();

    return () => {
      cancelled = true;
    };
  }, [restoredActiveTabFileKey, restoredDraft, restoredTabs]);

  // Auto-load PDFs or images sent from the Studio Import Bar or Compressor/Files Queue
  useEffect(() => {
    if (!externalPdfFile || externalPdfFile.nonce === lastExternalNonceRef.current) return;
    lastExternalNonceRef.current = externalPdfFile.nonce;
    appliedRestoredDraftRef.current = true;
    void loadPdfBytes(
      externalPdfFile.filename,
      externalPdfFile.bytes,
      externalPdfFile.sourceKind ?? 'pdf'
    );
  }, [externalPdfFile, loadPdfBytes]);

  useEffect(() => {
    if (
      !externalPdfFiles ||
      externalPdfFiles.nonce === lastExternalBatchNonceRef.current ||
      externalPdfFiles.files.length === 0
    ) {
      return;
    }
    lastExternalBatchNonceRef.current = externalPdfFiles.nonce;
    appliedRestoredDraftRef.current = true;
    void (async () => {
      for (let i = 0; i < externalPdfFiles.files.length; i++) {
        const f = externalPdfFiles.files[i];
        await loadPdfBytes(f.filename, f.bytes, f.sourceKind ?? 'pdf', {
          activateTab: i === 0,
        });
      }
    })();
  }, [externalPdfFiles, loadPdfBytes]);

  const currentPage = loadedPdf?.pages[activePageIndex] ?? null;

  // Track available viewport width so 100% zoom fits mobile/tablet cleanly without horizontal overflow
  useEffect(() => {
    const el = stageViewportRef.current;
    if (!el || typeof ResizeObserver === 'undefined') return;
    const updateWidth = () => {
      const next = Math.round(el.clientWidth);
      if (next > 0) {
        setViewportWidth((prev) => (Math.abs(prev - next) > 2 ? next : prev));
      }
    };
    updateWidth();
    const ro = new ResizeObserver(updateWidth);
    ro.observe(el);
    return () => ro.disconnect();
  }, [loadedPdf, isFullscreen, isActive]);

  const maxPageDisplayWidth = useMemo(
    () =>
      viewportWidth > 0
        ? Math.min(780, Math.max(240, viewportWidth - (viewportWidth < 640 ? 8 : 32)))
        : 780,
    [viewportWidth]
  );

  // Base display scale: fit available width (up to 780px) at 100% zoom, then scale by zoom/100
  const ptToPx = useMemo(() => {
    if (!currentPage) return 1.25;
    const baseScale = Math.min(1.45, maxPageDisplayWidth / Math.max(currentPage.widthPt, 1));
    return baseScale * (zoom / 100);
  }, [currentPage, maxPageDisplayWidth, zoom]);

  // Keep pinchZoomFloatRef synced when zoom is changed from toolbar/shortcuts/tab switch
  useEffect(() => {
    if (pinchZoomFloatRef.current === null || Math.round(pinchZoomFloatRef.current) !== zoom) {
      pinchZoomFloatRef.current = zoom;
    }
  }, [zoom, activeDocId]);

  // Global non-passive Ctrl+Wheel, trackpad pinch, Safari gesture, and 2-finger touch zoom
  useEffect(() => {
    if (!isActive || !loadedPdf) return;
    const viewport = stageViewportRef.current;

    const onWindowWheel = (e: WheelEvent) => {
      if (!e.ctrlKey && !e.metaKey) return;
      e.preventDefault();
      e.stopPropagation();
      const doc =
        openDocsRef.current.find((d) => d.id === activeDocIdRef.current) ??
        openDocsRef.current[0];
      if (!doc) return;
      const baseZoom =
        pinchZoomFloatRef.current !== null && Math.round(pinchZoomFloatRef.current) === doc.zoom
          ? pinchZoomFloatRef.current
          : doc.zoom;
      // Smooth continuous exponential zoom for trackpad pinch & Ctrl+Wheel
      const clampedDelta = Math.max(-90, Math.min(90, e.deltaY));
      const factor = Math.exp(-clampedDelta * 0.0055);
      const nextFloat = Math.max(50, Math.min(300, baseZoom * factor));
      pinchZoomFloatRef.current = nextFloat;
      const nextRounded = Math.round(nextFloat);
      if (nextRounded !== doc.zoom) {
        applyAnchoredZoom(nextFloat, e.clientX, e.clientY);
      }
    };

    let gestureStartZoom = 100;
    const onGestureStart = (e: Event) => {
      e.preventDefault();
      const doc =
        openDocsRef.current.find((d) => d.id === activeDocIdRef.current) ??
        openDocsRef.current[0];
      gestureStartZoom = doc?.zoom ?? 100;
    };
    const onGestureChange = (e: Event) => {
      e.preventDefault();
      const ge = e as Event & { scale?: number; clientX?: number; clientY?: number };
      if (typeof ge.scale === 'number' && ge.scale > 0) {
        applyAnchoredZoom(gestureStartZoom * ge.scale, ge.clientX, ge.clientY);
      }
    };

    const onTouchStart = (e: TouchEvent) => {
      if (e.touches.length === 2) {
        const t0 = e.touches[0];
        const t1 = e.touches[1];
        const dist = Math.hypot(t1.clientX - t0.clientX, t1.clientY - t0.clientY);
        const doc =
          openDocsRef.current.find((d) => d.id === activeDocIdRef.current) ??
          openDocsRef.current[0];
        if (dist > 10 && doc) {
          touchPinchRef.current = {
            startDist: dist,
            startZoom: doc.zoom,
            midX: (t0.clientX + t1.clientX) / 2,
            midY: (t0.clientY + t1.clientY) / 2,
          };
        }
      }
    };
    const onTouchMove = (e: TouchEvent) => {
      if (e.touches.length === 2 && touchPinchRef.current) {
        e.preventDefault();
        const t0 = e.touches[0];
        const t1 = e.touches[1];
        const dist = Math.hypot(t1.clientX - t0.clientX, t1.clientY - t0.clientY);
        if (dist > 10) {
          const scale = dist / touchPinchRef.current.startDist;
          applyAnchoredZoom(
            touchPinchRef.current.startZoom * scale,
            (t0.clientX + t1.clientX) / 2,
            (t0.clientY + t1.clientY) / 2
          );
        }
      }
    };
    const onTouchEnd = (e: TouchEvent) => {
      if (e.touches.length < 2) {
        touchPinchRef.current = null;
      }
    };

    window.addEventListener('wheel', onWindowWheel, { passive: false, capture: true });
    window.addEventListener('gesturestart', onGestureStart, { passive: false, capture: true });
    window.addEventListener('gesturechange', onGestureChange, { passive: false, capture: true });
    viewport?.addEventListener('touchstart', onTouchStart, { passive: true });
    viewport?.addEventListener('touchmove', onTouchMove, { passive: false });
    viewport?.addEventListener('touchend', onTouchEnd, { passive: true });
    return () => {
      window.removeEventListener('wheel', onWindowWheel, true);
      window.removeEventListener('gesturestart', onGestureStart, true);
      window.removeEventListener('gesturechange', onGestureChange, true);
      viewport?.removeEventListener('touchstart', onTouchStart);
      viewport?.removeEventListener('touchmove', onTouchMove);
      viewport?.removeEventListener('touchend', onTouchEnd);
    };
  }, [applyAnchoredZoom, isActive, loadedPdf, activeDocId]);

  // Keep clicked page, cursor-anchored zoom, or zoom-box area pinned cleanly in viewport
  useLayoutEffect(() => {
    const viewport = stageViewportRef.current;
    if (!viewport) return;

    const preserved = pendingPageScrollPreserveRef.current;
    if (preserved) {
      pendingPageScrollPreserveRef.current = null;
      const el = pageStageWrapperRefs.current[preserved.pageIndex];
      if (el) {
        const deltaTop = el.getBoundingClientRect().top - preserved.prevTop;
        if (Math.abs(deltaTop) > 1) {
          if (isFullscreen) {
            viewport.scrollTop = Math.max(0, viewport.scrollTop + deltaTop);
          } else {
            window.scrollBy({ top: deltaTop });
          }
        }
      }
    }

    const boxAnchor = pendingBoxScrollRef.current;
    if (boxAnchor && canvasSurfaceRef.current) {
      pendingBoxScrollRef.current = null;
      pendingZoomAnchorRef.current = null;
      const vpRect = viewport.getBoundingClientRect();
      const stageRect = canvasSurfaceRef.current.getBoundingClientRect();
      const stageOffsetLeft = stageRect.left - vpRect.left + viewport.scrollLeft;
      const targetX = stageOffsetLeft + boxAnchor.centerXPt * ptToPx;
      viewport.scrollLeft = Math.max(0, targetX - viewport.clientWidth / 2);

      if (isFullscreen) {
        const stageOffsetTop = stageRect.top - vpRect.top + viewport.scrollTop;
        const targetY = stageOffsetTop + boxAnchor.centerYPt * ptToPx;
        viewport.scrollTop = Math.max(0, targetY - viewport.clientHeight / 2);
      } else {
        const docTop = window.scrollY + stageRect.top + boxAnchor.centerYPt * ptToPx;
        window.scrollTo({ top: Math.max(0, docTop - window.innerHeight / 2) });
      }
      return;
    }

    const anchor = pendingZoomAnchorRef.current;
    if (anchor) {
      pendingZoomAnchorRef.current = null;
      const ratio = anchor.newZoom / Math.max(1, anchor.oldZoom);
      const vpRect = viewport.getBoundingClientRect();
      const relX = anchor.clientX - vpRect.left;
      viewport.scrollLeft = Math.max(0, (viewport.scrollLeft + relX) * ratio - relX);
      if (isFullscreen) {
        const relY = anchor.clientY - vpRect.top;
        viewport.scrollTop = Math.max(0, (viewport.scrollTop + relY) * ratio - relY);
      } else if (canvasSurfaceRef.current) {
        const stageRect = canvasSurfaceRef.current.getBoundingClientRect();
        const deltaH = stageRect.height * (1 - 1 / ratio);
        const relStageFrac = Math.max(
          0,
          Math.min(1, (anchor.clientY - stageRect.top) / Math.max(1, stageRect.height))
        );
        window.scrollBy({ top: deltaH * relStageFrac });
      }
    }
  }, [activeDocId, activePageIndex, isFullscreen, ptToPx, zoom]);

  // Resize visible textareas only on zoom, page, or active tab changes (typing resizes in onChange directly)
  useEffect(() => {
    for (const el of textareaRefs.current.values()) {
      el.style.height = 'auto';
      el.style.height = `${el.scrollHeight}px`;
    }
  }, [ptToPx, activePageIndex, activeDocId]);

  const allDetectedRuns = useMemo(
    () => (loadedPdf ? loadedPdf.pages.flatMap((p) => p.detectedRuns) : []),
    [loadedPdf]
  );

  const pageAnnotations = useMemo(
    () => displayedAnnotations.filter((a) => a.pageIndex === activePageIndex),
    [displayedAnnotations, activePageIndex]
  );

  const pageAnnotBuckets = useMemo(() => {
    const whiteouts: WhiteoutAnnotation[] = [];
    const images: ImageAnnotation[] = [];
    const shapes: ShapeAnnotation[] = [];
    const highlights: HighlightAnnotation[] = [];
    const replaceTexts: ReplaceTextAnnotation[] = [];
    const addTexts: AddTextAnnotation[] = [];
    for (const a of pageAnnotations) {
      if (a.type === 'whiteout') whiteouts.push(a);
      else if (a.type === 'image') images.push(a);
      else if (a.type === 'shape') shapes.push(a);
      else if (a.type === 'highlight') highlights.push(a);
      else if (a.type === 'replace-text') replaceTexts.push(a);
      else if (a.type === 'add-text') addTexts.push(a);
    }
    return { whiteouts, images, shapes, highlights, replaceTexts, addTexts };
  }, [pageAnnotations]);

  const replacedRunIdsOnPage = useMemo(() => {
    const set = new Set<string>();
    for (const a of pageAnnotations) {
      if (a.type === 'replace-text' && a.originalRunId) {
        set.add(a.originalRunId);
      }
    }
    return set;
  }, [pageAnnotations]);

  const handledMediaIdsOnPage = useMemo(() => {
    const set = new Set<string>();
    for (const a of pageAnnotations) {
      if (a.type === 'image' && a.originalMediaId) {
        set.add(a.originalMediaId);
      }
    }
    return set;
  }, [pageAnnotations]);

  const searchMatches: PdfDetailedSearchMatch[] = useMemo(() => {
    if (!showFindBar || !findQuery.trim()) return [];
    return findDetailedOccurrencesInPdfText(
      allDetectedRuns,
      displayedAnnotations,
      findQuery,
      findCaseSensitive
    );
  }, [allDetectedRuns, displayedAnnotations, showFindBar, findQuery, findCaseSensitive]);

  const safeFindIndex = useMemo(() => {
    if (searchMatches.length === 0) return 0;
    return ((findIndex % searchMatches.length) + searchMatches.length) % searchMatches.length;
  }, [findIndex, searchMatches.length]);

  const activeSearchMatch = searchMatches[safeFindIndex] ?? null;

  const matchesByTargetId = useMemo(() => {
    const map = new Map<string, Array<{ match: PdfDetailedSearchMatch; globalIndex: number }>>();
    searchMatches.forEach((m, idx) => {
      if (m.pageIndex !== activePageIndex) return;
      const list = map.get(m.targetId) ?? [];
      list.push({ match: m, globalIndex: idx });
      map.set(m.targetId, list);
    });
    return map;
  }, [activePageIndex, searchMatches]);

  // Keep the active search match scrolled smoothly into view (Google Docs behavior)
  useEffect(() => {
    if (!showFindBar || !activeSearchMatch) return;
    if (activeSearchMatch.pageIndex !== activePageIndex) return;
    const raf = window.requestAnimationFrame(() => {
      activeMatchRef.current?.scrollIntoView({
        behavior: 'smooth',
        block: 'center',
        inline: 'center',
      });
    });
    return () => window.cancelAnimationFrame(raf);
  }, [activePageIndex, activeSearchMatch, safeFindIndex, showFindBar]);

  const editCountByPage = useMemo(() => {
    const map = new Map<number, number>();
    for (const a of displayedAnnotations) {
      map.set(a.pageIndex, (map.get(a.pageIndex) ?? 0) + 1);
    }
    return map;
  }, [displayedAnnotations]);

  const openRunForInPlaceEdit = useCallback(
    (run: DetectedPdfTextRun) => {
      const existing = annotations.find(
        (a): a is ReplaceTextAnnotation =>
          a.type === 'replace-text' && a.originalRunId === run.id
      );
      if (existing) {
        pendingFocusIdRef.current = existing.id;
        setSelectedId(existing.id);
        return;
      }

      // Guard multi-column PDF layouts so editing one column never stretches across an adjacent column
      const pageRuns = loadedPdf?.pages[run.pageIndex]?.detectedRuns ?? currentPage?.detectedRuns ?? [];
      let nextSameLineX: number | null = null;
      for (const other of pageRuns) {
        if (other.id === run.id) continue;
        const sameLine = Math.abs(other.yPt - run.yPt) < Math.max(8, run.heightPt * 0.65);
        if (sameLine && other.xPt > run.xPt + run.widthPt - 2) {
          if (nextSameLineX === null || other.xPt < nextSameLineX) {
            nextSameLineX = other.xPt;
          }
        }
      }
      const pageWidth = loadedPdf?.pages[run.pageIndex]?.widthPt ?? currentPage?.widthPt ?? 595;
      const maxRightWidth =
        nextSameLineX !== null
          ? Math.max(run.widthPt + 8, nextSameLineX - run.xPt - 6)
          : Math.max(120, pageWidth - run.xPt - 20);

      const matchedFontSize = Math.max(6, Math.round(run.fontSizePt * 100) / 100);
      const useLoadedRunFace =
        Boolean(run.loadedFontFaceName) &&
        hasFontFaceGlyphCoverage(run.loadedFontFaceName, run.text);
      const matchedStack = buildMatchedFontFamilyStack(
        run.fontFamily,
        run.detectedFontName,
        useLoadedRunFace ? run.loadedFontFaceName : undefined
      );
      const fontPrefix = useLoadedRunFace
        ? ''
        : `${run.italic ? 'italic ' : ''}${run.bold ? '700 ' : '400 '}`;
      const referenceWidthPt = run.naturalWidthPt ?? run.widthPt;
      const measuredWidthPt = measureTextWidthPx(
        run.text,
        `${fontPrefix}${matchedFontSize}px ${matchedStack}`
      );
      let letterSpacingEm: number | undefined;
      if (measuredWidthPt > 0 && run.text.length >= 2) {
        const deltaPerCharPt =
          (referenceWidthPt / (run.scaleX ?? 1) - measuredWidthPt) /
          Math.max(1, run.text.length - 1);
        const rawEm = deltaPerCharPt / Math.max(6, matchedFontSize);
        const clampedEm = Math.max(-0.025, Math.min(0.025, rawEm));
        if (Math.abs(clampedEm) >= 0.002) {
          letterSpacingEm = Number(clampedEm.toFixed(4));
        }
      }

      const fallbackComp = computeFontFallbackCompensation({
        text: run.text,
        targetWidthPt: referenceWidthPt,
        fontSizePt: matchedFontSize,
        fontFamily: run.fontFamily,
        detectedFontName: run.detectedFontName,
        loadedFontFaceName: run.loadedFontFaceName,
        bold: Boolean(run.bold),
        italic: Boolean(run.italic),
        baseScaleX: run.scaleX ?? 1,
      });

      const activeBaselineRatio = measureCssBaselineRatio(
        `${fontPrefix}${matchedFontSize}px ${matchedStack}`,
        1.12
      );
      const alignedYPt =
        matchOriginalStyle && run.baselineYPt !== undefined
          ? Math.max(0, run.baselineYPt - matchedFontSize * activeBaselineRatio)
          : run.yPt;

      const desiredMinWidth = Math.max(
        run.widthPt + 32,
        measuredWidthPt > 0 ? measuredWidthPt + 14 : 0,
        Math.min(140, maxRightWidth)
      );
      const safeWidthPt = Math.min(desiredMinWidth, maxRightWidth);

      const newId = `rep-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`;
      const newAnnot: ReplaceTextAnnotation = {
        id: newId,
        type: 'replace-text',
        pageIndex: run.pageIndex,
        originalRunId: run.id,
        maskXPt: run.xPt,
        maskYPt: run.yPt,
        maskWidthPt: run.widthPt,
        maskHeightPt: run.heightPt,
        maskColor: run.backgroundColor ?? '#FFFFFF',
        xPt: run.xPt,
        yPt: alignedYPt,
        widthPt: safeWidthPt,
        text: run.text,
        fontSizePt: matchOriginalStyle ? matchedFontSize : 12,
        fontFamily: matchOriginalStyle ? run.fontFamily : 'helvetica',
        detectedFontName: matchOriginalStyle ? run.detectedFontName : undefined,
        loadedFontFaceName: matchOriginalStyle ? run.loadedFontFaceName : undefined,
        letterSpacingEm: matchOriginalStyle ? letterSpacingEm : undefined,
        scaleX: matchOriginalStyle ? run.scaleX : undefined,
        fallbackFontSizePt: matchOriginalStyle ? fallbackComp.fallbackFontSizePt : undefined,
        fallbackScaleX: matchOriginalStyle ? fallbackComp.fallbackScaleX : undefined,
        fallbackLetterSpacingEm: matchOriginalStyle ? fallbackComp.fallbackLetterSpacingEm : undefined,
        bold: matchOriginalStyle ? Boolean(run.bold) : false,
        italic: matchOriginalStyle ? Boolean(run.italic) : false,
        underline: false,
        strike: false,
        align: 'left',
        color: matchOriginalStyle ? (run.color ?? '#000000') : '#111827',
      };
      if (matchOriginalStyle) {
        lastTextStyleRef.current = {
          fontFamily: newAnnot.fontFamily,
          detectedFontName: newAnnot.detectedFontName,
          loadedFontFaceName: newAnnot.loadedFontFaceName,
          fontSizePt: newAnnot.fontSizePt,
          scaleX: newAnnot.scaleX,
          fallbackFontSizePt: newAnnot.fallbackFontSizePt,
          fallbackScaleX: newAnnot.fallbackScaleX,
          fallbackLetterSpacingEm: newAnnot.fallbackLetterSpacingEm,
          bold: newAnnot.bold,
          italic: newAnnot.italic,
          underline: false,
          strike: false,
          color: newAnnot.color,
          align: 'left',
        };
      }
      pendingFocusIdRef.current = newId;
      commitAnnotations((prev) => [...prev, newAnnot]);
      setSelectedId(newId);
    },
    [
      annotations,
      commitAnnotations,
      currentPage?.detectedRuns,
      currentPage?.widthPt,
      loadedPdf?.pages,
      matchOriginalStyle,
      setSelectedId,
    ]
  );

  const handleRematchSelectedOriginalStyle = useCallback(() => {
    if (!selectedAnnotation || selectedAnnotation.type !== 'replace-text' || !selectedAnnotation.originalRunId) {
      return;
    }
    const origRun = allDetectedRuns.find((r) => r.id === selectedAnnotation.originalRunId);
    if (!origRun) return;
    const matchedFontSize = Math.max(6, Math.round(origRun.fontSizePt * 100) / 100);
    const fallbackComp = computeFontFallbackCompensation({
      text: origRun.text,
      targetWidthPt: origRun.naturalWidthPt ?? origRun.widthPt,
      fontSizePt: matchedFontSize,
      fontFamily: origRun.fontFamily,
      detectedFontName: origRun.detectedFontName,
      loadedFontFaceName: origRun.loadedFontFaceName,
      bold: Boolean(origRun.bold),
      italic: Boolean(origRun.italic),
      baseScaleX: origRun.scaleX ?? 1,
    });
    commitAnnotations((prev) =>
      prev.map((a) =>
        a.id === selectedAnnotation.id && a.type === 'replace-text'
          ? {
              ...a,
              fontFamily: origRun.fontFamily,
              detectedFontName: origRun.detectedFontName,
              loadedFontFaceName: origRun.loadedFontFaceName,
              fontSizePt: matchedFontSize,
              scaleX: origRun.scaleX,
              fallbackFontSizePt: fallbackComp.fallbackFontSizePt,
              fallbackScaleX: fallbackComp.fallbackScaleX,
              fallbackLetterSpacingEm: fallbackComp.fallbackLetterSpacingEm,
              bold: Boolean(origRun.bold),
              italic: Boolean(origRun.italic),
              underline: false,
              strike: false,
              color: origRun.color ?? '#000000',
            }
          : a
      )
    );
  }, [allDetectedRuns, commitAnnotations, selectedAnnotation]);

  const openMediaForDirectEdit = useCallback(
    (media: DetectedPdfMediaItem) => {
      const existing = annotations.find(
        (a): a is ImageAnnotation => a.type === 'image' && a.originalMediaId === media.id
      );
      if (existing) {
        setSelectedId(existing.id);
        return;
      }
      const newId = `img-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`;
      const imgAnnot: ImageAnnotation = {
        id: newId,
        type: 'image',
        pageIndex: media.pageIndex,
        xPt: media.xPt,
        yPt: media.yPt,
        widthPt: media.widthPt,
        heightPt: media.heightPt,
        src: media.previewDataUrl,
        opacity: 1,
        label: 'PDF Graphic',
        originalMediaId: media.id,
        maskXPt: media.xPt,
        maskYPt: media.yPt,
        maskWidthPt: media.widthPt,
        maskHeightPt: media.heightPt,
        maskColor: media.maskColor,
        deleted: false,
      };
      commitAnnotations((prev) => [...prev, imgAnnot]);
      setSelectedId(newId);
    },
    [annotations, commitAnnotations]
  );

  const handleInsertImageFile = useCallback(
    async (file: File) => {
      if (!currentPage) return;
      if (!isAllowedUploadImageFile(file)) {
        setErrorMsg(`Unsupported image "${file.name}". Please choose a PNG, JPG, or WebP file.`);
        return;
      }
      if (file.size > MAX_UPLOAD_FILE_BYTES) {
        setErrorMsg(`"${file.name}" exceeds the 150 MB browser limit.`);
        return;
      }
      try {
        const { src, widthPx, heightPx } = await readImageFileAsPdfReadyDataUrl(file);
        const maxW = Math.min(220, currentPage.widthPt * 0.42);
        const maxH = Math.min(220, currentPage.heightPt * 0.36);
        const scale = Math.min(maxW / widthPx, maxH / heightPx, 1);
        const widthPt = Math.max(36, Math.round(widthPx * scale));
        const heightPt = Math.max(36, Math.round(heightPx * scale));
        const newId = `img-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`;
        const imgAnnot: ImageAnnotation = {
          id: newId,
          type: 'image',
          pageIndex: activePageIndex,
          xPt: Math.round((currentPage.widthPt - widthPt) / 2),
          yPt: Math.round(Math.min(currentPage.heightPt * 0.25, (currentPage.heightPt - heightPt) / 2)),
          widthPt,
          heightPt,
          src,
          opacity: 1,
          label: file.name,
        };
        commitAnnotations((prev) => [...prev, imgAnnot]);
        setSelectedId(newId);
        setActiveTool('select');
      } catch {
        setErrorMsg('Could not insert that image. Try a PNG, JPG, or WebP file.');
      }
    },
    [activePageIndex, commitAnnotations, currentPage]
  );

  const handleReplaceSelectedImageFile = useCallback(
    async (file: File) => {
      if (!selectedAnnotation || selectedAnnotation.type !== 'image') return;
      if (!isAllowedUploadImageFile(file)) {
        setErrorMsg(`Unsupported image "${file.name}". Please choose a PNG, JPG, or WebP file.`);
        return;
      }
      if (file.size > MAX_UPLOAD_FILE_BYTES) {
        setErrorMsg(`"${file.name}" exceeds the 150 MB browser limit.`);
        return;
      }
      try {
        const { src } = await readImageFileAsPdfReadyDataUrl(file);
        patchSelected({ src, deleted: false, label: file.name });
      } catch {
        setErrorMsg('Could not load replacement image.');
      }
    },
    [patchSelected, selectedAnnotation]
  );

  const handleInsertShape = useCallback(
    (kind: EditorShapeKind) => {
      if (!currentPage) return;
      const isLineLike = kind === 'line' || kind === 'arrow';
      const isBadgeLike = kind === 'check' || kind === 'cross' || kind === 'star';
      const widthPt = isLineLike ? 140 : isBadgeLike ? 42 : 120;
      const heightPt = isLineLike ? 22 : isBadgeLike ? 42 : 76;
      const defaultStroke =
        kind === 'check'
          ? '#15803D'
          : kind === 'cross'
          ? '#B91C1C'
          : kind === 'star'
          ? '#D97706'
          : '#1D4ED8';
      const defaultFill =
        kind === 'star'
          ? '#FEF08A'
          : kind === 'check'
          ? '#DCFCE7'
          : kind === 'cross'
          ? '#FEE2E2'
          : null;

      const newId = `shp-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`;
      const shapeAnnot: ShapeAnnotation = {
        id: newId,
        type: 'shape',
        pageIndex: activePageIndex,
        kind,
        xPt: Math.round((currentPage.widthPt - widthPt) / 2),
        yPt: Math.round(Math.min(currentPage.heightPt * 0.3, (currentPage.heightPt - heightPt) / 2)),
        widthPt,
        heightPt,
        strokeColor: defaultStroke,
        fillColor: defaultFill,
        strokeWidth: isBadgeLike ? 2.5 : 2,
        opacity: 1,
      };
      commitAnnotations((prev) => [...prev, shapeAnnot]);
      setSelectedId(newId);
      setShowShapeMenu(false);
      setActiveTool('select');
    },
    [activePageIndex, commitAnnotations, currentPage]
  );

  const jumpToSearchMatch = useCallback(
    (nextIdx: number) => {
      if (searchMatches.length === 0) return;
      const safe = ((nextIdx % searchMatches.length) + searchMatches.length) % searchMatches.length;
      setFindIndex(safe);
      const match = searchMatches[safe];
      setActivePageIndex(match.pageIndex);
      if (match.source === 'annotation') {
        setSelectedId(match.targetId);
      }
    },
    [searchMatches, setActivePageIndex, setSelectedId]
  );

  const handleReplaceCurrentMatch = useCallback(() => {
    if (searchMatches.length === 0 || !findQuery.trim()) return;
    const safe = ((findIndex % searchMatches.length) + searchMatches.length) % searchMatches.length;
    const match = searchMatches[safe];

    if (match.source === 'native-run') {
      const run = allDetectedRuns.find((r) => r.id === match.targetId);
      if (!run) return;
      const replacedText = replaceSingleOccurrenceInText(
        run.text,
        match.charStart,
        match.charEnd,
        replaceQuery
      );
      const newAnnot: ReplaceTextAnnotation = {
        id: `rep-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
        type: 'replace-text',
        pageIndex: run.pageIndex,
        originalRunId: run.id,
        maskXPt: run.xPt,
        maskYPt: run.yPt,
        maskWidthPt: run.widthPt,
        maskHeightPt: run.heightPt,
        maskColor: run.backgroundColor ?? '#FFFFFF',
        xPt: run.xPt,
        yPt: run.yPt,
        widthPt: Math.max(run.widthPt + 48, 160),
        text: replacedText,
        fontSizePt: Math.max(6, Math.round(run.fontSizePt * 100) / 100),
        fontFamily: run.fontFamily,
        detectedFontName: run.detectedFontName,
        loadedFontFaceName: run.loadedFontFaceName,
        bold: Boolean(run.bold),
        italic: Boolean(run.italic),
        underline: false,
        color: run.color ?? '#000000',
      };
      commitAnnotations((prev) => [...prev, newAnnot]);
      setActivePageIndex(run.pageIndex);
      setSelectedId(newAnnot.id);
    } else {
      commitAnnotations((prev) =>
        prev.map((a) =>
          a.id === match.targetId && (a.type === 'replace-text' || a.type === 'add-text')
            ? {
                ...a,
                text: replaceSingleOccurrenceInText(
                  a.text,
                  match.charStart,
                  match.charEnd,
                  replaceQuery
                ),
              }
            : a
        )
      );
      setActivePageIndex(match.pageIndex);
      setSelectedId(match.targetId);
    }
  }, [
    allDetectedRuns,
    commitAnnotations,
    findIndex,
    findQuery,
    replaceQuery,
    searchMatches,
    setActivePageIndex,
    setSelectedId,
  ]);

  const handleReplaceAllMatches = useCallback(() => {
    if (!findQuery.trim()) return;
    const res = replaceAllInPdfPages(
      allDetectedRuns,
      annotations,
      findQuery,
      replaceQuery,
      findCaseSensitive
    );
    if (res.replacementsCount > 0) {
      commitAnnotations(() => res.annotations);
    }
  }, [allDetectedRuns, annotations, commitAnnotations, findCaseSensitive, findQuery, replaceQuery]);

  // Pointer helpers on PDF page canvas
  const clientToPagePt = useCallback(
    (clientX: number, clientY: number) => {
      const rect = canvasSurfaceRef.current?.getBoundingClientRect();
      if (!rect || !currentPage) return { xPt: 0, yPt: 0 };
      const xPt = Math.max(0, Math.min(currentPage.widthPt, (clientX - rect.left) / ptToPx));
      const yPt = Math.max(0, Math.min(currentPage.heightPt, (clientY - rect.top) / ptToPx));
      return { xPt, yPt };
    },
    [currentPage, ptToPx]
  );

  const placeTextBoxAt = useCallback(
    async (xPt: number, yPt: number, autoSampleBackground: boolean) => {
      if (!currentPage) return;
      let inkColor = '#111827';
      let backgroundColor: string | null = null;
      if (autoSampleBackground) {
        try {
          const sampled = await sampleRegionColorsFromPreviewDataUrl(
            currentPage.previewDataUrl,
            currentPage.widthPt,
            currentPage.heightPt,
            Math.max(0, xPt - 4),
            Math.max(0, yPt - 4),
            80,
            24
          );
          inkColor = sampled.inkColor;
          backgroundColor = sampled.backgroundColor;
        } catch {
          // Use defaults
        }
      }

      // Inherit matched style from the last edited text or the closest PDF line on this page
      let inheritedFontFamily: PdfFontFamily = 'helvetica';
      let inheritedDetectedFontName: string | undefined;
      let inheritedLoadedFace: string | undefined;
      let inheritedFontSizePt = 12;
      let inheritedScaleX: number | undefined;
      let inheritedFallbackFontSizePt: number | undefined;
      let inheritedFallbackScaleX: number | undefined;
      let inheritedFallbackLetterSpacingEm: number | undefined;
      let inheritedBold = false;
      let inheritedItalic = false;
      let inheritedUnderline = false;
      let inheritedStrike = false;
      let inheritedColor = inkColor;
      let inheritedAlign: 'left' | 'center' | 'right' = 'left';

      if (matchOriginalStyle) {
        if (lastTextStyleRef.current) {
          inheritedFontFamily = lastTextStyleRef.current.fontFamily;
          inheritedDetectedFontName = lastTextStyleRef.current.detectedFontName;
          inheritedLoadedFace = lastTextStyleRef.current.loadedFontFaceName;
          inheritedFontSizePt = lastTextStyleRef.current.fontSizePt;
          inheritedScaleX = lastTextStyleRef.current.scaleX;
          inheritedFallbackFontSizePt = lastTextStyleRef.current.fallbackFontSizePt;
          inheritedFallbackScaleX = lastTextStyleRef.current.fallbackScaleX;
          inheritedFallbackLetterSpacingEm = lastTextStyleRef.current.fallbackLetterSpacingEm;
          inheritedBold = lastTextStyleRef.current.bold;
          inheritedItalic = lastTextStyleRef.current.italic;
          inheritedUnderline = Boolean(lastTextStyleRef.current.underline);
          inheritedStrike = Boolean(lastTextStyleRef.current.strike);
          inheritedColor = lastTextStyleRef.current.color;
          inheritedAlign = lastTextStyleRef.current.align;
        } else if (currentPage.detectedRuns.length > 0) {
          let bestRun = currentPage.detectedRuns[0];
          let bestScore = Infinity;
          for (const run of currentPage.detectedRuns) {
            const score = Math.abs(run.yPt - yPt) * 2 + Math.abs(run.xPt - xPt) * 0.25;
            if (score < bestScore) {
              bestScore = score;
              bestRun = run;
            }
          }
          if (bestRun) {
            inheritedFontFamily = bestRun.fontFamily;
            inheritedDetectedFontName = bestRun.detectedFontName;
            inheritedLoadedFace = bestRun.loadedFontFaceName;
            inheritedFontSizePt = Math.max(6, Math.round(bestRun.fontSizePt * 100) / 100);
            inheritedScaleX = bestRun.scaleX;
            inheritedBold = Boolean(bestRun.bold);
            inheritedItalic = Boolean(bestRun.italic);
            inheritedColor = bestRun.color ?? inkColor;
          }
        }
      }

      const newId = `txt-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`;
      const box: AddTextAnnotation = {
        id: newId,
        type: 'add-text',
        pageIndex: activePageIndex,
        xPt: Math.max(12, Math.min(currentPage.widthPt - 150, xPt)),
        yPt: Math.max(12, Math.min(currentPage.heightPt - 36, yPt)),
        widthPt: 220,
        text: '',
        fontSizePt: inheritedFontSizePt,
        fontFamily: inheritedFontFamily,
        detectedFontName: inheritedDetectedFontName,
        loadedFontFaceName: inheritedLoadedFace,
        scaleX: inheritedScaleX,
        fallbackFontSizePt: inheritedFallbackFontSizePt,
        fallbackScaleX: inheritedFallbackScaleX,
        fallbackLetterSpacingEm: inheritedFallbackLetterSpacingEm,
        bold: inheritedBold,
        italic: inheritedItalic,
        underline: inheritedUnderline,
        strike: inheritedStrike,
        color: inheritedColor,
        backgroundColor,
        align: inheritedAlign,
      };
      pendingFocusIdRef.current = newId;
      commitAnnotations((prev) => [...prev, box]);
      setSelectedId(newId);
      setActiveTool('select');
    },
    [activePageIndex, commitAnnotations, currentPage, matchOriginalStyle, setSelectedId]
  );

  // Google Docs-style "+ Next Item" below an existing text/list line with generous list spacing & identical styling
  const handleAddNextMatchingLine = useCallback(() => {
    if (!currentPage || !selectedAnnotation) return;
    if (selectedAnnotation.type !== 'replace-text' && selectedAnnotation.type !== 'add-text') return;

    const currentEl = textareaRefs.current.get(selectedAnnotation.id);
    const measuredHeightPt = currentEl ? currentEl.scrollHeight / Math.max(0.25, ptToPx) : 0;
    const lineCount = Math.max(1, selectedAnnotation.text.split(/\r?\n/).length);
    const isListItem = Boolean(parseListPrefix(selectedAnnotation.text));
    const perLineHeight = selectedAnnotation.fontSizePt * (isListItem ? 1.48 : 1.3);
    const fallbackHeightPt = lineCount * perLineHeight;
    const boxHeightPt = Math.max(measuredHeightPt, fallbackHeightPt);
    const lineStepPt = Math.max(
      selectedAnnotation.fontSizePt * (isListItem ? 1.65 : 1.42),
      boxHeightPt + (isListItem ? 7 : 5)
    );
    const nextYPt = Math.min(
      currentPage.heightPt - Math.max(20, selectedAnnotation.fontSizePt * 1.5),
      selectedAnnotation.yPt + lineStepPt
    );

    const nextText = autoListContinuation
      ? suggestNextListLinePrefix(selectedAnnotation.text)
      : '';

    const newId = `txt-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`;
    const nextBox: AddTextAnnotation = {
      id: newId,
      type: 'add-text',
      pageIndex: selectedAnnotation.pageIndex,
      xPt: selectedAnnotation.xPt,
      yPt: nextYPt,
      widthPt: Math.max(140, selectedAnnotation.widthPt),
      text: nextText,
      fontSizePt: matchOriginalStyle ? selectedAnnotation.fontSizePt : 12,
      fontFamily: matchOriginalStyle ? selectedAnnotation.fontFamily : 'helvetica',
      detectedFontName: matchOriginalStyle ? selectedAnnotation.detectedFontName : undefined,
      loadedFontFaceName: matchOriginalStyle ? selectedAnnotation.loadedFontFaceName : undefined,
      letterSpacingEm: matchOriginalStyle ? selectedAnnotation.letterSpacingEm : undefined,
      scaleX: matchOriginalStyle ? selectedAnnotation.scaleX : undefined,
      fallbackFontSizePt: matchOriginalStyle ? selectedAnnotation.fallbackFontSizePt : undefined,
      fallbackScaleX: matchOriginalStyle ? selectedAnnotation.fallbackScaleX : undefined,
      fallbackLetterSpacingEm: matchOriginalStyle
        ? selectedAnnotation.fallbackLetterSpacingEm
        : undefined,
      bold: matchOriginalStyle ? selectedAnnotation.bold : false,
      italic: matchOriginalStyle ? selectedAnnotation.italic : false,
      underline: matchOriginalStyle ? selectedAnnotation.underline : false,
      strike: matchOriginalStyle ? selectedAnnotation.strike : false,
      color: matchOriginalStyle ? selectedAnnotation.color : '#111827',
      backgroundColor:
        selectedAnnotation.type === 'add-text' ? selectedAnnotation.backgroundColor : null,
      align: matchOriginalStyle ? (selectedAnnotation.align ?? 'left') : 'left',
    };

    pendingFocusIdRef.current = newId;
    commitAnnotations((prev) => [...prev, nextBox]);
    setSelectedId(newId);
    setActiveTool('select');
  }, [
    autoListContinuation,
    commitAnnotations,
    currentPage,
    matchOriginalStyle,
    ptToPx,
    selectedAnnotation,
    setSelectedId,
  ]);

  // Shared Google Docs-style keyboard handler inside textareas (Enter auto-numbering, Ctrl+Enter next block, Tab indent)
  const handleTextAreaKeyDown = useCallback(
    (e: React.KeyboardEvent<HTMLTextAreaElement>, annotId: string) => {
      if ((e.ctrlKey || e.metaKey) && e.key === 'Enter') {
        e.preventDefault();
        handleAddNextMatchingLine();
        return;
      }

      if (!autoListContinuation) return;

      const el = e.currentTarget;
      const selStart = el.selectionStart ?? el.value.length;
      const selEnd = el.selectionEnd ?? el.value.length;

      if (e.key === 'Enter' && !e.shiftKey && !e.ctrlKey && !e.metaKey && !e.altKey) {
        const cont = computeEnterListContinuation(el.value, selStart, selEnd);
        if (cont.handled) {
          e.preventDefault();
          updateAnnotationsSilent((prev) =>
            prev.map((a) =>
              a.id === annotId && (a.type === 'replace-text' || a.type === 'add-text')
                ? { ...a, text: cont.nextValue }
                : a
            )
          );
          window.requestAnimationFrame(() => {
            const node = textareaRefs.current.get(annotId);
            if (node) {
              node.setSelectionRange(cont.nextCursor, cont.nextCursor);
              node.style.height = 'auto';
              node.style.height = `${node.scrollHeight}px`;
            }
          });
          return;
        }
      }

      if (e.key === 'Tab' && !e.ctrlKey && !e.metaKey && !e.altKey) {
        const lineStart = el.value.lastIndexOf('\n', Math.max(0, selStart - 1)) + 1;
        const lineEndRaw = el.value.indexOf('\n', selStart);
        const lineEnd = lineEndRaw === -1 ? el.value.length : lineEndRaw;
        const currentLine = el.value.slice(lineStart, lineEnd);
        if (!parseListPrefix(currentLine)) return;

        e.preventDefault();
        let nextLine = currentLine;
        let delta = 0;
        if (e.shiftKey) {
          if (currentLine.startsWith('  ')) {
            nextLine = currentLine.slice(2);
            delta = -2;
          } else if (currentLine.startsWith(' ')) {
            nextLine = currentLine.slice(1);
            delta = -1;
          }
        } else {
          nextLine = `  ${currentLine}`;
          delta = 2;
        }
        if (delta === 0) return;

        const nextText = el.value.slice(0, lineStart) + nextLine + el.value.slice(lineEnd);
        const nextPos = Math.max(lineStart, selStart + delta);
        updateAnnotationsSilent((prev) =>
          prev.map((a) =>
            a.id === annotId && (a.type === 'replace-text' || a.type === 'add-text')
              ? { ...a, text: nextText }
              : a
          )
        );
        window.requestAnimationFrame(() => {
          const node = textareaRefs.current.get(annotId);
          if (node) {
            node.setSelectionRange(nextPos, nextPos);
            node.style.height = 'auto';
            node.style.height = `${node.scrollHeight}px`;
          }
        });
      }
    },
    [autoListContinuation, handleAddNextMatchingLine, updateAnnotationsSilent]
  );

  const zoomDragAltRef = useRef(false);
  const zoomDragClickRef = useRef<{ clientX: number; clientY: number } | null>(null);

  const handleCanvasPointerDown = (e: React.PointerEvent<HTMLDivElement>) => {
    setShowShapeMenu(false);
    if (e.target !== e.currentTarget && activeTool === 'select') return;
    blurFocusedField();
    if (isPreviewingHistory && activeTool !== 'zoom-area') return;
    const { xPt, yPt } = clientToPagePt(e.clientX, e.clientY);

    if (activeTool === 'select') {
      selectElement(null);
      return;
    }

    if (activeTool === 'add-text') {
      void placeTextBoxAt(xPt, yPt, false);
      return;
    }

    if (
      activeTool === 'lift' ||
      activeTool === 'whiteout' ||
      activeTool === 'highlight' ||
      activeTool === 'zoom-area'
    ) {
      if (activeTool === 'zoom-area') {
        zoomDragAltRef.current = e.altKey;
        zoomDragClickRef.current = { clientX: e.clientX, clientY: e.clientY };
      }
      setDrawDraft({ startXPt: xPt, startYPt: yPt, currXPt: xPt, currYPt: yPt });
    }
  };

  const handleCanvasDoubleClick = (e: React.MouseEvent<HTMLDivElement>) => {
    if (isPreviewingHistory || activeTool !== 'select' || e.target !== e.currentTarget) return;
    const { xPt, yPt } = clientToPagePt(e.clientX, e.clientY);
    void placeTextBoxAt(xPt, yPt, Boolean(currentPage?.isRasterPage));
  };

  const handleGlobalPointerMove = useCallback(
    (clientX: number, clientY: number, shiftKey: boolean) => {
      if (drawDraft) {
        const { xPt, yPt } = clientToPagePt(clientX, clientY);
        setDrawDraft((d) => (d ? { ...d, currXPt: xPt, currYPt: yPt } : null));
        return;
      }

      const drag = dragRef.current;
      if (!drag || !currentPage) return;
      const dxPt = (clientX - drag.startClientX) / ptToPx;
      const dyPt = (clientY - drag.startClientY) / ptToPx;
      if (Math.abs(dxPt) > 0.25 || Math.abs(dyPt) > 0.25) {
        drag.didMutate = true;
      }

      updateAnnotationsSilent((prev) =>
        prev.map((item) => {
          if (item.id !== drag.id) return item;
          const orig = drag.origAnnot;
          if (drag.mode === 'move') {
            if (
              item.type === 'whiteout' ||
              item.type === 'highlight' ||
              item.type === 'image' ||
              item.type === 'shape'
            ) {
              const o = orig as WhiteoutAnnotation | HighlightAnnotation | ImageAnnotation | ShapeAnnotation;
              return {
                ...item,
                xPt: Math.max(0, Math.min(currentPage.widthPt - item.widthPt, o.xPt + dxPt)),
                yPt: Math.max(0, Math.min(currentPage.heightPt - item.heightPt, o.yPt + dyPt)),
              };
            }
            const o = orig as AddTextAnnotation | ReplaceTextAnnotation;
            return {
              ...item,
              xPt: Math.max(0, Math.min(currentPage.widthPt - 40, o.xPt + dxPt)),
              yPt: Math.max(0, Math.min(currentPage.heightPt - 16, o.yPt + dyPt)),
            };
          } else {
            if (item.type === 'image') {
              const o = orig as ImageAnnotation;
              const nextW = Math.max(20, o.widthPt + dxPt);
              const ratio = o.heightPt / Math.max(1, o.widthPt);
              const nextH = shiftKey ? Math.max(20, o.heightPt + dyPt) : Math.max(20, nextW * ratio);
              return { ...item, widthPt: nextW, heightPt: nextH };
            }
            if (item.type === 'whiteout' || item.type === 'highlight' || item.type === 'shape') {
              const o = orig as WhiteoutAnnotation | HighlightAnnotation | ShapeAnnotation;
              return {
                ...item,
                widthPt: Math.max(16, o.widthPt + dxPt),
                heightPt: Math.max(10, o.heightPt + dyPt),
              };
            }
            const o = orig as AddTextAnnotation | ReplaceTextAnnotation;
            return {
              ...item,
              widthPt: Math.max(60, o.widthPt + dxPt),
            };
          }
        })
      );
    },
    [clientToPagePt, currentPage, drawDraft, ptToPx, updateAnnotationsSilent]
  );

  const handleGlobalPointerUp = useCallback(async () => {
    if (drawDraft && currentPage) {
      const xPt = Math.min(drawDraft.startXPt, drawDraft.currXPt);
      const yPt = Math.min(drawDraft.startYPt, drawDraft.currYPt);
      const rawW = Math.abs(drawDraft.currXPt - drawDraft.startXPt);
      const rawH = Math.abs(drawDraft.currYPt - drawDraft.startYPt);
      setDrawDraft(null);

      if (activeTool === 'zoom-area') {
        const viewport = stageViewportRef.current;
        if (rawW < 8 && rawH < 8) {
          const clickPt = zoomDragClickRef.current;
          const factor = zoomDragAltRef.current ? 1 / 1.35 : 1.35;
          applyAnchoredZoom(zoom * factor, clickPt?.clientX, clickPt?.clientY);
        } else if (viewport) {
          const availW = Math.max(240, viewport.clientWidth - 48);
          const availH = Math.max(200, viewport.clientHeight - 48);
          const boxPxW = Math.max(20, rawW * ptToPx);
          const boxPxH = Math.max(20, rawH * ptToPx);
          const scaleFactor = Math.min(availW / boxPxW, availH / boxPxH);
          const nextZoom = Math.max(50, Math.min(300, Math.round(zoom * scaleFactor)));
          pendingBoxScrollRef.current = {
            centerXPt: xPt + rawW / 2,
            centerYPt: yPt + rawH / 2,
            zoom: nextZoom,
          };
          setZoom(nextZoom);
        }
        zoomDragClickRef.current = null;
        return;
      }

      // Ignore tiny accidental clicks without dragging (< 4pt)
      if (rawW < 4 && rawH < 4) return;
      const widthPt = Math.max(20, rawW);
      const heightPt = Math.max(14, rawH);

      if (activeTool === 'lift') {
        try {
          const { src, maskColor } = await cropRegionFromPreviewDataUrl(
            currentPage.previewDataUrl,
            currentPage.widthPt,
            currentPage.heightPt,
            xPt,
            yPt,
            widthPt,
            heightPt
          );
          const newId = `lift-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`;
          const lifted: ImageAnnotation = {
            id: newId,
            type: 'image',
            pageIndex: activePageIndex,
            xPt,
            yPt,
            widthPt,
            heightPt,
            src,
            opacity: 1,
            label: 'Lifted Region',
            maskXPt: xPt,
            maskYPt: yPt,
            maskWidthPt: widthPt,
            maskHeightPt: heightPt,
            maskColor,
            deleted: false,
          };
          commitAnnotations((prev) => [...prev, lifted]);
          selectElement(newId);
          setActiveTool('select');
        } catch {
          setErrorMsg('Could not lift selected area.');
        }
        return;
      }

      if (activeTool === 'whiteout') {
        let matchedColor = '#FFFFFF';
        try {
          const sampled = await sampleRegionColorsFromPreviewDataUrl(
            currentPage.previewDataUrl,
            currentPage.widthPt,
            currentPage.heightPt,
            xPt,
            yPt,
            widthPt,
            heightPt
          );
          matchedColor = sampled.backgroundColor;
        } catch {
          // Fallback to pure white
        }
        const w: WhiteoutAnnotation = {
          id: `wo-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
          type: 'whiteout',
          pageIndex: activePageIndex,
          xPt,
          yPt,
          widthPt,
          heightPt,
          fillColor: matchedColor,
        };
        commitAnnotations((prev) => [...prev, w]);
        selectElement(w.id);
        setActiveTool('select');
      } else if (activeTool === 'highlight') {
        const h: HighlightAnnotation = {
          id: `hl-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
          type: 'highlight',
          pageIndex: activePageIndex,
          xPt,
          yPt,
          widthPt,
          heightPt,
          color: '#FDE047',
          opacity: 0.35,
        };
        commitAnnotations((prev) => [...prev, h]);
        selectElement(h.id);
        setActiveTool('select');
      }
      return;
    }

    if (dragRef.current) {
      const { snapshotBeforeDrag, didMutate } = dragRef.current;
      dragRef.current = null;
      setIsDraggingOverlay(false);
      if (didMutate) {
        updateActiveDoc((doc) => ({
          ...doc,
          history: {
            past: [...doc.history.past.slice(-60), snapshotBeforeDrag],
            present: doc.history.present,
            future: [],
          },
        }));
      }
    }
  }, [
    activePageIndex,
    activeTool,
    applyAnchoredZoom,
    commitAnnotations,
    currentPage,
    drawDraft,
    ptToPx,
    selectElement,
    setZoom,
    updateActiveDoc,
    zoom,
  ]);

  // Attach window-level pointer listeners while dragging/drawing so cursor leaving canvas never leaves drag stuck
  useEffect(() => {
    if (!isDraggingOverlay && drawDraft === null) return;
    const onMove = (ev: PointerEvent) => {
      handleGlobalPointerMove(ev.clientX, ev.clientY, ev.shiftKey);
    };
    const onUp = () => {
      void handleGlobalPointerUp();
    };
    window.addEventListener('pointermove', onMove);
    window.addEventListener('pointerup', onUp);
    window.addEventListener('pointercancel', onUp);
    return () => {
      window.removeEventListener('pointermove', onMove);
      window.removeEventListener('pointerup', onUp);
      window.removeEventListener('pointercancel', onUp);
    };
  }, [drawDraft, handleGlobalPointerMove, handleGlobalPointerUp, isDraggingOverlay]);

  const startOverlayDrag = (
    e: React.PointerEvent,
    annot: PdfPageAnnotation,
    mode: 'move' | 'resize'
  ) => {
    if (isPreviewingHistory) return;
    e.stopPropagation();
    blurFocusedField();
    selectElement(annot.id);
    setIsDraggingOverlay(true);
    dragRef.current = {
      mode,
      id: annot.id,
      startClientX: e.clientX,
      startClientY: e.clientY,
      origAnnot: { ...annot },
      snapshotBeforeDrag: cloneAnnotations(history.present),
      didMutate: false,
    };
  };

  if (!loadedPdf) {
    return (
      <div className="space-y-4">
        {loadingProgress && (
          <ToolProgressBar message={loadingProgress.label} ratio={loadingProgress.ratio} />
        )}
        {errorMsg && (
          <div
            role="alert"
            className="rounded-lg border border-red-200 bg-red-50 px-4 py-2.5 text-xs font-medium text-[#B91C1C]"
          >
            {errorMsg}
          </div>
        )}
        <ToolDropZone
          title="Open a PDF or Image to edit text, graphics, and icons directly"
          subtitle="Click any text line to edit in-place with matched font and color, drag or delete embedded logos and images, lift regions from scans/photos, or insert shapes and text — 100% locally in your browser."
          accept={ACCEPTED_IMPORT_TYPES}
          buttonLabel="Choose PDF or Image"
          sessionQueue={sessionQueue}
          onSessionItemPicked={(item) => void loadPdfBytes(item.name, item.originalBytes, 'pdf')}
          onFilesPicked={(files) => void handleFilesSelected(files)}
        />
      </div>
    );
  }

  return (
    <div
      ref={editorRootRef}
      data-testid="pdf-editor-root"
      onFocusCapture={(e) => {
        const el = e.target as HTMLElement | null;
        if (
          el &&
          (el.tagName === 'TEXTAREA' ||
            (el.tagName === 'INPUT' &&
              ['text', 'search', 'number'].includes((el as HTMLInputElement).type)))
        ) {
          setIsMobileInputFocused(true);
        }
      }}
      onBlurCapture={(e) => {
        const next = e.relatedTarget as HTMLElement | null;
        if (
          !next ||
          (next.tagName !== 'TEXTAREA' &&
            !(
              next.tagName === 'INPUT' &&
              ['text', 'search', 'number'].includes((next as HTMLInputElement).type)
            ))
        ) {
          setIsMobileInputFocused(false);
        }
      }}
      className={
        isFullscreen
          ? 'fixed inset-0 z-50 flex flex-col gap-3 overflow-y-auto bg-[#F7F8FA] p-3 sm:p-5'
          : 'space-y-3'
      }
    >
      {/* Hidden File Inputs */}
      <input
        ref={openAnotherInputRef}
        type="file"
        multiple
        accept={ACCEPTED_IMPORT_TYPES}
        className="sr-only"
        aria-label="Open another PDF or image file to edit"
        onChange={(e) => {
          const list = Array.from(e.target.files ?? []);
          if (list.length > 0) void handleFilesSelected(list);
          e.target.value = '';
        }}
      />
      <input
        ref={insertImageInputRef}
        type="file"
        accept="image/png,image/jpeg,image/webp,.png,.jpg,.jpeg,.webp"
        className="sr-only"
        aria-label="Insert image onto current page"
        onChange={(e) => {
          const file = e.target.files?.[0];
          if (file) void handleInsertImageFile(file);
          e.target.value = '';
        }}
      />
      <input
        ref={replaceImageInputRef}
        type="file"
        accept="image/png,image/jpeg,image/webp,.png,.jpg,.jpeg,.webp"
        className="sr-only"
        aria-label="Replace selected image"
        onChange={(e) => {
          const file = e.target.files?.[0];
          if (file) void handleReplaceSelectedImageFile(file);
          e.target.value = '';
        }}
      />

      {loadingProgress && (
        <ToolProgressBar message={loadingProgress.label} ratio={loadingProgress.ratio} />
      )}

      {/* Multi-File Open Tabs Strip (auto-hidden on mobile when only 1 doc is open to maximize canvas space) */}
      {openDocs.length > 0 && (
        <div
          role="tablist"
          aria-label="Open PDF editor documents"
          data-testid="pdf-editor-tabs"
          className={`items-center gap-1.5 overflow-x-auto rounded-xl border border-[#E4E7EC] bg-white px-2 py-1.5 ${
            openDocs.length > 1 ? 'flex' : 'hidden md:flex'
          }`}
        >
          {openDocs.map((docTab) => {
            const isTabActive = docTab.id === activeDoc?.id;
            const tabEdits = docTab.history.present.length;
            return (
              <div
                key={docTab.id}
                className={`group inline-flex max-w-[230px] shrink-0 items-center gap-1 rounded-lg border px-2 py-1 text-xs transition-colors ${
                  isTabActive
                    ? 'border-[#1D4ED8] bg-[#EFF6FF] font-semibold text-[#1D4ED8]'
                    : 'border-transparent bg-[#F9FAFB] font-medium text-[#4B5563] hover:border-[#D0D5DD] hover:text-[#111827]'
                }`}
              >
                <button
                  type="button"
                  role="tab"
                  aria-selected={isTabActive}
                  onClick={() => {
                    blurFocusedField();
                    setActiveDocId(docTab.id);
                    flushDraftSyncNow();
                  }}
                  title={docTab.loadedPdf.filename}
                  className="flex min-w-0 items-center gap-1.5 text-left"
                >
                  <FileText className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
                  <span className="truncate">{docTab.loadedPdf.filename}</span>
                  {tabEdits > 0 && (
                    <span className="shrink-0 rounded-full bg-[#1D4ED8]/10 px-1.5 py-0.2 font-mono text-[10px] text-[#1D4ED8] tabular-nums">
                      {tabEdits}
                    </span>
                  )}
                </button>
                <button
                  type="button"
                  onClick={(e) => {
                    e.stopPropagation();
                    closeDocTab(docTab.id);
                  }}
                  aria-label={`Close ${docTab.loadedPdf.filename}`}
                  className="ml-0.5 shrink-0 rounded p-0.5 opacity-65 hover:bg-white hover:text-[#DC2626] hover:opacity-100"
                >
                  <X className="h-3 w-3" aria-hidden="true" />
                </button>
              </div>
            );
          })}
          <button
            type="button"
            onClick={() => openAnotherInputRef.current?.click()}
            data-testid="pdf-open-another-tab-btn"
            title="Open another PDF or image in a new editor tab"
            className="inline-flex h-7 shrink-0 items-center gap-1 rounded-lg border border-dashed border-[#CBD5E1] px-2.5 text-xs font-medium text-[#4B5563] hover:border-[#1D4ED8] hover:text-[#1D4ED8] whitespace-nowrap"
          >
            <Plus className="h-3.5 w-3.5" aria-hidden="true" />
            <span>Open File</span>
          </button>
        </div>
      )}

      {/* Streamlined Top Ribbon (Compact Mobile Bar + Full Desktop Ribbon) + Sticky Save/Error Status */}
      <div
        className={
          isFullscreen
            ? 'sticky top-0 z-30 space-y-2'
            : 'sticky top-[calc(var(--app-header-h,93px)+4px)] z-20 space-y-2 md:z-30'
        }
      >
        <div
          className={
            isFullscreen
              ? 'mac-card px-2.5 py-2 shadow-xs sm:px-3'
              : 'mac-card px-2.5 py-2 sm:px-3'
          }
        >
          {/* Compact Single-Row Mobile Top Bar (< md) */}
          <div className="flex items-center justify-between gap-1 md:hidden">
            <div className="flex min-w-0 items-center gap-1">
              {loadedPdf.pageCount > 1 ? (
                <button
                  type="button"
                  aria-expanded={showMobilePages}
                  onClick={() => {
                    setShowMobilePages((v) => !v);
                    setShowMobileOptions(false);
                  }}
                  className={`inline-flex h-8 shrink-0 items-center gap-1 rounded-xl border px-1.5 text-xs font-semibold whitespace-nowrap transition-colors min-[400px]:px-2 ${
                    showMobilePages
                      ? 'border-[#1D4ED8] bg-[#EFF6FF] text-[#1D4ED8]'
                      : 'border-black/[0.08] bg-[#F5F5F7] text-[#111827]'
                  }`}
                >
                  <span className="font-mono text-[11px] tabular-nums">
                    {activePageIndex + 1}/{loadedPdf.pageCount}
                  </span>
                  <span className="hidden min-[420px]:inline text-[11px] font-medium text-[#4B5563]">
                    Pages
                  </span>
                </button>
              ) : (
                <span
                  className="truncate text-xs font-semibold text-[#111827]"
                  title={loadedPdf.filename}
                >
                  {loadedPdf.filename}
                </span>
              )}

              {/* Always-sticky Mobile Zoom Control */}
              <div className="inline-flex h-8 shrink-0 items-center rounded-xl border border-black/[0.08] bg-[#F5F5F7] p-0.5">
                <button
                  type="button"
                  aria-label="Zoom out"
                  onClick={() => {
                    const prev = ZOOM_LEVELS.filter((lvl) => lvl < zoom);
                    applyAnchoredZoom(prev[prev.length - 1] ?? ZOOM_LEVELS[0]);
                  }}
                  className="hidden min-[360px]:inline-flex h-6 w-5 items-center justify-center rounded-lg text-[#4B5563] active:bg-white"
                >
                  <Minus className="h-3 w-3" />
                </button>
                <button
                  type="button"
                  aria-label="Reset zoom to 100%"
                  onClick={() => applyAnchoredZoom(zoom === 100 ? 150 : 100)}
                  className="h-6 min-w-[30px] rounded-lg px-0.5 text-center font-mono text-[10px] font-semibold text-[#111827] tabular-nums active:bg-white"
                >
                  {zoom}%
                </button>
                <button
                  type="button"
                  aria-label="Zoom in"
                  onClick={() => {
                    const next =
                      ZOOM_LEVELS.find((lvl) => lvl > zoom) ?? ZOOM_LEVELS[ZOOM_LEVELS.length - 1];
                    applyAnchoredZoom(next);
                  }}
                  className="hidden min-[360px]:inline-flex h-6 w-5 items-center justify-center rounded-lg text-[#4B5563] active:bg-white"
                >
                  <Plus className="h-3 w-3" />
                </button>
              </div>
            </div>

            <div className="flex shrink-0 items-center gap-1">
              <button
                type="button"
                aria-label="Find and replace"
                onClick={() => {
                  setShowMobileOptions(false);
                  setShowMobilePages(false);
                  setShowFindBar((v) => {
                    const next = !v;
                    if (next) {
                      window.requestAnimationFrame(() => {
                        findInputRef.current?.focus();
                      });
                    }
                    return next;
                  });
                }}
                className={`inline-flex h-8 w-7 items-center justify-center rounded-xl border transition-colors min-[400px]:w-8 ${
                  showFindBar
                    ? 'border-[#1D4ED8] bg-[#EFF6FF] text-[#1D4ED8]'
                    : 'border-black/[0.08] bg-white text-[#374151]'
                }`}
              >
                <Search className="h-3.5 w-3.5" aria-hidden="true" />
              </button>

              {gitRecord && (
                <button
                  type="button"
                  aria-label="Toggle edit history"
                  onClick={() => {
                    setShowMobileOptions(false);
                    setShowMobilePages(false);
                    setShowHistoryPanel((v) => !v);
                  }}
                  className={`relative inline-flex h-8 items-center gap-1 rounded-xl border px-1.5 text-xs font-medium transition-colors min-[400px]:px-2 ${
                    showHistoryPanel
                      ? 'border-[#1D4ED8] bg-[#EFF6FF] text-[#1D4ED8]'
                      : 'border-black/[0.08] bg-white text-[#374151]'
                  }`}
                >
                  <History className="h-3.5 w-3.5" aria-hidden="true" />
                  <span className="font-mono text-[10px] tabular-nums">{gitRecord.commits.length}</span>
                  {hasUncommittedGitChanges && (
                    <span
                      className="absolute -right-0.5 -top-0.5 h-2 w-2 rounded-full border border-white bg-[#D97706]"
                      aria-hidden="true"
                    />
                  )}
                </button>
              )}

              <button
                type="button"
                aria-label="More editor options"
                aria-expanded={showMobileOptions}
                onClick={() => {
                  setShowMobileOptions((v) => !v);
                  setShowMobilePages(false);
                  setShowMobileMoreTools(false);
                }}
                className={`inline-flex h-8 w-7 items-center justify-center rounded-xl border transition-colors min-[400px]:w-8 ${
                  showMobileOptions
                    ? 'border-[#1D4ED8] bg-[#EFF6FF] text-[#1D4ED8]'
                    : 'border-black/[0.08] bg-white text-[#374151]'
                }`}
              >
                <MoreHorizontal className="h-4 w-4" aria-hidden="true" />
              </button>

              <button
                type="button"
                disabled={isSaving}
                onClick={() => void handleSaveEditedPdf()}
                className="inline-flex h-8 items-center gap-1 rounded-xl bg-[#1D4ED8] px-2 text-xs font-semibold text-white shadow-[0_1px_2px_rgba(29,78,216,0.28)] active:scale-[0.98] disabled:opacity-50 whitespace-nowrap min-[400px]:px-2.5"
              >
                <FileDown className="h-3.5 w-3.5" aria-hidden="true" />
                <span>
                  {isSaving
                    ? '…'
                    : annotations.length > 0
                    ? `Save (${annotations.length})`
                    : 'Save'}
                </span>
              </button>
            </div>
          </div>

          {/* Sticky-Attached Mobile/Tablet Page Switcher Drawer (< lg) — always opens in view regardless of scroll position */}
          {showMobilePages && loadedPdf.pageCount > 1 && (
            <div
              data-testid="mobile-pages-drawer"
              className="mt-2 border-t border-[#ECEEF2] pt-2 lg:hidden"
            >
              <div className="mb-1.5 flex items-center justify-between gap-2 px-0.5">
                <span
                  className="truncate text-[11px] font-semibold text-[#111827]"
                  title={loadedPdf.filename}
                >
                  {loadedPdf.filename}
                </span>
                <div className="flex shrink-0 items-center gap-2">
                  <span className="font-mono text-[10px] text-[#6B7280] tabular-nums">
                    {loadedPdf.pageCount}p
                  </span>
                  <button
                    type="button"
                    aria-label="Close page switcher"
                    onClick={() => setShowMobilePages(false)}
                    className="rounded-md p-0.5 text-[#6B7280] hover:bg-[#F3F4F6]"
                  >
                    <X className="h-3.5 w-3.5" aria-hidden="true" />
                  </button>
                </div>
              </div>
              <div className="flex gap-2 overflow-x-auto pb-1">
                {loadedPdf.pages.map((p) => {
                  const active = p.pageIndex === activePageIndex;
                  const edits = editCountByPage.get(p.pageIndex) ?? 0;
                  return (
                    <button
                      key={p.pageIndex}
                      type="button"
                      onClick={() => {
                        blurFocusedField();
                        setActivePageIndex(p.pageIndex);
                        selectElement(null);
                        setShowMobilePages(false);
                        window.requestAnimationFrame(() => {
                          pageStageWrapperRefs.current[p.pageIndex]?.scrollIntoView({
                            behavior: 'smooth',
                            block: 'start',
                          });
                        });
                      }}
                      className={`w-18 shrink-0 rounded-xl border p-1 text-left transition-all duration-150 active:scale-[0.98] ${
                        active
                          ? 'border-[#1D4ED8] bg-[#EFF6FF]'
                          : 'border-black/[0.08] bg-white hover:bg-[#F5F5F7]'
                      }`}
                    >
                      <img
                        src={p.thumbnailDataUrl}
                        alt={`Page ${p.pageIndex + 1} thumbnail`}
                        decoding="async"
                        className="mx-auto max-h-24 w-auto rounded-xs border border-[#E4E7EC] bg-white object-contain"
                      />
                      <div className="mt-1 flex items-center justify-between font-mono text-[10px] text-[#4B5563] tabular-nums">
                        <span>P{p.pageIndex + 1}</span>
                        {edits > 0 && (
                          <span className="font-semibold text-[#1D4ED8]">{edits}</span>
                        )}
                      </div>
                    </button>
                  );
                })}
              </div>
            </div>
          )}

          {/* Mobile Collapsible Options Drawer (Match Style, Smart Lists, Regions, Zoom, Open File) */}
          {showMobileOptions && (
            <div className="mt-2 space-y-2 border-t border-[#ECEEF2] pt-2 md:hidden">
              <div className="flex items-center justify-between gap-2 text-xs">
                <span className="truncate font-medium text-[#111827]">{loadedPdf.filename}</span>
                <button
                  type="button"
                  onClick={() => {
                    setShowMobileOptions(false);
                    openAnotherInputRef.current?.click();
                  }}
                  className="inline-flex h-7 shrink-0 items-center gap-1 rounded-lg border border-[#D0D5DD] bg-white px-2.5 text-[11px] font-medium text-[#111827]"
                >
                  <FileUp className="h-3 w-3" aria-hidden="true" />
                  <span>Open File</span>
                </button>
              </div>
              <div className="flex items-center justify-between gap-2 rounded-lg bg-[#F5F5F7] px-2.5 py-1.5 text-xs min-[360px]:hidden">
                <span className="text-[11px] font-medium text-[#4B5563]">Zoom</span>
                <div className="flex items-center gap-1">
                  <button
                    type="button"
                    aria-label="Zoom out mobile menu"
                    onClick={() => {
                      const prev = ZOOM_LEVELS.filter((lvl) => lvl < zoom);
                      applyAnchoredZoom(prev[prev.length - 1] ?? ZOOM_LEVELS[0]);
                    }}
                    className="inline-flex h-7 w-7 items-center justify-center rounded-md border border-[#E4E7EC] bg-white text-[#374151]"
                  >
                    <Minus className="h-3 w-3" />
                  </button>
                  <button
                    type="button"
                    onClick={() => applyAnchoredZoom(100)}
                    className="min-w-[42px] text-center font-mono text-[11px] font-semibold text-[#111827] tabular-nums"
                  >
                    {zoom}%
                  </button>
                  <button
                    type="button"
                    aria-label="Zoom in mobile menu"
                    onClick={() => {
                      const next =
                        ZOOM_LEVELS.find((lvl) => lvl > zoom) ?? ZOOM_LEVELS[ZOOM_LEVELS.length - 1];
                      applyAnchoredZoom(next);
                    }}
                    className="inline-flex h-7 w-7 items-center justify-center rounded-md border border-[#E4E7EC] bg-white text-[#374151]"
                  >
                    <Plus className="h-3 w-3" />
                  </button>
                </div>
              </div>
              <div className="grid grid-cols-3 gap-1.5">
                <button
                  type="button"
                  aria-pressed={matchOriginalStyle}
                  onClick={() => setMatchOriginalStyle((v) => !v)}
                  className={`inline-flex h-8 items-center justify-center gap-1 rounded-lg border px-2 text-[11px] font-medium ${
                    matchOriginalStyle
                      ? 'border-[#1D4ED8] bg-[#EFF6FF] text-[#1D4ED8]'
                      : 'border-[#E4E7EC] bg-white text-[#4B5563]'
                  }`}
                >
                  <Sparkles className="h-3 w-3 shrink-0" aria-hidden="true" />
                  <span className="truncate">Match Style</span>
                </button>
                <button
                  type="button"
                  aria-pressed={autoListContinuation}
                  onClick={() => setAutoListContinuation((v) => !v)}
                  className={`inline-flex h-8 items-center justify-center gap-1 rounded-lg border px-2 text-[11px] font-medium ${
                    autoListContinuation
                      ? 'border-[#1D4ED8] bg-[#EFF6FF] text-[#1D4ED8]'
                      : 'border-[#E4E7EC] bg-white text-[#4B5563]'
                  }`}
                >
                  <ListOrdered className="h-3 w-3 shrink-0" aria-hidden="true" />
                  <span className="truncate">Smart Lists</span>
                </button>
                <button
                  type="button"
                  aria-pressed={showRegions}
                  onClick={() => setShowRegions((v) => !v)}
                  className={`inline-flex h-8 items-center justify-center gap-1 rounded-lg border px-2 text-[11px] font-medium ${
                    showRegions
                      ? 'border-[#1D4ED8] bg-[#EFF6FF] text-[#1D4ED8]'
                      : 'border-[#E4E7EC] bg-white text-[#4B5563]'
                  }`}
                >
                  {showRegions ? (
                    <Eye className="h-3 w-3 shrink-0" aria-hidden="true" />
                  ) : (
                    <EyeOff className="h-3 w-3 shrink-0" aria-hidden="true" />
                  )}
                  <span className="truncate">Regions</span>
                </button>
              </div>
            </div>
          )}

          {/* Full Desktop Docs-Style Ribbon (md+) */}
          <div className="hidden md:flex md:flex-row md:flex-wrap md:items-center md:justify-between md:gap-2">
          {/* Row 1 (Mobile) / Left (Desktop): Undo/Redo + Core Manipulation Tools */}
          <div className="flex flex-nowrap items-center gap-1.5 overflow-x-auto pb-0.5 md:flex-wrap md:overflow-visible md:pb-0">
            <div className="inline-flex items-center gap-0.5">
              <button
                type="button"
                title="Undo (Ctrl+Z)"
                aria-label="Undo"
                disabled={isPreviewingHistory || history.past.length === 0}
                onClick={handleUndo}
                className="inline-flex h-8 w-8 items-center justify-center rounded-md text-[#374151] hover:bg-[#F3F4F6] disabled:opacity-30"
              >
                <Undo2 className="h-3.5 w-3.5" />
              </button>
              <button
                type="button"
                title="Redo (Ctrl+Shift+Z or Ctrl+Y)"
                aria-label="Redo"
                disabled={isPreviewingHistory || history.future.length === 0}
                onClick={handleRedo}
                className="inline-flex h-8 w-8 items-center justify-center rounded-md text-[#374151] hover:bg-[#F3F4F6] disabled:opacity-30"
              >
                <Redo2 className="h-3.5 w-3.5" />
              </button>
              {selectedId && !isPreviewingHistory && (
                <button
                  type="button"
                  title="Cut selected element (Ctrl+X)"
                  aria-label="Cut selected element"
                  onClick={handleCutSelected}
                  className="inline-flex h-8 w-8 items-center justify-center rounded-md text-[#374151] hover:bg-[#F3F4F6]"
                >
                  <Scissors className="h-3.5 w-3.5" />
                </button>
              )}
            </div>

            <div className="h-5 w-px bg-[#E4E7EC]" aria-hidden="true" />

            <div className="flex shrink-0 flex-nowrap items-center gap-0.5 rounded-lg bg-[#F3F4F6] p-0.5 md:flex-wrap">
              {(
                [
                  { id: 'select', label: 'Edit', title: 'Edit / Select tool (V) — Click text or images to edit, move, or delete', icon: MousePointer2 },
                  { id: 'add-text', label: 'Text', title: 'Add Text tool (T) — Click anywhere to add a text box', icon: Type },
                  { id: 'zoom-area', label: 'Zoom Area', title: 'Zoom Area tool (Z) — Click to zoom in (Alt+Click out), or drag a box over any area to zoom right into it', icon: ZoomIn },
                  { id: 'lift', label: 'Lift Area', title: 'Lift Area tool (L) — Drag over any logo, icon, or graphic on a scan/image', icon: Scissors },
                  { id: 'whiteout', label: 'Erase', title: 'Erase tool (E) — Drag to cover with auto-matched background color', icon: Eraser },
                  { id: 'highlight', label: 'Highlight', title: 'Highlight tool (H) — Drag to sweep a translucent highlight', icon: Highlighter },
                ] as const
              ).map((t) => {
                const Icon = t.icon;
                const active = activeTool === t.id;
                return (
                  <button
                    key={t.id}
                    type="button"
                    title={t.title}
                    data-testid={`pdf-tool-${t.id}`}
                    onClick={() => {
                      blurFocusedField();
                      setActiveTool(t.id);
                      setShowShapeMenu(false);
                    }}
                    className={`inline-flex h-7 items-center gap-1.5 rounded-md px-2.5 text-xs font-medium transition-colors whitespace-nowrap ${
                      active
                        ? 'bg-white text-[#1D4ED8] shadow-xs'
                        : 'text-[#4B5563] hover:text-[#111827]'
                    }`}
                  >
                    <Icon className="h-3.5 w-3.5" aria-hidden="true" />
                    <span>{t.label}</span>
                  </button>
                );
              })}
            </div>

            {/* Insert Image + Vector Icons/Shapes */}
            <button
              type="button"
              title="Insert PNG, JPG, or WebP image onto page"
              data-testid="pdf-tool-insert-image"
              onClick={() => insertImageInputRef.current?.click()}
              className="inline-flex h-8 items-center gap-1.5 rounded-md border border-[#E4E7EC] bg-white px-2.5 text-xs font-medium text-[#374151] hover:border-[#CBD5E1] hover:bg-[#F7F8FA] whitespace-nowrap"
            >
              <ImagePlus className="h-3.5 w-3.5 text-[#1D4ED8]" aria-hidden="true" />
              <span>Image</span>
            </button>

            <div className="relative">
              <button
                type="button"
                title="Insert crisp vector icon or shape"
                data-testid="pdf-tool-shapes-btn"
                onClick={() => setShowShapeMenu((v) => !v)}
                className={`inline-flex h-8 items-center gap-1.5 rounded-md border px-2.5 text-xs font-medium whitespace-nowrap ${
                  showShapeMenu
                    ? 'border-[#1D4ED8] bg-[#EFF6FF] text-[#1D4ED8]'
                    : 'border-[#E4E7EC] bg-white text-[#374151] hover:border-[#CBD5E1] hover:bg-[#F7F8FA]'
                }`}
              >
                <Shapes className="h-3.5 w-3.5 text-[#1D4ED8]" aria-hidden="true" />
                <span>Icons</span>
              </button>
              {showShapeMenu && (
                <div
                  data-testid="pdf-shapes-menu"
                  className="absolute left-0 top-9 z-40 grid w-48 grid-cols-2 gap-1 rounded-xl border border-[#E4E7EC] bg-white p-1.5 shadow-lg"
                >
                  {SHAPE_OPTIONS.map((opt) => (
                    <button
                      key={opt.kind}
                      type="button"
                      data-testid={`insert-shape-${opt.kind}`}
                      onClick={() => handleInsertShape(opt.kind)}
                      className="flex items-center gap-2 rounded-lg px-2.5 py-1.5 text-left text-xs font-medium text-[#111827] hover:bg-[#EFF6FF] hover:text-[#1D4ED8]"
                    >
                      <ShapeKindGlyph kind={opt.kind} />
                      <span>{opt.label}</span>
                    </button>
                  ))}
                </div>
              )}
            </div>
          </div>

          {/* Right: Autosave Status, Git History, Find, Regions, Zoom, Open, Save */}
          <div className="flex flex-nowrap items-center gap-1.5 overflow-x-auto pb-0.5 md:flex-wrap md:overflow-visible md:pb-0">
            {loadedPdf.pageCount > 1 && (
              <button
                type="button"
                aria-expanded={showMobilePages}
                onClick={() => setShowMobilePages((v) => !v)}
                className={`inline-flex h-8 shrink-0 items-center gap-1 rounded-md border px-2 text-xs font-medium whitespace-nowrap lg:hidden ${
                  showMobilePages
                    ? 'border-[#1D4ED8] bg-[#EFF6FF] text-[#1D4ED8]'
                    : 'border-[#E4E7EC] bg-white text-[#374151]'
                }`}
              >
                <span className="font-mono tabular-nums">
                  Pages {activePageIndex + 1}/{loadedPdf.pageCount}
                </span>
              </button>
            )}
            {sessionRetention === 'off' ? (
              onEnableAutosave && (
                <button
                  type="button"
                  onClick={onEnableAutosave}
                  title="Browser-local autosave is paused — click to enable 1-day autosave"
                  className="hidden xl:inline-flex h-8 items-center gap-1 rounded-md border border-amber-200 bg-amber-50 px-2 text-[11px] font-medium text-amber-800 hover:bg-amber-100 whitespace-nowrap"
                >
                  <span>Autosave Off · Enable</span>
                </button>
              )
            ) : (
              <span
                data-testid="pdf-autosave-status"
                title={
                  sessionMeta?.savedAt
                    ? `Automatically saved locally in browser at ${new Date(sessionMeta.savedAt).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })}`
                    : 'Autosave enabled locally in browser'
                }
                className="hidden xl:inline-flex h-8 items-center gap-1 rounded-md border border-[#E4E7EC] bg-[#F9FAFB] px-2 text-[11px] font-medium text-[#4B5563] whitespace-nowrap"
              >
                {isSavingSession ? (
                  <>
                    <Loader2 className="h-3 w-3 animate-spin text-[#1D4ED8]" aria-hidden="true" />
                    <span>Saving…</span>
                  </>
                ) : (
                  <>
                    <Check className="h-3 w-3 text-[#15803D]" aria-hidden="true" />
                    <span>
                      Autosaved
                      {sessionMeta?.savedAt
                        ? ` · ${new Date(sessionMeta.savedAt).toLocaleTimeString([], {
                            hour: '2-digit',
                            minute: '2-digit',
                          })}`
                        : ''}
                    </span>
                  </>
                )}
              </span>
            )}

            {gitRecord && (
              <button
                type="button"
                data-testid="pdf-toggle-history-btn"
                title="Git-style file edit history & checkpoints (Ctrl+Shift+S to commit)"
                onClick={() => setShowHistoryPanel((v) => !v)}
                className={`inline-flex h-8 items-center gap-1.5 rounded-md border px-2 text-xs font-medium whitespace-nowrap ${
                  showHistoryPanel
                    ? 'border-[#1D4ED8] bg-[#EFF6FF] text-[#1D4ED8]'
                    : 'border-[#E4E7EC] text-[#374151] hover:bg-[#F7F8FA]'
                }`}
              >
                <History className="h-3.5 w-3.5" aria-hidden="true" />
                <span>History</span>
                <span className="font-mono text-[10px] text-[#6B7280] tabular-nums">
                  ({gitRecord.commits.length})
                </span>
                {hasUncommittedGitChanges && (
                  <span
                    className="h-1.5 w-1.5 rounded-full bg-[#D97706]"
                    title="Uncommitted changes"
                  />
                )}
              </button>
            )}

            <button
              type="button"
              title="Find & Replace across all pages (Ctrl+F)"
              onClick={() => {
                setShowFindBar((v) => {
                  const next = !v;
                  if (next) {
                    window.requestAnimationFrame(() => {
                      findInputRef.current?.focus();
                      findInputRef.current?.select();
                    });
                  }
                  return next;
                });
              }}
              className={`inline-flex h-8 items-center gap-1.5 rounded-md border px-2 text-xs font-medium whitespace-nowrap ${
                showFindBar
                  ? 'border-[#1D4ED8] bg-[#EFF6FF] text-[#1D4ED8]'
                  : 'border-[#E4E7EC] text-[#374151] hover:bg-[#F7F8FA]'
              }`}
            >
              <Search className="h-3.5 w-3.5" />
              <span className="hidden xl:inline">Find</span>
            </button>

            <button
              type="button"
              data-testid="pdf-toggle-match-style"
              aria-pressed={matchOriginalStyle}
              title={
                matchOriginalStyle
                  ? 'Match PDF Style ON — Clicked or added text inherits exact original PDF font, size, color & weight. Click to switch to free default styling.'
                  : 'Match PDF Style OFF — New/clicked text uses clean default styling. Click to match original PDF font, size & style.'
              }
              onClick={() => setMatchOriginalStyle((v) => !v)}
              className={`inline-flex h-8 items-center gap-1 rounded-md border px-2 text-xs font-medium whitespace-nowrap ${
                matchOriginalStyle
                  ? 'border-[#1D4ED8] bg-[#EFF6FF] text-[#1D4ED8]'
                  : 'border-[#E4E7EC] text-[#4B5563] hover:bg-[#F7F8FA]'
              }`}
            >
              <Sparkles className="h-3.5 w-3.5" aria-hidden="true" />
              <span className="hidden xl:inline">
                {matchOriginalStyle ? 'Match Style' : 'Free Style'}
              </span>
            </button>

            <button
              type="button"
              data-testid="pdf-toggle-smart-lists"
              aria-pressed={autoListContinuation}
              title={
                autoListContinuation
                  ? 'Smart Lists ON — Numbered & bulleted lists auto-continue with matching style (Enter / Ctrl+Enter). Click to disable.'
                  : 'Smart Lists OFF — Press Enter normally without auto-numbering. Click to enable Google Docs-style lists.'
              }
              onClick={() => setAutoListContinuation((v) => !v)}
              className={`inline-flex h-8 items-center gap-1 rounded-md border px-2 text-xs font-medium whitespace-nowrap ${
                autoListContinuation
                  ? 'border-[#1D4ED8] bg-[#EFF6FF] text-[#1D4ED8]'
                  : 'border-[#E4E7EC] text-[#4B5563] hover:bg-[#F7F8FA]'
              }`}
            >
              <ListOrdered className="h-3.5 w-3.5" aria-hidden="true" />
              <span className="hidden xl:inline">Smart Lists</span>
            </button>

            <button
              type="button"
              title={
                showRegions
                  ? 'Hide editable text & media outlines (R)'
                  : 'Highlight all clickable text & media regions (R)'
              }
              data-testid="pdf-toggle-regions"
              onClick={() => setShowRegions((v) => !v)}
              className={`inline-flex h-8 items-center gap-1.5 rounded-md border px-2 text-xs font-medium whitespace-nowrap ${
                showRegions
                  ? 'border-[#1D4ED8] bg-[#EFF6FF] text-[#1D4ED8]'
                  : 'border-[#E4E7EC] text-[#374151] hover:bg-[#F7F8FA]'
              }`}
            >
              {showRegions ? <Eye className="h-3.5 w-3.5" /> : <EyeOff className="h-3.5 w-3.5" />}
              <span className="hidden xl:inline">Regions</span>
            </button>

            <div className="hidden items-center gap-0.5 rounded-lg bg-[#F3F4F6] p-0.5 md:flex">
              <button
                type="button"
                aria-label="Zoom out"
                title="Zoom out (-)"
                onClick={() => {
                  const prev = ZOOM_LEVELS.filter((lvl) => lvl < zoom);
                  applyAnchoredZoom(prev[prev.length - 1] ?? ZOOM_LEVELS[0]);
                }}
                className="rounded-md p-1 text-[#6B7280] hover:bg-white hover:text-[#111827]"
              >
                <Minus className="h-3 w-3" />
              </button>
              <select
                aria-label="Zoom level"
                value={zoom}
                onChange={(e) => applyAnchoredZoom(Number(e.target.value))}
                className="h-6 rounded-md bg-white px-1.5 font-mono text-[11px] font-medium text-[#111827] shadow-xs focus:outline-none tabular-nums"
              >
                {!ZOOM_LEVELS.includes(zoom) && (
                  <option value={zoom}>{zoom}%</option>
                )}
                {ZOOM_LEVELS.map((z) => (
                  <option key={z} value={z}>
                    {z}%
                  </option>
                ))}
              </select>
              <button
                type="button"
                aria-label="Zoom in"
                title="Zoom in (+)"
                onClick={() => {
                  const next = ZOOM_LEVELS.find((lvl) => lvl > zoom) ?? ZOOM_LEVELS[ZOOM_LEVELS.length - 1];
                  applyAnchoredZoom(next);
                }}
                className="rounded-md p-1 text-[#6B7280] hover:bg-white hover:text-[#111827]"
              >
                <Plus className="h-3 w-3" />
              </button>
            </div>

            <button
              type="button"
              data-testid="pdf-toggle-fullscreen-btn"
              onClick={toggleFullscreen}
              title={isFullscreen ? 'Exit Fullscreen (Esc / F11)' : 'Fullscreen Editor (F11)'}
              aria-pressed={isFullscreen}
              className={`inline-flex h-8 items-center gap-1 rounded-md border px-2 text-xs font-medium whitespace-nowrap ${
                isFullscreen
                  ? 'border-[#1D4ED8] bg-[#EFF6FF] text-[#1D4ED8]'
                  : 'border-[#E4E7EC] text-[#374151] hover:bg-[#F7F8FA]'
              }`}
            >
              {isFullscreen ? (
                <Minimize2 className="h-3.5 w-3.5" aria-hidden="true" />
              ) : (
                <Maximize2 className="h-3.5 w-3.5" aria-hidden="true" />
              )}
              <span className="hidden 2xl:inline">{isFullscreen ? 'Exit Full' : 'Fullscreen'}</span>
            </button>

            <button
              type="button"
              onClick={() => openAnotherInputRef.current?.click()}
              title="Open another PDF or Image"
              className="inline-flex h-8 items-center gap-1.5 rounded-md border border-[#E4E7EC] bg-white px-2.5 text-xs font-medium text-[#374151] hover:bg-[#F7F8FA] whitespace-nowrap"
            >
              <FileUp className="h-3.5 w-3.5 text-[#4B5563]" aria-hidden="true" />
              <span>Open</span>
            </button>

            <button
              type="button"
              disabled={isSaving}
              onClick={() => void handleSaveEditedPdf()}
              title="Export edited PDF (Ctrl+S)"
              data-testid="pdf-canvas-save-btn"
              className="inline-flex h-8 items-center gap-1.5 rounded-md bg-[#1D4ED8] px-3 text-xs font-semibold text-white hover:bg-[#1E40AF] disabled:opacity-50 whitespace-nowrap"
            >
              <FileDown className="h-3.5 w-3.5" aria-hidden="true" />
              <span>
                {isSaving
                  ? 'Saving…'
                  : `Save PDF${annotations.length > 0 ? ` (${annotations.length})` : ''}`}
              </span>
            </button>
          </div>
        </div>

        {/* Cross-Page Find & Replace Bar */}
        {showFindBar && (
          <div
            ref={findBarRef}
            data-testid="pdf-canvas-find-bar"
            className="mt-2 flex flex-col gap-2 border-t border-[#E4E7EC] pt-2 sm:flex-row sm:flex-wrap sm:items-center"
          >
            <div className="grid grid-cols-2 gap-1.5 sm:contents">
              <input
                ref={findInputRef}
                type="text"
                value={findQuery}
                onChange={(e) => {
                  setFindQuery(e.target.value);
                  setFindIndex(0);
                }}
                onKeyDown={(e) => {
                  if (e.key === 'Enter' && searchMatches.length > 0) {
                    e.preventDefault();
                    jumpToSearchMatch(e.shiftKey ? findIndex - 1 : findIndex + 1);
                  }
                }}
                placeholder="Find across pages…"
                className="h-8 w-full rounded-lg border border-[#E4E7EC] px-2.5 text-xs text-[#111827] focus:border-[#1D4ED8] focus:outline-none sm:w-48"
              />
              <input
                type="text"
                value={replaceQuery}
                onChange={(e) => setReplaceQuery(e.target.value)}
                placeholder="Replace with…"
                className="h-8 w-full rounded-lg border border-[#E4E7EC] px-2.5 text-xs text-[#111827] focus:border-[#1D4ED8] focus:outline-none sm:w-44"
              />
            </div>
            <div className="flex flex-wrap items-center gap-1.5 sm:contents">
              <button
                type="button"
                onClick={() => setFindCaseSensitive((v) => !v)}
                className={`h-8 rounded-lg border px-2 font-mono text-xs font-semibold ${
                  findCaseSensitive
                    ? 'border-[#1D4ED8] bg-[#EFF6FF] text-[#1D4ED8]'
                    : 'border-[#E4E7EC] text-[#6B7280]'
                }`}
              >
                Aa
              </button>
              <span className="min-w-[46px] text-center font-mono text-xs text-[#6B7280] tabular-nums">
                {searchMatches.length > 0
                  ? `${safeFindIndex + 1} / ${searchMatches.length}`
                  : '0 / 0'}
              </span>
              <button
                type="button"
                disabled={searchMatches.length === 0}
                onClick={() => jumpToSearchMatch(findIndex - 1)}
                className="rounded-md border border-[#E4E7EC] p-1.5 text-[#374151] hover:bg-[#F7F8FA] disabled:opacity-40"
              >
                <ChevronLeft className="h-3.5 w-3.5" />
              </button>
              <button
                type="button"
                disabled={searchMatches.length === 0}
                onClick={() => jumpToSearchMatch(findIndex + 1)}
                className="rounded-md border border-[#E4E7EC] p-1.5 text-[#374151] hover:bg-[#F7F8FA] disabled:opacity-40"
              >
                <ChevronRight className="h-3.5 w-3.5" />
              </button>
              <button
                type="button"
                disabled={searchMatches.length === 0}
                onClick={handleReplaceCurrentMatch}
                className="h-8 rounded-lg border border-[#E4E7EC] px-2.5 text-xs font-medium text-[#111827] hover:bg-[#F7F8FA] disabled:opacity-40"
              >
                Replace
              </button>
              <button
                type="button"
                disabled={searchMatches.length === 0}
                onClick={handleReplaceAllMatches}
                className="h-8 rounded-lg bg-[#111827] px-2.5 text-xs font-medium text-white hover:bg-[#1F2937] disabled:opacity-40"
              >
                All
              </button>
              <button
                type="button"
                onClick={() => setShowFindBar(false)}
                aria-label="Close find bar"
                className="ml-auto rounded p-1 text-[#6B7280] hover:bg-[#F3F4F6]"
              >
                <X className="h-4 w-4" />
              </button>
            </div>
          </div>
        )}
        {/* Contextual Formatting Bar (docked in sticky top ribbon; Delete & Restore pinned visibly on mobile) */}
        {selectedAnnotation && (
          <div
            data-testid="pdf-floating-format-bar"
            onPointerDown={(e) => e.stopPropagation()}
            onClick={(e) => e.stopPropagation()}
            className="mt-2 flex items-center gap-1.5 border-t border-[#E4E7EC] pt-2 text-xs md:flex-wrap"
          >
            <div className="flex min-w-0 flex-1 flex-nowrap items-center gap-1.5 overflow-x-auto pb-0.5 md:flex-wrap md:overflow-visible md:pb-0">
            {/* Text Formatting Controls */}
            {(selectedAnnotation.type === 'replace-text' ||
              selectedAnnotation.type === 'add-text') && (
              <>
                <select
                  aria-label="Font family"
                  value={selectedAnnotation.fontFamily}
                  onChange={(e) =>
                    patchSelected({ fontFamily: e.target.value as PdfFontFamily })
                  }
                  className="h-7 rounded-md border border-[#E4E7EC] bg-white px-1.5 text-xs font-medium text-[#111827] focus:border-[#1D4ED8] focus:outline-none"
                >
                  <option value="helvetica">Sans</option>
                  <option value="times">Serif</option>
                  <option value="courier">Mono</option>
                </select>

                <div className="inline-flex h-7 items-center rounded-md border border-[#E4E7EC] bg-white">
                  <button
                    type="button"
                    aria-label="Decrease font size"
                    onClick={() =>
                      patchSelected({
                        fontSizePt: Math.max(
                          6,
                          Number((selectedAnnotation.fontSizePt - 1).toFixed(1))
                        ),
                      })
                    }
                    className="px-1.5 text-[#4B5563] hover:text-[#111827]"
                  >
                    <Minus className="h-3 w-3" />
                  </button>
                  <span className="min-w-[32px] text-center font-mono text-[11px] tabular-nums text-[#111827]">
                    {Number(selectedAnnotation.fontSizePt.toFixed(1))}
                  </span>
                  <button
                    type="button"
                    aria-label="Increase font size"
                    onClick={() =>
                      patchSelected({
                        fontSizePt: Math.min(
                          72,
                          Number((selectedAnnotation.fontSizePt + 1).toFixed(1))
                        ),
                      })
                    }
                    className="px-1.5 text-[#4B5563] hover:text-[#111827]"
                  >
                    <Plus className="h-3 w-3" />
                  </button>
                </div>

                <button
                  type="button"
                  title="Bold (Ctrl+B)"
                  onClick={() => patchSelected({ bold: !selectedAnnotation.bold })}
                  className={`rounded-md p-1.5 ${
                    selectedAnnotation.bold
                      ? 'bg-[#EFF6FF] text-[#1D4ED8]'
                      : 'text-[#374151] hover:bg-[#F3F4F6]'
                  }`}
                >
                  <Bold className="h-3.5 w-3.5" />
                </button>
                <button
                  type="button"
                  title="Italic (Ctrl+I)"
                  onClick={() => patchSelected({ italic: !selectedAnnotation.italic })}
                  className={`rounded-md p-1.5 ${
                    selectedAnnotation.italic
                      ? 'bg-[#EFF6FF] text-[#1D4ED8]'
                      : 'text-[#374151] hover:bg-[#F3F4F6]'
                  }`}
                >
                  <Italic className="h-3.5 w-3.5" />
                </button>
                <button
                  type="button"
                  title="Underline (Ctrl+U)"
                  onClick={() => patchSelected({ underline: !selectedAnnotation.underline })}
                  className={`rounded-md p-1.5 ${
                    selectedAnnotation.underline
                      ? 'bg-[#EFF6FF] text-[#1D4ED8]'
                      : 'text-[#374151] hover:bg-[#F3F4F6]'
                  }`}
                >
                  <UnderlineIcon className="h-3.5 w-3.5" />
                </button>
                <button
                  type="button"
                  title="Strikethrough"
                  onClick={() => patchSelected({ strike: !selectedAnnotation.strike })}
                  className={`rounded-md p-1.5 ${
                    selectedAnnotation.strike
                      ? 'bg-[#EFF6FF] text-[#1D4ED8]'
                      : 'text-[#374151] hover:bg-[#F3F4F6]'
                  }`}
                >
                  <Strikethrough className="h-3.5 w-3.5" />
                </button>

                <div className="h-4 w-px bg-[#E4E7EC]" />

                {(['left', 'center', 'right'] as const).map((al) => {
                  const Icon =
                    al === 'left' ? AlignLeft : al === 'center' ? AlignCenter : AlignRight;
                  const active = (selectedAnnotation.align ?? 'left') === al;
                  return (
                    <button
                      key={al}
                      type="button"
                      title={`Align ${al}`}
                      onClick={() => patchSelected({ align: al })}
                      className={`rounded-md p-1.5 ${
                        active
                          ? 'bg-[#EFF6FF] text-[#1D4ED8]'
                          : 'text-[#374151] hover:bg-[#F3F4F6]'
                      }`}
                    >
                      <Icon className="h-3.5 w-3.5" />
                    </button>
                  );
                })}

                <div className="h-4 w-px bg-[#E4E7EC]" />

                <div className="flex items-center gap-1">
                  {TEXT_COLORS.map((hex) => (
                    <button
                      key={hex}
                      type="button"
                      title={`Text color ${hex}`}
                      onClick={() => patchSelected({ color: hex })}
                      className={`h-4 w-4 rounded-full border ${
                        selectedAnnotation.color.toUpperCase() === hex
                          ? 'ring-2 ring-[#1D4ED8] ring-offset-1'
                          : 'border-black/20'
                      }`}
                      style={{ backgroundColor: hex }}
                    />
                  ))}
                  <label
                    title="Custom text color"
                    className="relative inline-flex h-5 w-5 cursor-pointer items-center justify-center rounded border border-[#D0D5DD] text-[10px] font-bold text-[#374151] hover:border-[#1D4ED8]"
                  >
                    <span style={{ color: selectedAnnotation.color }}>A</span>
                    <input
                      type="color"
                      value={selectedAnnotation.color}
                      onChange={(e) => patchSelected({ color: e.target.value })}
                      className="sr-only"
                    />
                  </label>
                </div>

                {selectedAnnotation.type === 'add-text' && (
                  <button
                    type="button"
                    onClick={() =>
                      patchSelected({
                        backgroundColor: selectedAnnotation.backgroundColor ? null : '#FFFFFF',
                      })
                    }
                    className={`rounded-md border px-1.5 py-1 text-[11px] font-medium whitespace-nowrap ${
                      selectedAnnotation.backgroundColor
                        ? 'border-[#1D4ED8] bg-[#EFF6FF] text-[#1D4ED8]'
                        : 'border-[#E4E7EC] text-[#4B5563]'
                    }`}
                  >
                    {selectedAnnotation.backgroundColor ? 'Fill: On' : 'Fill: Off'}
                  </button>
                )}

                {selectedAnnotation.type === 'replace-text' && (
                  <>
                    <label
                      title="Adjust background mask fill color"
                      className="inline-flex h-6 cursor-pointer items-center gap-1 rounded border border-[#E4E7EC] px-1.5 text-[10px] font-medium text-[#4B5563] hover:border-[#1D4ED8]"
                    >
                      <span
                        className="h-3 w-3 rounded-xs border border-black/15"
                        style={{ backgroundColor: selectedAnnotation.maskColor }}
                      />
                      <span>Mask</span>
                      <input
                        type="color"
                        value={selectedAnnotation.maskColor}
                        onChange={(e) => patchSelected({ maskColor: e.target.value })}
                        className="sr-only"
                      />
                    </label>
                    {selectedAnnotation.originalRunId && (
                      <button
                        type="button"
                        title="Snap font, size, color & weight back to exact original PDF style"
                        onClick={handleRematchSelectedOriginalStyle}
                        className="inline-flex h-7 items-center gap-1 rounded-md border border-[#E4E7EC] px-2 text-[11px] font-medium text-[#374151] hover:border-[#1D4ED8] hover:text-[#1D4ED8] whitespace-nowrap"
                      >
                        <Sparkles className="h-3 w-3" aria-hidden="true" />
                        <span>Match PDF</span>
                      </button>
                    )}
                  </>
                )}

                <button
                  type="button"
                  data-testid="pdf-add-next-line-btn"
                  title="Add next item/line below with identical font, size, color & auto-numbering (Ctrl+Enter)"
                  onClick={handleAddNextMatchingLine}
                  className="inline-flex h-7 items-center gap-1 rounded-md border border-[#BFDBFE] bg-[#EFF6FF] px-2 text-[11px] font-semibold text-[#1D4ED8] hover:bg-[#DBEAFE] whitespace-nowrap"
                >
                  <CornerDownLeft className="h-3 w-3" aria-hidden="true" />
                  <span>+ Next Item</span>
                </button>
              </>
            )}

            {/* Image / Media Controls */}
            {selectedAnnotation.type === 'image' && (
              <>
                <button
                  type="button"
                  onClick={() => replaceImageInputRef.current?.click()}
                  className="inline-flex h-7 items-center gap-1 rounded-md border border-[#E4E7EC] px-2 text-xs font-medium text-[#111827] hover:border-[#1D4ED8] hover:text-[#1D4ED8] whitespace-nowrap"
                >
                  <ImagePlus className="h-3.5 w-3.5" />
                  <span>Replace</span>
                </button>
                <button
                  type="button"
                  onClick={() =>
                    patchSelected({
                      opacity:
                        selectedAnnotation.opacity >= 0.99
                          ? 0.75
                          : selectedAnnotation.opacity >= 0.7
                          ? 0.45
                          : 1,
                    })
                  }
                  className="h-7 rounded-md border border-[#E4E7EC] px-2 font-mono text-[11px] text-[#374151] hover:bg-[#F3F4F6] tabular-nums whitespace-nowrap"
                >
                  {Math.round(selectedAnnotation.opacity * 100)}%
                </button>
                {selectedAnnotation.maskColor && (
                  <label
                    title="Background mask color where original graphic sat"
                    className="inline-flex h-7 cursor-pointer items-center gap-1 rounded-md border border-[#E4E7EC] px-2 text-[11px] text-[#4B5563] hover:border-[#1D4ED8]"
                  >
                    <span
                      className="h-3 w-3 rounded-xs border border-black/15"
                      style={{ backgroundColor: selectedAnnotation.maskColor }}
                    />
                    <span>Mask</span>
                    <input
                      type="color"
                      value={selectedAnnotation.maskColor}
                      onChange={(e) => patchSelected({ maskColor: e.target.value })}
                      className="sr-only"
                    />
                  </label>
                )}
              </>
            )}

            {/* Vector Shape / Icon Controls */}
            {selectedAnnotation.type === 'shape' && (
              <>
                <div className="flex items-center gap-0.5">
                  {SHAPE_OPTIONS.map((opt) => (
                    <button
                      key={opt.kind}
                      type="button"
                      title={opt.label}
                      onClick={() => patchSelected({ kind: opt.kind })}
                      className={`rounded-md p-1.5 ${
                        selectedAnnotation.kind === opt.kind
                          ? 'bg-[#EFF6FF] text-[#1D4ED8]'
                          : 'text-[#4B5563] hover:bg-[#F3F4F6]'
                      }`}
                    >
                      <ShapeKindGlyph kind={opt.kind} />
                    </button>
                  ))}
                </div>
                <div className="h-4 w-px bg-[#E4E7EC]" />
                <div className="flex items-center gap-1">
                  {SHAPE_COLORS.map((hex) => (
                    <button
                      key={hex}
                      type="button"
                      onClick={() => patchSelected({ strokeColor: hex })}
                      className={`h-4 w-4 rounded-full border ${
                        selectedAnnotation.strokeColor.toUpperCase() === hex
                          ? 'ring-2 ring-[#1D4ED8] ring-offset-1'
                          : 'border-black/20'
                      }`}
                      style={{ backgroundColor: hex }}
                    />
                  ))}
                </div>
                <button
                  type="button"
                  onClick={() =>
                    patchSelected({
                      fillColor: selectedAnnotation.fillColor ? null : '#EFF6FF',
                    })
                  }
                  className={`rounded-md border px-2 py-1 text-[11px] font-medium whitespace-nowrap ${
                    selectedAnnotation.fillColor
                      ? 'border-[#1D4ED8] bg-[#EFF6FF] text-[#1D4ED8]'
                      : 'border-[#E4E7EC] text-[#4B5563]'
                  }`}
                >
                  {selectedAnnotation.fillColor ? 'Filled' : 'Outline'}
                </button>
              </>
            )}

            {/* Whiteout Controls */}
            {selectedAnnotation.type === 'whiteout' && (
              <div className="flex items-center gap-1">
                {WHITEOUT_COLORS.map((c) => (
                  <button
                    key={c.hex}
                    type="button"
                    onClick={() => patchSelected({ fillColor: c.hex })}
                    className={`inline-flex items-center gap-1 rounded-md border px-1.5 py-1 text-[11px] font-medium ${
                      selectedAnnotation.fillColor.toUpperCase() === c.hex
                        ? 'border-[#1D4ED8] bg-[#EFF6FF] text-[#1D4ED8]'
                        : 'border-[#E4E7EC] text-[#374151]'
                    }`}
                  >
                    <span
                      className="h-3 w-3 rounded-xs border border-black/15"
                      style={{ backgroundColor: c.hex }}
                    />
                    <span>{c.label}</span>
                  </button>
                ))}
                <label className="inline-flex h-6 cursor-pointer items-center rounded border border-[#E4E7EC] px-1.5 text-[11px] text-[#4B5563]">
                  Custom
                  <input
                    type="color"
                    value={selectedAnnotation.fillColor}
                    onChange={(e) => patchSelected({ fillColor: e.target.value })}
                    className="sr-only"
                  />
                </label>
              </div>
            )}

            {/* Highlight Controls */}
            {selectedAnnotation.type === 'highlight' && (
              <div className="flex items-center gap-1">
                {HIGHLIGHT_SWATCHES.map((c) => (
                  <button
                    key={c.hex}
                    type="button"
                    title={c.label}
                    onClick={() => patchSelected({ color: c.hex })}
                    className={`h-5 w-5 rounded-full border ${
                      selectedAnnotation.color === c.hex
                        ? 'ring-2 ring-[#1D4ED8] ring-offset-1'
                        : 'border-black/15'
                    }`}
                    style={{ backgroundColor: c.hex }}
                  />
                ))}
              </div>
            )}

            </div>

            <div className="flex shrink-0 items-center gap-1 border-l border-[#E4E7EC] pl-1.5">
              {/* Duplicate */}
              {!(selectedAnnotation.type === 'image' && selectedAnnotation.deleted) && (
                <button
                  type="button"
                  title="Duplicate (Ctrl+D)"
                  onClick={handleDuplicateSelected}
                  className="hidden sm:inline-flex rounded-md p-1.5 text-[#374151] hover:bg-[#F3F4F6]"
                >
                  <Copy className="h-3.5 w-3.5" />
                </button>
              )}

              {/* Restore Original (when editing/deleting native PDF text or media) */}
              {(selectedAnnotation.type === 'replace-text' ||
                (selectedAnnotation.type === 'image' &&
                  (selectedAnnotation.originalMediaId || selectedAnnotation.maskXPt !== undefined))) && (
                <button
                  type="button"
                  title="Restore original PDF element"
                  data-testid="pdf-restore-original-btn"
                  onClick={handleRestoreSelectedOriginal}
                  className="inline-flex h-7 items-center gap-1 rounded-md px-1.5 text-[11px] font-medium text-[#374151] hover:bg-[#F3F4F6] whitespace-nowrap"
                >
                  <RotateCcw className="h-3.5 w-3.5" />
                  <span className="hidden sm:inline">Restore</span>
                </button>
              )}

              {/* Delete (always pinned in view on mobile without scrolling) */}
              <button
                type="button"
                title="Delete element (Delete key)"
                data-testid="pdf-delete-selected-btn"
                onClick={handleDeleteSelected}
                className="inline-flex h-7 items-center gap-1 rounded-md px-1.5 text-[11px] font-medium text-[#B91C1C] hover:bg-red-50 whitespace-nowrap"
              >
                <Trash2 className="h-3.5 w-3.5" aria-hidden="true" />
                <span className="hidden sm:inline">
                  {selectedAnnotation.type === 'replace-text' &&
                  selectedAnnotation.text.trim().length > 0
                    ? 'Delete Text'
                    : 'Delete'}
                </span>
              </button>

              {/* Mobile Done button to deselect & dismiss virtual keyboard */}
              <button
                type="button"
                title="Finish editing selection"
                aria-label="Done editing selection"
                onClick={() => {
                  blurFocusedField();
                  selectElement(null);
                  setIsMobileInputFocused(false);
                }}
                className="inline-flex h-7 items-center rounded-md bg-[#111827] px-2 text-[11px] font-semibold text-white md:hidden"
              >
                Done
              </button>
            </div>
          </div>
        )}
        </div>

        {errorMsg && (
          <div
            role="alert"
            className="rounded-lg border border-red-200 bg-red-50 px-4 py-2.5 text-xs font-medium text-[#B91C1C] shadow-sm"
          >
            {errorMsg}
          </div>
        )}

        {savedResult && (
          <ToolResultBanner
            compact
            filename={savedResult.filename}
            byteLength={savedResult.bytes.byteLength}
            detailText={`${loadedPdf.pageCount} ${
              loadedPdf.pageCount === 1 ? 'page' : 'pages'
            } · ${savedResult.editCount} ${savedResult.editCount === 1 ? 'edit applied' : 'edits applied'}`}
            onDownload={() =>
              triggerFileDownload(savedResult.bytes, savedResult.filename, 'application/pdf')
            }
            onSendToCompressor={() =>
              onSendPdfToCompressor(savedResult.filename, savedResult.bytes)
            }
            onSaveToSession={
              onSavePdfToSession
                ? () => void onSavePdfToSession(savedResult.filename, savedResult.bytes)
                : undefined
            }
            onDismiss={() => setSavedResult(null)}
          />
        )}
      </div>

      {/* Clean Document Canvas Workspace (+ Optional Thumbnails + Optional Git History Rail) */}
      <div
        className={`grid grid-cols-1 gap-4 ${
          loadedPdf.pageCount > 1 && showHistoryPanel && gitRecord
            ? 'lg:grid-cols-[180px_minmax(0,1fr)_300px]'
            : loadedPdf.pageCount > 1
            ? 'lg:grid-cols-[188px_minmax(0,1fr)]'
            : showHistoryPanel && gitRecord
            ? 'lg:grid-cols-[minmax(0,1fr)_300px]'
            : ''
        }`}
      >
        {/* Desktop Page Thumbnail Rail (lg+; mobile/tablet uses sticky-attached drawer inside top ribbon) */}
        {loadedPdf.pageCount > 1 && (
          <aside
            className={`mac-card hidden p-2.5 lg:sticky lg:block lg:overflow-y-auto lg:self-start ${
              isFullscreen
                ? 'lg:top-[64px] lg:max-h-[calc(100vh-96px)]'
                : 'lg:top-[126px] lg:max-h-[calc(100vh-192px)]'
            }`}
          >
            <div className="mb-2 flex items-center justify-between gap-2 px-1">
              <span
                className="truncate text-[11px] font-semibold text-[#111827]"
                title={loadedPdf.filename}
              >
                {loadedPdf.filename}
              </span>
              <span className="shrink-0 font-mono text-[10px] text-[#6B7280] tabular-nums">
                {loadedPdf.pageCount}p
              </span>
            </div>
            <div className="flex gap-2 overflow-x-auto pb-1 lg:grid lg:grid-cols-1 lg:overflow-visible lg:pb-0">
              {loadedPdf.pages.map((p) => {
                const active = p.pageIndex === activePageIndex;
                const edits = editCountByPage.get(p.pageIndex) ?? 0;
                return (
                  <button
                    key={p.pageIndex}
                    type="button"
                    onClick={() => {
                      blurFocusedField();
                      setActivePageIndex(p.pageIndex);
                      selectElement(null);
                      setShowMobilePages(false);
                      window.requestAnimationFrame(() => {
                        pageStageWrapperRefs.current[p.pageIndex]?.scrollIntoView({
                          behavior: 'smooth',
                          block: 'start',
                        });
                      });
                    }}
                    className={`w-20 shrink-0 rounded-xl border p-1.5 text-left transition-all duration-150 active:scale-[0.98] lg:w-auto ${
                      active
                        ? 'border-[#1D4ED8] bg-[#EFF6FF]'
                        : 'border-black/[0.08] bg-white hover:bg-[#F5F5F7]'
                    }`}
                  >
                    <img
                      src={p.thumbnailDataUrl}
                      alt={`Page ${p.pageIndex + 1} thumbnail`}
                      decoding="async"
                      className="mx-auto max-h-32 w-auto rounded-xs border border-[#E4E7EC] bg-white object-contain"
                    />
                    <div className="mt-1 flex items-center justify-between font-mono text-[10px] text-[#4B5563] tabular-nums">
                      <span>Page {p.pageIndex + 1}</span>
                      {edits > 0 && (
                        <span className="font-semibold text-[#1D4ED8]">{edits}</span>
                      )}
                    </div>
                  </button>
                );
              })}
            </div>
          </aside>
        )}

        {/* Spacious Google-Docs-Style Interactive Page Stage (full height in normal mode so main web scrollbar scrolls all the way down) */}
        <div
          ref={stageViewportRef}
          data-testid="pdf-editor-viewport"
          style={{ overflowAnchor: 'none', touchAction: 'pan-x pan-y' }}
          className={`min-w-0 rounded-2xl border border-[#E4E7EC] bg-[#EEF1F5] px-1 pt-2 sm:px-4 sm:pt-3 ${
            isFullscreen ? 'flex-1 min-h-0 overflow-auto pb-24 md:pb-8' : 'overflow-x-auto pb-24 md:pb-12'
          }`}
        >
          {currentPage && (
            <div className="mx-auto mb-2.5 flex max-w-[920px] items-center justify-between gap-2 px-1.5 text-xs text-[#4B5563] sm:mb-3 sm:px-0">
              <div className="hidden min-w-0 items-center gap-2 sm:flex">
                <span className="truncate font-medium text-[#111827]">{loadedPdf.filename}</span>
                <span className="text-[#9CA3AF]">·</span>
                <span className="truncate text-[#6B7280]">
                  {activeTool === 'select'
                    ? currentPage.isRasterPage
                      ? 'Double-click anywhere to type, or use Lift Area to move/delete logos and stamps.'
                      : `Click any text${
                          currentPage.detectedMedia.length > 0 ? ' or graphic' : ''
                        } to edit directly in-place (${currentPage.detectedRuns.length} text lines${
                          currentPage.detectedMedia.length > 0
                            ? `, ${currentPage.detectedMedia.length} media`
                            : ''
                        }).`
                    : activeTool === 'add-text'
                    ? 'Click anywhere on the page to start typing.'
                    : activeTool === 'zoom-area'
                    ? 'Click any spot to zoom in (Alt+Click out), or drag a box over an area to zoom right into it.'
                    : activeTool === 'lift'
                    ? 'Drag a rectangle over any logo, stamp, icon, or graphic to lift, move, or delete it.'
                    : activeTool === 'whiteout'
                    ? 'Drag over any region to erase with auto-matched background color.'
                    : 'Drag across text to apply a translucent highlight.'}
                </span>
              </div>

              {/* Compact Mobile Page + Hint (zoom stepper lives permanently in sticky top bar) */}
              <div className="flex min-w-0 items-center gap-1.5 text-[11px] sm:hidden">
                <span className="shrink-0 font-mono font-semibold text-[#111827] tabular-nums">
                  Page {activePageIndex + 1}/{loadedPdf.pageCount}
                </span>
                <span className="text-[#9CA3AF]">·</span>
                <span className="truncate text-[#6B7280]">
                  {activeTool === 'select'
                    ? 'Tap text or graphic'
                    : activeTool === 'add-text'
                    ? 'Tap to add text'
                    : activeTool === 'whiteout'
                    ? 'Drag to erase'
                    : activeTool === 'highlight'
                    ? 'Drag to highlight'
                    : activeTool === 'lift'
                    ? 'Drag to lift area'
                    : 'Tap or drag to zoom'}
                </span>
              </div>

              <div className="hidden shrink-0 items-center gap-2 font-mono text-[11px] tabular-nums text-[#6B7280] sm:flex">
                <span className="hidden md:inline text-[#9CA3AF]">
                  Ctrl+Wheel zoom · Ctrl+F find · F11 full
                </span>
                <span>
                  Page {activePageIndex + 1} / {loadedPdf.pageCount}
                </span>
              </div>
            </div>
          )}

          {previewCommit && (
            <div
              data-testid="pdf-history-preview-banner"
              className="mx-auto mb-3 flex max-w-[920px] flex-wrap items-center justify-between gap-2 rounded-lg border border-amber-300 bg-amber-50 px-3.5 py-2 text-xs text-[#92400E]"
            >
              <div className="min-w-0 flex items-center gap-2">
                <Eye className="h-3.5 w-3.5 shrink-0 text-[#D97706]" aria-hidden="true" />
                <span className="truncate font-medium">
                  Previewing version <span className="font-mono font-semibold">#{previewCommit.id}</span> ({previewCommit.message}) · read-only
                </span>
              </div>
              <div className="flex items-center gap-1.5 shrink-0">
                <button
                  type="button"
                  onClick={() => handleCheckoutCommit(previewCommit.id)}
                  className="rounded-md bg-[#D97706] px-2.5 py-1 text-[11px] font-semibold text-white hover:bg-[#B45309]"
                >
                  Restore This Version
                </button>
                <button
                  type="button"
                  onClick={() => handlePreviewCommit(null)}
                  className="rounded-md border border-amber-300 bg-white px-2.5 py-1 text-[11px] font-medium text-[#92400E] hover:bg-amber-100"
                >
                  Return to Live Edits
                </button>
              </div>
            </div>
          )}

          <div
            className={`${
              zoom > 100 ? 'min-w-fit' : 'w-full'
            } mx-auto flex flex-col items-center gap-4 sm:gap-6`}
          >
            {loadedPdf.pages.map((p) => {
              const isActivePage = p.pageIndex === activePageIndex;
              const baseScale = Math.min(1.45, maxPageDisplayWidth / Math.max(p.widthPt, 1));
              const pageScale = baseScale * (zoom / 100);
              const pageWidthPx = Math.round(p.widthPt * pageScale);
              const pageHeightPx = Math.round(p.heightPt * pageScale);
              const editCount = editCountByPage.get(p.pageIndex) ?? 0;
              return (
                <div
                  key={p.pageIndex}
                  ref={(el) => {
                    pageStageWrapperRefs.current[p.pageIndex] = el;
                  }}
                  style={
                    isActivePage
                      ? { width: `${pageWidthPx}px` }
                      : {
                          width: `${pageWidthPx}px`,
                          height: `${pageHeightPx}px`,
                          contentVisibility: 'auto',
                          containIntrinsicSize: `${pageWidthPx}px ${pageHeightPx}px`,
                        }
                  }
                  className="scroll-mt-[calc(var(--app-header-h,93px)+64px)] flex flex-col items-center"
                >
                  {!isActivePage ? (
                    <button
                      type="button"
                      data-testid={`page-preview-btn-${p.pageIndex}`}
                      onClick={() => activatePagePreservingViewport(p.pageIndex)}
                      title={`Click to edit Page ${p.pageIndex + 1}`}
                      style={{
                        width: `${pageWidthPx}px`,
                        height: `${pageHeightPx}px`,
                      }}
                      className="group relative block overflow-hidden border border-[#D0D5DD] bg-white shadow-[0_3px_14px_rgba(15,23,42,0.06)] transition-shadow hover:border-[#1D4ED8]/60 hover:shadow-[0_6px_22px_rgba(29,78,216,0.12)]"
                    >
                      <img
                        src={p.previewDataUrl}
                        alt={`PDF Page ${p.pageIndex + 1}`}
                        loading="lazy"
                        decoding="async"
                        draggable={false}
                        className="pointer-events-none h-full w-full select-none object-fill"
                      />
                      <span className="pointer-events-none absolute right-2 top-2 rounded bg-[#111827]/75 px-2 py-0.5 font-mono text-[10px] font-medium text-white tabular-nums opacity-85 group-hover:bg-[#1D4ED8] group-hover:opacity-100">
                        Page {p.pageIndex + 1}
                        {editCount > 0 ? ` · ${editCount} edits` : ''} · Click to edit
                      </span>
                    </button>
                  ) : (
                    <>
              <div
                ref={canvasSurfaceRef}
                data-testid="pdf-editor-page-stage"
                onPointerDown={handleCanvasPointerDown}
                onDoubleClick={handleCanvasDoubleClick}
                style={{
                  width: `${Math.round(currentPage.widthPt * ptToPx)}px`,
                  height: `${Math.round(currentPage.heightPt * ptToPx)}px`,
                  touchAction:
                    activeTool === 'whiteout' ||
                    activeTool === 'highlight' ||
                    activeTool === 'lift' ||
                    activeTool === 'zoom-area'
                      ? 'none'
                      : 'pan-x pan-y',
                }}
                className={`relative select-none border border-[#D0D5DD] bg-white shadow-[0_6px_28px_rgba(15,23,42,0.08)] ${
                  activeTool === 'add-text'
                    ? 'cursor-text'
                    : activeTool === 'zoom-area'
                    ? 'cursor-zoom-in'
                    : activeTool === 'lift' || activeTool === 'whiteout' || activeTool === 'highlight'
                    ? 'cursor-crosshair'
                    : 'cursor-default'
                }`}
              >
                <img
                  src={currentPage.previewDataUrl}
                  alt={`Editable PDF Page ${activePageIndex + 1}`}
                  draggable={false}
                  decoding="async"
                  className="pointer-events-none h-full w-full select-none object-fill"
                />

                {/* Google Docs-style Search Match Highlight Overlays (yellow for matches, orange for active match) */}
                {showFindBar &&
                  activeSearchMatch &&
                  Array.from(matchesByTargetId.entries()).map(([targetId, list]) =>
                    list.map(({ match, globalIndex }) => {
                      const isActiveMatch = globalIndex === safeFindIndex;
                      const annotTarget =
                        match.source === 'annotation'
                          ? pageAnnotations.find((a) => a.id === targetId)
                          : null;
                      const runTarget =
                        match.source === 'native-run'
                          ? currentPage.detectedRuns.find((r) => r.id === targetId)
                          : null;
                      const boxX = annotTarget
                        ? annotTarget.xPt
                        : runTarget
                        ? runTarget.xPt
                        : match.xPt;
                      const boxY = annotTarget
                        ? annotTarget.yPt
                        : runTarget
                        ? runTarget.yPt
                        : match.yPt;
                      const boxW =
                        annotTarget && (annotTarget.type === 'replace-text' || annotTarget.type === 'add-text')
                          ? annotTarget.widthPt
                          : runTarget
                          ? runTarget.widthPt
                          : match.widthPt;
                      const boxH =
                        annotTarget && (annotTarget.type === 'replace-text' || annotTarget.type === 'add-text')
                          ? Math.max(14, annotTarget.fontSizePt * 1.4)
                          : runTarget
                          ? runTarget.heightPt
                          : match.heightPt;
                      const textLen = Math.max(1, match.fullText.length);
                      const subStartFrac = Math.min(0.95, match.charStart / textLen);
                      const subSpanFrac = Math.max(
                        0.08,
                        Math.min(1 - subStartFrac, (match.charEnd - match.charStart) / textLen)
                      );
                      const isSingleLineNative = match.source === 'native-run' && !match.fullText.includes('\n');
                      const leftPt = isSingleLineNative ? boxX + boxW * subStartFrac : boxX;
                      const widthPt = isSingleLineNative ? Math.max(10, boxW * subSpanFrac) : boxW;

                      return (
                        <div
                          key={`${targetId}-${globalIndex}`}
                          ref={isActiveMatch ? activeMatchRef : undefined}
                          data-testid={isActiveMatch ? 'pdf-active-search-match' : 'pdf-search-match'}
                          style={{
                            left: `${leftPt * ptToPx}px`,
                            top: `${boxY * ptToPx}px`,
                            width: `${widthPt * ptToPx}px`,
                            height: `${Math.max(12, boxH) * ptToPx}px`,
                          }}
                          className={`pointer-events-none absolute z-20 rounded-[2px] border ${
                            isActiveMatch
                              ? 'border-[#EA580C] bg-[#FB923C]/45 ring-2 ring-[#EA580C]'
                              : 'border-[#F59E0B]/70 bg-[#FEF08A]/60'
                          }`}
                        />
                      );
                    })
                  )}

                {/* Clickable Detected Native Media / Images / Logos */}
                {activeTool === 'select' &&
                  !isPreviewingHistory &&
                  currentPage.detectedMedia.map((media) => {
                    if (handledMediaIdsOnPage.has(media.id)) return null;
                    return (
                      <button
                        key={media.id}
                        type="button"
                        data-testid={`detected-media-${media.id}`}
                        title="Click to move, resize, replace, or delete this image"
                        onClick={(e) => {
                          e.stopPropagation();
                          blurFocusedField();
                          openMediaForDirectEdit(media);
                        }}
                        style={{
                          left: `${media.xPt * ptToPx}px`,
                          top: `${media.yPt * ptToPx}px`,
                          width: `${Math.max(18, media.widthPt * ptToPx)}px`,
                          height: `${Math.max(18, media.heightPt * ptToPx)}px`,
                        }}
                        className={`group absolute rounded-[2px] border transition-colors ${
                          showRegions
                            ? 'border-dashed border-emerald-600/70 bg-emerald-500/5 hover:border-emerald-600 hover:bg-emerald-500/12'
                            : 'border-transparent hover:border-[#1D4ED8]/70 hover:bg-[#1D4ED8]/6'
                        }`}
                      >
                        <span className="pointer-events-none absolute -top-5 left-0 hidden rounded bg-[#111827] px-1.5 py-0.5 text-[10px] font-medium text-white whitespace-nowrap group-hover:block">
                          Image · Click to edit
                        </span>
                      </button>
                    );
                  })}

                {/* Clickable Native Text Runs — Style-Matched In-Place Editing */}
                {activeTool === 'select' &&
                  !isPreviewingHistory &&
                  currentPage.detectedRuns.map((run) => {
                    if (replacedRunIdsOnPage.has(run.id)) return null;
                    const isMatch = matchesByTargetId.has(run.id);
                    return (
                      <button
                        key={run.id}
                        type="button"
                        data-testid={`detected-run-${run.id}`}
                        title={`Click to edit: "${run.text}"`}
                        onClick={(e) => {
                          e.stopPropagation();
                          openRunForInPlaceEdit(run);
                        }}
                        style={{
                          left: `${run.xPt * ptToPx}px`,
                          top: `${run.yPt * ptToPx}px`,
                          width: `${Math.max(14, run.widthPt * ptToPx)}px`,
                          height: `${Math.max(12, run.heightPt * ptToPx)}px`,
                        }}
                        className={`absolute rounded-[2px] border transition-colors cursor-text ${
                          isMatch
                            ? 'border-amber-500/80 bg-transparent'
                            : showRegions
                            ? 'border-dashed border-[#1D4ED8]/45 bg-[#1D4ED8]/4 hover:border-[#1D4ED8] hover:bg-[#1D4ED8]/10'
                            : 'border-transparent hover:border-[#1D4ED8]/55 hover:bg-[#1D4ED8]/6'
                        }`}
                      />
                    );
                  })}

              {/* Whiteout Overlays */}
              {pageAnnotBuckets.whiteouts.map((w) => {
                  const selected = selectedId === w.id;
                  return (
                    <div
                      key={w.id}
                      onPointerDown={(e) => startOverlayDrag(e, w, 'move')}
                      style={{
                        left: `${w.xPt * ptToPx}px`,
                        top: `${w.yPt * ptToPx}px`,
                        width: `${w.widthPt * ptToPx}px`,
                        height: `${w.heightPt * ptToPx}px`,
                        backgroundColor: w.fillColor,
                      }}
                      className={`absolute cursor-move touch-none ${
                        activeTool !== 'select' ? 'pointer-events-none' : ''
                      } ${
                        selected
                          ? 'ring-2 ring-[#1D4ED8]'
                          : 'hover:ring-1 hover:ring-[#1D4ED8]/50'
                      }`}
                    >
                      {selected && (
                        <div
                          onPointerDown={(e) => startOverlayDrag(e, w, 'resize')}
                          className="absolute -bottom-1.5 -right-1.5 h-3.5 w-3.5 cursor-nwse-resize touch-none rounded-xs border border-white bg-[#1D4ED8]"
                        />
                      )}
                    </div>
                  );
                })}

              {/* Image & Lifted/Detected Media Annotations */}
              {pageAnnotBuckets.images.map((imgAnnot) => {
                  const selected = selectedId === imgAnnot.id;
                  const hasMask =
                    imgAnnot.maskXPt !== undefined &&
                    imgAnnot.maskYPt !== undefined &&
                    imgAnnot.maskWidthPt !== undefined &&
                    imgAnnot.maskHeightPt !== undefined;

                  return (
                    <div key={imgAnnot.id} className={activeTool !== 'select' ? 'pointer-events-none' : ''}>
                      {/* Background-matched mask covering original media/lifted spot */}
                      {hasMask && (
                        <div
                          onClick={(e) => {
                            if (!imgAnnot.deleted) return;
                            e.stopPropagation();
                            blurFocusedField();
                            selectElement(imgAnnot.id);
                          }}
                          style={{
                            left: `${(imgAnnot.maskXPt! - 1) * ptToPx}px`,
                            top: `${(imgAnnot.maskYPt! - 1) * ptToPx}px`,
                            width: `${(imgAnnot.maskWidthPt! + 2) * ptToPx}px`,
                            height: `${(imgAnnot.maskHeightPt! + 2) * ptToPx}px`,
                            backgroundColor: imgAnnot.maskColor ?? '#FFFFFF',
                          }}
                          className={`absolute ${
                            imgAnnot.deleted && activeTool === 'select'
                              ? selected
                                ? 'cursor-pointer ring-2 ring-dashed ring-[#1D4ED8]'
                                : showRegions
                                ? 'cursor-pointer border border-dashed border-[#94A3B8]/60'
                                : 'cursor-pointer hover:ring-1 hover:ring-[#94A3B8]/50'
                              : 'pointer-events-none'
                          }`}
                        />
                      )}

                      {/* Active movable/resizable image element */}
                      {!imgAnnot.deleted && (
                        <div
                          data-testid={`image-annot-${imgAnnot.id}`}
                          onPointerDown={(e) => startOverlayDrag(e, imgAnnot, 'move')}
                          style={{
                            left: `${imgAnnot.xPt * ptToPx}px`,
                            top: `${imgAnnot.yPt * ptToPx}px`,
                            width: `${imgAnnot.widthPt * ptToPx}px`,
                            height: `${imgAnnot.heightPt * ptToPx}px`,
                            opacity: imgAnnot.opacity,
                          }}
                          className={`absolute cursor-move touch-none ${
                            activeTool !== 'select' ? 'pointer-events-none' : ''
                          } ${
                            selected
                              ? 'ring-2 ring-[#1D4ED8]'
                              : 'hover:ring-1 hover:ring-[#1D4ED8]/60'
                          }`}
                        >
                          <img
                            src={imgAnnot.src}
                            alt={imgAnnot.label ?? 'Placed image'}
                            draggable={false}
                            className="pointer-events-none h-full w-full object-fill"
                          />
                          {selected && (
                            <div
                              onPointerDown={(e) => startOverlayDrag(e, imgAnnot, 'resize')}
                              title="Drag to resize (hold Shift to unlock aspect ratio)"
                              className="absolute -bottom-1.5 -right-1.5 h-4 w-4 cursor-nwse-resize touch-none rounded-xs border-2 border-white bg-[#1D4ED8] shadow-xs"
                            />
                          )}
                        </div>
                      )}
                    </div>
                  );
                })}

              {/* Vector Icons & Shapes */}
              {pageAnnotBuckets.shapes.map((shape) => {
                  const selected = selectedId === shape.id;
                  return (
                    <div
                      key={shape.id}
                      data-testid={`shape-annot-${shape.id}`}
                      onPointerDown={(e) => startOverlayDrag(e, shape, 'move')}
                      style={{
                        left: `${shape.xPt * ptToPx}px`,
                        top: `${shape.yPt * ptToPx}px`,
                        width: `${shape.widthPt * ptToPx}px`,
                        height: `${shape.heightPt * ptToPx}px`,
                        opacity: shape.opacity,
                      }}
                      className={`absolute cursor-move touch-none ${
                        activeTool !== 'select' ? 'pointer-events-none' : ''
                      } ${
                        selected
                          ? 'ring-2 ring-[#1D4ED8]'
                          : 'hover:ring-1 hover:ring-[#1D4ED8]/55'
                      }`}
                    >
                      <VectorShapeSvg shape={shape} />
                      {selected && (
                        <div
                          onPointerDown={(e) => startOverlayDrag(e, shape, 'resize')}
                          className="absolute -bottom-1.5 -right-1.5 h-4 w-4 cursor-nwse-resize touch-none rounded-xs border-2 border-white bg-[#1D4ED8] shadow-xs"
                        />
                      )}
                    </div>
                  );
                })}

              {/* Highlight Overlays */}
              {pageAnnotBuckets.highlights.map((hl) => {
                  const selected = selectedId === hl.id;
                  return (
                    <div
                      key={hl.id}
                      onPointerDown={(e) => startOverlayDrag(e, hl, 'move')}
                      style={{
                        left: `${hl.xPt * ptToPx}px`,
                        top: `${hl.yPt * ptToPx}px`,
                        width: `${hl.widthPt * ptToPx}px`,
                        height: `${hl.heightPt * ptToPx}px`,
                        backgroundColor: hl.color,
                        opacity: hl.opacity,
                      }}
                      className={`absolute cursor-move touch-none mix-blend-multiply ${
                        activeTool !== 'select' ? 'pointer-events-none' : ''
                      } ${selected ? 'ring-2 ring-[#1D4ED8]' : 'hover:ring-1 hover:ring-[#1D4ED8]/50'}`}
                    >
                      {selected && (
                        <div
                          onPointerDown={(e) => startOverlayDrag(e, hl, 'resize')}
                          className="absolute -bottom-1.5 -right-1.5 h-3.5 w-3.5 cursor-nwse-resize touch-none rounded-xs border border-white bg-[#1D4ED8]"
                        />
                      )}
                    </div>
                  );
                })}

              {/* In-Place Replaced Text Overlays (blends seamlessly into original doc styling) */}
              {pageAnnotBuckets.replaceTexts.map((rep) => {
                  const selected = selectedId === rep.id;
                  const isErased = rep.text.trim().length === 0 && !selected;
                  const useLoadedFace =
                    Boolean(rep.loadedFontFaceName) &&
                    hasFontFaceGlyphCoverage(rep.loadedFontFaceName, rep.text);
                  const activeSizePt = useLoadedFace
                    ? rep.fontSizePt
                    : rep.fallbackFontSizePt ?? rep.fontSizePt;
                  const activeLetterSpacing = useLoadedFace
                    ? rep.letterSpacingEm
                    : rep.fallbackLetterSpacingEm ?? rep.letterSpacingEm;
                  const activeScaleX = useLoadedFace
                    ? rep.scaleX ?? 1
                    : rep.fallbackScaleX ?? rep.scaleX ?? 1;
                  const hasScaleX = Math.abs(activeScaleX - 1) > 0.015;
                  const baselineShiftPx =
                    !useLoadedFace && rep.fallbackFontSizePt && rep.fallbackFontSizePt !== rep.fontSizePt
                      ? (rep.fontSizePt - rep.fallbackFontSizePt) * 0.89 * ptToPx
                      : 0;
                  const textDecor = [
                    rep.underline ? 'underline' : '',
                    rep.strike ? 'line-through' : '',
                  ]
                    .filter(Boolean)
                    .join(' ');
                  return (
                    <div key={rep.id} className={activeTool !== 'select' ? 'pointer-events-none' : ''}>
                      {/* Seamless background-matched mask over original PDF text */}
                      <div
                        onClick={(e) => {
                          e.stopPropagation();
                          blurFocusedField();
                          selectElement(rep.id);
                        }}
                        style={{
                          left: `${(rep.maskXPt - 1.5) * ptToPx}px`,
                          top: `${(rep.maskYPt - 1.5) * ptToPx}px`,
                          width: `${(rep.maskWidthPt + 3) * ptToPx}px`,
                          height: `${(rep.maskHeightPt + 3) * ptToPx}px`,
                          backgroundColor: rep.maskColor,
                        }}
                        className={`absolute ${
                          isErased && activeTool === 'select'
                            ? showRegions
                              ? 'cursor-pointer border border-dashed border-[#94A3B8]/60'
                              : 'cursor-pointer hover:ring-1 hover:ring-[#94A3B8]/40'
                            : 'pointer-events-none'
                        }`}
                      />

                      {!isErased && (
                        <div
                          onClick={(e) => {
                            e.stopPropagation();
                            selectElement(rep.id);
                          }}
                          style={{
                            left: `${rep.xPt * ptToPx}px`,
                            top: `${rep.yPt * ptToPx}px`,
                            width: `${rep.widthPt * ptToPx}px`,
                          }}
                          className={`absolute rounded-[2px] ${
                            activeTool !== 'select' ? 'pointer-events-none' : ''
                          } ${
                            selected
                              ? 'ring-2 ring-[#1D4ED8]'
                              : 'hover:ring-1 hover:ring-[#1D4ED8]/45'
                          }`}
                        >
                          {selected && (
                            <div
                              onPointerDown={(e) => startOverlayDrag(e, rep, 'move')}
                              title="Drag to reposition text"
                              className="absolute -left-5 top-0 flex h-5 w-4 cursor-move touch-none items-center justify-center rounded-l bg-[#1D4ED8] text-white shadow-xs"
                            >
                              <GripVertical className="h-3 w-3" />
                            </div>
                          )}
                          <textarea
                            ref={(el) => {
                              if (el) {
                                textareaRefs.current.set(rep.id, el);
                                el.style.height = 'auto';
                                el.style.height = `${el.scrollHeight}px`;
                              } else {
                                textareaRefs.current.delete(rep.id);
                              }
                            }}
                            value={rep.text}
                            readOnly={isPreviewingHistory}
                            spellCheck={false}
                            placeholder="Type replacement, or Esc + Del to restore"
                            rows={1}
                            onKeyDown={(e) => {
                              if (isPreviewingHistory) return;
                              handleTextAreaKeyDown(e, rep.id);
                            }}
                            onFocus={() => {
                              selectElement(rep.id);
                              if (!textEditBaselineRef.current || textEditBaselineRef.current.id !== rep.id) {
                                textEditBaselineRef.current = {
                                  id: rep.id,
                                  text: rep.text,
                                  snapshot: cloneAnnotations(history.present),
                                };
                              }
                            }}
                            onBlur={() => {
                              const base = textEditBaselineRef.current;
                              if (base && base.id === rep.id) {
                                textEditBaselineRef.current = null;
                                if (base.text !== rep.text) {
                                  setHistory((h) => ({
                                    past: [...h.past.slice(-60), base.snapshot],
                                    present: h.present,
                                    future: [],
                                  }));
                                }
                              }
                            }}
                            onChange={(e) => {
                              const el = e.currentTarget;
                              el.style.height = 'auto';
                              el.style.height = `${el.scrollHeight}px`;
                              const val = el.value;
                              updateAnnotationsSilent((prev) =>
                                prev.map((a) =>
                                  a.id === rep.id && a.type === 'replace-text'
                                    ? { ...a, text: val }
                                    : a
                                )
                              );
                            }}
                            style={{
                              fontFamily: buildMatchedFontFamilyStack(
                                rep.fontFamily,
                                rep.detectedFontName,
                                useLoadedFace ? rep.loadedFontFaceName : undefined
                              ),
                              fontSize: `${activeSizePt * ptToPx}px`,
                              lineHeight: rep.text.includes('\n') ? 1.48 : 1.12,
                              letterSpacing: activeLetterSpacing
                                ? `${activeLetterSpacing}em`
                                : 'normal',
                              fontSynthesis: useLoadedFace ? 'none' : 'weight style',
                              fontWeight: useLoadedFace ? 400 : rep.bold ? 700 : 400,
                              fontStyle: useLoadedFace
                                ? 'normal'
                                : rep.italic
                                ? 'italic'
                                : 'normal',
                              textDecoration: textDecor || 'none',
                              textAlign: rep.align ?? 'left',
                              color: rep.color,
                              margin: 0,
                              marginTop: baselineShiftPx ? `${baselineShiftPx}px` : 0,
                              width: hasScaleX ? `${100 / activeScaleX}%` : '100%',
                              transform: hasScaleX ? `scaleX(${activeScaleX})` : undefined,
                              transformOrigin: hasScaleX ? 'left top' : undefined,
                            }}
                            className="block resize-none overflow-hidden bg-transparent p-0 focus:outline-none"
                          />
                          {selected && (
                            <div
                              onPointerDown={(e) => startOverlayDrag(e, rep, 'resize')}
                              title="Drag to resize text box width"
                              className="absolute -right-1.5 top-1/2 h-4 w-3 -translate-y-1/2 cursor-ew-resize touch-none rounded-xs border border-white bg-[#1D4ED8]"
                            />
                          )}
                        </div>
                      )}
                    </div>
                  );
                })}

              {/* Added Text Box Overlays */}
              {pageAnnotBuckets.addTexts.map((box) => {
                  const selected = selectedId === box.id;
                  const useLoadedFace =
                    Boolean(box.loadedFontFaceName) &&
                    hasFontFaceGlyphCoverage(box.loadedFontFaceName, box.text);
                  const activeSizePt = useLoadedFace
                    ? box.fontSizePt
                    : box.fallbackFontSizePt ?? box.fontSizePt;
                  const activeLetterSpacing = useLoadedFace
                    ? box.letterSpacingEm
                    : box.fallbackLetterSpacingEm ?? box.letterSpacingEm;
                  const activeScaleX = useLoadedFace
                    ? box.scaleX ?? 1
                    : box.fallbackScaleX ?? box.scaleX ?? 1;
                  const hasScaleX = Math.abs(activeScaleX - 1) > 0.015;
                  const baselineShiftPx =
                    !useLoadedFace && box.fallbackFontSizePt && box.fallbackFontSizePt !== box.fontSizePt
                      ? (box.fontSizePt - box.fallbackFontSizePt) * 0.89 * ptToPx
                      : 0;
                  const textDecor = [
                    box.underline ? 'underline' : '',
                    box.strike ? 'line-through' : '',
                  ]
                    .filter(Boolean)
                    .join(' ');
                  return (
                    <div
                      key={box.id}
                      onClick={(e) => {
                        e.stopPropagation();
                        selectElement(box.id);
                      }}
                      style={{
                        left: `${box.xPt * ptToPx}px`,
                        top: `${box.yPt * ptToPx}px`,
                        width: `${box.widthPt * ptToPx}px`,
                        backgroundColor: box.backgroundColor ?? 'transparent',
                      }}
                      className={`absolute rounded-[2px] ${
                        box.backgroundColor ? 'px-1 py-0.5' : 'p-0'
                      } ${activeTool !== 'select' ? 'pointer-events-none' : ''} ${
                        selected
                          ? 'ring-2 ring-[#1D4ED8]'
                          : 'hover:ring-1 hover:ring-[#1D4ED8]/50'
                      }`}
                    >
                      {selected && (
                        <div
                          onPointerDown={(e) => startOverlayDrag(e, box, 'move')}
                          title="Drag to move text box"
                          className="absolute -left-5 top-0 flex h-5 w-4 cursor-move touch-none items-center justify-center rounded-l bg-[#1D4ED8] text-white shadow-xs"
                        >
                          <GripVertical className="h-3 w-3" />
                        </div>
                      )}
                      <textarea
                        ref={(el) => {
                          if (el) {
                            textareaRefs.current.set(box.id, el);
                            el.style.height = 'auto';
                            el.style.height = `${el.scrollHeight}px`;
                          } else {
                            textareaRefs.current.delete(box.id);
                          }
                        }}
                        value={box.text}
                        readOnly={isPreviewingHistory}
                        spellCheck={false}
                        placeholder="Type text…"
                        rows={1}
                        onKeyDown={(e) => {
                          if (isPreviewingHistory) return;
                          handleTextAreaKeyDown(e, box.id);
                        }}
                        onFocus={() => {
                          selectElement(box.id);
                          if (!textEditBaselineRef.current || textEditBaselineRef.current.id !== box.id) {
                            textEditBaselineRef.current = {
                              id: box.id,
                              text: box.text,
                              snapshot: cloneAnnotations(history.present),
                            };
                          }
                        }}
                        onBlur={() => {
                          const base = textEditBaselineRef.current;
                          if (base && base.id === box.id) {
                            textEditBaselineRef.current = null;
                            if (base.text !== box.text) {
                              setHistory((h) => ({
                                past: [...h.past.slice(-60), base.snapshot],
                                present: h.present,
                                future: [],
                              }));
                            }
                          }
                        }}
                        onChange={(e) => {
                          const el = e.currentTarget;
                          el.style.height = 'auto';
                          el.style.height = `${el.scrollHeight}px`;
                          const val = el.value;
                          updateAnnotationsSilent((prev) =>
                            prev.map((a) =>
                              a.id === box.id && a.type === 'add-text'
                                ? { ...a, text: val }
                                : a
                            )
                          );
                        }}
                        style={{
                          fontFamily: buildMatchedFontFamilyStack(
                            box.fontFamily,
                            box.detectedFontName,
                            useLoadedFace ? box.loadedFontFaceName : undefined
                          ),
                          fontSize: `${activeSizePt * ptToPx}px`,
                          lineHeight: box.text.includes('\n') ? 1.48 : 1.12,
                          letterSpacing: activeLetterSpacing
                            ? `${activeLetterSpacing}em`
                            : 'normal',
                          fontSynthesis: useLoadedFace ? 'none' : 'weight style',
                          fontWeight: useLoadedFace ? 400 : box.bold ? 700 : 400,
                          fontStyle: useLoadedFace
                            ? 'normal'
                            : box.italic
                            ? 'italic'
                            : 'normal',
                          textDecoration: textDecor || 'none',
                          textAlign: box.align,
                          color: box.color,
                          margin: 0,
                          marginTop: baselineShiftPx ? `${baselineShiftPx}px` : 0,
                          width: hasScaleX ? `${100 / activeScaleX}%` : '100%',
                          transform: hasScaleX ? `scaleX(${activeScaleX})` : undefined,
                          transformOrigin: hasScaleX ? 'left top' : undefined,
                        }}
                        className="block resize-none overflow-hidden bg-transparent p-0 focus:outline-none"
                      />
                      {selected && (
                        <div
                          onPointerDown={(e) => startOverlayDrag(e, box, 'resize')}
                          title="Drag to resize text box width"
                          className="absolute -right-1.5 top-1/2 h-4 w-3 -translate-y-1/2 cursor-ew-resize touch-none rounded-xs border border-white bg-[#1D4ED8]"
                        />
                      )}
                    </div>
                  );
                })}

                {/* Live Rubber-Band Draft for Zoom Area / Lift Area / Erase / Highlight */}
                {drawDraft && (
                  <div
                    style={{
                      left: `${Math.min(drawDraft.startXPt, drawDraft.currXPt) * ptToPx}px`,
                      top: `${Math.min(drawDraft.startYPt, drawDraft.currYPt) * ptToPx}px`,
                      width: `${Math.abs(drawDraft.currXPt - drawDraft.startXPt) * ptToPx}px`,
                      height: `${Math.abs(drawDraft.currYPt - drawDraft.startYPt) * ptToPx}px`,
                    }}
                    className={`pointer-events-none absolute border-2 border-dashed ${
                      activeTool === 'highlight'
                        ? 'border-amber-500 bg-amber-300/35'
                        : activeTool === 'lift'
                        ? 'border-emerald-600 bg-emerald-500/12'
                        : activeTool === 'zoom-area'
                        ? 'border-[#1D4ED8] bg-[#1D4ED8]/10'
                        : 'border-[#1D4ED8] bg-white/80'
                    }`}
                  />
                )}
              </div>
                    </>
                  )}
                </div>
              );
            })}
          </div>
        </div>

        {/* Git-Style File Edit History Panel (bottom-sheet overlay on < lg so it opens immediately in view on multi-page PDFs) */}
        {showHistoryPanel && gitRecord && (
          <div
            className="fixed inset-0 z-50 flex items-end justify-center bg-black/30 p-3 backdrop-blur-[1px] sm:items-center lg:static lg:inset-auto lg:z-auto lg:block lg:bg-transparent lg:p-0 lg:backdrop-blur-none"
            onClick={(e) => {
              if (e.target === e.currentTarget) {
                setShowHistoryPanel(false);
              }
            }}
          >
            <div className="max-h-[82dvh] w-full max-w-md overflow-y-auto rounded-xl lg:max-h-none lg:max-w-none lg:overflow-visible">
              <GitHistoryPanel
                record={gitRecord}
                workingAnnotations={annotations}
                autoCommitEnabled={autoCommitEnabled}
                isFullscreen={isFullscreen}
                previewCommitId={previewCommitId}
                onToggleAutoCommit={() => setAutoCommitEnabled((v) => !v)}
                onCommit={handleManualCommit}
                onPreviewCommit={handlePreviewCommit}
                onCheckout={handleCheckoutCommit}
                onResetToInitial={handleResetToInitial}
                onClose={() => setShowHistoryPanel(false)}
              />
            </div>
          </div>
        )}
      </div>

      {/* Floating Bottom macOS Tool Dock on Mobile (< md), fixed safely above home indicator & hidden while typing */}
      {isActive && !isMobileInputFocused && (
        <div className="pointer-events-none fixed inset-x-3 bottom-3 z-40 flex flex-col items-center gap-2 pb-[env(safe-area-inset-bottom)] md:hidden">
          {showMobileMoreTools && (
            <div className="pointer-events-auto w-full max-w-[390px] rounded-2xl border border-black/[0.1] bg-white/98 p-2.5 shadow-[0_12px_32px_rgba(15,23,42,0.18)]">
              <div className="mb-2 flex items-center justify-between px-1">
                <span className="text-[11px] font-semibold text-[#6B7280] uppercase tracking-wide">
                  More Tools &amp; Insert
                </span>
                <button
                  type="button"
                  onClick={() => setShowMobileMoreTools(false)}
                  aria-label="Close more tools"
                  className="rounded-lg p-1 text-[#6B7280] active:bg-[#F3F4F6]"
                >
                  <X className="h-3.5 w-3.5" aria-hidden="true" />
                </button>
              </div>
              <div className="grid grid-cols-3 gap-1.5">
                <button
                  type="button"
                  onClick={() => {
                    blurFocusedField();
                    setActiveTool('lift');
                    setShowMobileMoreTools(false);
                  }}
                  className={`flex items-center justify-center gap-1.5 rounded-xl border py-2 text-xs font-medium ${
                    activeTool === 'lift'
                      ? 'border-[#1D4ED8] bg-[#EFF6FF] text-[#1D4ED8]'
                      : 'border-black/[0.08] bg-[#F9FAFB] text-[#111827]'
                  }`}
                >
                  <Scissors className="h-3.5 w-3.5" aria-hidden="true" />
                  <span>Lift Area</span>
                </button>
                <button
                  type="button"
                  onClick={() => {
                    blurFocusedField();
                    setActiveTool('zoom-area');
                    setShowMobileMoreTools(false);
                  }}
                  className={`flex items-center justify-center gap-1.5 rounded-xl border py-2 text-xs font-medium ${
                    activeTool === 'zoom-area'
                      ? 'border-[#1D4ED8] bg-[#EFF6FF] text-[#1D4ED8]'
                      : 'border-black/[0.08] bg-[#F9FAFB] text-[#111827]'
                  }`}
                >
                  <ZoomIn className="h-3.5 w-3.5" aria-hidden="true" />
                  <span>Zoom Box</span>
                </button>
                <button
                  type="button"
                  onClick={() => {
                    setShowMobileMoreTools(false);
                    insertImageInputRef.current?.click();
                  }}
                  className="flex items-center justify-center gap-1.5 rounded-xl border border-black/[0.08] bg-[#F9FAFB] py-2 text-xs font-medium text-[#111827]"
                >
                  <ImagePlus className="h-3.5 w-3.5 text-[#1D4ED8]" aria-hidden="true" />
                  <span>Image</span>
                </button>
              </div>
              <div className="mt-2 border-t border-[#ECEEF2] pt-2">
                <div className="mb-1.5 px-1 text-[10px] font-semibold text-[#6B7280] uppercase">
                  Insert Shape / Icon
                </div>
                <div className="grid grid-cols-3 gap-1.5">
                  {SHAPE_OPTIONS.map((opt) => (
                    <button
                      key={opt.kind}
                      type="button"
                      onClick={() => {
                        handleInsertShape(opt.kind);
                        setShowMobileMoreTools(false);
                      }}
                      className="flex items-center justify-center gap-1.5 rounded-xl border border-black/[0.06] bg-white py-1.5 text-[11px] font-medium text-[#111827] active:bg-[#EFF6FF]"
                    >
                      <ShapeKindGlyph kind={opt.kind} />
                      <span>{opt.label}</span>
                    </button>
                  ))}
                </div>
              </div>
            </div>
          )}

          <div
            aria-label="Mobile quick editor tools"
            className="pointer-events-auto flex w-full max-w-[390px] items-center justify-between gap-0.5 rounded-2xl border border-black/[0.1] bg-white/98 px-1.5 py-1.5 shadow-[0_10px_30px_rgba(15,23,42,0.16)]"
          >
            <div className="flex shrink-0 items-center">
              <button
                type="button"
                title="Undo"
                aria-label="Undo"
                disabled={isPreviewingHistory || history.past.length === 0}
                onClick={handleUndo}
                className="inline-flex h-9 w-8 items-center justify-center rounded-xl text-[#374151] active:bg-[#F3F4F6] disabled:opacity-30"
              >
                <Undo2 className="h-4 w-4" aria-hidden="true" />
              </button>
              <button
                type="button"
                title="Redo"
                aria-label="Redo"
                disabled={isPreviewingHistory || history.future.length === 0}
                onClick={handleRedo}
                className="inline-flex h-9 w-8 items-center justify-center rounded-xl text-[#374151] active:bg-[#F3F4F6] disabled:opacity-30"
              >
                <Redo2 className="h-4 w-4" aria-hidden="true" />
              </button>
            </div>

            <div className="h-5 w-px shrink-0 bg-black/[0.08]" aria-hidden="true" />

            {(
              [
                { id: 'select', label: 'Edit', icon: MousePointer2 },
                { id: 'add-text', label: 'Text', icon: Type },
                { id: 'whiteout', label: 'Erase', icon: Eraser },
                { id: 'highlight', label: 'Mark', icon: Highlighter },
              ] as const
            ).map((t) => {
              const Icon = t.icon;
              const active = activeTool === t.id;
              return (
                <button
                  key={t.id}
                  type="button"
                  onClick={() => {
                    blurFocusedField();
                    setActiveTool(t.id);
                    setShowShapeMenu(false);
                    setShowMobileMoreTools(false);
                  }}
                  className={`flex min-w-0 flex-1 flex-col items-center justify-center gap-0.5 rounded-xl py-1 text-[10px] font-medium transition-all duration-150 active:scale-[0.96] ${
                    active
                      ? 'bg-[#EFF6FF] font-semibold text-[#1D4ED8]'
                      : 'text-[#4B5563]'
                  }`}
                >
                  <Icon className="h-3.5 w-3.5" aria-hidden="true" />
                  <span>{t.label}</span>
                </button>
              );
            })}

            <button
              type="button"
              aria-label="More tools and insert"
              aria-expanded={showMobileMoreTools}
              onClick={() => {
                setShowMobileMoreTools((v) => !v);
                setShowMobileOptions(false);
              }}
              className={`flex min-w-0 flex-1 flex-col items-center justify-center gap-0.5 rounded-xl py-1 text-[10px] font-medium transition-all duration-150 active:scale-[0.96] ${
                showMobileMoreTools || activeTool === 'lift' || activeTool === 'zoom-area'
                  ? 'bg-[#EFF6FF] font-semibold text-[#1D4ED8]'
                  : 'text-[#4B5563]'
              }`}
            >
              <Plus className="h-3.5 w-3.5" aria-hidden="true" />
              <span>More</span>
            </button>
          </div>
        </div>
      )}
    </div>
  );
}
