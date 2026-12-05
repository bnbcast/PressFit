import type { PdfQueueItem } from '../types/pdf';
import { calculateReductionPercent, formatBytes } from '../utils/formatters';

export type FilmId = 'launch-30s' | 'walkthrough-90s';

export interface VideoChapter {
  id: string;
  title: string;
  startFrame: number;
  durationInFrames: number;
  summary: string;
}

export interface VideoCaptionCue {
  startFrame: number;
  endFrame: number;
  text: string;
}

export interface RealPdfComparePair {
  title: string;
  pageCountLabel: string;
  originalSrc: string;
  compressedSrc: string;
  crispBwSrc?: string;
  originalSizeLabel: string;
  compressedSizeLabel: string;
  targetLabel: string;
  codecLabel: string;
  reductionLabel: string;
  colorModeLabel: string;
}

export type PressDocumentFitVideoProps = {
  showCaptions?: boolean;
  comparePair?: RealPdfComparePair;
};

export interface FilmCatalogEntry {
  id: FilmId;
  compositionId: string;
  label: string;
  durationLabel: string;
  durationInFrames: number;
  fps: number;
  tagline: string;
  defaultOutFile: string;
  publicVideoUrl: string;
  downloadFileName: string;
  chapters: VideoChapter[];
}

export const VIDEO_FPS = 30;
export const VIDEO_WIDTH = 1920;
export const VIDEO_HEIGHT = 1080;

export const LAUNCH_30S_FRAMES = 900; // 30s @ 30fps
export const WALKTHROUGH_90S_FRAMES = 2700; // 90s (1:30) @ 30fps

export const DEFAULT_COMPARE_PAIR: RealPdfComparePair = {
  title: 'FORMASI_CPNS_KEMENHAM_2026.pdf',
  pageCountLabel: '16 pages · A4',
  originalSrc: 'remotion-assets/real-cpns-before-p1.png',
  compressedSrc: 'remotion-assets/real-cpns-color-after-p1.png',
  crispBwSrc: 'remotion-assets/real-cpns-after-p1.png',
  originalSizeLabel: '4.80 MB',
  compressedSizeLabel: '181.0 KB',
  targetLabel: '≤ 200 KB',
  codecLabel: 'Color MRC + CCITT G4',
  reductionLabel: '96.2% smaller',
  colorModeLabel: 'Color / Crisp BW',
};

export const SECONDARY_VECTOR_COMPARE = {
  title: 'LKTBI-2024_Annual_Audit.pdf',
  pageCountLabel: '104 pages · Vector',
  previewSrc: 'remotion-assets/real-lktbi-color-p7.png',
  originalSizeLabel: '3.90 MB',
  optimizedSizeLabel: '912 KB base',
  reductionLabel: 'Deduplicated vector streams',
};

// 7 kinetic topics aligned to TransitionSeries scene start frames (12f overlap x 6 = 72f; 2772 - 72 = 2700f)
export const WALKTHROUGH_CHAPTERS: VideoChapter[] = [
  {
    id: 'topic-privacy',
    title: 'Zero-Upload Speed',
    startFrame: 0,
    durationInFrames: 288,
    summary: 'Browser-local compression with zero uploads.',
  },
  {
    id: 'topic-solver',
    title: 'KB Target Solver',
    startFrame: 288,
    durationInFrames: 438,
    summary: '21-step DPI binary search & 4 smart codecs.',
  },
  {
    id: 'topic-compare',
    title: 'Real PDF Proof',
    startFrame: 726,
    durationInFrames: 498,
    summary: '150% before/after loupe & multi-file ZIP batch.',
  },
  {
    id: 'topic-editor',
    title: 'PDF Editor Studio',
    startFrame: 1224,
    durationInFrames: 438,
    summary: 'Direct PDF edits, Rich Docs, Ctrl+Z/Y & history.',
  },
  {
    id: 'topic-tools',
    title: '7 PDF Tools',
    startFrame: 1662,
    durationInFrames: 408,
    summary: 'Merge, split, organize, watermark & metadata.',
  },
  {
    id: 'topic-files',
    title: 'Files & Fullscreen',
    startFrame: 2070,
    durationInFrames: 360,
    summary: 'Folders, timestamps, Restore Original & F11.',
  },
  {
    id: 'topic-results',
    title: 'Portal Results',
    startFrame: 2430,
    durationInFrames: 270,
    summary: 'Verified portal benchmarks ready in seconds.',
  },
];

export const FILM_CATALOG: FilmCatalogEntry[] = [
  {
    id: 'launch-30s',
    compositionId: 'PressDocumentFitLaunch30s',
    label: 'Launch Reel (0:30)',
    durationLabel: '0:30',
    durationInFrames: LAUNCH_30S_FRAMES,
    fps: VIDEO_FPS,
    tagline: 'Fast 30-second SaaS overview with real PDF before/after proof & soundtrack.',
    defaultOutFile: 'public/videos/pressdocumentfit-launch-30s.mp4',
    publicVideoUrl: '/videos/pressdocumentfit-launch-30s.mp4',
    downloadFileName: 'pressdocumentfit-launch-30s.mp4',
    chapters: [],
  },
  {
    id: 'walkthrough-90s',
    compositionId: 'PressDocumentFitWalkthrough90s',
    label: 'Full Walkthrough (1:30)',
    durationLabel: '1:30',
    durationInFrames: WALKTHROUGH_90S_FRAMES,
    fps: VIDEO_FPS,
    tagline: 'Fast, thorough 90-second product tour with real PDF zoom & original soundtrack.',
    defaultOutFile: 'public/videos/pressdocumentfit-walkthrough-90s.mp4',
    publicVideoUrl: '/videos/pressdocumentfit-walkthrough-90s.mp4',
    downloadFileName: 'pressdocumentfit-walkthrough-90s.mp4',
    chapters: WALKTHROUGH_CHAPTERS,
  },
];

