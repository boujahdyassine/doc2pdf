import { useRef, useState } from 'react';
import {
  AlertCircle,
  ArrowDown,
  ArrowUp,
  CheckCircle2,
  Crop,
  Loader2,
  Plus,
  RefreshCw,
  RotateCcw,
  RotateCw,
  Trash2,
  Upload,
} from 'lucide-react';
import type { PageSource } from '../core/documentModel';

interface PhotoQueuePanelProps {
  pages: PageSource[];
  isConverting: boolean;
  hasApiKey: boolean;
  activeModel: string;
  styleSummaryLabel: string;
  onAddFiles: (files: FileList | File[]) => void;
  onMovePage: (id: string, direction: 'up' | 'down') => void;
  onRotatePage: (id: string, delta: -90 | 90) => void;
  onRemovePage: (id: string) => void;
  onConvertAll: () => void;
  onConvertPending: () => void;
  onRetryPage: (id: string) => void;
  onOpenSettings: () => void;
  onLoadDemo: () => void;
  onOpenEditor: () => void;
  onSelectForCompare: (id: string) => void;
  onAdjustCrops?: (id: string) => void;
  uploadNotice: string;
}

export function PhotoQueuePanel({
  pages,
  isConverting,
  hasApiKey,
  activeModel,
  styleSummaryLabel,
  onAddFiles,
  onMovePage,
  onRotatePage,
  onRemovePage,
  onConvertAll,
  onConvertPending,
  onRetryPage,
  onOpenSettings,
  onLoadDemo,
  onOpenEditor,
  onSelectForCompare,
  onAdjustCrops,
  uploadNotice,
}: PhotoQueuePanelProps) {
  const inputRef = useRef<HTMLInputElement>(null);
  const [draggingOver, setDraggingOver] = useState(false);

  const handleDrop = (e: React.DragEvent) => {
    e.preventDefault();
    setDraggingOver(false);
    if (e.dataTransfer.files && e.dataTransfer.files.length > 0) {
      onAddFiles(e.dataTransfer.files);
    }
  };

  const completedCount = pages.filter((p) => p.status === 'done').length;
  const errorCount = pages.filter((p) => p.status === 'error').length;
  const pendingCount = pages.filter((p) => p.status === 'idle' || p.status === 'error').length;
  const hasPartialProgress = completedCount > 0 && pendingCount > 0;

  return (
    <div className="flex h-full flex-col">
      {/* Header row */}
      <div className="flex items-start justify-between gap-3 border-b border-stone-200 dark:border-zinc-800 px-5 py-4">
        <div>
          <h1 className="text-base font-semibold text-stone-900 dark:text-stone-100">
            Source Pages
          </h1>
          <p className="mt-0.5 text-xs text-stone-500 dark:text-stone-400">
            {pages.length === 0
              ? 'Upload one or several photos in order.'
              : `${pages.length} ${pages.length === 1 ? 'photo' : 'photos'} · ${completedCount} converted${errorCount > 0 ? ` · ${errorCount} failed` : ''}`}
          </p>
        </div>

        <button
          type="button"
          onClick={() => inputRef.current?.click()}
          className="inline-flex h-8 items-center gap-1.5 rounded-md border border-stone-300 dark:border-zinc-700 bg-white dark:bg-zinc-900 px-2.5 text-xs font-medium text-stone-700 dark:text-stone-200 transition-colors hover:bg-stone-50 dark:hover:bg-zinc-800 whitespace-nowrap shrink-0"
        >
          <Plus className="h-3.5 w-3.5" aria-hidden="true" />
          <span>Add photos</span>
        </button>

        <input
          ref={inputRef}
          type="file"
          accept="image/jpeg,image/png,image/webp,.jpg,.jpeg,.png,.webp"
          multiple
          aria-label="Upload page photos"
          className="hidden"
          onChange={(e) => {
            if (e.target.files && e.target.files.length > 0) {
              onAddFiles(e.target.files);
              e.target.value = '';
            }
          }}
        />
      </div>

      {/* Config summary strip (quiet unboxed text) */}
      <div className="flex flex-wrap items-center gap-x-2 gap-y-1 border-b border-stone-200 dark:border-zinc-800 bg-stone-50/70 dark:bg-zinc-900/50 px-5 py-2.5 text-xs text-stone-600 dark:text-stone-400">
        {hasApiKey ? (
          <>
            <span>Key set</span>
            <span aria-hidden="true">·</span>
            <span className="font-code text-[11px] truncate max-w-[180px]">
              {activeModel || 'No model selected'}
            </span>
          </>
        ) : (
          <button
            type="button"
            onClick={onOpenSettings}
            className="font-medium text-[#283668] dark:text-[#8ea2ea] underline underline-offset-2 hover:opacity-80"
          >
            Add your Gemini API key in Settings
          </button>
        )}
        <span aria-hidden="true">·</span>
        <span className="truncate">{styleSummaryLabel}</span>
      </div>

      {uploadNotice && (
        <div
          role="alert"
          className="mx-5 mt-3 rounded-md border border-amber-300 dark:border-amber-800 bg-amber-50 dark:bg-amber-950/40 px-3 py-2 text-xs text-amber-900 dark:text-amber-200"
        >
          {uploadNotice}
        </div>
      )}

      {/* Body: Dropzone + ordered queue */}
      <div className="thin-scroll flex-1 overflow-y-auto px-5 py-4">
        <div
          onDragOver={(e) => {
            e.preventDefault();
            setDraggingOver(true);
          }}
          onDragLeave={() => setDraggingOver(false)}
          onDrop={handleDrop}
          className={`rounded-md border border-dashed p-5 text-center transition-colors ${
            draggingOver
              ? 'border-[#283668] bg-[#283668]/5 dark:border-[#8ea2ea] dark:bg-[#8ea2ea]/10'
              : 'border-stone-300 dark:border-zinc-700 bg-stone-50/50 dark:bg-zinc-900/30'
          }`}
        >
          <Upload
            className="mx-auto h-5 w-5 text-stone-400 dark:text-stone-500"
            aria-hidden="true"
          />
          <p className="mt-2 text-sm font-medium text-stone-800 dark:text-stone-200">
            Drop photos of printed pages here
          </p>
          <p className="mt-1 text-xs text-stone-500 dark:text-stone-400">
            JPG, PNG or WebP · Shadows, fingers and bleed-through are ignored
          </p>
          <div className="mt-3.5 flex flex-wrap items-center justify-center gap-2">
            <button
              type="button"
              onClick={() => inputRef.current?.click()}
              className="inline-flex h-9 items-center rounded-md border border-stone-300 dark:border-zinc-600 bg-white dark:bg-zinc-900 px-3.5 text-xs font-medium text-stone-800 dark:text-stone-200 transition-colors hover:bg-stone-100 dark:hover:bg-zinc-800"
            >
              Choose files
            </button>
            {pages.length === 0 && (
              <button
                type="button"
                onClick={onLoadDemo}
                className="inline-flex h-9 items-center rounded-md px-3 text-xs font-medium text-[#283668] dark:text-[#8ea2ea] underline underline-offset-2 hover:opacity-80"
              >
                Load sample French sheet
              </button>
            )}
          </div>
        </div>

        {/* Queue items */}
        {pages.length > 0 && (
          <ul className="mt-4 divide-y divide-stone-200 dark:divide-zinc-800 border-t border-b border-stone-200 dark:border-zinc-800">
            {pages.map((page, index) => (
              <li key={page.id} className="py-3.5">
                <div className="flex items-start gap-3">
                  {/* Thumbnail with live rotation preview */}
                  <button
                    type="button"
                    onClick={() => onSelectForCompare(page.id)}
                    aria-label={`Compare page ${index + 1}: ${page.fileName}`}
                    className="relative h-20 w-16 shrink-0 overflow-hidden rounded border border-stone-200 dark:border-zinc-700 bg-stone-100 dark:bg-zinc-800 flex items-center justify-center focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#283668]"
                  >
                    <img
                      src={page.previewUrl}
                      alt={`Uploaded page ${index + 1}: ${page.fileName}`}
                      referrerPolicy="no-referrer"
                      style={{ transform: `rotate(${page.rotation}deg)` }}
                      className="max-h-full max-w-full object-contain transition-transform duration-200"
                    />
                  </button>

                  {/* Details + actions */}
                  <div className="min-w-0 flex-1">
                    <div className="flex items-start justify-between gap-2">
                      <div className="min-w-0">
                        <p className="truncate text-sm font-medium text-stone-900 dark:text-stone-100">
                          <span className="tabular-nums text-stone-500 dark:text-stone-400 mr-1.5">
                            {index + 1}.
                          </span>
                          {page.fileName}
                        </p>
                        <p className="mt-0.5 text-xs text-stone-500 dark:text-stone-400 tabular-nums">
                          Rotation {page.rotation}°
                          {page.illegibleCount > 0 && ` · ${page.illegibleCount} [illisible]`}
                          {page.warnings.length > 0 && ` · ${page.warnings.length} typo warning${page.warnings.length > 1 ? 's' : ''}`}
                        </p>
                      </div>

                      {/* Status text (paired icon + label, no bare color dots) */}
                      <div className="shrink-0 text-xs">
                        {page.status === 'converting' && (
                          <span className="inline-flex items-center gap-1 text-[#283668] dark:text-[#8ea2ea]">
                            <Loader2 className="h-3.5 w-3.5 animate-spin" aria-hidden="true" />
                            <span>Converting</span>
                          </span>
                        )}
                        {page.status === 'queued' && (
                          <span className="text-stone-500 dark:text-stone-400">Queued</span>
                        )}
                        {page.status === 'done' && (
                          <span className="inline-flex items-center gap-1 text-emerald-700 dark:text-emerald-400">
                            <CheckCircle2 className="h-3.5 w-3.5" aria-hidden="true" />
                            <span>Done</span>
                          </span>
                        )}
                        {page.status === 'error' && (
                          <span className="inline-flex items-center gap-1 text-red-700 dark:text-red-400">
                            <AlertCircle className="h-3.5 w-3.5" aria-hidden="true" />
                            <span>Failed</span>
                          </span>
                        )}
                      </div>
                    </div>

                    {/* Progress bar during conversion */}
                    {(page.status === 'converting' || page.status === 'queued') && (
                      <div className="mt-2">
                        <div className="h-1.5 w-full overflow-hidden rounded-full bg-stone-200 dark:bg-zinc-800">
                          <div
                            className="h-full bg-[#283668] dark:bg-[#8ea2ea] transition-all duration-300"
                            style={{ width: `${Math.max(8, page.progress)}%` }}
                          />
                        </div>
                        {page.progressLabel && (
                          <p className="mt-1 text-[11px] text-stone-500 dark:text-stone-400">
                            {page.progressLabel}
                          </p>
                        )}
                      </div>
                    )}

                    {/* Error + retry */}
                    {page.status === 'error' && (
                      <div className="mt-2 flex flex-wrap items-start justify-between gap-2 rounded border border-red-200 dark:border-red-900/60 bg-red-50 dark:bg-red-950/40 px-2.5 py-2 text-xs text-red-800 dark:text-red-200">
                        <span className="flex-1">{page.errorMessage || 'Conversion failed for this image.'}</span>
                        <button
                          type="button"
                          onClick={() => onRetryPage(page.id)}
                          disabled={isConverting}
                          className="inline-flex items-center gap-1 font-medium underline underline-offset-2 hover:opacity-80 shrink-0 disabled:opacity-50"
                        >
                          <RefreshCw className="h-3 w-3" aria-hidden="true" />
                          <span>Retry</span>
                        </button>
                      </div>
                    )}

                    {/* Controls row: reorder, rotate, remove */}
                    <div className="mt-2.5 flex flex-wrap items-center gap-1">
                      <button
                        type="button"
                        onClick={() => onMovePage(page.id, 'up')}
                        disabled={index === 0 || isConverting}
                        aria-label={`Move page ${index + 1} up`}
                        title="Move up"
                        className="inline-flex h-8 w-8 items-center justify-center rounded border border-stone-200 dark:border-zinc-700 text-stone-600 dark:text-stone-300 hover:bg-stone-100 dark:hover:bg-zinc-800 disabled:opacity-35"
                      >
                        <ArrowUp className="h-3.5 w-3.5" aria-hidden="true" />
                      </button>
                      <button
                        type="button"
                        onClick={() => onMovePage(page.id, 'down')}
                        disabled={index === pages.length - 1 || isConverting}
                        aria-label={`Move page ${index + 1} down`}
                        title="Move down"
                        className="inline-flex h-8 w-8 items-center justify-center rounded border border-stone-200 dark:border-zinc-700 text-stone-600 dark:text-stone-300 hover:bg-stone-100 dark:hover:bg-zinc-800 disabled:opacity-35"
                      >
                        <ArrowDown className="h-3.5 w-3.5" aria-hidden="true" />
                      </button>
                      <button
                        type="button"
                        onClick={() => onRotatePage(page.id, -90)}
                        disabled={isConverting}
                        aria-label={`Rotate page ${index + 1} counter-clockwise`}
                        title="Rotate left"
                        className="inline-flex h-8 w-8 items-center justify-center rounded border border-stone-200 dark:border-zinc-700 text-stone-600 dark:text-stone-300 hover:bg-stone-100 dark:hover:bg-zinc-800 disabled:opacity-35"
                      >
                        <RotateCcw className="h-3.5 w-3.5" aria-hidden="true" />
                      </button>
                      <button
                        type="button"
                        onClick={() => onRotatePage(page.id, 90)}
                        disabled={isConverting}
                        aria-label={`Rotate page ${index + 1} clockwise`}
                        title="Rotate right"
                        className="inline-flex h-8 w-8 items-center justify-center rounded border border-stone-200 dark:border-zinc-700 text-stone-600 dark:text-stone-300 hover:bg-stone-100 dark:hover:bg-zinc-800 disabled:opacity-35"
                      >
                        <RotateCw className="h-3.5 w-3.5" aria-hidden="true" />
                      </button>
                      {onAdjustCrops && (
                        <button
                          type="button"
                          onClick={() => onAdjustCrops(page.id)}
                          disabled={isConverting}
                          aria-label={`Adjust crops for page ${index + 1}`}
                          title="Adjust logo & figure crops"
                          className="inline-flex h-8 items-center gap-1 rounded border border-stone-200 dark:border-zinc-700 px-2 text-[11px] font-medium text-stone-700 dark:text-stone-200 hover:bg-stone-100 dark:hover:bg-zinc-800 disabled:opacity-35"
                        >
                          <Crop className="h-3.5 w-3.5" aria-hidden="true" />
                          <span>Crops</span>
                        </button>
                      )}
                      <button
                        type="button"
                        onClick={() => onRemovePage(page.id)}
                        disabled={isConverting}
                        aria-label={`Remove page ${index + 1}: ${page.fileName}`}
                        title="Remove photo"
                        className="ml-auto inline-flex h-8 w-8 items-center justify-center rounded border border-stone-200 dark:border-zinc-700 text-stone-500 hover:border-red-300 hover:text-red-700 dark:text-stone-400 dark:hover:border-red-800 dark:hover:text-red-400 disabled:opacity-35"
                      >
                        <Trash2 className="h-3.5 w-3.5" aria-hidden="true" />
                      </button>
                    </div>
                  </div>
                </div>
              </li>
            ))}
          </ul>
        )}
      </div>

      {/* Footer primary Convert CTA */}
      <div className="border-t border-stone-200 dark:border-zinc-800 bg-white dark:bg-zinc-950 px-5 py-3.5">
        <div className="flex items-center gap-2">
          <button
            type="button"
            disabled={pages.length === 0 || isConverting}
            onClick={hasPartialProgress ? onConvertPending : onConvertAll}
            className="flex-1 inline-flex h-10 items-center justify-center gap-2 rounded-md bg-[#283668] px-4 text-sm font-medium text-white transition-colors hover:bg-[#1d2850] disabled:cursor-not-allowed disabled:opacity-45 dark:bg-[#3b52a0] dark:hover:bg-[#4b63b8]"
          >
            {isConverting && <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" />}
            <span>
              {isConverting
                ? 'Converting pages...'
                : hasPartialProgress
                  ? errorCount === pendingCount
                    ? `Retry ${errorCount} failed`
                    : `Convert ${pendingCount} remaining`
                  : pages.length > 1
                    ? completedCount === pages.length
                      ? `Re-convert ${pages.length} photos`
                      : `Convert ${pages.length} photos`
                    : completedCount === 1
                      ? 'Re-convert'
                      : 'Convert'}
            </span>
          </button>

          {completedCount > 0 && (
            <button
              type="button"
              onClick={onOpenEditor}
              className="inline-flex h-10 items-center justify-center rounded-md border border-stone-300 dark:border-zinc-700 px-3.5 text-sm font-medium text-stone-800 dark:text-stone-200 transition-colors hover:bg-stone-50 dark:hover:bg-zinc-900 whitespace-nowrap"
            >
              Edit text
            </button>
          )}
        </div>
        {hasPartialProgress && !isConverting && (
          <div className="mt-2 flex items-center justify-between text-[11px] text-stone-500 dark:text-stone-400">
            <span>Already-converted pages are kept.</span>
            <button
              type="button"
              onClick={onConvertAll}
              className="underline underline-offset-2 hover:text-stone-800 dark:hover:text-stone-200"
            >
              Re-convert all
            </button>
          </div>
        )}
      </div>
    </div>
  );
}
