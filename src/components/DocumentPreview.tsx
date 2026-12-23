import { useEffect, useMemo, useRef, useState } from 'react';
import katex from 'katex';
import { Minus, Plus, FileText } from 'lucide-react';
import type { DocumentAssets, DocumentBlock, InlineSegment, StyleProfile } from '../core/documentModel';
import { parseDocumentSource, parseInlineSegments } from '../core/latexParser';
import { formatQuestionLabel, formatSubquestionLabel, paginateBlocks } from '../core/pagination';
import { isSafeImageDataUrl } from '../utils/imageCrop';

function MathSpan({ latex, display }: { latex: string; display: boolean }) {
  const ref = useRef<HTMLSpanElement>(null);

  useEffect(() => {
    const el = ref.current;
    if (!el) return;
    const sanitized = latex.replace(
      /\[(illisible|illegible)\]/gi,
      '\\textcolor{#8b2635}{\\text{[illisible]}}'
    );
    try {
      katex.render(sanitized, el, {
        displayMode: display,
        throwOnError: false,
        strict: false,
        trust: false,
      });
    } catch {
      el.textContent = latex;
    }
  }, [latex, display]);

  return (
    <span
      ref={ref}
      className={display ? 'block w-full overflow-x-auto' : 'inline'}
    />
  );
}

function renderInlineNodes(segments: InlineSegment[], keyPrefix: string) {
  return segments.map((seg, idx) => {
    const key = `${keyPrefix}_${idx}`;
    switch (seg.type) {
      case 'math':
        return <MathSpan key={key} latex={seg.value} display={false} />;
      case 'bold':
        return (
          <strong key={key} className="font-semibold">
            {renderInlineNodes(parseInlineSegments(seg.value), key)}
          </strong>
        );
      case 'italic':
        return (
          <em key={key} className="italic">
            {renderInlineNodes(parseInlineSegments(seg.value), key)}
          </em>
        );
      case 'underline':
        return (
          <span key={key} className="underline underline-offset-2">
            {renderInlineNodes(parseInlineSegments(seg.value), key)}
          </span>
        );
      case 'illisible':
        return (
          <span key={key} className="illisible-mark">
            {seg.value}
          </span>
        );
      case 'text':
        return <span key={key}>{seg.value}</span>;
    }
  });
}

