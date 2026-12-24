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
          <strong key={key} className="font-bold">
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
          <span key={key} className="underline underline-offset-2 decoration-[1px]">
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

function CheckboxGlyph() {
  return (
    <span
      aria-hidden="true"
      className="inline-block h-[0.76em] w-[0.76em] shrink-0 translate-y-[0.06em] border border-[#222222] bg-transparent mr-1.5"
    />
  );
}

export function BlockRenderer({
  block,
  style,
  assets,
  applyStyleOverride = false,
  fitScale = 1,
  allowFloatBeside = false,
}: {
  block: DocumentBlock;
  style: StyleProfile;
  assets?: DocumentAssets;
  applyStyleOverride?: boolean;
  fitScale?: number;
  allowFloatBeside?: boolean;
}) {
  const accent =
    applyStyleOverride && /^#[0-9a-fA-F]{6}$/.test(style.accentColor)
      ? style.accentColor
      : '#141414';
  const fs = style.fontSizePt * fitScale;

  switch (block.type) {
    case 'pageBorder':
    case 'footerBlock':
    case 'pageBreak':
      return null;

    case 'logo': {
      const imgSrc = assets?.[block.assetId];
      const alignClass =
        block.align === 'left'
          ? 'justify-start'
          : block.align === 'right'
            ? 'justify-end'
            : 'justify-center';
      if (!isSafeImageDataUrl(imgSrc)) {
        return block.alt ? (
          <div className="a4-block clear-both mb-3 text-center text-[0.9em] text-[#444444]">
            {block.alt}
          </div>
        ) : null;
      }
      return (
        <div className={`a4-block clear-both mb-2.5 flex ${alignClass}`}>
          <img
            src={imgSrc}
            alt={block.alt || 'University header logo'}
            className="block w-auto max-w-[82%] object-contain mix-blend-multiply"
            style={{ maxHeight: `${Math.round(92 * fitScale)}px` }}
          />
        </div>
      );
    }

    case 'headerBlock': {
      const leftLogoSrc = block.leftLogoAssetId ? assets?.[block.leftLogoAssetId] : undefined;
      const rightLogoSrc = block.rightLogoAssetId ? assets?.[block.rightLogoAssetId] : undefined;
      const leftBoxClass =
        block.leftBox === 'dashed'
          ? 'border border-dashed border-[#333333] px-3 py-2'
          : block.leftBox === 'solid'
            ? 'border border-[#333333] px-3 py-2'
            : '';
      const rightBoxClass =
        block.rightBox === 'dashed'
          ? 'border border-dashed border-[#333333] px-3 py-2'
          : block.rightBox === 'solid'
            ? 'border border-[#333333] px-3 py-2'
            : '';

      return (
        <div
          className="a4-block clear-both mb-3.5 flex items-start justify-between gap-4"
          style={{
            fontSize: `${(fs * 0.92).toFixed(2)}pt`,
            lineHeight: 1.28,
            color: accent,
          }}
        >
          <div
            className={`max-w-[52%] ${block.leftBox ? 'text-left' : 'text-left'} ${leftBoxClass}`}
          >
            {isSafeImageDataUrl(leftLogoSrc) && (
              <img
                src={leftLogoSrc}
                alt="Left header logo"
                className="mb-1 block w-auto max-w-full object-contain mix-blend-multiply"
                style={{ maxHeight: `${Math.round(78 * fitScale)}px` }}
              />
            )}
            {block.left.map((line, idx) => (
              <div key={`${block.id}_l_${idx}`}>
                {renderInlineNodes(parseInlineSegments(line), `${block.id}_l_${idx}`)}
              </div>
            ))}
          </div>

          <div
            className={`ml-auto max-w-[48%] ${
              rightLogoSrc ? 'flex flex-col items-end' : 'text-right'
            } ${rightBoxClass}`}
          >
            {isSafeImageDataUrl(rightLogoSrc) && (
              <img
                src={rightLogoSrc}
                alt="Right header logo"
                className="block w-auto max-w-full object-contain mix-blend-multiply"
                style={{ maxHeight: `${Math.round(80 * fitScale)}px` }}
              />
            )}
            {block.right.map((line, idx) => (
              <div key={`${block.id}_r_${idx}`}>
                {renderInlineNodes(parseInlineSegments(line), `${block.id}_r_${idx}`)}
              </div>
            ))}
          </div>
        </div>
      );
    }

    case 'title': {
      const hasInlineStyle = /\\(?:textbf|textit|emph|underline)\{/.test(block.content);
      return (
        <header
          className={`a4-block a4-heading clear-both mb-1.5 ${
            applyStyleOverride && style.titleAlignment === 'left' ? 'text-left' : 'text-center'
          } ${applyStyleOverride && style.titleRule ? 'pb-2 border-b' : ''}`}
          style={{
            borderColor: applyStyleOverride && style.titleRule ? accent : undefined,
          }}
        >
          <h1
            className={`${hasInlineStyle ? 'font-normal' : 'font-bold'} tracking-tight`}
            style={{
              fontSize: `${(fs * 1.48).toFixed(2)}pt`,
              color: accent,
              lineHeight: 1.24,
            }}
          >
            {renderInlineNodes(parseInlineSegments(block.content), block.id)}
          </h1>
        </header>
      );
    }

    case 'subtitle':
      return (
        <p
          className={`a4-block clear-both mb-2.5 ${
            applyStyleOverride && style.titleAlignment === 'left' ? 'text-left' : 'text-center'
          }`}
          style={{ fontSize: `${(fs * 1.12).toFixed(2)}pt`, color: accent, lineHeight: 1.3 }}
        >
          {renderInlineNodes(parseInlineSegments(block.content), block.id)}
        </p>
      );

    case 'meta':
      return (
        <p
          className={`a4-block clear-both mb-3 ${
            applyStyleOverride && style.titleAlignment === 'left' ? 'text-left' : 'text-center'
          }`}
          style={{ fontSize: `${(fs * 0.92).toFixed(2)}pt`, color: '#333333' }}
        >
          {renderInlineNodes(parseInlineSegments(block.content), block.id)}
        </p>
      );

    case 'exercise': {
      const hasUnderline = applyStyleOverride
        ? style.exerciseHeadingStyle === 'underline'
        : true;
      return (
        <h2
          className={`a4-block a4-heading ${allowFloatBeside ? '' : 'clear-both'} mt-2.5 mb-1.5 font-bold ${
            applyStyleOverride && style.exerciseHeadingStyle === 'rule-below'
              ? 'border-b pb-0.5'
              : applyStyleOverride && style.exerciseHeadingStyle === 'boxed'
                ? 'inline-block border px-2 py-0.5'
                : ''
          }`}
          style={{
            fontSize: `${(fs * 1.08).toFixed(2)}pt`,
            color: accent,
            borderColor: accent,
          }}
        >
          <span
            className={
              hasUnderline ? 'underline underline-offset-3 decoration-[1.1px]' : ''
            }
          >
            {renderInlineNodes(parseInlineSegments(block.label), `${block.id}_lbl`)}
          </span>
          {block.title && (
            <span className="ml-1.5 font-normal">
              {renderInlineNodes(parseInlineSegments(block.title), `${block.id}_t`)}
            </span>
          )}
        </h2>
      );
    }

    case 'heading': {
      const mult = block.level === 1 ? 1.2 : block.level === 2 ? 1.08 : 1.02;
      return (
        <h3
          className="a4-block a4-heading clear-both mt-3 mb-1.5 font-bold"
          style={{ fontSize: `${(fs * mult).toFixed(2)}pt`, color: accent }}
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
        <p className="a4-block mb-1">
          <strong className="font-bold mr-1" style={{ color: accent }}>
            {formatQuestionLabel(block.label, style, block.rawPrefix, applyStyleOverride)}
          </strong>
          {renderInlineNodes(parseInlineSegments(block.content), block.id)}
        </p>
      );

    case 'subquestion':
      return (
        <p className="a4-block mb-1 pl-4">
          <strong className="font-semibold mr-1">
            {formatSubquestionLabel(block.label, style, block.rawPrefix, applyStyleOverride)}
          </strong>
          {renderInlineNodes(parseInlineSegments(block.content), block.id)}
        </p>
      );

    case 'checkboxItem':
      return (
        <div className="a4-block mb-0.5 pl-3 flex items-baseline">
          <CheckboxGlyph />
          <span className="min-w-0 flex-1">
            {renderInlineNodes(parseInlineSegments(block.content), block.id)}
          </span>
        </div>
      );

    case 'choiceGrid':
      return (
        <div
          className="a4-block my-1 pl-2.5 grid gap-x-3 gap-y-1"
          style={{ gridTemplateColumns: `repeat(${block.cols}, minmax(0, 1fr))` }}
        >
          {block.items.map((item, idx) => (
            <div key={`${block.id}_${idx}`} className="flex items-baseline min-w-0">
              {block.checkbox && <CheckboxGlyph />}
              <span className="min-w-0 flex-1">
                {renderInlineNodes(parseInlineSegments(item), `${block.id}_${idx}`)}
              </span>
            </div>
          ))}
        </div>
      );

    case 'dottedLines':
      return (
        <div className="a4-block clear-both my-2 space-y-0">
          {Array.from({ length: block.count }).map((_, idx) => (
            <div
              key={`${block.id}_${idx}`}
              className="w-full border-b border-dotted border-[#222222]"
              style={{ height: `${Math.round(19 * fitScale)}px` }}
            />
          ))}
        </div>
      );

    case 'columns':
      return (
        <div
          className="a4-block clear-both my-2 grid items-start"
          style={{
            gridTemplateColumns: `repeat(${block.count}, minmax(0, 1fr))`,
            gap: block.rule ? '0' : '16px',
          }}
        >
          {block.columns.map((colBlocks, colIdx) => (
            <div
              key={`${block.id}_c_${colIdx}`}
              className={`min-w-0 ${
                block.rule && colIdx > 0 ? 'border-l border-[#333333] pl-3.5' : ''
              } ${block.rule && colIdx < block.columns.length - 1 ? 'pr-3.5' : ''}`}
            >
              {colBlocks.map((inner) => (
                <BlockRenderer
                  key={inner.id}
                  block={inner}
                  style={style}
                  assets={assets}
                  applyStyleOverride={applyStyleOverride}
                  fitScale={fitScale}
                />
              ))}
            </div>
          ))}
        </div>
      );

    case 'displayMath':
      return (
        <div
          className={`a4-block my-1.5 flex items-center gap-3 ${
            applyStyleOverride && style.displayMathAlignment === 'left-indent'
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
        <div className="a4-block my-2.5 border border-[#c8c8c4] bg-[#f7f7f5] px-3.5 py-2">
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
          className={`a4-block mb-2 pl-6 space-y-0.5 ${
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
        <div className="a4-block my-2 flex flex-col items-center">
          <div className="max-w-full overflow-x-auto">
            <table className="border-collapse text-[0.94em]" style={{ color: accent }}>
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
                            style={{ borderTop, borderBottom, borderLeft, borderRight }}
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
            <p className="mt-1 text-center italic text-[0.88em] text-[#444444]">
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
                ? 'a4-block float-right ml-3.5 mb-2 mt-0.5 w-[35%] max-w-[235px] text-center'
                : 'a4-block clear-both my-2.5 mx-auto max-w-[78%] text-center'
            }
          >
            <img
              src={imgSrc}
              alt={block.caption || block.description}
              className="mx-auto block w-auto max-w-full object-contain mix-blend-multiply"
              style={{
                maxHeight: `${Math.round((isRight ? 200 : 230) * fitScale)}px`,
              }}
            />
            {block.caption && (
              <figcaption
                className="mt-1 text-center text-[0.88em]"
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
        <figure className="a4-block clear-both my-3 mx-auto max-w-[86%] border border-dashed border-[#8a8a86] bg-[#fafaf8] px-4 py-3 text-center">
          <p
            className="text-[0.84em] font-semibold uppercase tracking-wide"
            style={{ color: accent }}
          >
            {block.caption ? `${badgeLabel} — ${block.caption}` : `${badgeLabel} (à insérer)`}
          </p>
          <p className="mt-1 text-[0.88em] italic text-[#444444] leading-snug">
            {renderInlineNodes(parseInlineSegments(block.description), `${block.id}_desc`)}
          </p>
        </figure>
      );
    }

    case 'divider':
      return <hr className="a4-block clear-both my-2.5 border-t border-[#333333]" />;
  }
}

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
  /** Optional ref to active A4 article element for Compare magnifier */
  onSheetElement?: (el: HTMLElement | null) => void;
  hideToolbar?: boolean;
}

function ScaledA4Sheet({
  pageNumber,
  zoom,
  styleProfile,
  bodyBlocks,
  pageFooter,
  assets,
  fitScale,
  hasPageBorder,
  pageBorderStyle,
  applyStyleExample,
  onSheetElement,
}: {
  pageNumber: number;
  zoom: number;
  styleProfile: StyleProfile;
  bodyBlocks: DocumentBlock[];
  pageFooter: DocumentBlock | undefined;
  assets?: DocumentAssets;
  fitScale: number;
  hasPageBorder: boolean;
  pageBorderStyle?: 'solid' | 'double' | 'thin';
  applyStyleExample: boolean;
  onSheetElement?: (el: HTMLElement | null) => void;
}) {
  const articleRef = useRef<HTMLElement>(null);
  const [naturalHeight, setNaturalHeight] = useState(1123);

  useEffect(() => {
    const el = articleRef.current;
    onSheetElement?.(el);
    return () => {
      if (onSheetElement) onSheetElement(null);
    };
  }, [onSheetElement]);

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
  }, [bodyBlocks, styleProfile, pageFooter, assets, fitScale, hasPageBorder]);

  const effectiveMargins = applyStyleExample
    ? styleProfile.marginsMm
    : { top: 12, right: 12, bottom: 13, left: 12 };

  const borderClass = hasPageBorder
    ? pageBorderStyle === 'double'
      ? 'border-[3px] border-double border-[#1a1a1a]'
      : pageBorderStyle === 'thin'
        ? 'border border-[#333333]'
        : 'border-[1.4px] border-[#1a1a1a]'
    : '';

  const footerRuleClass =
    pageFooter && pageFooter.type === 'footerBlock'
      ? pageFooter.rule === 'double'
        ? 'border-t-[3px] border-double border-[#222222] pt-1'
        : pageFooter.rule === 'single'
          ? 'border-t border-[#222222] pt-1'
          : ''
      : '';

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
        data-preview-page={pageNumber}
        aria-label={`Typeset page ${pageNumber}`}
        className={`a4-paper ${
          applyStyleExample && styleProfile.fontFamily === 'sans' ? 'font-ui' : 'font-doc-serif'
        } relative origin-top-left`}
        style={{
          width: '794px',
          minHeight: '1123px',
          transform: `scale(${zoom})`,
          paddingTop: `${effectiveMargins.top}mm`,
          paddingRight: `${effectiveMargins.right}mm`,
          paddingBottom: `${effectiveMargins.bottom}mm`,
          paddingLeft: `${effectiveMargins.left}mm`,
          fontSize: `${(styleProfile.fontSizePt * fitScale).toFixed(2)}pt`,
          lineHeight: Math.max(1.22, styleProfile.lineHeight * (fitScale < 0.9 ? 0.95 : 1)),
        }}
      >
        <div
          className={`relative flex flex-col ${
            hasPageBorder ? `${borderClass} px-5 pt-4 pb-3 min-h-[1025px]` : 'min-h-[1025px]'
          }`}
        >
          {applyStyleExample && styleProfile.showHeaderRule && (
            <div aria-hidden="true" className="mb-3 border-b border-[#c8c8c4]" />
          )}

          <div
            className={`flex-1 after:content-[''] after:block after:clear-both ${
              applyStyleExample && styleProfile.columns === 2
                ? 'columns-2 gap-6 [column-fill:balance]'
                : ''
            } ${pageFooter ? 'pb-8' : ''}`}
          >
            {bodyBlocks.map((block, bIdx) => {
              const prev = bIdx > 0 ? bodyBlocks[bIdx - 1] : null;
              const allowFloatBeside = Boolean(
                prev && prev.type === 'figure' && prev.align === 'right'
              );
              return (
                <BlockRenderer
                  key={block.id}
                  block={block}
                  style={styleProfile}
                  assets={assets}
                  applyStyleOverride={applyStyleExample}
                  fitScale={fitScale}
                  allowFloatBeside={allowFloatBeside}
                />
              );
            })}
          </div>

          {pageFooter && pageFooter.type === 'footerBlock' ? (
            <footer
              className={`mt-auto flex items-center justify-between gap-4 text-[9pt] text-[#222222] ${footerRuleClass}`}
            >
              <span className="text-left">
                {renderInlineNodes(parseInlineSegments(pageFooter.left), `${pageFooter.id}_l`)}
              </span>
              <span className="text-right shrink-0 tabular-nums">
                {renderInlineNodes(parseInlineSegments(pageFooter.right), `${pageFooter.id}_r`)}
              </span>
            </footer>
          ) : applyStyleExample && styleProfile.showPageNumbers ? (
            <footer className="mt-auto pt-3 text-center text-[9.5pt] text-[#555555] tabular-nums">
              {pageNumber}
            </footer>
          ) : null}
        </div>
      </article>
    </div>
  );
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
  hideToolbar = false,
}: DocumentPreviewProps) {
  const [zoom, setZoom] = useState(defaultZoom);
  const containerRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    setZoom(defaultZoom);
  }, [defaultZoom]);

  const blocks = useMemo(() => parseDocumentSource(source), [source]);
  const pages = useMemo(
    () => paginateBlocks(blocks, styleProfile, autoFitOnePage),
    [blocks, styleProfile, autoFitOnePage]
  );

  const visiblePages = useMemo(() => {
    if (!singlePageNumber) return pages;
    const found = pages.find((p) => p.pageNumber === singlePageNumber);
    return found ? [found] : pages.slice(0, 1);
  }, [pages, singlePageNumber]);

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

  const isEmpty = source.trim().length === 0;

  return (
    <div className="flex h-full flex-col bg-[#e9e8e3] dark:bg-[#0d0e11]">
      {!hideToolbar && (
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
              {applyStyleExample && styleProfile.source === 'extracted'
                ? 'Custom style'
                : 'Photo layout'}
            </span>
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
          <div className="print-only-container flex flex-col items-center gap-6">
            {visiblePages.map((page) => {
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
                  fitScale={page.fitScale}
                  hasPageBorder={page.hasPageBorder}
                  pageBorderStyle={page.pageBorderStyle}
                  applyStyleExample={applyStyleExample}
                  onSheetElement={page.pageNumber === visiblePages[0]?.pageNumber ? onSheetElement : undefined}
                />
              );
            })}
          </div>
        )}
      </div>
    </div>
  );
}
