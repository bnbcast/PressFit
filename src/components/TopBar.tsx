import { Plus } from 'lucide-react';
import type { ActiveNavSection } from '../types/pdf';

interface TopBarProps {
  activeSection: ActiveNavSection;
  onSelectSection: (section: ActiveNavSection) => void;
  queueCount: number;
  onAddPdfClick: () => void;
}

const NAV_ITEMS: Array<{ id: ActiveNavSection; label: string }> = [
  { id: 'product', label: 'Product' },
  { id: 'workspace', label: 'Compress' },
  { id: 'editor', label: 'PDF Editor' },
  { id: 'tools', label: 'PDF Tools' },
  { id: 'presets', label: 'Presets' },
];

export function TopBar({
  activeSection,
  onSelectSection,
  queueCount,
  onAddPdfClick,
}: TopBarProps) {
  return (
    <header className="sticky top-0 z-30 border-b border-[#E4E7EC] bg-white/95 backdrop-blur-sm">
      <div className="mx-auto flex max-w-[1440px] items-center justify-between gap-4 px-4 py-3 sm:gap-8 sm:px-6 lg:px-8">
        {/* Zone 1: Single-element brand wordmark */}
        <a
          href="#product"
          onClick={(e) => {
            e.preventDefault();
            onSelectSection('product');
          }}
          className="font-display text-lg font-bold tracking-tight text-[#111827] whitespace-nowrap shrink-0 focus-visible:outline-2 focus-visible:outline-offset-4 focus-visible:outline-[#1D4ED8]"
        >
          PressFit
        </a>

        {/* Zone 2: Concise single-line navigation links */}
        <nav
          aria-label="Primary navigation"
          className="flex items-center gap-4 overflow-x-auto sm:gap-7 md:overflow-visible"
        >
          {NAV_ITEMS.map((item) => {
            const isActive =
              activeSection === item.id ||
              (item.id === 'workspace' && activeSection === 'queue');
            const label =
              item.id === 'workspace' && queueCount > 0
                ? `${item.label} (${queueCount})`
                : item.label;
            return (
              <button
                key={item.id}
                type="button"
                onClick={() => onSelectSection(item.id)}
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

        {/* Zone 3: Single primary action */}
        <div className="shrink-0">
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
