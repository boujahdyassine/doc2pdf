import {
  AlignmentType,
  BorderStyle,
  Document,
  Footer,
  ImageRun,
  ImportedXmlComponent,
  Packer,
  PageNumber,
  Paragraph,
  type ParagraphChild,
  Table,
  TableCell,
  TableRow,
  TextRun,
  UnderlineType,
  WidthType,
} from 'docx';
import temml from 'temml';
import { mml2omml } from 'mathml2omml';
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

const MM_TO_TWIPS = 56.6929;

function fitImagePx(
  naturalW: number,
  naturalH: number,
  maxW: number,
  maxH: number
): { width: number; height: number } {
  const safeW = Math.max(1, naturalW);
  const safeH = Math.max(1, naturalH);
  const scale = Math.min(maxW / safeW, maxH / safeH);
  return {
    width: Math.max(16, Math.round(safeW * scale)),
    height: Math.max(16, Math.round(safeH * scale)),
  };
}

function imageRunType(dataUrl: string): 'png' | 'jpg' {
  return dataUrl.startsWith('data:image/jpeg') || dataUrl.startsWith('data:image/jpg')
    ? 'jpg'
    : 'png';
}

function normalizeOmmlNamespace(xml: string): string {
  let out = xml.trim();
  if (!out.includes('xmlns:m=')) {
    out = out.replace(
      '<m:oMath',
      '<m:oMath xmlns:m="http://schemas.openxmlformats.org/officeDocument/2006/math"'
    );
  }
  if (!out.includes('xmlns:w=')) {
    out = out.replace(
      '<m:oMath',
      '<m:oMath xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main"'
    );
  }
  return out;
}

function buildEditableMathComponent(latex: string, display: boolean): ParagraphChild | null {
  try {
    const clean = latex.replace(/\[(illisible|illegible)\]/gi, '\\text{[illisible]}').trim();
    if (!clean) return null;
    const mathml = temml.renderToString(clean, {
      displayMode: display,
      throwOnError: false,
      xml: true,
    });
    const rawOmml = mml2omml(mathml);
    if (!rawOmml || !rawOmml.includes('<m:oMath')) return null;
    const withNs = normalizeOmmlNamespace(rawOmml);
    const wrapped = display
      ? `<m:oMathPara xmlns:m="http://schemas.openxmlformats.org/officeDocument/2006/math" xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main">${withNs}</m:oMathPara>`
      : withNs;
    return ImportedXmlComponent.fromXmlString(wrapped) as unknown as ParagraphChild;
  } catch {
    return null;
  }
}

function buildInlineRuns(
  segments: InlineSegment[],
  fontName: string,
  sizeHalfPt: number,
  colorHex: string,
  boldBase = false,
  italicBase = false,
  underlineBase = false
): ParagraphChild[] {
  const children: ParagraphChild[] = [];

  for (const seg of segments) {
    if (seg.type === 'bold') {
      children.push(
        ...buildInlineRuns(
          parseInlineSegments(seg.value),
          fontName,
          sizeHalfPt,
          colorHex,
          true,
          italicBase,
          underlineBase
        )
      );
      continue;
    }
    if (seg.type === 'italic') {
      children.push(
        ...buildInlineRuns(
          parseInlineSegments(seg.value),
          fontName,
          sizeHalfPt,
          colorHex,
          boldBase,
          true,
          underlineBase
        )
      );
      continue;
    }
    if (seg.type === 'underline') {
      children.push(
        ...buildInlineRuns(
          parseInlineSegments(seg.value),
          fontName,
          sizeHalfPt,
          colorHex,
          boldBase,
          italicBase,
          true
        )
      );
      continue;
    }
    if (seg.type === 'math') {
      const comp = buildEditableMathComponent(seg.value, false);
      if (comp) {
        children.push(comp);
      } else {
        children.push(
          new TextRun({
            text: seg.value,
            italics: true,
            font: fontName,
            size: sizeHalfPt,
            color: colorHex,
          })
        );
      }
      continue;
    }
    if (seg.type === 'code') {
      children.push(
        new TextRun({
          text: seg.value,
          font: 'Courier New',
          size: Math.max(15, sizeHalfPt - 2),
          color: colorHex,
          bold: boldBase,
          underline: underlineBase ? { type: UnderlineType.SINGLE } : undefined,
        })
      );
      continue;
    }
    if (seg.type === 'illisible') {
      children.push(
        new TextRun({
          text: seg.value,
          font: 'Courier New',
          size: Math.max(16, sizeHalfPt - 2),
          color: '8B2635',
          underline: { type: UnderlineType.DASH },
        })
      );
      continue;
    }

    children.push(
      new TextRun({
        text: seg.value,
        font: fontName,
        size: sizeHalfPt,
        color: colorHex,
        bold: boldBase,
        italics: italicBase,
        underline: underlineBase ? { type: UnderlineType.SINGLE } : undefined,
      })
    );
  }

  return children;
}

