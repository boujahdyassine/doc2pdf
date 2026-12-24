import { DownloadMenu } from './DownloadMenu';
import type { DocumentAssets, StyleProfile } from '../core/documentModel';

export type WorkspaceTab = 'photos' | 'editor' | 'compare' | 'settings';

interface TopBarProps {
  activeTab: WorkspaceTab;
  onSelectTab: (tab: WorkspaceTab) => void;
  hasContent: boolean;
  documentTitle: string;
  source: string;
  styleProfile: StyleProfile;
  assets?: DocumentAssets;
  applyStyleExample?: boolean;
  autoFitOnePage?: boolean;
  embedCrops?: boolean;
  warningsCount: number;
  photoCount: number;
  onDownloadError: (msg: string) => void;
  onPrint: () => void;
}

export function TopBar({
  activeTab,
  onSelectTab,
  hasContent,
  documentTitle,
  source,
  styleProfile,
  assets,
  applyStyleExample = false,
  autoFitOnePage = true,
  embedCrops = true,
  warningsCount,
  photoCount,
  onDownloadError,
  onPrint,
}: TopBarProps) {
  const navItems: Array<{ id: WorkspaceTab; label: string; count?: number }> = [
    { id: 'photos', label: 'Photos', count: photoCount > 0 ? photoCount : undefined },
    { id: 'editor', label: 'Editor', count: warningsCount > 0 ? warningsCount : undefined },
    { id: 'compare', label: 'Compare' },
    { id: 'settings', label: 'Settings' },
  ];

  return (
    <header className="no-print sticky top-0 z-30 h-14 w-full border-b border-stone-200 dark:border-zinc-800 bg-white/95 dark:bg-zinc-950/95 backdrop-blur-sm">
      <div className="mx-auto flex h-full max-w-[1600px] items-center justify-between gap-4 px-4 sm:gap-8 sm:px-6">
        {/* Zone 1: Single clean wordmark */}
        <button
          type="button"
          onClick={() => onSelectTab('photos')}
          className="text-lg font-bold tracking-tight text-stone-900 dark:text-stone-100 whitespace-nowrap shrink-0 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#283668] rounded-sm"
        >
          FolioMath
        </button>

        {/* Zone 2: Clean single-line text nav links (desktop) */}
        <nav
          aria-label="Workspace navigation"
          className="hidden md:flex items-center gap-6 text-sm font-medium"
        >
          {navItems.map((item) => {
            const isActive = activeTab === item.id;
            return (
              <button
                key={item.id}
                type="button"
                aria-current={isActive ? 'page' : undefined}
                onClick={() => onSelectTab(item.id)}
                className={`relative py-4 whitespace-nowrap shrink-0 transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#283668] ${
                  isActive
                    ? 'text-[#283668] dark:text-[#8ea2ea]'
                    : 'text-stone-600 hover:text-stone-900 dark:text-stone-400 dark:hover:text-stone-100'
                }`}
              >
                <span>{item.label}</span>
                {typeof item.count === 'number' && (
                  <span className="ml-1.5 text-xs tabular-nums opacity-70">
                    ({item.count})
                  </span>
                )}
                {isActive && (
                  <span
                    aria-hidden="true"
                    className="absolute inset-x-0 bottom-0 h-[2px] bg-[#283668] dark:bg-[#8ea2ea]"
                  />
                )}
              </button>
            );
          })}
        </nav>

        {/* Zone 3: Single primary action */}
        <div className="flex items-center shrink-0">
          <DownloadMenu
            disabled={!hasContent}
            documentTitle={documentTitle}
            source={source}
            styleProfile={styleProfile}
            assets={assets}
            applyStyleExample={applyStyleExample}
            autoFitOnePage={autoFitOnePage}
            embedCrops={embedCrops}
            onError={onDownloadError}
            onPrint={onPrint}
          />
        </div>
      </div>
    </header>
  );
}
