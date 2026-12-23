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
import type { DocumentAssets, DocumentBlock, InlineSegment, StyleProfile } from '../../core/documentModel';
import { parseDocumentSource, parseInlineSegments } from '../../core/latexParser';
import { formatQuestionLabel, formatSubquestionLabel } from '../../core/pagination';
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

/**
 * Converts a LaTeX expression to native editable Word OMML (<m:oMath> / <m:oMathPara>)
 * completely in the browser using temml + mathml2omml.
 */
function buildEditableMathComponent(latex: string, display: boolean): ParagraphChild | null {
  try {
    const clean = latex
      .replace(/\[(illisible|illegible)\]/gi, '\\text{[illisible]}')
      .trim();
    if (!clean) return null;

    const mathml = temml.renderToString(clean, {
      displayMode: display,
      throwOnError: false,
      xml: true,
    });
    const rawOmml = mml2omml(mathml);
    if (!rawOmml || !rawOmml.includes('<m:oMath')) {
      return null;
    }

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
  boldBase = false
): ParagraphChild[] {
  const children: ParagraphChild[] = [];

  for (const seg of segments) {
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
        bold: boldBase || seg.type === 'bold',
        italics: seg.type === 'italic',
        underline: seg.type === 'underline' ? { type: UnderlineType.SINGLE } : undefined,
      })
    );
  }

  return children;
}

