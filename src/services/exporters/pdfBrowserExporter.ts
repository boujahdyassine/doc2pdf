import { jsPDF } from 'jspdf';
import 'svg2pdf.js';
import { mathjax } from 'mathjax-full/js/mathjax.js';
import { TeX } from 'mathjax-full/js/input/tex.js';
import { SVG } from 'mathjax-full/js/output/svg.js';
import { liteAdaptor } from 'mathjax-full/js/adaptors/liteAdaptor.js';
import { RegisterHTMLHandler } from 'mathjax-full/js/handlers/html.js';
import { AllPackages } from 'mathjax-full/js/input/tex/AllPackages.js';
import type { DocumentAssets, DocumentBlock, InlineSegment, StyleProfile } from '../../core/documentModel';
import { parseDocumentSource, parseInlineSegments } from '../../core/latexParser';
import { formatQuestionLabel, formatSubquestionLabel } from '../../core/pagination';
import {
  dataUrlToUint8Array,
  getImageDimensions,
  isSafeImageDataUrl,
  readPngDimensionsFromBytes,
} from '../../utils/imageCrop';

const A4_WIDTH_PT = 595.28;
const A4_HEIGHT_PT = 841.89;
const MM_TO_PT = 72 / 25.4;

// Singleton MathJax TeX -> SVG compiler running 100% in the browser
const adaptor = liteAdaptor();
RegisterHTMLHandler(adaptor);
const texInput = new TeX({ packages: AllPackages });
const svgOutput = new SVG({ fontCache: 'none' });
const mjDocument = mathjax.document('', { InputJax: texInput, OutputJax: svgOutput });

interface MathSvgPayload {
  svgEl: SVGSVGElement;
  widthPt: number;
  heightPt: number;
  verticalAlignPt: number;
}

function renderTexToSvgElement(
  latex: string,
  display: boolean,
  fontSizePt: number
): MathSvgPayload | null {
  try {
    const clean = latex
      .replace(/\[(illisible|illegible)\]/gi, '\\color{#8B2635}{\\text{[illisible]}}')
      .trim();
    if (!clean) return null;

    const node = mjDocument.convert(clean, { display });
    const rawSvg = adaptor.innerHTML(node);
    const widthMatch = rawSvg.match(/width="([\d.]+)ex"/);
    const heightMatch = rawSvg.match(/height="([\d.]+)ex"/);
    const vaMatch = rawSvg.match(/vertical-align:\s*([-\d.]+)ex/);

    const exToPt = fontSizePt * 0.465;
    const widthEx = widthMatch ? parseFloat(widthMatch[1]) : 4;
    const heightEx = heightMatch ? parseFloat(heightMatch[1]) : 2;
    const vaEx = vaMatch ? parseFloat(vaMatch[1]) : 0;

    const widthPt = Math.max(1, widthEx * exToPt);
    const heightPt = Math.max(1, heightEx * exToPt);

    const normalized = rawSvg.replace(/currentColor/g, '#141414');
    const parser = new DOMParser();
    const xmlDoc = parser.parseFromString(normalized, 'image/svg+xml');
    const svgEl = xmlDoc.documentElement as unknown as SVGSVGElement;
    if (!svgEl || svgEl.tagName.toLowerCase() !== 'svg') return null;

    svgEl.setAttribute('width', String(widthPt));
    svgEl.setAttribute('height', String(heightPt));

    return {
      svgEl,
      widthPt,
      heightPt,
      verticalAlignPt: vaEx * exToPt,
    };
  } catch {
    return null;
  }
}

function hexToRgb(hex: string): [number, number, number] {
  const clean = /^#[0-9a-fA-F]{6}$/.test(hex) ? hex.slice(1) : '141414';
  return [
    parseInt(clean.slice(0, 2), 16),
    parseInt(clean.slice(2, 4), 16),
    parseInt(clean.slice(4, 6), 16),
  ];
}

/**
 * Replaces rare Unicode punctuation unsupported by WinAnsi built-in PDF fonts
 * while preserving all standard French accented letters (é è ê ë à â ç î ï ô ö ù û ü œ « »).
 */
function sanitizePdfText(text: string): string {
  return text
    .replace(/\u202f/g, ' ')
    .replace(/\u00a0/g, ' ')
    .replace(/[\u2010-\u2012]/g, '-')
    .replace(/\u2212/g, '-');
}

interface PdfToken {
  kind: 'word' | 'space' | 'math' | 'illisible';
  text?: string;
  fontName: 'times' | 'helvetica' | 'courier';
  fontStyle: 'normal' | 'bold' | 'italic' | 'bolditalic';
  colorHex: string;
  underline?: boolean;
  math?: MathSvgPayload;
  width: number;
  height: number;
  descent: number;
}

interface PdfLine {
  tokens: PdfToken[];
  width: number;
  ascent: number;
  descent: number;
  lineHeight: number;
}

function measureTextWidth(
  doc: jsPDF,
  text: string,
  fontName: 'times' | 'helvetica' | 'courier',
  fontStyle: 'normal' | 'bold' | 'italic' | 'bolditalic',
  fontSizePt: number
): number {
  doc.setFont(fontName, fontStyle);
  doc.setFontSize(fontSizePt);
  return doc.getTextWidth(text);
}

