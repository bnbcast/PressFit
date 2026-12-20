import type { ActiveNavSection } from '../types/pdf';

const preloaded = new Set<string>();

export function loadRemotionShowcaseModule() {
  return import('../components/RemotionShowcaseSection');
}

export function loadImageCompressorModule() {
  return import('../components/ImageCompressorView');
}

export function loadPdfEditorModule() {
  return import('../components/PdfEditorStudioView');
}

export function loadPdfToolsModule() {
  return import('../components/PdfToolsHubView');
}

export function loadBatchQueueModule() {
  return import('../components/BatchQueueView');
}

export function loadCompareInspectorModule() {
  return import('../components/CompareInspector');
}

export function loadGuideViewModule() {
  return import('../components/GuideView');
}

export function loadPdfEngineModule() {
  return import('./pdfEngine');
}

export function preloadSection(section: ActiveNavSection): void {
  if (preloaded.has(section)) return;
  preloaded.add(section);
  switch (section) {
    case 'product':
      void loadRemotionShowcaseModule();
      break;
    case 'editor':
      void loadPdfEditorModule();
      break;
    case 'tools':
      void loadPdfToolsModule();
      break;
    case 'workspace':
      void loadPdfEngineModule();
      void loadCompareInspectorModule();
      break;
    case 'images':
      void loadImageCompressorModule();
      break;
    case 'queue':
      void loadBatchQueueModule();
      break;
    case 'guide':
      void loadGuideViewModule();
      break;
  }
}

export function scheduleIdleSectionPreload(): () => void {
  if (typeof window === 'undefined') return () => {};

  let cancelled = false;
  const runPreloads = () => {
    if (!cancelled) {
      preloadSection('product');
    }
  };

  const win = window as Window & {
    requestIdleCallback?: (cb: () => void, opts?: { timeout: number }) => number;
    cancelIdleCallback?: (id: number) => void;
  };

  if (typeof win.requestIdleCallback === 'function') {
    const idleId = win.requestIdleCallback(runPreloads, { timeout: 600 });
    return () => {
      cancelled = true;
      win.cancelIdleCallback?.(idleId);
    };
  }

  const timerId = window.setTimeout(runPreloads, 200);
  return () => {
    cancelled = true;
    window.clearTimeout(timerId);
  };
}
