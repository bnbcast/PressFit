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

const NAV_ITEMS: Array<{ id: ActiveNavSection; label: string }> = [
  { id: 'product', label: 'Product' },
  { id: 'workspace', label: 'Compress' },
  { id: 'editor', label: 'PDF Editor' },
  { id: 'tools', label: 'PDF Tools' },
  { id: 'queue', label: 'Files' },
];

export function TopBar({
  activeSection,
  onSelectSection,
  queueCount,
  onAddPdfClick,
  isFullscreen,
  onToggleFullscreen,
}: TopBarProps) {
  return (
    <header className="sticky top-0 z-30 border-b border-[#E4E7EC] bg-white/95 backdrop-blur-sm">
      <div
        className={`mx-auto flex items-center justify-between gap-4 px-4 py-3 sm:gap-8 sm:px-6 lg:px-8 ${
          isFullscreen ? 'max-w-none' : 'max-w-[1440px]'
        }`}
      >
        {/* Zone 1: Brand lockup */}
        <a
          href="#product"
          onClick={(e) => {
            e.preventDefault();
            onSelectSection('product');
          }}
          className="inline-flex items-center gap-2.5 font-display text-lg font-bold tracking-tight text-[#111827] whitespace-nowrap shrink-0 focus-visible:outline-2 focus-visible:outline-offset-4 focus-visible:outline-[#1D4ED8]"
        >
          <BrandMark className="h-6 w-6 shrink-0" />
          <span>PressDocumentFit</span>
        </a>

        {/* Zone 2: Concise single-line navigation links */}
        <nav
          aria-label="Primary navigation"
          className="flex items-center gap-4 overflow-x-auto sm:gap-7 md:overflow-visible"
        >
          {NAV_ITEMS.map((item) => {
            const isActive = activeSection === item.id;
            const label =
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
                className={`border-b-2 py-1.5 text-sm font-medium transition-colors duration-150 whitespace-nowrap shrink-0 focus-visible:outline-2 focus-visible:outline-offset-4 focus-visible:outline-[#1D4ED8] ${
                  isActive
                    ? 'border-[#1D4ED8] text-[#111827]'
                    : 'border-transparent text-[#6B7280] hover:text-[#111827]'
                }`}
              >
                {label}
              </button>
            );
          })}
        </nav>

        {/* Zone 3: Workspace fullscreen toggle + primary Add PDF action */}
        <div className="flex items-center gap-2 shrink-0">
          <button
            type="button"
            onClick={onToggleFullscreen}
            data-testid="app-fullscreen-btn"
            aria-pressed={isFullscreen}
            title={isFullscreen ? 'Exit fullscreen (F11)' : 'Fullscreen workspace (F11)'}
            className={`inline-flex min-h-[40px] items-center gap-1.5 rounded-lg border px-3 py-2 text-xs font-medium transition-colors duration-150 whitespace-nowrap shrink-0 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#1D4ED8] ${
              isFullscreen
                ? 'border-[#1D4ED8] bg-[#EFF6FF] text-[#1D4ED8]'
                : 'border-[#E4E7EC] bg-white text-[#374151] hover:bg-[#F7F8FA] hover:text-[#111827]'
            }`}
          >
            {isFullscreen ? (
              <Minimize2 className="h-4 w-4" aria-hidden="true" />
            ) : (
              <Maximize2 className="h-4 w-4" aria-hidden="true" />
            )}
            <span className="hidden sm:inline">
              {isFullscreen ? 'Exit Fullscreen' : 'Fullscreen'}
            </span>
          </button>
          <button
            type="button"
            onClick={onAddPdfClick}
            className="inline-flex min-h-[40px] items-center gap-1.5 rounded-lg bg-[#1D4ED8] px-4 py-2 text-sm font-medium text-white transition-colors duration-150 hover:bg-[#1E40AF] active:bg-[#1E3A8A] whitespace-nowrap shrink-0 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#1D4ED8]"
          >
            <Plus className="h-4 w-4" aria-hidden="true" />
            <span>Add PDF</span>
          </button>
        </div>
      </div>
    </header>
  );
}