function tokenizeInline(
  doc: jsPDF,
  segments: InlineSegment[],
  baseFont: 'times' | 'helvetica',
  fontSizePt: number,
  colorHex = '#141414',
  forceBold = false
): PdfToken[] {
  const tokens: PdfToken[] = [];

  for (const seg of segments) {
    if (seg.type === 'math') {
      const math = renderTexToSvgElement(seg.value, false, fontSizePt);
      if (math) {
        const descent = Math.max(0, -math.verticalAlignPt);
        tokens.push({
          kind: 'math',
          fontName: baseFont,
          fontStyle: 'normal',
          colorHex,
          math,
          width: math.widthPt,
          height: math.heightPt,
          descent,
        });
      } else {
        const clean = sanitizePdfText(seg.value);
        tokens.push({
          kind: 'word',
          text: clean,
          fontName: baseFont,
          fontStyle: 'italic',
          colorHex,
          width: measureTextWidth(doc, clean, baseFont, 'italic', fontSizePt),
          height: fontSizePt,
          descent: fontSizePt * 0.2,
        });
      }
      continue;
    }

    if (seg.type === 'illisible') {
      const fSize = fontSizePt * 0.88;
      tokens.push({
        kind: 'illisible',
        text: seg.value,
        fontName: 'courier',
        fontStyle: 'normal',
        colorHex: '#8B2635',
        underline: true,
        width: measureTextWidth(doc, seg.value, 'courier', 'normal', fSize),
        height: fontSizePt,
        descent: fontSizePt * 0.2,
      });
      continue;
    }

    const fontStyle: PdfToken['fontStyle'] =
      seg.type === 'bold'
        ? 'bold'
        : seg.type === 'italic'
          ? forceBold
            ? 'bolditalic'
            : 'italic'
          : forceBold
            ? 'bold'
            : 'normal';

    const clean = sanitizePdfText(seg.value);
    const parts = clean.split(/(\s+)/);
    for (const part of parts) {
      if (!part) continue;
      if (/^\s+$/.test(part)) {
        tokens.push({
          kind: 'space',
          text: ' ',
          fontName: baseFont,
          fontStyle,
          colorHex,
          underline: seg.type === 'underline',
          width: measureTextWidth(doc, ' ', baseFont, fontStyle, fontSizePt),
          height: fontSizePt,
          descent: fontSizePt * 0.2,
        });
      } else {
        tokens.push({
          kind: 'word',
          text: part,
          fontName: baseFont,
          fontStyle,
          colorHex,
          underline: seg.type === 'underline',
          width: measureTextWidth(doc, part, baseFont, fontStyle, fontSizePt),
          height: fontSizePt,
          descent: fontSizePt * 0.2,
        });
      }
    }
  }

  return tokens;
}

function wrapTokens(
  tokens: PdfToken[],
  maxWidth: number,
  fontSizePt: number,
  lineHeightMult: number
): PdfLine[] {
  const minLineHeight = fontSizePt * lineHeightMult;
  const lines: PdfLine[] = [];
  let current: PdfToken[] = [];
  let curWidth = 0;

  const flush = () => {
    while (current.length > 0 && current[current.length - 1].kind === 'space') {
      curWidth -= current.pop()!.width;
    }
    if (current.length === 0) return;

    let maxAscent = fontSizePt * 0.85;
    let maxDescent = fontSizePt * 0.25;
    for (const t of current) {
      if (t.kind === 'math' && t.math) {
        const asc = Math.max(fontSizePt * 0.85, t.height - t.descent);
        if (asc > maxAscent) maxAscent = asc;
        if (t.descent > maxDescent) maxDescent = t.descent;
      }
    }
    lines.push({
      tokens: current,
      width: curWidth,
      ascent: maxAscent,
      descent: maxDescent,
      lineHeight: Math.max(minLineHeight, maxAscent + maxDescent + fontSizePt * 0.24),
    });
    current = [];
    curWidth = 0;
  };

  for (const t of tokens) {
    if (t.kind === 'space' && current.length === 0) continue;
    if (current.length > 0 && curWidth + t.width > maxWidth && t.kind !== 'space') {
      flush();
    }
    current.push(t);
    curWidth += t.width;
  }
  flush();

  return lines;
}

function totalHeight(lines: PdfLine[]): number {
  return lines.reduce((sum, l) => sum + l.lineHeight, 0);
}

async function drawLines(
  doc: jsPDF,
  lines: PdfLine[],
  startX: number,
  startY: number,
  fontSizePt: number,
  align: 'left' | 'center' = 'left',
  maxWidth = 0
): Promise<number> {
  let y = startY;
  for (const line of lines) {
    let x = startX;
    if (align === 'center' && maxWidth > 0) {
      x = startX + Math.max(0, (maxWidth - line.width) / 2);
    }
    const baselineY = y + line.ascent;

    for (const tok of line.tokens) {
      if (tok.kind === 'math' && tok.math) {
        const svgTop = baselineY - (tok.height - tok.descent);
        await doc.svg(tok.math.svgEl, {
          x,
          y: svgTop,
          width: tok.math.widthPt,
          height: tok.math.heightPt,
        });
        x += tok.width;
      } else {
        const fSize = tok.kind === 'illisible' ? fontSizePt * 0.88 : fontSizePt;
        const [r, g, b] = hexToRgb(tok.colorHex);
        doc.setFont(tok.fontName, tok.fontStyle);
        doc.setFontSize(fSize);
        doc.setTextColor(r, g, b);
        doc.text(tok.text || '', x, baselineY);
        if (tok.underline && tok.text && tok.text.trim().length > 0) {
          doc.setDrawColor(r, g, b);
          doc.setLineWidth(tok.kind === 'illisible' ? 0.55 : 0.6);
          doc.line(x, baselineY + 1.4, x + tok.width, baselineY + 1.4);
        }
        x += tok.width;
      }
    }
    y += line.lineHeight;
  }
  return y;
}

