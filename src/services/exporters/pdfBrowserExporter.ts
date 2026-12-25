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
  HeaderBoxStyle,
  InlineSegment,
  StyleProfile,
} from '../../core/documentModel';
import { parseDocumentSource, parseInlineSegments } from '../../core/latexParser';
import {
  formatQuestionLabel,
  formatSubquestionLabel,
  paginateBlocks,
} from '../../core/pagination';
import { unescapeTextPunctuation } from '../../core/structuredLayout';
import { getImageDimensions, isSafeImageDataUrl } from '../../utils/imageCrop';

const PAGE_W = 210; // A4 mm
const PAGE_H = 297; // A4 mm
const PT_TO_MM = 25.4 / 72;

// Initialize MathJax TeX -> SVG singleton once (pure client-side, zero WASM, zero network calls)
const adaptor = liteAdaptor();
RegisterHTMLHandler(adaptor);
const texInput = new TeX({ packages: AllPackages });
const svgOutput = new SVG({ fontCache: 'none' });
const mjDoc = mathjax.document('', { InputJax: texInput, OutputJax: svgOutput });

function hexToRgb(hex: string | undefined): [number, number, number] {
  const clean = (hex || '#141414').replace('#', '');
  if (!/^[0-9a-fA-F]{6}$/.test(clean)) return [20, 20, 20];
  return [
    parseInt(clean.slice(0, 2), 16),
    parseInt(clean.slice(2, 4), 16),
    parseInt(clean.slice(4, 6), 16),
  ];
}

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

function latexToSvgElement(
  rawLatex: string,
  display: boolean,
  fontSizePt: number,
  colorHex: string
): { el: SVGSVGElement; widthMm: number; heightMm: number } | null {
  try {
    const cleaned = (rawLatex || '')
      .replace(/[\u00A0\u202F]/g, ' ')
      .replace(/\u2212/g, '-')
      .replace(/\[(illisible|illegible)\]/gi, '\\text{[illisible]}')
      .replace(/\\&/g, '&')
      .trim();
    if (!cleaned) return null;
    const node = mjDoc.convert(cleaned, { display });
    const inner = adaptor.innerHTML(node);
    const parser = new DOMParser();
    const parsed = parser.parseFromString(inner, 'image/svg+xml');
    const svg = parsed.querySelector('svg');
    if (!svg) return null;

    const wEx = parseFloat(svg.getAttribute('width') || '2');
    const hEx = parseFloat(svg.getAttribute('height') || '1');
    const exMm = fontSizePt * PT_TO_MM * 0.48;
    const widthMm = Math.max(0.5, (Number.isFinite(wEx) ? wEx : 2) * exMm);
    const heightMm = Math.max(1.0, (Number.isFinite(hEx) ? hEx : 1) * exMm);

    svg.setAttribute('style', `color: ${colorHex};`);
    svg.querySelectorAll('[fill="currentColor"]').forEach((n) => n.setAttribute('fill', colorHex));
    svg.querySelectorAll('[stroke="currentColor"]').forEach((n) => n.setAttribute('stroke', colorHex));
    svg.setAttribute('width', `${widthMm.toFixed(3)}mm`);
    svg.setAttribute('height', `${heightMm.toFixed(3)}mm`);

    return { el: document.importNode(svg, true) as SVGSVGElement, widthMm, heightMm };
  } catch {
    return null;
  }
}

interface InlineRun {
  kind: 'text' | 'math' | 'code' | 'illisible';
  text: string;
  bold: boolean;
  italic: boolean;
  underline: boolean;
}

function flattenInlineRuns(
  input: string,
  bold = false,
  italic = false,
  underline = false
): InlineRun[] {
  const segs: InlineSegment[] = parseInlineSegments(unescapeTextPunctuation(input || ''));
  const runs: InlineRun[] = [];
  for (const s of segs) {
    if (s.type === 'bold') runs.push(...flattenInlineRuns(s.value, true, italic, underline));
    else if (s.type === 'italic') runs.push(...flattenInlineRuns(s.value, bold, true, underline));
    else if (s.type === 'underline') runs.push(...flattenInlineRuns(s.value, bold, italic, true));
    else if (s.type === 'math') runs.push({ kind: 'math', text: s.value, bold, italic, underline });
    else if (s.type === 'code') runs.push({ kind: 'code', text: s.value, bold, italic, underline });
    else if (s.type === 'illisible') runs.push({ kind: 'illisible', text: s.value, bold, italic, underline });
    else if (s.value) runs.push({ kind: 'text', text: s.value, bold, italic, underline });
  }
  return runs;
}

function setDocFont(doc: jsPDF, family: 'times' | 'helvetica', bold: boolean, italic: boolean): void {
  const style = bold && italic ? 'bolditalic' : bold ? 'bold' : italic ? 'italic' : 'normal';
  doc.setFont(family, style);
}

interface FlowAtom {
  kind: 'space' | 'word' | 'math' | 'code' | 'illisible';
  text: string;
  widthMm: number;
  heightMm: number;
  bold: boolean;
  italic: boolean;
  underline: boolean;
  mathEl?: SVGSVGElement;
}