export async function generateDocxBlobBrowser(params: {
  source: string;
  style: StyleProfile;
  title?: string;
  assets?: DocumentAssets;
}): Promise<Blob> {
  const { source, style, title, assets } = params;
  const blocks: DocumentBlock[] = parseDocumentSource(source);

  const fontName = style.fontFamily === 'sans' ? 'Calibri' : 'Cambria';
  const sizeHalfPt = Math.round(style.fontSizePt * 2);
  const accentHex = (style.accentColor || '#141414').replace('#', '').toUpperCase();
  const lineTwips = Math.round(style.lineHeight * 190);

  const children: Array<Paragraph | Table> = [];
  let firstFooterBlock: { left: string; right: string } | null = null;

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

  for (const block of blocks) {
    switch (block.type) {
      case 'logo': {
        const img = await resolveImage(block.assetId);
        if (img) {
          const box = fitImagePx(img.width, img.height, 420, 92);
          children.push(
            new Paragraph({
              alignment: AlignmentType.CENTER,
              spacing: { before: 0, after: 140 },
              children: [
                new ImageRun({
                  data: img.bytes,
                  type: img.type,
                  transformation: box,
                }),
              ],
            })
          );
        } else if (block.alt) {
          children.push(
            new Paragraph({
              alignment: AlignmentType.CENTER,
              spacing: { after: 120 },
              children: [
                new TextRun({
                  text: block.alt,
                  font: fontName,
                  size: Math.max(16, sizeHalfPt - 2),
                  color: '444444',
                }),
              ],
            })
          );
        }
        break;
      }
      case 'footerBlock': {
        if (!firstFooterBlock) {
          firstFooterBlock = { left: block.left, right: block.right };
        }
        break;
      }
      case 'headerBlock': {
        const noBorder = {
          style: BorderStyle.NONE,
          size: 0,
          color: 'FFFFFF',
        };
        const hdrSizeHalfPt = Math.max(16, Math.round(style.fontSizePt * 1.88));
        children.push(
          new Table({
            width: { size: 100, type: WidthType.PERCENTAGE },
            borders: {
              top: noBorder,
              bottom: noBorder,
              left: noBorder,
              right: noBorder,
              insideHorizontal: noBorder,
              insideVertical: noBorder,
            },
            rows: [
              new TableRow({
                children: [
                  new TableCell({
                    width: { size: 52, type: WidthType.PERCENTAGE },
                    borders: { top: noBorder, bottom: noBorder, left: noBorder, right: noBorder },
                    children: (block.left.length > 0 ? block.left : ['']).map(
                      (line) =>
                        new Paragraph({
                          alignment: AlignmentType.LEFT,
                          spacing: { before: 0, after: 20 },
                          children: buildInlineRuns(
                            parseInlineSegments(line),
                            fontName,
                            hdrSizeHalfPt,
                            accentHex
                          ),
                        })
                    ),
                  }),
                  new TableCell({
                    width: { size: 48, type: WidthType.PERCENTAGE },
                    borders: { top: noBorder, bottom: noBorder, left: noBorder, right: noBorder },
                    children: (block.right.length > 0 ? block.right : ['']).map(
                      (line) =>
                        new Paragraph({
                          alignment: AlignmentType.RIGHT,
                          spacing: { before: 0, after: 20 },
                          children: buildInlineRuns(
                            parseInlineSegments(line),
                            fontName,
                            hdrSizeHalfPt,
                            accentHex
                          ),
                        })
                    ),
                  }),
                ],
              }),
            ],
          })
        );
        children.push(new Paragraph({ spacing: { before: 0, after: 220 } }));
        break;
      }
      case 'pageBreak': {
        children.push(new Paragraph({ pageBreakBefore: true }));
        break;
      }
      case 'divider': {
        children.push(
          new Paragraph({
            spacing: { before: 120, after: 120 },
            border: {
              bottom: { style: BorderStyle.SINGLE, size: 6, color: 'C8C8C4' },
            },
          })
        );
        break;
      }
      case 'title': {
        children.push(
          new Paragraph({
            alignment: style.titleAlignment === 'center' ? AlignmentType.CENTER : AlignmentType.LEFT,
            keepNext: true,
            spacing: { before: 60, after: 120, line: lineTwips },
            border: style.titleRule
              ? { bottom: { style: BorderStyle.SINGLE, size: 8, color: accentHex } }
              : undefined,
            children: buildInlineRuns(
              parseInlineSegments(block.content),
              fontName,
              Math.round(style.fontSizePt * 3.1),
              accentHex,
              true
            ),
          })
        );
        break;
      }
      case 'subtitle': {
        children.push(
          new Paragraph({
            alignment: style.titleAlignment === 'center' ? AlignmentType.CENTER : AlignmentType.LEFT,
            keepNext: true,
            spacing: { after: 80 },
            children: buildInlineRuns(
              parseInlineSegments(block.content),
              fontName,
              Math.round(style.fontSizePt * 2.2),
              '333333'
            ),
          })
        );
        break;
      }
      case 'meta': {
        children.push(
          new Paragraph({
            alignment: style.titleAlignment === 'center' ? AlignmentType.CENTER : AlignmentType.LEFT,
            spacing: { after: 200 },
            children: buildInlineRuns(
              parseInlineSegments(block.content),
              fontName,
              Math.max(16, sizeHalfPt - 2),
              '555555'
            ),
          })
        );
        break;
      }
      case 'exercise': {
        const border =
          style.exerciseHeadingStyle === 'boxed'
            ? {
                top: { style: BorderStyle.SINGLE, size: 6, color: accentHex, space: 4 },
                bottom: { style: BorderStyle.SINGLE, size: 6, color: accentHex, space: 4 },
                left: { style: BorderStyle.SINGLE, size: 6, color: accentHex, space: 6 },
                right: { style: BorderStyle.SINGLE, size: 6, color: accentHex, space: 6 },
              }
            : style.exerciseHeadingStyle === 'rule-below'
              ? {
                  bottom: { style: BorderStyle.SINGLE, size: 6, color: accentHex, space: 3 },
                }
              : undefined;

        const exRuns: ParagraphChild[] = [
          new TextRun({
            text: block.label,
            font: fontName,
            size: Math.round(style.fontSizePt * 2.2),
            bold: true,
            color: accentHex,
            underline:
              style.exerciseHeadingStyle === 'underline'
                ? { type: UnderlineType.SINGLE }
                : undefined,
          }),
        ];
        if (block.title) {
          exRuns.push(
            new TextRun({
              text: ` ${block.title}`,
              font: fontName,
              size: Math.round(style.fontSizePt * 2.15),
              italics: true,
              color: accentHex,
            })
          );
        }

        children.push(
          new Paragraph({
            keepNext: true,
            keepLines: true,
            spacing: { before: 190, after: 80 },
            border,
            children: exRuns,
          })
        );
        break;
      }
      case 'heading': {
        const mult = block.level === 1 ? 2.5 : block.level === 2 ? 2.2 : 2.0;
        children.push(
          new Paragraph({
            keepNext: true,
            spacing: { before: 200, after: 100 },
            children: buildInlineRuns(
              parseInlineSegments(block.content),
              fontName,
              Math.round(style.fontSizePt * mult),
              accentHex,
              true
            ),
          })
        );
        break;
      }
      case 'paragraph': {
        children.push(
          new Paragraph({
            spacing: { after: 120, line: lineTwips },
            children: buildInlineRuns(parseInlineSegments(block.content), fontName, sizeHalfPt, '141414'),
          })
        );
        break;
      }
      case 'question': {
        const label = formatQuestionLabel(block.label, style);
        children.push(
          new Paragraph({
            spacing: { before: 60, after: 100, line: lineTwips },
            children: [
              new TextRun({
                text: `${label} `,
                font: fontName,
                size: sizeHalfPt,
                bold: true,
                color: accentHex,
              }),
              ...buildInlineRuns(parseInlineSegments(block.content), fontName, sizeHalfPt, '141414'),
            ],
          })
        );
        break;
      }
      case 'subquestion': {
        const label = formatSubquestionLabel(block.label, style);
        children.push(
          new Paragraph({
            indent: { left: 360 },
            spacing: { before: 40, after: 80, line: lineTwips },
            children: [
              new TextRun({
                text: `${label} `,
                font: fontName,
                size: sizeHalfPt,
                bold: true,
                color: '141414',
              }),
              ...buildInlineRuns(parseInlineSegments(block.content), fontName, sizeHalfPt, '141414'),
            ],
          })
        );
        break;
      }
      case 'displayMath': {
        const mathComp = buildEditableMathComponent(block.latex, true);
        const paragraphChildren: ParagraphChild[] = mathComp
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
          paragraphChildren.push(
            new TextRun({
              text: `    (${block.tag})`,
              font: fontName,
              size: sizeHalfPt,
              color: '333333',
            })
          );
        }

        children.push(
          new Paragraph({
            alignment:
              style.displayMathAlignment === 'left-indent'
                ? AlignmentType.LEFT
                : AlignmentType.CENTER,
            indent: style.displayMathAlignment === 'left-indent' ? { left: 480 } : undefined,
            keepLines: true,
            spacing: { before: 120, after: 140 },
            children: paragraphChildren,
          })
        );
        break;
      }
      case 'callout': {
        children.push(
          new Paragraph({
            keepLines: true,
            spacing: { before: 140, after: 140, line: lineTwips },
            indent: { left: 160, right: 160 },
            shading: { fill: 'F7F7F5' },
            border: {
              top: { style: BorderStyle.SINGLE, size: 4, color: 'D2D2CD', space: 6 },
              bottom: { style: BorderStyle.SINGLE, size: 4, color: 'D2D2CD', space: 6 },
              left: { style: BorderStyle.SINGLE, size: 4, color: 'D2D2CD', space: 8 },
              right: { style: BorderStyle.SINGLE, size: 4, color: 'D2D2CD', space: 8 },
            },
            children: [
              new TextRun({
                text: `${block.label}. `,
                font: fontName,
                size: sizeHalfPt,
                bold: true,
                color: accentHex,
              }),
              ...buildInlineRuns(parseInlineSegments(block.content), fontName, sizeHalfPt, '141414'),
            ],
          })
        );
        break;
      }
      case 'list': {
        block.items.forEach((item, idx) => {
          const prefix = block.ordered ? `${idx + 1}. ` : '• ';
          children.push(
            new Paragraph({
              indent: { left: 360 },
              spacing: { after: 60, line: lineTwips },
              children: [
                new TextRun({
                  text: prefix,
                  font: fontName,
                  size: sizeHalfPt,
                  bold: block.ordered,
                  color: '141414',
                }),
                ...buildInlineRuns(parseInlineSegments(item), fontName, sizeHalfPt, '141414'),
              ],
            })
          );
        });
        break;
      }
      case 'table': {
        const noBorder = { style: BorderStyle.NONE, size: 0, color: 'FFFFFF' };
        const thinBorder = { style: BorderStyle.SINGLE, size: 6, color: accentHex };
        const colCount = block.alignments.length || 1;
        const tblSizeHalfPt = Math.max(16, Math.round(style.fontSizePt * 1.88));
        const pct = Math.floor(100 / colCount);

        children.push(new Paragraph({ spacing: { before: 80, after: 40 } }));
        children.push(
          new Table({
            width: { size: 96, type: WidthType.PERCENTAGE },
            alignment: AlignmentType.CENTER,
            rows: block.rows.map((row, rIdx) => {
              const topB = block.horizontalBorders[rIdx] ? thinBorder : noBorder;
              const bottomB = block.horizontalBorders[rIdx + 1] ? thinBorder : noBorder;
              return new TableRow({
                cantSplit: true,
                children: row.map((cell, cIdx) => {
                  const leftB = block.verticalBorders[cIdx] ? thinBorder : noBorder;
                  const rightB = block.verticalBorders[cIdx + 1] ? thinBorder : noBorder;
                  const align = block.alignments[cIdx] || 'c';
                  return new TableCell({
                    width: { size: pct, type: WidthType.PERCENTAGE },
                    borders: {
                      top: topB,
                      bottom: bottomB,
                      left: leftB,
                      right: rightB,
                    },
                    margins: { top: 60, bottom: 60, left: 100, right: 100 },
                    children: [
                      new Paragraph({
                        alignment:
                          align === 'l'
                            ? AlignmentType.LEFT
                            : align === 'r'
                              ? AlignmentType.RIGHT
                              : AlignmentType.CENTER,
                        spacing: { before: 0, after: 0 },
                        children: buildInlineRuns(
                          parseInlineSegments(cell),
                          fontName,
                          tblSizeHalfPt,
                          accentHex
                        ),
                      }),
                    ],
                  });
                }),
              });
            }),
          })
        );
        if (block.caption) {
          children.push(
            new Paragraph({
              alignment: AlignmentType.CENTER,
              spacing: { before: 60, after: 120 },
              children: buildInlineRuns(
                parseInlineSegments(block.caption),
                fontName,
                Math.max(16, tblSizeHalfPt - 1),
                '444444'
              ),
            })
          );
        } else {
          children.push(new Paragraph({ spacing: { before: 0, after: 120 } }));
        }
        break;
      }
      case 'figure': {
        const img = await resolveImage(block.assetId);
        if (img) {
          const isRight = block.align === 'right';
          const box = fitImagePx(
            img.width,
            img.height,
            isRight ? 240 : 380,
            isRight ? 185 : 250
          );
          children.push(
            new Paragraph({
              alignment: isRight ? AlignmentType.RIGHT : AlignmentType.CENTER,
              keepNext: Boolean(block.caption),
              spacing: { before: 120, after: block.caption ? 60 : 120 },
              children: [
                new ImageRun({
                  data: img.bytes,
                  type: img.type,
                  transformation: box,
                }),
              ],
            })
          );
          if (block.caption) {
            children.push(
              new Paragraph({
                alignment: isRight ? AlignmentType.RIGHT : AlignmentType.CENTER,
                spacing: { before: 0, after: 120 },
                children: buildInlineRuns(
                  parseInlineSegments(block.caption),
                  fontName,
                  Math.max(16, sizeHalfPt - 2),
                  accentHex
                ),
              })
            );
          }
          break;
        }

        const kindLabel =
          block.kind === 'graph'
            ? 'GRAPHIQUE'
            : block.kind === 'diagram'
              ? 'SCHÉMA'
              : 'FIGURE';
        const titleLine = block.caption
          ? `${kindLabel} — ${block.caption}`
          : `${kindLabel} (à insérer)`;
        children.push(
          new Paragraph({
            alignment: AlignmentType.CENTER,
            keepLines: true,
            spacing: { before: 160, after: 160, line: lineTwips },
            indent: { left: 260, right: 260 },
            shading: { fill: 'FAFAF8' },
            border: {
              top: { style: BorderStyle.DASHED, size: 6, color: '8A8A86', space: 8 },
              bottom: { style: BorderStyle.DASHED, size: 6, color: '8A8A86', space: 8 },
              left: { style: BorderStyle.DASHED, size: 6, color: '8A8A86', space: 10 },
              right: { style: BorderStyle.DASHED, size: 6, color: '8A8A86', space: 10 },
            },
            children: [
              new TextRun({
                text: `${titleLine}\n`,
                font: fontName,
                size: Math.max(16, sizeHalfPt - 2),
                bold: true,
                color: accentHex,
              }),
              new TextRun({
                text: block.description,
                font: fontName,
                size: Math.max(16, sizeHalfPt - 2),
                italics: true,
                color: '444444',
              }),
            ],
          })
        );
        break;
      }
    }
  }

  const buildFooter = (): Footer | undefined => {
    if (firstFooterBlock) {
      const noBorder = { style: BorderStyle.NONE, size: 0, color: 'FFFFFF' };
      const rightIsNum = /^\d+$/.test(firstFooterBlock.right.trim());
      return new Footer({
        children: [
          new Table({
            width: { size: 100, type: WidthType.PERCENTAGE },
            borders: {
              top: noBorder,
              bottom: noBorder,
              left: noBorder,
              right: noBorder,
              insideHorizontal: noBorder,
              insideVertical: noBorder,
            },
            rows: [
              new TableRow({
                children: [
                  new TableCell({
                    width: { size: 85, type: WidthType.PERCENTAGE },
                    borders: { top: noBorder, bottom: noBorder, left: noBorder, right: noBorder },
                    children: [
                      new Paragraph({
                        alignment: AlignmentType.LEFT,
                        spacing: { before: 0, after: 0 },
                        children: [
                          new TextRun({
                            text: firstFooterBlock.left,
                            font: fontName,
                            size: 18,
                            color: '222222',
                          }),
                        ],
                      }),
                    ],
                  }),
                  new TableCell({
                    width: { size: 15, type: WidthType.PERCENTAGE },
                    borders: { top: noBorder, bottom: noBorder, left: noBorder, right: noBorder },
                    children: [
                      new Paragraph({
                        alignment: AlignmentType.RIGHT,
                        spacing: { before: 0, after: 0 },
                        children: [
                          new TextRun({
                            children: rightIsNum ? [PageNumber.CURRENT] : [firstFooterBlock.right],
                            font: fontName,
                            size: 18,
                            color: '222222',
                          }),
                        ],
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

    if (style.showPageNumbers) {
      return new Footer({
        children: [
          new Paragraph({
            alignment: AlignmentType.CENTER,
            children: [
              new TextRun({
                children: [PageNumber.CURRENT],
                font: fontName,
                size: 18,
                color: '666666',
              }),
            ],
          }),
        ],
      });
    }
    return undefined;
  };

  const doc = new Document({
    title: title || 'FolioMath Document',
    creator: 'FolioMath',
    description: 'Converted with FolioMath — editable Word equations (OMML).',
    sections: [
      {
        properties: {
          page: {
            size: {
              width: Math.round(210 * MM_TO_TWIPS),
              height: Math.round(297 * MM_TO_TWIPS),
            },
            margin: {
              top: Math.round(style.marginsMm.top * MM_TO_TWIPS),
              right: Math.round(style.marginsMm.right * MM_TO_TWIPS),
              bottom: Math.round(style.marginsMm.bottom * MM_TO_TWIPS),
              left: Math.round(style.marginsMm.left * MM_TO_TWIPS),
            },
          },
        },
        footers: buildFooter() ? { default: buildFooter()! } : undefined,
        children: children.length > 0 ? children : [new Paragraph('')],
      },
    ],
  });

  return Packer.toBlob(doc);
}
