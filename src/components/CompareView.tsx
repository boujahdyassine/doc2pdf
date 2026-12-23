import { useEffect, useState } from 'react';
import { ChevronLeft, ChevronRight, ImageOff, RotateCw } from 'lucide-react';
import type { DocumentAssets, PageSource, StyleProfile } from '../core/documentModel';
import { DocumentPreview } from './DocumentPreview';

interface CompareViewProps {
  pages: PageSource[];
  selectedPageId: string | null;
  onSelectPageId: (id: string) => void;
  onRotatePage: (id: string, delta: -90 | 90) => void;
  combinedSource: string;
  styleProfile: StyleProfile;
  assets?: DocumentAssets;
  onLoadDemo: () => void;
}

export function CompareView({
  pages,
  selectedPageId,
  onSelectPageId,
  onRotatePage,
  combinedSource,
  styleProfile,
  assets,
  onLoadDemo,
}: CompareViewProps) {
  const [mobilePane, setMobilePane] = useState<'photo' | 'pdf'>('photo');
  const currentIndex = Math.max(
    0,
    pages.findIndex((p) => p.id === selectedPageId)
  );
  const activePage = pages[currentIndex] || null;

  useEffect(() => {
    if (!selectedPageId && pages.length > 0) {
      onSelectPageId(pages[0].id);
    }
  }, [pages, selectedPageId, onSelectPageId]);

  const previewSource = activePage?.latex?.trim()
    ? activePage.latex
    : combinedSource;

  return (
    <div className="flex h-full flex-col">
      {/* Mobile pane toggle */}
      <div className="flex lg:hidden items-center gap-1 border-b border-stone-200 dark:border-zinc-800 bg-white dark:bg-zinc-950 p-2">
        <button
          type="button"
          onClick={() => setMobilePane('photo')}
          className={`flex-1 rounded py-1.5 text-xs font-medium ${
            mobilePane === 'photo'
              ? 'bg-[#283668] text-white dark:bg-[#3b52a0]'
              : 'text-stone-600 dark:text-stone-300'
          }`}
        >
          Original photo
        </button>
        <button
          type="button"
          onClick={() => setMobilePane('pdf')}
          className={`flex-1 rounded py-1.5 text-xs font-medium ${
            mobilePane === 'pdf'
              ? 'bg-[#283668] text-white dark:bg-[#3b52a0]'
              : 'text-stone-600 dark:text-stone-300'
          }`}
        >
          Typeset output
        </button>
      </div>

      <div className="grid flex-1 min-h-0 grid-cols-1 lg:grid-cols-2">
        {/* Left: Original Photo */}
        <section
          className={`flex flex-col border-r border-stone-200 dark:border-zinc-800 bg-stone-100 dark:bg-zinc-900 min-h-0 ${
            mobilePane === 'pdf' ? 'hidden lg:flex' : 'flex'
          }`}
        >
          <div className="flex items-center justify-between gap-2 border-b border-stone-200 dark:border-zinc-800 bg-white dark:bg-zinc-950 px-4 py-2 text-xs">
            <div className="flex items-center gap-2 min-w-0">
              <span className="font-medium text-stone-900 dark:text-stone-100 shrink-0">
                Original Photo
              </span>
              {activePage && (
                <span className="truncate text-stone-500 dark:text-stone-400">
                  {activePage.fileName}
                </span>
              )}
            </div>

            {pages.length > 0 && activePage && (
              <div className="flex items-center gap-1 shrink-0">
                <button
                  type="button"
                  onClick={() => onRotatePage(activePage.id, 90)}
                  aria-label="Rotate original photo clockwise"
                  className="inline-flex h-7 w-7 items-center justify-center rounded border border-stone-200 dark:border-zinc-700 text-stone-600 dark:text-stone-300 hover:bg-stone-100 dark:hover:bg-zinc-800"
                >
                  <RotateCw className="h-3.5 w-3.5" aria-hidden="true" />
                </button>
                <button
                  type="button"
                  disabled={currentIndex === 0}
                  onClick={() => onSelectPageId(pages[currentIndex - 1].id)}
                  aria-label="Previous photo"
                  className="inline-flex h-7 w-7 items-center justify-center rounded border border-stone-200 dark:border-zinc-700 text-stone-600 dark:text-stone-300 hover:bg-stone-100 dark:hover:bg-zinc-800 disabled:opacity-35"
                >
                  <ChevronLeft className="h-3.5 w-3.5" aria-hidden="true" />
                </button>
                <span className="px-1.5 tabular-nums text-stone-600 dark:text-stone-400">
                  {currentIndex + 1} / {pages.length}
                </span>
                <button
                  type="button"
                  disabled={currentIndex >= pages.length - 1}
                  onClick={() => onSelectPageId(pages[currentIndex + 1].id)}
                  aria-label="Next photo"
                  className="inline-flex h-7 w-7 items-center justify-center rounded border border-stone-200 dark:border-zinc-700 text-stone-600 dark:text-stone-300 hover:bg-stone-100 dark:hover:bg-zinc-800 disabled:opacity-35"
                >
                  <ChevronRight className="h-3.5 w-3.5" aria-hidden="true" />
                </button>
              </div>
            )}
          </div>

          <div className="thin-scroll flex-1 overflow-auto p-4 flex items-center justify-center">
            {activePage ? (
              <img
                src={activePage.previewUrl}
                alt={`Original uploaded photo: ${activePage.fileName}`}
                referrerPolicy="no-referrer"
                style={{ transform: `rotate(${activePage.rotation}deg)` }}
                className="max-h-full max-w-full rounded border border-stone-300 dark:border-zinc-700 object-contain shadow-sm transition-transform duration-200"
              />
            ) : (
              <div className="max-w-xs text-center">
                <ImageOff
                  className="mx-auto h-7 w-7 text-stone-400 dark:text-zinc-600"
                  aria-hidden="true"
                />
                <p className="mt-2 text-sm font-medium text-stone-700 dark:text-stone-300">
                  No original photo uploaded yet
                </p>
                <p className="mt-1 text-xs text-stone-500 dark:text-stone-400">
                  Upload photos in the Photos tab to inspect them side by side with the typeset document.
                </p>
              </div>
            )}
          </div>
        </section>

        {/* Right: Typeset Output */}
        <section
          className={`flex flex-col min-h-0 ${
            mobilePane === 'photo' ? 'hidden lg:flex' : 'flex'
          }`}
        >
          <DocumentPreview
            source={previewSource}
            styleProfile={styleProfile}
            assets={assets}
            onLoadDemo={onLoadDemo}
          />
        </section>
      </div>
    </div>
  );
}
