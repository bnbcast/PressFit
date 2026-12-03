import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { EditorContent, useEditor } from '@tiptap/react';
import StarterKit from '@tiptap/starter-kit';
import { TextStyle, FontSize } from '@tiptap/extension-text-style';
import Color from '@tiptap/extension-color';
import FontFamily from '@tiptap/extension-font-family';
import Highlight from '@tiptap/extension-highlight';
import TextAlign from '@tiptap/extension-text-align';
import { Table, TableRow, TableHeader, TableCell } from '@tiptap/extension-table';
import TaskList from '@tiptap/extension-task-list';
import TaskItem from '@tiptap/extension-task-item';
import Image from '@tiptap/extension-image';
import Subscript from '@tiptap/extension-subscript';
import Superscript from '@tiptap/extension-superscript';
import Placeholder from '@tiptap/extension-placeholder';
import {
  AlignCenter,
  AlignJustify,
  AlignLeft,
  AlignRight,
  Bold,
  CheckSquare,
  ChevronDown,
  ChevronLeft,
  ChevronRight,
  Code,
  FileDown,
  FileText,
  FileUp,
  Highlighter,
  ImagePlus,
  Italic,
  Link2,
  List,
  ListOrdered,
  Minus,
  PanelLeft,
  Plus,
  Redo2,
  RemoveFormatting,
  Search,
  SeparatorHorizontal,
  Settings2,
  Strikethrough,
  Subscript as SubscriptIcon,
  Superscript as SuperscriptIcon,
  Table as TableIcon,
  Trash2,
  Type,
  Underline as UnderlineIcon,
  Undo2,
  X,
} from 'lucide-react';
import type {
  MarginPreset,
  PageOrientation,
  PageSetupConfig,
  PageSizeId,
  TiptapJsonNode,
} from '../../types/editor';
import type { PdfQueueItem } from '../../types/pdf';
import {
  compileRichDocToPdf,
  convertExtractedLinesToTiptapDoc,
  DEFAULT_PAGE_SETUP,
  EDITOR_TEMPLATES,
  getPageDimensionsPt,
  parseFontSizePt,
} from '../../utils/pdfEditorCore';
import { loadPdfForEditing } from '../../utils/pdfEditorRender';
import { triggerFileDownload } from '../../utils/pdfToolsRender';
import { ToolResultBanner } from '../tools/ToolSharedUi';
import {
  collectEditorSearchMatches,
  PageBreakNode,
  SearchHighlightExtension,
} from './tiptapExtensions';

const STORAGE_KEY = 'pressfit-docs-writer-v1';

const TEXT_COLORS = [
  '#111827',
  '#374151',
  '#6B7280',
  '#1D4ED8',
  '#0F766E',
  '#15803D',
  '#B45309',
  '#B91C1C',
  '#7C3AED',
];

const HIGHLIGHT_COLORS = [
  { label: 'Yellow', hex: '#FEF08A' },
  { label: 'Mint', hex: '#BBF7D0' },
  { label: 'Sky', hex: '#BAE6FD' },
  { label: 'Rose', hex: '#FECDD3' },
  { label: 'Lavender', hex: '#E9D5FF' },
];

const FONT_FAMILIES = [
  { label: 'Sans (Helvetica)', css: '"DM Sans", Helvetica, Arial, sans-serif' },
  { label: 'Serif (Times)', css: 'Georgia, "Times New Roman", serif' },
  { label: 'Mono (Courier)', css: '"IBM Plex Mono", "Courier New", monospace' },
];

interface OutlineItem {
  id: string;
  level: number;
  text: string;
  pos: number;
}

interface DocsWriterEditorProps {
  sessionQueue: PdfQueueItem[];
  importedPayload: { title: string; doc: TiptapJsonNode; nonce: number } | null;
  externalPdfImportRequest?: { filename: string; bytes: Uint8Array; nonce: number } | null;
  onSendPdfToCompressor: (filename: string, bytes: Uint8Array) => void;
}

interface StoredDraft {
  title: string;
  pageSetup: PageSetupConfig;
  doc: TiptapJsonNode;
}

function loadSavedDraft(): StoredDraft {
  if (typeof window !== 'undefined') {
    try {
      const raw = window.localStorage.getItem(STORAGE_KEY);
      if (raw) {
        const parsed = JSON.parse(raw) as Partial<StoredDraft>;
        if (parsed && parsed.doc && parsed.doc.type === 'doc') {
          return {
            title: typeof parsed.title === 'string' && parsed.title.trim() ? parsed.title : 'Untitled Document',
            pageSetup: { ...DEFAULT_PAGE_SETUP, ...(parsed.pageSetup ?? {}) },
            doc: parsed.doc,
          };
        }
      }
    } catch {
      // Ignore corrupt local drafts
    }
  }
  const starter = EDITOR_TEMPLATES[2]; // Technical Spec / PRD starter so user immediately sees Google Docs formatting power
  return {
    title: starter.title,
    pageSetup: { ...DEFAULT_PAGE_SETUP },
    doc: starter.doc,
  };
}

