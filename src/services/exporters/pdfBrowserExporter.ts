import { jsPDF } from 'jspdf';
import 'svg2pdf.js';
import { mathjax } from 'mathjax-full/js/mathjax.js';
import { TeX } from 'mathjax-full/js/input/tex.js';
import { SVG } from 'mathjax-full/js/output/svg.js';
import { liteAdaptor } from 'mathjax-full/js/adaptors/liteAdaptor.js';
import { RegisterHTMLHandler } from 'mathjax-full/js/handlers/html.js';
import { AllPackages } from 'mathjax-full/js/input/tex/AllPackages.js';
import type {
  DocumentAssets,
  DocumentBlock,
  FooterRuleStyle,
  InlineSegment,
  StyleProfile,
} from '../../core/documentModel';
import { parseDocumentSource, parseInlineSegments } from '../../core/latexParser';
import { formatQuestionLabel, formatSubquestionLabel, paginateBlocks } from '../../core/pagination';
import {
  dataUrlToUint8Array,
  getImageDimensions,
  isSafeImageDataUrl,
  readPngDimensionsFromBytes,
} from '../../utils/imageCrop';

const A4_WIDTH_PT = 595.28;
const A4_HEIGHT_PT = 841.89;
const MM_TO_PT = 72 / 25.4;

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

function sanitizePdfText(text: string): string {
  return text
    .replace(/\u202f/g, ' ')
    .replace(/\u00a0/g, ' ')
    .replace(/[\u2010-\u2012]/g, '-')
    .replace(/\u2212/g, '-');
}