export const LAUNCH_CAPTIONS: VideoCaptionCue[] = [
  {
    startFrame: 12,
    endFrame: 125,
    text: 'Strict 200 KB portal limits reject standard scanned PDFs immediately.',
  },
  {
    startFrame: 135,
    endFrame: 295,
    text: 'PressDocumentFit binary-searches exact PDF bytes to maximize clarity under your cap.',
  },
  {
    startFrame: 310,
    endFrame: 475,
    text: 'Real PDF comparison: sharp 6pt numerals, clean tables, and vibrant stamps under 200 KB.',
  },
  {
    startFrame: 490,
    endFrame: 645,
    text: 'Edit text directly on PDFs with Undo/Redo, commit history, plus Merge, Split, and Watermark tools.',
  },
  {
    startFrame: 660,
    endFrame: 775,
    text: 'Organize in local folders, track timestamps, and restore original files with zero server uploads.',
  },
  {
    startFrame: 785,
    endFrame: 890,
    text: 'PressDocumentFit — Exact PDF size, full document studio, 100% browser-local.',
  },
];

export const WALKTHROUGH_CAPTIONS: VideoCaptionCue[] = [
  {
    startFrame: 10,
    endFrame: 150,
    text: 'Strict portal limits reject heavy scans—PressDocumentFit hits your exact target size locally in the browser.',
  },
  {
    startFrame: 160,
    endFrame: 280,
    text: 'Zero cloud queues and zero server uploads—sensitive PDFs never leave your device.',
  },
  {
    startFrame: 295,
    endFrame: 485,
    text: 'Pick a KB or MB cap and the 21-step binary-search solver finds the sharpest readable DPI automatically.',
  },
  {
    startFrame: 495,
    endFrame: 715,
    text: 'Four adaptive engines—Auto Clarity, Color MRC, Auto Gray, and 1-Bit CCITT G4—optimize every page.',
  },
  {
    startFrame: 735,
    endFrame: 985,
    text: 'Sweep real before-and-after PDF pages with a live 150% zoom loupe—small tables and stamps stay crisp.',
  },
  {
    startFrame: 995,
    endFrame: 1215,
    text: 'Verify fine 6pt print side by side or compress multi-file submission packets into one clean ZIP.',
  },
  {
    startFrame: 1235,
    endFrame: 1455,
    text: 'Edit native PDF text directly, write Rich Docs from templates, or place vector signatures and stamps.',
  },
  {
    startFrame: 1465,
    endFrame: 1655,
    text: 'Undo and redo quickly with Ctrl+Z, Ctrl+X, and Ctrl+Y, and inspect any revision in Commit History.',
  },
  {
    startFrame: 1670,
    endFrame: 2060,
    text: 'Merge packets, split ranges, reorder pages, convert images, add watermarks, and strip hidden metadata.',
  },
  {
    startFrame: 2080,
    endFrame: 2420,
    text: 'Stay organized with custom folders, edit timestamps, one-click Restore Original safety, and F11 Fullscreen.',
  },
  {
    startFrame: 2440,
    endFrame: 2688,
    text: 'Proven portal results from 4.80 MB down to 181.0 KB—compress, edit, and export cleanly in seconds.',
  },
];

export function getActiveChapterForFrame(frame: number): VideoChapter {
  const clamped = Math.max(0, frame);
  for (let i = WALKTHROUGH_CHAPTERS.length - 1; i >= 0; i -= 1) {
    if (clamped >= WALKTHROUGH_CHAPTERS[i].startFrame) {
      return WALKTHROUGH_CHAPTERS[i];
    }
  }
  return WALKTHROUGH_CHAPTERS[0];
}

export function getCaptionForFrame(
  cues: VideoCaptionCue[],
  frame: number,
  showCaptions: boolean
): string | null {
  if (!showCaptions) return null;
  for (const cue of cues) {
    if (frame >= cue.startFrame && frame <= cue.endFrame) {
      return cue.text;
    }
  }
  return null;
}

export function formatTimecode(frame: number, fps: number = VIDEO_FPS): string {
  const safeSeconds = Math.max(0, Math.floor(frame / Math.max(1, fps)));
  const mins = Math.floor(safeSeconds / 60);
  const secs = safeSeconds % 60;
  return `${String(mins).padStart(2, '0')}:${String(secs).padStart(2, '0')}`;
}

export function buildRealComparePairFromQueueItem(
  item: PdfQueueItem | null | undefined
): RealPdfComparePair | null {
  if (
    !item ||
    !item.result ||
    item.originalPageDataUrls.length === 0 ||
    item.result.compressedPageDataUrls.length === 0
  ) {
    return null;
  }
  const reduction = calculateReductionPercent(item.originalSize, item.result.byteLength);
  const reductionLabel =
    reduction > 0 ? `${reduction.toFixed(1)}% smaller` : 'Optimized output';

  return {
    title: item.name,
    pageCountLabel: `${item.pageCount} ${item.pageCount === 1 ? 'page' : 'pages'} · ${item.hasNativeText ? 'Vector + Text' : 'Scanned'}`,
    originalSrc: item.originalPageDataUrls[0],
    compressedSrc: item.result.compressedPageDataUrls[0],
    originalSizeLabel: formatBytes(item.originalSize),
    compressedSizeLabel: formatBytes(item.result.byteLength),
    targetLabel: `≤ ${formatBytes(item.result.targetBytes)}`,
    codecLabel: item.result.codecLabel,
    reductionLabel,
    colorModeLabel: item.result.colorMode.toUpperCase(),
  };
}
