export type SizeUnit = 'KB' | 'MB';

export type ScanColorMode = 'auto' | 'color' | 'grayscale' | 'crisp-bw';

export type CompressionPriority = 'balanced' | 'sharp-text' | 'smooth-photos';

export type OutputCodec =
  | 'vector-preserved'
  | 'symbol-font-1bit'
  | 'ccitt-g4-1bit'
  | 'flate-2bit-gray'
  | 'indexed-16-color'
  | 'indexed-32-color'
  | 'indexed-64-color'
  | 'indexed-128-color'
  | 'mrc-color'
  | 'hybrid-smart'
  | 'sharpened-jpeg'
  | 'original-lossless';

export type InspectorMode = 'split' | 'side-by-side' | 'output';

export type ActiveNavSection =
  | 'product'
  | 'workspace'
  | 'images'
  | 'editor'
  | 'tools'
  | 'queue'
  | 'guide';

export type PdfToolId =
  | 'merge'
  | 'split'
  | 'organize'
  | 'images-to-pdf'
  | 'pdf-to-images'
  | 'watermark'
  | 'metadata';

export type CompressionStage = 'inspect' | 'render' | 'solve' | 'finalize';

export interface CompressionProgressState {
  stage: CompressionStage;
  ratio: number;
  message: string;
  passCount?: number;
  bestFitBytes?: number;
  currentDpi?: number;
  startedAt: number;
}

export interface CompressionSettings {
  targetValue: string;
  targetUnit: SizeUnit;
  colorMode: ScanColorMode;
  priority: CompressionPriority;
}

export interface SolverPassLog {
  pass: number;
  dpi: number;
  quality: number;
  bytes: number;
  fits: boolean;
  codecLabel?: string;
}

export interface PageDimensions {
  widthPt: number;
  heightPt: number;
}

export interface CompressedResult {
  pdfBytes: Uint8Array;
  byteLength: number;
  targetBytes: number;
  hitTarget: boolean;
  dpi: number;
  quality: number;
  colorMode: ScanColorMode;
  priority: CompressionPriority;
  codec: OutputCodec;
  codecLabel: string;
  outputPixels?: { width: number; height: number };
  passes: SolverPassLog[];
  durationMs: number;
  compressedPageDataUrls: string[];
  note?: string;
}

export type QueueItemStatus = 'ready' | 'compressing' | 'done' | 'error';

export type SessionRetention = 'off' | '1d' | '1w';

export interface WorkspaceFolder {
  id: string;
  name: string;
  createdAt: number;
  updatedAt?: number;
}

export interface PdfQueueItem {
  id: string;
  name: string;
  originalBytes: Uint8Array;
  originalSize: number;
  pageCount: number;
  hasNativeText: boolean;
  pageDimensions: PageDimensions[];
  originalPageDataUrls: string[];
  status: QueueItemStatus;
  folderId?: string | null;
  addedAt?: number;
  lastModifiedAt?: number;
  lastEditedAt?: number;
  lastCompressedAt?: number;
  lastActionLabel?: string;
  fileKey?: string;
  progressMessage?: string;
  progressRatio?: number;
  progressState?: CompressionProgressState;
  errorMessage?: string;
  result?: CompressedResult;
}

export interface PortalPreset {
  id: string;
  title: string;
  organizationContext: string;
  targetValue: string;
  targetUnit: SizeUnit;
  colorMode: ScanColorMode;
  priority: CompressionPriority;
  description: string;
}