function fitImageBox(
  naturalW: number,
  naturalH: number,
  maxW: number,
  maxH: number
): { drawW: number; drawH: number } {
  const safeW = Math.max(1, naturalW);
  const safeH = Math.max(1, naturalH);
  const scale = Math.min(maxW / safeW, maxH / safeH);
  return {
    drawW: safeW * scale,
    drawH: safeH * scale,
  };
}

/**
 * Generates a selectable-text A4 PDF with razor-sharp vector SVG math equations
 * and embedded cropped logos/diagrams completely in the browser.
 */
export async function generatePdfBlobBrowser(params: {
  source: string;
  style: StyleProfile;
  title?: string;
  assets?: DocumentAssets;
}): Promise<Blob> {
  const { source, style, title, assets } = params;
  const blocks = parseDocumentSource(source);
  const baseFont: 'times' | 'helvetica' = style.fontFamily === 'sans' ? 'helvetica' : 'times';

  // Preload image dimensions for all referenced logo/figure assets
  const imageDims = new Map<string, { width: number; height: number }>();
  if (assets) {
    const neededIds = new Set<string>();
    for (const b of blocks) {
      if (b.type === 'logo' && b.assetId) neededIds.add(b.assetId);
      if (b.type === 'figure' && b.assetId) neededIds.add(b.assetId);
    }
    for (const assetId of neededIds) {
      const url = assets[assetId];
      if (!isSafeImageDataUrl(url)) continue;
      let dims = await getImageDimensions(url);
      if (!dims) {
        const bytes = dataUrlToUint8Array(url);
        if (bytes) dims = readPngDimensionsFromBytes(bytes);
      }
      if (dims) imageDims.set(assetId, dims);
    }
  }

  const doc = new jsPDF({
    orientation: 'portrait',
    unit: 'pt',
    format: 'a4',
    compress: true,
  });

  doc.setProperties({
    title: title || 'FolioMath Document',
    creator: 'FolioMath',
  });

  const marginTop = style.marginsMm.top * MM_TO_PT;
  const marginRight = style.marginsMm.right * MM_TO_PT;
  const marginBottom = style.marginsMm.bottom * MM_TO_PT;
  const marginLeft = style.marginsMm.left * MM_TO_PT;
  const contentWidth = A4_WIDTH_PT - marginLeft - marginRight;
  const footerReserve = style.showPageNumbers ? 24 : 0;
  const bottomLimit = A4_HEIGHT_PT - marginBottom - footerReserve;

  const accentHex = /^#[0-9a-fA-F]{6}$/.test(style.accentColor)
    ? style.accentColor
    : '#141414';
  const [ar, ag, ab] = hexToRgb(accentHex);

  let y = marginTop;
  let rightFloat: { bottomY: number; reserveW: number } | null = null;
  const pageFooters = new Map<number, { left: string; right: string }>();

  const clearRightFloat = () => {
    if (rightFloat) {
      y = Math.max(y, rightFloat.bottomY);
      rightFloat = null;
    }
  };

  const activeTextWidth = () => {
    if (rightFloat && y < rightFloat.bottomY) {
      return Math.max(120, contentWidth - rightFloat.reserveW);
    }
    if (rightFloat && y >= rightFloat.bottomY) {
      rightFloat = null;
    }
    return contentWidth;
  };

  const drawHeaderRule = () => {
    if (style.showHeaderRule) {
      doc.setDrawColor(200, 200, 196);
      doc.setLineWidth(0.5);
      const ruleY = Math.max(20, marginTop - 10);
      doc.line(marginLeft, ruleY, A4_WIDTH_PT - marginRight, ruleY);
    }
  };

  const addNewPage = () => {
    rightFloat = null;
    doc.addPage('a4', 'portrait');
    y = marginTop;
    drawHeaderRule();
  };

  const ensureSpace = (neededPt: number) => {
    if (y > marginTop + 2 && y + neededPt > bottomLimit) {
      addNewPage();
    }
  };

  drawHeaderRule();

  const estimateHeight = (block: DocumentBlock): number => {
    switch (block.type) {
      case 'logo': {
        const dims = imageDims.get(block.assetId);
        if (!dims) return block.alt ? 18 : 0;
        const { drawH } = fitImageBox(dims.width, dims.height, contentWidth * 0.72, 64);
        return drawH + 14;
      }
      case 'footerBlock':
        return 0;
      case 'headerBlock': {
        const fsHdr = style.fontSizePt * 0.94;
        const rows = Math.max(block.left.length, block.right.length, 1);
        return rows * fsHdr * 1.28 + 16;
      }
      case 'title': {
        const fsTitle = style.fontSizePt * 1.52;
        const toks = tokenizeInline(doc, parseInlineSegments(block.content), baseFont, fsTitle, accentHex, true);
        return totalHeight(wrapTokens(toks, contentWidth, fsTitle, 1.25)) + (style.titleRule ? 18 : 14);
      }
      case 'subtitle': {
        const fsSub = style.fontSizePt * 1.12;
        const toks = tokenizeInline(doc, parseInlineSegments(block.content), baseFont, fsSub, '#333333');
        return totalHeight(wrapTokens(toks, contentWidth, fsSub, 1.3)) + 6;
      }
      case 'meta': {
        const fsMeta = style.fontSizePt * 0.9;
        const toks = tokenizeInline(doc, parseInlineSegments(block.content), baseFont, fsMeta, '#555555');
        return totalHeight(wrapTokens(toks, contentWidth, fsMeta, 1.3)) + 10;
      }
      case 'exercise':
        return style.fontSizePt * 1.6 + 8;
      case 'heading':
        return style.fontSizePt * 1.8 + 10;
      case 'paragraph': {
        const toks = tokenizeInline(doc, parseInlineSegments(block.content), baseFont, style.fontSizePt);
        return totalHeight(wrapTokens(toks, contentWidth, style.fontSizePt, style.lineHeight)) + 6;
      }
      case 'question': {
        const label = formatQuestionLabel(block.label, style);
        const toks = [
          ...tokenizeInline(doc, [{ type: 'bold', value: `${label} ` }], baseFont, style.fontSizePt, accentHex),
          ...tokenizeInline(doc, parseInlineSegments(block.content), baseFont, style.fontSizePt),
        ];
        return totalHeight(wrapTokens(toks, contentWidth, style.fontSizePt, style.lineHeight)) + 6;
      }
      case 'subquestion': {
        const label = formatSubquestionLabel(block.label, style);
        const toks = [
          ...tokenizeInline(doc, [{ type: 'bold', value: `${label} ` }], baseFont, style.fontSizePt, '#141414'),
          ...tokenizeInline(doc, parseInlineSegments(block.content), baseFont, style.fontSizePt),
        ];
        return totalHeight(wrapTokens(toks, contentWidth - 18, style.fontSizePt, style.lineHeight)) + 5;
      }
      case 'displayMath': {
        const info = renderTexToSvgElement(block.latex, true, style.fontSizePt);
        if (!info) return style.fontSizePt * 2.4;
        const scale = info.widthPt > contentWidth ? contentWidth / info.widthPt : 1;
        return info.heightPt * scale + 16;
      }
      case 'callout': {
        const toks = [
          ...tokenizeInline(doc, [{ type: 'bold', value: `${block.label}. ` }], baseFont, style.fontSizePt, accentHex),
          ...tokenizeInline(doc, parseInlineSegments(block.content), baseFont, style.fontSizePt),
        ];
        return totalHeight(wrapTokens(toks, contentWidth - 24, style.fontSizePt, style.lineHeight)) + 20;
      }
      case 'list': {
        let sum = 6;
        block.items.forEach((item, idx) => {
          const prefix = block.ordered ? `${idx + 1}. ` : '• ';
          const toks = tokenizeInline(doc, parseInlineSegments(prefix + item), baseFont, style.fontSizePt);
          sum += totalHeight(wrapTokens(toks, contentWidth - 18, style.fontSizePt, style.lineHeight)) + 3;
        });
        return sum;
      }
      case 'table': {
        const fsTbl = style.fontSizePt * 0.94;
        const rowH = fsTbl * 1.45 + 9;
        const capH = block.caption ? fsTbl * 1.6 : 0;
        return block.rows.length * rowH + capH + 18;
      }
      case 'figure': {
        const dims = block.assetId ? imageDims.get(block.assetId) : undefined;
        if (dims) {
          if (block.align === 'right') return 28;
          const { drawH } = fitImageBox(dims.width, dims.height, contentWidth * 0.68, 175);
          const capH = block.caption ? style.fontSizePt * 1.6 : 0;
          return drawH + capH + 18;
        }
        const fsFig = style.fontSizePt * 0.9;
        const toks = tokenizeInline(doc, parseInlineSegments(block.description), baseFont, fsFig, '#444444');
        const lines = wrapTokens(toks, contentWidth * 0.78, fsFig, 1.35);
        return totalHeight(lines) + fsFig * 2.5 + 34;
      }
      case 'divider':
        return 14;
      case 'pageBreak':
        return 0;
    }
  };

  for (let i = 0; i < blocks.length; i += 1) {
    const block = blocks[i];

    if (block.type === 'pageBreak') {
      addNewPage();
      continue;
    }

    const selfH = estimateHeight(block);
    const nextAttach =
      (block.type === 'logo' ||
        block.type === 'headerBlock' ||
        block.type === 'exercise' ||
        block.type === 'heading' ||
        block.type === 'title') &&
      i + 1 < blocks.length &&
      blocks[i + 1].type !== 'pageBreak'
        ? Math.min(180, estimateHeight(blocks[i + 1]))
        : 0;

    if (block.type !== 'footerBlock') {
      ensureSpace(selfH + nextAttach);
    }

    switch (block.type) {
      case 'logo': {
        clearRightFloat();
        const url = assets?.[block.assetId];
        const dims = imageDims.get(block.assetId);
        if (isSafeImageDataUrl(url) && dims) {
          const { drawW, drawH } = fitImageBox(dims.width, dims.height, contentWidth * 0.74, 64);
          const imgX = marginLeft + (contentWidth - drawW) / 2;
          const format = url.startsWith('data:image/jpeg') || url.startsWith('data:image/jpg') ? 'JPEG' : 'PNG';
          doc.addImage(url, format, imgX, y, drawW, drawH);
          y += drawH + 12;
        } else if (block.alt) {
          doc.setFont(baseFont, 'normal');
          doc.setFontSize(style.fontSizePt * 0.9);
          doc.setTextColor(70, 70, 70);
          doc.text(sanitizePdfText(block.alt), A4_WIDTH_PT / 2, y + style.fontSizePt, { align: 'center' });
          y += style.fontSizePt * 1.6;
        }
        break;
      }
      case 'footerBlock': {
        pageFooters.set(doc.getNumberOfPages(), { left: block.left, right: block.right });
        break;
      }
      case 'headerBlock': {
        clearRightFloat();
        const fsHdr = style.fontSizePt * 0.94;
        const lineH = fsHdr * 1.32;
        const leftClean = block.left.map((l) => sanitizePdfText(l));
        const rightClean = block.right.map((l) => sanitizePdfText(l));

        doc.setFont(baseFont, 'normal');
        doc.setFontSize(fsHdr);
        doc.setTextColor(ar, ag, ab);

        const maxLeftW = leftClean.reduce(
          (max, l) => Math.max(max, measureTextWidth(doc, l, baseFont, 'normal', fsHdr)),
          0
        );
        const leftCenterX = marginLeft + Math.min(contentWidth * 0.52, maxLeftW) / 2;

        leftClean.forEach((lineText, idx) => {
          doc.text(lineText, leftCenterX, y + fsHdr + idx * lineH, { align: 'center' });
        });
        rightClean.forEach((lineText, idx) => {
          doc.text(lineText, A4_WIDTH_PT - marginRight, y + fsHdr + idx * lineH, { align: 'right' });
        });

        const rows = Math.max(leftClean.length, rightClean.length, 1);
        y += rows * lineH + 14;
        break;
      }
      case 'title': {
        const fsTitle = style.fontSizePt * 1.52;
        const toks = tokenizeInline(doc, parseInlineSegments(block.content), baseFont, fsTitle, accentHex, true);
        const lines = wrapTokens(toks, contentWidth, fsTitle, 1.25);
        y = await drawLines(
          doc,
          lines,
          marginLeft,
          y,
          fsTitle,
          style.titleAlignment === 'center' ? 'center' : 'left',
          contentWidth
        );
        if (style.titleRule) {
          y += 4;
          doc.setDrawColor(ar, ag, ab);
          doc.setLineWidth(0.9);
          doc.line(marginLeft, y, A4_WIDTH_PT - marginRight, y);
          y += 10;
        } else {
          y += 10;
        }
        break;
      }
      case 'subtitle': {
        const fsSub = style.fontSizePt * 1.12;
        const toks = tokenizeInline(doc, parseInlineSegments(block.content), baseFont, fsSub, '#333333');
        const lines = wrapTokens(toks, contentWidth, fsSub, 1.3);
        y = await drawLines(
          doc,
          lines,
          marginLeft,
          y,
          fsSub,
          style.titleAlignment === 'center' ? 'center' : 'left',
          contentWidth
        );
        y += 4;
        break;
      }
      case 'meta': {
        const fsMeta = style.fontSizePt * 0.9;
        const toks = tokenizeInline(doc, parseInlineSegments(block.content), baseFont, fsMeta, '#555555');
        const lines = wrapTokens(toks, contentWidth, fsMeta, 1.3);
        y = await drawLines(
          doc,
          lines,
          marginLeft,
          y,
          fsMeta,
          style.titleAlignment === 'center' ? 'center' : 'left',
          contentWidth
        );
        y += 12;
        break;
      }
      case 'exercise': {
        clearRightFloat();
        if (y > marginTop + 4) y += 8;
        const fsEx = style.fontSizePt * 1.1;
        const labelText = sanitizePdfText(block.label);
        const titleText = block.title ? sanitizePdfText(block.title) : '';
        const labelW = measureTextWidth(doc, labelText, baseFont, 'bold', fsEx);
        const titleW = titleText ? measureTextWidth(doc, titleText, baseFont, 'italic', fsEx) + 6 : 0;
        const totalW = Math.min(contentWidth, labelW + titleW);

        doc.setFont(baseFont, 'bold');
        doc.setFontSize(fsEx);
        doc.setTextColor(ar, ag, ab);

        if (style.exerciseHeadingStyle === 'boxed') {
          const boxH = fsEx + 8;
          doc.setDrawColor(ar, ag, ab);
          doc.setLineWidth(0.85);
          doc.rect(marginLeft, y, Math.min(contentWidth, totalW + 14), boxH);
          doc.text(labelText, marginLeft + 7, y + fsEx + 0.5);
          if (titleText) {
            doc.setFont(baseFont, 'italic');
            doc.text(titleText, marginLeft + 7 + labelW + 6, y + fsEx + 0.5);
          }
          y += boxH + 6;
        } else if (style.exerciseHeadingStyle === 'underline') {
          doc.text(labelText, marginLeft, y + fsEx);
          doc.setDrawColor(ar, ag, ab);
          doc.setLineWidth(0.75);
          doc.line(marginLeft, y + fsEx + 1.8, marginLeft + labelW, y + fsEx + 1.8);
          if (titleText) {
            doc.setFont(baseFont, 'italic');
            doc.text(titleText, marginLeft + labelW + 6, y + fsEx);
          }
          y += fsEx * 1.45 + 3.5;
        } else if (style.exerciseHeadingStyle === 'rule-below') {
          doc.text(labelText, marginLeft, y + fsEx);
          if (titleText) {
            doc.setFont(baseFont, 'italic');
            doc.text(titleText, marginLeft + labelW + 6, y + fsEx);
          }
          y += fsEx + 3;
          doc.setDrawColor(ar, ag, ab);
          doc.setLineWidth(0.65);
          doc.line(marginLeft, y, A4_WIDTH_PT - marginRight, y);
          y += 5;
        } else {
          doc.text(labelText, marginLeft, y + fsEx);
          if (titleText) {
            doc.setFont(baseFont, 'italic');
            doc.text(titleText, marginLeft + labelW + 6, y + fsEx);
          }
          y += fsEx * 1.42 + 3;
        }
        break;
      }
      case 'heading': {
        clearRightFloat();
        if (y > marginTop + 4) y += 8;
        const mult = block.level === 1 ? 1.25 : block.level === 2 ? 1.1 : 1.02;
        const fsH = style.fontSizePt * mult;
        const toks = tokenizeInline(doc, parseInlineSegments(block.content), baseFont, fsH, accentHex, true);
        const lines = wrapTokens(toks, contentWidth, fsH, 1.3);
        y = await drawLines(doc, lines, marginLeft, y, fsH);
        y += 5;
        break;
      }
      case 'paragraph': {
        const toks = tokenizeInline(doc, parseInlineSegments(block.content), baseFont, style.fontSizePt);
        const lines = wrapTokens(toks, activeTextWidth(), style.fontSizePt, style.lineHeight);
        y = await drawLines(doc, lines, marginLeft, y, style.fontSizePt);
        y += 3.5;
        break;
      }
      case 'question': {
        const label = formatQuestionLabel(block.label, style);
        const toks = [
          ...tokenizeInline(doc, [{ type: 'bold', value: `${label} ` }], baseFont, style.fontSizePt, accentHex),
          ...tokenizeInline(doc, parseInlineSegments(block.content), baseFont, style.fontSizePt),
        ];
        const lines = wrapTokens(toks, activeTextWidth(), style.fontSizePt, style.lineHeight);
        y = await drawLines(doc, lines, marginLeft, y, style.fontSizePt);
        y += 3.5;
        break;
      }
      case 'subquestion': {
        const label = formatSubquestionLabel(block.label, style);
        const toks = [
          ...tokenizeInline(doc, [{ type: 'bold', value: `${label} ` }], baseFont, style.fontSizePt, '#141414'),
          ...tokenizeInline(doc, parseInlineSegments(block.content), baseFont, style.fontSizePt),
        ];
        const lines = wrapTokens(toks, Math.max(100, activeTextWidth() - 18), style.fontSizePt, style.lineHeight);
        y = await drawLines(doc, lines, marginLeft + 18, y, style.fontSizePt);
        y += 3;
        break;
      }
      case 'displayMath': {
        y += 4;
        const info = renderTexToSvgElement(block.latex, true, style.fontSizePt);
        if (info) {
          const availW = block.tag ? contentWidth - 42 : contentWidth;
          const scale = info.widthPt > availW ? availW / info.widthPt : 1;
          const drawW = info.widthPt * scale;
          const drawH = info.heightPt * scale;
          const x =
            style.displayMathAlignment === 'left-indent'
              ? marginLeft + 24
              : marginLeft + (contentWidth - drawW) / 2;

          await doc.svg(info.svgEl, {
            x,
            y,
            width: drawW,
            height: drawH,
          });

          if (block.tag) {
            doc.setFont(baseFont, 'normal');
            doc.setFontSize(style.fontSizePt);
            doc.setTextColor(34, 34, 34);
            doc.text(
              `(${block.tag})`,
              A4_WIDTH_PT - marginRight,
              y + drawH / 2 + style.fontSizePt * 0.35,
              { align: 'right' }
            );
          }
          y += drawH + 10;
        } else {
          doc.setFont('courier', 'normal');
          doc.setFontSize(style.fontSizePt * 0.85);
          doc.setTextColor(51, 51, 51);
          const wrapped = doc.splitTextToSize(sanitizePdfText(block.latex), contentWidth - 32);
          doc.text(wrapped, marginLeft + 16, y + style.fontSizePt);
          y += wrapped.length * style.fontSizePt * 1.3 + 8;
        }
        break;
      }
      case 'callout': {
        const innerW = contentWidth - 24;
        const toks = [
          ...tokenizeInline(doc, [{ type: 'bold', value: `${block.label}. ` }], baseFont, style.fontSizePt, accentHex),
          ...tokenizeInline(doc, parseInlineSegments(block.content), baseFont, style.fontSizePt),
        ];
        const lines = wrapTokens(toks, innerW, style.fontSizePt, style.lineHeight);
        const boxH = totalHeight(lines) + 14;
        doc.setFillColor(247, 247, 245);
        doc.setDrawColor(210, 210, 205);
        doc.setLineWidth(0.75);
        doc.rect(marginLeft, y, contentWidth, boxH, 'FD');
        await drawLines(doc, lines, marginLeft + 12, y + 7, style.fontSizePt);
        y += boxH + 10;
        break;
      }
      case 'list': {
        for (let idx = 0; idx < block.items.length; idx += 1) {
          const item = block.items[idx];
          const prefix = block.ordered ? `${idx + 1}. ` : '• ';
          const toks = tokenizeInline(doc, parseInlineSegments(prefix + item), baseFont, style.fontSizePt);
          const lines = wrapTokens(toks, contentWidth - 18, style.fontSizePt, style.lineHeight);
          const h = totalHeight(lines) + 3;
          ensureSpace(h);
          y = await drawLines(doc, lines, marginLeft + 14, y, style.fontSizePt);
          y += 3;
        }
        y += 4;
        break;
      }
      case 'table': {
        const fsTbl = style.fontSizePt * 0.94;
        const colCount = block.alignments.length || 1;
        const padX = 7;
        const padY = 4.5;

        // Tokenize all cells and measure natural column widths
        const cellTokens: PdfToken[][][] = block.rows.map((row) =>
          row.map((cell) =>
            tokenizeInline(doc, parseInlineSegments(cell), baseFont, fsTbl, accentHex)
          )
        );
        const colWidths = Array.from({ length: colCount }, (_, cIdx) => {
          let maxW = 28;
          for (let rIdx = 0; rIdx < cellTokens.length; rIdx += 1) {
            const toks = cellTokens[rIdx][cIdx] || [];
            const sumW = toks.reduce((s, t) => s + t.width, 0) + padX * 2;
            if (sumW > maxW) maxW = sumW;
          }
          return maxW;
        });

        const totalNaturalW = colWidths.reduce((s, w) => s + w, 0);
        const scaleW = totalNaturalW > contentWidth ? contentWidth / totalNaturalW : 1;
        const finalColWidths = colWidths.map((w) => w * scaleW);
        const tableW = finalColWidths.reduce((s, w) => s + w, 0);
        const tableX = marginLeft + Math.max(0, (contentWidth - tableW) / 2);

        // Compute wrapped lines and row heights
        const rowLayouts = cellTokens.map((rowToks) => {
          const wrappedCells = rowToks.map((toks, cIdx) =>
            wrapTokens(toks, Math.max(12, finalColWidths[cIdx] - padX * 2), fsTbl, 1.25)
          );
          const maxCellH = Math.max(
            fsTbl * 1.2,
            ...wrappedCells.map((lines) => totalHeight(lines))
          );
          return { wrappedCells, height: maxCellH + padY * 2 };
        });

        y += 6;
        let rowY = y;

        // Draw cells + text/math
        doc.setDrawColor(ar, ag, ab);
        doc.setLineWidth(0.65);

        const colXs: number[] = [tableX];
        for (let c = 0; c < colCount; c += 1) {
          colXs.push(colXs[c] + finalColWidths[c]);
        }

        const rowYs: number[] = [rowY];
        for (let rIdx = 0; rIdx < rowLayouts.length; rIdx += 1) {
          const layout = rowLayouts[rIdx];
          for (let cIdx = 0; cIdx < colCount; cIdx += 1) {
            const lines = layout.wrappedCells[cIdx] || [];
            const cellX = colXs[cIdx];
            const cellW = finalColWidths[cIdx];
            const align = block.alignments[cIdx] || 'c';
            const contentH = totalHeight(lines);
            const textStartY = rowY + (layout.height - contentH) / 2;

            for (let li = 0; li < lines.length; li += 1) {
              const singleLine = [lines[li]];
              let drawX = cellX + padX;
              if (align === 'c') {
                drawX = cellX + Math.max(padX, (cellW - lines[li].width) / 2);
              } else if (align === 'r') {
                drawX = cellX + Math.max(padX, cellW - padX - lines[li].width);
              }
              await drawLines(doc, singleLine, drawX, textStartY + li * lines[li].lineHeight, fsTbl);
            }
          }
          rowY += layout.height;
          rowYs.push(rowY);
        }

        // Draw exact horizontal lines requested (\hline / \toprule / \midrule / \bottomrule)
        doc.setDrawColor(ar, ag, ab);
        doc.setLineWidth(0.65);
        for (let rIdx = 0; rIdx < rowYs.length; rIdx += 1) {
          if (block.horizontalBorders[rIdx]) {
            doc.line(tableX, rowYs[rIdx], tableX + tableW, rowYs[rIdx]);
          }
        }

        // Draw exact vertical lines requested (| in colSpec)
        for (let cIdx = 0; cIdx < colXs.length; cIdx += 1) {
          if (block.verticalBorders[cIdx]) {
            doc.line(colXs[cIdx], rowYs[0], colXs[cIdx], rowYs[rowYs.length - 1]);
          }
        }

        y = rowY + 8;

        if (block.caption) {
          const capToks = tokenizeInline(doc, parseInlineSegments(block.caption), baseFont, fsTbl * 0.92, '#444444');
          const capLines = wrapTokens(capToks, contentWidth, fsTbl * 0.92, 1.25);
          y = await drawLines(doc, capLines, marginLeft, y, fsTbl * 0.92, 'center', contentWidth);
          y += 4;
        }
        y += 6;
        break;
      }
      case 'figure': {
        const imgUrl = block.assetId ? assets?.[block.assetId] : undefined;
        const dims = block.assetId ? imageDims.get(block.assetId) : undefined;
        if (isSafeImageDataUrl(imgUrl) && dims) {
          const format = imgUrl.startsWith('data:image/jpeg') || imgUrl.startsWith('data:image/jpg') ? 'JPEG' : 'PNG';
          const fsCap = style.fontSizePt * 0.88;
          if (block.align === 'right') {
            clearRightFloat();
            const { drawW, drawH } = fitImageBox(dims.width, dims.height, contentWidth * 0.36, 138);
            const imgX = A4_WIDTH_PT - marginRight - drawW;
            const imgY = y + 2;
            doc.addImage(imgUrl, format, imgX, imgY, drawW, drawH);
            let bottomY = imgY + drawH + 8;
            if (block.caption) {
              const capToks = tokenizeInline(doc, parseInlineSegments(block.caption), baseFont, fsCap, accentHex);
              const capLines = wrapTokens(capToks, drawW + 8, fsCap, 1.25);
              bottomY = await drawLines(doc, capLines, imgX - 4, imgY + drawH + 4, fsCap, 'center', drawW + 8);
              bottomY += 6;
            }
            rightFloat = { bottomY, reserveW: drawW + 14 };
            break;
          }

          clearRightFloat();
          const { drawW, drawH } = fitImageBox(dims.width, dims.height, contentWidth * 0.68, 175);
          const imgX = marginLeft + (contentWidth - drawW) / 2;
          y += 4;
          doc.addImage(imgUrl, format, imgX, y, drawW, drawH);
          y += drawH + 6;
          if (block.caption) {
            const capToks = tokenizeInline(doc, parseInlineSegments(block.caption), baseFont, fsCap, accentHex);
            const capLines = wrapTokens(capToks, contentWidth * 0.8, fsCap, 1.25);
            y = await drawLines(doc, capLines, marginLeft + contentWidth * 0.1, y, fsCap, 'center', contentWidth * 0.8);
            y += 4;
          }
          y += 6;
          break;
        }

        clearRightFloat();
        const fsFig = style.fontSizePt * 0.9;
        const boxW = contentWidth * 0.86;
        const boxX = marginLeft + (contentWidth - boxW) / 2;
        const kindLabel =
          block.kind === 'graph'
            ? 'GRAPHIQUE'
            : block.kind === 'diagram'
              ? 'SCHÉMA'
              : 'FIGURE';
        const heading = sanitizePdfText(
          block.caption ? `${kindLabel} — ${block.caption}` : `${kindLabel} (à insérer)`
        );
        const descToks = tokenizeInline(doc, parseInlineSegments(block.description), baseFont, fsFig, '#444444');
        const descLines = wrapTokens(toksOrEmpty(descToks), boxW - 28, fsFig, 1.35);
        const boxH = totalHeight(descLines) + fsFig * 2.1 + 24;

        y += 6;
        doc.setFillColor(250, 250, 248);
        doc.setDrawColor(138, 138, 134);
        doc.setLineWidth(0.7);
        doc.rect(boxX, y, boxW, boxH, 'FD');

        doc.setFont(baseFont, 'bold');
        doc.setFontSize(fsFig * 0.9);
        doc.setTextColor(ar, ag, ab);
        doc.text(heading, boxX + boxW / 2, y + 18, { align: 'center' });

        await drawLines(doc, descLines, boxX + 14, y + 26, fsFig, 'center', boxW - 28);
        y += boxH + 12;
        break;
      }
      case 'divider': {
        clearRightFloat();
        y += 4;
        doc.setDrawColor(204, 204, 202);
        doc.setLineWidth(0.6);
        doc.line(marginLeft, y, A4_WIDTH_PT - marginRight, y);
        y += 10;
        break;
      }
    }
  }

  const totalPages = doc.getNumberOfPages();
  const footerY = A4_HEIGHT_PT - Math.max(20, marginBottom - 10);
  for (let p = 1; p <= totalPages; p += 1) {
    doc.setPage(p);
    const customFooter = pageFooters.get(p);
    if (customFooter) {
      doc.setFont(baseFont, 'normal');
      doc.setFontSize(9);
      doc.setTextColor(40, 40, 40);
      if (customFooter.left) {
        doc.text(sanitizePdfText(customFooter.left), marginLeft, footerY, { align: 'left' });
      }
      if (customFooter.right) {
        doc.text(sanitizePdfText(customFooter.right), A4_WIDTH_PT - marginRight, footerY, {
          align: 'right',
        });
      }
    } else if (style.showPageNumbers) {
      doc.setFont(baseFont, 'normal');
      doc.setFontSize(9.5);
      doc.setTextColor(85, 85, 85);
      doc.text(`${p}`, A4_WIDTH_PT / 2, footerY, {
        align: 'center',
      });
    }
  }

  return doc.output('blob');
}

function toksOrEmpty(toks: PdfToken[]): PdfToken[] {
  return toks;
}