const NO_BORDER = { style: BorderStyle.NONE, size: 0, color: 'FFFFFF' };

export async function generateDocxBlobBrowser(params: {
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
  const pages = paginateBlocks(allBlocks, style, autoFitOnePage);
  const fontName = applyStyleExample && style.fontFamily === 'sans' ? 'Calibri' : 'Cambria';
  const accentHex =
    applyStyleExample && /^#[0-9a-fA-F]{6}$/.test(style.accentColor)
      ? style.accentColor.replace('#', '').toUpperCase()
      : '141414';

  const resolveImage = async (assetId?: string) => {
    if (!assetId || !assets) return null;
    const url = assets[assetId];
    if (!isSafeImageDataUrl(url)) return null;
    const bytes = dataUrlToUint8Array(url);
    if (!bytes) return null;
    let dims = readPngDimensionsFromBytes(bytes);
    if (!dims) dims = await getImageDimensions(url);
    return {
      bytes,
      type: imageRunType(url),
      width: dims?.width || 400,
      height: dims?.height || 200,
    };
  };

  const renderBlocks = async (
    blocks: DocumentBlock[],
    sizeHalfPt: number,
    lineTwips: number
  ): Promise<Array<Paragraph | Table>> => {
    const out: Array<Paragraph | Table> = [];

    for (const block of blocks) {
      switch (block.type) {
        case 'pageBorder':
        case 'footerBlock':
        case 'pageBreak':
          break;

        case 'logo': {
          const img = await resolveImage(block.assetId);
          if (img) {
            const box = fitImagePx(img.width, img.height, 420, 88);
            out.push(
              new Paragraph({
                alignment:
                  block.align === 'left'
                    ? AlignmentType.LEFT
                    : block.align === 'right'
                      ? AlignmentType.RIGHT
                      : AlignmentType.CENTER,
                spacing: { before: 0, after: 120 },
                children: [
                  new ImageRun({ data: img.bytes, type: img.type, transformation: box }),
                ],
              })
            );
          }
          break;
        }

        case 'headerBlock': {
          const leftBorder =
            block.leftBox === 'dashed'
              ? { style: BorderStyle.DASHED, size: 6, color: '333333' }
              : block.leftBox === 'solid'
                ? { style: BorderStyle.SINGLE, size: 6, color: '333333' }
                : NO_BORDER;
          const rightBorder =
            block.rightBox === 'dashed'
              ? { style: BorderStyle.DASHED, size: 6, color: '333333' }
              : block.rightBox === 'solid'
                ? { style: BorderStyle.SINGLE, size: 6, color: '333333' }
                : NO_BORDER;
          const hdrSize = Math.max(16, Math.round(sizeHalfPt * 0.92));

          const leftChildren: Paragraph[] = [];
          const leftImg = await resolveImage(block.leftLogoAssetId);
          if (leftImg) {
            const box = fitImagePx(leftImg.width, leftImg.height, 220, 74);
            leftChildren.push(
              new Paragraph({
                alignment: AlignmentType.LEFT,
                children: [
                  new ImageRun({ data: leftImg.bytes, type: leftImg.type, transformation: box }),
                ],
              })
            );
          }
          for (const line of block.left) {
            leftChildren.push(
              new Paragraph({
                alignment: AlignmentType.LEFT,
                spacing: { before: 0, after: 20 },
                children: buildInlineRuns(parseInlineSegments(line), fontName, hdrSize, accentHex),
              })
            );
          }
          if (leftChildren.length === 0) leftChildren.push(new Paragraph(''));

          const rightChildren: Paragraph[] = [];
          const rightImg = await resolveImage(block.rightLogoAssetId);
          if (rightImg) {
            const box = fitImagePx(rightImg.width, rightImg.height, 240, 78);
            rightChildren.push(
              new Paragraph({
                alignment: AlignmentType.RIGHT,
                children: [
                  new ImageRun({ data: rightImg.bytes, type: rightImg.type, transformation: box }),
                ],
              })
            );
          }
          for (const line of block.right) {
            rightChildren.push(
              new Paragraph({
                alignment: AlignmentType.RIGHT,
                spacing: { before: 0, after: 20 },
                children: buildInlineRuns(parseInlineSegments(line), fontName, hdrSize, accentHex),
              })
            );
          }
          if (rightChildren.length === 0) rightChildren.push(new Paragraph(''));

          out.push(
            new Table({
              width: { size: 100, type: WidthType.PERCENTAGE },
              borders: {
                top: NO_BORDER,
                bottom: NO_BORDER,
                left: NO_BORDER,
                right: NO_BORDER,
                insideHorizontal: NO_BORDER,
                insideVertical: NO_BORDER,
              },
              rows: [
                new TableRow({
                  children: [
                    new TableCell({
                      width: { size: 52, type: WidthType.PERCENTAGE },
                      borders: {
                        top: leftBorder,
                        bottom: leftBorder,
                        left: leftBorder,
                        right: leftBorder,
                      },
                      margins:
                        block.leftBox && block.leftBox !== 'none'
                          ? { top: 80, bottom: 80, left: 120, right: 120 }
                          : undefined,
                      children: leftChildren,
                    }),
                    new TableCell({
                      width: { size: 48, type: WidthType.PERCENTAGE },
                      borders: {
                        top: rightBorder,
                        bottom: rightBorder,
                        left: rightBorder,
                        right: rightBorder,
                      },
                      margins:
                        block.rightBox && block.rightBox !== 'none'
                          ? { top: 80, bottom: 80, left: 120, right: 120 }
                          : undefined,
                      children: rightChildren,
                    }),
                  ],
                }),
              ],
            })
          );
          out.push(new Paragraph({ spacing: { before: 0, after: 140 } }));
          break;
        }

        case 'title': {
          const hasInlineStyle = /\\(?:textbf|textit|emph|underline)\{/.test(block.content);
          out.push(
            new Paragraph({
              alignment:
                applyStyleExample && style.titleAlignment === 'left'
                  ? AlignmentType.LEFT
                  : AlignmentType.CENTER,
              keepNext: true,
              spacing: { before: 40, after: 60, line: lineTwips },
              children: buildInlineRuns(
                parseInlineSegments(block.content),
                fontName,
                Math.round(sizeHalfPt * 1.48),
                accentHex,
                !hasInlineStyle
              ),
            })
          );
          break;
        }

        case 'subtitle':
          out.push(
            new Paragraph({
              alignment:
                applyStyleExample && style.titleAlignment === 'left'
                  ? AlignmentType.LEFT
                  : AlignmentType.CENTER,
              keepNext: true,
              spacing: { after: 100 },
              children: buildInlineRuns(
                parseInlineSegments(block.content),
                fontName,
                Math.round(sizeHalfPt * 1.12),
                accentHex
              ),
            })
          );
          break;

        case 'meta':
          out.push(
            new Paragraph({
              alignment:
                applyStyleExample && style.titleAlignment === 'left'
                  ? AlignmentType.LEFT
                  : AlignmentType.CENTER,
              spacing: { after: 120 },
              children: buildInlineRuns(
                parseInlineSegments(block.content),
                fontName,
                Math.max(16, sizeHalfPt - 2),
                '333333'
              ),
            })
          );
          break;

        case 'exercise':
          out.push(
            new Paragraph({
              keepNext: true,
              spacing: { before: 140, after: 60 },
              children: [
                ...buildInlineRuns(
                  parseInlineSegments(block.label),
                  fontName,
                  Math.round(sizeHalfPt * 1.08),
                  accentHex,
                  true,
                  false,
                  !applyStyleExample || style.exerciseHeadingStyle === 'underline'
                ),
                ...(block.title
                  ? buildInlineRuns(
                      parseInlineSegments(` ${block.title}`),
                      fontName,
                      Math.round(sizeHalfPt * 1.06),
                      accentHex
                    )
                  : []),
              ],
            })
          );
          break;

        case 'heading': {
          const mult = block.level === 1 ? 1.2 : block.level === 2 ? 1.08 : 1.02;
          out.push(
            new Paragraph({
              keepNext: true,
              spacing: { before: 140, after: 60 },
              children: buildInlineRuns(
                parseInlineSegments(block.content),
                fontName,
                Math.round(sizeHalfPt * mult),
                accentHex,
                true
              ),
            })
          );
          break;
        }

        case 'paragraph':
          out.push(
            new Paragraph({
              spacing: { after: 80, line: lineTwips },
              children: buildInlineRuns(parseInlineSegments(block.content), fontName, sizeHalfPt, '141414'),
            })
          );
          break;

        case 'codeBlock': {
          const codeSize = Math.max(14, sizeHalfPt - 3);
          const codeLines = block.code.split('\n');
          const paras = codeLines.map((ln) => {
            const expanded = ln.replace(/\t/g, '    ');
            const leadMatch = expanded.match(/^ +/);
            const preserved = leadMatch
              ? '\u00A0'.repeat(leadMatch[0].length) + expanded.slice(leadMatch[0].length)
              : expanded;
            return new Paragraph({
              spacing: { before: 0, after: 20, line: Math.round(codeSize * 14) },
              children: [
                new TextRun({
                  text: preserved || ' ',
                  font: 'Courier New',
                  size: codeSize,
                  color: '141414',
                }),
              ],
            });
          });
          const thinBorder =
            block.boxed !== false
              ? { style: BorderStyle.SINGLE, size: 6, color: accentHex }
              : NO_BORDER;
          out.push(
            new Table({
              width: { size: 100, type: WidthType.PERCENTAGE },
              borders: {
                top: thinBorder,
                bottom: thinBorder,
                left: thinBorder,
                right: thinBorder,
                insideHorizontal: NO_BORDER,
                insideVertical: NO_BORDER,
              },
              rows: [
                new TableRow({
                  cantSplit: true,
                  children: [
                    new TableCell({
                      width: { size: 100, type: WidthType.PERCENTAGE },
                      shading: block.boxed !== false ? { fill: 'F8F8F6' } : undefined,
                      borders: { top: thinBorder, bottom: thinBorder, left: thinBorder, right: thinBorder },
                      margins: { top: 65, bottom: 65, left: 95, right: 95 },
                      children: paras.length > 0 ? paras : [new Paragraph('')],
                    }),
                  ],
                }),
              ],
            })
          );
          out.push(new Paragraph({ spacing: { after: 60 } }));
          break;
        }

        case 'question': {
          const label = formatQuestionLabel(block.label, style, block.rawPrefix, applyStyleExample);
          out.push(
            new Paragraph({
              spacing: { before: 40, after: 60, line: lineTwips },
              children: [
                new TextRun({ text: `${label.replace(/\\&/g, '&')} `, font: fontName, size: sizeHalfPt, bold: true, color: accentHex }),
                ...buildInlineRuns(parseInlineSegments(block.content), fontName, sizeHalfPt, '141414'),
              ],
            })
          );
          break;
        }

        case 'subquestion': {
          const label = formatSubquestionLabel(block.label, style, block.rawPrefix, applyStyleExample);
          out.push(
            new Paragraph({
              indent: { left: 280 },
              spacing: { before: 30, after: 50, line: lineTwips },
              children: [
                new TextRun({ text: `${label.replace(/\\&/g, '&')} `, font: fontName, size: sizeHalfPt, bold: true, color: '141414' }),
                ...buildInlineRuns(parseInlineSegments(block.content), fontName, sizeHalfPt, '141414'),
              ],
            })
          );
          break;
        }

        case 'checkboxItem':
          out.push(
            new Paragraph({
              indent: { left: 220 },
              spacing: { after: 35, line: lineTwips },
              children: [
                new TextRun({ text: '□ ', font: fontName, size: sizeHalfPt, color: '141414' }),
                ...buildInlineRuns(parseInlineSegments(block.content), fontName, sizeHalfPt, '141414'),
              ],
            })
          );
          break;

        case 'choiceGrid': {
          const cols = Math.max(1, block.cols);
          const pct = Math.floor(100 / cols);
          const rows: TableRow[] = [];
          for (let r = 0; r < block.items.length; r += cols) {
            const cells: TableCell[] = [];
            for (let c = 0; c < cols; c += 1) {
              const item = block.items[r + c];
              cells.push(
                new TableCell({
                  width: { size: pct, type: WidthType.PERCENTAGE },
                  borders: { top: NO_BORDER, bottom: NO_BORDER, left: NO_BORDER, right: NO_BORDER },
                  margins: { top: 20, bottom: 20, left: 40, right: 60 },
                  children: [
                    new Paragraph({
                      spacing: { before: 0, after: 0 },
                      children: item
                        ? [
                            ...(block.checkbox
                              ? [new TextRun({ text: '□ ', font: fontName, size: sizeHalfPt, color: '141414' })]
                              : []),
                            ...buildInlineRuns(parseInlineSegments(item), fontName, sizeHalfPt, '141414'),
                          ]
                        : [],
                    }),
                  ],
                })
              );
            }
            rows.push(new TableRow({ children: cells }));
          }
          out.push(
            new Table({
              width: { size: 96, type: WidthType.PERCENTAGE },
              borders: {
                top: NO_BORDER,
                bottom: NO_BORDER,
                left: NO_BORDER,
                right: NO_BORDER,
                insideHorizontal: NO_BORDER,
                insideVertical: NO_BORDER,
              },
              rows,
            })
          );
          break;
        }

        case 'dottedLines':
          for (let i = 0; i < block.count; i += 1) {
            out.push(
              new Paragraph({
                spacing: { before: 120, after: 60 },
                border: { bottom: { style: BorderStyle.DOTTED, size: 4, color: '444444' } },
                children: [],
              })
            );
          }
          break;

        case 'columns': {
          const pct = Math.floor(100 / block.count);
          const ruleBorder = block.rule
            ? { style: BorderStyle.SINGLE, size: 6, color: '333333' }
            : NO_BORDER;
          const cells: TableCell[] = [];
          for (let c = 0; c < block.count; c += 1) {
            const inner = await renderBlocks(block.columns[c] || [], sizeHalfPt, lineTwips);
            cells.push(
              new TableCell({
                width: { size: pct, type: WidthType.PERCENTAGE },
                borders: {
                  top: NO_BORDER,
                  bottom: NO_BORDER,
                  left: c > 0 ? ruleBorder : NO_BORDER,
                  right: NO_BORDER,
                },
                margins: {
                  top: 20,
                  bottom: 20,
                  left: c > 0 ? 140 : 0,
                  right: c < block.count - 1 ? 140 : 0,
                },
                children: inner.length > 0 ? inner : [new Paragraph('')],
              })
            );
          }
          out.push(
            new Table({
              width: { size: 100, type: WidthType.PERCENTAGE },
              borders: {
                top: NO_BORDER,
                bottom: NO_BORDER,
                left: NO_BORDER,
                right: NO_BORDER,
                insideHorizontal: NO_BORDER,
                insideVertical: ruleBorder,
              },
              rows: [new TableRow({ children: cells })],
            })
          );
          out.push(new Paragraph({ spacing: { after: 80 } }));
          break;
        }

        case 'displayMath': {
          const mathComp = buildEditableMathComponent(block.latex, true);
          const pChildren: ParagraphChild[] = mathComp
            ? [mathComp]
            : [
                new TextRun({
                  text: block.latex,
                  font: 'Cambria Math',
                  italics: true,
                  size: sizeHalfPt,
                  color: '141414',
                }),
              ];
          if (block.tag) {
            pChildren.push(
              new TextRun({ text: `    (${block.tag})`, font: fontName, size: sizeHalfPt, color: '333333' })
            );
          }
          out.push(
            new Paragraph({
              alignment:
                applyStyleExample && style.displayMathAlignment === 'left-indent'
                  ? AlignmentType.LEFT
                  : AlignmentType.CENTER,
              keepLines: true,
              spacing: { before: 90, after: 100 },
              children: pChildren,
            })
          );
          break;
        }

        case 'callout':
          out.push(
            new Paragraph({
              keepLines: true,
              spacing: { before: 100, after: 100, line: lineTwips },
              shading: { fill: 'F7F7F5' },
              border: {
                top: { style: BorderStyle.SINGLE, size: 4, color: 'C8C8C4', space: 6 },
                bottom: { style: BorderStyle.SINGLE, size: 4, color: 'C8C8C4', space: 6 },
                left: { style: BorderStyle.SINGLE, size: 4, color: 'C8C8C4', space: 8 },
                right: { style: BorderStyle.SINGLE, size: 4, color: 'C8C8C4', space: 8 },
              },
              children: [
                new TextRun({ text: `${block.label.replace(/\\&/g, '&')}. `, font: fontName, size: sizeHalfPt, bold: true, color: accentHex }),
                ...buildInlineRuns(parseInlineSegments(block.content), fontName, sizeHalfPt, '141414'),
              ],
            })
          );
          break;

        case 'list':
          block.items.forEach((item, idx) => {
            const prefix = block.ordered ? `${idx + 1}. ` : '• ';
            out.push(
              new Paragraph({
                indent: { left: 320 },
                spacing: { after: 50, line: lineTwips },
                children: [
                  new TextRun({ text: prefix, font: fontName, size: sizeHalfPt, bold: block.ordered, color: '141414' }),
                  ...buildInlineRuns(parseInlineSegments(item), fontName, sizeHalfPt, '141414'),
                ],
              })
            );
          });
          break;

        case 'table': {
          const thinBorder = { style: BorderStyle.SINGLE, size: 6, color: accentHex };
          const colCount = block.alignments.length || 1;
          const tblSize = Math.max(16, Math.round(sizeHalfPt * 0.94));
          const pct = Math.floor(100 / colCount);
          out.push(
            new Table({
              width: { size: 96, type: WidthType.PERCENTAGE },
              alignment: AlignmentType.CENTER,
              rows: block.rows.map((row, rIdx) => {
                const topB = block.horizontalBorders[rIdx] ? thinBorder : NO_BORDER;
                const bottomB = block.horizontalBorders[rIdx + 1] ? thinBorder : NO_BORDER;
                return new TableRow({
                  cantSplit: true,
                  children: row.map((cell, cIdx) => {
                    const leftB = block.verticalBorders[cIdx] ? thinBorder : NO_BORDER;
                    const rightB = block.verticalBorders[cIdx + 1] ? thinBorder : NO_BORDER;
                    const align = block.alignments[cIdx] || 'c';
                    return new TableCell({
                      width: { size: pct, type: WidthType.PERCENTAGE },
                      borders: { top: topB, bottom: bottomB, left: leftB, right: rightB },
                      margins: { top: 50, bottom: 50, left: 80, right: 80 },
                      children: [
                        new Paragraph({
                          alignment:
                            align === 'l'
                              ? AlignmentType.LEFT
                              : align === 'r'
                                ? AlignmentType.RIGHT
                                : AlignmentType.CENTER,
                          spacing: { before: 0, after: 0 },
                          children: buildInlineRuns(parseInlineSegments(cell), fontName, tblSize, accentHex),
                        }),
                      ],
                    });
                  }),
                });
              }),
            })
          );
          if (block.caption) {
            out.push(
              new Paragraph({
                alignment: AlignmentType.CENTER,
                spacing: { before: 50, after: 80 },
                children: buildInlineRuns(parseInlineSegments(block.caption), fontName, Math.max(16, tblSize - 1), '444444'),
              })
            );
          }
          break;
        }

        case 'figure': {
          const img = await resolveImage(block.assetId);
          if (img) {
            const isRight = block.align === 'right';
            const box = fitImagePx(img.width, img.height, isRight ? 225 : 360, isRight ? 170 : 230);
            out.push(
              new Paragraph({
                alignment: isRight ? AlignmentType.RIGHT : AlignmentType.CENTER,
                spacing: { before: 80, after: block.caption ? 40 : 80 },
                children: [new ImageRun({ data: img.bytes, type: img.type, transformation: box })],
              })
            );
            if (block.caption) {
              out.push(
                new Paragraph({
                  alignment: isRight ? AlignmentType.RIGHT : AlignmentType.CENTER,
                  spacing: { after: 80 },
                  children: buildInlineRuns(parseInlineSegments(block.caption), fontName, Math.max(16, sizeHalfPt - 2), accentHex),
                })
              );
            }
          }
          break;
        }

        case 'divider':
          out.push(
            new Paragraph({
              spacing: { before: 90, after: 90 },
              border: { bottom: { style: BorderStyle.SINGLE, size: 6, color: '333333' } },
            })
          );
          break;
      }
    }

    return out;
  };

  const buildFooter = (
    ftr?: Extract<DocumentBlock, { type: 'footerBlock' }>
  ): Footer | undefined => {
    if (ftr) {
      const ruleStyle: FooterRuleStyle = ftr.rule || 'none';
      const topRule =
        ruleStyle === 'double'
          ? { style: BorderStyle.DOUBLE, size: 6, color: '222222' }
          : ruleStyle === 'single'
            ? { style: BorderStyle.SINGLE, size: 6, color: '222222' }
            : NO_BORDER;
      const rightIsNum = /^\d+$/.test(ftr.right.trim());
      return new Footer({
        children: [
          new Table({
            width: { size: 100, type: WidthType.PERCENTAGE },
            borders: {
              top: topRule,
              bottom: NO_BORDER,
              left: NO_BORDER,
              right: NO_BORDER,
              insideHorizontal: NO_BORDER,
              insideVertical: NO_BORDER,
            },
            rows: [
              new TableRow({
                children: [
                  new TableCell({
                    width: { size: 75, type: WidthType.PERCENTAGE },
                    borders: { top: topRule, bottom: NO_BORDER, left: NO_BORDER, right: NO_BORDER },
                    children: [
                      new Paragraph({
                        alignment: AlignmentType.LEFT,
                        children: buildInlineRuns(parseInlineSegments(ftr.left), fontName, 18, '222222'),
                      }),
                    ],
                  }),
                  new TableCell({
                    width: { size: 25, type: WidthType.PERCENTAGE },
                    borders: { top: topRule, bottom: NO_BORDER, left: NO_BORDER, right: NO_BORDER },
                    children: [
                      new Paragraph({
                        alignment: AlignmentType.RIGHT,
                        children: rightIsNum
                          ? [
                              new TextRun({
                                children: [PageNumber.CURRENT],
                                font: fontName,
                                size: 18,
                                color: '222222',
                              }),
                            ]
                          : buildInlineRuns(parseInlineSegments(ftr.right), fontName, 18, '222222'),
                      }),
                    ],
                  }),
                ],
              }),
            ],
          }),
        ],
      });
    }
    if (applyStyleExample && style.showPageNumbers) {
      return new Footer({
        children: [
          new Paragraph({
            alignment: AlignmentType.CENTER,
            children: [new TextRun({ children: [PageNumber.CURRENT], font: fontName, size: 18, color: '666666' })],
          }),
        ],
      });
    }
    return undefined;
  };

  const effectiveMargins = applyStyleExample
    ? style.marginsMm
    : { top: 12, right: 12, bottom: 13, left: 12 };

  const effectiveFontSize = applyStyleExample ? style.fontSizePt : 10.2;
  const effectiveLineHeight = applyStyleExample ? style.lineHeight : 1.32;
  const sections = [];
  for (const page of pages) {
    const sizeHalfPt = Math.max(15, Math.round(effectiveFontSize * page.fitScale * 2));
    const lineTwips = Math.round(effectiveLineHeight * 185);
    const ftr = page.blocks.find(
      (b): b is Extract<DocumentBlock, { type: 'footerBlock' }> => b.type === 'footerBlock'
    );
    const body = page.blocks.filter((b) => b.type !== 'footerBlock');
    const children = await renderBlocks(body, sizeHalfPt, lineTwips);

    const borderProp = page.hasPageBorder
      ? {
          pageBorderTop: {
            style: page.pageBorderStyle === 'double' ? BorderStyle.DOUBLE : BorderStyle.SINGLE,
            size: page.pageBorderStyle === 'thin' ? 6 : 8,
            color: '1A1A1A',
            space: 12,
          },
          pageBorderBottom: {
            style: page.pageBorderStyle === 'double' ? BorderStyle.DOUBLE : BorderStyle.SINGLE,
            size: page.pageBorderStyle === 'thin' ? 6 : 8,
            color: '1A1A1A',
            space: 12,
          },
          pageBorderLeft: {
            style: page.pageBorderStyle === 'double' ? BorderStyle.DOUBLE : BorderStyle.SINGLE,
            size: page.pageBorderStyle === 'thin' ? 6 : 8,
            color: '1A1A1A',
            space: 12,
          },
          pageBorderRight: {
            style: page.pageBorderStyle === 'double' ? BorderStyle.DOUBLE : BorderStyle.SINGLE,
            size: page.pageBorderStyle === 'thin' ? 6 : 8,
            color: '1A1A1A',
            space: 12,
          },
        }
      : undefined;

    const footerObj = buildFooter(ftr);
    sections.push({
      properties: {
        page: {
          size: {
            width: Math.round(210 * MM_TO_TWIPS),
            height: Math.round(297 * MM_TO_TWIPS),
          },
          margin: {
            top: Math.round(effectiveMargins.top * MM_TO_TWIPS),
            right: Math.round(effectiveMargins.right * MM_TO_TWIPS),
            bottom: Math.round(effectiveMargins.bottom * MM_TO_TWIPS),
            left: Math.round(effectiveMargins.left * MM_TO_TWIPS),
          },
          borders: borderProp,
        },
      },
      footers: footerObj ? { default: footerObj } : undefined,
      children: children.length > 0 ? children : [new Paragraph('')],
    });
  }

  const doc = new Document({
    title: title || 'FolioMath Document',
    creator: 'FolioMath',
    description: 'Converted with FolioMath — editable Word equations (OMML).',
    sections,
  });

  return Packer.toBlob(doc);
}
