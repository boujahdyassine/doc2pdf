import React, { useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import katex from 'katex';
import 'katex/dist/katex.min.css';
import { FileText, Minus, Plus } from 'lucide-react';
import type {
  DocumentAssets,
  DocumentBlock,
  FooterRuleStyle,
  HeaderBoxStyle,
  StyleProfile,
} from '../core/documentModel';
import { parseDocumentSource, parseInlineSegments } from '../core/latexParser';
import {
  formatQuestionLabel,
  formatSubquestionLabel,
  paginateBlocks,
  type PaginatedPage,
} from '../core/pagination';
import { unescapeTextPunctuation } from '../core/structuredLayout';
import { isSafeImageDataUrl } from '../utils/imageCrop';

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
  /** Optional callback triggered whenever rendered pages change */
  onRenderVersionChange?: (version: number) => void;
  hideToolbar?: boolean;
}

const A4_WIDTH_PX = 794; // 210mm @ 96dpi
const A4_HEIGHT_PX = 1123; // 297mm @ 96dpi
const MM_TO_PX = 96 / 25.4;

function getEffectiveStyle(style: StyleProfile, applyStyleExample: boolean): StyleProfile {
  if (applyStyleExample) return style;
  return {
    source: 'default',
    summary: style.summary,
    fontFamily: 'serif',
    fontSizePt: 10.2,
    lineHeight: 1.32,
    marginsMm: { top: 11, right: 12, bottom: 12, left: 12 },
    titleAlignment: 'center',
    titleRule: false,
    exerciseHeadingStyle: 'underline',
    accentColor: '#141414',
    questionNumberStyle: 'dot',
    subquestionStyle: 'paren-letter',
    displayMathAlignment: 'center',
    showPageNumbers: false,
    showHeaderRule: false,
    columns: 1,
  };
}

function safeAccent(color: string | undefined): string {
  return color && /^#[0-9a-fA-F]{6}$/.test(color) ? color : '#141414';
}

function KatexMath({ latex, display }: { latex: string; display: boolean }) {
  const html = useMemo(() => {
    const cleaned = (latex || '')
      .replace(/[\u00A0\u202F]/g, ' ')
      .replace(/\u2212/g, '-')
      .replace(/\[(illisible|illegible)\]/gi, '\\text{[illisible]}')
      .replace(/\\&/g, '&')
      .trim();
    if (!cleaned) return '';
    try {
      return katex.renderToString(cleaned, {
        displayMode: display,
        throwOnError: false,
        strict: 'ignore',
        trust: false,
      });
    } catch {
      return '';
    }
  }, [latex, display]);

  if (!html) {
    return (
      <span className="font-doc-serif italic text-stone-700">{latex}</span>
    );
  }

  return (
    <span
      className={display ? 'block w-full' : 'inline'}
      // Safe: KaTeX output with trust: false and throwOnError: false
      dangerouslySetInnerHTML={{ __html: html }}
    />
  );
}

function InlineRichText({ text }: { text: string }) {
  const clean = useMemo(() => unescapeTextPunctuation(text || ''), [text]);
  const segments = useMemo(() => parseInlineSegments(clean), [clean]);

  return (
    <>
      {segments.map((seg, idx) => {
        switch (seg.type) {
          case 'text':
            return <React.Fragment key={idx}>{seg.value}</React.Fragment>;
          case 'bold':
            return (
              <strong key={idx} className="font-bold">
                <InlineRichText text={seg.value} />
              </strong>
            );
          case 'italic':
            return (
              <em key={idx} className="italic">
                <InlineRichText text={seg.value} />
              </em>
            );
          case 'underline':
            return (
              <span key={idx} className="underline underline-offset-2 decoration-[0.8px]">
                <InlineRichText text={seg.value} />
              </span>
            );
          case 'code':
            return (
              <code
                key={idx}
                className="font-mono text-[0.86em] bg-stone-100/80 px-0.5 whitespace-pre-wrap [font-variant-ligatures:none]"
              >
                {seg.value}
              </code>
            );
          case 'illisible':
            return (
              <span key={idx} className="illisible-mark">
                {seg.value}
              </span>
            );
          case 'math':
            return <KatexMath key={idx} latex={seg.value} display={false} />;
        }
      })}
    </>
  );
}

