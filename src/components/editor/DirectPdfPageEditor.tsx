import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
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
  Eraser,
  Eye,
  EyeOff,
  FileDown,
  FileText,
  FileUp,
  GripVertical,
  Highlighter,
  ImagePlus,
  Italic,
  Minus,
  MousePointer2,
  Plus,
  Redo2,
  RotateCcw,
  Scissors,
  Search,
  Shapes,
  Square,
  Star,
  Strikethrough,
  Trash2,
  Type,
  Underline as UnderlineIcon,
  Undo2,
  X,
} from 'lucide-react';
import type {
  AddTextAnnotation,
  DetectedPdfMediaItem,
  DetectedPdfTextRun,
  EditorShapeKind,
  HighlightAnnotation,
  ImageAnnotation,
  LoadedEditablePdf,
  PdfFontFamily,
  PdfPageAnnotation,
  ReplaceTextAnnotation,
  ShapeAnnotation,
  TiptapJsonNode,
  WhiteoutAnnotation,
} from '../../types/editor';
import type { PdfQueueItem } from '../../types/pdf';
import {
  applyAnnotationsToPdf,
  convertExtractedLinesToTiptapDoc,
  findMatchesInPdfText,
  replaceAllInPdfPages,
} from '../../utils/pdfEditorCore';
import {
  convertImageFileToPdfBytes,
  cropRegionFromPreviewDataUrl,
  loadPdfForEditing,
  readImageFileAsPdfReadyDataUrl,
  sampleRegionColorsFromPreviewDataUrl,
} from '../../utils/pdfEditorRender';
import { triggerFileDownload } from '../../utils/pdfToolsRender';
import { ToolDropZone, ToolProgressBar, ToolResultBanner } from '../tools/ToolSharedUi';

type CanvasTool = 'select' | 'add-text' | 'lift' | 'whiteout' | 'highlight';

const TEXT_COLORS = ['#111827', '#1D4ED8', '#B91C1C', '#15803D', '#4B5563', '#FFFFFF'];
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

const CSS_FONT_MAP: Record<PdfFontFamily, string> = {
  helvetica: '"DM Sans", Helvetica, Arial, sans-serif',
  times: 'Georgia, "Times New Roman", serif',
  courier: '"IBM Plex Mono", "Courier New", monospace',
};

const ACCEPTED_IMPORT_TYPES =
  'application/pdf,.pdf,image/png,image/jpeg,image/webp,.png,.jpg,.jpeg,.webp';

interface DirectPdfPageEditorProps {
  sessionQueue: PdfQueueItem[];
  externalPdfFile?: {
    filename: string;
    bytes: Uint8Array;
    sourceKind?: 'pdf' | 'image';
    nonce: number;
  } | null;
  onSendPdfToCompressor: (filename: string, bytes: Uint8Array) => void;
  onConvertToDocsWriter: (title: string, doc: TiptapJsonNode) => void;
  onDocumentStateChange?: (hasDocument: boolean, filename?: string) => void;
}