export function DocsWriterEditor({
  sessionQueue,
  importedPayload,
  externalPdfImportRequest,
  onSendPdfToCompressor,
}: DocsWriterEditorProps) {
  const initialDraft = useMemo(() => loadSavedDraft(), []);

  const [docTitle, setDocTitle] = useState(initialDraft.title);
  const [pageSetup, setPageSetup] = useState<PageSetupConfig>(initialDraft.pageSetup);
  const [zoom, setZoom] = useState<75 | 100 | 125>(100);
  const [showOutline, setShowOutline] = useState(true);
  const [outline, setOutline] = useState<OutlineItem[]>([]);
  const [wordCount, setWordCount] = useState(0);
  const [charCount, setCharCount] = useState(0);
  const [saveLabel, setSaveLabel] = useState('Saved locally');

  // Popover toggles
  const [openMenu, setOpenMenu] = useState<
    null | 'templates' | 'page-setup' | 'text-color' | 'highlight' | 'link' | 'table'
  >(null);
  const [linkUrlInput, setLinkUrlInput] = useState('');
  const [tableHover, setTableHover] = useState<{ rows: number; cols: number }>({ rows: 3, cols: 3 });

  // Find & Replace bar
  const [showFindBar, setShowFindBar] = useState(false);
  const [findQuery, setFindQuery] = useState('');
  const [replaceQuery, setReplaceQuery] = useState('');
  const [findCaseSensitive, setFindCaseSensitive] = useState(false);
  const [findActiveIndex, setFindActiveIndex] = useState(0);
  const [findTotalMatches, setFindTotalMatches] = useState(0);

  // Import & Export state
  const [isExporting, setIsExporting] = useState(false);
  const [isImportingPdf, setIsImportingPdf] = useState(false);
  const [statusError, setStatusError] = useState<string | null>(null);
  const [exportedResult, setExportedResult] = useState<{
    filename: string;
    bytes: Uint8Array;
    pageCount: number;
  } | null>(null);

  // Selection refresh tick so toolbar highlights update cleanly on cursor movement
  const [, setSelectionTick] = useState(0);

  const imageInputRef = useRef<HTMLInputElement | null>(null);
  const pdfImportInputRef = useRef<HTMLInputElement | null>(null);
  const findInputRef = useRef<HTMLInputElement | null>(null);
  const saveTimerRef = useRef<number | null>(null);

  const editor = useEditor({
    extensions: [
      StarterKit.configure({
        link: {
          openOnClick: false,
          autolink: true,
          HTMLAttributes: { rel: 'noopener noreferrer', target: '_blank' },
        },
        underline: {},
      }),
      TextStyle,
      FontSize,
      Color,
      FontFamily,
      Highlight.configure({ multicolor: true }),
      TextAlign.configure({ types: ['heading', 'paragraph'] }),
      Table.configure({ resizable: false }),
      TableRow,
      TableHeader,
      TableCell,
      TaskList,
      TaskItem.configure({ nested: true }),
      Image.configure({ allowBase64: true }),
      Subscript,
      Superscript,
      Placeholder.configure({
        placeholder: 'Start typing your document, or type # for a heading, - for a list…',
      }),
      PageBreakNode,
      SearchHighlightExtension,
    ],
    content: initialDraft.doc,
    onUpdate: ({ editor: ed }) => {
      syncMetricsAndOutline(ed);
      setExportedResult(null);
      setSaveLabel('Saving…');
      if (saveTimerRef.current) window.clearTimeout(saveTimerRef.current);
      saveTimerRef.current = window.setTimeout(() => {
        try {
          const payload: StoredDraft = {
            title: docTitle,
            pageSetup,
            doc: ed.getJSON() as TiptapJsonNode,
          };
          window.localStorage.setItem(STORAGE_KEY, JSON.stringify(payload));
          setSaveLabel('Saved locally');
        } catch {
          setSaveLabel('Local draft active');
        }
      }, 450);
    },
    onSelectionUpdate: () => {
      setSelectionTick((t) => t + 1);
    },
  });

  const syncMetricsAndOutline = useCallback((ed: NonNullable<typeof editor>) => {
    const plain = ed.getText().trim();
    setCharCount(plain.length);
    setWordCount(plain ? plain.split(/\s+/).length : 0);

    const headings: OutlineItem[] = [];
    ed.state.doc.descendants((node, pos) => {
      if (node.type.name === 'heading') {
        const text = node.textContent.trim();
        if (text) {
          headings.push({
            id: `h-${pos}`,
            level: Number(node.attrs.level ?? 1),
            text,
            pos,
          });
        }
      }
    });
    setOutline(headings);
  }, []);

  // Sync initial metrics once editor mounts
  useEffect(() => {
    if (editor) {
      syncMetricsAndOutline(editor);
    }
  }, [editor, syncMetricsAndOutline]);

  // Persist title / pageSetup updates cleanly
  useEffect(() => {
    if (!editor) return;
    if (saveTimerRef.current) window.clearTimeout(saveTimerRef.current);
    saveTimerRef.current = window.setTimeout(() => {
      try {
        const payload: StoredDraft = {
          title: docTitle,
          pageSetup,
          doc: editor.getJSON() as TiptapJsonNode,
        };
        window.localStorage.setItem(STORAGE_KEY, JSON.stringify(payload));
        setSaveLabel('Saved locally');
      } catch {
        // Ignore storage quota errors
      }
    }, 450);
    return () => {
      if (saveTimerRef.current) window.clearTimeout(saveTimerRef.current);
    };
  }, [docTitle, pageSetup, editor]);

  // Load incoming PDF-to-Docs import payload from Direct PDF Page Editor
  const lastNonceRef = useRef<number>(0);
  useEffect(() => {
    if (!editor || !importedPayload || importedPayload.nonce === lastNonceRef.current) return;
    lastNonceRef.current = importedPayload.nonce;
    setDocTitle(importedPayload.title);
    editor.commands.setContent(importedPayload.doc);
    syncMetricsAndOutline(editor);
    setExportedResult(null);
  }, [editor, importedPayload, syncMetricsAndOutline]);

  // Global Ctrl/Cmd+F shortcut inside Docs Writer
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 'f') {
        e.preventDefault();
        setShowFindBar(true);
        window.setTimeout(() => findInputRef.current?.focus(), 30);
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, []);

  // Sync ProseMirror search highlights whenever find query changes
  useEffect(() => {
    if (!editor) return;
    const term = showFindBar ? findQuery : '';
    const matches = collectEditorSearchMatches(editor.state.doc, term, findCaseSensitive);
    setFindTotalMatches(matches.length);
    const safeIdx = matches.length > 0 ? ((findActiveIndex % matches.length) + matches.length) % matches.length : 0;
    editor.commands.setSearchHighlight({
      term,
      caseSensitive: findCaseSensitive,
      activeIndex: safeIdx,
    });
  }, [editor, showFindBar, findQuery, findCaseSensitive, findActiveIndex, charCount]);

  const jumpToSearchMatch = useCallback(
    (nextIndex: number) => {
      if (!editor || !findQuery.trim()) return;
      const matches = collectEditorSearchMatches(editor.state.doc, findQuery, findCaseSensitive);
      if (matches.length === 0) return;
      const wrapped = ((nextIndex % matches.length) + matches.length) % matches.length;
      setFindActiveIndex(wrapped);
      const target = matches[wrapped];
      editor.chain().setTextSelection({ from: target.from, to: target.to }).scrollIntoView().run();
    },
    [editor, findQuery, findCaseSensitive]
  );

  const handleReplaceCurrent = useCallback(() => {
    if (!editor || !findQuery.trim()) return;
    const matches = collectEditorSearchMatches(editor.state.doc, findQuery, findCaseSensitive);
    if (matches.length === 0) return;
    const idx = ((findActiveIndex % matches.length) + matches.length) % matches.length;
    const match = matches[idx];
    editor
      .chain()
      .focus()
      .insertContentAt({ from: match.from, to: match.to }, replaceQuery)
      .run();
  }, [editor, findQuery, findCaseSensitive, findActiveIndex, replaceQuery]);

  const handleReplaceAll = useCallback(() => {
    if (!editor || !findQuery.trim()) return;
    const matches = collectEditorSearchMatches(editor.state.doc, findQuery, findCaseSensitive);
    if (matches.length === 0) return;
    const { tr } = editor.state;
    // Apply from end to start so earlier offsets remain intact in a single undoable transaction
    for (let i = matches.length - 1; i >= 0; i--) {
      const m = matches[i];
      tr.insertText(replaceQuery, m.from, m.to);
    }
    editor.view.dispatch(tr);
    editor.commands.focus();
  }, [editor, findQuery, findCaseSensitive, replaceQuery]);

  const handleInsertImageFile = useCallback(
    async (file: File) => {
      if (!editor) return;
      setStatusError(null);
      try {
        // Normalize any browser image (including WebP) to clean JPEG/PNG data URL so pdf-lib embeds reliably
        const imgUrl = URL.createObjectURL(file);
        const img = new window.Image();
        await new Promise<void>((resolve, reject) => {
          img.onload = () => resolve();
          img.onerror = () => reject(new Error('Could not decode image'));
          img.src = imgUrl;
        });
        const maxDim = 1200;
        const scale = Math.min(1, maxDim / Math.max(img.naturalWidth, img.naturalHeight, 1));
        const canvas = document.createElement('canvas');
        canvas.width = Math.max(1, Math.round(img.naturalWidth * scale));
        canvas.height = Math.max(1, Math.round(img.naturalHeight * scale));
        const ctx = canvas.getContext('2d');
        if (ctx) {
          ctx.drawImage(img, 0, 0, canvas.width, canvas.height);
        }
        URL.revokeObjectURL(imgUrl);
        const isPng = file.type === 'image/png';
        const dataUrl = isPng
          ? canvas.toDataURL('image/png')
          : canvas.toDataURL('image/jpeg', 0.88);
        editor.chain().focus().setImage({ src: dataUrl, alt: file.name }).run();
      } catch {
        setStatusError(`Could not insert image "${file.name}". Please choose a PNG, JPG, or WebP file.`);
      }
    },
    [editor]
  );

  const handleImportPdfBytes = useCallback(
    async (filename: string, bytes: Uint8Array) => {
      if (!editor) return;
      setIsImportingPdf(true);
      setStatusError(null);
      setOpenMenu(null);
      try {
        const loaded = await loadPdfForEditing(filename, bytes);
        const pagesRuns = loaded.pages.map((p) => p.detectedRuns);
        const converted = convertExtractedLinesToTiptapDoc(pagesRuns);
        const stem = filename.replace(/\.pdf$/i, '');
        setDocTitle(stem || 'Imported Document');
        editor.commands.setContent(converted);
        syncMetricsAndOutline(editor);
        setExportedResult(null);
      } catch {
        setStatusError(`Could not extract text from "${filename}". Make sure it is a valid PDF.`);
      } finally {
        setIsImportingPdf(false);
      }
    },
    [editor, syncMetricsAndOutline]
  );

  // Trigger PDF text import when requested from the Studio import bar
  const lastExternalImportNonceRef = useRef<number>(0);
  useEffect(() => {
    if (
      !editor ||
      !externalPdfImportRequest ||
      externalPdfImportRequest.nonce === lastExternalImportNonceRef.current
    ) {
      return;
    }
    lastExternalImportNonceRef.current = externalPdfImportRequest.nonce;
    void handleImportPdfBytes(externalPdfImportRequest.filename, externalPdfImportRequest.bytes);
  }, [editor, externalPdfImportRequest, handleImportPdfBytes]);

  const handleExportPdf = useCallback(async () => {
    if (!editor || isExporting) return;
    setIsExporting(true);
    setStatusError(null);
    try {
      const json = editor.getJSON() as TiptapJsonNode;
      const compiled = await compileRichDocToPdf(json, pageSetup);
      const safeStem = (docTitle.trim() || 'untitled-document')
        .replace(/[^a-zA-Z0-9._ -]+/g, '')
        .replace(/\s+/g, '-')
        .toLowerCase();
      setExportedResult({
        filename: `${safeStem || 'document'}.pdf`,
        bytes: compiled.pdfBytes,
        pageCount: compiled.pageCount,
      });
    } catch (err) {
      setStatusError(
        err instanceof Error ? err.message : 'Failed to compile vector PDF from this document.'
      );
    } finally {
      setIsExporting(false);
    }
  }, [docTitle, editor, isExporting, pageSetup]);

  const applyTemplate = useCallback(
    (templateId: string) => {
      if (!editor) return;
      const found = EDITOR_TEMPLATES.find((t) => t.id === templateId);
      if (!found) return;
      setDocTitle(found.title);
      editor.commands.setContent(found.doc);
      syncMetricsAndOutline(editor);
      setExportedResult(null);
      setOpenMenu(null);
    },
    [editor, syncMetricsAndOutline]
  );

  const geom = getPageDimensionsPt(pageSetup);
  // Convert PDF points (72 pt/in) to screen px at 96 dpi (1.3333x) so A4 is ~794px wide
  const pageWidthPx = Math.round(geom.widthPt * (96 / 72));
  const pageMinHeightPx = Math.round(geom.heightPt * (96 / 72));
  const marginPx = Math.round(geom.marginPt * (96 / 72));
  const estimatedPages = Math.max(1, Math.ceil(wordCount / 420));

  // Derive active ribbon values from editor selection
  const currentBlockValue = editor?.isActive('heading', { level: 1 })
    ? 'h1'
    : editor?.isActive('heading', { level: 2 })
    ? 'h2'
    : editor?.isActive('heading', { level: 3 })
    ? 'h3'
    : editor?.isActive('blockquote')
    ? 'blockquote'
    : editor?.isActive('codeBlock')
    ? 'codeBlock'
    : 'paragraph';

  const activeFontSizeAttr = editor?.getAttributes('textStyle')?.fontSize;
  const currentFontSizePt = Math.round(parseFontSizePt(activeFontSizeAttr, 11));
  const activeFontFamilyAttr = (editor?.getAttributes('textStyle')?.fontFamily as string) || FONT_FAMILIES[0].css;
  const activeTextColor = (editor?.getAttributes('textStyle')?.color as string) || '#111827';
  const isInTable = Boolean(editor?.isActive('table'));

  const setFontSizePt = (nextPt: number) => {
    if (!editor) return;
    const clamped = Math.min(36, Math.max(8, nextPt));
    editor.chain().focus().setFontSize(`${clamped}pt`).run();
  };

  // Ruler ticks in inches across paper width
  const widthInches = Math.ceil(geom.widthPt / 72);
  const rulerTicks = Array.from({ length: widthInches + 1 }, (_, i) => i);

  return (
    <div className="space-y-4">
      {/* Hidden inputs for image insert & PDF text import */}
      <input
        ref={imageInputRef}
        type="file"
        accept="image/png,image/jpeg,image/webp"
        className="sr-only"
        aria-label="Insert image into document"
        onChange={(e) => {
          const f = e.target.files?.[0];
          if (f) void handleInsertImageFile(f);
          e.target.value = '';
        }}
      />
      <input
        ref={pdfImportInputRef}
        type="file"
        accept="application/pdf,.pdf"
        className="sr-only"
        aria-label="Import text from PDF into Document Writer"
        onChange={async (e) => {
          const f = e.target.files?.[0];
          if (f) {
            const buf = await f.arrayBuffer();
            await handleImportPdfBytes(f.name, new Uint8Array(buf));
          }
          e.target.value = '';
        }}
      />

      {/* Document Header Strip */}
      <div className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-[#E4E7EC] bg-white px-4 py-3">
        <div className="flex min-w-0 flex-1 items-center gap-3">
          <FileText className="h-5 w-5 shrink-0 text-[#1D4ED8]" aria-hidden="true" />
          <input
            type="text"
            value={docTitle}
            onChange={(e) => setDocTitle(e.target.value)}
            aria-label="Document title"
            placeholder="Untitled Document"
            className="min-w-[180px] max-w-[360px] flex-1 rounded-md border border-transparent px-2 py-1 font-display text-base font-bold text-[#111827] transition-colors hover:border-[#E4E7EC] focus:border-[#1D4ED8] focus:bg-white focus:outline-none"
          />
          <span className="hidden text-xs text-[#6B7280] sm:inline whitespace-nowrap">
            {isImportingPdf ? 'Extracting PDF text…' : saveLabel}
          </span>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          {/* Standalone visible Import PDF button */}
          <button
            type="button"
            disabled={isImportingPdf}
            onClick={() => pdfImportInputRef.current?.click()}
            className="inline-flex min-h-[36px] items-center gap-1.5 rounded-lg border border-[#BFDBFE] bg-[#EFF6FF] px-3 py-1.5 text-xs font-semibold text-[#1D4ED8] hover:bg-[#DBEAFE] disabled:opacity-50 whitespace-nowrap shrink-0"
          >
            <FileUp className="h-3.5 w-3.5" aria-hidden="true" />
            <span>{isImportingPdf ? 'Importing…' : 'Import PDF'}</span>
          </button>

          {/* Templates menu */}
          <div className="relative">
            <button
              type="button"
              onClick={() => setOpenMenu((m) => (m === 'templates' ? null : 'templates'))}
              className="inline-flex min-h-[36px] items-center gap-1.5 rounded-lg border border-[#E4E7EC] bg-white px-3 py-1.5 text-xs font-medium text-[#374151] hover:bg-[#F7F8FA] whitespace-nowrap shrink-0"
            >
              <span>Templates</span>
              <ChevronDown className="h-3.5 w-3.5 text-[#6B7280]" aria-hidden="true" />
            </button>
            {openMenu === 'templates' && (
              <div className="absolute right-0 z-30 mt-1.5 w-72 rounded-xl border border-[#E4E7EC] bg-white p-2 shadow-lg">
                <p className="px-2.5 py-1 text-[11px] font-medium text-[#6B7280]">
                  Starter templates
                </p>
                {EDITOR_TEMPLATES.map((tpl) => (
                  <button
                    key={tpl.id}
                    type="button"
                    onClick={() => applyTemplate(tpl.id)}
                    className="block w-full rounded-lg px-2.5 py-2 text-left hover:bg-[#F7F8FA]"
                  >
                    <div className="text-xs font-semibold text-[#111827]">{tpl.label}</div>
                    <div className="text-[11px] text-[#6B7280]">{tpl.description}</div>
                  </button>
                ))}
                <div className="my-1.5 border-t border-[#E4E7EC]" />
                <p className="px-2.5 py-1 text-[11px] font-medium text-[#6B7280]">
                  Extract editable text from PDF
                </p>
                <button
                  type="button"
                  onClick={() => pdfImportInputRef.current?.click()}
                  className="flex w-full items-center gap-2 rounded-lg px-2.5 py-2 text-left text-xs font-medium text-[#1D4ED8] hover:bg-[#EFF6FF]"
                >
                  <FileUp className="h-3.5 w-3.5" aria-hidden="true" />
                  <span>Upload PDF to import text…</span>
                </button>
                {sessionQueue.length > 0 && (
                  <div className="mt-1 space-y-0.5">
                    {sessionQueue.slice(0, 4).map((q) => (
                      <button
                        key={q.id}
                        type="button"
                        onClick={() => void handleImportPdfBytes(q.name, q.originalBytes)}
                        className="flex w-full items-center justify-between gap-2 rounded-lg px-2.5 py-1.5 text-left text-xs text-[#374151] hover:bg-[#F7F8FA]"
                      >
                        <span className="truncate">{q.name}</span>
                        <span className="font-mono text-[11px] text-[#6B7280] tabular-nums shrink-0">
                          {q.pageCount}p
                        </span>
                      </button>
                    ))}
                  </div>
                )}
              </div>
            )}
          </div>

          {/* Page Setup Popover */}
          <div className="relative">
            <button
              type="button"
              onClick={() => setOpenMenu((m) => (m === 'page-setup' ? null : 'page-setup'))}
              className="inline-flex min-h-[36px] items-center gap-1.5 rounded-lg border border-[#E4E7EC] bg-white px-3 py-1.5 text-xs font-medium text-[#374151] hover:bg-[#F7F8FA] whitespace-nowrap shrink-0"
            >
              <Settings2 className="h-3.5 w-3.5 text-[#6B7280]" aria-hidden="true" />
              <span>Page Setup</span>
            </button>
            {openMenu === 'page-setup' && (
              <div className="absolute right-0 z-30 mt-1.5 w-80 space-y-3 rounded-xl border border-[#E4E7EC] bg-white p-4 shadow-lg">
                <div className="flex items-center justify-between">
                  <span className="text-xs font-semibold text-[#111827]">Page & Print Setup</span>
                  <button
                    type="button"
                    onClick={() => setOpenMenu(null)}
                    aria-label="Close page setup"
                    className="rounded p-1 text-[#6B7280] hover:bg-[#F3F4F6]"
                  >
                    <X className="h-3.5 w-3.5" aria-hidden="true" />
                  </button>
                </div>

                <div className="grid grid-cols-2 gap-2">
                  <div>
                    <label className="mb-1 block text-[11px] font-medium text-[#6B7280]">Paper size</label>
                    <div className="grid grid-cols-2 gap-1 rounded-lg bg-[#F3F4F6] p-1">
                      {(['a4', 'letter'] as PageSizeId[]).map((sz) => (
                        <button
                          key={sz}
                          type="button"
                          onClick={() => setPageSetup((s) => ({ ...s, size: sz }))}
                          className={`rounded-md py-1 text-xs font-medium ${
                            pageSetup.size === sz
                              ? 'bg-white text-[#111827] shadow-xs'
                              : 'text-[#6B7280] hover:text-[#111827]'
                          }`}
                        >
                          {sz === 'a4' ? 'A4' : 'Letter'}
                        </button>
                      ))}
                    </div>
                  </div>
                  <div>
                    <label className="mb-1 block text-[11px] font-medium text-[#6B7280]">Orientation</label>
                    <div className="grid grid-cols-2 gap-1 rounded-lg bg-[#F3F4F6] p-1">
                      {(['portrait', 'landscape'] as PageOrientation[]).map((ori) => (
                        <button
                          key={ori}
                          type="button"
                          onClick={() => setPageSetup((s) => ({ ...s, orientation: ori }))}
                          className={`rounded-md py-1 text-xs font-medium capitalize ${
                            pageSetup.orientation === ori
                              ? 'bg-white text-[#111827] shadow-xs'
                              : 'text-[#6B7280] hover:text-[#111827]'
                          }`}
                        >
                          {ori === 'portrait' ? 'Portrait' : 'Wide'}
                        </button>
                      ))}
                    </div>
                  </div>
                </div>

                <div>
                  <label className="mb-1 block text-[11px] font-medium text-[#6B7280]">Margins</label>
                  <div className="grid grid-cols-3 gap-1 rounded-lg bg-[#F3F4F6] p-1">
                    {(['narrow', 'standard', 'wide'] as MarginPreset[]).map((m) => (
                      <button
                        key={m}
                        type="button"
                        onClick={() => setPageSetup((s) => ({ ...s, margin: m }))}
                        className={`rounded-md py-1 text-xs font-medium capitalize ${
                          pageSetup.margin === m
                            ? 'bg-white text-[#111827] shadow-xs'
                            : 'text-[#6B7280] hover:text-[#111827]'
                        }`}
                      >
                        {m}
                      </button>
                    ))}
                  </div>
                </div>

                <div>
                  <label className="mb-1 block text-[11px] font-medium text-[#6B7280]">Line spacing</label>
                  <div className="grid grid-cols-4 gap-1 rounded-lg bg-[#F3F4F6] p-1">
                    {[1.15, 1.45, 1.75, 2.0].map((lh) => (
                      <button
                        key={lh}
                        type="button"
                        onClick={() => setPageSetup((s) => ({ ...s, lineHeight: lh }))}
                        className={`rounded-md py-1 font-mono text-xs font-medium tabular-nums ${
                          pageSetup.lineHeight === lh
                            ? 'bg-white text-[#111827] shadow-xs'
                            : 'text-[#6B7280] hover:text-[#111827]'
                        }`}
                      >
                        {lh.toFixed(lh === 2 ? 1 : 2)}
                      </button>
                    ))}
                  </div>
                </div>

                <div className="space-y-2 border-t border-[#E4E7EC] pt-2.5">
                  <div>
                    <label className="mb-1 block text-[11px] font-medium text-[#6B7280]">
                      Running header (optional)
                    </label>
                    <input
                      type="text"
                      value={pageSetup.headerText}
                      onChange={(e) => setPageSetup((s) => ({ ...s, headerText: e.target.value }))}
                      placeholder="e.g. Confidential Specification"
                      className="w-full rounded-lg border border-[#E4E7EC] px-2.5 py-1.5 text-xs text-[#111827] focus:border-[#1D4ED8] focus:outline-none"
                    />
                  </div>
                  <div>
                    <label className="mb-1 block text-[11px] font-medium text-[#6B7280]">
                      Running footer (optional)
                    </label>
                    <input
                      type="text"
                      value={pageSetup.footerText}
                      onChange={(e) => setPageSetup((s) => ({ ...s, footerText: e.target.value }))}
                      placeholder="e.g. Prepared with PressDocumentFit"
                      className="w-full rounded-lg border border-[#E4E7EC] px-2.5 py-1.5 text-xs text-[#111827] focus:border-[#1D4ED8] focus:outline-none"
                    />
                  </div>
                  <label className="flex items-center gap-2 pt-0.5 text-xs text-[#374151]">
                    <input
                      type="checkbox"
                      checked={pageSetup.showPageNumbers}
                      onChange={(e) =>
                        setPageSetup((s) => ({ ...s, showPageNumbers: e.target.checked }))
                      }
                      className="h-3.5 w-3.5 accent-[#1D4ED8]"
                    />
                    <span>Show automatic page numbers (Page 1 of N)</span>
                  </label>
                </div>
              </div>
            )}
          </div>

          <button
            type="button"
            disabled={!editor || isExporting}
            onClick={() => void handleExportPdf()}
            data-testid="docs-export-pdf-btn"
            className="inline-flex min-h-[36px] items-center gap-1.5 rounded-lg bg-[#1D4ED8] px-3.5 py-1.5 text-xs font-medium text-white hover:bg-[#1E40AF] disabled:opacity-50 whitespace-nowrap shrink-0"
          >
            <FileDown className="h-3.5 w-3.5" aria-hidden="true" />
            <span>{isExporting ? 'Compiling PDF…' : 'Export Vector PDF'}</span>
          </button>
        </div>
      </div>

      {/* Google Docs Formatting Ribbon */}
      {editor && (
        <div className="sticky top-[64px] z-20 rounded-xl border border-[#E4E7EC] bg-white px-2.5 py-2">
          <div className="flex flex-wrap items-center gap-0.5">
            {/* Outline toggle + Undo/Redo + Find */}
            <ToolbarBtn
              title="Toggle Document Outline"
              active={showOutline}
              onClick={() => setShowOutline((v) => !v)}
            >
              <PanelLeft className="h-4 w-4" />
            </ToolbarBtn>
            <ToolbarDivider />
            <ToolbarBtn
              title="Undo (Ctrl+Z)"
              disabled={!editor.can().undo()}
              onClick={() => editor.chain().focus().undo().run()}
            >
              <Undo2 className="h-4 w-4" />
            </ToolbarBtn>
            <ToolbarBtn
              title="Redo (Ctrl+Shift+Z)"
              disabled={!editor.can().redo()}
              onClick={() => editor.chain().focus().redo().run()}
            >
              <Redo2 className="h-4 w-4" />
            </ToolbarBtn>
            <ToolbarBtn
              title="Find & Replace (Ctrl+F)"
              active={showFindBar}
              onClick={() => {
                setShowFindBar((v) => !v);
                window.setTimeout(() => findInputRef.current?.focus(), 30);
              }}
            >
              <Search className="h-4 w-4" />
            </ToolbarBtn>
            <ToolbarDivider />

            {/* Block Style Select */}
            <select
              aria-label="Text style"
              value={currentBlockValue}
              onChange={(e) => {
                const v = e.target.value;
                if (v === 'paragraph') editor.chain().focus().setParagraph().run();
                if (v === 'h1') editor.chain().focus().toggleHeading({ level: 1 }).run();
                if (v === 'h2') editor.chain().focus().toggleHeading({ level: 2 }).run();
                if (v === 'h3') editor.chain().focus().toggleHeading({ level: 3 }).run();
                if (v === 'blockquote') editor.chain().focus().toggleBlockquote().run();
                if (v === 'codeBlock') editor.chain().focus().toggleCodeBlock().run();
              }}
              className="h-8 rounded-md border border-[#E4E7EC] bg-white px-2 text-xs font-medium text-[#111827] hover:bg-[#F7F8FA] focus:border-[#1D4ED8] focus:outline-none"
            >
              <option value="paragraph">Normal text</option>
              <option value="h1">Heading 1</option>
              <option value="h2">Heading 2</option>
              <option value="h3">Heading 3</option>
              <option value="blockquote">Blockquote</option>
              <option value="codeBlock">Code block</option>
            </select>

            {/* Font Family Select */}
            <select
              aria-label="Font family"
              value={activeFontFamilyAttr}
              onChange={(e) => editor.chain().focus().setFontFamily(e.target.value).run()}
              className="h-8 rounded-md border border-[#E4E7EC] bg-white px-2 text-xs font-medium text-[#111827] hover:bg-[#F7F8FA] focus:border-[#1D4ED8] focus:outline-none"
            >
              {FONT_FAMILIES.map((ff) => (
                <option key={ff.label} value={ff.css}>
                  {ff.label}
                </option>
              ))}
            </select>

            {/* Font Size Stepper */}
            <div className="inline-flex h-8 items-center rounded-md border border-[#E4E7EC] bg-white">
              <button
                type="button"
                title="Decrease font size"
                onClick={() => setFontSizePt(currentFontSizePt - 1)}
                className="px-1.5 text-[#4B5563] hover:text-[#111827]"
              >
                <Minus className="h-3 w-3" />
              </button>
              <span className="min-w-[30px] text-center font-mono text-xs font-medium text-[#111827] tabular-nums">
                {currentFontSizePt}
              </span>
              <button
                type="button"
                title="Increase font size"
                onClick={() => setFontSizePt(currentFontSizePt + 1)}
                className="px-1.5 text-[#4B5563] hover:text-[#111827]"
              >
                <Plus className="h-3 w-3" />
              </button>
            </div>
            <ToolbarDivider />

            {/* Inline formatting */}
            <ToolbarBtn
              title="Bold (Ctrl+B)"
              active={editor.isActive('bold')}
              onClick={() => editor.chain().focus().toggleBold().run()}
            >
              <Bold className="h-4 w-4" />
            </ToolbarBtn>
            <ToolbarBtn
              title="Italic (Ctrl+I)"
              active={editor.isActive('italic')}
              onClick={() => editor.chain().focus().toggleItalic().run()}
            >
              <Italic className="h-4 w-4" />
            </ToolbarBtn>
            <ToolbarBtn
              title="Underline (Ctrl+U)"
              active={editor.isActive('underline')}
              onClick={() => editor.chain().focus().toggleUnderline().run()}
            >
              <UnderlineIcon className="h-4 w-4" />
            </ToolbarBtn>
            <ToolbarBtn
              title="Strikethrough"
              active={editor.isActive('strike')}
              onClick={() => editor.chain().focus().toggleStrike().run()}
            >
              <Strikethrough className="h-4 w-4" />
            </ToolbarBtn>
            <ToolbarBtn
              title="Inline Code"
              active={editor.isActive('code')}
              onClick={() => editor.chain().focus().toggleCode().run()}
            >
              <Code className="h-4 w-4" />
            </ToolbarBtn>
            <ToolbarBtn
              title="Superscript"
              active={editor.isActive('superscript')}
              onClick={() => editor.chain().focus().toggleSuperscript().run()}
            >
              <SuperscriptIcon className="h-3.5 w-3.5" />
            </ToolbarBtn>
            <ToolbarBtn
              title="Subscript"
              active={editor.isActive('subscript')}
              onClick={() => editor.chain().focus().toggleSubscript().run()}
            >
              <SubscriptIcon className="h-3.5 w-3.5" />
            </ToolbarBtn>

            {/* Text Color Popover */}
            <div className="relative">
              <ToolbarBtn
                title="Text color"
                active={openMenu === 'text-color'}
                onClick={() => setOpenMenu((m) => (m === 'text-color' ? null : 'text-color'))}
              >
                <span className="flex flex-col items-center">
                  <Type className="h-3.5 w-3.5" />
                  <span
                    className="mt-0.5 h-0.5 w-3.5 rounded-full"
                    style={{ backgroundColor: activeTextColor }}
                  />
                </span>
              </ToolbarBtn>
              {openMenu === 'text-color' && (
                <div className="absolute left-0 z-30 mt-1.5 w-44 rounded-xl border border-[#E4E7EC] bg-white p-2.5 shadow-lg">
                  <div className="mb-1.5 text-[11px] font-medium text-[#6B7280]">Text color</div>
                  <div className="grid grid-cols-5 gap-1.5">
                    {TEXT_COLORS.map((hex) => (
                      <button
                        key={hex}
                        type="button"
                        aria-label={`Set text color ${hex}`}
                        onClick={() => {
                          editor.chain().focus().setColor(hex).run();
                          setOpenMenu(null);
                        }}
                        className="h-6 w-6 rounded-md border border-black/10 transition-transform hover:scale-110"
                        style={{ backgroundColor: hex }}
                      />
                    ))}
                  </div>
                  <button
                    type="button"
                    onClick={() => {
                      editor.chain().focus().unsetColor().run();
                      setOpenMenu(null);
                    }}
                    className="mt-2 w-full rounded-md border border-[#E4E7EC] py-1 text-[11px] font-medium text-[#4B5563] hover:bg-[#F7F8FA]"
                  >
                    Reset default ink
                  </button>
                </div>
              )}
            </div>

            {/* Highlight Color Popover */}
            <div className="relative">
              <ToolbarBtn
                title="Highlight color"
                active={editor.isActive('highlight') || openMenu === 'highlight'}
                onClick={() => setOpenMenu((m) => (m === 'highlight' ? null : 'highlight'))}
              >
                <Highlighter className="h-4 w-4" />
              </ToolbarBtn>
              {openMenu === 'highlight' && (
                <div className="absolute left-0 z-30 mt-1.5 w-44 rounded-xl border border-[#E4E7EC] bg-white p-2.5 shadow-lg">
                  <div className="mb-1.5 text-[11px] font-medium text-[#6B7280]">Highlight</div>
                  <div className="flex items-center gap-1.5">
                    {HIGHLIGHT_COLORS.map((c) => (
                      <button
                        key={c.hex}
                        type="button"
                        title={c.label}
                        onClick={() => {
                          editor.chain().focus().toggleHighlight({ color: c.hex }).run();
                          setOpenMenu(null);
                        }}
                        className="h-6 w-6 rounded-md border border-black/10 transition-transform hover:scale-110"
                        style={{ backgroundColor: c.hex }}
                      />
                    ))}
                  </div>
                  <button
                    type="button"
                    onClick={() => {
                      editor.chain().focus().unsetHighlight().run();
                      setOpenMenu(null);
                    }}
                    className="mt-2 w-full rounded-md border border-[#E4E7EC] py-1 text-[11px] font-medium text-[#4B5563] hover:bg-[#F7F8FA]"
                  >
                    Remove highlight
                  </button>
                </div>
              )}
            </div>

            <ToolbarDivider />

            {/* Alignment */}
            <ToolbarBtn
              title="Align left"
              active={editor.isActive({ textAlign: 'left' })}
              onClick={() => editor.chain().focus().setTextAlign('left').run()}
            >
              <AlignLeft className="h-4 w-4" />
            </ToolbarBtn>
            <ToolbarBtn
              title="Align center"
              active={editor.isActive({ textAlign: 'center' })}
              onClick={() => editor.chain().focus().setTextAlign('center').run()}
            >
              <AlignCenter className="h-4 w-4" />
            </ToolbarBtn>
            <ToolbarBtn
              title="Align right"
              active={editor.isActive({ textAlign: 'right' })}
              onClick={() => editor.chain().focus().setTextAlign('right').run()}
            >
              <AlignRight className="h-4 w-4" />
            </ToolbarBtn>
            <ToolbarBtn
              title="Justify"
              active={editor.isActive({ textAlign: 'justify' })}
              onClick={() => editor.chain().focus().setTextAlign('justify').run()}
            >
              <AlignJustify className="h-4 w-4" />
            </ToolbarBtn>

            <ToolbarDivider />

            {/* Lists */}
            <ToolbarBtn
              title="Bullet list"
              active={editor.isActive('bulletList')}
              onClick={() => editor.chain().focus().toggleBulletList().run()}
            >
              <List className="h-4 w-4" />
            </ToolbarBtn>
            <ToolbarBtn
              title="Numbered list"
              active={editor.isActive('orderedList')}
              onClick={() => editor.chain().focus().toggleOrderedList().run()}
            >
              <ListOrdered className="h-4 w-4" />
            </ToolbarBtn>
            <ToolbarBtn
              title="Checklist"
              active={editor.isActive('taskList')}
              onClick={() => editor.chain().focus().toggleTaskList().run()}
            >
              <CheckSquare className="h-4 w-4" />
            </ToolbarBtn>

            <ToolbarDivider />

            {/* Link Popover */}
            <div className="relative">
              <ToolbarBtn
                title="Insert link"
                active={editor.isActive('link') || openMenu === 'link'}
                onClick={() => {
                  setLinkUrlInput((editor.getAttributes('link')?.href as string) || 'https://');
                  setOpenMenu((m) => (m === 'link' ? null : 'link'));
                }}
              >
                <Link2 className="h-4 w-4" />
              </ToolbarBtn>
              {openMenu === 'link' && (
                <div className="absolute right-0 z-30 mt-1.5 w-72 space-y-2 rounded-xl border border-[#E4E7EC] bg-white p-3 shadow-lg">
                  <label className="block text-[11px] font-medium text-[#6B7280]">Link URL</label>
                  <input
                    type="url"
                    value={linkUrlInput}
                    onChange={(e) => setLinkUrlInput(e.target.value)}
                    placeholder="https://example.com"
                    className="w-full rounded-lg border border-[#E4E7EC] px-2.5 py-1.5 text-xs focus:border-[#1D4ED8] focus:outline-none"
                  />
                  <div className="flex items-center justify-end gap-1.5">
                    {editor.isActive('link') && (
                      <button
                        type="button"
                        onClick={() => {
                          editor.chain().focus().unsetLink().run();
                          setOpenMenu(null);
                        }}
                        className="rounded-md px-2.5 py-1 text-xs font-medium text-[#B91C1C] hover:bg-red-50"
                      >
                        Remove
                      </button>
                    )}
                    <button
                      type="button"
                      onClick={() => {
                        const clean = linkUrlInput.trim();
                        if (clean) {
                          editor.chain().focus().extendMarkRange('link').setLink({ href: clean }).run();
                        }
                        setOpenMenu(null);
                      }}
                      className="rounded-md bg-[#1D4ED8] px-3 py-1 text-xs font-medium text-white hover:bg-[#1E40AF]"
                    >
                      Apply
                    </button>
                  </div>
                </div>
              )}
            </div>

            {/* Insert Image */}
            <ToolbarBtn
              title="Insert image (PNG/JPG/WebP)"
              onClick={() => imageInputRef.current?.click()}
            >
              <ImagePlus className="h-4 w-4" />
            </ToolbarBtn>

            {/* Interactive Table Grid Picker */}
            <div className="relative">
              <ToolbarBtn
                title="Insert table"
                active={isInTable || openMenu === 'table'}
                onClick={() => setOpenMenu((m) => (m === 'table' ? null : 'table'))}
              >
                <TableIcon className="h-4 w-4" />
              </ToolbarBtn>
              {openMenu === 'table' && (
                <div className="absolute right-0 z-30 mt-1.5 w-48 rounded-xl border border-[#E4E7EC] bg-white p-3 shadow-lg">
                  <div className="mb-2 flex items-center justify-between text-[11px] font-medium text-[#6B7280]">
                    <span>Insert table</span>
                    <span className="font-mono text-[#111827] tabular-nums">
                      {tableHover.rows} × {tableHover.cols}
                    </span>
                  </div>
                  <div className="grid grid-cols-6 gap-1">
                    {Array.from({ length: 36 }, (_, idx) => {
                      const r = Math.floor(idx / 6) + 1;
                      const c = (idx % 6) + 1;
                      const active = r <= tableHover.rows && c <= tableHover.cols;
                      return (
                        <button
                          key={idx}
                          type="button"
                          onMouseEnter={() => setTableHover({ rows: r, cols: c })}
                          onClick={() => {
                            editor
                              .chain()
                              .focus()
                              .insertTable({ rows: r, cols: c, withHeaderRow: true })
                              .run();
                            setOpenMenu(null);
                          }}
                          aria-label={`Insert ${r} by ${c} table`}
                          className={`h-5 w-5 rounded-[3px] border transition-colors ${
                            active
                              ? 'border-[#1D4ED8] bg-[#DBEAFE]'
                              : 'border-[#E4E7EC] bg-[#F7F8FA]'
                          }`}
                        />
                      );
                    })}
                  </div>
                </div>
              )}
            </div>

            {/* Page Break, Horizontal Rule, Clear Formatting */}
            <ToolbarBtn
              title="Insert Page Break"
              onClick={() => editor.chain().focus().insertPageBreak().run()}
            >
              <SeparatorHorizontal className="h-4 w-4" />
            </ToolbarBtn>
            <ToolbarBtn
              title="Insert Horizontal Rule"
              onClick={() => editor.chain().focus().setHorizontalRule().run()}
            >
              <Minus className="h-4 w-4" />
            </ToolbarBtn>
            <ToolbarBtn
              title="Clear formatting"
              onClick={() => editor.chain().focus().unsetAllMarks().clearNodes().run()}
            >
              <RemoveFormatting className="h-4 w-4" />
            </ToolbarBtn>

            {/* Zoom selector right-aligned */}
            <div className="ml-auto hidden items-center gap-1 rounded-lg bg-[#F3F4F6] p-0.5 xl:flex">
              {([75, 100, 125] as const).map((z) => (
                <button
                  key={z}
                  type="button"
                  onClick={() => setZoom(z)}
                  className={`rounded-md px-2 py-1 font-mono text-[11px] font-medium tabular-nums ${
                    zoom === z
                      ? 'bg-white text-[#111827] shadow-xs'
                      : 'text-[#6B7280] hover:text-[#111827]'
                  }`}
                >
                  {z}%
                </button>
              ))}
            </div>
          </div>

          {/* Contextual Table Actions Bar when cursor is inside a table */}
          {isInTable && (
            <div className="mt-2 flex flex-wrap items-center gap-1.5 border-t border-[#E4E7EC] pt-2 text-xs">
              <span className="font-medium text-[#6B7280] mr-1">Table:</span>
              <SmallActionBtn onClick={() => editor.chain().focus().addRowBefore().run()}>
                + Row Above
              </SmallActionBtn>
              <SmallActionBtn onClick={() => editor.chain().focus().addRowAfter().run()}>
                + Row Below
              </SmallActionBtn>
              <SmallActionBtn onClick={() => editor.chain().focus().deleteRow().run()}>
                Delete Row
              </SmallActionBtn>
              <SmallActionBtn onClick={() => editor.chain().focus().addColumnBefore().run()}>
                + Col Left
              </SmallActionBtn>
              <SmallActionBtn onClick={() => editor.chain().focus().addColumnAfter().run()}>
                + Col Right
              </SmallActionBtn>
              <SmallActionBtn onClick={() => editor.chain().focus().deleteColumn().run()}>
                Delete Col
              </SmallActionBtn>
              <SmallActionBtn onClick={() => editor.chain().focus().toggleHeaderRow().run()}>
                Header Row
              </SmallActionBtn>
              <button
                type="button"
                onClick={() => editor.chain().focus().deleteTable().run()}
                className="ml-auto inline-flex items-center gap-1 rounded-md px-2 py-1 text-xs font-medium text-[#B91C1C] hover:bg-red-50"
              >
                <Trash2 className="h-3.5 w-3.5" aria-hidden="true" />
                <span>Delete Table</span>
              </button>
            </div>
          )}

          {/* Non-Blocking Find & Replace Bar */}
          {showFindBar && (
            <div
              data-testid="docs-find-bar"
              className="mt-2 flex flex-wrap items-center gap-2 border-t border-[#E4E7EC] pt-2"
            >
              <input
                ref={findInputRef}
                type="text"
                value={findQuery}
                onChange={(e) => {
                  setFindQuery(e.target.value);
                  setFindActiveIndex(0);
                }}
                onKeyDown={(e) => {
                  if (e.key === 'Enter') {
                    e.preventDefault();
                    jumpToSearchMatch(findActiveIndex + (e.shiftKey ? -1 : 1));
                  }
                  if (e.key === 'Escape') {
                    setShowFindBar(false);
                  }
                }}
                placeholder="Find in document…"
                className="h-8 w-44 rounded-lg border border-[#E4E7EC] px-2.5 text-xs text-[#111827] focus:border-[#1D4ED8] focus:outline-none"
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
                title="Match case"
                className={`h-8 rounded-lg border px-2 font-mono text-xs font-semibold ${
                  findCaseSensitive
                    ? 'border-[#1D4ED8] bg-[#EFF6FF] text-[#1D4ED8]'
                    : 'border-[#E4E7EC] text-[#6B7280] hover:text-[#111827]'
                }`}
              >
                Aa
              </button>
              <span className="font-mono text-xs text-[#6B7280] tabular-nums min-w-[54px] text-center">
                {findTotalMatches > 0
                  ? `${((findActiveIndex % findTotalMatches) + findTotalMatches) % findTotalMatches + 1} / ${findTotalMatches}`
                  : '0 / 0'}
              </span>
              <button
                type="button"
                disabled={findTotalMatches === 0}
                onClick={() => jumpToSearchMatch(findActiveIndex - 1)}
                aria-label="Previous match"
                className="rounded-md border border-[#E4E7EC] p-1.5 text-[#374151] hover:bg-[#F7F8FA] disabled:opacity-40"
              >
                <ChevronLeft className="h-3.5 w-3.5" />
              </button>
              <button
                type="button"
                disabled={findTotalMatches === 0}
                onClick={() => jumpToSearchMatch(findActiveIndex + 1)}
                aria-label="Next match"
                className="rounded-md border border-[#E4E7EC] p-1.5 text-[#374151] hover:bg-[#F7F8FA] disabled:opacity-40"
              >
                <ChevronRight className="h-3.5 w-3.5" />
              </button>
              <button
                type="button"
                disabled={findTotalMatches === 0}
                onClick={handleReplaceCurrent}
                className="h-8 rounded-lg border border-[#E4E7EC] px-2.5 text-xs font-medium text-[#111827] hover:bg-[#F7F8FA] disabled:opacity-40"
              >
                Replace
              </button>
              <button
                type="button"
                disabled={findTotalMatches === 0}
                onClick={handleReplaceAll}
                className="h-8 rounded-lg bg-[#111827] px-2.5 text-xs font-medium text-white hover:bg-[#1F2937] disabled:opacity-40"
              >
                Replace All
              </button>
              <button
                type="button"
                onClick={() => setShowFindBar(false)}
                aria-label="Close find and replace"
                className="ml-auto rounded p-1 text-[#6B7280] hover:bg-[#F3F4F6]"
              >
                <X className="h-4 w-4" />
              </button>
            </div>
          )}
        </div>
      )}

      {statusError && (
        <div
          role="alert"
          className="flex items-center justify-between rounded-lg border border-red-200 bg-red-50 px-4 py-2.5 text-xs font-medium text-[#B91C1C]"
        >
          <span>{statusError}</span>
          <button type="button" onClick={() => setStatusError(null)} className="rounded p-1 hover:bg-red-100">
            <X className="h-3.5 w-3.5" />
          </button>
        </div>
      )}

      {exportedResult && (
        <ToolResultBanner
          filename={exportedResult.filename}
          byteLength={exportedResult.bytes.byteLength}
          detailText={`${exportedResult.pageCount} ${
            exportedResult.pageCount === 1 ? 'vector page' : 'vector pages'
          } · Selectable text`}
          onDownload={() =>
            triggerFileDownload(exportedResult.bytes, exportedResult.filename, 'application/pdf')
          }
          onSendToCompressor={() =>
            onSendPdfToCompressor(exportedResult.filename, exportedResult.bytes)
          }
        />
      )}

      {/* Main Writing Desk: Collapsible Outline + Margin Ruler + Crisp Paginated Paper */}
      <div
        className={`grid grid-cols-1 gap-4 ${
          showOutline ? 'lg:grid-cols-[220px_minmax(0,1fr)]' : ''
        }`}
      >
        {showOutline && (
          <aside className="rounded-xl border border-[#E4E7EC] bg-white p-3.5 lg:sticky lg:top-[132px] lg:self-start">
            <div className="mb-2.5 flex items-center justify-between">
              <h3 className="text-xs font-semibold text-[#111827]">Document Outline</h3>
              <span className="font-mono text-[11px] text-[#6B7280] tabular-nums">
                {outline.length}
              </span>
            </div>
            {outline.length === 0 ? (
              <p className="text-xs leading-relaxed text-[#6B7280]">
                Headings you add (H1–H3) appear here automatically for quick navigation.
              </p>
            ) : (
              <nav aria-label="Document headings" className="space-y-0.5">
                {outline.map((h) => (
                  <button
                    key={h.id}
                    type="button"
                    onClick={() => {
                      editor?.chain().focus().setTextSelection(h.pos + 1).scrollIntoView().run();
                    }}
                    style={{ paddingLeft: `${(h.level - 1) * 10 + 8}px` }}
                    className="block w-full truncate rounded-md py-1.5 pr-2 text-left text-xs text-[#374151] transition-colors hover:bg-[#F3F4F6] hover:text-[#111827]"
                  >
                    {h.text}
                  </button>
                ))}
              </nav>
            )}
          </aside>
        )}

        {/* Scrollable Desk Canvas */}
        <div className="min-w-0 overflow-x-auto rounded-xl border border-[#E4E7EC] bg-[#EEF1F5] px-4 py-6 sm:px-8">
          <div
            className="mx-auto transition-transform duration-150 origin-top"
            style={{
              width: `${pageWidthPx}px`,
              transform: zoom === 100 ? undefined : `scale(${zoom / 100})`,
              marginBottom:
                zoom > 100 ? `${Math.round(pageMinHeightPx * (zoom / 100 - 1))}px` : undefined,
            }}
          >
            {/* Horizontal Margin Ruler */}
            <div
              aria-hidden="true"
              className="relative mb-2 flex h-6 items-end overflow-hidden rounded-md border border-[#DCE1E8] bg-white font-mono text-[10px] text-[#6B7280] select-none"
            >
              {/* Shaded left & right margin zones */}
              <div
                className="absolute inset-y-0 left-0 bg-[#F3F4F6] border-r border-[#CBD5E1]"
                style={{ width: `${marginPx}px` }}
              />
              <div
                className="absolute inset-y-0 right-0 bg-[#F3F4F6] border-l border-[#CBD5E1]"
                style={{ width: `${marginPx}px` }}
              />
              {rulerTicks.map((inch) => (
                <div
                  key={inch}
                  className="absolute bottom-0 flex flex-col items-center"
                  style={{ left: `${inch * 96}px` }}
                >
                  <span className="leading-none mb-0.5 tabular-nums">{inch > 0 ? inch : ''}</span>
                  <span className="h-2 w-px bg-[#9CA3AF]" />
                </div>
              ))}
            </div>

            {/* Live Paper Sheet */}
            <div
              className="pf-docs-editor relative rounded-sm border border-[#D1D5DB] bg-white shadow-xs"
              style={{
                minHeight: `${pageMinHeightPx}px`,
                padding: `${marginPx}px`,
                ['--pf-line-height' as string]: String(pageSetup.lineHeight),
              }}
              onClick={() => {
                if (openMenu) setOpenMenu(null);
              }}
            >
              {pageSetup.headerText.trim() && (
                <div className="mb-4 border-b border-[#F3F4F6] pb-1.5 text-[11px] text-[#6B7280]">
                  {pageSetup.headerText}
                </div>
              )}

              <EditorContent editor={editor} />

              {(pageSetup.footerText.trim() || pageSetup.showPageNumbers) && (
                <div className="mt-8 flex items-center justify-between border-t border-[#F3F4F6] pt-2 text-[11px] text-[#6B7280]">
                  <span>{pageSetup.footerText}</span>
                  {pageSetup.showPageNumbers && (
                    <span className="font-mono tabular-nums">
                      Page 1 of {estimatedPages}
                    </span>
                  )}
                </div>
              )}
            </div>
          </div>
        </div>
      </div>

      {/* Quiet Bottom Metadata Strip */}
      <div className="flex flex-wrap items-center justify-between gap-2 px-1 text-xs text-[#6B7280]">
        <div className="flex flex-wrap items-center gap-2 font-mono tabular-nums">
          <span>
            {pageSetup.size === 'a4' ? 'A4' : 'US Letter'}{' '}
            {pageSetup.orientation === 'portrait' ? 'Portrait' : 'Landscape'}
          </span>
          <span aria-hidden="true">·</span>
          <span>{wordCount} words</span>
          <span aria-hidden="true">·</span>
          <span>{charCount} chars</span>
          <span aria-hidden="true">·</span>
          <span>~{estimatedPages} {estimatedPages === 1 ? 'page' : 'pages'}</span>
        </div>
        <button
          type="button"
          onClick={() => applyTemplate('blank')}
          className="text-xs font-medium text-[#4B5563] hover:text-[#111827]"
        >
          New Blank Sheet
        </button>
      </div>
    </div>
  );
}

