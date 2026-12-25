import { useCallback, useEffect, useRef, useState } from 'react';
import {
  ChevronLeft,
  ChevronRight,
  Crop,
  ImageOff,
  Link2,
  Link2Off,
  RotateCw,
  Search,
  X,
} from 'lucide-react';
import type { DocumentAssets, PageSource, StyleProfile } from '../core/documentModel';
import { parsePageSections } from '../core/structuredLayout';
import { DocumentPreview } from './DocumentPreview';

interface CompareViewProps {
  pages: PageSource[];
  selectedPageId: string | null;
  onSelectPageId: (id: string) => void;
  onRotatePage: (id: string, delta: -90 | 90) => void;
  onAdjustCrops?: (id: string) => void;
  combinedSource: string;
  styleProfile: StyleProfile;
  assets?: DocumentAssets;
  defaultPreviewZoom?: number;
  applyStyleExample?: boolean;
  autoFitOnePage?: boolean;
  magnifierSize?: number;
  magnifierZoom?: number;
  onLoadDemo: () => void;
}

interface LensCoords {
  /** Normalized 0..1 coordinates inside source pane */
  nx: number;
  ny: number;
  /** Client cursor position (where the hovering lens sits on screen) */
  clientX: number;
  clientY: number;
  /** Which side triggered the lens */
  side: 'photo' | 'preview';
}

