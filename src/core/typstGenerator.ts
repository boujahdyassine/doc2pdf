import { tex2typst } from 'tex2typst';
import type {
  DocumentAssets,
  DocumentBlock,
  FooterRuleStyle,
  HeaderBoxStyle,
  StyleProfile,
} from './documentModel';
import {
  formatQuestionLabel,
  formatSubquestionLabel,
  paginateBlocks,
  type PaginatedPage,
} from './pagination';
import { parseDocumentSource, parseInlineSegments } from './latexParser';
import { stripXmlControlChars, unescapeTextPunctuation } from './structuredLayout';

export interface TypstAssetFile {
  assetId: string;
  virtualPath: string;
  dataUrl: string;
}

export interface GeneratedTypstDocument {
  typstSource: string;
  pageCount: number;
  assets: TypstAssetFile[];
}

export function sanitizeTypstAssetFilename(assetId: string): string {
  const safe = assetId.replace(/[^a-zA-Z0-9_-]/g, '_').slice(0, 96) || 'asset';
  return `assets/${safe}.png`;
}

/**
 * Escapes Typst markup special characters in plain text while preserving "&" as plain "&".
 */
export function escapeTypstText(input: string): string {
  const plain = unescapeTextPunctuation(input);
  return plain
    .replace(/\\/g, '\\\\')
    .replace(/#/g, '\\#')
    .replace(/\$/g, '\\$')
    .replace(/@/g, '\\@')
    .replace(/\*/g, '\\*')
    .replace(/_/g, '\\_')
    .replace(/\[/g, '\\[')
    .replace(/\]/g, '\\]')
    .replace(/</g, '\\<')
    .replace(/>/g, '\\>')
    .replace(/~/g, '\\~')
    .replace(/`/g, '\\`')
    .replace(/[\u00A0\u202F]/g, ' ');
}

function escapeTypstStringLiteral(input: string): string {
  return stripXmlControlChars(input)
    .replace(/\\/g, '\\\\')
    .replace(/"/g, '\\"')
    .replace(/\n/g, '\\n');
}

/**
 * Converts a LaTeX math expression into valid Typst math mode code.
 * Handles common French exam notation, determinants, matrices, vectors, and [illisible] markers.
 */
export function latexMathToTypst(rawLatex: string, displayMode = false): string {
  let expr = (rawLatex || '').trim();
  if (!expr) return '';

  // Normalize non-breaking spaces and minus glyphs
  expr = expr
    .replace(/[\u00A0\u202F]/g, ' ')
    .replace(/\u2212/g, '-')
    .replace(/\u2010|\u2011|\u2012/g, '-');

  // Preserve [illisible] markers inside math as a visible red label
  expr = expr.replace(/\[(illisible|illegible)\]/gi, '\\text{ILLISIBLE_TOKEN}');

  // Normalize common French LaTeX aliases that tex2typst occasionally leaves raw
  expr = expr
    .replace(/\\overrightarrow\{([^}]+)\}/g, '\\vec{$1}')
    .replace(/\\vect\{([^}]+)\}/g, '\\vec{$1}')
    .replace(/\\disp\b/g, '\\displaystyle')
    .replace(/\\d?frac\s*([0-9a-zA-Z])\s*([0-9a-zA-Z])/g, '\\frac{$1}{$2}')
    .replace(/\\\//g, '/')
    .replace(/\\&/g, '&');

  // Replace left-superscript transpose like {^t}(A) or {}^{t}A with a marker tex2typst won't turn into #none^t
  expr = expr
    .replace(/\{\s*\^\s*t\s*\}\s*\(/gi, '\\text{TRANSPOSE_OPEN_TOKEN}(')
    .replace(/\{\s*\}\s*\^\s*\{\s*t\s*\}/gi, '\\text{TRANSPOSE_TOKEN}');

  let converted = '';
  try {
    converted = tex2typst(expr, {
      nonStrict: true,
      preferShorthands: true,
      keepSpaces: false,
      fracToSlash: false,
    });
  } catch {
    return `#text(style: "italic", "${escapeTypstStringLiteral(rawLatex)}")`;
  }

  // Post-process markers and fix known tex2typst quirks.
  // Keep "\/" untouched so inline slashes like \Phi(\vec{E}/S) stay inline instead of becoming vertical fractions!
  converted = converted
    .replace(/"ILLISIBLE_TOKEN"/g, '#text(fill: rgb("#8b2635"), size: 0.85em, "[illisible]")')
    .replace(/"TRANSPOSE_OPEN_TOKEN"\s*\(/g, '""^t (')
    .replace(/"TRANSPOSE_TOKEN"/g, '""^t ')
    .replace(/#none\^/g, '""^')
    .replace(/\\&/g, '&')
    .replace(/arrow\(([a-zA-Z0-9_]+)\s*([a-zA-Z0-9_]+)\)/g, 'arrow($1 $2)');

  // Fix Typst syntax edge case: `vec(` -> `arrow(`
  converted = converted.replace(/\bvec\(/g, 'arrow(');

  // Strip stray outer dollar delimiters if any
  converted = converted.replace(/^\$+|\$+$/g, '').trim();

  if (!converted) return '';
  if (displayMode) {
    return `$ ${converted} $`;
  }
  return `$${converted}$`;
}

/**
 * Recursively converts inline prose (with nested \textbf, \textit, \underline, $math$, \&, [illisible])
 * into Typst markup.
 */
export function renderTypstInline(input: string): string {
  const clean = unescapeTextPunctuation(input || '');
  const segments = parseInlineSegments(clean);
  return segments
    .map((seg) => {
      switch (seg.type) {
        case 'text':
          return escapeTypstText(seg.value);
        case 'bold':
          return `#strong[${renderTypstInline(seg.value)}]`;
        case 'italic':
          return `#emph[${renderTypstInline(seg.value)}]`;
        case 'underline':
          return `#underline[${renderTypstInline(seg.value)}]`;
        case 'illisible':
          return `#text(font: "DejaVu Sans Mono", size: 0.82em, fill: rgb("#8b2635"))[#underline(stroke: (dash: "dashed", paint: rgb("#8b2635")))[${escapeTypstText(seg.value)}]]`;
        case 'math':
          return latexMathToTypst(seg.value, false);
      }
    })
    .join('');
}

function getEffectiveStyle(style: StyleProfile, applyStyleExample: boolean): StyleProfile {
  if (applyStyleExample) {
    return style;
  }
  return {
    source: 'default',
    summary: style.summary,
    fontFamily: 'serif',
    fontSizePt: 10.2,
    lineHeight: 1.32,
    marginsMm: {
      top: 11,
      right: 12,
      bottom: 12,
      left: 12,
    },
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

function formatHexColor(hex: string | undefined): string {
  if (hex && /^#[0-9a-fA-F]{6}$/.test(hex)) return hex;
  return '#141414';
}

function renderHeaderBox(
  lines: string[],
  logoVirtualPath: string | undefined,
  boxStyle: HeaderBoxStyle | undefined,
  align: 'left' | 'right',
  accentColor: string
): string {
  const parts: string[] = [];
  if (logoVirtualPath) {
    parts.push(`#image("${logoVirtualPath}", width: 98%, height: 19mm, fit: "contain")`);
  }
  if (lines.length > 0) {
    const joined = lines.map((l) => renderTypstInline(l)).join(' \\\n    ');
    parts.push(joined);
  }
  const inner = parts.length > 0 ? parts.join(' \\\n    ') : ' ';
  const sized = `#text(size: 0.91em)[${inner}]`;
  const aligned = `#align(${align})[\n    ${sized}\n  ]`;
  if (boxStyle === 'dashed') {
    return `#block(width: 100%, inset: (x: 7pt, y: 5.5pt), stroke: (dash: "dashed", thickness: 0.75pt, paint: rgb("${accentColor}")))[\n  ${aligned}\n]`;
  }
  if (boxStyle === 'solid') {
    return `#block(width: 100%, inset: (x: 7pt, y: 5.5pt), stroke: 0.75pt + rgb("${accentColor}"))[\n  ${aligned}\n]`;
  }
  return `#block(width: 100%, inset: (y: 1pt))[\n  ${aligned}\n]`;
}

function renderMetaLine(content: string): string {
  // Preserve side-by-side student fill-in lines like "Nom : ... | Prénom : ..." or "Nom : ... Prénom : ..."
  const clean = unescapeTextPunctuation(content).trim();
  if (!clean) return '';

  const splitTwoPart = (line: string): [string, string] | null => {
    const pipe = line.split(/\s*\|\s*/);
    if (pipe.length === 2 && pipe[0].trim() && pipe[1].trim()) {
      return [pipe[0].trim(), pipe[1].trim()];
    }
    const frenchMatch = line.match(
      /^(.*?)\s+(?=(?:Pr[ée]nom|N[°o]\s*d['’]?examen|Groupe|CNE|Apog[ée]e|Fili[èe]re|Date)\s*:)/i
    );
    if (frenchMatch && frenchMatch[1].trim()) {
      const left = frenchMatch[1].trim();
      const right = line.slice(frenchMatch[0].length).trim();
      if (left && right) return [left, right];
    }
    return null;
  };

  // Replace long ASCII dot runs with crisp visual Typst dotted fill
  const formatDots = (str: string): string => {
    const cleanPart = str.trim();
    const dotParts = cleanPart.split(/(\.{4,})/);
    const cells = dotParts
      .map((part) => {
        if (/^\.{4,}$/.test(part)) {
          return `#box(width: 1fr, repeat(gap: 1.2pt)[.])`;
        }
        return part.trim() ? renderTypstInline(part.trim()) : '';
      })
      .filter(Boolean);
    return cells.join(' ');
  };

  // Split rows on explicit \\, newlines, or " — " between fill-in rows (added by latexParser)
  const rawRows = clean
    .split(/\s*\\\\\s*|\n+|\s+[—–]\s+(?=(?:CNE|Apog[ée]e|N[°o]\s*d['’]?examen|Nom|Pr[ée]nom|Fili[èe]re|Groupe|Date)\s*:)/i)
    .map((r) => r.trim())
    .filter(Boolean);

  // Check if this is a student fill-in block (dots or pipes)
  const isFillIn = /\.{4,}/.test(clean) || clean.includes('|');
  if (!isFillIn) {
    // Plain centered metadata subtitle (e.g., "Université · Licence 2 Mathématiques")
    return `#block(width: 100%, above: 1pt, below: 5pt)[#align(center)[${renderTypstInline(clean)}]]`;
  }

  const renderedRows = rawRows.map((row) => {
    const pair = splitTwoPart(row);
    if (pair) {
      return `#grid(columns: (1fr, 1fr), column-gutter: 24pt, align: left, [${formatDots(pair[0])}], [${formatDots(pair[1])}])`;
    }
    return `#block(width: 100%, above: 1pt, below: 1pt)[${formatDots(row)}]`;
  });

  return `#block(width: 100%, inset: (left: 24pt, right: 18pt), above: 4pt, below: 8pt)[\n  ${renderedRows.join('\n  #v(4pt)\n  ')}\n]`;
}

function renderExerciseHeading(
  label: string,
  title: string | undefined,
  style: StyleProfile,
  useStyleOverride: boolean
): string {
  const accent = formatHexColor(style.accentColor);
  const cleanLabel = unescapeTextPunctuation(label).trim();
  const cleanTitle = title ? unescapeTextPunctuation(title).trim() : '';
  const hasColon = cleanTitle && !/[:\-–—]\s*$/.test(cleanLabel);
  const fullLabel = cleanTitle
    ? `${cleanLabel}${hasColon ? ' : ' : ' '}${cleanTitle}`
    : cleanLabel;

  const headingMode = useStyleOverride ? style.exerciseHeadingStyle : 'underline';

  switch (headingMode) {
    case 'boxed':
      return `#block(width: 100%, above: 7pt, below: 3.5pt, inset: (x: 6pt, y: 3pt), fill: luma(246), stroke: 0.7pt + rgb("${accent}"))[#text(fill: rgb("${accent}"), weight: "bold")[${renderTypstInline(fullLabel)}]]`;
    case 'rule-below':
      return `#block(width: 100%, above: 7pt, below: 3.5pt)[#text(fill: rgb("${accent}"), weight: "bold")[${renderTypstInline(fullLabel)}]\n#v(-4pt)\n#line(length: 100%, stroke: 0.7pt + rgb("${accent}"))]`;
    case 'bold':
      return `#block(above: 7pt, below: 2.5pt)[#text(fill: rgb("${accent}"), weight: "bold")[${renderTypstInline(fullLabel)}]]`;
    case 'underline':
    default:
      if (cleanTitle) {
        return `#block(above: 6.5pt, below: 2.5pt)[#text(fill: rgb("${accent}"), weight: "bold")[#underline[${renderTypstInline(cleanLabel)}]]${hasColon ? ' : ' : ' '}#text(fill: rgb("${accent}"))[${renderTypstInline(cleanTitle)}]]`;
      }
      return `#block(above: 6.5pt, below: 2.5pt)[#text(fill: rgb("${accent}"), weight: "bold")[#underline[${renderTypstInline(cleanLabel)}]]]`;
  }
}

function renderFigureBlock(
  block: Extract<DocumentBlock, { type: 'figure' }>,
  assetMap: Map<string, string>,
  inRightColumn = false
): string {
  const virtualPath = block.assetId ? assetMap.get(block.assetId) : undefined;
  const maxH = inRightColumn ? '44mm' : '46mm';
  const caption = block.caption ? unescapeTextPunctuation(block.caption).trim() : '';

  if (virtualPath) {
    const imgCode = `#image("${virtualPath}", width: 100%, height: ${maxH}, fit: "contain")`;
    if (caption) {
      return `#block(width: 100%, breakable: false, above: 2pt, below: 3pt)[#align(center)[${imgCode}\n#v(1.5pt)\n#text(size: 0.85em)[${renderTypstInline(caption)}]]]`;
    }
    return `#block(width: 100%, breakable: false, above: 2pt, below: 3pt)[#align(center)[${imgCode}]]`;
  }

  // Fallback placeholder when image bytes aren't available yet
  const heading = caption || `Figure (${block.kind || 'diagram'})`;
  const desc = block.description ? renderTypstInline(block.description) : '';
  return `#block(width: 100%, breakable: false, inset: 7pt, stroke: (dash: "dashed", thickness: 0.65pt, paint: luma(140)), above: 4pt, below: 4pt)[#align(center)[#text(weight: "bold", size: 0.88em)[${renderTypstInline(heading)}]${desc ? ` \\\n#text(size: 0.84em, style: "italic", fill: luma(80))[${desc}]` : ''}]]`;
}

function renderTableBlock(block: Extract<DocumentBlock, { type: 'table' }>): string {
  const colCount = Math.max(1, block.alignments.length, ...block.rows.map((r) => r.length));
  const alignSpec = Array.from({ length: colCount }, (_, c) => {
    const a = block.alignments[c];
    return a === 'l' ? 'left' : a === 'r' ? 'right' : 'center';
  }).join(', ');

  const colsSpec = Array.from({ length: colCount }, () => 'auto').join(', ');
  const hBorders = block.horizontalBorders || [];
  const vBorders = block.verticalBorders || [];

  const strokeLines: string[] = [];
  for (let r = 0; r <= block.rows.length; r += 1) {
    if (hBorders[r]) {
      strokeLines.push(`table.hline(y: ${r}, stroke: 0.65pt + rgb("#141414"))`);
    }
  }
  for (let c = 0; c <= colCount; c += 1) {
    if (vBorders[c]) {
      strokeLines.push(`table.vline(x: ${c}, stroke: 0.6pt + rgb("#141414"))`);
    }
  }

  const cells: string[] = [];
  for (let r = 0; r < block.rows.length; r += 1) {
    for (let c = 0; c < colCount; c += 1) {
      const raw = block.rows[r][c] || '';
      const rendered = renderTypstInline(raw);
      cells.push(`[${r === 0 ? `#strong[${rendered}]` : rendered}]`);
    }
  }

  const tableBody = `#table(
  columns: (${colsSpec}),
  align: (${alignSpec}),
  inset: (x: 6pt, y: 4pt),
  stroke: none,
  ${strokeLines.join(',\n  ')}${strokeLines.length > 0 ? ',\n  ' : ''}${cells.join(', ')}
)`;

  const wrapped = `#align(center)[#block(breakable: false, above: 4pt, below: 4pt)[${tableBody}]]`;
  if (block.caption) {
    return `${wrapped}\n#align(center)[#text(size: 0.85em, style: "italic")[${renderTypstInline(block.caption)}]]`;
  }
  return wrapped;
}

const TYPST_CHECKBOX = `#box(width: 6.2pt, height: 6.2pt, stroke: 0.65pt + rgb("#141414"), baseline: 12%)`;

function renderSingleBlock(
  block: DocumentBlock,
  style: StyleProfile,
  useStyleOverride: boolean,
  assetMap: Map<string, string>
): string {
  const accent = formatHexColor(style.accentColor);
  const mathAlign = useStyleOverride ? style.displayMathAlignment : 'center';

  switch (block.type) {
    case 'pageBorder':
    case 'pageBreak':
    case 'footerBlock':
      return '';

    case 'logo': {
      const virtualPath = assetMap.get(block.assetId);
      if (!virtualPath) return '';
      const align = block.align === 'left' ? 'left' : block.align === 'right' ? 'right' : 'center';
      return `#align(${align})[#block(above: 0pt, below: 5pt)[#image("${virtualPath}", width: ${align === 'center' ? '72%' : '46%'}, height: 22mm, fit: "contain")]]`;
    }

    case 'headerBlock': {
      const leftLogo = block.leftLogoAssetId ? assetMap.get(block.leftLogoAssetId) : undefined;
      const rightLogo = block.rightLogoAssetId ? assetMap.get(block.rightLogoAssetId) : undefined;
      const leftCell = renderHeaderBox(block.left, leftLogo, block.leftBox, 'left', accent);
      const rightCell = renderHeaderBox(block.right, rightLogo, block.rightBox, 'right', accent);
      const ruleBelow =
        useStyleOverride && style.showHeaderRule
          ? `\n#v(2pt)\n#line(length: 100%, stroke: 0.6pt + luma(150))`
          : '';
      return `#block(width: 100%, above: 0pt, below: 6pt)[\n#grid(\n  columns: (48%, 1fr),\n  column-gutter: 12pt,\n  align: horizon,\n  [${leftCell}],\n  [${rightCell}]\n)${ruleBelow}\n]`;
    }

    case 'title': {
      const align = useStyleOverride ? style.titleAlignment : 'center';
      const hasInlineStyle = /\\(?:textbf|textit|emph|underline)\{/.test(block.content);
      const weightAttr = hasInlineStyle ? '' : ', weight: "bold"';
      const rule =
        useStyleOverride && style.titleRule
          ? `\n#v(-1pt)\n#line(length: 100%, stroke: 0.8pt + rgb("${accent}"))`
          : '';
      return `#block(width: 100%, above: 5pt, below: 3pt)[#align(${align})[#text(size: 1.28em${weightAttr}, fill: rgb("${accent}"))[${renderTypstInline(block.content)}]]${rule}]`;
    }

    case 'subtitle': {
      const align = useStyleOverride ? style.titleAlignment : 'center';
      return `#block(width: 100%, above: 1.5pt, below: 7pt)[#align(${align})[#text(size: 1.04em, fill: rgb("${accent}"))[${renderTypstInline(block.content)}]]]`;
    }

    case 'meta':
      return renderMetaLine(block.content);

    case 'exercise':
      return renderExerciseHeading(block.label, block.title, style, useStyleOverride);

    case 'heading': {
      const size = block.level === 1 ? '1.18em' : block.level === 2 ? '1.06em' : '1em';
      return `#block(above: 6pt, below: 2pt)[#text(size: ${size}, weight: "bold", fill: rgb("${accent}"))[${renderTypstInline(block.content)}]]`;
    }

    case 'question': {
      const lbl = formatQuestionLabel(block.label, style, block.rawPrefix, useStyleOverride);
      return `#block(width: 100%, above: 6.5pt, below: 2.8pt)[#strong[${escapeTypstText(lbl)}] ${renderTypstInline(block.content)}]`;
    }

    case 'subquestion': {
      const lbl = formatSubquestionLabel(block.label, style, block.rawPrefix, useStyleOverride);
      return `#block(width: 100%, inset: (left: 12pt), above: 3.5pt, below: 2.2pt)[#strong[${escapeTypstText(lbl)}] ${renderTypstInline(block.content)}]`;
    }

    case 'checkboxItem':
      return `#block(width: 100%, inset: (left: 10pt), above: 3.2pt, below: 2.6pt)[#grid(columns: (auto, 1fr), column-gutter: 5pt, align: (horizon, left), [${TYPST_CHECKBOX}], [${renderTypstInline(block.content)}])]`;

    case 'choiceGrid': {
      const cols = Math.max(1, Math.min(4, Math.round(block.cols || 2)));
      const colSpec = Array.from({ length: cols }, () => '1fr').join(', ');
      const items = block.items.map((item) => {
        if (block.checkbox) {
          return `[#grid(columns: (auto, 1fr), column-gutter: 4.5pt, align: (horizon, left), [${TYPST_CHECKBOX}], [${renderTypstInline(item)}])]`;
        }
        return `[${renderTypstInline(item)}]`;
      });
      return `#block(width: 100%, inset: (left: 10pt), above: 3.5pt, below: 4pt)[#grid(columns: (${colSpec}), column-gutter: 8pt, row-gutter: 6pt, align: horizon, ${items.join(', ')})]`;
    }

    case 'dottedLines': {
      const lines = Array.from({ length: Math.max(1, Math.min(30, block.count)) }, () =>
        `line(length: 100%, stroke: (dash: (0.8pt, 2.2pt), thickness: 0.72pt, paint: luma(65)))`
      );
      return `#block(width: 100%, above: 8pt, below: 4pt)[#stack(dir: ttb, spacing: 15pt, ${lines.join(', ')})]`;
    }

    case 'columns': {
      const count = block.count === 3 ? 3 : 2;
      const colSpec = Array.from({ length: count }, () => '1fr').join(', ');
      const vlines: string[] = [];
      if (block.rule) {
        for (let c = 1; c < count; c += 1) {
          vlines.push(`grid.vline(x: ${c}, stroke: 0.7pt + rgb("${accent}"))`);
        }
      }
      const colsCode = block.columns.slice(0, count).map((colBlocks) => {
        const rendered = renderBlockSequence(colBlocks, style, useStyleOverride, assetMap);
        return `[\n${rendered}\n]`;
      });
      return `#block(width: 100%, above: 2pt, below: 4pt)[\n#grid(\n  columns: (${colSpec}),\n  column-gutter: 14pt,\n  align: top,\n  ${vlines.join(',\n  ')}${vlines.length > 0 ? ',\n  ' : ''}${colsCode.join(',\n  ')}\n)\n]`;
    }

    case 'paragraph':
      return `#block(width: 100%, above: 1.5pt, below: 2pt)[${renderTypstInline(block.content)}]`;

    case 'displayMath': {
      const taggedLatex = block.tag
        ? `${block.latex} \\tag{${block.tag}}`
        : block.latex;
      const mathCode = latexMathToTypst(taggedLatex, true);
      if (mathAlign === 'left-indent') {
        return `#block(width: 100%, inset: (left: 16pt), above: 4.5pt, below: 4.5pt)[#align(left)[${mathCode}]]`;
      }
      return `#block(width: 100%, above: 4.5pt, below: 4.5pt)[#align(center)[${mathCode}]]`;
    }

    case 'table':
      return renderTableBlock(block);

    case 'figure':
      return renderFigureBlock(block, assetMap, false);

    case 'list': {
      const marker = block.ordered ? (i: number) => `${i + 1}.` : () => `–`;
      const rows = block.items.map(
        (it, i) =>
          `grid(columns: (auto, 1fr), column-gutter: 5pt, align: (top, left), [${block.ordered ? `#strong[${marker(i)}]` : marker(i)}], [${renderTypstInline(it)}])`
      );
      return `#block(width: 100%, inset: (left: 10pt), above: 1.5pt, below: 2pt)[#stack(dir: ttb, spacing: 2.5pt, ${rows.join(', ')})]`;
    }

    case 'callout':
      return `#block(width: 100%, above: 3.5pt, below: 3.5pt, inset: (x: 8pt, y: 5pt), stroke: (left: 2pt + rgb("${accent}")), fill: luma(248))[#strong[${renderTypstInline(block.label)}] \\\n${renderTypstInline(block.content)}]`;

    case 'divider':
      return `#block(width: 100%, above: 5pt, below: 5pt)[#line(length: 100%, stroke: 0.75pt + rgb("${accent}"))]`;
  }
}

/**
 * Renders a sequence of blocks, pairing any right-aligned figure directly beside
 * the following exercise and its body blocks using a clean 2-column Typst grid
 * (so Physics Exam Figures 1, 2, 3 sit right beside Exercises 1, 2, 3!).
 */
function renderBlockSequence(
  blocks: DocumentBlock[],
  style: StyleProfile,
  useStyleOverride: boolean,
  assetMap: Map<string, string>
): string {
  const parts: string[] = [];
  let i = 0;

  while (i < blocks.length) {
    const blk = blocks[i];
    if (blk.type === 'footerBlock' || blk.type === 'pageBorder' || blk.type === 'pageBreak') {
      i += 1;
      continue;
    }

    if (blk.type === 'figure' && blk.align === 'right') {
      // Collect adjacent blocks belonging to this exercise section (until next exercise/figure/divider/columns)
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
        // Keep up to 8 content blocks beside the right-side figure so the full exercise sits alongside its diagram
        if (beside.length >= 8) break;
        beside.push(next);
        j += 1;
      }

      if (beside.length > 0) {
        const leftCode = beside
          .map((b) => renderSingleBlock(b, style, useStyleOverride, assetMap))
          .filter(Boolean)
          .join('\n\n');
        const rightCode = renderFigureBlock(blk, assetMap, true);
        parts.push(
          `#block(width: 100%, above: 3pt, below: 4pt)[\n#grid(\n  columns: (1fr, 36%),\n  column-gutter: 12pt,\n  align: (top, center + horizon),\n  [\n${leftCode}\n  ],\n  [\n${rightCode}\n  ]\n)\n]`
        );
        i = j;
        continue;
      }
    }

    // Handle an exercise immediately followed by a right-aligned figure (without hoisting)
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
        const leftCode = beside
          .map((b) => renderSingleBlock(b, style, useStyleOverride, assetMap))
          .filter(Boolean)
          .join('\n\n');
        const rightCode = renderFigureBlock(figBlk, assetMap, true);
        parts.push(
          `#block(width: 100%, above: 3pt, below: 4pt)[\n#grid(\n  columns: (1fr, 36%),\n  column-gutter: 12pt,\n  align: (top, center + horizon),\n  [\n${leftCode}\n  ],\n  [\n${rightCode}\n  ]\n)\n]`
        );
        i = figIdx + 1;
        continue;
      }
    }

    const code = renderSingleBlock(blk, style, useStyleOverride, assetMap);
    if (code) parts.push(code);
    i += 1;
  }

  return parts.join('\n\n');
}

function renderFooterMarkup(
  left: string,
  right: string,
  rule: FooterRuleStyle | undefined,
  accent: string
): string {
  const ruleLine =
    rule === 'double'
      ? `#stack(dir: ttb, spacing: 1.5pt, line(length: 100%, stroke: 0.7pt + rgb("${accent}")), line(length: 100%, stroke: 0.7pt + rgb("${accent}")))\n#v(3pt)\n`
      : rule === 'single'
        ? `#line(length: 100%, stroke: 0.7pt + rgb("${accent}"))\n#v(3pt)\n`
        : '';
  return `#block(width: 100%)[\n${ruleLine}#grid(columns: (1fr, auto), align: (left, right), [${renderTypstInline(left)}], [${renderTypstInline(right)}])\n]`;
}

function buildTypstPageSection(
  page: PaginatedPage,
  totalPages: number,
  style: StyleProfile,
  useStyleOverride: boolean,
  autoFitOnePage: boolean,
  assetMap: Map<string, string>
): string {
  const accent = formatHexColor(style.accentColor);
  const footerBlk = page.blocks.find(
    (b): b is Extract<DocumentBlock, { type: 'footerBlock' }> => b.type === 'footerBlock'
  );
  const showDefaultNum = !footerBlk && useStyleOverride && style.showPageNumbers;

  const hasBorder = page.hasPageBorder;
  const borderPad = hasBorder ? 4.5 : 0;

  const marginTop = style.marginsMm.top + borderPad;
  const marginBottom =
    style.marginsMm.bottom + borderPad + (footerBlk || showDefaultNum ? 9 : 1);
  const marginLeft = style.marginsMm.left + borderPad;
  const marginRight = style.marginsMm.right + borderPad;

  const borderBg = hasBorder
    ? (() => {
        const bx = `${style.marginsMm.left}mm`;
        const by = `${style.marginsMm.top}mm`;
        const bw = `${210 - style.marginsMm.left - style.marginsMm.right}mm`;
        const bh = `${297 - style.marginsMm.top - style.marginsMm.bottom}mm`;
        if (page.pageBorderStyle === 'double') {
          return `place(top + left, dx: ${bx}, dy: ${by}, box(width: ${bw}, height: ${bh}, stroke: 1.1pt + rgb("${accent}"), inset: 2pt, block(width: 100%, height: 100%, stroke: 0.6pt + rgb("${accent}"))))`;
        }
        const thick = page.pageBorderStyle === 'thin' ? '0.65pt' : '1.05pt';
        return `place(top + left, dx: ${bx}, dy: ${by}, rect(width: ${bw}, height: ${bh}, stroke: ${thick} + rgb("${accent}")))`;
      })()
    : 'none';

  const footerCode = footerBlk
    ? `pad(bottom: ${hasBorder ? 2.5 : 0}mm)[${renderFooterMarkup(footerBlk.left, footerBlk.right, footerBlk.rule, accent)}]`
    : showDefaultNum
      ? `align(center, text(size: 8.5pt, fill: luma(90))[Page ${page.pageNumber}${totalPages > 1 ? ` / ${totalPages}` : ''}])`
      : 'none';

  const bodyBlocks = page.blocks.filter((b) => b.type !== 'footerBlock');
  const rawBody = renderBlockSequence(bodyBlocks, style, useStyleOverride, assetMap);
  const wrappedBody =
    useStyleOverride && style.columns === 2
      ? `#columns(2, gutter: 14pt)[\n${rawBody}\n]`
      : rawBody;

  const usableHeightMm = Math.max(120, 297 - marginTop - marginBottom - 1);
  const baseFont = Number(style.fontSizePt.toFixed(2));
  const baseLead = Number(Math.max(0.56, Math.min(0.95, style.lineHeight - 0.72)).toFixed(2));

  const bodyExpression = autoFitOnePage
    ? `#fit-a4-page(${usableHeightMm}mm, ${baseFont}pt, ${baseLead}em)[\n${wrappedBody}\n]`
    : wrappedBody;

  return `#set page(
  paper: "a4",
  margin: (top: ${marginTop}mm, bottom: ${marginBottom}mm, left: ${marginLeft}mm, right: ${marginRight}mm),
  background: ${borderBg},
  footer-descent: 10pt,
  footer: ${footerCode},
)
${bodyExpression}`;
}

/**
 * Generates a complete, self-contained Typst document matching the exact structure
 * of FolioMath's DocumentBlock AST. The same Typst source compiles to BOTH the
 * browser SVG preview and the exported A4 PDF, guaranteeing 100% parity.
 */
export function generateTypstDocument(params: {
  source: string;
  style: StyleProfile;
  assets?: DocumentAssets;
  applyStyleExample?: boolean;
  autoFitOnePage?: boolean;
  singlePageNumber?: number;
}): GeneratedTypstDocument {
  const useStyleOverride = Boolean(params.applyStyleExample);
  const autoFitOnePage = params.autoFitOnePage !== false;
  const effStyle = getEffectiveStyle(params.style, useStyleOverride);

  const ast = parseDocumentSource(params.source || '');
  const allPages = paginateBlocks(ast, effStyle, autoFitOnePage);
  const pagesToRender =
    typeof params.singlePageNumber === 'number' && params.singlePageNumber >= 1
      ? allPages.filter((p) => p.pageNumber === params.singlePageNumber)
      : allPages;
  const finalPages = pagesToRender.length > 0 ? pagesToRender : allPages.slice(0, 1);

  // Collect all unique cropped assets actually referenced by the document
  const assetMap = new Map<string, string>();
  const assetFiles: TypstAssetFile[] = [];
  if (params.assets) {
    for (const [assetId, dataUrl] of Object.entries(params.assets)) {
      if (!dataUrl || typeof dataUrl !== 'string') continue;
      if (!/^data:image\/(png|jpeg|jpg|webp);base64,/i.test(dataUrl)) continue;
      const virtualPath = sanitizeTypstAssetFilename(assetId);
      assetMap.set(assetId, virtualPath);
      assetFiles.push({ assetId, virtualPath, dataUrl });
    }
  }

  const fontList =
    effStyle.fontFamily === 'sans'
      ? `("Plus Jakarta Sans", "DejaVu Sans", "Libertinus Serif")`
      : `("Libertinus Serif", "New Computer Modern", "Times New Roman")`;

  const accent = formatHexColor(effStyle.accentColor);
  const baseFont = Number(effStyle.fontSizePt.toFixed(2));
  const baseLead = Number(Math.max(0.56, Math.min(0.95, effStyle.lineHeight - 0.72)).toFixed(2));

  const preamble = `// Generated by FolioMath (Typst engine — preview & PDF share identical source)
#set text(font: ${fontList}, size: ${baseFont}pt, fill: rgb("${accent}"), lang: "fr")
#set par(leading: ${baseLead}em, spacing: 0.62em, justify: false)
#set math.equation(numbering: none)
#show math.equation.where(block: true): set block(above: 0.45em, below: 0.45em)

// Auto-fit a photographed page onto exactly 1 A4 sheet without cutting content or double-shrinking text.
// First tries gentle single-stage font/leading steps; only falls back to ONE unified proportional scale if needed.
#let fit-a4-page(target-h, base-pt, base-lead, body) = layout(size => {
  let render-at(factor, w) = {
    set text(size: base-pt * factor)
    set par(leading: base-lead * calc.max(0.84, factor), spacing: 0.60em * calc.max(0.80, factor))
    block(width: w, body)
  }
  let chosen = none
  for f in (1.0, 0.96, 0.92, 0.89, 0.86, 0.83, 0.80, 0.77, 0.74) {
    let candidate = render-at(f, size.width)
    if measure(width: size.width, candidate).height <= target-h {
      chosen = candidate
      break
    }
  }
  if chosen != none {
    chosen
  } else {
    let ref-body = render-at(0.90, size.width)
    let h = measure(width: size.width, ref-body).height
    let s = calc.max(0.62, calc.min(1.0, (target-h / h) * 0.985))
    let scaled-body = render-at(0.90, size.width / s)
    scale(x: s * 100%, y: s * 100%, origin: top + left, reflow: true)[#scaled-body]
  }
})`;

  const sections = finalPages.map((pg) =>
    buildTypstPageSection(pg, allPages.length, effStyle, useStyleOverride, autoFitOnePage, assetMap)
  );

  return {
    typstSource: `${preamble}\n\n${sections.join('\n\n#pagebreak()\n\n')}\n`,
    pageCount: finalPages.length,
    assets: assetFiles,
  };
}