function ToolbarBtn({
  children,
  title,
  active,
  disabled,
  onClick,
}: {
  children: React.ReactNode;
  title: string;
  active?: boolean;
  disabled?: boolean;
  onClick: () => void;
}) {
  return (
    <button
      type="button"
      title={title}
      aria-label={title}
      aria-pressed={active}
      disabled={disabled}
      onClick={onClick}
      className={`inline-flex h-7 w-7 items-center justify-center rounded-md transition-colors disabled:opacity-35 ${
        active
          ? 'bg-[#EFF6FF] text-[#1D4ED8]'
          : 'text-[#374151] hover:bg-[#F3F4F6] hover:text-[#111827]'
      }`}
    >
      {children}
    </button>
  );
}

function ToolbarDivider() {
  return <span aria-hidden="true" className="mx-0.5 h-5 w-px bg-[#E4E7EC]" />;
}

function SmallActionBtn({
  children,
  onClick,
}: {
  children: React.ReactNode;
  onClick: () => void;
}) {
  return (
    <button
      type="button"
      onClick={onClick}
      className="rounded-md border border-[#E4E7EC] bg-white px-2 py-1 text-xs font-medium text-[#374151] hover:bg-[#F7F8FA] whitespace-nowrap"
    >
      {children}
    </button>
  );
}
