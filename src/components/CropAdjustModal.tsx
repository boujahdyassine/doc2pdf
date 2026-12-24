import { useEffect, useRef, useState } from 'react';
import { Crop, Plus, RotateCcw, Trash2, X, Check } from 'lucide-react';
import type { Box2d, DetectedRegionItem, PageSource } from '../core/documentModel';
import { cropAndEnhanceRegion } from '../utils/imageCrop';
import { prepareImageForConversion } from '../utils/imagePrep';

interface CropAdjustModalProps {
  page: PageSource;
  onClose: () => void;
  onSaveRegion: (
    pageId: string,
    region: DetectedRegionItem,
    croppedDataUrl: string,
    isNew?: boolean
  ) => void;
  onDeleteRegion: (pageId: string, regionId: string) => void;
  onAddLatexReference?: (pageId: string, snippet: string) => void;
}

type DragHandle = 'move' | 'nw' | 'ne' | 'sw' | 'se' | 'n' | 's' | 'e' | 'w';

interface DragState {
  regionId: string;
  handle: DragHandle;
  startX: number;
  startY: number;
  origBox: Box2d;
  rectW: number;
  rectH: number;
}

function clampBox(box: Box2d): Box2d {
  const minSize = 25;
  let [ymin, xmin, ymax, xmax] = box.map((v) => Math.max(0, Math.min(1000, Math.round(v)))) as Box2d;
  if (ymax - ymin < minSize) ymax = Math.min(1000, ymin + minSize);
  if (xmax - xmin < minSize) xmax = Math.min(1000, xmin + minSize);
  if (ymax - ymin < minSize) ymin = Math.max(0, ymax - minSize);
  if (xmax - xmin < minSize) xmin = Math.max(0, xmax - minSize);
  return [ymin, xmin, ymax, xmax];
}