function tokenizeRuns(
  doc: jsPDF,
  runs: InlineRun[],
  fontFamily: 'times' | 'helvetica',
  fontSizePt: number,
  colorHex: string
): FlowAtom[] {
  const atoms: FlowAtom[] = [];
  doc.setFontSize(fontSizePt);
  const baseLineMm = fontSizePt * PT_TO_MM;

  for (const run of runs) {
    if (run.kind === 'math') {
      const rendered = latexToSvgElement(run.text, false, fontSizePt, colorHex);
      if (rendered) {
        atoms.push({
          kind: 'math',
          text: run.text,
          widthMm: rendered.widthMm + 0.35,
          heightMm: rendered.heightMm,
          bold: run.bold,
          italic: run.italic,
          underline: run.underline,
          mathEl: rendered.el,
        });
      } else {
        setDocFont(doc, fontFamily, run.bold, true);
        atoms.push({
          kind: 'word',
          text: run.text,
          widthMm: doc.getTextWidth(run.text),
          heightMm: baseLineMm,
          bold: run.bold,
          italic: true,
          underline: run.underline,
        });
      }
      continue;
    }

    if (run.kind === 'code') {
      const codeFontPt = fontSizePt * 0.88;
      doc.setFont('courier', run.bold ? 'bold' : 'normal');
      doc.setFontSize(codeFontPt);
      const parts = run.text.split(/([ \t]+)/);
      for (const part of parts) {
        if (!part) continue;
        if (/^[ \t]+$/.test(part)) {
          atoms.push({
            kind: 'space',
            text: part.replace(/\t/g, '    '),
            widthMm: doc.getTextWidth(part.replace(/\t/g, '    ')),
            heightMm: baseLineMm,
            bold: run.bold,
            italic: false,
            underline: run.underline,
          });
        } else {
          atoms.push({
            kind: 'code',
            text: part,
            widthMm: doc.getTextWidth(part),
            heightMm: baseLineMm,
            bold: run.bold,
            italic: false,
            underline: run.underline,
          });
        }
      }
      doc.setFontSize(fontSizePt);
      continue;
    }

    if (run.kind === 'illisible') {
      doc.setFont('courier', 'normal');
      doc.setFontSize(fontSizePt * 0.85);
      atoms.push({
        kind: 'illisible',
        text: run.text,
        widthMm: doc.getTextWidth(run.text) + 0.4,
        heightMm: baseLineMm,
        bold: false,
        italic: false,
        underline: true,
      });
      doc.setFontSize(fontSizePt);
      continue;
    }

    setDocFont(doc, fontFamily, run.bold, run.italic);
    const parts = run.text.split(/(\s+)/);
    for (const part of parts) {
      if (!part) continue;
      if (/^\s+$/.test(part)) {
        atoms.push({
          kind: 'space',
          text: ' ',
          widthMm: doc.getTextWidth(' '),
          heightMm: baseLineMm,
          bold: run.bold,
          italic: run.italic,
          underline: run.underline,
        });
      } else {
        atoms.push({
          kind: 'word',
          text: part,
          widthMm: doc.getTextWidth(part),
          heightMm: baseLineMm,
          bold: run.bold,
          italic: run.italic,
          underline: run.underline,
        });
      }
    }
  }
  return atoms;
}

function wrapAtoms(atoms: FlowAtom[], maxWidthMm: number): FlowAtom[][] {
  const lines: FlowAtom[][] = [[]];
  let curW = 0;

  for (const atom of atoms) {
    const curLine = lines[lines.length - 1];
    if (atom.kind === 'space') {
      if (curLine.length === 0) continue;
      curLine.push(atom);
      curW += atom.widthMm;
      continue;
    }
    if (curLine.length > 0 && curW + atom.widthMm > maxWidthMm) {
      while (curLine.length > 0 && curLine[curLine.length - 1].kind === 'space') {
        curLine.pop();
      }
      lines.push([atom]);
      curW = atom.widthMm;
    } else {
      curLine.push(atom);
      curW += atom.widthMm;
    }
  }
  for (const line of lines) {
    while (line.length > 0 && line[line.length - 1].kind === 'space') line.pop();
  }
  return lines.filter((l) => l.length > 0);
}

async function renderWrappedRuns(
  doc: jsPDF,
  text: string,
  x: number,
  y: number,
  maxWidth: number,
  opts: {
    fontFamily: 'times' | 'helvetica';
    fontSizePt: number;
    lineHeight: number;
    colorHex: string;
    rgb: [number, number, number];
    align?: 'left' | 'center' | 'right';
    defaultBold?: boolean;
    defaultItalic?: boolean;
    defaultUnderline?: boolean;
  }
): Promise<number> {
  const runs = flattenInlineRuns(
    text,
    opts.defaultBold ?? false,
    opts.defaultItalic ?? false,
    opts.defaultUnderline ?? false
  );
  const atoms = tokenizeRuns(doc, runs, opts.fontFamily, opts.fontSizePt, opts.colorHex);
  if (atoms.length === 0) return y;
  const lines = wrapAtoms(atoms, maxWidth);
  const baseLineMm = opts.fontSizePt * PT_TO_MM * opts.lineHeight;
  let curY = y;

  for (const line of lines) {
    const lineW = line.reduce((s, a) => s + a.widthMm, 0);
    const maxMathH = Math.max(opts.fontSizePt * PT_TO_MM, ...line.map((a) => a.heightMm));
    const stepMm = Math.max(baseLineMm, maxMathH * 1.06);
    const baselineY = curY + stepMm * 0.72;

    let drawX = x;
    if (opts.align === 'center') drawX = x + (maxWidth - lineW) / 2;
    else if (opts.align === 'right') drawX = x + maxWidth - lineW;

    for (const atom of line) {
      if (atom.kind === 'math' && atom.mathEl) {
        const my = baselineY - atom.heightMm * 0.68;
        try {
          await doc.svg(atom.mathEl, { x: drawX, y: my, width: atom.widthMm - 0.35, height: atom.heightMm });
        } catch {
          setDocFont(doc, opts.fontFamily, atom.bold, true);
          doc.setFontSize(opts.fontSizePt);
          doc.setTextColor(...opts.rgb);
          doc.text(atom.text, drawX, baselineY);
        }
      } else if (atom.kind === 'code') {
        doc.setFont('courier', atom.bold ? 'bold' : 'normal');
        doc.setFontSize(opts.fontSizePt * 0.88);
        doc.setTextColor(...opts.rgb);
        doc.text(atom.text, drawX, baselineY);
        if (atom.underline) {
          doc.setDrawColor(...opts.rgb);
          doc.setLineWidth(0.2);
          doc.line(drawX, baselineY + 0.55, drawX + atom.widthMm, baselineY + 0.55);
        }
      } else if (atom.kind === 'illisible') {
        doc.setFont('courier', 'normal');
        doc.setFontSize(opts.fontSizePt * 0.85);
        doc.setTextColor(139, 38, 53);
        doc.text(atom.text, drawX, baselineY);
        doc.setDrawColor(139, 38, 53);
        doc.setLineDashPattern([0.7, 0.7], 0);
        doc.setLineWidth(0.2);
        doc.line(drawX, baselineY + 0.6, drawX + atom.widthMm - 0.4, baselineY + 0.6);
        doc.setLineDashPattern([], 0);
      } else {
        setDocFont(doc, opts.fontFamily, atom.bold, atom.italic);
        doc.setFontSize(opts.fontSizePt);
        doc.setTextColor(...opts.rgb);
        doc.text(atom.text, drawX, baselineY);
        if (atom.underline && atom.kind === 'word') {
          doc.setDrawColor(...opts.rgb);
          doc.setLineWidth(0.22);
          doc.line(drawX, baselineY + 0.55, drawX + atom.widthMm, baselineY + 0.55);
        }
      }
      drawX += atom.widthMm;
    }
    curY += stepMm;
  }
  return curY;
}