function renderDottedFillLine(raw: string): React.ReactNode {
  const parts = raw.trim().split(/(\.{4,})/);
  return (
    <span className="inline-flex w-full items-baseline gap-1 min-w-0">
      {parts.map((part, idx) => {
        if (/^\.{4,}$/.test(part)) {
          return (
            <span
              key={idx}
              aria-hidden="true"
              className="flex-1 min-w-[24px] border-b border-dotted border-stone-700 translate-y-[-2px]"
            />
          );
        }
        return part.trim() ? (
          <span key={idx} className="shrink-0">
            <InlineRichText text={part.trim()} />
          </span>
        ) : null;
      })}
    </span>
  );
}

function HeaderCell({
  lines,
  logoUrl,
  boxStyle,
  align,
  accent,
}: {
  lines: string[];
  logoUrl?: string;
  boxStyle?: HeaderBoxStyle;
  align: 'left' | 'right';
  accent: string;
}) {
  const borderClass =
    boxStyle === 'dashed'
      ? 'border border-dashed px-2.5 py-1.5'
      : boxStyle === 'solid'
        ? 'border border-solid px-2.5 py-1.5'
        : 'py-0.5';

  return (
    <div
      style={{
        borderColor: boxStyle === 'dashed' || boxStyle === 'solid' ? accent : undefined,
        textAlign: align,
      }}
      className={`w-full text-[0.9em] leading-[1.32] ${borderClass}`}
    >
      {logoUrl && (
        <img
          src={logoUrl}
          alt="Institution logo"
          className={`max-h-[70px] w-auto max-w-full object-contain mb-1 ${
            align === 'right' ? 'ml-auto' : ''
          }`}
        />
      )}
      {lines.map((line, i) => (
        <div key={i}>
          <InlineRichText text={line} />
        </div>
      ))}
    </div>
  );
}

function CheckboxGlyph({ accent }: { accent: string }) {
  return (
    <span
      aria-hidden="true"
      style={{ borderColor: accent }}
      className="inline-block h-[8.5px] w-[8.5px] shrink-0 border-[1px] bg-white translate-y-[1px]"
    />
  );
}

function ExerciseHeading({
  label,
  title,
  style,
  useStyleOverride,
}: {
  label: string;
  title?: string;
  style: StyleProfile;
  useStyleOverride: boolean;
}) {
  const accent = safeAccent(style.accentColor);
  const cleanLabel = unescapeTextPunctuation(label).trim();
  const cleanTitle = title ? unescapeTextPunctuation(title).trim() : '';
  const hasColon = cleanTitle && !/[:\-–—]\s*$/.test(cleanLabel);
  const mode = useStyleOverride ? style.exerciseHeadingStyle : 'underline';

  if (mode === 'boxed') {
    return (
      <div
        style={{ borderColor: accent, color: accent }}
        className="a4-heading mt-2.5 mb-1 border-[0.8px] bg-stone-50 px-2 py-1 font-bold"
      >
        <InlineRichText text={cleanLabel} />
        {cleanTitle && (
          <>
            {hasColon ? ' : ' : ' '}
            <InlineRichText text={cleanTitle} />
          </>
        )}
      </div>
    );
  }

  if (mode === 'rule-below') {
    return (
      <div
        style={{ borderBottomColor: accent, color: accent }}
        className="a4-heading mt-2.5 mb-1 border-b-[0.8px] pb-0.5 font-bold"
      >
        <InlineRichText text={cleanLabel} />
        {cleanTitle && (
          <>
            {hasColon ? ' : ' : ' '}
            <InlineRichText text={cleanTitle} />
          </>
        )}
      </div>
    );
  }

  if (mode === 'bold') {
    return (
      <div style={{ color: accent }} className="a4-heading mt-2.5 mb-1 font-bold">
        <InlineRichText text={cleanLabel} />
        {cleanTitle && (
          <>
            {hasColon ? ' : ' : ' '}
            <InlineRichText text={cleanTitle} />
          </>
        )}
      </div>
    );
  }

  return (
    <div style={{ color: accent }} className="a4-heading mt-2 mb-1">
      <span className="font-bold underline underline-offset-2 decoration-[0.9px]">
        <InlineRichText text={cleanLabel} />
      </span>
      {cleanTitle && (
        <>
          {hasColon ? ' : ' : ' '}
          <InlineRichText text={cleanTitle} />
        </>
      )}
    </div>
  );
}

