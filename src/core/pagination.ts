import type { DocumentBlock, StyleProfile } from './documentModel';

export interface PaginatedPage {
  pageNumber: number;
  blocks: DocumentBlock[];
  /** Scale factor (0.72..1.0) to fit an explicit photographed page onto 1 A4 sheet */
  fitScale: number;
  hasPageBorder: boolean;
  pageBorderStyle?: 'solid' | 'double' | 'thin';
}

/**
 * Estimates block vertical height in millimeters on an A4 sheet (210 x 297 mm).
 */
export function estimateBlockHeightMm(
  block: DocumentBlock,
  style: StyleProfile,
  contentWidthMm: number
): number {
  const fontScale = style.fontSizePt / 11;
  const lineMm = style.fontSizePt * 0.3528 * style.lineHeight;
  const charsPerLine = Math.max(24, Math.floor(contentWidthMm / (1.72 * fontScale)));

  const estimateWrappedLines = (text: string): number => {
    if (!text) return 1;
    const readable = text.replace(/\\[a-zA-Z]+/g, 'xx').replace(/[${}]/g, '');
    return Math.max(1, Math.ceil(readable.length / charsPerLine));
  };

  switch (block.type) {
    case 'pageBreak':
      return 9999;
    case 'pageBorder':
      return 0;
    case 'divider':
      return 4.5;
    case 'dottedLines':
      return block.count * (lineMm * 1.45) + 2;
    case 'logo':
      return 26 * fontScale;
    case 'footerBlock':
      return 0;
    case 'headerBlock': {
      const hasLogo = Boolean(block.leftLogoAssetId || block.rightLogoAssetId);
      const rows = Math.max(block.left.length, block.right.length, 1);
      const textH = rows * lineMm * 0.96 + (block.leftBox || block.rightBox ? 7 : 5) * fontScale;
      return Math.max(textH, hasLogo ? 24 * fontScale : 0);
    }
    case 'title':
      return 10 * fontScale + Math.max(0, estimateWrappedLines(block.content) - 1) * lineMm * 1.2;
    case 'subtitle':
      return 6.5 * fontScale;
    case 'meta':
      return 5.5 * fontScale;
    case 'exercise':
      return (style.exerciseHeadingStyle === 'boxed' ? 11 : 8) * fontScale;
    case 'heading':
      return (block.level === 1 ? 9.5 : block.level === 2 ? 8 : 6.8) * fontScale;
    case 'question':
      return estimateWrappedLines(block.content) * lineMm + 1.4;
    case 'subquestion':
      return estimateWrappedLines(block.content) * lineMm + 1.1;
    case 'checkboxItem':
      return estimateWrappedLines(block.content) * lineMm * 0.96 + 0.7;
    case 'choiceGrid': {
      const rows = Math.ceil(block.items.length / Math.max(1, block.cols));
      const colW = contentWidthMm / Math.max(1, block.cols);
      const colChars = Math.max(12, Math.floor(colW / (1.8 * fontScale)));
      let totalH = 0;
      for (let r = 0; r < rows; r += 1) {
        const slice = block.items.slice(r * block.cols, (r + 1) * block.cols);
        const maxLines = Math.max(
          1,
          ...slice.map((it) => {
            const readable = it.replace(/\\[a-zA-Z]+/g, 'xx').replace(/[${}]/g, '');
            const hasTall = /\\(frac|dfrac|begin\{pmatrix\}|begin\{vmatrix\})/.test(it);
            return Math.max(Math.ceil(readable.length / colChars), hasTall ? 1.85 : 1);
          })
        );
        totalH += maxLines * lineMm + 1.2;
      }
      return totalH + 1.2;
    }
    case 'columns': {
      const colGap = block.rule ? 7 : 5;
      const colW = (contentWidthMm - colGap * (block.count - 1)) / block.count;
      const colHeights = block.columns.map((colBlocks) =>
        colBlocks.reduce((sum, b) => sum + estimateBlockHeightMm(b, style, colW), 0)
      );
      return Math.max(12, ...colHeights) + 3;
    }
    case 'paragraph':
      return estimateWrappedLines(block.content) * lineMm + 1.6;
    case 'callout':
      return (estimateWrappedLines(block.content) + 1) * lineMm + 5.5;
    case 'list':
      return (
        block.items.reduce((sum, item) => sum + estimateWrappedLines(item) * lineMm + 0.8, 0) + 2
      );
    case 'table': {
      const rowH = Math.max(6.0, lineMm * 1.04);
      const captionH = block.caption ? 5.0 : 0;
      return block.rows.length * rowH + captionH + 4.5;
    }
    case 'figure':
      if (block.align === 'right' && block.assetId) return 10 * fontScale;
      return (block.assetId ? 48 : 26) * fontScale;
    case 'displayMath': {
      const explicitRows = (block.latex.match(/\\\\/g) || []).length + 1;
      const hasTallOps =
        /\\(frac|dfrac|int|sum|prod|lim|begin\{pmatrix\}|begin\{bmatrix\}|begin\{vmatrix\}|begin\{cases\}|begin\{array\})/.test(
          block.latex
        );
      const matrixRows = (() => {
        const m = block.latex.match(
          /\\begin\{(pmatrix|bmatrix|vmatrix|matrix|cases)\}([\s\S]*?)\\end\{\1\}/
        );
        if (!m) return 0;
        return Math.max(2, (m[2].match(/\\\\/g) || []).length + 1);
      })();
      const baseRows = Math.max(explicitRows, matrixRows);
      const singleRowHeight = hasTallOps ? 13 : 8.2;
      return Math.max(10, baseRows * singleRowHeight * fontScale) + 5;
    }
  }
}