interface PdfToken {
  kind: 'word' | 'space' | 'math' | 'illisible' | 'checkbox';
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

function makeCheckboxToken(fontSizePt: number, colorHex: string): PdfToken {
  const size = fontSizePt * 0.72;
  return {
    kind: 'checkbox',
    fontName: 'times',
    fontStyle: 'normal',
    colorHex,
    width: size + 4,
    height: size,
    descent: fontSizePt * 0.08,
  };
}

/**
 * Recursively tokenizes inline segments so nested \textbf{\textit{\underline{...}}}
 * render with exact combined bold + italic + underline styles.
 */
function tokenizeInline(
  doc: jsPDF,
  segments: InlineSegment[],
  baseFont: 'times' | 'helvetica',
  fontSizePt: number,
  colorHex = '#141414',
  forceBold = false,
  forceItalic = false,
  forceUnderline = false
): PdfToken[] {
  const tokens: PdfToken[] = [];

  for (const seg of segments) {
    if (seg.type === 'bold') {
      tokens.push(
        ...tokenizeInline(
          doc,
          parseInlineSegments(seg.value),
          baseFont,
          fontSizePt,
          colorHex,
          true,
          forceItalic,
          forceUnderline
        )
      );
      continue;
    }
    if (seg.type === 'italic') {
      tokens.push(
        ...tokenizeInline(
          doc,
          parseInlineSegments(seg.value),
          baseFont,
          fontSizePt,
          colorHex,
          forceBold,
          true,
          forceUnderline
        )
      );
      continue;
    }
    if (seg.type === 'underline') {
      tokens.push(
        ...tokenizeInline(
          doc,
          parseInlineSegments(seg.value),
          baseFont,
          fontSizePt,
          colorHex,
          forceBold,
          forceItalic,
          true
        )
      );
      continue;
    }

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
      forceBold && forceItalic
        ? 'bolditalic'
        : forceBold
          ? 'bold'
          : forceItalic
            ? 'italic'
            : 'normal';

    // Replace literal unicode checkbox □ with crisp vector checkbox glyph
    const clean = sanitizePdfText(seg.value);
    const chunks = clean.split(/(□|☐)/);
    for (const chunk of chunks) {
      if (!chunk) continue;
      if (chunk === '□' || chunk === '☐') {
        tokens.push(makeCheckboxToken(fontSizePt, colorHex));
        continue;
      }
      const parts = chunk.split(/(\s+)/);
      for (const part of parts) {
        if (!part) continue;
        if (/^\s+$/.test(part)) {
          tokens.push({
            kind: 'space',
            text: ' ',
            fontName: baseFont,
            fontStyle,
            colorHex,
            underline: forceUnderline,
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
            underline: forceUnderline,
            width: measureTextWidth(doc, part, baseFont, fontStyle, fontSizePt),
            height: fontSizePt,
            descent: fontSizePt * 0.2,
          });
        }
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
    let maxDescent = fontSizePt * 0.24;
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
      lineHeight: Math.max(minLineHeight, maxAscent + maxDescent + fontSizePt * 0.2),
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
  align: 'left' | 'center' | 'right' = 'left',
  maxWidth = 0
): Promise<number> {
  let y = startY;
  for (const line of lines) {
    let x = startX;
    if (align === 'center' && maxWidth > 0) {
      x = startX + Math.max(0, (maxWidth - line.width) / 2);
    } else if (align === 'right' && maxWidth > 0) {
      x = startX + Math.max(0, maxWidth - line.width);
    }
    const baselineY = y + line.ascent;

    for (const tok of line.tokens) {
      if (tok.kind === 'checkbox') {
        const boxSize = tok.height;
        const [r, g, b] = hexToRgb(tok.colorHex);
        doc.setDrawColor(r, g, b);
        doc.setLineWidth(0.7);
        doc.rect(x, baselineY - boxSize + 0.6, boxSize, boxSize);
        x += tok.width;
      } else if (tok.kind === 'math' && tok.math) {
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

function drawDashedRect(
  doc: jsPDF,
  x: number,
  y: number,
  w: number,
  h: number
): void {
  const dash = 3.5;
  const gap = 2.5;
  const drawDashedLine = (x1: number, y1: number, x2: number, y2: number) => {
    const dx = x2 - x1;
    const dy = y2 - y1;
    const len = Math.hypot(dx, dy);
    if (len <= 0) return;
    const ux = dx / len;
    const uy = dy / len;
    let pos = 0;
    while (pos < len) {
      const end = Math.min(len, pos + dash);
      doc.line(x1 + ux * pos, y1 + uy * pos, x1 + ux * end, y1 + uy * end);
      pos += dash + gap;
    }
  };
  drawDashedLine(x, y, x + w, y);
  drawDashedLine(x + w, y, x + w, y + h);
  drawDashedLine(x + w, y + h, x, y + h);
  drawDashedLine(x, y + h, x, y);
}

function collectAssetIds(blocks: DocumentBlock[], set: Set<string>) {
  for (const b of blocks) {
    if (b.type === 'logo' && b.assetId) set.add(b.assetId);
    if (b.type === 'figure' && b.assetId) set.add(b.assetId);
    if (b.type === 'headerBlock') {
      if (b.leftLogoAssetId) set.add(b.leftLogoAssetId);
      if (b.rightLogoAssetId) set.add(b.rightLogoAssetId);
    }
    if (b.type === 'columns') {
      for (const col of b.columns) collectAssetIds(col, set);
    }
  }
}

export async function generatePdfBlobBrowser(params: {
  source: string;
  style: StyleProfile;
  title?: string;
  assets?: DocumentAssets;
  applyStyleExample?: boolean;
  autoFitOnePage?: boolean;
}): Promise<Blob> {
  const {
    source,
    style,
    title,
    assets,
    applyStyleExample = false,
    autoFitOnePage = true,
  } = params;

  const allBlocks = parseDocumentSource(source);
  const paginatedPages = paginateBlocks(allBlocks, style, autoFitOnePage);
  const baseFont: 'times' | 'helvetica' =
    applyStyleExample && style.fontFamily === 'sans' ? 'helvetica' : 'times';

  const imageDims = new Map<string, { width: number; height: number }>();
  if (assets) {
    const neededIds = new Set<string>();
    collectAssetIds(allBlocks, neededIds);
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

  const accentHex =
    applyStyleExample && /^#[0-9a-fA-F]{6}$/.test(style.accentColor)
      ? style.accentColor
      : '#141414';
  const [ar, ag, ab] = hexToRgb(accentHex);

  const effectiveMarginsMm = applyStyleExample
    ? style.marginsMm
    : { top: 12, right: 12, bottom: 13, left: 12 };

  for (let pIdx = 0; pIdx < paginatedPages.length; pIdx += 1) {
    const page = paginatedPages[pIdx];
    if (pIdx > 0) doc.addPage('a4', 'portrait');

    const fitScale = page.fitScale;
    const baseFs = style.fontSizePt * fitScale;
    const lineMult = Math.max(1.2, style.lineHeight * (fitScale < 0.9 ? 0.95 : 1));

    const outerLeft = effectiveMarginsMm.left * MM_TO_PT;
    const outerRight = effectiveMarginsMm.right * MM_TO_PT;
    const outerTop = effectiveMarginsMm.top * MM_TO_PT;
    const outerBottom = effectiveMarginsMm.bottom * MM_TO_PT;

    const borderPadX = page.hasPageBorder ? 14 : 0;
    const borderPadTop = page.hasPageBorder ? 12 : 0;
    const borderPadBottom = page.hasPageBorder ? 10 : 0;

    if (page.hasPageBorder) {
      doc.setDrawColor(26, 26, 26);
      if (page.pageBorderStyle === 'double') {
        doc.setLineWidth(0.9);
        doc.rect(
          outerLeft,
          outerTop,
          A4_WIDTH_PT - outerLeft - outerRight,
          A4_HEIGHT_PT - outerTop - outerBottom
        );
        doc.rect(
          outerLeft + 2.5,
          outerTop + 2.5,
          A4_WIDTH_PT - outerLeft - outerRight - 5,
          A4_HEIGHT_PT - outerTop - outerBottom - 5
        );
      } else {
        doc.setLineWidth(page.pageBorderStyle === 'thin' ? 0.65 : 1.05);
        doc.rect(
          outerLeft,
          outerTop,
          A4_WIDTH_PT - outerLeft - outerRight,
          A4_HEIGHT_PT - outerTop - outerBottom
        );
      }
    }

    const pageLeft = outerLeft + borderPadX;
    const pageRight = A4_WIDTH_PT - outerRight - borderPadX;
    const pageContentWidth = pageRight - pageLeft;
    let y = outerTop + borderPadTop;

    const pageFooter = page.blocks.find(
      (b): b is Extract<DocumentBlock, { type: 'footerBlock' }> => b.type === 'footerBlock'
    );
    const bodyBlocks = page.blocks.filter((b) => b.type !== 'footerBlock');

    const renderBlocksInRegion = async (
      blocks: DocumentBlock[],
      regionLeft: number,
      regionWidth: number,
      startY: number
    ): Promise<number> => {
      let curY = startY;
      let localFloat: { bottomY: number; reserveW: number } | null = null;
      let justOpenedRightFloat = false;

      const clearLocalFloat = () => {
        if (localFloat) {
          curY = Math.max(curY, localFloat.bottomY);
          localFloat = null;
        }
      };

      const activeW = () => {
        if (localFloat && curY < localFloat.bottomY) {
          return Math.max(85, regionWidth - localFloat.reserveW);
        }
        if (localFloat && curY >= localFloat.bottomY) {
          localFloat = null;
        }
        return regionWidth;
      };

      for (const block of blocks) {
        const allowFloatOnExercise = justOpenedRightFloat;
        justOpenedRightFloat = false;
        switch (block.type) {
          case 'pageBorder':
          case 'footerBlock':
          case 'pageBreak':
            break;

          case 'logo': {
            clearLocalFloat();
            const url = assets?.[block.assetId];
            const dims = imageDims.get(block.assetId);
            if (isSafeImageDataUrl(url) && dims) {
              const { drawW, drawH } = fitImageBox(
                dims.width,
                dims.height,
                regionWidth * 0.74,
                64 * fitScale
              );
              const imgX =
                block.align === 'left'
                  ? regionLeft
                  : block.align === 'right'
                    ? regionLeft + regionWidth - drawW
                    : regionLeft + (regionWidth - drawW) / 2;
              const format =
                url.startsWith('data:image/jpeg') || url.startsWith('data:image/jpg')
                  ? 'JPEG'
                  : 'PNG';
              doc.addImage(url, format, imgX, curY, drawW, drawH);
              curY += drawH + 10 * fitScale;
            }
            break;
          }

          case 'headerBlock': {
            clearLocalFloat();
            const fsHdr = baseFs * 0.92;
            const lineH = fsHdr * 1.3;
            const leftColW = regionWidth * 0.51;
            const rightColW = regionWidth * 0.46;

            // Measure left box
            const leftPadX = block.leftBox && block.leftBox !== 'none' ? 8 : 0;
            const leftPadY = block.leftBox && block.leftBox !== 'none' ? 6 : 0;
            let leftHeight = leftPadY * 2;
            const leftImgUrl = block.leftLogoAssetId ? assets?.[block.leftLogoAssetId] : undefined;
            const leftImgDims = block.leftLogoAssetId
              ? imageDims.get(block.leftLogoAssetId)
              : undefined;
            let leftImgSize = { drawW: 0, drawH: 0 };
            if (isSafeImageDataUrl(leftImgUrl) && leftImgDims) {
              leftImgSize = fitImageBox(
                leftImgDims.width,
                leftImgDims.height,
                leftColW - leftPadX * 2,
                58 * fitScale
              );
              leftHeight += leftImgSize.drawH + 4;
            }
            const leftTokenLines = block.left.map((l) =>
              wrapTokens(
                tokenizeInline(doc, parseInlineSegments(l), baseFont, fsHdr, accentHex),
                leftColW - leftPadX * 2,
                fsHdr,
                1.28
              )
            );
            const leftTextH = leftTokenLines.reduce((s, ls) => s + totalHeight(ls), 0);
            leftHeight += leftTextH;

            // Measure right box/logo
            const rightPadX = block.rightBox && block.rightBox !== 'none' ? 8 : 0;
            const rightPadY = block.rightBox && block.rightBox !== 'none' ? 6 : 0;
            let rightHeight = rightPadY * 2;
            const rightImgUrl = block.rightLogoAssetId ? assets?.[block.rightLogoAssetId] : undefined;
            const rightImgDims = block.rightLogoAssetId
              ? imageDims.get(block.rightLogoAssetId)
              : undefined;
            let rightImgSize = { drawW: 0, drawH: 0 };
            if (isSafeImageDataUrl(rightImgUrl) && rightImgDims) {
              rightImgSize = fitImageBox(
                rightImgDims.width,
                rightImgDims.height,
                rightColW - rightPadX * 2,
                60 * fitScale
              );
              rightHeight += rightImgSize.drawH + (block.right.length > 0 ? 4 : 0);
            }
            const rightTokenLines = block.right.map((l) =>
              wrapTokens(
                tokenizeInline(doc, parseInlineSegments(l), baseFont, fsHdr, accentHex),
                rightColW - rightPadX * 2,
                fsHdr,
                1.28
              )
            );
            const rightTextH = rightTokenLines.reduce((s, ls) => s + totalHeight(ls), 0);
            rightHeight += rightTextH;

            // Draw left border box if requested
            if (block.leftBox && block.leftBox !== 'none') {
              const boxW = Math.min(
                leftColW,
                Math.max(
                  ...leftTokenLines.flatMap((ls) => ls.map((l) => l.width)),
                  leftImgSize.drawW,
                  100
                ) +
                  leftPadX * 2 +
                  6
              );
              doc.setDrawColor(50, 50, 50);
              doc.setLineWidth(0.75);
              if (block.leftBox === 'dashed') {
                drawDashedRect(doc, regionLeft, curY, boxW, leftHeight);
              } else {
                doc.rect(regionLeft, curY, boxW, leftHeight);
              }
            }

            // Draw left content
            let ly = curY + leftPadY;
            if (isSafeImageDataUrl(leftImgUrl) && leftImgSize.drawW > 0) {
              const fmt =
                leftImgUrl.startsWith('data:image/jpeg') || leftImgUrl.startsWith('data:image/jpg')
                  ? 'JPEG'
                  : 'PNG';
              doc.addImage(leftImgUrl, fmt, regionLeft + leftPadX, ly, leftImgSize.drawW, leftImgSize.drawH);
              ly += leftImgSize.drawH + 4;
            }
            for (const ls of leftTokenLines) {
              ly = await drawLines(doc, ls, regionLeft + leftPadX, ly, fsHdr, 'left', leftColW);
            }

            // Draw right border box if requested
            const rightAnchorX = regionLeft + regionWidth;
            if (block.rightBox && block.rightBox !== 'none') {
              const boxW = Math.min(
                rightColW,
                Math.max(
                  ...rightTokenLines.flatMap((ls) => ls.map((l) => l.width)),
                  rightImgSize.drawW,
                  100
                ) +
                  rightPadX * 2 +
                  6
              );
              doc.setDrawColor(50, 50, 50);
              doc.setLineWidth(0.75);
              if (block.rightBox === 'dashed') {
                drawDashedRect(doc, rightAnchorX - boxW, curY, boxW, rightHeight);
              } else {
                doc.rect(rightAnchorX - boxW, curY, boxW, rightHeight);
              }
            }

            // Draw right content
            let ry = curY + rightPadY;
            if (isSafeImageDataUrl(rightImgUrl) && rightImgSize.drawW > 0) {
              const fmt =
                rightImgUrl.startsWith('data:image/jpeg') || rightImgUrl.startsWith('data:image/jpg')
                  ? 'JPEG'
                  : 'PNG';
              doc.addImage(
                rightImgUrl,
                fmt,
                rightAnchorX - rightPadX - rightImgSize.drawW,
                ry,
                rightImgSize.drawW,
                rightImgSize.drawH
              );
              ry += rightImgSize.drawH + 4;
            }
            for (const ls of rightTokenLines) {
              ry = await drawLines(
                doc,
                ls,
                rightAnchorX - rightColW,
                ry,
                fsHdr,
                'right',
                rightColW - rightPadX
              );
            }

            curY += Math.max(leftHeight, rightHeight, lineH) + 10 * fitScale;
            break;
          }

          case 'title': {
            clearLocalFloat();
            const fsTitle = baseFs * 1.48;
            const hasInlineStyle = /\\(?:textbf|textit|emph|underline)\{/.test(block.content);
            const toks = tokenizeInline(
              doc,
              parseInlineSegments(block.content),
              baseFont,
              fsTitle,
              accentHex,
              !hasInlineStyle
            );
            const lines = wrapTokens(toks, regionWidth, fsTitle, 1.24);
            curY = await drawLines(
              doc,
              lines,
              regionLeft,
              curY,
              fsTitle,
              applyStyleExample && style.titleAlignment === 'left' ? 'left' : 'center',
              regionWidth
            );
            if (applyStyleExample && style.titleRule) {
              curY += 3;
              doc.setDrawColor(ar, ag, ab);
              doc.setLineWidth(0.8);
              doc.line(regionLeft, curY, regionLeft + regionWidth, curY);
              curY += 7 * fitScale;
            } else {
              curY += 5 * fitScale;
            }
            break;
          }

          case 'subtitle': {
            clearLocalFloat();
            const fsSub = baseFs * 1.12;
            const toks = tokenizeInline(
              doc,
              parseInlineSegments(block.content),
              baseFont,
              fsSub,
              accentHex
            );
            const lines = wrapTokens(toks, regionWidth, fsSub, 1.28);
            curY = await drawLines(
              doc,
              lines,
              regionLeft,
              curY,
              fsSub,
              applyStyleExample && style.titleAlignment === 'left' ? 'left' : 'center',
              regionWidth
            );
            curY += 7 * fitScale;
            break;
          }

          case 'meta': {
            clearLocalFloat();
            const fsMeta = baseFs * 0.92;
            const toks = tokenizeInline(
              doc,
              parseInlineSegments(block.content),
              baseFont,
              fsMeta,
              '#333333'
            );
            const lines = wrapTokens(toks, regionWidth, fsMeta, 1.28);
            curY = await drawLines(
              doc,
              lines,
              regionLeft,
              curY,
              fsMeta,
              applyStyleExample && style.titleAlignment === 'left' ? 'left' : 'center',
              regionWidth
            );
            curY += 8 * fitScale;
            break;
          }

          case 'exercise': {
            if (!allowFloatOnExercise) {
              clearLocalFloat();
            }
            if (curY > outerTop + borderPadTop + 6) curY += 6 * fitScale;
            const fsEx = baseFs * 1.08;
            const labelToks = tokenizeInline(
              doc,
              parseInlineSegments(block.label),
              baseFont,
              fsEx,
              accentHex,
              true,
              false,
              !applyStyleExample || style.exerciseHeadingStyle === 'underline'
            );
            const titleToks = block.title
              ? [
                  {
                    kind: 'space' as const,
                    text: ' ',
                    fontName: baseFont,
                    fontStyle: 'normal' as const,
                    colorHex: accentHex,
                    width: measureTextWidth(doc, '  ', baseFont, 'normal', fsEx),
                    height: fsEx,
                    descent: fsEx * 0.2,
                  },
                  ...tokenizeInline(
                    doc,
                    parseInlineSegments(block.title),
                    baseFont,
                    fsEx,
                    accentHex,
                    false
                  ),
                ]
              : [];
            const lines = wrapTokens([...labelToks, ...titleToks], activeW(), fsEx, 1.3);
            curY = await drawLines(doc, lines, regionLeft, curY, fsEx);
            curY += 4 * fitScale;
            break;
          }

          case 'heading': {
            clearLocalFloat();
            if (curY > outerTop + borderPadTop + 6) curY += 5 * fitScale;
            const mult = block.level === 1 ? 1.2 : block.level === 2 ? 1.08 : 1.02;
            const fsH = baseFs * mult;
            const toks = tokenizeInline(
              doc,
              parseInlineSegments(block.content),
              baseFont,
              fsH,
              accentHex,
              true
            );
            const lines = wrapTokens(toks, regionWidth, fsH, 1.28);
            curY = await drawLines(doc, lines, regionLeft, curY, fsH);
            curY += 4 * fitScale;
            break;
          }

          case 'paragraph': {
            const toks = tokenizeInline(doc, parseInlineSegments(block.content), baseFont, baseFs);
            const lines = wrapTokens(toks, activeW(), baseFs, lineMult);
            curY = await drawLines(doc, lines, regionLeft, curY, baseFs);
            curY += 3 * fitScale;
            break;
          }

          case 'question': {
            const label = formatQuestionLabel(
              block.label,
              style,
              block.rawPrefix,
              applyStyleExample
            );
            const toks = [
              ...tokenizeInline(doc, [{ type: 'bold', value: `${label} ` }], baseFont, baseFs, accentHex),
              ...tokenizeInline(doc, parseInlineSegments(block.content), baseFont, baseFs),
            ];
            const lines = wrapTokens(toks, activeW(), baseFs, lineMult);
            curY = await drawLines(doc, lines, regionLeft, curY, baseFs);
            curY += 2.5 * fitScale;
            break;
          }

          case 'subquestion': {
            const label = formatSubquestionLabel(
              block.label,
              style,
              block.rawPrefix,
              applyStyleExample
            );
            const toks = [
              ...tokenizeInline(doc, [{ type: 'bold', value: `${label} ` }], baseFont, baseFs, '#141414'),
              ...tokenizeInline(doc, parseInlineSegments(block.content), baseFont, baseFs),
            ];
            const lines = wrapTokens(toks, Math.max(80, activeW() - 14), baseFs, lineMult);
            curY = await drawLines(doc, lines, regionLeft + 14, curY, baseFs);
            curY += 2 * fitScale;
            break;
          }

          case 'checkboxItem': {
            const toks = [
              makeCheckboxToken(baseFs, '#141414'),
              ...tokenizeInline(doc, parseInlineSegments(block.content), baseFont, baseFs),
            ];
            const lines = wrapTokens(toks, Math.max(80, activeW() - 10), baseFs, lineMult);
            curY = await drawLines(doc, lines, regionLeft + 10, curY, baseFs);
            curY += 1.6 * fitScale;
            break;
          }

          case 'choiceGrid': {
            const cols = Math.max(1, block.cols);
            const gapX = 10;
            const availW = Math.max(90, activeW() - 8);
            const colW = (availW - gapX * (cols - 1)) / cols;
            const rowCount = Math.ceil(block.items.length / cols);
            for (let r = 0; r < rowCount; r += 1) {
              let rowMaxH = baseFs * lineMult;
              for (let c = 0; c < cols; c += 1) {
                const idx = r * cols + c;
                if (idx >= block.items.length) continue;
                const itemText = block.items[idx];
                const toks = [
                  ...(block.checkbox ? [makeCheckboxToken(baseFs, '#141414')] : []),
                  ...tokenizeInline(doc, parseInlineSegments(itemText), baseFont, baseFs),
                ];
                const lines = wrapTokens(toks, colW, baseFs, lineMult);
                const cellEndY = await drawLines(
                  doc,
                  lines,
                  regionLeft + 8 + c * (colW + gapX),
                  curY,
                  baseFs
                );
                rowMaxH = Math.max(rowMaxH, cellEndY - curY);
              }
              curY += rowMaxH + 2.5 * fitScale;
            }
            curY += 1.5 * fitScale;
            break;
          }

          case 'dottedLines': {
            clearLocalFloat();
            const step = 15 * fitScale;
            doc.setDrawColor(40, 40, 40);
            doc.setLineWidth(0.7);
            doc.setLineDashPattern([1.2, 2.2], 0);
            for (let li = 0; li < block.count; li += 1) {
              curY += step;
              doc.line(regionLeft, curY, regionLeft + regionWidth, curY);
            }
            doc.setLineDashPattern([], 0);
            curY += 5 * fitScale;
            break;
          }

          case 'columns': {
            clearLocalFloat();
            const colGap = block.rule ? 18 : 14;
            const colW = (regionWidth - colGap * (block.count - 1)) / block.count;
            const startColsY = curY;
            let maxColEndY = startColsY;
            for (let c = 0; c < block.count; c += 1) {
              const colX = regionLeft + c * (colW + colGap);
              const endY = await renderBlocksInRegion(
                block.columns[c] || [],
                colX,
                colW,
                startColsY
              );
              maxColEndY = Math.max(maxColEndY, endY);
            }
            if (block.rule) {
              doc.setDrawColor(50, 50, 50);
              doc.setLineWidth(0.65);
              for (let c = 1; c < block.count; c += 1) {
                const ruleX = regionLeft + c * colW + (c - 0.5) * colGap;
                doc.line(ruleX, startColsY, ruleX, maxColEndY - 2);
              }
            }
            curY = maxColEndY + 6 * fitScale;
            break;
          }

          case 'displayMath': {
            curY += 3 * fitScale;
            const info = renderTexToSvgElement(block.latex, true, baseFs);
            const activeRegW = activeW();
            if (info) {
              const availW = block.tag ? activeRegW - 36 : activeRegW;
              const scale = info.widthPt > availW ? availW / info.widthPt : 1;
              const drawW = info.widthPt * scale;
              const drawH = info.heightPt * scale;
              const x =
                applyStyleExample && style.displayMathAlignment === 'left-indent'
                  ? regionLeft + 20
                  : regionLeft + (activeRegW - drawW) / 2;
              await doc.svg(info.svgEl, { x, y: curY, width: drawW, height: drawH });
              if (block.tag) {
                doc.setFont(baseFont, 'normal');
                doc.setFontSize(baseFs);
                doc.setTextColor(34, 34, 34);
                doc.text(
                  `(${block.tag})`,
                  regionLeft + regionWidth,
                  curY + drawH / 2 + baseFs * 0.35,
                  { align: 'right' }
                );
              }
              curY += drawH + 7 * fitScale;
            } else {
              doc.setFont('courier', 'normal');
              doc.setFontSize(baseFs * 0.85);
              doc.setTextColor(51, 51, 51);
              const wrapped = doc.splitTextToSize(sanitizePdfText(block.latex), regionWidth - 20);
              doc.text(wrapped, regionLeft + 10, curY + baseFs);
              curY += wrapped.length * baseFs * 1.3 + 6;
            }
            break;
          }

          case 'callout': {
            clearLocalFloat();
            const innerW = regionWidth - 20;
            const toks = [
              ...tokenizeInline(doc, [{ type: 'bold', value: `${block.label}. ` }], baseFont, baseFs, accentHex),
              ...tokenizeInline(doc, parseInlineSegments(block.content), baseFont, baseFs),
            ];
            const lines = wrapTokens(toks, innerW, baseFs, lineMult);
            const boxH = totalHeight(lines) + 12;
            doc.setFillColor(247, 247, 245);
            doc.setDrawColor(200, 200, 196);
            doc.setLineWidth(0.7);
            doc.rect(regionLeft, curY, regionWidth, boxH, 'FD');
            await drawLines(doc, lines, regionLeft + 10, curY + 6, baseFs);
            curY += boxH + 8 * fitScale;
            break;
          }

          case 'list': {
            for (let idx = 0; idx < block.items.length; idx += 1) {
              const item = block.items[idx];
              const prefix = block.ordered ? `${idx + 1}. ` : '• ';
              const toks = tokenizeInline(doc, parseInlineSegments(prefix + item), baseFont, baseFs);
              const lines = wrapTokens(toks, Math.max(80, activeW() - 14), baseFs, lineMult);
              curY = await drawLines(doc, lines, regionLeft + 12, curY, baseFs);
              curY += 2 * fitScale;
            }
            curY += 3 * fitScale;
            break;
          }

          case 'table': {
            clearLocalFloat();
            const fsTbl = baseFs * 0.94;
            const colCount = block.alignments.length || 1;
            const padX = 6;
            const padY = 4;
            const cellTokens: PdfToken[][][] = block.rows.map((row) =>
              row.map((cell) =>
                tokenizeInline(doc, parseInlineSegments(cell), baseFont, fsTbl, accentHex)
              )
            );
            const colWidths = Array.from({ length: colCount }, (_, cIdx) => {
              let maxW = 24;
              for (let rIdx = 0; rIdx < cellTokens.length; rIdx += 1) {
                const toks = cellTokens[rIdx][cIdx] || [];
                const sumW = toks.reduce((s, t) => s + t.width, 0) + padX * 2;
                if (sumW > maxW) maxW = sumW;
              }
              return maxW;
            });
            const totalNaturalW = colWidths.reduce((s, w) => s + w, 0);
            const scaleW = totalNaturalW > regionWidth ? regionWidth / totalNaturalW : 1;
            const finalColWidths = colWidths.map((w) => w * scaleW);
            const tableW = finalColWidths.reduce((s, w) => s + w, 0);
            const tableX = regionLeft + Math.max(0, (regionWidth - tableW) / 2);

            const rowLayouts = cellTokens.map((rowToks) => {
              const wrappedCells = rowToks.map((toks, cIdx) =>
                wrapTokens(toks, Math.max(12, finalColWidths[cIdx] - padX * 2), fsTbl, 1.24)
              );
              const maxCellH = Math.max(
                fsTbl * 1.15,
                ...wrappedCells.map((lines) => totalHeight(lines))
              );
              return { wrappedCells, height: maxCellH + padY * 2 };
            });

            curY += 4 * fitScale;
            let rowY = curY;
            const colXs: number[] = [tableX];
            for (let c = 0; c < colCount; c += 1) colXs.push(colXs[c] + finalColWidths[c]);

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
                  let drawX = cellX + padX;
                  if (align === 'c') {
                    drawX = cellX + Math.max(padX, (cellW - lines[li].width) / 2);
                  } else if (align === 'r') {
                    drawX = cellX + Math.max(padX, cellW - padX - lines[li].width);
                  }
                  await drawLines(
                    doc,
                    [lines[li]],
                    drawX,
                    textStartY + li * lines[li].lineHeight,
                    fsTbl
                  );
                }
              }
              rowY += layout.height;
              rowYs.push(rowY);
            }
            doc.setDrawColor(ar, ag, ab);
            doc.setLineWidth(0.65);
            for (let rIdx = 0; rIdx < rowYs.length; rIdx += 1) {
              if (block.horizontalBorders[rIdx]) {
                doc.line(tableX, rowYs[rIdx], tableX + tableW, rowYs[rIdx]);
              }
            }
            for (let cIdx = 0; cIdx < colXs.length; cIdx += 1) {
              if (block.verticalBorders[cIdx]) {
                doc.line(colXs[cIdx], rowYs[0], colXs[cIdx], rowYs[rowYs.length - 1]);
              }
            }
            curY = rowY + 6 * fitScale;
            if (block.caption) {
              const capToks = tokenizeInline(
                doc,
                parseInlineSegments(block.caption),
                baseFont,
                fsTbl * 0.92,
                '#444444'
              );
              const capLines = wrapTokens(capToks, regionWidth, fsTbl * 0.92, 1.24);
              curY = await drawLines(
                doc,
                capLines,
                regionLeft,
                curY,
                fsTbl * 0.92,
                'center',
                regionWidth
              );
            }
            curY += 4 * fitScale;
            break;
          }

          case 'figure': {
            const imgUrl = block.assetId ? assets?.[block.assetId] : undefined;
            const dims = block.assetId ? imageDims.get(block.assetId) : undefined;
            if (isSafeImageDataUrl(imgUrl) && dims) {
              const format =
                imgUrl.startsWith('data:image/jpeg') || imgUrl.startsWith('data:image/jpg')
                  ? 'JPEG'
                  : 'PNG';
              const fsCap = baseFs * 0.88;
              if (block.align === 'right') {
                clearLocalFloat();
                const { drawW, drawH } = fitImageBox(
                  dims.width,
                  dims.height,
                  regionWidth * 0.36,
                  148 * fitScale
                );
                const imgX = regionLeft + regionWidth - drawW;
                const imgY = curY + 2;
                doc.addImage(imgUrl, format, imgX, imgY, drawW, drawH);
                let bottomY = imgY + drawH + 6;
                if (block.caption) {
                  const capToks = tokenizeInline(
                    doc,
                    parseInlineSegments(block.caption),
                    baseFont,
                    fsCap,
                    accentHex
                  );
                  const capLines = wrapTokens(capToks, drawW + 8, fsCap, 1.24);
                  bottomY =
                    (await drawLines(
                      doc,
                      capLines,
                      imgX - 4,
                      imgY + drawH + 3,
                      fsCap,
                      'center',
                      drawW + 8
                    )) + 4;
                }
                localFloat = { bottomY, reserveW: drawW + 14 };
                justOpenedRightFloat = true;
                break;
              }
              clearLocalFloat();
              const { drawW, drawH } = fitImageBox(
                dims.width,
                dims.height,
                regionWidth * 0.68,
                165 * fitScale
              );
              const imgX = regionLeft + (regionWidth - drawW) / 2;
              curY += 3 * fitScale;
              doc.addImage(imgUrl, format, imgX, curY, drawW, drawH);
              curY += drawH + 5;
              if (block.caption) {
                const capToks = tokenizeInline(
                  doc,
                  parseInlineSegments(block.caption),
                  baseFont,
                  fsCap,
                  accentHex
                );
                const capLines = wrapTokens(capToks, regionWidth * 0.8, fsCap, 1.24);
                curY =
                  (await drawLines(
                    doc,
                    capLines,
                    regionLeft + regionWidth * 0.1,
                    curY,
                    fsCap,
                    'center',
                    regionWidth * 0.8
                  )) + 4;
              }
              break;
            }
            clearLocalFloat();
            const fsFig = baseFs * 0.88;
            const boxW = regionWidth * 0.86;
            const boxX = regionLeft + (regionWidth - boxW) / 2;
            const kindLabel =
              block.kind === 'graph'
                ? 'GRAPHIQUE'
                : block.kind === 'diagram'
                  ? 'SCHÉMA'
                  : 'FIGURE';
            const heading = sanitizePdfText(
              block.caption ? `${kindLabel} — ${block.caption}` : `${kindLabel} (à insérer)`
            );
            const descToks = tokenizeInline(
              doc,
              parseInlineSegments(block.description),
              baseFont,
              fsFig,
              '#444444'
            );
            const descLines = wrapTokens(descToks, boxW - 24, fsFig, 1.32);
            const boxH = totalHeight(descLines) + fsFig * 2 + 20;
            curY += 5;
            doc.setFillColor(250, 250, 248);
            doc.setDrawColor(138, 138, 134);
            doc.setLineWidth(0.7);
            doc.rect(boxX, curY, boxW, boxH, 'FD');
            doc.setFont(baseFont, 'bold');
            doc.setFontSize(fsFig * 0.9);
            doc.setTextColor(ar, ag, ab);
            doc.text(heading, boxX + boxW / 2, curY + 15, { align: 'center' });
            await drawLines(doc, descLines, boxX + 12, curY + 23, fsFig, 'center', boxW - 24);
            curY += boxH + 8;
            break;
          }

          case 'divider': {
            clearLocalFloat();
            curY += 4 * fitScale;
            doc.setDrawColor(40, 40, 40);
            doc.setLineWidth(0.65);
            doc.line(regionLeft, curY, regionLeft + regionWidth, curY);
            curY += 8 * fitScale;
            break;
          }
        }
      }
      clearLocalFloat();
      return curY;
    };

    await renderBlocksInRegion(bodyBlocks, pageLeft, pageContentWidth, y);

    // Draw footer pinned inside page/border bottom
    const footerBaselineY = A4_HEIGHT_PT - outerBottom - borderPadBottom - 4;
    if (pageFooter) {
      const ruleStyle: FooterRuleStyle = pageFooter.rule || 'none';
      if (ruleStyle === 'double') {
        doc.setDrawColor(34, 34, 34);
        doc.setLineWidth(0.7);
        doc.line(pageLeft, footerBaselineY - 14.5, pageRight, footerBaselineY - 14.5);
        doc.line(pageLeft, footerBaselineY - 12, pageRight, footerBaselineY - 12);
      } else if (ruleStyle === 'single') {
        doc.setDrawColor(34, 34, 34);
        doc.setLineWidth(0.65);
        doc.line(pageLeft, footerBaselineY - 12, pageRight, footerBaselineY - 12);
      }
      doc.setFont(baseFont, 'normal');
      doc.setFontSize(9);
      doc.setTextColor(34, 34, 34);
      if (pageFooter.left) {
        doc.text(sanitizePdfText(pageFooter.left), pageLeft, footerBaselineY, { align: 'left' });
      }
      if (pageFooter.right) {
        doc.text(sanitizePdfText(pageFooter.right), pageRight, footerBaselineY, { align: 'right' });
      }
    } else if (applyStyleExample && style.showPageNumbers) {
      doc.setFont(baseFont, 'normal');
      doc.setFontSize(9.5);
      doc.setTextColor(85, 85, 85);
      doc.text(`${page.pageNumber}`, A4_WIDTH_PT / 2, footerBaselineY, { align: 'center' });
    }
  }

  return doc.output('blob');
}
