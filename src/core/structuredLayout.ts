import type { FooterRuleStyle, HeaderBoxStyle, PageSource, TableColAlign } from './documentModel';

export type StructuredBlockType =
  | 'pageBorder'
  | 'header'
  | 'logo'
  | 'title'
  | 'subtitle'
  | 'meta'
  | 'columns'
  | 'exercise'
  | 'heading'
  | 'question'
  | 'subquestion'
  | 'checkboxItem'
  | 'choiceGrid'
  | 'paragraph'
  | 'displayMath'
  | 'table'
  | 'figure'
  | 'dottedLines'
  | 'divider'
  | 'callout'
  | 'list'
  | 'footer';

export interface StructuredLeafBlock {
  type: Exclude<StructuredBlockType, 'columns' | 'exercise'>;
  // pageBorder
  style?: 'solid' | 'double' | 'thin';
  // header
  leftLines?: string[];
  rightLines?: string[];
  leftBox?: HeaderBoxStyle;
  rightBox?: HeaderBoxStyle;
  leftLogo?: boolean;
  rightLogo?: boolean;
  // logo / figure
  align?: 'left' | 'center' | 'right';
  figureId?: string;
  caption?: string;
  description?: string;
  // title / subtitle / meta / heading / paragraph / callout
  text?: string;
  bold?: boolean;
  italic?: boolean;
  underline?: boolean;
  level?: 1 | 2 | 3;
  // exercise / question / subquestion / callout
  label?: string;
  title?: string;
  prefix?: string;
  // choiceGrid / list
  cols?: number;
  checkbox?: boolean;
  ordered?: boolean;
  items?: string[];
  // displayMath
  latex?: string;
  tag?: string;
  // table
  colAligns?: TableColAlign[];
  verticalBorders?: boolean[];
  horizontalBorders?: boolean[];
  rows?: string[][];
  // dottedLines
  count?: number;
  // footer
  rule?: FooterRuleStyle;
  leftText?: string;
  rightText?: string;
}

export interface StructuredColumnsBlock {
  type: 'columns';
  count: 2 | 3;
  rule: boolean;
  columns: StructuredLeafBlock[][];
}

export interface StructuredExerciseBlock {
  type: 'exercise';
  label: string;
  title?: string;
  figureId?: string;
  figureAlign?: 'right' | 'center';
  figureCaption?: string;
  content?: StructuredLeafBlock[];
}

export type StructuredBlock =
  | StructuredLeafBlock
  | StructuredColumnsBlock
  | StructuredExerciseBlock;

export interface StructuredPageLayout {
  blocks: StructuredBlock[];
}

/**
 * Strips illegal XML 1.0 control characters (keeps \t, \n, \r) that can break SVG XML parsing.
 */
export function stripXmlControlChars(input: string): string {
  if (!input) return '';
  // eslint-disable-next-line no-control-regex
  return input.replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F]/g, '');
}

/**
 * Unescapes LaTeX punctuation in plain prose/titles/headers/footers so "\&" NEVER shows up as literal text.
 */
