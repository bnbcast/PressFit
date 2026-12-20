import { useEffect, useRef } from 'react';
import { Maximize2, Minimize2, Plus } from 'lucide-react';
import type { ActiveNavSection } from '../types/pdf';
import { preloadSection } from '../utils/tabPreloaders';
import { BrandMark } from './BrandMark';

interface TopBarProps {
  activeSection: ActiveNavSection;
  onSelectSection: (section: ActiveNavSection) => void;
  queueCount: number;
  onAddPdfClick: () => void;
  isFullscreen: boolean;
  onToggleFullscreen: () => void;
}

const NAV_ITEMS: Array<{ id: ActiveNavSection; label: string; mobileLabel: string }> = [
  { id: 'product', label: 'Product', mobileLabel: 'Home' },
  { id: 'workspace', label: 'Compress', mobileLabel: 'PDF' },
  { id: 'images', label: 'Images', mobileLabel: 'Images' },
  { id: 'editor', label: 'PDF Editor', mobileLabel: 'Editor' },
  { id: 'tools', label: 'PDF Tools', mobileLabel: 'Tools' },
  { id: 'queue', label: 'Files', mobileLabel: 'Files' },
];

export function TopBar({
  activeSection,
  onSelectSection,
  queueCount,
  onAddPdfClick,
  isFullscreen,
  onToggleFullscreen,
}: TopBarProps) {
  const headerRef = useRef<HTMLElement | null>(null);

  useEffect(() => {
    const el = headerRef.current;
    if (!el) return;
    const syncHeight = () => {
      const h = Math.round(el.getBoundingClientRect().height);
      if (h > 0) {
        document.documentElement.style.setProperty('--app-header-h', `${h}px`);
      }
    };
    syncHeight();
    if (typeof ResizeObserver === 'undefined') return;
    const ro = new ResizeObserver(syncHeight);
    ro.observe(el);
    return () => ro.disconnect();
  }, []);

  return (
    <header ref={headerRef} className="mac-glass sticky top-0 z-30 border-b border-black/[0.08]">
      <div
        className={`mx-auto flex flex-col gap-2 px-3 py-2 sm:px-6 md:flex-row md:items-center md:justify-between md:gap-2.5 md:px-4 md:py-2.5 lg:gap-4 lg:px-8 ${
          isFullscreen ? 'max-w-none' : 'max-w-[1440px]'
        }`}
      >
        {/* Row 1 (Mobile) / Left+Right (Desktop): Brand + Actions */}
        <div className="flex items-center justify-between gap-2 md:contents">
          {/* Zone 1: Brand lockup */}
          <a
            href="#product"
            onClick={(e) => {
              e.preventDefault();
              onSelectSection('product');
            }}
            className="inline-flex items-center gap-2 font-display text-[15px] font-bold tracking-tight text-[#111827] whitespace-nowrap shrink-0 sm:gap-2.5 sm:text-base lg:text-lg focus-visible:outline-2 focus-visible:outline-offset-4 focus-visible:outline-[#1D4ED8]"
          >
            <BrandMark className="h-5 w-5 shrink-0 sm:h-6 sm:w-6" />
            <span>PressDocumentFit</span>
          </a>

          {/* Zone 3: Workspace fullscreen toggle (desktop lg+) + primary Add PDF action */}
          <div className="flex items-center gap-2 shrink-0 md:order-3">
            <button
              type="button"
              onClick={onToggleFullscreen}
              data-testid="app-fullscreen-btn"
              aria-pressed={isFullscreen}
              title={isFullscreen ? 'Exit fullscreen (F11)' : 'Fullscreen workspace (F11)'}
              className={`hidden lg:inline-flex min-h-[36px] items-center gap-1.5 rounded-xl border px-3 py-1.5 text-xs font-medium transition-all duration-150 active:scale-[0.98] whitespace-nowrap shrink-0 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#1D4ED8] ${
                isFullscreen
                  ? 'border-[#1D4ED8]/30 bg-[#EFF6FF] text-[#1D4ED8] shadow-xs'
                  : 'border-black/[0.08] bg-white/90 text-[#374151] shadow-[0_1px_2px_rgba(0,0,0,0.03)] hover:bg-white hover:text-[#111827]'
              }`}
            >
              {isFullscreen ? (
                <Minimize2 className="h-3.5 w-3.5" aria-hidden="true" />
              ) : (
                <Maximize2 className="h-3.5 w-3.5" aria-hidden="true" />
              )}
              <span>{isFullscreen ? 'Exit Fullscreen' : 'Fullscreen'}</span>
            </button>
            <button
              type="button"
              onClick={onAddPdfClick}
              className="inline-flex min-h-[34px] items-center gap-1 rounded-xl bg-[#1D4ED8] px-3 py-1.5 text-xs font-semibold text-white shadow-[0_1px_2px_rgba(29,78,216,0.28),inset_0_1px_0_rgba(255,255,255,0.18)] transition-all duration-150 hover:bg-[#1E40AF] active:scale-[0.98] active:bg-[#1E3A8A] whitespace-nowrap shrink-0 sm:min-h-[36px] sm:gap-1.5 sm:px-3.5 lg:px-4 lg:text-[13px] focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#1D4ED8]"
            >
              <Plus className="h-3.5 w-3.5 sm:h-4 sm:w-4" aria-hidden="true" />
              <span>Add PDF</span>
            </button>
          </div>
        </div>

        {/* Zone 2: macOS Segmented Control Navigation (fits 100% from 320px through 1440px+ with zero clipping) */}
        <nav
          aria-label="Primary navigation"
          className="mac-segmented grid w-full grid-cols-6 items-center gap-0.5 rounded-xl p-0.5 sm:gap-1 sm:p-1 md:order-2 md:flex md:w-auto"
        >
          {NAV_ITEMS.map((item) => {
            const isActive = activeSection === item.id;
            const desktopLabel =
              item.id === 'queue' && queueCount > 0
                ? `${item.label} (${queueCount})`
                : item.label;
            return (
              <button
                key={item.id}
                type="button"
                onClick={() => onSelectSection(item.id)}
                onMouseEnter={() => preloadSection(item.id)}
                onFocus={() => preloadSection(item.id)}
                onPointerDown={() => preloadSection(item.id)}
                aria-current={isActive ? 'page' : undefined}
                className={`inline-flex min-h-[30px] items-center justify-center gap-1 rounded-lg px-1 py-1 text-center text-[11px] font-medium transition-all duration-150 active:scale-[0.98] whitespace-nowrap sm:min-h-[32px] sm:px-2.5 sm:text-xs lg:px-3.5 lg:text-[13px] focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#1D4ED8] ${
                  isActive
                    ? 'mac-segmented-pill-active font-semibold'
                    : 'text-[#4B5563] hover:text-[#111827]'
                }`}
              >
                <span className="lg:hidden">
                  {item.mobileLabel}
                  {item.id === 'queue' && queueCount > 0 && (
                    <span className="ml-0.5 font-mono text-[10px] text-[#1D4ED8]">
                      {queueCount}
                    </span>
                  )}
                </span>
                <span className="hidden lg:inline">{desktopLabel}</span>
              </button>
            );
          })}
        </nav>
      </div>
    </header>
  );
}