function FigureView({
  block,
  assets,
  inRightColumn,
}: {
  block: Extract<DocumentBlock, { type: 'figure' }>;
  assets?: DocumentAssets;
  inRightColumn: boolean;
}) {
  const rawUrl = block.assetId && assets ? assets[block.assetId] : undefined;
  const imgUrl = isSafeImageDataUrl(rawUrl) ? rawUrl : undefined;
  const caption = block.caption ? unescapeTextPunctuation(block.caption).trim() : '';

  if (imgUrl) {
    return (
      <figure className="a4-block my-1 flex flex-col items-center">
        <img
          src={imgUrl}
          alt={caption || block.description || 'Extracted figure'}
          className={`w-full object-contain ${
            inRightColumn ? 'max-h-[168px]' : 'max-h-[175px]'
          }`}
        />
        {caption && (
          <figcaption className="mt-1 text-center text-[0.84em] leading-snug">
            <InlineRichText text={caption} />
          </figcaption>
        )}
      </figure>
    );
  }

  return (
    <div className="a4-block my-1.5 rounded-none border border-dashed border-stone-400 px-3 py-2 text-center">
      <div className="text-[0.86em] font-bold">
        <InlineRichText text={caption || `Figure (${block.kind || 'diagram'})`} />
      </div>
      {block.description && (
        <div className="mt-0.5 text-[0.8em] italic text-stone-600">
          <InlineRichText text={block.description} />
        </div>
      )}
    </div>
  );
}

function TableView({ block, accent }: { block: Extract<DocumentBlock, { type: 'table' }>; accent: string }) {
  const colCount = Math.max(1, block.alignments.length, ...block.rows.map((r) => r.length));
  return (
    <div className="a4-block my-2 flex flex-col items-center">
      <table className="border-collapse text-[0.94em]">
        <tbody>
          {block.rows.map((row, rIdx) => {
            const topB = block.horizontalBorders[rIdx];
            const botB = block.horizontalBorders[rIdx + 1];
            return (
              <tr key={rIdx}>
                {Array.from({ length: colCount }, (_, cIdx) => {
                  const leftB = block.verticalBorders[cIdx];
                  const rightB = cIdx === colCount - 1 ? block.verticalBorders[colCount] : false;
                  const align =
                    block.alignments[cIdx] === 'l'
                      ? 'left'
                      : block.alignments[cIdx] === 'r'
                        ? 'right'
                        : 'center';
                  const cell = row[cIdx] || '';
                  return (
                    <td
                      key={cIdx}
                      style={{
                        textAlign: align,
                        borderTop: topB ? `0.85px solid ${accent}` : undefined,
                        borderBottom: botB ? `0.85px solid ${accent}` : undefined,
                        borderLeft: leftB ? `0.85px solid ${accent}` : undefined,
                        borderRight: rightB ? `0.85px solid ${accent}` : undefined,
                      }}
                      className={`px-2.5 py-1 ${rIdx === 0 ? 'font-bold' : ''}`}
                    >
                      <InlineRichText text={cell} />
                    </td>
                  );
                })}
              </tr>
            );
          })}
        </tbody>
      </table>
      {block.caption && (
        <div className="mt-1 text-center text-[0.84em] italic">
          <InlineRichText text={block.caption} />
        </div>
      )}
    </div>
  );
}