function measureWrappedHeight(
  doc: jsPDF,
  text: string,
  maxWidth: number,
  fontFamily: 'times' | 'helvetica',
  fontSizePt: number,
  lineHeight: number,
  colorHex: string,
  defaultBold = false,
  defaultItalic = false
): number {
  const runs = flattenInlineRuns(text, defaultBold, defaultItalic, false);
  const atoms = tokenizeRuns(doc, runs, fontFamily, fontSizePt, colorHex);
  if (atoms.length === 0) return 0;
  const lines = wrapAtoms(atoms, maxWidth);
  const baseLineMm = fontSizePt * PT_TO_MM * lineHeight;
  let total = 0;
  for (const line of lines) {
    const maxMathH = Math.max(fontSizePt * PT_TO_MM, ...line.map((a) => a.heightMm));
    total += Math.max(baseLineMm, maxMathH * 1.06);
  }
  return total;
}

async function addContainedImage(
  doc: jsPDF,
  dataUrl: string,
  x: number,
  y: number,
  boxW: number,
  boxH: number,
  align: 'left' | 'center' | 'right'
): Promise<number> {
  const dims = await getImageDimensions(dataUrl);
  const natW = dims?.width || 100;
  const natH = dims?.height || 100;
  const scale = Math.min(boxW / Math.max(1, natW), boxH / Math.max(1, natH));
  const w = natW * scale;
  const h = natH * scale;
  const drawX = align === 'right' ? x + boxW - w : align === 'center' ? x + (boxW - w) / 2 : x;
  const fmt = dataUrl.startsWith('data:image/jpeg') || dataUrl.startsWith('data:image/jpg') ? 'JPEG' : 'PNG';
  try {
    doc.addImage(dataUrl, fmt, drawX, y, w, h, undefined, 'FAST');
  } catch {
    // Skip unreadable image gracefully
  }
  return h;
}

function drawCheckbox(doc: jsPDF, x: number, y: number, rgb: [number, number, number]): void {
  doc.setDrawColor(...rgb);
  doc.setLineWidth(0.24);
  doc.rect(x, y, 2.2, 2.2);
}

interface RenderCtx {
  doc: jsPDF;
  style: StyleProfile;
  useStyleOverride: boolean;
  assets?: DocumentAssets;
  fontFamily: 'times' | 'helvetica';
  fontSizePt: number;
  lineHeight: number;
  rgb: [number, number, number];
  colorHex: string;
}

