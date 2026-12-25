import { useEffect, useMemo, useRef, useState } from 'react';
import { AlertTriangle, FileText, Loader2, Minus, Plus } from 'lucide-react';
import type { DocumentAssets, StyleProfile } from '../core/documentModel';
import { compileTypstPreview } from '../services/typstEngine';

interface DocumentPreviewProps {
  source: string;
  styleProfile: StyleProfile;
  assets?: DocumentAssets;
  defaultZoom?: number;
  applyStyleExample?: boolean;
  autoFitOnePage?: boolean;
  onLoadDemo?: () => void;
  /** Optional filter to show only one 1-based page (used in Compare view) */
  singlePageNumber?: number;
  /** Optional ref to active A4 sheet element for Compare magnifier */
  onSheetElement?: (el: HTMLElement | null) => void;
  /** Optional callback triggered whenever the compiled SVG pages change */
  onRenderVersionChange?: (version: number) => void;
  hideToolbar?: boolean;
}

export function DocumentPreview({
  source,
  styleProfile,
  assets,
  defaultZoom = 0.88,
  applyStyleExample = false,
  autoFitOnePage = true,
  onLoadDemo,
  singlePageNumber,
  onSheetElement,
  onRenderVersionChange,
  hideToolbar = false,
}: DocumentPreviewProps) {
  const [zoom, setZoom] = useState(defaultZoom);
  const [pageSvgs, setPageSvgs] = useState<string[]>([]);
  const [totalPageCount, setTotalPageCount] = useState(0);
  const [isCompiling, setIsCompiling] = useState(false);
  const [compileError, setCompileError] = useState<string | null>(null);
  const [renderVersion, setRenderVersion] = useState(0);

  const containerRef = useRef<HTMLDivElement>(null);
  const firstSheetRef = useRef<HTMLElement | null>(null);
  const reqIdRef = useRef(0);

  useEffect(() => {
    setZoom(defaultZoom);
  }, [defaultZoom]);

  const isEmpty = useMemo(() => {
    const stripped = source
      .split(/\r?\n/)
      .filter((line) => !line.trim().startsWith('%'))
      .join('\n')
      .replace(/\\(?:newpage|pagebreak)\b/gi, '')
      .trim();
    return stripped.length === 0;
  }, [source]);

  // Create a lightweight key for assets so edits to crop images trigger recompile
  const assetsSignature = useMemo(() => {
    if (!assets) return '';
    return Object.entries(assets)
      .sort(([a], [b]) => a.localeCompare(b))
      .map(([k, v]) => `${k}:${v.length}:${v.slice(-16)}`)
      .join('|');
  }, [assets]);

  // Compile Typst source -> vector SVG pages (debounced while typing in Editor)
  useEffect(() => {
    if (isEmpty) {
      reqIdRef.current += 1;
      setPageSvgs([]);
      setTotalPageCount(0);
      setCompileError(null);
      setIsCompiling(false);
      return;
    }

    const requestId = reqIdRef.current + 1;
    reqIdRef.current = requestId;
    setIsCompiling(true);
    setCompileError(null);

    const timer = window.setTimeout(() => {
      compileTypstPreview({
        source,
        style: styleProfile,
        assets,
        applyStyleExample,
        autoFitOnePage,
        singlePageNumber,
      })
        .then((res) => {
          if (reqIdRef.current !== requestId) return;
          setPageSvgs(res.pageSvgs);
          setTotalPageCount(res.pageCount);
          setCompileError(null);
          setIsCompiling(false);
          setRenderVersion((v) => v + 1);
        })
        .catch((err) => {
          if (reqIdRef.current !== requestId) return;
          setIsCompiling(false);
          setCompileError(
            err instanceof Error
              ? err.message
              : 'Typst could not compile this document. Check your formulas for unmatched braces.'
          );
        });
    }, 180);

    return () => {
      window.clearTimeout(timer);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [isEmpty, source, styleProfile, assetsSignature, applyStyleExample, autoFitOnePage, singlePageNumber]);

  useEffect(() => {
    if (renderVersion > 0) {
      onRenderVersionChange?.(renderVersion);
    }
  }, [renderVersion, onRenderVersionChange]);

  // Notify CompareView magnifier of the active rendered A4 sheet element
  useEffect(() => {
    if (!onSheetElement) return;
    onSheetElement(firstSheetRef.current);
    return () => {
      onSheetElement(null);
    };
  }, [onSheetElement, pageSvgs, renderVersion]);

  useEffect(() => {
    const updateFit = () => {
      const el = containerRef.current;
      if (!el) return;
      const avail = el.clientWidth - 32;
      const a4Px = 794;
      if (avail > 0 && avail < a4Px) {
        setZoom(Math.max(0.38, Math.min(1, Number((avail / a4Px).toFixed(2)))));
      } else {
        setZoom(defaultZoom);
      }
    };
    updateFit();
    window.addEventListener('resize', updateFit);
    return () => window.removeEventListener('resize', updateFit);
  }, [defaultZoom]);

  const sheetWidthPx = Math.round(794 * zoom);
  const sheetHeightPx = Math.round(1123 * zoom);

  return (
    <div className="flex h-full flex-col bg-[#e9e8e3] dark:bg-[#0d0e11]">
      {!hideToolbar && (
        <div className="no-print flex items-center justify-between gap-3 border-b border-stone-200 dark:border-zinc-800 bg-white dark:bg-zinc-950 px-4 py-2 text-xs">
          <div className="flex items-center gap-2 text-stone-600 dark:text-stone-400 truncate">
            <span className="font-medium text-stone-900 dark:text-stone-100">
              Typst A4 Preview
            </span>
            <span aria-hidden="true">·</span>
            <span className="tabular-nums">
              {totalPageCount} {totalPageCount === 1 ? 'page' : 'pages'}
            </span>
            <span aria-hidden="true" className="hidden sm:inline">·</span>
            <span className="hidden sm:inline">
              {applyStyleExample && styleProfile.source === 'extracted'
                ? 'Custom style'
                : 'Photo layout'}
            </span>
            {isCompiling && (
              <span className="inline-flex items-center gap-1 text-[#283668] dark:text-[#8ea2ea]">
                <Loader2 className="h-3 w-3 animate-spin" aria-hidden="true" />
                <span>Compiling…</span>
              </span>
            )}
          </div>

          <div className="flex items-center gap-1 shrink-0">
            <button
              type="button"
              onClick={() => setZoom((z) => Math.max(0.38, Number((z - 0.1).toFixed(2))))}
              aria-label="Zoom out preview"
              className="inline-flex h-7 w-7 items-center justify-center rounded border border-stone-200 dark:border-zinc-700 text-stone-600 dark:text-stone-300 hover:bg-stone-100 dark:hover:bg-zinc-800"
            >
              <Minus className="h-3.5 w-3.5" aria-hidden="true" />
            </button>
            <span className="w-11 text-center tabular-nums text-stone-700 dark:text-stone-300">
              {Math.round(zoom * 100)}%
            </span>
            <button
              type="button"
              onClick={() => setZoom((z) => Math.min(1.4, Number((z + 0.1).toFixed(2))))}
              aria-label="Zoom in preview"
              className="inline-flex h-7 w-7 items-center justify-center rounded border border-stone-200 dark:border-zinc-700 text-stone-600 dark:text-stone-300 hover:bg-stone-100 dark:hover:bg-zinc-800"
            >
              <Plus className="h-3.5 w-3.5" aria-hidden="true" />
            </button>
          </div>
        </div>
      )}

      <div ref={containerRef} className="thin-scroll flex-1 overflow-auto p-4 sm:p-5">
        {isEmpty ? (
          <div className="no-print mx-auto mt-16 max-w-sm text-center">
            <FileText
              className="mx-auto h-8 w-8 text-stone-400 dark:text-zinc-600"
              aria-hidden="true"
            />
            <h2 className="mt-3 text-base font-semibold text-stone-800 dark:text-stone-200">
              Your typeset A4 document will appear here
            </h2>
            <p className="mt-1.5 text-sm text-stone-500 dark:text-stone-400">
              Upload printed math photos and click Convert, or load a sample French exercise sheet to explore the editor and exports.
            </p>
            {onLoadDemo && (
              <button
                type="button"
                onClick={onLoadDemo}
                className="mt-5 inline-flex h-9 items-center rounded-md border border-stone-300 dark:border-zinc-700 bg-white dark:bg-zinc-900 px-4 text-sm font-medium text-stone-800 dark:text-stone-200 transition-colors hover:bg-stone-50 dark:hover:bg-zinc-800"
              >
                Load sample French sheet
              </button>
            )}
          </div>
        ) : (
          <div className="flex flex-col items-center gap-6">
            {compileError && (
              <div
                role="alert"
                className="w-full max-w-[720px] rounded-md border border-amber-300 dark:border-amber-800 bg-amber-50 dark:bg-amber-950/50 px-4 py-3 text-xs text-amber-950 dark:text-amber-200 flex items-start gap-2.5"
              >
                <AlertTriangle className="h-4 w-4 shrink-0 mt-0.5 text-amber-700 dark:text-amber-400" />
                <div className="min-w-0">
                  <p className="font-semibold">Typst compile error</p>
                  <p className="mt-0.5 font-code break-words whitespace-pre-wrap">{compileError}</p>
                </div>
              </div>
            )}

            {pageSvgs.length === 0 && isCompiling && !compileError ? (
              <div
                style={{ width: `${sheetWidthPx}px`, height: `${sheetHeightPx}px` }}
                className="a4-paper flex flex-col items-center justify-center gap-3 text-stone-500"
              >
                <Loader2 className="h-6 w-6 animate-spin text-[#283668]" aria-hidden="true" />
                <p className="text-xs font-medium text-stone-600">
                  Preparing Typst typesetter &amp; fonts…
                </p>
              </div>
            ) : (
              pageSvgs.map((svgMarkup, idx) => {
                const pageNum = singlePageNumber || idx + 1;
                return (
                  <TypstSvgPage
                    key={`${pageNum}_${idx}`}
                    svgMarkup={svgMarkup}
                    pageNum={pageNum}
                    widthPx={sheetWidthPx}
                    heightPx={sheetHeightPx}
                    registerRef={
                      idx === 0
                        ? (el) => {
                            firstSheetRef.current = el;
                          }
                        : undefined
                    }
                  />
                );
              })
            )}
          </div>
        )}
      </div>
    </div>
  );
}

function TypstSvgPage({
  svgMarkup,
  pageNum,
  widthPx,
  heightPx,
  registerRef,
}: {
  svgMarkup: string;
  pageNum: number;
  widthPx: number;
  heightPx: number;
  registerRef?: (el: HTMLElement | null) => void;
}) {
  const hostRef = useRef<HTMLDivElement>(null);
  const [svgIssue, setSvgIssue] = useState<string | null>(null);

  useEffect(() => {
    const el = hostRef.current;
    registerRef?.(el);
    return () => {
      registerRef?.(null);
    };
  }, [registerRef]);

  useEffect(() => {
    const el = hostRef.current;
    if (!el) return;
    try {
      // eslint-disable-next-line no-control-regex
      const cleanSvg = svgMarkup
        .replace(/<script\b[\s\S]*?<\/script>/gi, '')
        .replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F]/g, '');
      const parsed = new DOMParser().parseFromString(cleanSvg, 'image/svg+xml');
      if (parsed.querySelector('parsererror')) {
        el.replaceChildren();
        setSvgIssue('Preview SVG could not be parsed. Open the Editor tab to check this page or click Re-convert.');
        return;
      }
      const svg = parsed.querySelector('svg');
      if (!svg) {
        el.replaceChildren();
        setSvgIssue('Preview SVG was empty. Open the Editor tab to verify transcribed text or click Re-convert.');
        return;
      }
      const hasInk = Boolean(
        svg.querySelector('path, use, image, rect, line, circle, ellipse, polygon, polyline, text')
      );
      const adopted = document.importNode(svg, true);
      el.replaceChildren(adopted);
      setSvgIssue(
        hasInk
          ? null
          : 'This page compiled with no visible content. Check the Editor tab or click Re-convert.'
      );
    } catch {
      el.replaceChildren();
      setSvgIssue('Failed to display preview SVG. Please retry.');
    }
  }, [svgMarkup]);

  return (
    <article
      data-preview-page={pageNum}
      aria-label={`Typeset page ${pageNum}`}
      style={{
        width: `${widthPx}px`,
        minHeight: `${heightPx}px`,
      }}
      className="a4-paper typst-svg-sheet relative shrink-0 overflow-hidden bg-white select-text"
    >
      <div ref={hostRef} className="w-full" />
      {svgIssue && (
        <div
          role="alert"
          className="absolute inset-0 flex items-center justify-center p-8 text-center text-xs text-amber-900 bg-amber-50/70"
        >
          <div className="max-w-sm rounded-md border border-amber-300 bg-white px-4 py-3 shadow-sm">
            <p className="font-semibold">No preview content rendered</p>
            <p className="mt-1 text-stone-600">{svgIssue}</p>
          </div>
        </div>
      )}
    </article>
  );
}

export default DocumentPreview;