interface HistoryState {
  past: PdfPageAnnotation[][];
  present: PdfPageAnnotation[];
  future: PdfPageAnnotation[][];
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
  sessionQueue,
  externalPdfFile,
  onSendPdfToCompressor,
  onConvertToDocsWriter,
  onDocumentStateChange,
}: DirectPdfPageEditorProps) {
  const [loadedPdf, setLoadedPdf] = useState<LoadedEditablePdf | null>(null);
  const [activePageIndex, setActivePageIndex] = useState(0);
  const [activeTool, setActiveTool] = useState<CanvasTool>('select');
  const [zoom, setZoom] = useState<75 | 100 | 125 | 150>(100);
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [showRegions, setShowRegions] = useState(false);
  const [showShapeMenu, setShowShapeMenu] = useState(false);

  // History stack for Undo/Redo
  const [history, setHistory] = useState<HistoryState>({
    past: [],
    present: [],
    future: [],
  });

  // Loading & Saving state
  const [loadingProgress, setLoadingProgress] = useState<{ ratio: number; label: string } | null>(
    null
  );
  const [isSaving, setIsSaving] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [savedResult, setSavedResult] = useState<{
    filename: string;
    bytes: Uint8Array;
    editCount: number;
  } | null>(null);

  // Cross-page Find & Replace state
  const [showFindBar, setShowFindBar] = useState(false);
  const [findQuery, setFindQuery] = useState('');
  const [replaceQuery, setReplaceQuery] = useState('');
  const [findCaseSensitive, setFindCaseSensitive] = useState(false);
  const [findIndex, setFindIndex] = useState(0);

  // Rubber-band drawing state for lift / whiteout / highlight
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
  } | null>(null);

  // Focus newly created text box automatically
  const pendingFocusIdRef = useRef<string | null>(null);
  const textareaRefs = useRef<Map<string, HTMLTextAreaElement>>(new Map());

  const canvasSurfaceRef = useRef<HTMLDivElement | null>(null);
  const findInputRef = useRef<HTMLInputElement | null>(null);
  const openAnotherInputRef = useRef<HTMLInputElement | null>(null);
  const insertImageInputRef = useRef<HTMLInputElement | null>(null);
  const replaceImageInputRef = useRef<HTMLInputElement | null>(null);
  const lastExternalNonceRef = useRef<number>(0);

  const annotations = history.present;

  // Notify studio wrapper when a document is active so top clutter collapses
  useEffect(() => {
    onDocumentStateChange?.(Boolean(loadedPdf), loadedPdf?.filename);
  }, [loadedPdf, onDocumentStateChange]);

  const commitAnnotations = useCallback(
    (updater: (prev: PdfPageAnnotation[]) => PdfPageAnnotation[]) => {
      setHistory((h) => {
        const next = updater(h.present);
        return {
          past: [...h.past.slice(-60), h.present],
          present: next,
          future: [],
        };
      });
      setSavedResult(null);
    },
    []
  );

  // Update in-place without pushing a history snapshot per keystroke/drag frame
  const updateAnnotationsSilent = useCallback(
    (updater: (prev: PdfPageAnnotation[]) => PdfPageAnnotation[]) => {
      setHistory((h) => ({ ...h, present: updater(h.present) }));
      setSavedResult(null);
    },
    []
  );

  const handleUndo = useCallback(() => {
    setHistory((h) => {
      if (h.past.length === 0) return h;
      const previous = h.past[h.past.length - 1];
      return {
        past: h.past.slice(0, -1),
        present: previous,
        future: [h.present, ...h.future],
      };
    });
    setSavedResult(null);
  }, []);

  const handleRedo = useCallback(() => {
    setHistory((h) => {
      if (h.future.length === 0) return h;
      const next = h.future[0];
      return {
        past: [...h.past, h.present],
        present: next,
        future: h.future.slice(1),
      };
    });
    setSavedResult(null);
  }, []);

  const selectedAnnotation = useMemo(
    () => annotations.find((a) => a.id === selectedId) ?? null,
    [annotations, selectedId]
  );

  const patchSelected = useCallback(
    (patch: Record<string, unknown>) => {
      if (!selectedId) return;
      commitAnnotations((prev) =>
        prev.map((a) => (a.id === selectedId ? ({ ...a, ...patch } as PdfPageAnnotation) : a))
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
  }, [annotations, commitAnnotations, selectedId]);

  /** Restore original PDF text or detected image by removing its replacement annotation */
  const handleRestoreSelectedOriginal = useCallback(() => {
    if (!selectedId) return;
    commitAnnotations((prev) => prev.filter((a) => a.id !== selectedId));
    setSelectedId(null);
  }, [commitAnnotations, selectedId]);

  const handleDuplicateSelected = useCallback(() => {
    if (!selectedAnnotation) return;
    const copyId = `dup-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`;
    let copy: PdfPageAnnotation;
    if (selectedAnnotation.type === 'replace-text') {
      copy = {
        id: copyId,
        type: 'add-text',
        pageIndex: selectedAnnotation.pageIndex,
        xPt: selectedAnnotation.xPt + 14,
        yPt: selectedAnnotation.yPt + 14,
        widthPt: selectedAnnotation.widthPt,
        text: selectedAnnotation.text || 'Text',
        fontSizePt: selectedAnnotation.fontSizePt,
        fontFamily: selectedAnnotation.fontFamily,
        bold: selectedAnnotation.bold,
        italic: selectedAnnotation.italic,
        underline: selectedAnnotation.underline,
        strike: selectedAnnotation.strike,
        color: selectedAnnotation.color,
        backgroundColor: null,
        align: selectedAnnotation.align ?? 'left',
      };
    } else if (selectedAnnotation.type === 'image') {
      copy = {
        id: copyId,
        type: 'image',
        pageIndex: selectedAnnotation.pageIndex,
        xPt: selectedAnnotation.xPt + 16,
        yPt: selectedAnnotation.yPt + 16,
        widthPt: selectedAnnotation.widthPt,
        heightPt: selectedAnnotation.heightPt,
        src: selectedAnnotation.src,
        opacity: selectedAnnotation.opacity,
        label: selectedAnnotation.label,
      };
    } else {
      copy = {
        ...selectedAnnotation,
        id: copyId,
        xPt: selectedAnnotation.xPt + 14,
        yPt: selectedAnnotation.yPt + 14,
      };
    }
    commitAnnotations((prev) => [...prev, copy]);
    setSelectedId(copyId);
  }, [commitAnnotations, selectedAnnotation]);

  // Auto-focus newly created inline text box
  useEffect(() => {
    const focusId = pendingFocusIdRef.current;
    if (!focusId || selectedId !== focusId) return;
    const el = textareaRefs.current.get(focusId);
    if (el) {
      pendingFocusIdRef.current = null;
      el.focus();
      const len = el.value.length;
      el.setSelectionRange(len, len);
    }
  }, [selectedId, annotations]);

  // Keyboard shortcuts (Ctrl+Z, Ctrl+Shift+Z, Ctrl+F, Ctrl+D, Ctrl+B/I/U, Escape, Delete, Arrow nudge)
  useEffect(() => {
    if (!loadedPdf) return;
    const onKeyDown = (e: KeyboardEvent) => {
      const target = e.target as HTMLElement | null;
      const isEditingInput = target?.tagName === 'TEXTAREA' || target?.tagName === 'INPUT';
      const mod = e.metaKey || e.ctrlKey;

      if (e.key === 'Escape') {
        setShowShapeMenu(false);
        if (isEditingInput) {
          target.blur();
        }
        setSelectedId(null);
        setActiveTool('select');
        return;
      }

      if (mod && e.key.toLowerCase() === 'f') {
        e.preventDefault();
        setShowFindBar(true);
        window.setTimeout(() => findInputRef.current?.focus(), 30);
        return;
      }

      // Docs-like formatting shortcuts right inside text boxes
      if (
        mod &&
        selectedAnnotation &&
        (selectedAnnotation.type === 'replace-text' || selectedAnnotation.type === 'add-text')
      ) {
        const key = e.key.toLowerCase();
        if (key === 'b') {
          e.preventDefault();
          patchSelected({ bold: !selectedAnnotation.bold });
          return;
        }
        if (key === 'i') {
          e.preventDefault();
          patchSelected({ italic: !selectedAnnotation.italic });
          return;
        }
        if (key === 'u') {
          e.preventDefault();
          patchSelected({ underline: !selectedAnnotation.underline });
          return;
        }
      }

      if (!isEditingInput && mod && e.key.toLowerCase() === 'z') {
        e.preventDefault();
        if (e.shiftKey) handleRedo();
        else handleUndo();
        return;
      }

      if (!isEditingInput && mod && e.key.toLowerCase() === 'd' && selectedId) {
        e.preventDefault();
        handleDuplicateSelected();
        return;
      }

      if (!isEditingInput && (e.key === 'Delete' || e.key === 'Backspace') && selectedId) {
        e.preventDefault();
        handleDeleteSelected();
        return;
      }

      if (
        !isEditingInput &&
        selectedId &&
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
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [
    loadedPdf,
    handleUndo,
    handleRedo,
    handleDeleteSelected,
    handleDuplicateSelected,
    commitAnnotations,
    patchSelected,
    selectedAnnotation,
    selectedId,
  ]);

  const loadPdfBytes = useCallback(
    async (filename: string, bytes: Uint8Array, sourceKind: 'pdf' | 'image' = 'pdf') => {
      setErrorMsg(null);
      setSavedResult(null);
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
        setLoadedPdf(parsed);
        setActivePageIndex(0);
        setHistory({ past: [], present: [], future: [] });
        setSelectedId(null);
        setActiveTool('select');
      } catch {
        setErrorMsg(`Could not open "${filename}". Please choose a valid PDF or image file.`);
      } finally {
        setLoadingProgress(null);
      }
    },
    []
  );

  const handleFilesSelected = useCallback(
    async (files: File[]) => {
      const target = files[0];
      if (!target) return;
      const lower = target.name.toLowerCase();
      const isPdf = target.type === 'application/pdf' || lower.endsWith('.pdf');
      const isImage =
        target.type.startsWith('image/') ||
        lower.endsWith('.png') ||
        lower.endsWith('.jpg') ||
        lower.endsWith('.jpeg') ||
        lower.endsWith('.webp');

      if (isPdf) {
        const buf = await target.arrayBuffer();
        await loadPdfBytes(target.name, new Uint8Array(buf), 'pdf');
        return;
      }

      if (isImage) {
        setLoadingProgress({ ratio: 0.15, label: `Preparing image ${target.name}…` });
        try {
          const converted = await convertImageFileToPdfBytes(target);
          await loadPdfBytes(converted.filename, converted.bytes, 'image');
        } catch {
          setErrorMsg(`Could not import "${target.name}". Try a PNG, JPG, or WebP image.`);
          setLoadingProgress(null);
        }
        return;
      }

      setErrorMsg('Please choose a PDF (.pdf) or image (.png, .jpg, .webp) file.');
    },
    [loadPdfBytes]
  );

  // Auto-load PDFs or images sent from the Studio Import Bar or Compressor/Batch Queue
  useEffect(() => {
    if (!externalPdfFile || externalPdfFile.nonce === lastExternalNonceRef.current) return;
    lastExternalNonceRef.current = externalPdfFile.nonce;
    void loadPdfBytes(
      externalPdfFile.filename,
      externalPdfFile.bytes,
      externalPdfFile.sourceKind ?? 'pdf'
    );
  }, [externalPdfFile, loadPdfBytes]);

  const currentPage = loadedPdf?.pages[activePageIndex] ?? null;

  // Base display scale: fit ~780px width at 100% zoom, then scale by zoom/100
  const ptToPx = useMemo(() => {
    if (!currentPage) return 1.25;
    const baseScale = Math.min(1.45, 780 / Math.max(currentPage.widthPt, 1));
    return baseScale * (zoom / 100);
  }, [currentPage, zoom]);

  const allDetectedRuns = useMemo(
    () => (loadedPdf ? loadedPdf.pages.flatMap((p) => p.detectedRuns) : []),
    [loadedPdf]
  );

  const pageAnnotations = useMemo(
    () => annotations.filter((a) => a.pageIndex === activePageIndex),
    [annotations, activePageIndex]
  );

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

  const searchMatches = useMemo(() => {
    if (!showFindBar || !findQuery.trim()) return [];
    return findMatchesInPdfText(allDetectedRuns, annotations, findQuery, findCaseSensitive);
  }, [allDetectedRuns, annotations, showFindBar, findQuery, findCaseSensitive]);

  const editCountByPage = useMemo(() => {
    const map = new Map<number, number>();
    for (const a of annotations) {
      map.set(a.pageIndex, (map.get(a.pageIndex) ?? 0) + 1);
    }
    return map;
  }, [annotations]);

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
        yPt: run.yPt,
        widthPt: Math.min(
          Math.max(run.widthPt + 72, 190),
          Math.max(120, (currentPage?.widthPt ?? 595) - run.xPt - 20)
        ),
        text: run.text,
        fontSizePt: Math.max(7, Math.round(run.fontSizePt * 2) / 2),
        fontFamily: run.fontFamily,
        bold: Boolean(run.bold),
        italic: Boolean(run.italic),
        underline: false,
        strike: false,
        align: 'left',
        color: run.color ?? '#111827',
      };
      pendingFocusIdRef.current = newId;
      commitAnnotations((prev) => [...prev, newAnnot]);
      setSelectedId(newId);
    },
    [annotations, commitAnnotations, currentPage?.widthPt]
  );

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
    [searchMatches]
  );

  const handleReplaceCurrentMatch = useCallback(() => {
    if (searchMatches.length === 0 || !findQuery.trim()) return;
    const safe = ((findIndex % searchMatches.length) + searchMatches.length) % searchMatches.length;
    const match = searchMatches[safe];
    const escaped = findQuery.trim().replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    const regex = new RegExp(escaped, findCaseSensitive ? 'g' : 'gi');

    if (match.source === 'native-run') {
      const run = allDetectedRuns.find((r) => r.id === match.targetId);
      if (!run) return;
      const replacedText = run.text.replace(regex, replaceQuery);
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
        fontSizePt: Math.max(8, Math.round(run.fontSizePt)),
        fontFamily: run.fontFamily,
        bold: Boolean(run.bold),
        italic: Boolean(run.italic),
        underline: false,
        color: run.color ?? '#111827',
      };
      commitAnnotations((prev) => [...prev, newAnnot]);
      setActivePageIndex(run.pageIndex);
      setSelectedId(newAnnot.id);
    } else {
      commitAnnotations((prev) =>
        prev.map((a) =>
          a.id === match.targetId && (a.type === 'replace-text' || a.type === 'add-text')
            ? { ...a, text: a.text.replace(regex, replaceQuery) }
            : a
        )
      );
      setActivePageIndex(match.pageIndex);
      setSelectedId(match.targetId);
    }
  }, [
    allDetectedRuns,
    commitAnnotations,
    findCaseSensitive,
    findIndex,
    findQuery,
    replaceQuery,
    searchMatches,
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

      const newId = `txt-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`;
      const box: AddTextAnnotation = {
        id: newId,
        type: 'add-text',
        pageIndex: activePageIndex,
        xPt: Math.max(12, Math.min(currentPage.widthPt - 150, xPt)),
        yPt: Math.max(12, Math.min(currentPage.heightPt - 36, yPt)),
        widthPt: 200,
        text: '',
        fontSizePt: 12,
        fontFamily: 'helvetica',
        bold: false,
        italic: false,
        underline: false,
        strike: false,
        color: inkColor,
        backgroundColor,
        align: 'left',
      };
      pendingFocusIdRef.current = newId;
      commitAnnotations((prev) => [...prev, box]);
      setSelectedId(newId);
      setActiveTool('select');
    },
    [activePageIndex, commitAnnotations, currentPage]
  );

  const handleCanvasPointerDown = (e: React.PointerEvent<HTMLDivElement>) => {
    setShowShapeMenu(false);
    if (e.target !== e.currentTarget && activeTool === 'select') return;
    const { xPt, yPt } = clientToPagePt(e.clientX, e.clientY);

    if (activeTool === 'select') {
      setSelectedId(null);
      return;
    }

    if (activeTool === 'add-text') {
      void placeTextBoxAt(xPt, yPt, false);
      return;
    }

    if (activeTool === 'lift' || activeTool === 'whiteout' || activeTool === 'highlight') {
      e.currentTarget.setPointerCapture(e.pointerId);
      setDrawDraft({ startXPt: xPt, startYPt: yPt, currXPt: xPt, currYPt: yPt });
    }
  };

  const handleCanvasDoubleClick = (e: React.MouseEvent<HTMLDivElement>) => {
    if (activeTool !== 'select' || e.target !== e.currentTarget) return;
    const { xPt, yPt } = clientToPagePt(e.clientX, e.clientY);
    void placeTextBoxAt(xPt, yPt, Boolean(currentPage?.isRasterPage));
  };

  const handleCanvasPointerMove = (e: React.PointerEvent<HTMLDivElement>) => {
    if (drawDraft) {
      const { xPt, yPt } = clientToPagePt(e.clientX, e.clientY);
      setDrawDraft((d) => (d ? { ...d, currXPt: xPt, currYPt: yPt } : null));
      return;
    }

    const drag = dragRef.current;
    if (!drag || !currentPage) return;
    const dxPt = (e.clientX - drag.startClientX) / ptToPx;
    const dyPt = (e.clientY - drag.startClientY) / ptToPx;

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
            const nextH = e.shiftKey ? Math.max(20, o.heightPt + dyPt) : Math.max(20, nextW * ratio);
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
  };

  const handleCanvasPointerUp = async () => {
    if (drawDraft && currentPage) {
      const xPt = Math.min(drawDraft.startXPt, drawDraft.currXPt);
      const yPt = Math.min(drawDraft.startYPt, drawDraft.currYPt);
      const widthPt = Math.max(20, Math.abs(drawDraft.currXPt - drawDraft.startXPt));
      const heightPt = Math.max(14, Math.abs(drawDraft.currYPt - drawDraft.startYPt));
      setDrawDraft(null);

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
          setSelectedId(newId);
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
        setSelectedId(w.id);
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
        setSelectedId(h.id);
        setActiveTool('select');
      }
      return;
    }

    if (dragRef.current) {
      const snap = dragRef.current.snapshotBeforeDrag;
      dragRef.current = null;
      setHistory((h) => ({
        past: [...h.past.slice(-60), snap],
        present: h.present,
        future: [],
      }));
    }
  };

  const startOverlayDrag = (
    e: React.PointerEvent,
    annot: PdfPageAnnotation,
    mode: 'move' | 'resize'
  ) => {
    e.stopPropagation();
    setSelectedId(annot.id);
    dragRef.current = {
      mode,
      id: annot.id,
      startClientX: e.clientX,
      startClientY: e.clientY,
      origAnnot: { ...annot },
      snapshotBeforeDrag: history.present,
    };
  };

  const handleSaveEditedPdf = async () => {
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
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Failed to save edited PDF.');
    } finally {
      setIsSaving(false);
    }
  };

  const handleConvertCurrentToDocs = () => {
    if (!loadedPdf) return;
    const doc = convertExtractedLinesToTiptapDoc(loadedPdf.pages.map((p) => p.detectedRuns));
    const stem = loadedPdf.filename.replace(/\.pdf$/i, '') || 'Imported PDF';
    onConvertToDocsWriter(stem, doc);
  };

  // Compute floating contextual toolbar vertical position near the selected annotation
  // Centered horizontally within the page bounds so it never clips off left/right edges
  const floatingToolbarPos = useMemo(() => {
    if (!selectedAnnotation || !currentPage || selectedAnnotation.pageIndex !== activePageIndex) {
      return null;
    }
    const pageHpx = currentPage.heightPt * ptToPx;
    const targetTopPx = selectedAnnotation.yPt * ptToPx;
    const itemHeightPx =
      'heightPt' in selectedAnnotation
        ? selectedAnnotation.heightPt * ptToPx
        : ('fontSizePt' in selectedAnnotation ? selectedAnnotation.fontSizePt * 2.1 : 28) * ptToPx;
    const placeBelow = targetTopPx < 64;
    const rawTop = placeBelow ? targetTopPx + itemHeightPx + 10 : targetTopPx - 52;
    const topPx = Math.max(8, Math.min(Math.max(8, pageHpx - 56), rawTop));
    return { topPx };
  }, [activePageIndex, currentPage, ptToPx, selectedAnnotation]);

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
    <div className="space-y-3">
      {/* Hidden File Inputs */}
      <input
        ref={openAnotherInputRef}
        type="file"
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

      {/* Streamlined Docs-Style Top Ribbon */}
      <div className="sticky top-[64px] z-30 rounded-xl border border-[#E4E7EC] bg-white px-3 py-2">
        <div className="flex flex-wrap items-center justify-between gap-2">
          {/* Left: Undo/Redo + Core Manipulation Tools */}
          <div className="flex flex-wrap items-center gap-1.5">
            <div className="inline-flex items-center gap-0.5">
              <button
                type="button"
                title="Undo (Ctrl+Z)"
                aria-label="Undo"
                disabled={history.past.length === 0}
                onClick={handleUndo}
                className="inline-flex h-8 w-8 items-center justify-center rounded-md text-[#374151] hover:bg-[#F3F4F6] disabled:opacity-30"
              >
                <Undo2 className="h-3.5 w-3.5" />
              </button>
              <button
                type="button"
                title="Redo (Ctrl+Shift+Z)"
                aria-label="Redo"
                disabled={history.future.length === 0}
                onClick={handleRedo}
                className="inline-flex h-8 w-8 items-center justify-center rounded-md text-[#374151] hover:bg-[#F3F4F6] disabled:opacity-30"
              >
                <Redo2 className="h-3.5 w-3.5" />
              </button>
            </div>

            <div className="h-5 w-px bg-[#E4E7EC]" aria-hidden="true" />

            <div className="flex flex-wrap items-center gap-0.5 rounded-lg bg-[#F3F4F6] p-0.5">
              {(
                [
                  { id: 'select', label: 'Edit', title: 'Click text or images to edit, move, or delete', icon: MousePointer2 },
                  { id: 'add-text', label: 'Text', title: 'Click anywhere to add a text box', icon: Type },
                  { id: 'lift', label: 'Lift Area', title: 'Drag over any logo, icon, or graphic on a scan/image to move or delete it', icon: Scissors },
                  { id: 'whiteout', label: 'Erase', title: 'Drag to cover with auto-matched background color', icon: Eraser },
                  { id: 'highlight', label: 'Highlight', title: 'Drag to sweep a translucent highlight', icon: Highlighter },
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

          {/* Right: Find, Show Regions, Zoom, Open, To Docs, Save */}
          <div className="flex flex-wrap items-center gap-1.5">
            <button
              type="button"
              title="Find & Replace across all pages (Ctrl+F)"
              onClick={() => {
                setShowFindBar((v) => !v);
                window.setTimeout(() => findInputRef.current?.focus(), 30);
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
              title={showRegions ? 'Hide editable text & media outlines' : 'Highlight all clickable text & media regions'}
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
              {([75, 100, 125, 150] as const).map((z) => (
                <button
                  key={z}
                  type="button"
                  onClick={() => setZoom(z)}
                  className={`rounded-md px-1.5 py-1 font-mono text-[11px] font-medium tabular-nums ${
                    zoom === z
                      ? 'bg-white text-[#111827] shadow-xs'
                      : 'text-[#6B7280] hover:text-[#111827]'
                  }`}
                >
                  {z}%
                </button>
              ))}
            </div>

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
              onClick={handleConvertCurrentToDocs}
              title="Extract text into Docs Writer for full reflow editing"
              className="inline-flex h-8 items-center gap-1.5 rounded-md border border-[#E4E7EC] bg-white px-2.5 text-xs font-medium text-[#374151] hover:bg-[#F7F8FA] whitespace-nowrap"
            >
              <FileText className="h-3.5 w-3.5 text-[#1D4ED8]" aria-hidden="true" />
              <span className="hidden sm:inline">To Docs</span>
            </button>

            <button
              type="button"
              disabled={isSaving}
              onClick={() => void handleSaveEditedPdf()}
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
            data-testid="pdf-canvas-find-bar"
            className="mt-2 flex flex-wrap items-center gap-2 border-t border-[#E4E7EC] pt-2"
          >
            <input
              ref={findInputRef}
              type="text"
              value={findQuery}
              onChange={(e) => {
                setFindQuery(e.target.value);
                setFindIndex(0);
              }}
              placeholder="Find across all pages…"
              className="h-8 w-48 rounded-lg border border-[#E4E7EC] px-2.5 text-xs text-[#111827] focus:border-[#1D4ED8] focus:outline-none"
            />
            <input
              type="text"
              value={replaceQuery}
              onChange={(e) => setReplaceQuery(e.target.value)}
              placeholder="Replace with…"
              className="h-8 w-44 rounded-lg border border-[#E4E7EC] px-2.5 text-xs text-[#111827] focus:border-[#1D4ED8] focus:outline-none"
            />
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
            <span className="min-w-[54px] text-center font-mono text-xs text-[#6B7280] tabular-nums">
              {searchMatches.length > 0
                ? `${((findIndex % searchMatches.length) + searchMatches.length) % searchMatches.length + 1} / ${searchMatches.length}`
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
              Replace All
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
        )}
      </div>

      {errorMsg && (
        <div
          role="alert"
          className="rounded-lg border border-red-200 bg-red-50 px-4 py-2.5 text-xs font-medium text-[#B91C1C]"
        >
          {errorMsg}
        </div>
      )}

      {savedResult && (
        <ToolResultBanner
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
        />
      )}

      {/* Clean 2-Column Document Canvas Workspace */}
      <div
        className={`grid grid-cols-1 gap-4 ${
          loadedPdf.pageCount > 1 ? 'lg:grid-cols-[188px_minmax(0,1fr)]' : ''
        }`}
      >
        {/* Page Thumbnail Rail (shown when multi-page for clean single-page focus) */}
        {loadedPdf.pageCount > 1 && (
          <aside className="rounded-xl border border-[#E4E7EC] bg-white p-2.5 lg:sticky lg:top-[126px] lg:max-h-[calc(100vh-146px)] lg:overflow-y-auto lg:self-start">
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
            <div className="grid grid-cols-3 gap-2 lg:grid-cols-1">
              {loadedPdf.pages.map((p) => {
                const active = p.pageIndex === activePageIndex;
                const edits = editCountByPage.get(p.pageIndex) ?? 0;
                return (
                  <button
                    key={p.pageIndex}
                    type="button"
                    onClick={() => {
                      setActivePageIndex(p.pageIndex);
                      setSelectedId(null);
                    }}
                    className={`rounded-lg border p-1.5 text-left transition-colors ${
                      active
                        ? 'border-[#1D4ED8] bg-[#EFF6FF]'
                        : 'border-[#E4E7EC] bg-white hover:bg-[#F7F8FA]'
                    }`}
                  >
                    <img
                      src={p.thumbnailDataUrl}
                      alt={`Page ${p.pageIndex + 1} thumbnail`}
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

        {/* Spacious Google-Docs-Style Interactive Page Stage */}
        <div className="min-w-0 overflow-x-auto rounded-xl border border-[#E4E7EC] bg-[#EEF1F5] px-4 pb-8 pt-3">
          {currentPage && (
            <div className="mx-auto mb-3 flex max-w-[920px] flex-wrap items-center justify-between gap-2 text-xs text-[#4B5563]">
              <div className="flex items-center gap-2 min-w-0">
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
                    : activeTool === 'lift'
                    ? 'Drag a rectangle over any logo, stamp, icon, or graphic to lift, move, or delete it.'
                    : activeTool === 'whiteout'
                    ? 'Drag over any region to erase with auto-matched background color.'
                    : 'Drag across text to apply a translucent highlight.'}
                </span>
              </div>
              <div className="flex items-center gap-2 shrink-0 font-mono text-[11px] tabular-nums text-[#6B7280]">
                <span>
                  Page {activePageIndex + 1} / {loadedPdf.pageCount}
                </span>
              </div>
            </div>
          )}

          {currentPage && (
            <div
              ref={canvasSurfaceRef}
              data-testid="pdf-editor-page-stage"
              onPointerDown={handleCanvasPointerDown}
              onPointerMove={handleCanvasPointerMove}
              onPointerUp={() => void handleCanvasPointerUp()}
              onDoubleClick={handleCanvasDoubleClick}
              style={{
                width: `${Math.round(currentPage.widthPt * ptToPx)}px`,
                height: `${Math.round(currentPage.heightPt * ptToPx)}px`,
              }}
              className={`relative mx-auto select-none border border-[#D0D5DD] bg-white shadow-[0_6px_28px_rgba(15,23,42,0.08)] ${
                activeTool === 'add-text'
                  ? 'cursor-text'
                  : activeTool === 'lift' || activeTool === 'whiteout' || activeTool === 'highlight'
                  ? 'cursor-crosshair'
                  : 'cursor-default'
              }`}
            >
              <img
                src={currentPage.previewDataUrl}
                alt={`Editable PDF Page ${activePageIndex + 1}`}
                draggable={false}
                className="pointer-events-none h-full w-full select-none object-fill"
              />

              {/* Clickable Detected Native Media / Images / Logos */}
              {activeTool === 'select' &&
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
                currentPage.detectedRuns.map((run) => {
                  if (replacedRunIdsOnPage.has(run.id)) return null;
                  const isMatch = searchMatches.some(
                    (m) => m.source === 'native-run' && m.targetId === run.id
                  );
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
                          ? 'border-amber-500 bg-amber-300/35'
                          : showRegions
                          ? 'border-dashed border-[#1D4ED8]/45 bg-[#1D4ED8]/4 hover:border-[#1D4ED8] hover:bg-[#1D4ED8]/10'
                          : 'border-transparent hover:border-[#1D4ED8]/55 hover:bg-[#1D4ED8]/6'
                      }`}
                    />
                  );
                })}

              {/* Whiteout Overlays */}
              {pageAnnotations
                .filter((a): a is WhiteoutAnnotation => a.type === 'whiteout')
                .map((w) => {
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
                      className={`absolute cursor-move ${
                        selected
                          ? 'ring-2 ring-[#1D4ED8]'
                          : 'hover:ring-1 hover:ring-[#1D4ED8]/50'
                      }`}
                    >
                      {selected && (
                        <div
                          onPointerDown={(e) => startOverlayDrag(e, w, 'resize')}
                          className="absolute -bottom-1.5 -right-1.5 h-3 w-3 cursor-nwse-resize rounded-xs border border-white bg-[#1D4ED8]"
                        />
                      )}
                    </div>
                  );
                })}

              {/* Image & Lifted/Detected Media Annotations */}
              {pageAnnotations
                .filter((a): a is ImageAnnotation => a.type === 'image')
                .map((imgAnnot) => {
                  const selected = selectedId === imgAnnot.id;
                  const hasMask =
                    imgAnnot.maskXPt !== undefined &&
                    imgAnnot.maskYPt !== undefined &&
                    imgAnnot.maskWidthPt !== undefined &&
                    imgAnnot.maskHeightPt !== undefined;

                  return (
                    <div key={imgAnnot.id}>
                      {/* Background-matched mask covering original media/lifted spot */}
                      {hasMask && (
                        <div
                          onClick={(e) => {
                            if (!imgAnnot.deleted) return;
                            e.stopPropagation();
                            setSelectedId(imgAnnot.id);
                          }}
                          style={{
                            left: `${(imgAnnot.maskXPt! - 1) * ptToPx}px`,
                            top: `${(imgAnnot.maskYPt! - 1) * ptToPx}px`,
                            width: `${(imgAnnot.maskWidthPt! + 2) * ptToPx}px`,
                            height: `${(imgAnnot.maskHeightPt! + 2) * ptToPx}px`,
                            backgroundColor: imgAnnot.maskColor ?? '#FFFFFF',
                          }}
                          className={`absolute ${
                            imgAnnot.deleted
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
                          className={`absolute cursor-move ${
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
                              className="absolute -bottom-1.5 -right-1.5 h-3.5 w-3.5 cursor-nwse-resize rounded-xs border-2 border-white bg-[#1D4ED8] shadow-xs"
                            />
                          )}
                        </div>
                      )}
                    </div>
                  );
                })}

              {/* Vector Icons & Shapes */}
              {pageAnnotations
                .filter((a): a is ShapeAnnotation => a.type === 'shape')
                .map((shape) => {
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
                      className={`absolute cursor-move ${
                        selected
                          ? 'ring-2 ring-[#1D4ED8]'
                          : 'hover:ring-1 hover:ring-[#1D4ED8]/55'
                      }`}
                    >
                      <VectorShapeSvg shape={shape} />
                      {selected && (
                        <div
                          onPointerDown={(e) => startOverlayDrag(e, shape, 'resize')}
                          className="absolute -bottom-1.5 -right-1.5 h-3.5 w-3.5 cursor-nwse-resize rounded-xs border-2 border-white bg-[#1D4ED8] shadow-xs"
                        />
                      )}
                    </div>
                  );
                })}

              {/* Highlight Overlays */}
              {pageAnnotations
                .filter((a): a is HighlightAnnotation => a.type === 'highlight')
                .map((hl) => {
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
                      className={`absolute cursor-move mix-blend-multiply ${
                        selected ? 'ring-2 ring-[#1D4ED8]' : 'hover:ring-1 hover:ring-[#1D4ED8]/50'
                      }`}
                    >
                      {selected && (
                        <div
                          onPointerDown={(e) => startOverlayDrag(e, hl, 'resize')}
                          className="absolute -bottom-1.5 -right-1.5 h-3 w-3 cursor-nwse-resize rounded-xs border border-white bg-[#1D4ED8]"
                        />
                      )}
                    </div>
                  );
                })}

              {/* In-Place Replaced Text Overlays (blends seamlessly into original doc styling) */}
              {pageAnnotations
                .filter((a): a is ReplaceTextAnnotation => a.type === 'replace-text')
                .map((rep) => {
                  const selected = selectedId === rep.id;
                  const isErased = rep.text.trim().length === 0;
                  const textDecor = [
                    rep.underline ? 'underline' : '',
                    rep.strike ? 'line-through' : '',
                  ]
                    .filter(Boolean)
                    .join(' ');
                  return (
                    <div key={rep.id}>
                      {/* Seamless background-matched mask over original PDF text */}
                      <div
                        onClick={(e) => {
                          e.stopPropagation();
                          setSelectedId(rep.id);
                        }}
                        style={{
                          left: `${(rep.maskXPt - 1.5) * ptToPx}px`,
                          top: `${(rep.maskYPt - 1.5) * ptToPx}px`,
                          width: `${(rep.maskWidthPt + 3) * ptToPx}px`,
                          height: `${(rep.maskHeightPt + 3) * ptToPx}px`,
                          backgroundColor: rep.maskColor,
                        }}
                        className={`absolute ${
                          isErased
                            ? selected
                              ? 'cursor-pointer ring-2 ring-dashed ring-[#1D4ED8]'
                              : showRegions
                              ? 'cursor-pointer border border-dashed border-[#94A3B8]/60'
                              : 'cursor-pointer hover:ring-1 hover:ring-[#94A3B8]/40'
                            : 'pointer-events-none'
                        }`}
                      />

                      {!isErased && (
                        <div
                          onClick={(e) => {
                            e.stopPropagation();
                            setSelectedId(rep.id);
                          }}
                          style={{
                            left: `${rep.xPt * ptToPx}px`,
                            top: `${rep.yPt * ptToPx}px`,
                            width: `${rep.widthPt * ptToPx}px`,
                          }}
                          className={`absolute rounded-[2px] ${
                            selected
                              ? 'ring-1.5 ring-[#1D4ED8] bg-white/10'
                              : 'hover:ring-1 hover:ring-[#1D4ED8]/45'
                          }`}
                        >
                          {selected && (
                            <div
                              onPointerDown={(e) => startOverlayDrag(e, rep, 'move')}
                              title="Drag to reposition text"
                              className="absolute -left-5 top-0 flex h-5 w-4 cursor-move items-center justify-center rounded-l bg-[#1D4ED8] text-white shadow-xs"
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
                            rows={1}
                            onFocus={() => setSelectedId(rep.id)}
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
                              fontFamily: CSS_FONT_MAP[rep.fontFamily],
                              fontSize: `${rep.fontSizePt * ptToPx}px`,
                              lineHeight: 1.25,
                              fontWeight: rep.bold ? 700 : 400,
                              fontStyle: rep.italic ? 'italic' : 'normal',
                              textDecoration: textDecor || 'none',
                              textAlign: rep.align ?? 'left',
                              color: rep.color,
                            }}
                            className="block w-full resize-none overflow-hidden bg-transparent p-0 focus:outline-none"
                          />
                          {selected && (
                            <div
                              onPointerDown={(e) => startOverlayDrag(e, rep, 'resize')}
                              title="Drag to resize text box width"
                              className="absolute -right-1.5 top-1/2 h-3.5 w-2.5 -translate-y-1/2 cursor-ew-resize rounded-xs border border-white bg-[#1D4ED8]"
                            />
                          )}
                        </div>
                      )}
                    </div>
                  );
                })}

              {/* Added Text Box Overlays */}
              {pageAnnotations
                .filter((a): a is AddTextAnnotation => a.type === 'add-text')
                .map((box) => {
                  const selected = selectedId === box.id;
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
                        setSelectedId(box.id);
                      }}
                      style={{
                        left: `${box.xPt * ptToPx}px`,
                        top: `${box.yPt * ptToPx}px`,
                        width: `${box.widthPt * ptToPx}px`,
                        backgroundColor: box.backgroundColor ?? 'transparent',
                      }}
                      className={`absolute rounded-[2px] px-1 py-0.5 ${
                        selected
                          ? 'ring-1.5 ring-[#1D4ED8]'
                          : 'hover:ring-1 hover:ring-[#1D4ED8]/50'
                      }`}
                    >
                      {selected && (
                        <div
                          onPointerDown={(e) => startOverlayDrag(e, box, 'move')}
                          title="Drag to move text box"
                          className="absolute -left-5 top-0 flex h-5 w-4 cursor-move items-center justify-center rounded-l bg-[#1D4ED8] text-white shadow-xs"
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
                        placeholder="Type text…"
                        rows={1}
                        onFocus={() => setSelectedId(box.id)}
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
                          fontFamily: CSS_FONT_MAP[box.fontFamily],
                          fontSize: `${box.fontSizePt * ptToPx}px`,
                          lineHeight: 1.3,
                          fontWeight: box.bold ? 700 : 400,
                          fontStyle: box.italic ? 'italic' : 'normal',
                          textDecoration: textDecor || 'none',
                          textAlign: box.align,
                          color: box.color,
                        }}
                        className="block w-full resize-none overflow-hidden bg-transparent p-0 focus:outline-none"
                      />
                      {selected && (
                        <div
                          onPointerDown={(e) => startOverlayDrag(e, box, 'resize')}
                          title="Drag to resize text box width"
                          className="absolute -right-1.5 top-1/2 h-3.5 w-2.5 -translate-y-1/2 cursor-ew-resize rounded-xs border border-white bg-[#1D4ED8]"
                        />
                      )}
                    </div>
                  );
                })}

              {/* Live Rubber-Band Draft for Lift Area / Erase / Highlight */}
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
                      : 'border-[#1D4ED8] bg-white/80'
                  }`}
                />
              )}

              {/* Floating Google-Docs-Style Contextual Formatting Bar */}
              {selectedAnnotation && floatingToolbarPos && (
                <div
                  data-testid="pdf-floating-format-bar"
                  onPointerDown={(e) => e.stopPropagation()}
                  onClick={(e) => e.stopPropagation()}
                  style={{
                    top: `${floatingToolbarPos.topPx}px`,
                    left: '50%',
                    transform: 'translateX(-50%)',
                  }}
                  className="absolute z-40 flex w-max max-w-[calc(100%-16px)] flex-wrap items-center gap-1 rounded-xl border border-[#D0D5DD] bg-white px-2 py-1.5 text-xs shadow-[0_8px_24px_rgba(15,23,42,0.14)]"
                >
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

                      <div className="inline-flex h-7 items-center rounded-md border border-[#E4E7EC]">
                        <button
                          type="button"
                          aria-label="Decrease font size"
                          onClick={() =>
                            patchSelected({
                              fontSizePt: Math.max(7, Math.round(selectedAnnotation.fontSizePt - 1)),
                            })
                          }
                          className="px-1.5 text-[#4B5563] hover:text-[#111827]"
                        >
                          <Minus className="h-3 w-3" />
                        </button>
                        <span className="min-w-[28px] text-center font-mono text-[11px] tabular-nums text-[#111827]">
                          {Math.round(selectedAnnotation.fontSizePt)}
                        </span>
                        <button
                          type="button"
                          aria-label="Increase font size"
                          onClick={() =>
                            patchSelected({
                              fontSizePt: Math.min(54, Math.round(selectedAnnotation.fontSizePt + 1)),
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
                      )}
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

                  <div className="h-4 w-px bg-[#E4E7EC]" />

                  {/* Duplicate */}
                  {!(selectedAnnotation.type === 'image' && selectedAnnotation.deleted) && (
                    <button
                      type="button"
                      title="Duplicate (Ctrl+D)"
                      onClick={handleDuplicateSelected}
                      className="rounded-md p-1.5 text-[#374151] hover:bg-[#F3F4F6]"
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
                      className="inline-flex items-center gap-1 rounded-md px-1.5 py-1 text-[11px] font-medium text-[#374151] hover:bg-[#F3F4F6] whitespace-nowrap"
                    >
                      <RotateCcw className="h-3 w-3" />
                      <span>Restore</span>
                    </button>
                  )}

                  {/* Delete */}
                  <button
                    type="button"
                    title="Delete element (Delete key)"
                    data-testid="pdf-delete-selected-btn"
                    onClick={handleDeleteSelected}
                    className="inline-flex items-center gap-1 rounded-md px-1.5 py-1 text-[11px] font-medium text-[#B91C1C] hover:bg-red-50 whitespace-nowrap"
                  >
                    <Trash2 className="h-3.5 w-3.5" aria-hidden="true" />
                    <span>
                      {selectedAnnotation.type === 'replace-text' &&
                      selectedAnnotation.text.trim().length > 0
                        ? 'Delete Text'
                        : 'Delete'}
                    </span>
                  </button>
                </div>
              )}
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