function renderSingleBlock(
  block: DocumentBlock,
  style: StyleProfile,
  useStyleOverride: boolean,
  assets: DocumentAssets | undefined,
  key: string
): React.ReactNode {
  const accent = safeAccent(style.accentColor);
  const mathAlign = useStyleOverride ? style.displayMathAlignment : 'center';

  switch (block.type) {
    case 'pageBorder':
    case 'pageBreak':
    case 'footerBlock':
      return null;

    case 'logo': {
      const rawUrl = assets?.[block.assetId];
      if (!isSafeImageDataUrl(rawUrl)) return null;
      const justify =
        block.align === 'left'
          ? 'justify-start'
          : block.align === 'right'
            ? 'justify-end'
            : 'justify-center';
      return (
        <div key={key} className={`mb-2 flex ${justify}`}>
          <img
            src={rawUrl}
            alt={block.alt || 'University logo'}
            className="max-h-[82px] max-w-[72%] object-contain"
          />
        </div>
      );
    }

    case 'headerBlock': {
      const leftLogo =
        block.leftLogoAssetId && isSafeImageDataUrl(assets?.[block.leftLogoAssetId])
          ? assets![block.leftLogoAssetId]
          : undefined;
      const rightLogo =
        block.rightLogoAssetId && isSafeImageDataUrl(assets?.[block.rightLogoAssetId])
          ? assets![block.rightLogoAssetId]
          : undefined;
      return (
        <div key={key} className="mb-2">
          <div className="grid grid-cols-[48%_1fr] items-center gap-3">
            <HeaderCell
              lines={block.left}
              logoUrl={leftLogo}
              boxStyle={block.leftBox}
              align="left"
              accent={accent}
            />
            <HeaderCell
              lines={block.right}
              logoUrl={rightLogo}
              boxStyle={block.rightBox}
              align="right"
              accent={accent}
            />
          </div>
          {useStyleOverride && style.showHeaderRule && (
            <hr className="mt-1.5 border-stone-400" />
          )}
        </div>
      );
    }

    case 'title': {
      const align = useStyleOverride ? style.titleAlignment : 'center';
      const hasInlineStyle = /\\(?:textbf|textit|emph|underline)\{/.test(block.content);
      return (
        <div key={key} className="mt-1.5 mb-1" style={{ textAlign: align, color: accent }}>
          <div className={`text-[1.28em] leading-snug ${hasInlineStyle ? '' : 'font-bold'}`}>
            <InlineRichText text={block.content} />
          </div>
          {useStyleOverride && style.titleRule && (
            <hr style={{ borderColor: accent }} className="mt-1 border-t-[1px]" />
          )}
        </div>
      );
    }

    case 'subtitle': {
      const align = useStyleOverride ? style.titleAlignment : 'center';
      return (
        <div
          key={key}
          style={{ textAlign: align, color: accent }}
          className="mb-2 text-[1.04em] leading-snug"
        >
          <InlineRichText text={block.content} />
        </div>
      );
    }

    case 'meta': {
      const clean = unescapeTextPunctuation(block.content).trim();
      if (!clean) return null;
      const isFillIn = /\.{4,}/.test(clean) || clean.includes('|');
      if (!isFillIn) {
        return (
          <div key={key} className="mb-2 text-center text-[0.94em]">
            <InlineRichText text={clean} />
          </div>
        );
      }
      const rows = clean
        .split(/\s*\\\\\s*|\n+|\s+[—–]\s+(?=(?:CNE|Apog[ée]e|N[°o]\s*d['’]?examen|Nom|Pr[ée]nom|Fili[èe]re|Groupe|Date)\s*:)/i)
        .map((r) => r.trim())
        .filter(Boolean);
      return (
        <div key={key} className="my-2 px-6 space-y-1.5 text-[0.95em]">
          {rows.map((row, rIdx) => {
            const pipe = row.split(/\s*\|\s*/);
            if (pipe.length === 2 && pipe[0].trim() && pipe[1].trim()) {
              return (
                <div key={rIdx} className="grid grid-cols-2 gap-6">
                  <div>{renderDottedFillLine(pipe[0])}</div>
                  <div>{renderDottedFillLine(pipe[1])}</div>
                </div>
              );
            }
            const frenchMatch = row.match(
              /^(.*?)\s+(?=(?:Pr[ée]nom|N[°o]\s*d['’]?examen|Groupe|CNE|Apog[ée]e|Fili[èe]re|Date)\s*:)/i
            );
            if (frenchMatch && frenchMatch[1].trim()) {
              const left = frenchMatch[1].trim();
              const right = row.slice(frenchMatch[0].length).trim();
              return (
                <div key={rIdx} className="grid grid-cols-2 gap-6">
                  <div>{renderDottedFillLine(left)}</div>
                  <div>{renderDottedFillLine(right)}</div>
                </div>
              );
            }
            return <div key={rIdx}>{renderDottedFillLine(row)}</div>;
          })}
        </div>
      );
    }

    case 'exercise':
      return (
        <ExerciseHeading
          key={key}
          label={block.label}
          title={block.title}
          style={style}
          useStyleOverride={useStyleOverride}
        />
      );

    case 'heading': {
      const sizeClass =
        block.level === 1 ? 'text-[1.16em]' : block.level === 2 ? 'text-[1.06em]' : 'text-[1em]';
      return (
        <div
          key={key}
          style={{ color: accent }}
          className={`a4-heading mt-2 mb-0.5 font-bold ${sizeClass}`}
        >
          <InlineRichText text={block.content} />
        </div>
      );
    }

    case 'question': {
      const lbl = formatQuestionLabel(block.label, style, block.rawPrefix, useStyleOverride);
      return (
        <div key={key} className="a4-block mt-2 mb-1">
          <span className="font-bold mr-1">{lbl}</span>
          <InlineRichText text={block.content} />
        </div>
      );
    }

    case 'subquestion': {
      const lbl = formatSubquestionLabel(block.label, style, block.rawPrefix, useStyleOverride);
      return (
        <div key={key} className="a4-block mt-1 mb-0.5 pl-4">
          <span className="font-bold mr-1">{lbl}</span>
          <InlineRichText text={block.content} />
        </div>
      );
    }

    case 'checkboxItem':
      return (
        <div key={key} className="a4-block my-1 flex items-start gap-1.5 pl-3">
          <span className="mt-[4px]">
            <CheckboxGlyph accent={accent} />
          </span>
          <div className="min-w-0 flex-1">
            <InlineRichText text={block.content} />
          </div>
        </div>
      );

    case 'choiceGrid': {
      const cols = Math.max(1, Math.min(4, Math.round(block.cols || 2)));
      return (
        <div
          key={key}
          style={{ gridTemplateColumns: `repeat(${cols}, minmax(0, 1fr))` }}
          className="a4-block my-1.5 grid gap-x-2.5 gap-y-1.5 pl-3"
        >
          {block.items.map((item, idx) => (
            <div key={idx} className="flex items-start gap-1.5 min-w-0">
              {block.checkbox && (
                <span className="mt-[4px]">
                  <CheckboxGlyph accent={accent} />
                </span>
              )}
              <div className="min-w-0 flex-1">
                <InlineRichText text={item} />
              </div>
            </div>
          ))}
        </div>
      );
    }

    case 'dottedLines':
      return (
        <div key={key} className="a4-block mt-3 mb-1.5 space-y-[19px]">
          {Array.from({ length: Math.max(1, Math.min(30, block.count)) }, (_, i) => (
            <div key={i} className="w-full border-b border-dotted border-stone-600" />
          ))}
        </div>
      );

    case 'columns': {
      const count = block.count === 3 ? 3 : 2;
      const colsSlice = block.columns.slice(0, count);
      return (
        <div
          key={key}
          style={{ gridTemplateColumns: `repeat(${count}, minmax(0, 1fr))` }}
          className="my-1 grid items-start"
        >
          {colsSlice.map((colBlocks, cIdx) => (
            <div
              key={cIdx}
              style={{
                borderLeft:
                  block.rule && cIdx > 0 ? `0.9px solid ${accent}` : undefined,
              }}
              className={`min-w-0 ${cIdx > 0 ? 'pl-3.5' : ''} ${
                cIdx < count - 1 ? 'pr-3.5' : ''
              }`}
            >
              {renderBlockSequence(colBlocks, style, useStyleOverride, assets, `${key}_c${cIdx}`)}
            </div>
          ))}
        </div>
      );
    }

    case 'paragraph':
      return (
        <p key={key} className="my-1">
          <InlineRichText text={block.content} />
        </p>
      );

    case 'codeBlock': {
      const boxed = block.boxed !== false;
      return (
        <pre
          key={key}
          style={boxed ? { borderColor: accent } : undefined}
          className={`a4-block my-1.5 overflow-x-hidden whitespace-pre-wrap break-words font-mono text-[0.74em] leading-[1.32] [font-variant-ligatures:none] ${
            boxed
              ? 'border-[0.85px] bg-stone-50/70 px-2.5 py-1.5'
              : 'px-1 py-1'
          }`}
        >
          {block.code}
        </pre>
      );
    }

    case 'displayMath': {
      const tagged = block.tag ? `${block.latex} \\tag{${block.tag}}` : block.latex;
      return (
        <div
          key={key}
          className={`a4-block my-1.5 overflow-x-auto ${
            mathAlign === 'left-indent' ? 'pl-5 text-left' : 'text-center'
          }`}
        >
          <KatexMath latex={tagged} display={true} />
        </div>
      );
    }

    case 'table':
      return <TableView key={key} block={block} accent={accent} />;

    case 'figure':
      return <FigureView key={key} block={block} assets={assets} inRightColumn={false} />;

    case 'list':
      return (
        <div key={key} className="my-1 space-y-0.5 pl-3">
          {block.items.map((it, idx) => (
            <div key={idx} className="flex items-start gap-1.5">
              <span className={`shrink-0 ${block.ordered ? 'font-bold' : ''}`}>
                {block.ordered ? `${idx + 1}.` : '–'}
              </span>
              <div className="min-w-0 flex-1">
                <InlineRichText text={it} />
              </div>
            </div>
          ))}
        </div>
      );

    case 'callout':
      return (
        <div
          key={key}
          style={{ borderLeftColor: accent }}
          className="a4-block my-1.5 border-l-2 bg-stone-50 px-2.5 py-1.5"
        >
          <div className="font-bold">
            <InlineRichText text={block.label} />
          </div>
          <div>
            <InlineRichText text={block.content} />
          </div>
        </div>
      );

    case 'divider':
      return <hr key={key} style={{ borderColor: accent }} className="my-2 border-t-[0.9px]" />;
  }
}

function renderBlockSequence(
  blocks: DocumentBlock[],
  style: StyleProfile,
  useStyleOverride: boolean,
  assets: DocumentAssets | undefined,
  keyPrefix: string
): React.ReactNode[] {
  const nodes: React.ReactNode[] = [];
  let i = 0;

  while (i < blocks.length) {
    const blk = blocks[i];
    if (blk.type === 'footerBlock' || blk.type === 'pageBorder' || blk.type === 'pageBreak') {
      i += 1;
      continue;
    }

    // Right-aligned figure BEFORE an exercise -> pair side by side!
    if (blk.type === 'figure' && blk.align === 'right') {
      const beside: DocumentBlock[] = [];
      let j = i + 1;
      let sawExercise = false;
      while (j < blocks.length) {
        const next = blocks[j];
        if (
          next.type === 'footerBlock' ||
          next.type === 'pageBorder' ||
          next.type === 'pageBreak' ||
          next.type === 'divider' ||
          next.type === 'columns' ||
          next.type === 'figure'
        ) {
          break;
        }
        if (next.type === 'exercise') {
          if (sawExercise) break;
          sawExercise = true;
          beside.push(next);
          j += 1;
          continue;
        }
        if (beside.length >= 8) break;
        beside.push(next);
        j += 1;
      }

      if (beside.length > 0) {
        nodes.push(
          <div
            key={`${keyPrefix}_pair_${i}`}
            className="a4-block my-1.5 grid grid-cols-[1fr_36%] items-center gap-3"
          >
            <div className="min-w-0 self-start">
              {beside.map((b, bi) =>
                renderSingleBlock(b, style, useStyleOverride, assets, `${keyPrefix}_pl_${i}_${bi}`)
              )}
            </div>
            <div className="min-w-0">
              <FigureView block={blk} assets={assets} inRightColumn={true} />
            </div>
          </div>
        );
        i = j;
        continue;
      }
    }

    // Exercise followed by a right-aligned figure -> pair side by side!
    if (blk.type === 'exercise') {
      let figIdx = -1;
      for (let k = i + 1; k < blocks.length && k <= i + 7; k += 1) {
        const cand = blocks[k];
        if (
          cand.type === 'exercise' ||
          cand.type === 'footerBlock' ||
          cand.type === 'pageBorder' ||
          cand.type === 'pageBreak' ||
          cand.type === 'divider' ||
          cand.type === 'columns'
        ) {
          break;
        }
        if (cand.type === 'figure' && cand.align === 'right') {
          figIdx = k;
          break;
        }
      }
      if (figIdx !== -1) {
        const beside = blocks.slice(i, figIdx);
        const figBlk = blocks[figIdx] as Extract<DocumentBlock, { type: 'figure' }>;
        nodes.push(
          <div
            key={`${keyPrefix}_epair_${i}`}
            className="a4-block my-1.5 grid grid-cols-[1fr_36%] items-center gap-3"
          >
            <div className="min-w-0 self-start">
              {beside.map((b, bi) =>
                renderSingleBlock(b, style, useStyleOverride, assets, `${keyPrefix}_epl_${i}_${bi}`)
              )}
            </div>
            <div className="min-w-0">
              <FigureView block={figBlk} assets={assets} inRightColumn={true} />
            </div>
          </div>
        );
        i = figIdx + 1;
        continue;
      }
    }

    nodes.push(renderSingleBlock(blk, style, useStyleOverride, assets, `${keyPrefix}_${i}`));
    i += 1;
  }

  return nodes;
}

function FooterView({
  left,
  right,
  rule,
  accent,
}: {
  left: string;
  right: string;
  rule?: FooterRuleStyle;
  accent: string;
}) {
  return (
    <footer className="mt-auto pt-2 text-[0.9em]">
      {rule === 'double' && (
        <div className="mb-1.5 space-y-[2px]">
          <div style={{ borderTop: `0.9px solid ${accent}` }} />
          <div style={{ borderTop: `0.9px solid ${accent}` }} />
        </div>
      )}
      {rule === 'single' && (
        <div style={{ borderTop: `0.9px solid ${accent}` }} className="mb-1.5" />
      )}
      <div className="flex items-center justify-between gap-4">
        <span>
          <InlineRichText text={left} />
        </span>
        <span className="shrink-0">
          <InlineRichText text={right} />
        </span>
      </div>
    </footer>
  );
}

function A4Sheet({
  page,
  totalPages,
  style,
  useStyleOverride,
  autoFitOnePage,
  assets,
  zoom,
  registerRef,
}: {
  page: PaginatedPage;
  totalPages: number;
  style: StyleProfile;
  useStyleOverride: boolean;
  autoFitOnePage: boolean;
  assets?: DocumentAssets;
  zoom: number;
  registerRef?: (el: HTMLElement | null) => void;
}) {
  const sheetRef = useRef<HTMLElement | null>(null);
  const innerRef = useRef<HTMLDivElement | null>(null);
  const [fitScale, setFitScale] = useState(1);

  useEffect(() => {
    registerRef?.(sheetRef.current);
    return () => registerRef?.(null);
  }, [registerRef]);

  const accent = safeAccent(style.accentColor);
  const footerBlk = page.blocks.find(
    (b): b is Extract<DocumentBlock, { type: 'footerBlock' }> => b.type === 'footerBlock'
  );
  const showDefaultNum = !footerBlk && useStyleOverride && style.showPageNumbers;

  const hasBorder = page.hasPageBorder;
  const borderMarginMm = style.marginsMm;
  const padTopPx = Math.round((borderMarginMm.top + (hasBorder ? 4 : 0)) * MM_TO_PX);
  const padRightPx = Math.round((borderMarginMm.right + (hasBorder ? 4 : 0)) * MM_TO_PX);
  const padBottomPx = Math.round((borderMarginMm.bottom + (hasBorder ? 3.5 : 0)) * MM_TO_PX);
  const padLeftPx = Math.round((borderMarginMm.left + (hasBorder ? 4 : 0)) * MM_TO_PX);

  const usableHeightPx = A4_HEIGHT_PX - padTopPx - padBottomPx - (footerBlk || showDefaultNum ? 34 : 0);

  // Measure actual rendered height and apply a single gentle scale only if taller than A4
  useLayoutEffect(() => {
    if (!autoFitOnePage || !innerRef.current) {
      setFitScale(1);
      return;
    }
    const contentH = innerRef.current.scrollHeight;
    if (contentH > usableHeightPx + 2 && contentH > 0) {
      const nextScale = Math.max(0.62, Math.min(1, Number(((usableHeightPx / contentH) * 0.99).toFixed(3))));
      setFitScale(nextScale);
    } else {
      setFitScale(1);
    }
  }, [autoFitOnePage, usableHeightPx, page.blocks, style, assets, useStyleOverride]);

  const bodyBlocks = page.blocks.filter((b) => b.type !== 'footerBlock');
  const bodyNodes = renderBlockSequence(
    bodyBlocks,
    style,
    useStyleOverride,
    assets,
    `pg${page.pageNumber}`
  );

  const fontClass =
    useStyleOverride && style.fontFamily === 'sans' ? 'font-ui' : 'font-doc-serif';

  const scaledW = Math.round(A4_WIDTH_PX * zoom);
  const scaledH = Math.round(A4_HEIGHT_PX * zoom);

  return (
    <div style={{ width: `${scaledW}px`, height: `${scaledH}px` }} className="a4-sheet-wrapper relative shrink-0">
      <article
        ref={sheetRef}
        data-preview-page={page.pageNumber}
        aria-label={`Typeset page ${page.pageNumber}`}
        style={{
          width: `${A4_WIDTH_PX}px`,
          height: `${A4_HEIGHT_PX}px`,
          transform: `scale(${zoom})`,
          transformOrigin: 'top left',
          fontSize: `${style.fontSizePt}pt`,
          lineHeight: style.lineHeight,
          color: accent,
        }}
        className={`a4-paper relative overflow-hidden bg-white select-text ${fontClass}`}
      >
        {/* Optional full-page rectangular border (Physics exams) */}
        {hasBorder && (
          <div
            aria-hidden="true"
            style={{
              top: `${borderMarginMm.top * MM_TO_PX}px`,
              right: `${borderMarginMm.right * MM_TO_PX}px`,
              bottom: `${borderMarginMm.bottom * MM_TO_PX}px`,
              left: `${borderMarginMm.left * MM_TO_PX}px`,
              borderColor: accent,
              borderWidth: page.pageBorderStyle === 'thin' ? '0.85px' : '1.3px',
              borderStyle: 'solid',
            }}
            className="pointer-events-none absolute"
          >
            {page.pageBorderStyle === 'double' && (
              <div
                style={{ borderColor: accent }}
                className="m-[2.5px] h-[calc(100%-5px)] w-[calc(100%-5px)] border-[0.75px]"
              />
            )}
          </div>
        )}

        <div
          style={{
            paddingTop: `${padTopPx}px`,
            paddingRight: `${padRightPx}px`,
            paddingBottom: `${padBottomPx}px`,
            paddingLeft: `${padLeftPx}px`,
          }}
          className="flex h-full flex-col"
        >
          <div className="flex-1 min-h-0 overflow-hidden">
            <div
              ref={innerRef}
              style={
                fitScale < 1
                  ? {
                      width: `${(100 / fitScale).toFixed(3)}%`,
                      transform: `scale(${fitScale})`,
                      transformOrigin: 'top left',
                    }
                  : undefined
              }
            >
              {useStyleOverride && style.columns === 2 ? (
                <div className="columns-2 gap-5">{bodyNodes}</div>
              ) : (
                bodyNodes
              )}
            </div>
          </div>

          {footerBlk ? (
            <FooterView
              left={footerBlk.left}
              right={footerBlk.right}
              rule={footerBlk.rule}
              accent={accent}
            />
          ) : showDefaultNum ? (
            <footer className="mt-auto pt-2 text-center text-[0.82em] text-stone-500">
              Page {page.pageNumber}
              {totalPages > 1 ? ` / ${totalPages}` : ''}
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
  onRenderVersionChange,
  hideToolbar = false,
}: DocumentPreviewProps) {
  const [zoom, setZoom] = useState(defaultZoom);
  const containerRef = useRef<HTMLDivElement>(null);
  const versionRef = useRef(0);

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

  const effStyle = useMemo(
    () => getEffectiveStyle(styleProfile, applyStyleExample),
    [styleProfile, applyStyleExample]
  );

  const allPages = useMemo(() => {
    if (isEmpty) return [];
    const ast = parseDocumentSource(source || '');
    return paginateBlocks(ast, effStyle, autoFitOnePage);
  }, [isEmpty, source, effStyle, autoFitOnePage]);

  const finalPages = useMemo(() => {
    if (typeof singlePageNumber === 'number' && singlePageNumber >= 1) {
      const hit = allPages.filter((p) => p.pageNumber === singlePageNumber);
      return hit.length > 0 ? hit : allPages.slice(0, 1);
    }
    return allPages;
  }, [allPages, singlePageNumber]);

  useEffect(() => {
    versionRef.current += 1;
    onRenderVersionChange?.(versionRef.current);
  }, [finalPages, assets, onRenderVersionChange]);

  useEffect(() => {
    const updateFit = () => {
      const el = containerRef.current;
      if (!el) return;
      const avail = el.clientWidth - 32;
      if (avail > 0 && avail < A4_WIDTH_PX) {
        setZoom(Math.max(0.38, Math.min(1, Number((avail / A4_WIDTH_PX).toFixed(2)))));
      } else {
        setZoom(defaultZoom);
      }
    };
    updateFit();
    window.addEventListener('resize', updateFit);
    return () => window.removeEventListener('resize', updateFit);
  }, [defaultZoom]);

  return (
    <div className="flex h-full flex-col bg-[#e9e8e3] dark:bg-[#0d0e11]">
      {!hideToolbar && (
        <div className="no-print flex items-center justify-between gap-3 border-b border-stone-200 dark:border-zinc-800 bg-white dark:bg-zinc-950 px-4 py-2 text-xs">
          <div className="flex items-center gap-2 text-stone-600 dark:text-stone-400 truncate">
            <span className="font-medium text-stone-900 dark:text-stone-100">
              LaTeX A4 Preview
            </span>
            <span aria-hidden="true">·</span>
            <span className="tabular-nums">
              {finalPages.length} {finalPages.length === 1 ? 'page' : 'pages'}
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

      <div
        ref={containerRef}
        className="thin-scroll print-only-container flex-1 overflow-auto p-4 sm:p-5"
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
          <div className="flex flex-col items-center gap-6">
            {finalPages.map((pg, idx) => (
              <A4Sheet
                key={`${pg.pageNumber}_${idx}`}
                page={pg}
                totalPages={allPages.length}
                style={effStyle}
                useStyleOverride={applyStyleExample}
                autoFitOnePage={autoFitOnePage}
                assets={assets}
                zoom={zoom}
                registerRef={idx === 0 ? onSheetElement : undefined}
              />
            ))}
          </div>
        )}
      </div>
    </div>
  );
}

export default DocumentPreview;