export function CompareView({
  pages,
  selectedPageId,
  onSelectPageId,
  onRotatePage,
  onAdjustCrops,
  combinedSource,
  styleProfile,
  assets,
  defaultPreviewZoom = 0.88,
  applyStyleExample = false,
  autoFitOnePage = true,
  magnifierSize = 220,
  magnifierZoom = 2.5,
  onLoadDemo,
}: CompareViewProps) {
  const [mobilePane, setMobilePane] = useState<'photo' | 'pdf'>('photo');
  const [magEnabled, setMagEnabled] = useState(false);
  const [linked, setLinked] = useState(true);
  const [zoomLevel, setZoomLevel] = useState(magnifierZoom);
  const [lens, setLens] = useState<LensCoords | null>(null);
  const [previewLensTarget, setPreviewLensTarget] = useState<{ cx: number; cy: number } | null>(null);
  const [photoLensTarget, setPhotoLensTarget] = useState<{ cx: number; cy: number } | null>(null);
  const [previewVersion, setPreviewVersion] = useState(0);

  const photoContainerRef = useRef<HTMLDivElement>(null);
  const photoImgRef = useRef<HTMLImageElement>(null);
  const previewPaneRef = useRef<HTMLDivElement>(null);
  const activeSheetElRef = useRef<HTMLElement | null>(null);
  const previewCloneRef = useRef<HTMLDivElement>(null);
  const pinchDistRef = useRef<number | null>(null);

  useEffect(() => {
    setZoomLevel(magnifierZoom);
  }, [magnifierZoom]);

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

  // Escape disables the magnifier
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape' && magEnabled) {
        setMagEnabled(false);
        setLens(null);
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [magEnabled]);

  const handleSheetElement = useCallback((el: HTMLElement | null) => {
    activeSheetElRef.current = el;
  }, []);

  // Clone the crisp live KaTeX/HTML A4 sheet inside the preview magnifier lens so text and math stay sharp at 4.5x
  useEffect(() => {
    if (!magEnabled || !lens || !previewCloneRef.current) return;
    const srcSheet = activeSheetElRef.current;
    if (!srcSheet) return;
    const host = previewCloneRef.current;
    const sheetKey = `${selectedPageId || 'none'}_${previewVersion}_${combinedSource.length}`;
    if (host.dataset.sheetKey !== sheetKey) {
      const cloned = srcSheet.cloneNode(true) as HTMLElement;
      cloned.style.transform = 'none';
      cloned.style.position = 'static';
      cloned.style.margin = '0';
      cloned.style.width = '794px';
      cloned.style.height = '1123px';
      cloned.style.minHeight = '1123px';
      cloned.style.boxShadow = 'none';
      cloned.style.pointerEvents = 'none';
      host.replaceChildren(cloned);
      host.dataset.sheetKey = sheetKey;
    }
  }, [magEnabled, lens, selectedPageId, previewVersion, combinedSource.length]);

  // Attach non-passive wheel listeners when magnifier is active so preventDefault() never warns
  useEffect(() => {
    if (!magEnabled) return;
    const onWheel = (e: WheelEvent) => {
      e.preventDefault();
      const delta = e.deltaY < 0 ? 0.25 : -0.25;
      setZoomLevel((z) => Math.max(1.5, Math.min(4.5, Number((z + delta).toFixed(2)))));
    };
    const photoEl = photoContainerRef.current;
    const prevEl = previewPaneRef.current;
    photoEl?.addEventListener('wheel', onWheel, { passive: false });
    prevEl?.addEventListener('wheel', onWheel, { passive: false });
    return () => {
      photoEl?.removeEventListener('wheel', onWheel);
      prevEl?.removeEventListener('wheel', onWheel);
    };
  }, [magEnabled]);

  const updateFromPointer = useCallback(
    (clientX: number, clientY: number, side: 'photo' | 'preview') => {
      if (!magEnabled) return;
      const targetEl = side === 'photo' ? photoImgRef.current : activeSheetElRef.current;
      if (!targetEl) return;
      const rect = targetEl.getBoundingClientRect();
      if (rect.width <= 0 || rect.height <= 0) return;

      const nx = Math.max(0, Math.min(1, (clientX - rect.left) / rect.width));
      const ny = Math.max(0, Math.min(1, (clientY - rect.top) / rect.height));

      setLens({ nx, ny, clientX, clientY, side });

      // Update screen anchor coordinates for the opposite pane's synchronized lens
      if (side === 'photo') {
        setPhotoLensTarget({ cx: clientX, cy: clientY });
        if (linked && activeSheetElRef.current) {
          const pRect = activeSheetElRef.current.getBoundingClientRect();
          setPreviewLensTarget({
            cx: pRect.left + nx * pRect.width,
            cy: pRect.top + ny * pRect.height,
          });
        } else {
          setPreviewLensTarget(null);
        }
      } else {
        setPreviewLensTarget({ cx: clientX, cy: clientY });
        if (linked && photoImgRef.current) {
          const oRect = photoImgRef.current.getBoundingClientRect();
          setPhotoLensTarget({
            cx: oRect.left + nx * oRect.width,
            cy: oRect.top + ny * oRect.height,
          });
        } else {
          setPhotoLensTarget(null);
        }
      }
    },
    [magEnabled, linked]
  );

  // Touch drag & two-finger pinch zoom for phones
  const handleTouchMove = (e: React.TouchEvent, side: 'photo' | 'preview') => {
    if (!magEnabled) return;
    if (e.touches.length === 2) {
      e.preventDefault();
      const dx = e.touches[0].clientX - e.touches[1].clientX;
      const dy = e.touches[0].clientY - e.touches[1].clientY;
      const dist = Math.hypot(dx, dy);
      if (pinchDistRef.current !== null) {
        const diff = (dist - pinchDistRef.current) / 80;
        setZoomLevel((z) => Math.max(1.5, Math.min(4.5, Number((z + diff).toFixed(2)))));
      }
      pinchDistRef.current = dist;
    } else if (e.touches.length === 1) {
      const t = e.touches[0];
      updateFromPointer(t.clientX, t.clientY, side);
    }
  };

  const handleTouchEnd = () => {
    pinchDistRef.current = null;
  };

  const clearLens = () => {
    setLens(null);
    setPhotoLensTarget(null);
    setPreviewLensTarget(null);
  };

  const editedSections = parsePageSections(combinedSource);
  const matchedSection = activePage
    ? editedSections.find((s) =>
        s.headerLine ? s.headerLine.includes(activePage.fileName) : false
      ) || editedSections[currentIndex]
    : undefined;
  const previewSource =
    matchedSection?.body?.trim() ||
    (activePage?.latex?.trim() ? activePage.latex : combinedSource);
  const pageNumberForCompare = matchedSection?.body?.trim() || activePage?.latex?.trim() ? 1 : currentIndex + 1;
  const halfLens = magnifierSize / 2;

  return (
    <div className="flex h-full flex-col">
      {/* Shared Compare toolbar with Magnifier controls */}
      <div className="flex flex-wrap items-center justify-between gap-2 border-b border-stone-200 dark:border-zinc-800 bg-white dark:bg-zinc-950 px-3 sm:px-4 py-2 text-xs">
        <div className="flex items-center gap-2 min-w-0">
          <button
            type="button"
            onClick={() => {
              setMagEnabled((v) => {
                if (v) clearLens();
                return !v;
              });
            }}
            aria-pressed={magEnabled}
            title="Toggle magnifying glass (Esc to close)"
            className={`inline-flex h-8 items-center gap-1.5 rounded-md border px-2.5 font-medium transition-colors whitespace-nowrap ${
              magEnabled
                ? 'border-[#283668] bg-[#283668] text-white dark:border-[#8ea2ea] dark:bg-[#3b52a0]'
                : 'border-stone-300 dark:border-zinc-700 bg-white dark:bg-zinc-900 text-stone-700 dark:text-stone-200 hover:bg-stone-100 dark:hover:bg-zinc-800'
            }`}
          >
            <Search className="h-3.5 w-3.5" aria-hidden="true" />
            <span>{magEnabled ? 'Magnifier on' : 'Magnifier'}</span>
          </button>

          {magEnabled && (
            <>
              <button
                type="button"
                onClick={() => setLinked((v) => !v)}
                aria-pressed={linked}
                title={linked ? 'Unlink photo and preview lenses' : 'Link photo and preview lenses'}
                className={`inline-flex h-8 items-center gap-1.5 rounded-md border px-2.5 font-medium transition-colors whitespace-nowrap ${
                  linked
                    ? 'border-[#283668]/50 bg-[#283668]/10 text-[#283668] dark:border-[#8ea2ea]/60 dark:bg-[#8ea2ea]/15 dark:text-[#8ea2ea]'
                    : 'border-stone-300 dark:border-zinc-700 text-stone-600 dark:text-stone-300 hover:bg-stone-100 dark:hover:bg-zinc-800'
                }`}
              >
                {linked ? (
                  <Link2 className="h-3.5 w-3.5" aria-hidden="true" />
                ) : (
                  <Link2Off className="h-3.5 w-3.5" aria-hidden="true" />
                )}
                <span>{linked ? 'Linked' : 'Unlinked'}</span>
              </button>

              <span className="hidden sm:inline tabular-nums text-stone-600 dark:text-stone-400">
                {zoomLevel.toFixed(1)}× zoom · scroll to adjust · Esc to close
              </span>
              <span className="sm:hidden tabular-nums text-stone-600 dark:text-stone-400">
                {zoomLevel.toFixed(1)}×
              </span>

              <button
                type="button"
                onClick={() => {
                  setMagEnabled(false);
                  clearLens();
                }}
                aria-label="Close magnifier"
                className="inline-flex h-7 w-7 items-center justify-center rounded border border-stone-200 dark:border-zinc-700 text-stone-500 hover:bg-stone-100 dark:hover:bg-zinc-800"
              >
                <X className="h-3.5 w-3.5" />
              </button>
            </>
          )}
        </div>

        {/* Right: page nav & Adjust crops */}
        <div className="flex items-center gap-1.5 shrink-0">
          {activePage && onAdjustCrops && (
            <button
              type="button"
              onClick={() => onAdjustCrops(activePage.id)}
              className="inline-flex h-8 items-center gap-1.5 rounded-md border border-stone-300 dark:border-zinc-700 bg-white dark:bg-zinc-900 px-2.5 font-medium text-stone-700 dark:text-stone-200 hover:bg-stone-100 dark:hover:bg-zinc-800 whitespace-nowrap"
            >
              <Crop className="h-3.5 w-3.5" aria-hidden="true" />
              <span className="hidden sm:inline">Adjust crops</span>
            </button>
          )}

          {pages.length > 0 && activePage && (
            <div className="flex items-center gap-1">
              <button
                type="button"
                onClick={() => onRotatePage(activePage.id, 90)}
                aria-label="Rotate original photo clockwise"
                title="Rotate photo"
                className="inline-flex h-8 w-8 items-center justify-center rounded border border-stone-200 dark:border-zinc-700 text-stone-600 dark:text-stone-300 hover:bg-stone-100 dark:hover:bg-zinc-800"
              >
                <RotateCw className="h-3.5 w-3.5" aria-hidden="true" />
              </button>
              <button
                type="button"
                disabled={currentIndex === 0}
                onClick={() => onSelectPageId(pages[currentIndex - 1].id)}
                aria-label="Previous photo"
                className="inline-flex h-8 w-8 items-center justify-center rounded border border-stone-200 dark:border-zinc-700 text-stone-600 dark:text-stone-300 hover:bg-stone-100 dark:hover:bg-zinc-800 disabled:opacity-35"
              >
                <ChevronLeft className="h-3.5 w-3.5" aria-hidden="true" />
              </button>
              <span className="px-1 tabular-nums text-stone-600 dark:text-stone-400">
                {currentIndex + 1}/{pages.length}
              </span>
              <button
                type="button"
                disabled={currentIndex >= pages.length - 1}
                onClick={() => onSelectPageId(pages[currentIndex + 1].id)}
                aria-label="Next photo"
                className="inline-flex h-8 w-8 items-center justify-center rounded border border-stone-200 dark:border-zinc-700 text-stone-600 dark:text-stone-300 hover:bg-stone-100 dark:hover:bg-zinc-800 disabled:opacity-35"
              >
                <ChevronRight className="h-3.5 w-3.5" aria-hidden="true" />
              </button>
            </div>
          )}
        </div>
      </div>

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

      {/* Side-by-side split view */}
      <div className="relative grid flex-1 min-h-0 grid-cols-1 lg:grid-cols-2">
        {/* Left: Original Photo */}
        <section
          ref={photoContainerRef}
          onMouseMove={(e) => updateFromPointer(e.clientX, e.clientY, 'photo')}
          onMouseLeave={clearLens}
          onTouchStart={(e) => {
            if (magEnabled && e.touches.length === 1) {
              updateFromPointer(e.touches[0].clientX, e.touches[0].clientY, 'photo');
            }
          }}
          onTouchMove={(e) => handleTouchMove(e, 'photo')}
          onTouchEnd={handleTouchEnd}
          className={`relative flex flex-col border-r border-stone-200 dark:border-zinc-800 bg-stone-100 dark:bg-zinc-900 min-h-0 ${
            magEnabled ? 'cursor-crosshair' : ''
          } ${mobilePane === 'pdf' ? 'hidden lg:flex' : 'flex'}`}
        >
          <div className="flex items-center justify-between gap-2 border-b border-stone-200 dark:border-zinc-800 bg-white/80 dark:bg-zinc-950/80 px-4 py-1.5 text-[11px] text-stone-600 dark:text-stone-400">
            <span className="font-semibold text-stone-900 dark:text-stone-100">
              Original Photo
            </span>
            {activePage && <span className="truncate">{activePage.fileName}</span>}
          </div>

          <div className="thin-scroll flex-1 overflow-auto p-4 flex items-center justify-center">
            {activePage ? (
              <img
                ref={photoImgRef}
                src={activePage.dataUrl || activePage.previewUrl}
                alt={`Original uploaded photo: ${activePage.fileName}`}
                referrerPolicy="no-referrer"
                draggable={false}
                style={{ transform: `rotate(${activePage.rotation}deg)` }}
                className="max-h-full max-w-full rounded border border-stone-300 dark:border-zinc-700 object-contain shadow-sm transition-transform duration-200"
              />
            ) : (
              <div className="max-w-xs text-center">
                <ImageOff className="mx-auto h-7 w-7 text-stone-400 dark:text-zinc-600" />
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
          ref={previewPaneRef}
          onMouseMove={(e) => updateFromPointer(e.clientX, e.clientY, 'preview')}
          onMouseLeave={clearLens}
          onTouchStart={(e) => {
            if (magEnabled && e.touches.length === 1) {
              updateFromPointer(e.touches[0].clientX, e.touches[0].clientY, 'preview');
            }
          }}
          onTouchMove={(e) => handleTouchMove(e, 'preview')}
          onTouchEnd={handleTouchEnd}
          className={`relative flex flex-col min-h-0 ${
            magEnabled ? 'cursor-crosshair' : ''
          } ${mobilePane === 'photo' ? 'hidden lg:flex' : 'flex'}`}
        >
          <DocumentPreview
            source={previewSource}
            styleProfile={styleProfile}
            assets={assets}
            defaultZoom={defaultPreviewZoom}
            applyStyleExample={applyStyleExample}
            autoFitOnePage={autoFitOnePage}
            singlePageNumber={pageNumberForCompare}
            onSheetElement={handleSheetElement}
            onRenderVersionChange={setPreviewVersion}
            onLoadDemo={onLoadDemo}
          />
        </section>

        {/* Synchronized high-res magnifying lenses */}
        {magEnabled && lens && activePage && photoLensTarget && (() => {
          const imgEl = photoImgRef.current;
          const imgRect = imgEl?.getBoundingClientRect();
          const dispW = imgRect?.width || 400;
          const dispH = imgRect?.height || 550;
          const rot = ((activePage.rotation % 360) + 360) % 360;
          const swapped = rot === 90 || rot === 270;
          const unrotW = swapped ? dispH : dispW;
          const unrotH = swapped ? dispW : dispH;
          // Map normalized screen coordinates back onto the unrotated image coordinates
          let ux = lens.nx;
          let uy = lens.ny;
          if (rot === 90) {
            ux = lens.ny;
            uy = 1 - lens.nx;
          } else if (rot === 180) {
            ux = 1 - lens.nx;
            uy = 1 - lens.ny;
          } else if (rot === 270) {
            ux = 1 - lens.ny;
            uy = lens.nx;
          }
          const innerW = unrotW * zoomLevel;
          const innerH = unrotH * zoomLevel;
          const imgLeft = halfLens - ux * innerW;
          const imgTop = halfLens - uy * innerH;
          return (
            <div
              aria-hidden="true"
              style={{
                position: 'fixed',
                left: `${photoLensTarget.cx - halfLens}px`,
                top: `${photoLensTarget.cy - halfLens}px`,
                width: `${magnifierSize}px`,
                height: `${magnifierSize}px`,
              }}
              className="pointer-events-none z-50 overflow-hidden rounded-full border-2 border-[#283668] bg-white shadow-2xl ring-2 ring-white/80"
            >
              <div
                style={{
                  position: 'absolute',
                  inset: 0,
                  transformOrigin: 'center center',
                  transform: `rotate(${rot}deg)`,
                }}
              >
                <img
                  src={activePage.dataUrl || activePage.previewUrl}
                  alt=""
                  draggable={false}
                  style={{
                    position: 'absolute',
                    maxWidth: 'none',
                    maxHeight: 'none',
                    width: `${innerW}px`,
                    height: `${innerH}px`,
                    left: `${imgLeft}px`,
                    top: `${imgTop}px`,
                  }}
                />
              </div>
            </div>
          );
        })()}

        {magEnabled && lens && previewLensTarget && activeSheetElRef.current && (() => {
          // Razor-sharp vector DOM magnifier using live unscaled A4 dimensions
          const sheetEl = activeSheetElRef.current;
          const sheetW = 794;
          const srcRect = sheetEl.getBoundingClientRect();
          const dispScaleX = Math.max(0.25, srcRect.width / sheetW);
          const cloneScale = dispScaleX * zoomLevel;
          const tx = halfLens - lens.nx * srcRect.width * zoomLevel;
          const ty = halfLens - lens.ny * srcRect.height * zoomLevel;
          return (
            <div
              aria-hidden="true"
              style={{
                position: 'fixed',
                left: `${previewLensTarget.cx - halfLens}px`,
                top: `${previewLensTarget.cy - halfLens}px`,
                width: `${magnifierSize}px`,
                height: `${magnifierSize}px`,
              }}
              className="pointer-events-none z-50 overflow-hidden rounded-full border-2 border-[#283668] bg-white shadow-2xl ring-2 ring-white/80"
            >
              <div
                ref={previewCloneRef}
                style={{
                  position: 'absolute',
                  left: 0,
                  top: 0,
                  width: `${sheetW}px`,
                  backgroundColor: '#ffffff',
                  transformOrigin: 'top left',
                  transform: `translate(${tx}px, ${ty}px) scale(${cloneScale})`,
                }}
              />
            </div>
          );
        })()}
      </div>
    </div>
  );
}
