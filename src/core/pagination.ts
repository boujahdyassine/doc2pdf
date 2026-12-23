import type { DocumentBlock, StyleProfile } from './documentModel';

export interface PaginatedPage {
  pageNumber: number;
  blocks: DocumentBlock[];
}

/**
 * Estimates block vertical height in millimeters on an A4 sheet (210 x 297 mm)
 * so pagination never cuts formulas across pages or leaves orphaned headings.
 */
export function estimateBlockHeightMm(
  block: DocumentBlock,
  style: StyleProfile,
  contentWidthMm: number
): number {
  const fontScale = style.fontSizePt / 11;
  const lineMm = style.fontSizePt * 0.3528 * style.lineHeight;
  const charsPerLine = Math.max(42, Math.floor(contentWidthMm / (1.68 * fontScale)));

  const estimateWrappedLines = (text: string): number => {
    if (!text) return 1;
    // Inline math symbols compress slightly vs raw LaTeX tokens
    const readable = text.replace(/\\[a-zA-Z]+/g, 'x').replace(/[${}]/g, '');
    return Math.max(1, Math.ceil(readable.length / charsPerLine));
  };

  switch (block.type) {
    case 'pageBreak':
      return 9999;
    case 'divider':
      return 4.5;
    case 'logo':
      return 27 * fontScale;
    case 'footerBlock':
      return 0;
    case 'headerBlock': {
      const rows = Math.max(block.left.length, block.right.length, 1);
      return rows * lineMm * 0.92 + 7 * fontScale;
    }
    case 'title':
      return 11 * fontScale + Math.max(0, estimateWrappedLines(block.content) - 1) * lineMm * 1.25;
    case 'subtitle':
      return 6.5 * fontScale;
    case 'meta':
      return 6 * fontScale;
    case 'exercise':
      return (style.exerciseHeadingStyle === 'boxed' ? 11.5 : 8.5) * fontScale;
    case 'heading':
      return (block.level === 1 ? 10 : block.level === 2 ? 8.5 : 7) * fontScale;
    case 'question':
      return estimateWrappedLines(block.content) * lineMm + 1.8;
    case 'subquestion':
      return estimateWrappedLines(block.content) * lineMm + 1.4;
    case 'paragraph':
      return estimateWrappedLines(block.content) * lineMm + 2.0;
    case 'callout':
      return (estimateWrappedLines(block.content) + 1) * lineMm + 6.5;
    case 'list':
      return (
        block.items.reduce((sum, item) => sum + estimateWrappedLines(item) * lineMm + 1.0, 0) +
        2.5
      );
    case 'table': {
      const rowH = Math.max(6.2, lineMm * 1.05);
      const captionH = block.caption ? 5.5 : 0;
      return block.rows.length * rowH + captionH + 5;
    }
    case 'figure':
      if (block.align === 'right' && block.assetId) return 10 * fontScale;
      return (block.assetId ? 56 : 30) * fontScale;
    case 'displayMath': {
      const explicitRows = (block.latex.match(/\\\\/g) || []).length + 1;
      const hasTallOps =
        /\\(frac|dfrac|int|sum|prod|lim|begin\{pmatrix\}|begin\{bmatrix\}|begin\{vmatrix\}|begin\{cases\}|begin\{array\})/.test(
          block.latex
        );
      const matrixRows = (() => {
        const m = block.latex.match(/\\begin\{(pmatrix|bmatrix|vmatrix|matrix|cases)\}([\s\S]*?)\\end\{\1\}/);
        if (!m) return 0;
        return Math.max(2, (m[2].match(/\\\\/g) || []).length + 1);
      })();
      const baseRows = Math.max(explicitRows, matrixRows);
      const singleRowHeight = hasTallOps ? 14 : 8.5;
      return Math.max(11, baseRows * singleRowHeight * fontScale) + 6;
    }
  }
}

function isHeadingBlock(block: DocumentBlock): boolean {
  return (
    block.type === 'logo' ||
    block.type === 'headerBlock' ||
    block.type === 'exercise' ||
    block.type === 'heading' ||
    block.type === 'title' ||
    block.type === 'subtitle'
  );
}

/**
 * Groups DocumentBlocks into A4 pages without cutting any block/formula in half
 * and without leaving an exercise heading orphaned at the bottom of a page.
 */
export function paginateBlocks(blocks: DocumentBlock[], style: StyleProfile): PaginatedPage[] {
  if (blocks.length === 0) {
    return [{ pageNumber: 1, blocks: [] }];
  }

  const pageHeightMm = 297;
  const pageWidthMm = 210;
  const hasCustomFooter = blocks.some((b) => b.type === 'footerBlock');
  const footerReserveMm = style.showPageNumbers || hasCustomFooter ? 10 : 0;
  const usableHeightMm = Math.max(
    140,
    pageHeightMm - style.marginsMm.top - style.marginsMm.bottom - footerReserveMm
  );
  const contentWidthMm = Math.max(
    100,
    pageWidthMm - style.marginsMm.left - style.marginsMm.right
  );

  const pages: PaginatedPage[] = [];
  let currentBlocks: DocumentBlock[] = [];
  let usedHeightMm = 0;

  const pushPage = () => {
    pages.push({ pageNumber: pages.length + 1, blocks: currentBlocks });
    currentBlocks = [];
    usedHeightMm = 0;
  };

  for (let i = 0; i < blocks.length; i += 1) {
    const block = blocks[i];

    if (block.type === 'pageBreak') {
      if (currentBlocks.length > 0) {
        pushPage();
      }
      continue;
    }

    const blockHeight = estimateBlockHeightMm(block, style, contentWidthMm);

    // Keep heading attached to the immediately following block (no orphan headings)
    let lookaheadHeight = 0;
    if (isHeadingBlock(block) && i + 1 < blocks.length && blocks[i + 1].type !== 'pageBreak') {
      const nextBlock = blocks[i + 1];
      lookaheadHeight = Math.min(
        usableHeightMm * 0.4,
        estimateBlockHeightMm(nextBlock, style, contentWidthMm)
      );
    }

    const needed = blockHeight + lookaheadHeight;

    if (currentBlocks.length > 0 && usedHeightMm + needed > usableHeightMm) {
      pushPage();
    }

    currentBlocks.push(block);
    usedHeightMm += blockHeight;
  }

  if (currentBlocks.length > 0 || pages.length === 0) {
    pushPage();
  }

  return pages;
}

export function formatQuestionLabel(label: string, style: StyleProfile): string {
  const clean = label.trim();
  if (/^question\s+/i.test(clean)) return clean;
  switch (style.questionNumberStyle) {
    case 'dot':
      return `${clean}.`;
    case 'paren':
      return `${clean})`;
    case 'bracket':
      return `[${clean}]`;
    case 'q-prefix':
      return `Q${clean}.`;
  }
}

export function formatSubquestionLabel(label: string, style: StyleProfile): string {
  const clean = label.trim();
  switch (style.subquestionStyle) {
    case 'paren-letter':
      return `${clean})`;
    case 'dot-letter':
      return `${clean}.`;
    case 'roman': {
      const map: Record<string, string> = {
        a: 'i',
        b: 'ii',
        c: 'iii',
        d: 'iv',
        e: 'v',
        f: 'vi',
        g: 'vii',
        h: 'viii',
      };
      return `(${map[clean.toLowerCase()] || clean})`;
    }
  }
}
