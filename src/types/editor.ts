export type PdfEditorMode = 'docs' | 'pdf-canvas';

export type PageSizeId = 'a4' | 'letter';
export type PageOrientation = 'portrait' | 'landscape';
export type MarginPreset = 'narrow' | 'standard' | 'wide';
export type PdfFontFamily = 'helvetica' | 'times' | 'courier';
export type PdfTextAlign = 'left' | 'center' | 'right' | 'justify';
export type EditorShapeKind = 'rect' | 'circle' | 'line' | 'arrow' | 'check' | 'cross' | 'star';

export interface PageSetupConfig {
  size: PageSizeId;
  orientation: PageOrientation;
  margin: MarginPreset;
  lineHeight: number;
  headerText: string;
  footerText: string;
  showPageNumbers: boolean;
}

export interface TiptapMark {
  type: string;
  attrs?: Record<string, unknown>;
}

export interface TiptapJsonNode {
  type: string;
  attrs?: Record<string, unknown>;
  content?: TiptapJsonNode[];
  marks?: TiptapMark[];
  text?: string;
}

export interface DetectedPdfTextRun {
  id: string;
  pageIndex: number;
  xPt: number;
  yPt: number;
  widthPt: number;
  heightPt: number;
  text: string;
  fontSizePt: number;
  fontFamily: PdfFontFamily;
  bold?: boolean;
  italic?: boolean;
  color?: string;
  backgroundColor?: string;
  detectedFontName?: string;
  loadedFontFaceName?: string;
  scaleX?: number;
  baselineYPt?: number;
  naturalWidthPt?: number;
}

export interface DetectedPdfMediaItem {
  id: string;
  pageIndex: number;
  xPt: number;
  yPt: number;
  widthPt: number;
  heightPt: number;
  previewDataUrl: string;
  maskColor: string;
  kind: 'image' | 'graphic';
}

export interface ReplaceTextAnnotation {
  id: string;
  type: 'replace-text';
  pageIndex: number;
  originalRunId?: string;
  maskXPt: number;
  maskYPt: number;
  maskWidthPt: number;
  maskHeightPt: number;
  maskColor: string;
  xPt: number;
  yPt: number;
  widthPt: number;
  text: string;
  fontSizePt: number;
  fontFamily: PdfFontFamily;
  detectedFontName?: string;
  loadedFontFaceName?: string;
  letterSpacingEm?: number;
  scaleX?: number;
  fallbackFontSizePt?: number;
  fallbackScaleX?: number;
  fallbackLetterSpacingEm?: number;
  bold: boolean;
  italic: boolean;
  underline: boolean;
  strike?: boolean;
  align?: 'left' | 'center' | 'right';
  color: string;
}

export interface AddTextAnnotation {
  id: string;
  type: 'add-text';
  pageIndex: number;
  xPt: number;
  yPt: number;
  widthPt: number;
  text: string;
  fontSizePt: number;
  fontFamily: PdfFontFamily;
  detectedFontName?: string;
  loadedFontFaceName?: string;
  letterSpacingEm?: number;
  scaleX?: number;
  fallbackFontSizePt?: number;
  fallbackScaleX?: number;
  fallbackLetterSpacingEm?: number;
  bold: boolean;
  italic: boolean;
  underline: boolean;
  strike?: boolean;
  color: string;
  backgroundColor: string | null;
  align: 'left' | 'center' | 'right';
}

export interface WhiteoutAnnotation {
  id: string;
  type: 'whiteout';
  pageIndex: number;
  xPt: number;
  yPt: number;
  widthPt: number;
  heightPt: number;
  fillColor: string;
}

export interface HighlightAnnotation {
  id: string;
  type: 'highlight';
  pageIndex: number;
  xPt: number;
  yPt: number;
  widthPt: number;
  heightPt: number;
  color: string;
  opacity: number;
}

export interface ImageAnnotation {
  id: string;
  type: 'image';
  pageIndex: number;
  xPt: number;
  yPt: number;
  widthPt: number;
  heightPt: number;
  /** Data URL (PNG or JPEG) of the placed/lifted image */
  src: string;
  opacity: number;
  label?: string;
  /** Optional link to an original detected PDF image/graphic or lifted scan area */
  originalMediaId?: string;
  maskXPt?: number;
  maskYPt?: number;
  maskWidthPt?: number;
  maskHeightPt?: number;
  maskColor?: string;
  /** When true, erases the original media region without drawing a replacement image */
  deleted?: boolean;
}

export interface ShapeAnnotation {
  id: string;
  type: 'shape';
  pageIndex: number;
  kind: EditorShapeKind;
  xPt: number;
  yPt: number;
  widthPt: number;
  heightPt: number;
  strokeColor: string;
  fillColor: string | null;
  strokeWidth: number;
  opacity: number;
}

export type PdfPageAnnotation =
  | ReplaceTextAnnotation
  | AddTextAnnotation
  | WhiteoutAnnotation
  | HighlightAnnotation
  | ImageAnnotation
  | ShapeAnnotation;

export interface LoadedEditablePdfPage {
  pageIndex: number;
  widthPt: number;
  heightPt: number;
  previewDataUrl: string;
  thumbnailDataUrl: string;
  detectedRuns: DetectedPdfTextRun[];
  detectedMedia: DetectedPdfMediaItem[];
  isRasterPage?: boolean;
}

export interface LoadedEditablePdf {
  filename: string;
  bytes: Uint8Array;
  pageCount: number;
  pages: LoadedEditablePdfPage[];
  sourceKind?: 'pdf' | 'image';
}

export interface PdfSearchMatch {
  id: string;
  pageIndex: number;
  source: 'native-run' | 'annotation';
  targetId: string;
  previewText: string;
  count: number;
}

export interface PdfDetailedSearchMatch {
  id: string;
  pageIndex: number;
  source: 'native-run' | 'annotation';
  targetId: string;
  occurrenceIndex: number;
  charStart: number;
  charEnd: number;
  fullText: string;
  matchText: string;
  xPt: number;
  yPt: number;
  widthPt: number;
  heightPt: number;
  highlightXPt: number;
  highlightYPt: number;
  highlightWidthPt: number;
  highlightHeightPt: number;
}

export interface FileHistoryCommitStats {
  added: number;
  modified: number;
  removed: number;
  totalEdits: number;
}

export interface FileHistoryCommit {
  id: string;
  parentId: string | null;
  message: string;
  timestamp: number;
  annotations: PdfPageAnnotation[];
  activePageIndex: number;
  isAuto?: boolean;
  stats: FileHistoryCommitStats;
}

export interface FileEditHistoryRecord {
  fileKey: string;
  filename: string;
  headCommitId: string | null;
  commits: FileHistoryCommit[];
  updatedAt: number;
}