export function CropAdjustModal({
  page,
  onClose,
  onSaveRegion,
  onDeleteRegion,
  onAddLatexReference,
}: CropAdjustModalProps) {
  const [regions, setRegions] = useState<DetectedRegionItem[]>(() =>
    (page.detectedRegions || []).map((r) => ({ ...r, box_2d: [...r.box_2d] as Box2d }))
  );
  const [selectedId, setSelectedId] = useState<string>(
    () => page.detectedRegions?.[0]?.id || ''
  );
  const [workingImgUrl, setWorkingImgUrl] = useState<string>(page.dataUrl);
  const [previewCropUrl, setPreviewCropUrl] = useState<string>('');
  const [saving, setSaving] = useState(false);
  const [enhance, setEnhance] = useState<boolean>(true);
  const [drag, setDrag] = useState<DragState | null>(null);
  const stageRef = useRef<HTMLDivElement>(null);

  // Rotate base photo once if needed so crop coordinates match what Gemini saw
  useEffect(() => {
    let active = true;
    const loadRotated = async () => {
      if (page.rotation === 0) {
        if (active) setWorkingImgUrl(page.dataUrl);
        return;
      }
      try {
        const prepared = await prepareImageForConversion(page.dataUrl, page.rotation);
        if (active) setWorkingImgUrl(prepared.dataUrl);
      } catch {
        if (active) setWorkingImgUrl(page.dataUrl);
      }
    };
    void loadRotated();
    return () => {
      active = false;
    };
  }, [page.dataUrl, page.rotation]);

  const selectedRegion = regions.find((r) => r.id === selectedId) || null;

  // Live cropped thumbnail preview for the selected region
  useEffect(() => {
    if (!selectedRegion || !workingImgUrl) {
      setPreviewCropUrl('');
      return;
    }
    let cancelled = false;
    const timer = window.setTimeout(async () => {
      try {
        const res = await cropAndEnhanceRegion(workingImgUrl, selectedRegion.box_2d, {
          padPct: 0,
          enhance,
          maxEdge: 900,
        });
        if (!cancelled) setPreviewCropUrl(res?.dataUrl || '');
      } catch {
        if (!cancelled) setPreviewCropUrl('');
      }
    }, 90);
    return () => {
      cancelled = true;
      window.clearTimeout(timer);
    };
  }, [selectedRegion, workingImgUrl, enhance]);

  // Escape closes modal
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [onClose]);

  // Pointer move/up handlers for smooth dragging and resizing
  useEffect(() => {
    if (!drag) return;
    const handleMove = (e: PointerEvent) => {
      const dx = ((e.clientX - drag.startX) / Math.max(1, drag.rectW)) * 1000;
      const dy = ((e.clientY - drag.startY) / Math.max(1, drag.rectH)) * 1000;
      let [ymin, xmin, ymax, xmax] = drag.origBox;

      if (drag.handle === 'move') {
        const h = ymax - ymin;
        const w = xmax - xmin;
        ymin = Math.max(0, Math.min(1000 - h, ymin + dy));
        xmin = Math.max(0, Math.min(1000 - w, xmin + dx));
        ymax = ymin + h;
        xmax = xmin + w;
      } else {
        if (drag.handle.includes('n')) ymin += dy;
        if (drag.handle.includes('s')) ymax += dy;
        if (drag.handle.includes('w')) xmin += dx;
        if (drag.handle.includes('e')) xmax += dx;
      }

      const nextBox = clampBox([ymin, xmin, ymax, xmax]);
      setRegions((prev) =>
        prev.map((r) => (r.id === drag.regionId ? { ...r, box_2d: nextBox } : r))
      );
    };
    const handleUp = () => setDrag(null);
    window.addEventListener('pointermove', handleMove);
    window.addEventListener('pointerup', handleUp);
    return () => {
      window.removeEventListener('pointermove', handleMove);
      window.removeEventListener('pointerup', handleUp);
    };
  }, [drag]);

  const startDrag = (
    e: React.PointerEvent,
    region: DetectedRegionItem,
    handle: DragHandle
  ) => {
    e.stopPropagation();
    e.preventDefault();
    const stage = stageRef.current;
    if (!stage) return;
    const rect = stage.getBoundingClientRect();
    setSelectedId(region.id);
    setDrag({
      regionId: region.id,
      handle,
      startX: e.clientX,
      startY: e.clientY,
      origBox: [...region.box_2d] as Box2d,
      rectW: rect.width,
      rectH: rect.height,
    });
  };

  const handleAddRegion = (kind: 'figure' | 'header') => {
    const existingCount = regions.filter((r) => r.kind === kind).length + 1;
    const id = kind === 'header' ? 'header' : `fig_${Date.now().toString(36).slice(-4)}_${existingCount}`;
    const assetId = `${page.id}_${id}`;
    const box: Box2d = kind === 'header' ? [40, 500, 150, 920] : [260, 520, 480, 920];
    const newReg: DetectedRegionItem = {
      id,
      assetId,
      box_2d: box,
      kind,
      align: kind === 'header' ? 'right' : 'right',
      enhance: true,
    };
    setRegions((prev) => [...prev, newReg]);
    setSelectedId(newReg.id);
  };

  const handleApplySelected = async () => {
    if (!selectedRegion || !workingImgUrl) return;
    setSaving(true);
    try {
      const res = await cropAndEnhanceRegion(workingImgUrl, selectedRegion.box_2d, {
        padPct: 0,
        enhance,
        maxEdge: 1400,
      });
      if (!res) return;
      const isNew = !(page.detectedRegions || []).some((r) => r.id === selectedRegion.id);
      onSaveRegion(page.id, { ...selectedRegion, enhance }, res.dataUrl, isNew);
      if (isNew && onAddLatexReference) {
        const snippet =
          selectedRegion.kind === 'header'
            ? `\\logo{${selectedRegion.assetId}}`
            : `\\begin{figure}[${selectedRegion.assetId},${selectedRegion.align}]{}\n\\end{figure}`;
        onAddLatexReference(page.id, snippet);
      }
    } finally {
      setSaving(false);
    }
  };

  const handleApplyAll = async () => {
    if (!workingImgUrl) return;
    setSaving(true);
    try {
      for (const region of regions) {
        const res = await cropAndEnhanceRegion(workingImgUrl, region.box_2d, {
          padPct: 0,
          enhance,
          maxEdge: 1400,
        });
        if (!res) continue;
        const isNew = !(page.detectedRegions || []).some((r) => r.id === region.id);
        onSaveRegion(page.id, { ...region, enhance }, res.dataUrl, isNew);
        if (isNew && onAddLatexReference) {
          const snippet =
            region.kind === 'header'
              ? `\\logo{${region.assetId}}`
              : `\\begin{figure}[${region.assetId},${region.align}]{}\n\\end{figure}`;
          onAddLatexReference(page.id, snippet);
        }
      }
      onClose();
    } finally {
      setSaving(false);
    }
  };

  const handleDelete = (regionId: string) => {
    setRegions((prev) => {
      const next = prev.filter((r) => r.id !== regionId);
      if (selectedId === regionId) setSelectedId(next[0]?.id || '');
      return next;
    });
    onDeleteRegion(page.id, regionId);
  };

  const nudgeEdge = (edge: 0 | 1 | 2 | 3, delta: number) => {
    if (!selectedRegion) return;
    const next = [...selectedRegion.box_2d] as Box2d;
    next[edge] += delta;
    const clamped = clampBox(next);
    setRegions((prev) =>
      prev.map((r) => (r.id === selectedRegion.id ? { ...r, box_2d: clamped } : r))
    );
  };

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-label={`Adjust cropped regions for ${page.fileName}`}
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/60 p-3 sm:p-6"
    >
      <div className="flex max-h-[92vh] w-full max-w-5xl flex-col overflow-hidden rounded-lg border border-stone-200 dark:border-zinc-800 bg-white dark:bg-zinc-950 shadow-2xl">
        {/* Header */}
        <div className="flex items-center justify-between gap-3 border-b border-stone-200 dark:border-zinc-800 px-5 py-3.5">
          <div className="flex items-center gap-2 min-w-0">
            <Crop className="h-4 w-4 text-[#283668] dark:text-[#8ea2ea] shrink-0" />
            <h2 className="truncate text-sm font-semibold text-stone-900 dark:text-stone-100">
              Adjust crops — {page.fileName}
            </h2>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close crop adjuster"
            className="inline-flex h-8 w-8 items-center justify-center rounded-md text-stone-500 hover:bg-stone-100 dark:hover:bg-zinc-800"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        {/* Body */}
        <div className="grid flex-1 min-h-0 grid-cols-1 lg:grid-cols-[minmax(0,1fr)_300px] overflow-hidden">
          {/* Interactive photo canvas */}
          <div className="thin-scroll flex items-center justify-center overflow-auto bg-[#e9e8e3] dark:bg-[#0d0e11] p-4">
            <div
              ref={stageRef}
              className="relative inline-block max-w-full select-none shadow-md"
              style={{ touchAction: 'none' }}
            >
              <img
                src={workingImgUrl}
                alt={page.fileName}
                draggable={false}
                className="block max-h-[70vh] w-auto max-w-full object-contain"
              />
              {regions.map((region) => {
                const [ymin, xmin, ymax, xmax] = region.box_2d;
                const isSelected = region.id === selectedId;
                return (
                  <div
                    key={region.id}
                    onPointerDown={(e) => startDrag(e, region, 'move')}
                    style={{
                      top: `${ymin / 10}%`,
                      left: `${xmin / 10}%`,
                      height: `${(ymax - ymin) / 10}%`,
                      width: `${(xmax - xmin) / 10}%`,
                    }}
                    className={`absolute cursor-move border-2 transition-colors ${
                      isSelected
                        ? 'border-[#283668] bg-[#283668]/15 z-20'
                        : 'border-amber-500 bg-amber-500/10 hover:bg-amber-500/20 z-10'
                    }`}
                  >
                    <span
                      className={`pointer-events-none absolute -top-5 left-0 rounded px-1.5 py-0.5 text-[10px] font-semibold uppercase tracking-wide whitespace-nowrap text-white ${
                        isSelected ? 'bg-[#283668]' : 'bg-amber-600'
                      }`}
                    >
                      {region.kind === 'header' ? 'Logo' : region.id}
                    </span>

                    {isSelected &&
                      (['nw', 'ne', 'sw', 'se', 'n', 's', 'e', 'w'] as DragHandle[]).map((h) => {
                        const posClass =
                          h === 'nw'
                            ? '-top-1.5 -left-1.5 cursor-nwse-resize'
                            : h === 'ne'
                              ? '-top-1.5 -right-1.5 cursor-nesw-resize'
                              : h === 'sw'
                                ? '-bottom-1.5 -left-1.5 cursor-nesw-resize'
                                : h === 'se'
                                  ? '-bottom-1.5 -right-1.5 cursor-nwse-resize'
                                  : h === 'n'
                                    ? '-top-1.5 left-1/2 -translate-x-1/2 cursor-ns-resize'
                                    : h === 's'
                                      ? '-bottom-1.5 left-1/2 -translate-x-1/2 cursor-ns-resize'
                                      : h === 'w'
                                        ? 'top-1/2 -left-1.5 -translate-y-1/2 cursor-ew-resize'
                                        : 'top-1/2 -right-1.5 -translate-y-1/2 cursor-ew-resize';
                        return (
                          <div
                            key={h}
                            onPointerDown={(e) => startDrag(e, region, h)}
                            className={`absolute h-3 w-3 rounded-full border border-white bg-[#283668] shadow ${posClass}`}
                          />
                        );
                      })}
                  </div>
                );
              })}
            </div>
          </div>

          {/* Right sidebar controls */}
          <aside className="thin-scroll flex flex-col gap-4 overflow-y-auto border-t lg:border-t-0 lg:border-l border-stone-200 dark:border-zinc-800 p-4 text-xs">
            <div className="flex items-center justify-between gap-2">
              <span className="font-semibold text-stone-800 dark:text-stone-200">
                Detected regions ({regions.length})
              </span>
              <div className="flex items-center gap-1">
                <button
                  type="button"
                  onClick={() => handleAddRegion('header')}
                  className="inline-flex h-7 items-center gap-1 rounded border border-stone-200 dark:border-zinc-700 px-2 text-[11px] hover:bg-stone-100 dark:hover:bg-zinc-800"
                >
                  <Plus className="h-3 w-3" /> Logo
                </button>
                <button
                  type="button"
                  onClick={() => handleAddRegion('figure')}
                  className="inline-flex h-7 items-center gap-1 rounded border border-stone-200 dark:border-zinc-700 px-2 text-[11px] hover:bg-stone-100 dark:hover:bg-zinc-800"
                >
                  <Plus className="h-3 w-3" /> Figure
                </button>
              </div>
            </div>

            {regions.length === 0 ? (
              <p className="rounded border border-dashed border-stone-300 dark:border-zinc-700 p-3 text-stone-500 dark:text-stone-400">
                No crop boxes yet. Click <strong>+ Logo</strong> or <strong>+ Figure</strong> to add one manually.
              </p>
            ) : (
              <ul className="space-y-1.5">
                {regions.map((r) => (
                  <li key={r.id}>
                    <div
                      className={`flex items-center justify-between gap-2 rounded-md border px-2.5 py-2 cursor-pointer transition-colors ${
                        r.id === selectedId
                          ? 'border-[#283668] bg-[#283668]/8 dark:border-[#8ea2ea] dark:bg-[#8ea2ea]/15'
                          : 'border-stone-200 dark:border-zinc-800 hover:bg-stone-50 dark:hover:bg-zinc-900'
                      }`}
                      onClick={() => setSelectedId(r.id)}
                    >
                      <span className="truncate font-medium text-stone-800 dark:text-stone-200">
                        {r.kind === 'header' ? 'Logo / banner' : `Figure (${r.id})`}
                      </span>
                      <button
                        type="button"
                        onClick={(e) => {
                          e.stopPropagation();
                          handleDelete(r.id);
                        }}
                        aria-label={`Remove ${r.id}`}
                        className="text-stone-400 hover:text-red-600"
                      >
                        <Trash2 className="h-3.5 w-3.5" />
                      </button>
                    </div>
                  </li>
                ))}
              </ul>
            )}

            {selectedRegion && (
              <>
                <div className="border-t border-stone-200 dark:border-zinc-800 pt-3">
                  <p className="mb-2 font-medium text-stone-700 dark:text-stone-300">
                    Clean crop preview
                  </p>
                  <div className="flex min-h-[100px] items-center justify-center rounded border border-stone-200 dark:border-zinc-700 bg-white p-2">
                    {previewCropUrl ? (
                      <img
                        src={previewCropUrl}
                        alt="Live crop preview"
                        className="max-h-36 w-auto max-w-full object-contain"
                      />
                    ) : (
                      <span className="text-stone-400">Generating preview...</span>
                    )}
                  </div>
                </div>

                <label className="flex items-center gap-2 text-stone-700 dark:text-stone-300 cursor-pointer">
                  <input
                    type="checkbox"
                    checked={enhance}
                    onChange={(e) => setEnhance(e.target.checked)}
                    className="rounded border-stone-300"
                  />
                  <span>Whiten paper background & remove shadows</span>
                </label>

                <div className="grid grid-cols-2 gap-1.5 text-[11px]">
                  <button
                    type="button"
                    onClick={() => nudgeEdge(0, 8)}
                    className="rounded border border-stone-200 dark:border-zinc-700 py-1 hover:bg-stone-100 dark:hover:bg-zinc-800"
                  >
                    Trim top
                  </button>
                  <button
                    type="button"
                    onClick={() => nudgeEdge(2, -8)}
                    className="rounded border border-stone-200 dark:border-zinc-700 py-1 hover:bg-stone-100 dark:hover:bg-zinc-800"
                  >
                    Trim bottom
                  </button>
                  <button
                    type="button"
                    onClick={() => nudgeEdge(1, 8)}
                    className="rounded border border-stone-200 dark:border-zinc-700 py-1 hover:bg-stone-100 dark:hover:bg-zinc-800"
                  >
                    Trim left
                  </button>
                  <button
                    type="button"
                    onClick={() => nudgeEdge(3, -8)}
                    className="rounded border border-stone-200 dark:border-zinc-700 py-1 hover:bg-stone-100 dark:hover:bg-zinc-800"
                  >
                    Trim right
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      const [ymin, xmin, ymax, xmax] = selectedRegion.box_2d;
                      setRegions((prev) =>
                        prev.map((r) =>
                          r.id === selectedRegion.id
                            ? { ...r, box_2d: clampBox([ymin - 10, xmin - 10, ymax + 10, xmax + 10]) }
                            : r
                        )
                      );
                    }}
                    className="col-span-2 inline-flex items-center justify-center gap-1 rounded border border-stone-200 dark:border-zinc-700 py-1 hover:bg-stone-100 dark:hover:bg-zinc-800"
                  >
                    <RotateCcw className="h-3 w-3" /> Expand margin slightly
                  </button>
                </div>

                {selectedRegion.kind === 'figure' && (
                  <div className="flex items-center justify-between gap-2">
                    <span className="text-stone-600 dark:text-stone-400">Alignment</span>
                    <div className="inline-flex rounded border border-stone-200 dark:border-zinc-700 p-0.5">
                      {(['right', 'center'] as const).map((al) => (
                        <button
                          key={al}
                          type="button"
                          onClick={() =>
                            setRegions((prev) =>
                              prev.map((r) =>
                                r.id === selectedRegion.id ? { ...r, align: al } : r
                              )
                            )
                          }
                          className={`rounded px-2 py-0.5 text-[11px] capitalize ${
                            selectedRegion.align === al
                              ? 'bg-[#283668] text-white'
                              : 'text-stone-600 dark:text-stone-300'
                          }`}
                        >
                          {al}
                        </button>
                      ))}
                    </div>
                  </div>
                )}

                <button
                  type="button"
                  onClick={handleApplySelected}
                  disabled={saving}
                  className="inline-flex h-8 items-center justify-center gap-1.5 rounded-md border border-[#283668] text-[#283668] dark:border-[#8ea2ea] dark:text-[#8ea2ea] font-medium hover:bg-[#283668]/8 disabled:opacity-50"
                >
                  <Check className="h-3.5 w-3.5" /> Apply this crop
                </button>
              </>
            )}
          </aside>
        </div>

        {/* Footer */}
        <div className="flex items-center justify-between gap-3 border-t border-stone-200 dark:border-zinc-800 px-5 py-3 text-xs">
          <span className="text-stone-500 dark:text-stone-400">
            Drag boxes to move or drag handles to crop out stray words or borders.
          </span>
          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={onClose}
              className="inline-flex h-8 items-center rounded-md border border-stone-300 dark:border-zinc-700 px-3 text-stone-700 dark:text-stone-200 hover:bg-stone-100 dark:hover:bg-zinc-800"
            >
              Cancel
            </button>
            <button
              type="button"
              onClick={handleApplyAll}
              disabled={saving}
              className="inline-flex h-8 items-center gap-1.5 rounded-md bg-[#283668] px-3.5 font-medium text-white hover:bg-[#1d2850] disabled:opacity-50 dark:bg-[#3b52a0]"
            >
              <Check className="h-3.5 w-3.5" /> Save all crops
            </button>
          </div>
        </div>
      </div>
    </div>
  );
}