export function computePageFitScale(
  blocks: DocumentBlock[],
  style: StyleProfile,
  autoFitOnePage = true
): { scale: number; estimatedHeightMm: number; usableHeightMm: number } {
  const pageHeightMm = 297;
  const pageWidthMm = 210;
  const hasBorder = blocks.some((b) => b.type === 'pageBorder');
  const borderPad = hasBorder ? 4 : 0;
  const hasCustomFooter = blocks.some((b) => b.type === 'footerBlock');
  const footerReserveMm = style.showPageNumbers || hasCustomFooter ? 11 : 2;
  const usableHeightMm = Math.max(
    140,
    pageHeightMm - style.marginsMm.top - style.marginsMm.bottom - footerReserveMm - borderPad * 2
  );
  const contentWidthMm = Math.max(
    100,
    pageWidthMm - style.marginsMm.left - style.marginsMm.right - borderPad * 2
  );

  const estimatedHeightMm = blocks.reduce(
    (sum, b) => sum + estimateBlockHeightMm(b, style, contentWidthMm),
    0
  );

  if (!autoFitOnePage || estimatedHeightMm <= usableHeightMm) {
    return { scale: 1, estimatedHeightMm, usableHeightMm };
  }

  // Smoothly compress font size & vertical rhythm down to 0.72 so 1 photo = 1 A4 page
  const rawRatio = usableHeightMm / estimatedHeightMm;
  const clamped = Math.max(0.72, Math.min(1, Math.sqrt(rawRatio) * 0.98));
  return { scale: Number(clamped.toFixed(3)), estimatedHeightMm, usableHeightMm };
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
 * Groups DocumentBlocks into A4 pages.
 * When `autoFitOnePage` is true (default), explicit `\newpage` segments ALWAYS stay
 * strictly 1-to-1 with 1 A4 sheet (scaling down cleanly if slightly taller than A4).
 */
export function paginateBlocks(
  blocks: DocumentBlock[],
  style: StyleProfile,
  autoFitOnePage = true
): PaginatedPage[] {
  if (blocks.length === 0) {
    return [{ pageNumber: 1, blocks: [], fitScale: 1, hasPageBorder: false }];
  }

  const hasExplicitBreaks = blocks.some((b) => b.type === 'pageBreak');
  const buildPage = (pageBlocks: DocumentBlock[], pageNumber: number): PaginatedPage => {
    const borderBlk = pageBlocks.find(
      (b): b is Extract<DocumentBlock, { type: 'pageBorder' }> => b.type === 'pageBorder'
    );
    const filtered = pageBlocks.filter((b) => b.type !== 'pageBorder');
    const { scale } = computePageFitScale(pageBlocks, style, autoFitOnePage);
    return {
      pageNumber,
      blocks: filtered,
      fitScale: scale,
      hasPageBorder: Boolean(borderBlk),
      pageBorderStyle: borderBlk?.style,
    };
  };

  // If photo pages are separated by \newpage OR autoFitOnePage is enabled on a single photo page,
  // keep each photographed section strictly on one A4 page!
  if (autoFitOnePage) {
    const rawPages: DocumentBlock[][] = [[]];
    for (const block of blocks) {
      if (block.type === 'pageBreak') {
        if (rawPages[rawPages.length - 1].length > 0) {
          rawPages.push([]);
        }
        continue;
      }
      rawPages[rawPages.length - 1].push(block);
    }
    const nonEmpty = rawPages.filter((p) => p.length > 0);
    if (nonEmpty.length === 0) {
      return [{ pageNumber: 1, blocks: [], fitScale: 1, hasPageBorder: false }];
    }
    // Only skip auto-overflow split when explicit page breaks exist OR content fits within reasonable scale
    const allReasonable = nonEmpty.every(
      (p) => computePageFitScale(p, style, true).estimatedHeightMm <= 460
    );
    if (hasExplicitBreaks || allReasonable) {
      return nonEmpty.map((p, idx) => buildPage(p, idx + 1));
    }
  }

  // Fallback automatic pagination for very long un-broken pasted documents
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
    pages.push(buildPage(currentBlocks, pages.length + 1));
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
    let lookaheadHeight = 0;
    if (isHeadingBlock(block) && i + 1 < blocks.length && blocks[i + 1].type !== 'pageBreak') {
      lookaheadHeight = Math.min(
        usableHeightMm * 0.4,
        estimateBlockHeightMm(blocks[i + 1], style, contentWidthMm)
      );
    }

    if (currentBlocks.length > 0 && usedHeightMm + blockHeight + lookaheadHeight > usableHeightMm) {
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

export function formatQuestionLabel(
  label: string,
  style: StyleProfile,
  rawPrefix?: string,
  useStyleOverride = false
): string {
  if (!useStyleOverride && rawPrefix) return rawPrefix;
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

export function formatSubquestionLabel(
  label: string,
  style: StyleProfile,
  rawPrefix?: string,
  useStyleOverride = false
): string {
  if (!useStyleOverride && rawPrefix) return rawPrefix;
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