async function renderBlock(
  ctx: RenderCtx,
  block: DocumentBlock,
  x: number,
  y: number,
  width: number,
  inRightColumn = false
): Promise<number> {
  const { doc, style, useStyleOverride, assets, fontFamily, fontSizePt, lineHeight, rgb, colorHex } = ctx;
  const mathAlign = useStyleOverride ? style.displayMathAlignment : 'center';

  switch (block.type) {
    case 'pageBorder':
    case 'pageBreak':
    case 'footerBlock':
      return y;

    case 'logo': {
      const url = assets?.[block.assetId];
      if (!isSafeImageDataUrl(url)) return y;
      const align = block.align === 'left' ? 'left' : block.align === 'right' ? 'right' : 'center';
      const h = await addContainedImage(doc, url, x, y, width * (align === 'center' ? 0.72 : 0.46), 21, align);
      return y + h + 2;
    }

    case 'headerBlock': {
      const leftW = width * 0.48;
      const gap = 4.5;
      const rightW = width - leftW - gap;
      const leftLogo =
        block.leftLogoAssetId && isSafeImageDataUrl(assets?.[block.leftLogoAssetId])
          ? assets![block.leftLogoAssetId]
          : undefined;
      const rightLogo =
        block.rightLogoAssetId && isSafeImageDataUrl(assets?.[block.rightLogoAssetId])
          ? assets![block.rightLogoAssetId]
          : undefined;

      const hdrFont = fontSizePt * 0.91;
      const measureCell = async (lines: string[], logoUrl: string | undefined, boxW: number, box?: HeaderBoxStyle) => {
        const padX = box === 'dashed' || box === 'solid' ? 2.5 : 0;
        const padY = box === 'dashed' || box === 'solid' ? 1.8 : 0.5;
        let h = padY * 2;
        if (logoUrl) {
          const dims = await getImageDimensions(logoUrl);
          const sc = Math.min((boxW - padX * 2) / Math.max(1, dims?.width || 100), 19 / Math.max(1, dims?.height || 100));
          h += (dims?.height || 100) * sc + (lines.length ? 1 : 0);
        }
        for (const l of lines) {
          h += measureWrappedHeight(doc, l, boxW - padX * 2, fontFamily, hdrFont, lineHeight * 0.96, colorHex);
        }
        return Math.max(h, 4);
      };

      const lh = await measureCell(block.left, leftLogo, leftW, block.leftBox);
      const rh = await measureCell(block.right, rightLogo, rightW, block.rightBox);
      const rowH = Math.max(lh, rh);

      const drawCell = async (
        cx: number,
        cw: number,
        lines: string[],
        logoUrl: string | undefined,
        box: HeaderBoxStyle | undefined,
        align: 'left' | 'right',
        cellH: number
      ) => {
        const topOffset = (rowH - cellH) / 2;
        const padX = box === 'dashed' || box === 'solid' ? 2.5 : 0;
        const padY = box === 'dashed' || box === 'solid' ? 1.8 : 0.5;
        if (box === 'dashed' || box === 'solid') {
          doc.setDrawColor(...rgb);
          doc.setLineWidth(0.25);
          if (box === 'dashed') doc.setLineDashPattern([1.2, 0.9], 0);
          doc.rect(cx, y + topOffset, cw, cellH);
          doc.setLineDashPattern([], 0);
        }
        let cy = y + topOffset + padY;
        if (logoUrl) {
          const ih = await addContainedImage(doc, logoUrl, cx + padX, cy, cw - padX * 2, 19, align);
          cy += ih + (lines.length ? 1 : 0);
        }
        for (const l of lines) {
          cy = await renderWrappedRuns(doc, l, cx + padX, cy, cw - padX * 2, {
            fontFamily,
            fontSizePt: hdrFont,
            lineHeight: lineHeight * 0.96,
            colorHex,
            rgb,
            align,
          });
        }
      };

      await drawCell(x, leftW, block.left, leftLogo, block.leftBox, 'left', lh);
      await drawCell(x + leftW + gap, rightW, block.right, rightLogo, block.rightBox, 'right', rh);

      let outY = y + rowH + 2;
      if (useStyleOverride && style.showHeaderRule) {
        doc.setDrawColor(150, 150, 150);
        doc.setLineWidth(0.2);
        doc.line(x, outY, x + width, outY);
        outY += 2;
      }
      return outY;
    }

    case 'title': {
      const hasInlineStyle = /\\(?:textbf|textit|emph|underline)\{/.test(block.content);
      const nextY = await renderWrappedRuns(doc, block.content, x, y + 1.2, width, {
        fontFamily,
        fontSizePt: fontSizePt * 1.28,
        lineHeight: 1.2,
        colorHex,
        rgb,
        align: useStyleOverride ? style.titleAlignment : 'center',
        defaultBold: !hasInlineStyle,
      });
      if (useStyleOverride && style.titleRule) {
        doc.setDrawColor(...rgb);
        doc.setLineWidth(0.3);
        doc.line(x, nextY + 0.5, x + width, nextY + 0.5);
        return nextY + 2;
      }
      return nextY + 0.8;
    }

    case 'subtitle': {
      const nextY = await renderWrappedRuns(doc, block.content, x, y + 0.4, width, {
        fontFamily,
        fontSizePt: fontSizePt * 1.04,
        lineHeight: 1.2,
        colorHex,
        rgb,
        align: useStyleOverride ? style.titleAlignment : 'center',
      });
      return nextY + 2.2;
    }

    case 'meta': {
      const clean = unescapeTextPunctuation(block.content).trim();
      if (!clean) return y;
      const isFillIn = /\.{4,}/.test(clean) || clean.includes('|');
      if (!isFillIn) {
        const nextY = await renderWrappedRuns(doc, clean, x, y, width, {
          fontFamily,
          fontSizePt: fontSizePt * 0.94,
          lineHeight,
          colorHex,
          rgb,
          align: 'center',
        });
        return nextY + 1.8;
      }
      const rows = clean
        .split(/\s*\\\\\s*|\n+|\s+[—–]\s+(?=(?:CNE|Apog[ée]e|N[°o]\s*d['’]?examen|Nom|Pr[ée]nom|Fili[èe]re|Groupe|Date)\s*:)/i)
        .map((r) => r.trim())
        .filter(Boolean);
      let cy = y + 1;
      const drawDotField = async (raw: string, fx: number, fw: number) => {
        const dotIdx = raw.search(/\.{4,}/);
        if (dotIdx === -1) {
          return renderWrappedRuns(doc, raw, fx, cy, fw, { fontFamily, fontSizePt: fontSizePt * 0.95, lineHeight, colorHex, rgb });
        }
        const label = raw.slice(0, dotIdx).trim();
        const ny = await renderWrappedRuns(doc, label, fx, cy, fw, { fontFamily, fontSizePt: fontSizePt * 0.95, lineHeight, colorHex, rgb });
        setDocFont(doc, fontFamily, false, false);
        doc.setFontSize(fontSizePt * 0.95);
        const lw = doc.getTextWidth(label + ' ');
        doc.setDrawColor(...rgb);
        doc.setLineDashPattern([0.35, 0.9], 0);
        doc.setLineWidth(0.24);
        doc.line(fx + Math.min(lw, fw - 8), ny - 1.1, fx + fw, ny - 1.1);
        doc.setLineDashPattern([], 0);
        return ny;
      };
      const inset = 6;
      const innerW = width - inset * 2;
      for (const row of rows) {
        const pipe = row.split(/\s*\|\s*/);
        if (pipe.length === 2 && pipe[0].trim() && pipe[1].trim()) {
          const half = (innerW - 8) / 2;
          const y1 = await drawDotField(pipe[0], x + inset, half);
          const y2 = await drawDotField(pipe[1], x + inset + half + 8, half);
          cy = Math.max(y1, y2) + 1.4;
        } else {
          cy = (await drawDotField(row, x + inset, innerW)) + 1.4;
        }
      }
      return cy + 1.2;
    }

    case 'exercise': {
      const cleanLabel = unescapeTextPunctuation(block.label).trim();
      const cleanTitle = block.title ? unescapeTextPunctuation(block.title).trim() : '';
      const hasColon = cleanTitle && !/[:\-–—]\s*$/.test(cleanLabel);
      const mode = useStyleOverride ? style.exerciseHeadingStyle : 'underline';
      const topY = y + 2;

      if (mode === 'boxed') {
        const full = cleanTitle ? `${cleanLabel}${hasColon ? ' : ' : ' '}${cleanTitle}` : cleanLabel;
        const h = Math.max(5.5, measureWrappedHeight(doc, full, width - 4, fontFamily, fontSizePt, 1.2, colorHex, true) + 2);
        doc.setFillColor(248, 248, 246);
        doc.setDrawColor(...rgb);
        doc.setLineWidth(0.25);
        doc.rect(x, topY, width, h, 'FD');
        await renderWrappedRuns(doc, full, x + 2, topY + 1, width - 4, { fontFamily, fontSizePt, lineHeight: 1.2, colorHex, rgb, defaultBold: true });
        return topY + h + 1;
      }

      const labelText = mode === 'underline' ? `\\underline{${cleanLabel}}` : cleanLabel;
      const full = cleanTitle ? `${labelText}${hasColon ? ' : ' : ' '}${cleanTitle}` : labelText;
      const ny = await renderWrappedRuns(doc, full, x, topY, width, {
        fontFamily,
        fontSizePt,
        lineHeight: 1.2,
        colorHex,
        rgb,
        defaultBold: true,
      });
      if (mode === 'rule-below') {
        doc.setDrawColor(...rgb);
        doc.setLineWidth(0.25);
        doc.line(x, ny + 0.3, x + width, ny + 0.3);
        return ny + 1.5;
      }
      return ny + 0.8;
    }

    case 'heading': {
      const sz = block.level === 1 ? fontSizePt * 1.16 : block.level === 2 ? fontSizePt * 1.06 : fontSizePt;
      const ny = await renderWrappedRuns(doc, block.content, x, y + 1.8, width, {
        fontFamily,
        fontSizePt: sz,
        lineHeight: 1.2,
        colorHex,
        rgb,
        defaultBold: true,
      });
      return ny + 0.8;
    }

    case 'question': {
      const lbl = formatQuestionLabel(block.label, style, block.rawPrefix, useStyleOverride);
      const ny = await renderWrappedRuns(doc, `\\textbf{${lbl}} ${block.content}`, x, y + 1.5, width, {
        fontFamily,
        fontSizePt,
        lineHeight,
        colorHex,
        rgb,
      });
      return ny + 0.8;
    }

    case 'subquestion': {
      const lbl = formatSubquestionLabel(block.label, style, block.rawPrefix, useStyleOverride);
      const ny = await renderWrappedRuns(doc, `\\textbf{${lbl}} ${block.content}`, x + 4, y + 0.9, width - 4, {
        fontFamily,
        fontSizePt,
        lineHeight,
        colorHex,
        rgb,
      });
      return ny + 0.6;
    }

    case 'checkboxItem': {
      drawCheckbox(doc, x + 3, y + 1.8, rgb);
      const ny = await renderWrappedRuns(doc, block.content, x + 6.5, y + 0.8, width - 6.5, {
        fontFamily,
        fontSizePt,
        lineHeight,
        colorHex,
        rgb,
      });
      return ny + 0.7;
    }

    case 'choiceGrid': {
      const cols = Math.max(1, Math.min(4, Math.round(block.cols || 2)));
      const gap = 3;
      const colW = (width - 3 - gap * (cols - 1)) / cols;
      let cy = y + 1;
      for (let i = 0; i < block.items.length; i += cols) {
        let rowMaxY = cy;
        for (let c = 0; c < cols; c += 1) {
          const item = block.items[i + c];
          if (!item) continue;
          const cx = x + 3 + c * (colW + gap);
          if (block.checkbox) {
            drawCheckbox(doc, cx, cy + 1, rgb);
          }
          const tx = block.checkbox ? cx + 3.4 : cx;
          const tw = block.checkbox ? colW - 3.4 : colW;
          const ny = await renderWrappedRuns(doc, item, tx, cy, tw, {
            fontFamily,
            fontSizePt,
            lineHeight,
            colorHex,
            rgb,
          });
          if (ny > rowMaxY) rowMaxY = ny;
        }
        cy = rowMaxY + 1.3;
      }
      return cy + 0.8;
    }

    case 'dottedLines': {
      let cy = y + 3;
      doc.setDrawColor(70, 70, 70);
      doc.setLineDashPattern([0.45, 0.9], 0);
      doc.setLineWidth(0.24);
      for (let i = 0; i < Math.max(1, Math.min(30, block.count)); i += 1) {
        doc.line(x, cy, x + width, cy);
        cy += 5.2;
      }
      doc.setLineDashPattern([], 0);
      return cy - 2;
    }

    case 'columns': {
      const count = block.count === 3 ? 3 : 2;
      const gap = 6;
      const colW = (width - gap * (count - 1)) / count;
      let maxY = y;
      for (let c = 0; c < count; c += 1) {
        const cx = x + c * (colW + gap);
        const cy = await renderSequence(ctx, block.columns[c] || [], cx, y, colW);
        if (cy > maxY) maxY = cy;
      }
      if (block.rule) {
        doc.setDrawColor(...rgb);
        doc.setLineWidth(0.26);
        for (let c = 1; c < count; c += 1) {
          const rx = x + c * colW + (c - 0.5) * gap;
          doc.line(rx, y, rx, maxY);
        }
      }
      return maxY + 1.5;
    }

    case 'paragraph': {
      const ny = await renderWrappedRuns(doc, block.content, x, y + 0.6, width, {
        fontFamily,
        fontSizePt,
        lineHeight,
        colorHex,
        rgb,
      });
      return ny + 0.7;
    }

    case 'codeBlock': {
      const codeFontPt = Math.max(6.4, fontSizePt * 0.79);
      const padX = 2.4;
      const padY = 1.8;
      const codeLineMm = codeFontPt * PT_TO_MM * 1.35;
      const innerW = Math.max(12, width - padX * 2);
      doc.setFont('courier', 'normal');
      doc.setFontSize(codeFontPt);

      const wrappedLines: string[] = [];
      for (const rawLine of block.code.split('\n')) {
        const safeLine = rawLine.replace(/\t/g, '    ').replace(/→/g, '->').replace(/←/g, '<-');
        if (safeLine.trim() === '') {
          wrappedLines.push('');
          continue;
        }
        const leadSpaces = (safeLine.match(/^ */) || [''])[0];
        const rest = safeLine.slice(leadSpaces.length);
        const leadW = doc.getTextWidth(leadSpaces);
        const availW = Math.max(8, innerW - leadW);
        const split = doc.splitTextToSize(rest, availW) as string[];
        split.forEach((ln, idx) => {
          wrappedLines.push(idx === 0 ? leadSpaces + ln : leadSpaces + '  ' + ln);
        });
      }

      const boxH = Math.max(6, wrappedLines.length * codeLineMm + padY * 2);
      const topY = y + 1.0;
      if (block.boxed !== false) {
        doc.setFillColor(248, 248, 246);
        doc.setDrawColor(...rgb);
        doc.setLineWidth(0.24);
        doc.rect(x, topY, width, boxH, 'FD');
      }
      doc.setFont('courier', 'normal');
      doc.setFontSize(codeFontPt);
      doc.setTextColor(...rgb);
      wrappedLines.forEach((ln, idx) => {
        if (ln.length > 0) {
          doc.text(ln, x + padX, topY + padY + idx * codeLineMm + codeFontPt * PT_TO_MM * 0.85);
        }
      });
      return topY + boxH + 1.3;
    }

    case 'displayMath': {
      const tagged = block.tag ? `${block.latex} \\tag{${block.tag}}` : block.latex;
      const rendered = latexToSvgElement(tagged, true, fontSizePt, colorHex);
      if (rendered) {
        const maxDrawW = mathAlign === 'left-indent' ? width - 6 : width;
        const scale = rendered.widthMm > maxDrawW ? maxDrawW / rendered.widthMm : 1;
        const w = rendered.widthMm * scale;
        const h = rendered.heightMm * scale;
        const mx = mathAlign === 'left-indent' ? x + 6 : x + (width - w) / 2;
        try {
          await doc.svg(rendered.el, { x: mx, y: y + 1.2, width: w, height: h });
          return y + h + 2.4;
        } catch {
          // fall through to text fallback
        }
      }
      return renderWrappedRuns(doc, tagged, x, y + 1, width, {
        fontFamily,
        fontSizePt,
        lineHeight,
        colorHex,
        rgb,
        align: mathAlign === 'left-indent' ? 'left' : 'center',
        defaultItalic: true,
      });
    }

    case 'table': {
      const colCount = Math.max(1, block.alignments.length, ...block.rows.map((r) => r.length));
      const padX = 2.4;
      const colWidths = Array.from({ length: colCount }, (_, c) => {
        let maxW = 10;
        for (let r = 0; r < block.rows.length; r += 1) {
          const cell = block.rows[r][c] || '';
          const runs = flattenInlineRuns(cell, r === 0, false, false);
          const atoms = tokenizeRuns(doc, runs, fontFamily, fontSizePt * 0.94, colorHex);
          const w = atoms.reduce((s, a) => s + a.widthMm, 0) + padX * 2;
          if (w > maxW) maxW = w;
        }
        return maxW;
      });
      const totalNatW = colWidths.reduce((a, b) => a + b, 0);
      const scale = totalNatW > width ? width / totalNatW : 1;
      const finalColW = colWidths.map((w) => w * scale);
      const tableW = finalColW.reduce((a, b) => a + b, 0);
      const startX = x + (width - tableW) / 2;
      let cy = y + 1.2;

      for (let r = 0; r < block.rows.length; r += 1) {
        let rowH = 5.4;
        for (let c = 0; c < colCount; c += 1) {
          const h =
            measureWrappedHeight(doc, block.rows[r][c] || '', finalColW[c] - padX * 2, fontFamily, fontSizePt * 0.94, 1.2, colorHex, r === 0) + 2;
          if (h > rowH) rowH = h;
        }
        let cx = startX;
        for (let c = 0; c < colCount; c += 1) {
          const cw = finalColW[c];
          const align =
            block.alignments[c] === 'l' ? 'left' : block.alignments[c] === 'r' ? 'right' : 'center';
          await renderWrappedRuns(doc, block.rows[r][c] || '', cx + padX, cy + 1, cw - padX * 2, {
            fontFamily,
            fontSizePt: fontSizePt * 0.94,
            lineHeight: 1.2,
            colorHex,
            rgb,
            align,
            defaultBold: r === 0,
          });
          doc.setDrawColor(...rgb);
          doc.setLineWidth(0.22);
          if (block.horizontalBorders[r]) doc.line(cx, cy, cx + cw, cy);
          if (block.horizontalBorders[r + 1]) doc.line(cx, cy + rowH, cx + cw, cy + rowH);
          if (block.verticalBorders[c]) doc.line(cx, cy, cx, cy + rowH);
          if (c === colCount - 1 && block.verticalBorders[colCount]) {
            doc.line(cx + cw, cy, cx + cw, cy + rowH);
          }
          cx += cw;
        }
        cy += rowH;
      }
      if (block.caption) {
        cy = await renderWrappedRuns(doc, block.caption, x, cy + 0.8, width, {
          fontFamily,
          fontSizePt: fontSizePt * 0.85,
          lineHeight: 1.2,
          colorHex,
          rgb,
          align: 'center',
          defaultItalic: true,
        });
      }
      return cy + 1.5;
    }

    case 'figure': {
      const rawUrl = block.assetId && assets ? assets[block.assetId] : undefined;
      const maxH = inRightColumn ? 44 : 46;
      let cy = y + 0.8;
      if (isSafeImageDataUrl(rawUrl)) {
        const h = await addContainedImage(doc, rawUrl, x, cy, width, maxH, 'center');
        cy += h;
        if (block.caption) {
          cy = await renderWrappedRuns(doc, block.caption, x, cy + 0.8, width, {
            fontFamily,
            fontSizePt: fontSizePt * 0.84,
            lineHeight: 1.2,
            colorHex,
            rgb,
            align: 'center',
          });
        }
        return cy + 1.2;
      }
      const boxH = 12;
      doc.setDrawColor(140, 140, 140);
      doc.setLineDashPattern([1, 1], 0);
      doc.setLineWidth(0.22);
      doc.rect(x, cy, width, boxH);
      doc.setLineDashPattern([], 0);
      await renderWrappedRuns(doc, block.caption || `Figure (${block.kind || 'diagram'})`, x + 2, cy + 2, width - 4, {
        fontFamily,
        fontSizePt: fontSizePt * 0.85,
        lineHeight: 1.2,
        colorHex,
        rgb,
        align: 'center',
        defaultBold: true,
      });
      return cy + boxH + 1.5;
    }

    case 'list': {
      let cy = y + 0.6;
      for (let i = 0; i < block.items.length; i += 1) {
        const marker = block.ordered ? `${i + 1}.` : '–';
        setDocFont(doc, fontFamily, block.ordered, false);
        doc.setFontSize(fontSizePt);
        doc.setTextColor(...rgb);
        doc.text(marker, x + 3, cy + fontSizePt * PT_TO_MM * 0.9);
        cy = await renderWrappedRuns(doc, block.items[i], x + 6.5, cy, width - 6.5, {
          fontFamily,
          fontSizePt,
          lineHeight,
          colorHex,
          rgb,
        });
        cy += 0.5;
      }
      return cy + 0.6;
    }

    case 'callout': {
      const textH =
        measureWrappedHeight(doc, block.label, width - 5, fontFamily, fontSizePt, lineHeight, colorHex, true) +
        measureWrappedHeight(doc, block.content, width - 5, fontFamily, fontSizePt, lineHeight, colorHex);
      const boxH = textH + 3.2;
      doc.setFillColor(248, 248, 246);
      doc.rect(x, y + 1, width, boxH, 'F');
      doc.setDrawColor(...rgb);
      doc.setLineWidth(0.7);
      doc.line(x, y + 1, x, y + 1 + boxH);
      let cy = await renderWrappedRuns(doc, block.label, x + 3, y + 2.2, width - 5, {
        fontFamily,
        fontSizePt,
        lineHeight,
        colorHex,
        rgb,
        defaultBold: true,
      });
      cy = await renderWrappedRuns(doc, block.content, x + 3, cy, width - 5, {
        fontFamily,
        fontSizePt,
        lineHeight,
        colorHex,
        rgb,
      });
      return y + 1 + boxH + 1.5;
    }

    case 'divider': {
      doc.setDrawColor(...rgb);
      doc.setLineWidth(0.28);
      doc.line(x, y + 1.5, x + width, y + 1.5);
      return y + 3.2;
    }
  }
}

async function renderSequence(
  ctx: RenderCtx,
  blocks: DocumentBlock[],
  x: number,
  y: number,
  width: number
): Promise<number> {
  let cy = y;
  let i = 0;

  while (i < blocks.length) {
    const blk = blocks[i];
    if (blk.type === 'footerBlock' || blk.type === 'pageBorder' || blk.type === 'pageBreak') {
      i += 1;
      continue;
    }

    // Right-aligned figure before an exercise -> side-by-side grid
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
        const gutter = 4.2;
        const rightW = width * 0.36;
        const leftW = width - rightW - gutter;
        const leftEndY = await renderSequence(ctx, beside, x, cy, leftW);
        const rightEndY = await renderBlock(ctx, blk, x + leftW + gutter, cy, rightW, true);
        cy = Math.max(leftEndY, rightEndY) + 1.2;
        i = j;
        continue;
      }
    }

    // Exercise followed by a right-aligned figure -> side-by-side grid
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
        const gutter = 4.2;
        const rightW = width * 0.36;
        const leftW = width - rightW - gutter;
        const leftEndY = await renderSequence(ctx, beside, x, cy, leftW);
        const rightEndY = await renderBlock(ctx, figBlk, x + leftW + gutter, cy, rightW, true);
        cy = Math.max(leftEndY, rightEndY) + 1.2;
        i = figIdx + 1;
        continue;
      }
    }

    cy = await renderBlock(ctx, blk, x, cy, width, false);
    i += 1;
  }

  return cy;
}

async function renderFooter(
  ctx: RenderCtx,
  left: string,
  right: string,
  rule: FooterRuleStyle | undefined,
  x: number,
  yBottom: number,
  width: number
): Promise<void> {
  const { doc, fontFamily, fontSizePt, colorHex, rgb } = ctx;
  const fSize = fontSizePt * 0.9;
  const fy = yBottom - 4.2;
  if (rule === 'double') {
    doc.setDrawColor(...rgb);
    doc.setLineWidth(0.25);
    doc.line(x, fy - 2.3, x + width, fy - 2.3);
    doc.line(x, fy - 1.5, x + width, fy - 1.5);
  } else if (rule === 'single') {
    doc.setDrawColor(...rgb);
    doc.setLineWidth(0.25);
    doc.line(x, fy - 1.8, x + width, fy - 1.8);
  }
  await renderWrappedRuns(doc, left, x, fy, width * 0.72, {
    fontFamily,
    fontSizePt: fSize,
    lineHeight: 1.15,
    colorHex,
    rgb,
    align: 'left',
  });
  await renderWrappedRuns(doc, right, x + width * 0.72, fy, width * 0.28, {
    fontFamily,
    fontSizePt: fSize,
    lineHeight: 1.15,
    colorHex,
    rgb,
    align: 'right',
  });
}

/**
 * Exports a crisp vector A4 PDF using jsPDF + MathJax SVG (zero WASM, zero CDN requests).
 * Matches the LaTeX/KaTeX DocumentPreview layout block-for-block.
 */
export async function generatePdfBlobBrowser(params: {
  source: string;
  style: StyleProfile;
  title?: string;
  assets?: DocumentAssets;
  applyStyleExample?: boolean;
  autoFitOnePage?: boolean;
}): Promise<Blob> {
  const useStyleOverride = Boolean(params.applyStyleExample);
  const autoFitOnePage = params.autoFitOnePage !== false;
  const effStyle = getEffectiveStyle(params.style, useStyleOverride);
  const ast = parseDocumentSource(params.source || '');
  const pages = paginateBlocks(ast, effStyle, autoFitOnePage);

  const doc = new jsPDF({
    orientation: 'portrait',
    unit: 'mm',
    format: 'a4',
    compress: true,
  });

  if (params.title) {
    doc.setProperties({ title: params.title });
  }

  const fontFamily: 'times' | 'helvetica' =
    useStyleOverride && effStyle.fontFamily === 'sans' ? 'helvetica' : 'times';
  const colorHex = /^#[0-9a-fA-F]{6}$/.test(effStyle.accentColor)
    ? effStyle.accentColor
    : '#141414';
  const rgb = hexToRgb(colorHex);

  for (let pIdx = 0; pIdx < pages.length; pIdx += 1) {
    if (pIdx > 0) doc.addPage('a4', 'portrait');
    const page = pages[pIdx];
    const hasBorder = page.hasPageBorder;
    const borderPad = hasBorder ? 4 : 0;

    const footerBlk = page.blocks.find(
      (b): b is Extract<DocumentBlock, { type: 'footerBlock' }> => b.type === 'footerBlock'
    );
    const showDefaultNum = !footerBlk && useStyleOverride && effStyle.showPageNumbers;

    if (hasBorder) {
      const bx = effStyle.marginsMm.left;
      const by = effStyle.marginsMm.top;
      const bw = PAGE_W - effStyle.marginsMm.left - effStyle.marginsMm.right;
      const bh = PAGE_H - effStyle.marginsMm.top - effStyle.marginsMm.bottom;
      doc.setDrawColor(...rgb);
      doc.setLineWidth(page.pageBorderStyle === 'thin' ? 0.24 : 0.36);
      doc.rect(bx, by, bw, bh);
      if (page.pageBorderStyle === 'double') {
        doc.setLineWidth(0.2);
        doc.rect(bx + 0.9, by + 0.9, bw - 1.8, bh - 1.8);
      }
    }

    const startX = effStyle.marginsMm.left + borderPad;
    const contentW = PAGE_W - effStyle.marginsMm.left - effStyle.marginsMm.right - borderPad * 2;
    const startY = effStyle.marginsMm.top + borderPad;
    const footerBottomY = PAGE_H - effStyle.marginsMm.bottom - (hasBorder ? 2.5 : 0);

    const scale = autoFitOnePage ? Math.max(0.76, Math.min(1, page.fitScale)) : 1;
    const ctx: RenderCtx = {
      doc,
      style: effStyle,
      useStyleOverride,
      assets: params.assets,
      fontFamily,
      fontSizePt: Number((effStyle.fontSizePt * scale).toFixed(2)),
      lineHeight: effStyle.lineHeight,
      rgb,
      colorHex,
    };

    const bodyBlocks = page.blocks.filter((b) => b.type !== 'footerBlock');
    await renderSequence(ctx, bodyBlocks, startX, startY, contentW);

    if (footerBlk) {
      await renderFooter(ctx, footerBlk.left, footerBlk.right, footerBlk.rule, startX, footerBottomY, contentW);
    } else if (showDefaultNum) {
      await renderWrappedRuns(
        doc,
        `Page ${page.pageNumber}${pages.length > 1 ? ` / ${pages.length}` : ''}`,
        startX,
        footerBottomY - 4,
        contentW,
        {
          fontFamily,
          fontSizePt: 8.5,
          lineHeight: 1.15,
          colorHex: '#666666',
          rgb: [102, 102, 102],
          align: 'center',
        }
      );
    }
  }

  return doc.output('blob');
}