function BlockRenderer({
  block,
  style,
  assets,
}: {
  block: DocumentBlock;
  style: StyleProfile;
  assets?: DocumentAssets;
}) {
  const accent = /^#[0-9a-fA-F]{6}$/.test(style.accentColor)
    ? style.accentColor
    : '#141414';

  switch (block.type) {
    case 'logo': {
      const imgSrc = assets?.[block.assetId];
      if (!isSafeImageDataUrl(imgSrc)) {
        return block.alt ? (
          <div className="a4-block clear-both mb-3 text-center text-[0.9em] text-[#444444]">
            {block.alt}
          </div>
        ) : null;
      }
      return (
        <div className="a4-block clear-both mb-3 flex justify-center">
          <img
            src={imgSrc}
            alt={block.alt || 'University header logo'}
            className="block max-h-[96px] w-auto max-w-[82%] object-contain mix-blend-multiply"
          />
        </div>
      );
    }

    case 'footerBlock':
      return null;

    case 'headerBlock':
      return (
        <div
          className="a4-block clear-both mb-4 flex items-start justify-between gap-6"
          style={{
            fontSize: `${(style.fontSizePt * 0.94).toFixed(1)}pt`,
            lineHeight: 1.28,
            color: accent,
          }}
        >
          <div className="max-w-[52%] text-center">
            {block.left.map((line, idx) => (
              <div key={`${block.id}_l_${idx}`}>
                {renderInlineNodes(parseInlineSegments(line), `${block.id}_l_${idx}`)}
              </div>
            ))}
          </div>
          <div className="max-w-[48%] text-right ml-auto">
            {block.right.map((line, idx) => (
              <div key={`${block.id}_r_${idx}`}>
                {renderInlineNodes(parseInlineSegments(line), `${block.id}_r_${idx}`)}
              </div>
            ))}
          </div>
        </div>
      );

    case 'title':
      return (
        <header
          className={`a4-block a4-heading mb-4 ${
            style.titleAlignment === 'center' ? 'text-center' : 'text-left'
          } ${style.titleRule ? 'pb-2 border-b' : ''}`}
          style={{
            borderColor: style.titleRule ? accent : undefined,
          }}
        >
          <h1
            className="font-bold tracking-tight"
            style={{
              fontSize: `${(style.fontSizePt * 1.52).toFixed(1)}pt`,
              color: accent,
              lineHeight: 1.25,
            }}
          >
            {renderInlineNodes(parseInlineSegments(block.content), block.id)}
          </h1>
        </header>
      );

    case 'subtitle':
      return (
        <p
          className={`a4-block mb-1.5 ${
            style.titleAlignment === 'center' ? 'text-center' : 'text-left'
          }`}
          style={{ fontSize: `${(style.fontSizePt * 1.12).toFixed(1)}pt`, color: '#333333' }}
        >
          {renderInlineNodes(parseInlineSegments(block.content), block.id)}
        </p>
      );

    case 'meta':
      return (
        <p
          className={`a4-block mb-5 ${
            style.titleAlignment === 'center' ? 'text-center' : 'text-left'
          }`}
          style={{ fontSize: `${(style.fontSizePt * 0.88).toFixed(1)}pt`, color: '#555555' }}
        >
          {renderInlineNodes(parseInlineSegments(block.content), block.id)}
        </p>
      );

    case 'exercise': {
      return (
        <h2
          className={`a4-block a4-heading clear-both mt-3.5 mb-1.5 font-bold ${
            style.exerciseHeadingStyle === 'rule-below'
              ? 'border-b pb-0.5'
              : style.exerciseHeadingStyle === 'boxed'
                ? 'inline-block border px-2 py-0.5'
                : ''
          }`}
          style={{
            fontSize: `${(style.fontSizePt * 1.1).toFixed(1)}pt`,
            color: accent,
            borderColor: accent,
          }}
        >
          <span
            className={
              style.exerciseHeadingStyle === 'underline'
                ? 'underline underline-offset-3 decoration-[1.1px]'
                : ''
            }
          >
            {block.label}
          </span>
          {block.title && (
            <span className="ml-2 font-normal italic">
              {renderInlineNodes(parseInlineSegments(block.title), `${block.id}_t`)}
            </span>
          )}
        </h2>
      );
    }

    case 'heading': {
      const mult = block.level === 1 ? 1.24 : block.level === 2 ? 1.1 : 1.02;
      return (
        <h3
          className="a4-block a4-heading clear-both mt-4 mb-1.5 font-bold"
          style={{ fontSize: `${(style.fontSizePt * mult).toFixed(1)}pt`, color: accent }}
        >
          {renderInlineNodes(parseInlineSegments(block.content), block.id)}
        </h3>
      );
    }

    case 'paragraph':
      return (
        <p className="a4-block mb-1.5">
          {renderInlineNodes(parseInlineSegments(block.content), block.id)}
        </p>
      );

    case 'question':
      return (
        <p className="a4-block mb-1.5">
          <strong className="font-bold mr-1.5" style={{ color: accent }}>
            {formatQuestionLabel(block.label, style)}
          </strong>
          {renderInlineNodes(parseInlineSegments(block.content), block.id)}
        </p>
      );

    case 'subquestion':
      return (
        <p className="a4-block mb-1 pl-5">
          <strong className="font-semibold mr-1.5">
            {formatSubquestionLabel(block.label, style)}
          </strong>
          {renderInlineNodes(parseInlineSegments(block.content), block.id)}
        </p>
      );

    case 'displayMath':
      return (
        <div
          className={`a4-block my-2 flex items-center gap-3 ${
            style.displayMathAlignment === 'left-indent'
              ? 'justify-start pl-6'
              : 'justify-center'
          }`}
        >
          <div className={block.tag ? 'flex-1 min-w-0' : 'w-full min-w-0'}>
            <MathSpan latex={block.latex} display={true} />
          </div>
          {block.tag && (
            <span className="shrink-0 tabular-nums text-[#222222]">
              ({block.tag})
            </span>
          )}
        </div>
      );

    case 'callout':
      return (
        <div
          className="a4-block my-3.5 border border-[#d2d2cd] bg-[#f7f7f5] px-4 py-2.5"
        >
          <strong className="font-bold mr-1.5" style={{ color: accent }}>
            {block.label}.
          </strong>
          {renderInlineNodes(parseInlineSegments(block.content), block.id)}
        </div>
      );

    case 'list': {
      const ListTag = block.ordered ? 'ol' : 'ul';
      return (
        <ListTag
          className={`a4-block mb-2.5 pl-6 space-y-1 ${
            block.ordered ? 'list-decimal' : 'list-disc'
          }`}
        >
          {block.items.map((item, idx) => (
            <li key={`${block.id}_${idx}`}>
              {renderInlineNodes(parseInlineSegments(item), `${block.id}_${idx}`)}
            </li>
          ))}
        </ListTag>
      );
    }

    case 'table': {
      return (
        <div className="a4-block my-2.5 flex flex-col items-center">
          <div className="max-w-full overflow-x-auto">
            <table
              className="border-collapse text-[0.95em]"
              style={{ color: accent }}
            >
              <tbody>
                {block.rows.map((row, rIdx) => {
                  const borderTop = block.horizontalBorders[rIdx]
                    ? `1px solid ${accent}`
                    : 'none';
                  const borderBottom = block.horizontalBorders[rIdx + 1]
                    ? `1px solid ${accent}`
                    : 'none';
                  return (
                    <tr key={`${block.id}_r_${rIdx}`}>
                      {row.map((cell, cIdx) => {
                        const align = block.alignments[cIdx] || 'c';
                        const borderLeft = block.verticalBorders[cIdx]
                          ? `1px solid ${accent}`
                          : 'none';
                        const borderRight = block.verticalBorders[cIdx + 1]
                          ? `1px solid ${accent}`
                          : 'none';
                        return (
                          <td
                            key={`${block.id}_r_${rIdx}_c_${cIdx}`}
                            className={`px-2 py-1 whitespace-nowrap ${
                              align === 'l'
                                ? 'text-left'
                                : align === 'r'
                                  ? 'text-right'
                                  : 'text-center'
                            }`}
                            style={{
                              borderTop,
                              borderBottom,
                              borderLeft,
                              borderRight,
                            }}
                          >
                            {renderInlineNodes(
                              parseInlineSegments(cell),
                              `${block.id}_${rIdx}_${cIdx}`
                            )}
                          </td>
                        );
                      })}
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
          {block.caption && (
            <p className="mt-1.5 text-center italic text-[0.88em] text-[#444444]">
              {renderInlineNodes(parseInlineSegments(block.caption), `${block.id}_cap`)}
            </p>
          )}
        </div>
      );
    }

    case 'figure': {
      const imgSrc = block.assetId ? assets?.[block.assetId] : undefined;
      if (isSafeImageDataUrl(imgSrc)) {
        const isRight = block.align === 'right';
        return (
          <figure
            className={
              isRight
                ? 'a4-block float-right ml-4 mb-2 mt-1 w-[37%] max-w-[250px] text-center'
                : 'a4-block clear-both my-3 mx-auto max-w-[78%] text-center'
            }
          >
            <img
              src={imgSrc}
              alt={block.caption || block.description}
              className={`mx-auto block w-auto max-w-full object-contain mix-blend-multiply ${
                isRight ? 'max-h-[190px]' : 'max-h-[250px]'
              }`}
            />
            {block.caption && (
              <figcaption
                className="mt-1.5 text-center text-[0.9em]"
                style={{ color: accent }}
              >
                {renderInlineNodes(parseInlineSegments(block.caption), `${block.id}_cap`)}
              </figcaption>
            )}
          </figure>
        );
      }

      const badgeLabel =
        block.kind === 'graph'
          ? 'Graphique'
          : block.kind === 'diagram'
            ? 'Schéma'
            : 'Figure';
      return (
        <figure className="a4-block clear-both my-4 mx-auto max-w-[88%] border border-dashed border-[#8a8a86] bg-[#fafaf8] px-5 py-4 text-center">
          <p
            className="text-[0.85em] font-semibold uppercase tracking-wide"
            style={{ color: accent }}
          >
            {block.caption ? `${badgeLabel} — ${block.caption}` : `${badgeLabel} (à insérer)`}
          </p>
          <p className="mt-1.5 text-[0.9em] italic text-[#444444] leading-snug">
            {renderInlineNodes(parseInlineSegments(block.description), `${block.id}_desc`)}
          </p>
        </figure>
      );
    }

    case 'divider':
      return <hr className="a4-block clear-both my-3 border-t border-[#c8c8c4]" />;

    case 'pageBreak':
      return null;
  }
}

interface DocumentPreviewProps {
  source: string;
  styleProfile: StyleProfile;
  assets?: DocumentAssets;
  onLoadDemo?: () => void;
}

function ScaledA4Sheet({
  pageNumber,
  zoom,
  styleProfile,
  bodyBlocks,
  pageFooter,
  assets,
}: {
  pageNumber: number;
  zoom: number;
  styleProfile: StyleProfile;
  bodyBlocks: DocumentBlock[];
  pageFooter: DocumentBlock | undefined;
  assets?: DocumentAssets;
}) {
  const articleRef = useRef<HTMLElement>(null);
  const [naturalHeight, setNaturalHeight] = useState(1123);

  useEffect(() => {
    const el = articleRef.current;
    if (!el) return;
    const measure = () => {
      const h = Math.max(1123, Math.ceil(el.scrollHeight));
      setNaturalHeight(h);
    };
    measure();
    if (typeof ResizeObserver === 'undefined') return;
    const ro = new ResizeObserver(measure);
    ro.observe(el);
    return () => ro.disconnect();
  }, [bodyBlocks, styleProfile, pageFooter, assets]);

  const safeBottomMm = pageFooter
    ? Math.max(styleProfile.marginsMm.bottom, 16)
    : styleProfile.marginsMm.bottom;

  return (
    <div
      style={{
        width: `${Math.round(794 * zoom)}px`,
        height: `${Math.round(naturalHeight * zoom)}px`,
      }}
      className="relative shrink-0 print:w-auto print:h-auto"
    >
      <article
        ref={articleRef}
        aria-label={`Typeset page ${pageNumber}`}
        className={`a4-paper ${
          styleProfile.fontFamily === 'sans' ? 'font-ui' : 'font-doc-serif'
        } relative origin-top-left`}
        style={{
          width: '794px',
          minHeight: '1123px',
          transform: `scale(${zoom})`,
          paddingTop: `${styleProfile.marginsMm.top}mm`,
          paddingRight: `${styleProfile.marginsMm.right}mm`,
          paddingBottom: `${safeBottomMm}mm`,
          paddingLeft: `${styleProfile.marginsMm.left}mm`,
          fontSize: `${styleProfile.fontSizePt}pt`,
          lineHeight: styleProfile.lineHeight,
        }}
      >
        {styleProfile.showHeaderRule && (
          <div
            aria-hidden="true"
            className="mb-4 border-b border-[#c8c8c4]"
          />
        )}

        <div
          className={`after:content-[''] after:block after:clear-both ${
            styleProfile.columns === 2
              ? 'columns-2 gap-6 [column-fill:balance]'
              : ''
          }`}
        >
          {bodyBlocks.map((block) => (
            <BlockRenderer
              key={block.id}
              block={block}
              style={styleProfile}
              assets={assets}
            />
          ))}
        </div>

        {pageFooter && pageFooter.type === 'footerBlock' ? (
          <footer
            className="absolute bottom-5 flex items-center justify-between gap-4 text-[9pt] text-[#222222]"
            style={{
              left: `${styleProfile.marginsMm.left}mm`,
              right: `${styleProfile.marginsMm.right}mm`,
            }}
          >
            <span className="text-left">
              {renderInlineNodes(parseInlineSegments(pageFooter.left), `${pageFooter.id}_l`)}
            </span>
            <span className="text-right shrink-0 tabular-nums">
              {renderInlineNodes(parseInlineSegments(pageFooter.right), `${pageFooter.id}_r`)}
            </span>
          </footer>
        ) : styleProfile.showPageNumbers ? (
          <footer
            className="absolute inset-x-0 bottom-5 text-center text-[9.5pt] text-[#555555] tabular-nums"
          >
            {pageNumber}
          </footer>
        ) : null}
      </article>
    </div>
  );
}

export function DocumentPreview({
  source,
  styleProfile,
  assets,
  onLoadDemo,
}: DocumentPreviewProps) {
  const [zoom, setZoom] = useState(0.85);
  const containerRef = useRef<HTMLDivElement>(null);

  const blocks = useMemo(() => parseDocumentSource(source), [source]);
  const pages = useMemo(
    () => paginateBlocks(blocks, styleProfile),
    [blocks, styleProfile]
  );

  // Auto-fit zoom cleanly on narrow mobile/laptop viewports
  useEffect(() => {
    const updateFit = () => {
      const el = containerRef.current;
      if (!el) return;
      const avail = el.clientWidth - 32;
      const a4Px = 794; // 210mm at 96dpi
      if (avail > 0 && avail < a4Px) {
        setZoom(Math.max(0.4, Math.min(1, Number((avail / a4Px).toFixed(2)))));
      } else {
        setZoom(0.88);
      }
    };
    updateFit();
    window.addEventListener('resize', updateFit);
    return () => window.removeEventListener('resize', updateFit);
  }, []);

  const isEmpty = source.trim().length === 0;

  return (
    <div className="flex h-full flex-col bg-[#e9e8e3] dark:bg-[#0d0e11]">
      {/* Compact toolbar */}
      <div className="no-print flex items-center justify-between gap-3 border-b border-stone-200 dark:border-zinc-800 bg-white dark:bg-zinc-950 px-4 py-2 text-xs">
        <div className="flex items-center gap-2 text-stone-600 dark:text-stone-400 truncate">
          <span className="font-medium text-stone-900 dark:text-stone-100">
            A4 Preview
          </span>
          <span aria-hidden="true">·</span>
          <span className="tabular-nums">
            {pages.length} {pages.length === 1 ? 'page' : 'pages'}
          </span>
          <span aria-hidden="true" className="hidden sm:inline">·</span>
          <span className="hidden sm:inline">
            {styleProfile.source === 'extracted' ? 'Custom style' : 'LaTeX default'}
          </span>
        </div>

        <div className="flex items-center gap-1 shrink-0">
          <button
            type="button"
            onClick={() => setZoom((z) => Math.max(0.4, Number((z - 0.1).toFixed(2))))}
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

      {/* Preview canvas */}
      <div
        ref={containerRef}
        className="thin-scroll flex-1 overflow-auto p-4 sm:p-6"
      >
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
          <div className="print-only-container flex flex-col items-center gap-6">
            {pages.map((page) => {
              const pageFooter = page.blocks.find((b) => b.type === 'footerBlock');
              const bodyBlocks = page.blocks.filter((b) => b.type !== 'footerBlock');
              return (
                <ScaledA4Sheet
                  key={page.pageNumber}
                  pageNumber={page.pageNumber}
                  zoom={zoom}
                  styleProfile={styleProfile}
                  bodyBlocks={bodyBlocks}
                  pageFooter={pageFooter}
                  assets={assets}
                />
              );
            })}
          </div>
        )}
      </div>
    </div>
  );
}
