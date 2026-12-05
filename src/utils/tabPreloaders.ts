import type { ActiveNavSection } from '../types/pdf';

const preloaded = new Set<string>();

export function loadRemotionShowcaseModule() {
  return import('../components/RemotionShowcaseSection');
}

export function preloadSection(section: ActiveNavSection): void {
  if (section !== 'product') return;
  if (preloaded.has(section)) return;
  preloaded.add(section);
  void loadRemotionShowcaseModule();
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