export function unescapeTextPunctuation(input: string): string {
  if (!input) return '';
  return stripXmlControlChars(input)
    .replace(/\\&/g, '&')
    .replace(/\\%/g, '%')
    .replace(/\\_/g, '_')
    .replace(/\\#/g, '#')
    .replace(/\\\$/g, '$');
}

function formatStyledText(text: string, bold?: boolean, italic?: boolean, underline?: boolean): string {
  let out = unescapeTextPunctuation(text.trim());
  if (!out) return '';
  if (underline && !/^\\underline\{/.test(out)) out = `\\underline{${out}}`;
  if (italic && !/^\\(?:textit|emph)\{/.test(out)) out = `\\textit{${out}}`;
  if (bold && !/^\\textbf\{/.test(out)) out = `\\textbf{${out}}`;
  return out;
}

function resolveFigureAssetId(
  rawId: string | undefined,
  figureIdMap: Map<string, { assetId: string; align: 'center' | 'right'; caption?: string }>,
  fallbackQueue: Array<{ assetId: string; align: 'center' | 'right'; caption?: string }>,
  used: Set<string>
): { assetId: string; align: 'center' | 'right'; caption?: string } | null {
  if (rawId) {
    const clean = rawId.trim().replace(/[^a-zA-Z0-9_-]/g, '_');
    const hit = figureIdMap.get(clean);
    if (hit) {
      used.add(hit.assetId);
      return hit;
    }
  }
  const nextUnused = fallbackQueue.find((f) => !used.has(f.assetId));
  if (nextUnused) {
    used.add(nextUnused.assetId);
    return nextUnused;
  }
  return null;
}

function pickFirstString(...vals: unknown[]): string {
  for (const v of vals) {
    if (typeof v === 'string' && v.trim().length > 0) return v.trim();
  }
  return '';
}

function normalizeBlockType(rawType: string): string {
  const low = rawType.trim().toLowerCase();
  const aliases: Record<string, string> = {
    pageborder: 'pageBorder',
    border: 'pageBorder',
    header: 'header',
    headerblock: 'header',
    logo: 'logo',
    title: 'title',
    subtitle: 'subtitle',
    meta: 'meta',
    metadata: 'meta',
    columns: 'columns',
    multicol: 'columns',
    multicolumn: 'columns',
    exercise: 'exercise',
    exercice: 'exercise',
    heading: 'heading',
    section: 'heading',
    question: 'question',
    subquestion: 'subquestion',
    checkboxitem: 'checkboxItem',
    checkbox: 'checkboxItem',
    choicegrid: 'choiceGrid',
    choices: 'choiceGrid',
    paragraph: 'paragraph',
    text: 'paragraph',
    displaymath: 'displayMath',
    math: 'displayMath',
    equation: 'displayMath',
    table: 'table',
    tabular: 'table',
    figure: 'figure',
    figureblock: 'figure',
    diagram: 'figure',
    dottedlines: 'dottedLines',
    answerlines: 'dottedLines',
    divider: 'divider',
    hrule: 'divider',
    rule: 'divider',
    line: 'divider',
    callout: 'callout',
    note: 'callout',
    remark: 'callout',
    list: 'list',
    itemize: 'list',
    enumerate: 'list',
    footer: 'footer',
    footerblock: 'footer',
  };
  return aliases[low] || rawType.trim();
}

function emitLeafBlock(
  block: StructuredLeafBlock,
  logoAssetId: string | undefined,
  figureIdMap: Map<string, { assetId: string; align: 'center' | 'right'; caption?: string }>,
  fallbackFigures: Array<{ assetId: string; align: 'center' | 'right'; caption?: string }>,
  usedFigures: Set<string>
): string {
  const anyBlk = block as unknown as Record<string, unknown>;
  const normalizedType = normalizeBlockType(String(block.type || ''));
  const textFallback = () =>
    pickFirstString(block.text, anyBlk.body, anyBlk.value, anyBlk.content, anyBlk.latex);

  switch (normalizedType) {
    case 'pageBorder': {
      const style = block.style === 'double' ? 'double' : block.style === 'thin' ? 'thin' : 'solid';
      return style === 'solid' ? '\\pageborder' : `\\pageborder{${style}}`;
    }
    case 'logo': {
      if (!logoAssetId) return '';
      const alignOpt = block.align && block.align !== 'center' ? `[${block.align}]` : '';
      return `\\logo${alignOpt}{${logoAssetId}}`;
    }
    case 'header': {
      const rawLeft = Array.isArray(block.leftLines)
        ? block.leftLines
        : Array.isArray(anyBlk.left)
          ? (anyBlk.left as unknown[])
          : typeof anyBlk.left === 'string'
            ? (anyBlk.left as string).split('\n')
            : [];
      const rawRight = Array.isArray(block.rightLines)
        ? block.rightLines
        : Array.isArray(anyBlk.right)
          ? (anyBlk.right as unknown[])
          : typeof anyBlk.right === 'string'
            ? (anyBlk.right as string).split('\n')
            : [];
      const leftLines = rawLeft
        .map((l) => (typeof l === 'string' ? unescapeTextPunctuation(l.trim()) : ''))
        .filter(Boolean);
      const rightLines = rawRight
        .map((l) => (typeof l === 'string' ? unescapeTextPunctuation(l.trim()) : ''))
        .filter(Boolean);
      if (block.leftLogo && logoAssetId) leftLines.push(`\\logo{${logoAssetId}}`);
      if (block.rightLogo && logoAssetId) rightLines.push(`\\logo{${logoAssetId}}`);
      if (leftLines.length === 0 && rightLines.length === 0) return '';
      const opts: string[] = [];
      if (block.leftBox === 'dashed' || block.leftBox === 'solid') {
        opts.push(`box=${block.leftBox}`);
      }
      if (block.rightBox === 'dashed' || block.rightBox === 'solid') {
        opts.push(`rightbox=${block.rightBox}`);
      }
      const optStr = opts.length > 0 ? `[${opts.join(',')}]` : '';
      return `\\header${optStr}{${leftLines.join(' \\\\ ')}}{${rightLines.join(' \\\\ ')}}`;
    }
    case 'title': {
      const styled = formatStyledText(textFallback(), block.bold, block.italic, block.underline);
      return styled ? `\\title{${styled}}` : '';
    }
    case 'subtitle': {
      const styled = formatStyledText(textFallback(), block.bold, block.italic, block.underline);
      return styled ? `\\subtitle{${styled}}` : '';
    }
    case 'meta': {
      const txt = unescapeTextPunctuation(textFallback());
      return txt ? `\\meta{${txt}}` : '';
    }
    case 'heading': {
      const txt = unescapeTextPunctuation(textFallback());
      if (!txt) return '';
      const hashes = block.level === 1 ? '#' : block.level === 3 ? '###' : '##';
      return `${hashes} ${txt}`;
    }
    case 'question': {
      const prefix = unescapeTextPunctuation((block.prefix || '1.').trim());
      const txt = unescapeTextPunctuation(textFallback());
      return `${prefix} ${txt}`.trim();
    }
    case 'subquestion': {
      const prefix = unescapeTextPunctuation((block.prefix || 'a)').trim());
      const txt = unescapeTextPunctuation(textFallback());
      return `${prefix} ${txt}`.trim();
    }
    case 'checkboxItem': {
      const txt = unescapeTextPunctuation(textFallback());
      return txt ? `\\checkbox ${txt}` : '';
    }
    case 'choiceGrid': {
      const rawItems = Array.isArray(block.items) ? block.items : [];
      const items = rawItems
        .map((it) => (typeof it === 'string' ? unescapeTextPunctuation(it.trim()) : ''))
        .filter(Boolean);
      if (items.length === 0) return '';
      const cols = Math.max(1, Math.min(4, Math.round(block.cols || 2)));
      const useCheckbox = block.checkbox !== false;
      const lines = items.map((it) => (useCheckbox ? `\\item \\square ${it}` : `\\item ${it}`));
      return `\\begin{choices}[${cols}]\n${lines.join('\n')}\n\\end{choices}`;
    }
    case 'paragraph': {
      return unescapeTextPunctuation(textFallback());
    }
    case 'displayMath': {
      const math = stripXmlControlChars(
        pickFirstString(block.latex, anyBlk.formula, anyBlk.expression, block.text, anyBlk.value)
      );
      if (!math) return '';
      const tagged = block.tag ? `${math} \\tag{${block.tag.trim()}}` : math;
      return `$$${tagged}$$`;
    }
    case 'table': {
      const rows = (block.rows || []).filter((r) => Array.isArray(r) && r.length > 0);
      if (rows.length === 0) return '';
      const colCount = Math.max(...rows.map((r) => r.length));
      const aligns: TableColAlign[] = Array.from({ length: colCount }, (_, i) => {
        const a = block.colAligns?.[i];
        return a === 'l' || a === 'r' ? a : 'c';
      });
      const vBorders = Array.from({ length: colCount + 1 }, (_, i) =>
        block.verticalBorders ? Boolean(block.verticalBorders[i]) : true
      );
      let colSpec = '';
      for (let c = 0; c < colCount; c += 1) {
        if (vBorders[c]) colSpec += '|';
        colSpec += aligns[c];
      }
      if (vBorders[colCount]) colSpec += '|';
      const hBorders = block.horizontalBorders || [];
      const out: string[] = [`\\begin{tabular}{${colSpec}}`];
      for (let r = 0; r < rows.length; r += 1) {
        if (hBorders[r] ?? (r === 0 || r === 1)) out.push('\\hline');
        const cells = Array.from({ length: colCount }, (_, c) =>
          unescapeTextPunctuation((rows[r][c] || '').trim())
        );
        out.push(`${cells.join(' & ')} \\\\`);
      }
      if (hBorders[rows.length] ?? true) out.push('\\hline');
      out.push('\\end{tabular}');
      return out.join('\n');
    }
    case 'figure': {
      const resolved = resolveFigureAssetId(
        block.figureId,
        figureIdMap,
        fallbackFigures,
        usedFigures
      );
      const refId = resolved?.assetId || block.figureId || 'fig_1';
      const align = block.align === 'right' || resolved?.align === 'right' ? 'right' : 'center';
      const caption = unescapeTextPunctuation((block.caption || '').trim());
      const desc = unescapeTextPunctuation((block.description || '').trim());
      if (desc && !resolved) {
        return `\\begin{figure}[${refId},${align}]{${caption}}\n${desc}\n\\end{figure}`;
      }
      return `\\begin{figure}[${refId},${align}]{${caption}}\n\\end{figure}`;
    }
    case 'dottedLines': {
      const count = Math.max(1, Math.min(30, Math.round(block.count || 3)));
      return `\\dottedlines{${count}}`;
    }
    case 'divider':
      return '\\hrule';
    case 'callout': {
      const label = unescapeTextPunctuation((block.label || 'Remarque').trim());
      const text = unescapeTextPunctuation(textFallback());
      return text ? `\\begin{remarque}{${label}}\n${text}\n\\end{remarque}` : '';
    }
    case 'list': {
      const rawItems = Array.isArray(block.items) ? block.items : [];
      const items = rawItems
        .map((it) => (typeof it === 'string' ? unescapeTextPunctuation(it.trim()) : ''))
        .filter(Boolean);
      if (items.length === 0) return '';
      const env = block.ordered ? 'enumerate' : 'itemize';
      return `\\begin{${env}}\n${items.map((it) => `\\item ${it}`).join('\n')}\n\\end{${env}}`;
    }
    case 'footer': {
      const rule = block.rule === 'double' ? 'double' : block.rule === 'single' ? 'single' : 'none';
      const left = unescapeTextPunctuation(pickFirstString(block.leftText, anyBlk.left));
      const right = unescapeTextPunctuation(pickFirstString(block.rightText, anyBlk.right));
      if (!left && !right) return '';
      const opt = rule !== 'none' ? `[${rule}]` : '';
      return `\\footer${opt}{${left}}{${right}}`;
    }
    default: {
      // Never silently drop readable text from an unexpected block type name
      const fallback = textFallback();
      return fallback ? unescapeTextPunctuation(fallback) : '';
    }
  }
}

/**
 * Converts Gemini's structured JSON layout blocks into clean editable FolioMath source.
 * Guarantees deterministic formatting, plain "&", and proper figure/logo asset scoping.
 */
export function structuredLayoutToSource(
  layout: StructuredPageLayout,
  options: {
    logoAssetId?: string;
    figureIdMap: Map<string, { assetId: string; align: 'center' | 'right'; caption?: string }>;
    orderedFigures: Array<{ assetId: string; align: 'center' | 'right'; caption?: string }>;
  }
): string {
  const usedFigures = new Set<string>();
  const chunks: string[] = [];
  let hasLogoInHeaderOrBlock = false;

  for (const blk of layout.blocks || []) {
    if (!blk || !blk.type) continue;
    const normType = normalizeBlockType(String(blk.type));

    if (normType === 'header' && ((blk as StructuredLeafBlock).leftLogo || (blk as StructuredLeafBlock).rightLogo)) {
      hasLogoInHeaderOrBlock = true;
    } else if (normType === 'logo') {
      hasLogoInHeaderOrBlock = true;
    }

    if (normType === 'columns') {
      const colBlk = blk as StructuredColumnsBlock;
      const count = colBlk.count === 3 ? 3 : 2;
      const opt = colBlk.rule ? '[rule]' : '';
      const colTexts = (Array.isArray(colBlk.columns) ? colBlk.columns : []).slice(0, count).map((col) =>
        (Array.isArray(col) ? col : [])
          .map((child) =>
            emitLeafBlock(
              child,
              options.logoAssetId,
              options.figureIdMap,
              options.orderedFigures,
              usedFigures
            )
          )
          .filter(Boolean)
          .join('\n\n')
      );
      if (colTexts.some(Boolean)) {
        chunks.push(
          `\\begin{columns}${opt}{${count}}\n${colTexts.join('\n\\columnbreak\n')}\n\\end{columns}`
        );
      }
      continue;
    }

    if (normType === 'exercise') {
      const exBlk = blk as StructuredExerciseBlock & { blocks?: StructuredLeafBlock[]; children?: StructuredLeafBlock[] };
      const label = unescapeTextPunctuation((exBlk.label || '').trim());
      const title = exBlk.title ? unescapeTextPunctuation(exBlk.title.trim()) : '';
      const figResolved = exBlk.figureId
        ? resolveFigureAssetId(
            exBlk.figureId,
            options.figureIdMap,
            options.orderedFigures,
            usedFigures
          )
        : null;

      if (figResolved) {
        const align = exBlk.figureAlign === 'center' ? 'center' : figResolved.align || 'right';
        const cap = unescapeTextPunctuation((exBlk.figureCaption || '').trim());
        chunks.push(`\\begin{figure}[${figResolved.assetId},${align}]{${cap}}\n\\end{figure}`);
      }
      if (label) {
        chunks.push(title ? `\\exercice{${label}}{${title}}` : `\\exercice{${label}}`);
      }
      const children = Array.isArray(exBlk.content)
        ? exBlk.content
        : Array.isArray(exBlk.blocks)
          ? exBlk.blocks
          : Array.isArray(exBlk.children)
            ? exBlk.children
            : [];
      for (const child of children) {
        const rendered = emitLeafBlock(
          child,
          options.logoAssetId,
          options.figureIdMap,
          options.orderedFigures,
          usedFigures
        );
        if (rendered) chunks.push(rendered);
      }
      continue;
    }

    const rendered = emitLeafBlock(
      blk as StructuredLeafBlock,
      options.logoAssetId,
      options.figureIdMap,
      options.orderedFigures,
      usedFigures
    );
    if (rendered) chunks.push(rendered);
  }

  // If Gemini detected a logo crop box but forgot to reference it in blocks, prepend it safely
  if (options.logoAssetId && !hasLogoInHeaderOrBlock) {
    chunks.unshift(`\\logo{${options.logoAssetId}}`);
  }

  // Append any unreferenced cropped figures rather than silently losing them
  for (const fig of options.orderedFigures) {
    if (!usedFigures.has(fig.assetId)) {
      chunks.push(`\\begin{figure}[${fig.assetId},${fig.align}]{}\n\\end{figure}`);
    }
  }

  return chunks.join('\n\n').trim();
}

const PAGE_MARKER_RE = /^%\s*---\s*Page\s+\d+(?::\s*.*?)?\s*---\s*$/i;

export interface ParsedPageSection {
  pageNumber?: number;
  headerLine?: string;
  body: string;
}

/**
 * Splits combinedSource back into individual page bodies using `% --- Page N: ... ---`
 * markers (preferred) or `\newpage` / `\pagebreak` boundaries.
 */
export function parsePageSections(combinedSource: string): ParsedPageSection[] {
  const normalized = combinedSource.replace(/\r\n/g, '\n');
  if (!normalized.trim()) return [];

  const lines = normalized.split('\n');
  const markerIndices: Array<{ lineIdx: number; pageNum?: number; headerLine: string }> = [];

  for (let i = 0; i < lines.length; i += 1) {
    const trimmed = lines[i].trim();
    if (PAGE_MARKER_RE.test(trimmed)) {
      const m = trimmed.match(/Page\s+(\d+)/i);
      markerIndices.push({
        lineIdx: i,
        pageNum: m ? Number(m[1]) : undefined,
        headerLine: trimmed,
      });
    }
  }

  if (markerIndices.length > 0) {
    const sections: ParsedPageSection[] = [];
    for (let s = 0; s < markerIndices.length; s += 1) {
      const start = markerIndices[s].lineIdx + 1;
      const end = s + 1 < markerIndices.length ? markerIndices[s + 1].lineIdx : lines.length;
      let body = lines.slice(start, end).join('\n').trim();
      // Remove trailing page break separating this page from the next marker
      body = body.replace(/\n*\\(?:newpage|pagebreak)\s*$/i, '').trim();
      sections.push({
        pageNumber: markerIndices[s].pageNum,
        headerLine: markerIndices[s].headerLine,
        body,
      });
    }
    return sections;
  }

  // Fallback: split on explicit \newpage / \pagebreak
  const rawParts = normalized
    .split(/\n\s*\\(?:newpage|pagebreak)\s*\n/i)
    .map((p) => p.trim())
    .filter(Boolean);
  return rawParts.map((body, idx) => ({ pageNumber: idx + 1, body }));
}

/**
 * Writes any manual edits made in the Editor (`combinedSource`) back into matching `pages[i].latex`
 * so reordering, deleting, cropping, or converting pending pages NEVER overwrites manual edits.
 */
export function syncPagesFromCombinedSource(
  pages: PageSource[],
  combinedSource: string
): PageSource[] {
  if (pages.length === 0 || !combinedSource.trim()) return pages;

  const sections = parsePageSections(combinedSource);
  if (sections.length === 0) return pages;

  // Match sections to pages that currently have content (or sequentially if marker count matches)
  const pagesWithContentIdx = pages
    .map((p, idx) => (p.latex && p.latex.trim().length > 0 ? idx : -1))
    .filter((idx) => idx !== -1);

  const nextPages = pages.map((p) => ({ ...p }));

  const hasExplicitMarkers = sections.some((s) => Boolean(s.headerLine));
  if (hasExplicitMarkers) {
    // Match by filename inside headerLine first, else by 1-based pageNumber, else by converted index
    const usedPageIndices = new Set<number>();
    sections.forEach((sec, secIdx) => {
      let targetIdx = -1;
      if (sec.headerLine) {
        const fnMatch = sec.headerLine.match(/Page\s+\d+:\s*(.+?)\s*---\s*$/i);
        const fn = fnMatch?.[1]?.trim();
        if (fn) {
          targetIdx = nextPages.findIndex(
            (p, idx) => !usedPageIndices.has(idx) && p.fileName === fn
          );
        }
      }
      if (
        targetIdx === -1 &&
        typeof sec.pageNumber === 'number' &&
        sec.pageNumber >= 1 &&
        sec.pageNumber <= nextPages.length &&
        !usedPageIndices.has(sec.pageNumber - 1)
      ) {
        targetIdx = sec.pageNumber - 1;
      }
      if (targetIdx === -1 && secIdx < pagesWithContentIdx.length) {
        const candidate = pagesWithContentIdx[secIdx];
        if (!usedPageIndices.has(candidate)) targetIdx = candidate;
      }
      if (targetIdx !== -1) {
        usedPageIndices.add(targetIdx);
        const prevLatex = (nextPages[targetIdx].latex || '').trim();
        if (prevLatex !== sec.body.trim()) {
          nextPages[targetIdx] = {
            ...nextPages[targetIdx],
            latex: sec.body,
            hasManualEdits: true,
          };
        }
      }
    });
    return nextPages;
  }

  // No markers: only write back when section count cleanly matches converted page count (or single page)
  if (sections.length === pagesWithContentIdx.length) {
    sections.forEach((sec, i) => {
      const targetIdx = pagesWithContentIdx[i];
      const prevLatex = (nextPages[targetIdx].latex || '').trim();
      if (prevLatex !== sec.body.trim()) {
        nextPages[targetIdx] = {
          ...nextPages[targetIdx],
          latex: sec.body,
          hasManualEdits: true,
        };
      }
    });
  } else if (nextPages.length === 1 && sections.length >= 1) {
    const joined = sections.map((s) => s.body).join('\n\n');
    const prevLatex = (nextPages[0].latex || '').trim();
    if (prevLatex !== joined.trim()) {
      nextPages[0] = {
        ...nextPages[0],
        latex: joined,
        hasManualEdits: true,
      };
    }
  }

  return nextPages;
}

/**
 * Gemini structured JSON schema for returning typed layout blocks instead of brittle LaTeX strings.
 */
const LEAF_BLOCK_SCHEMA: Record<string, unknown> = {
  type: 'object',
  properties: {
    type: {
      type: 'string',
      enum: [
        'pageBorder',
        'header',
        'logo',
        'title',
        'subtitle',
        'meta',
        'heading',
        'question',
        'subquestion',
        'checkboxItem',
        'choiceGrid',
        'paragraph',
        'displayMath',
        'table',
        'figure',
        'dottedLines',
        'divider',
        'callout',
        'list',
        'footer',
      ],
    },
    style: { type: 'string', enum: ['solid', 'double', 'thin'] },
    leftLines: { type: 'array', items: { type: 'string' } },
    rightLines: { type: 'array', items: { type: 'string' } },
    leftBox: { type: 'string', enum: ['none', 'dashed', 'solid'] },
    rightBox: { type: 'string', enum: ['none', 'dashed', 'solid'] },
    leftLogo: { type: 'boolean' },
    rightLogo: { type: 'boolean' },
    align: { type: 'string', enum: ['left', 'center', 'right'] },
    figureId: { type: 'string' },
    caption: { type: 'string' },
    description: { type: 'string' },
    text: { type: 'string' },
    bold: { type: 'boolean' },
    italic: { type: 'boolean' },
    underline: { type: 'boolean' },
    level: { type: 'integer' },
    label: { type: 'string' },
    title: { type: 'string' },
    prefix: { type: 'string' },
    cols: { type: 'integer' },
    checkbox: { type: 'boolean' },
    ordered: { type: 'boolean' },
    items: { type: 'array', items: { type: 'string' } },
    latex: { type: 'string' },
    tag: { type: 'string' },
    colAligns: { type: 'array', items: { type: 'string', enum: ['l', 'c', 'r'] } },
    verticalBorders: { type: 'array', items: { type: 'boolean' } },
    horizontalBorders: { type: 'array', items: { type: 'boolean' } },
    rows: {
      type: 'array',
      items: { type: 'array', items: { type: 'string' } },
    },
    count: { type: 'integer' },
    rule: { type: 'string', enum: ['none', 'single', 'double'] },
    leftText: { type: 'string' },
    rightText: { type: 'string' },
  },
  required: ['type'],
};

export const STRUCTURED_TRANSCRIPTION_SCHEMA: Record<string, unknown> = {
  type: 'object',
  properties: {
    detectedTitle: { type: 'string' },
    headerBanner: {
      type: 'object',
      properties: {
        box_2d: {
          type: 'array',
          items: { type: 'integer' },
          description:
            'Tight bounding box [ymin, xmin, ymax, xmax] in 0..1000 covering ONLY the university logo emblem and companion banner text.',
        },
      },
      required: ['box_2d'],
    },
    figures: {
      type: 'array',
      items: {
        type: 'object',
        properties: {
          id: { type: 'string' },
          box_2d: {
            type: 'array',
            items: { type: 'integer' },
            description:
              'Tight bounding box [ymin, xmin, ymax, xmax] in 0..1000 covering ONLY the drawing, axis labels, vector names, arrows, and its printed Figure label if inside.',
          },
          caption: { type: 'string' },
          align: { type: 'string', enum: ['center', 'right'] },
        },
        required: ['id', 'box_2d'],
      },
    },
    layout: {
      type: 'object',
      properties: {
        blocks: {
          type: 'array',
          items: {
            type: 'object',
            properties: {
              ...(LEAF_BLOCK_SCHEMA.properties as Record<string, unknown>),
              type: {
                type: 'string',
                enum: [
                  'pageBorder',
                  'header',
                  'logo',
                  'title',
                  'subtitle',
                  'meta',
                  'columns',
                  'exercise',
                  'heading',
                  'question',
                  'subquestion',
                  'checkboxItem',
                  'choiceGrid',
                  'paragraph',
                  'displayMath',
                  'table',
                  'figure',
                  'dottedLines',
                  'divider',
                  'callout',
                  'list',
                  'footer',
                ],
              },
              count: { type: 'integer' },
              columns: {
                type: 'array',
                items: { type: 'array', items: LEAF_BLOCK_SCHEMA },
              },
              figureAlign: { type: 'string', enum: ['right', 'center'] },
              figureCaption: { type: 'string' },
              content: { type: 'array', items: LEAF_BLOCK_SCHEMA },
            },
            required: ['type'],
          },
        },
      },
      required: ['blocks'],
    },
    warnings: {
      type: 'array',
      items: {
        type: 'object',
        properties: {
          excerpt: { type: 'string' },
          note: { type: 'string' },
        },
        required: ['excerpt', 'note'],
      },
    },
  },
  required: ['layout', 'warnings'],
};
