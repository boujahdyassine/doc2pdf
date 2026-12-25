import test from 'node:test';
import assert from 'node:assert/strict';
import {
  parseDocumentSource,
  parseInlineSegments,
  validateLatexSyntax,
  countIllegibleMarkers,
} from './latexParser';
import { paginateBlocks } from './pagination';
import { DEFAULT_STYLE_PROFILE } from './documentModel';
import { exportToLatex } from './texExporter';
import { filterAndRankImageModels } from './modelFilter';
import { DEMO_DOCUMENT_SOURCE } from './demoData';

test('parseInlineSegments handles French text, inline math, bold, and [illisible]', () => {
  const segs = parseInlineSegments(
    'Soit $f(x) = \\frac{1}{x}$ et **calculer** [illisible] pour $x > 0$.'
  );
  assert.equal(segs.some((s) => s.type === 'math' && s.value === 'f(x) = \\frac{1}{x}'), true);
  assert.equal(segs.some((s) => s.type === 'bold' && s.value === 'calculer'), true);
  assert.equal(segs.some((s) => s.type === 'illisible' && s.value === '[illisible]'), true);
  assert.equal(segs.some((s) => s.type === 'math' && s.value === 'x > 0'), true);
});

test('parseDocumentSource parses title, exercises, questions, display math, and callouts', () => {
  const blocks = parseDocumentSource(DEMO_DOCUMENT_SOURCE);
  assert.equal(blocks[0].type, 'title');
  const exercises = blocks.filter((b) => b.type === 'exercise');
  assert.equal(exercises.length, 3);
  const mathBlocks = blocks.filter((b) => b.type === 'displayMath');
  assert.ok(mathBlocks.length >= 4);
  const callouts = blocks.filter((b) => b.type === 'callout');
  assert.equal(callouts.length, 1);
  assert.equal(countIllegibleMarkers(DEMO_DOCUMENT_SOURCE), 1);
});

test('validateLatexSyntax detects unclosed $$, $, and braces', () => {
  assert.equal(validateLatexSyntax('Valid $x^2$ and $$y = 1$$.').length, 0);
  assert.ok(validateLatexSyntax('Broken $$x + 1').length >= 1);
  assert.ok(validateLatexSyntax('Broken $x + 1').length >= 1);
  assert.ok(validateLatexSyntax('\\frac{1}{2').length >= 1);
});

test('paginateBlocks never leaves an exercise heading orphaned and fits all blocks', () => {
  const blocks = parseDocumentSource(DEMO_DOCUMENT_SOURCE);
  const pages = paginateBlocks(blocks, DEFAULT_STYLE_PROFILE);
  assert.ok(pages.length >= 1);

  // Every original non-pageBreak block is preserved exactly once
  const totalOut = pages.reduce((sum, p) => sum + p.blocks.length, 0);
  assert.equal(totalOut, blocks.length);

  // No page ends with an exercise heading
  for (const page of pages) {
    if (page.blocks.length > 0) {
      const last = page.blocks[page.blocks.length - 1];
      assert.notEqual(last.type, 'exercise', 'Exercise heading must not be orphaned at page bottom');
    }
  }
});

test('exportToLatex produces valid French LaTeX reflecting style profile', () => {
  const tex = exportToLatex(DEMO_DOCUMENT_SOURCE, DEFAULT_STYLE_PROFILE, 'TD 3');
  assert.ok(tex.includes('\\documentclass[10pt,a4paper]{article}'));
  assert.ok(tex.includes('\\usepackage[french]{babel}'));
  assert.ok(tex.includes('\\underline{Exercice 1'));
  assert.ok(tex.includes('[illisible]'));
  assert.ok(tex.includes('\\end{document}'));
});

test('filterAndRankImageModels filters out non-vision/deprecated models and avoids false free-tier claims', () => {
  const models = filterAndRankImageModels([
    { name: 'models/text-embedding-004', supportedGenerationMethods: ['embedContent'] },
    { name: 'models/gemini-1.5-flash', supportedGenerationMethods: ['generateContent'] },
    { name: 'models/gemini-2.5-flash', displayName: 'Gemini 2.5 Flash', supportedGenerationMethods: ['generateContent'] },
    { name: 'models/gemini-2.5-pro', displayName: 'Gemini 2.5 Pro', supportedGenerationMethods: ['generateContent'] },
    { name: 'models/imagen-3.0-generate-001', supportedGenerationMethods: ['predict'] },
  ]);
  assert.equal(models.length, 2);
  assert.equal(models[0].id, 'gemini-2.5-flash');
  assert.equal(models[0].recommended, true);
  assert.ok(!/is free\b/i.test(models[0].tierNote));
});

test('two-column \\header and \\headerleft/\\headerright parse and export cleanly', () => {
  const src = `\\header{Université Ibn Zohr \\\\ Faculté Polydisciplinaire-Taroudant}{Année universitaire 2025-2026 \\\\ Filière: GI / Semestre: 1}
\\title{TD2: Algèbre II}`;
  const blocks = parseDocumentSource(src);
  assert.equal(blocks[0].type, 'headerBlock');
  if (blocks[0].type === 'headerBlock') {
    assert.deepEqual(blocks[0].left, ['Université Ibn Zohr', 'Faculté Polydisciplinaire-Taroudant']);
    assert.deepEqual(blocks[0].right, ['Année universitaire 2025-2026', 'Filière: GI / Semestre: 1']);
  }
  assert.equal(blocks[1].type, 'title');

  const pairedSrc = `\\headerleft{Université A \\\\ Faculté B}
\\headerright{2025-2026}`;
  const paired = parseDocumentSource(pairedSrc);
  assert.equal(paired.length, 1);
  assert.equal(paired[0].type, 'headerBlock');

  const pages = paginateBlocks(blocks, DEFAULT_STYLE_PROFILE);
  assert.equal(pages.length, 1);
  assert.equal(pages[0].blocks.length, 2);

  const tex = exportToLatex(src, DEFAULT_STYLE_PROFILE, 'TD2');
  assert.ok(tex.includes('\\begin{tabular}[t]{@{}l@{}}Université Ibn Zohr \\\\ Faculté Polydisciplinaire-Taroudant\\end{tabular}'));
  assert.ok(tex.includes('\\hfill\\begin{tabular}[t]{@{}r@{}}Année universitaire 2025-2026 \\\\ Filière: GI / Semestre: 1\\end{tabular}'));
});

test('LaTeX tabular, Markdown tables, and figure/tikzpicture blocks parse and export cleanly', () => {
  const src = `\\begin{tabular}{l|ccccc}
\\hline
Temps (ms) & [0, 20[ & [20, 40[ & [40, 60[ & [60, 80[ & [80, 100[ \\\\
\\hline
Effectif $n_i$ & 8 & 20 & 28 & 16 & 8 \\\\
\\hline
\\end{tabular}

| Valeur | Effectif |
| :--- | ---: |
| 0 | 2 |
| 1 | 5 |

\\begin{figure}{Histogramme}
Barres verticales des effectifs selon les classes.
\\end{figure}

\\begin{tikzpicture}
\\draw (0,0) -- (1,1);
\\end{tikzpicture}`;

  const blocks = parseDocumentSource(src);
  assert.equal(blocks.length, 4);

  const t1 = blocks[0];
  assert.equal(t1.type, 'table');
  if (t1.type === 'table') {
    assert.deepEqual(t1.alignments, ['l', 'c', 'c', 'c', 'c', 'c']);
    assert.deepEqual(t1.verticalBorders, [false, true, false, false, false, false, false]);
    assert.deepEqual(t1.horizontalBorders, [true, true, true]);
    assert.equal(t1.rows.length, 2);
    assert.equal(t1.rows[1][0], 'Effectif $n_i$');
    assert.equal(t1.rows[1][5], '8');
  }

  const t2 = blocks[1];
  assert.equal(t2.type, 'table');
  if (t2.type === 'table') {
    assert.deepEqual(t2.alignments, ['l', 'r']);
    assert.equal(t2.rows.length, 3);
  }

  const f1 = blocks[2];
  assert.equal(f1.type, 'figure');
  if (f1.type === 'figure') {
    assert.equal(f1.caption, 'Histogramme');
    assert.ok(f1.description.includes('Barres verticales'));
  }

  const f2 = blocks[3];
  assert.equal(f2.type, 'figure');
  if (f2.type === 'figure') {
    assert.equal(f2.kind, 'graph');
    assert.ok(!f2.description.includes('\\draw'));
  }

  const tex = exportToLatex(src, DEFAULT_STYLE_PROFILE, 'Stats');
  assert.ok(tex.includes('\\begin{tabular}{l|ccccc}'));
  assert.ok(tex.includes('Effectif $n_i$ & 8 & 20 & 28 & 16 & 8 \\\\'));
  assert.ok(tex.includes('Histogramme'));
});

test('logo, footer, \\hfill auto-conversion, \\meta cleanup, and positioned figure options work cleanly', () => {
  const src = `\\logo{page1_logo}
\\meta{Université Ibn Zohr \\\\ Faculté des Sciences}
\\title{TD: Mécanique du point– Série n° 1}
\\begin{figure}[fig_1,right]{}
Repère orthonormé (O, X, Y, k).
\\end{figure}
\\begin{figure}[fig_2,center]{FIGURE 1 – Cardioïde}
Courbe polaire cardioïde.
\\end{figure}
\\begin{figure}{Schema}
\\includegraphics[width=0.5\\linewidth]{fig_3}
Circuit RL simple.
\\end{figure}
TD Mécanique du point matériel – GI & PC S1 – Dr. ETTAHIRI \\hfill 1
\\footer{TD Mécanique du point matériel}{2}`;

  const blocks = parseDocumentSource(src);
  assert.equal(blocks[0].type, 'logo');
  if (blocks[0].type === 'logo') {
    assert.equal(blocks[0].assetId, 'page1_logo');
  }

  assert.equal(blocks[1].type, 'meta');
  if (blocks[1].type === 'meta') {
    assert.ok(!blocks[1].content.includes('\\\\'), 'Raw \\\\ must not leak inside \\meta');
  }

  const figs = blocks.filter((b) => b.type === 'figure');
  assert.equal(figs.length, 3);
  if (figs[0].type === 'figure') {
    assert.equal(figs[0].assetId, 'fig_1');
    assert.equal(figs[0].align, 'right');
  }
  if (figs[1].type === 'figure') {
    assert.equal(figs[1].assetId, 'fig_2');
    assert.equal(figs[1].align, 'center');
    assert.equal(figs[1].caption, 'FIGURE 1 – Cardioïde');
  }
  if (figs[2].type === 'figure') {
    assert.equal(figs[2].assetId, 'fig_3');
    assert.ok(!figs[2].description.includes('\\includegraphics'));
  }

  const footers = blocks.filter((b) => b.type === 'footerBlock');
  assert.equal(footers.length, 2);
  if (footers[0].type === 'footerBlock') {
    assert.equal(footers[0].left, 'TD Mécanique du point matériel – GI & PC S1 – Dr. ETTAHIRI');
    assert.equal(footers[0].right, '1');
  }
  if (footers[1].type === 'footerBlock') {
    assert.equal(footers[1].left, 'TD Mécanique du point matériel');
    assert.equal(footers[1].right, '2');
  }

  const tex = exportToLatex(src, DEFAULT_STYLE_PROFILE, 'Mécanique');
  assert.ok(tex.includes('\\usepackage{graphicx}'));
  assert.ok(tex.includes('\\includegraphics[width=0.58\\linewidth]{assets/page1_logo.png}'));
  assert.ok(tex.includes('\\includegraphics[width=0.36\\linewidth]{assets/fig_1.png}'));
  assert.ok(tex.includes('FIGURE 1 – Cardioïde'));
  assert.ok(tex.includes('\\noindent TD Mécanique du point matériel \\hfill 2'));
});

test('imageCrop helpers safely validate URLs, boxes, and PNG headers', async () => {
  const {
    dataUrlToUint8Array,
    isSafeImageDataUrl,
    normalizeBox,
    readPngDimensionsFromBytes,
  } = await import('../utils/imageCrop');

  const tinyPng =
    'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==';
  assert.equal(isSafeImageDataUrl(tinyPng), true);
  assert.equal(isSafeImageDataUrl('javascript:alert(1)'), false);
  assert.equal(isSafeImageDataUrl('https://evil.example/x.png'), false);

  const bytes = dataUrlToUint8Array(tinyPng);
  assert.ok(bytes && bytes.length > 24);
  const dims = readPngDimensionsFromBytes(bytes!);
  assert.deepEqual(dims, { width: 1, height: 1 });

  assert.deepEqual(normalizeBox([50, 100, 300, 900]), [50, 100, 300, 900]);
  assert.deepEqual(normalizeBox([300, 900, 50, 100]), [50, 100, 300, 900]);
  assert.equal(normalizeBox([10, 10, 15, 15]), null); // too small
  assert.equal(normalizeBox([0, 0, 100]), null); // wrong length
});

test('combinePageSources separates multi-page photos with \\newpage so each logo stays on its own page', async () => {
  const { combinePageSources } = await import('./latexParser');
  const combined = combinePageSources([
    {
      id: 'p1',
      fileName: 'TD1 Photo 1.jpeg',
      mimeType: 'image/jpeg',
      previewUrl: '',
      dataUrl: '',
      rotation: 0,
      status: 'done',
      progress: 100,
      warnings: [],
      illegibleCount: 0,
      latex: '\\logo{p1_logo}\n\\exercice{Exercice 1}\nContenu 1\n\\footer{TD Mécanique}{1}',
    },
    {
      id: 'p2',
      fileName: 'TD1 Photo 2.jpeg',
      mimeType: 'image/jpeg',
      previewUrl: '',
      dataUrl: '',
      rotation: 0,
      status: 'done',
      progress: 100,
      warnings: [],
      illegibleCount: 0,
      latex: '\\logo{p2_logo}\n\\exercice{Exercice 4}\nContenu 2\n\\footer{TD Mécanique}{2}',
    },
  ]);

  assert.ok(combined.combinedSource.includes('\\newpage'));
  const blocks = parseDocumentSource(combined.combinedSource);
  const pages = paginateBlocks(blocks, DEFAULT_STYLE_PROFILE);
  assert.equal(pages.length, 2);
  assert.equal(pages[0].blocks[0].type, 'logo');
  assert.equal(pages[1].blocks[0].type, 'logo');
  if (pages[0].blocks[0].type === 'logo') assert.equal(pages[0].blocks[0].assetId, 'p1_logo');
  if (pages[1].blocks[0].type === 'logo') assert.equal(pages[1].blocks[0].assetId, 'p2_logo');
  assert.ok(pages[0].blocks.some((b) => b.type === 'footerBlock' && b.right === '1'));
  assert.ok(pages[1].blocks.some((b) => b.type === 'footerBlock' && b.right === '2'));
});

test('ampersands unescape cleanly in text while exporting escaped LaTeX', () => {
  const segs = parseInlineSegments('Magnétostatique \\& Électrostatique, $a \\& b$');
  assert.equal(segs[0].type, 'text');
  assert.equal(segs[0].value, 'Magnétostatique & Électrostatique, ');
  const tex = exportToLatex('Magnétostatique & Électrostatique', DEFAULT_STYLE_PROFILE, 'Physique');
  assert.ok(tex.includes('Magnétostatique \\& Électrostatique'));
});

test('photo-first layout blocks parse accurately (pageBorder, header box+logo, columns, choices, dottedLines, double footer)', () => {
  const src = `\\pageborder
\\header[box=dashed]{Matière : Magnétostatique \\& Électrostatique \\\\ Prof : A. Hamine}{\\logo{header}}
\\title{\\underline{\\textbf{Examen}}}
\\subtitle{\\underline{\\textbf{\\textit{Magnétostatique \\& électrostatique}}}}
\\begin{columns}[rule]{2}
1. Question gauche
\\begin{choices}[2]
\\item \\square 0
\\item \\square 6
\\item \\square (-6)
\\item \\square Autre réponse.
\\end{choices}
- \\square Option sans puce
\\columnbreak
6. Question droite
\\end{columns}
\\dottedlines{4}
\\footer[double]{A.U : 2023-2024}{Page 1}`;

  const blocks = parseDocumentSource(src);
  assert.equal(blocks[0].type, 'pageBorder');
  assert.equal(blocks[1].type, 'headerBlock');
  if (blocks[1].type === 'headerBlock') {
    assert.equal(blocks[1].leftBox, 'dashed');
    assert.equal(blocks[1].rightLogoAssetId, 'header');
    const hdrSegs = parseInlineSegments(blocks[1].left[0]);
    assert.equal(hdrSegs.map((s) => s.value).join(''), 'Matière : Magnétostatique & Électrostatique');
  }
  assert.equal(blocks[2].type, 'title');
  assert.equal(blocks[3].type, 'subtitle');

  const colsBlock = blocks.find((b) => b.type === 'columns');
  assert.ok(colsBlock && colsBlock.type === 'columns');
  if (colsBlock && colsBlock.type === 'columns') {
    assert.equal(colsBlock.count, 2);
    assert.equal(colsBlock.rule, true);
    assert.equal(colsBlock.columns.length, 2);
    const q1 = colsBlock.columns[0][0];
    assert.equal(q1.type, 'question');
    if (q1.type === 'question') assert.equal(q1.rawPrefix, '1.');
    const cg = colsBlock.columns[0].find((b) => b.type === 'choiceGrid');
    assert.ok(cg && cg.type === 'choiceGrid' && cg.cols === 2 && cg.checkbox === true && cg.items.length === 4);
    const cb = colsBlock.columns[0].find((b) => b.type === 'checkboxItem');
    assert.ok(cb && cb.type === 'checkboxItem' && cb.content === 'Option sans puce');
  }

  const dots = blocks.find((b) => b.type === 'dottedLines');
  assert.ok(dots && dots.type === 'dottedLines' && dots.count === 4);

  const footer = blocks.find((b) => b.type === 'footerBlock');
  assert.ok(footer && footer.type === 'footerBlock' && footer.rule === 'double');
  if (footer && footer.type === 'footerBlock') {
    assert.equal(footer.left, 'A.U : 2023-2024');
    assert.equal(footer.right, 'Page 1');
  }
});

test('autoFitOnePage keeps a dense explicit photo page on one A4 page with fitScale <= 1', () => {
  const lines = Array.from({ length: 45 }, (_, i) => `${i + 1}. Question numéro ${i + 1} sur les espaces vectoriels.`).join('\n');
  const blocks = parseDocumentSource(lines);
  const pages = paginateBlocks(blocks, DEFAULT_STYLE_PROFILE, true);
  assert.equal(pages.length, 1);
  assert.ok(pages[0].fitScale !== undefined && pages[0].fitScale <= 1 && pages[0].fitScale >= 0.72);
});

test('formatQuestionLabel preserves rawPrefix when photo decides layout', async () => {
  const { formatQuestionLabel } = await import('./pagination');
  assert.equal(formatQuestionLabel('1', DEFAULT_STYLE_PROFILE, '1°)', false), '1°)');
  assert.equal(formatQuestionLabel('1', DEFAULT_STYLE_PROFILE, '1)', false), '1)');
  assert.equal(formatQuestionLabel('1', DEFAULT_STYLE_PROFILE, '1)', true), '1.');
});

test('structuredLayoutToSource produces clean editable source with plain & and scoped figures', async () => {
  const { structuredLayoutToSource, unescapeTextPunctuation } = await import('./structuredLayout');
  assert.equal(unescapeTextPunctuation('Magnétostatique \\& Électrostatique'), 'Magnétostatique & Électrostatique');

  const figMap = new Map([
    ['fig_1', { assetId: 'p1_fig_1', align: 'right' as const }],
  ]);
  const src = structuredLayoutToSource(
    {
      blocks: [
        { type: 'pageBorder', style: 'solid' },
        {
          type: 'header',
          leftBox: 'dashed',
          leftLines: ['Matière : Magnétostatique \\& Électrostatique', 'Prof : A. Hamine'],
          rightLogo: true,
        },
        { type: 'title', text: 'Examen', bold: true, underline: true },
        { type: 'subtitle', text: 'Magnétostatique \\& électrostatique', bold: true, italic: true, underline: true },
        {
          type: 'exercise',
          label: 'Exercice 1 :',
          figureId: 'fig_1',
          figureAlign: 'right',
          content: [{ type: 'paragraph', text: 'On considère un fil infini.' }],
        },
        { type: 'footer', rule: 'single', leftText: 'A.U : 2023-2024', rightText: 'Page 1' },
      ],
    },
    {
      logoAssetId: 'p1_logo',
      figureIdMap: figMap,
      orderedFigures: [{ assetId: 'p1_fig_1', align: 'right' }],
    }
  );

  assert.ok(src.includes('\\pageborder'));
  assert.ok(src.includes('\\logo{p1_logo}'));
  assert.ok(src.includes('Matière : Magnétostatique & Électrostatique'));
  assert.ok(!src.includes('\\&'), 'Plain text must not contain literal \\&');
  assert.ok(src.includes('\\begin{figure}[p1_fig_1,right]'));
  assert.ok(src.includes('\\footer[single]{A.U : 2023-2024}{Page 1}'));
});

test('syncPagesFromCombinedSource preserves manual edits across reorder and delete', async () => {
  const { parsePageSections, syncPagesFromCombinedSource } = await import('./structuredLayout');
  const pages = [
    {
      id: 'p1',
      fileName: 'algebra.jpg',
      mimeType: 'image/jpeg',
      previewUrl: '',
      dataUrl: '',
      rotation: 0 as const,
      status: 'done' as const,
      progress: 100,
      warnings: [],
      illegibleCount: 0,
      latex: 'Original page 1',
    },
    {
      id: 'p2',
      fileName: 'physics.jpg',
      mimeType: 'image/jpeg',
      previewUrl: '',
      dataUrl: '',
      rotation: 0 as const,
      status: 'done' as const,
      progress: 100,
      warnings: [],
      illegibleCount: 0,
      latex: 'Original page 2',
    },
  ];
  const editedCombined = `% --- Page 1: algebra.jpg ---
Manually edited page 1
\\newpage

% --- Page 2: physics.jpg ---
Original page 2`;

  const parsed = parsePageSections(editedCombined);
  assert.equal(parsed.length, 2);
  const synced = syncPagesFromCombinedSource(pages, editedCombined);
  assert.equal(synced[0].latex, 'Manually edited page 1');
  assert.equal(synced[0].hasManualEdits, true);
  assert.equal(synced[1].latex, 'Original page 2');
  assert.ok(!synced[1].hasManualEdits);
});

test('Algebra 2 and Physics exam blocks parse, paginate one-page each, and export cleanly to LaTeX', () => {
  const physicsSrc = `\\pageborder
\\header[box=dashed]{Matière : Magnétostatique \\& Électrostatique \\\\ Prof : A. Hamine}{\\logo{p1_logo}}
\\title{\\underline{\\textbf{Examen}}}
\\subtitle{\\underline{\\textbf{\\textit{Magnétostatique \\& électrostatique}}}}
\\begin{figure}[p1_fig_1,right]{}
\\end{figure}
\\exercice{Exercice 1 :}
Calculer $\\vec{E}(x)$.
\\footer[single]{A.U : 2023-2024}{Page 1}`;

  const algebraSrc = `\\header{Université Ibn Zohr \\\\ Faculté Polydisciplinaire-Taroudant}{Semestre 2 : (SN/2023-2024) \\\\ Examen : Algèbre 2}
\\begin{columns}[rule]{2}
1. Question 1
\\begin{choices}[2]
\\item \\square $0$
\\item \\square $6$
\\end{choices}
\\columnbreak
6. Question 6
\\end{columns}
\\divider
\\exercice{EXERCICE 1 :}{Calculer le déterminant suivant :}
$$\\begin{vmatrix} 2 & -1 \\\\ 3 & 4 \\end{vmatrix} = \\ldots$$
\\dottedlines{4}`;

  const combined = `% --- Page 1: algebra.jpg ---\n${algebraSrc}\n\\newpage\n\n% --- Page 2: physics.jpg ---\n${physicsSrc}`;
  const blocks = parseDocumentSource(combined);
  const pages = paginateBlocks(blocks, DEFAULT_STYLE_PROFILE, true);

  assert.equal(pages.length, 2);
  assert.equal(pages[0].hasPageBorder, false);
  assert.equal(pages[1].hasPageBorder, true);
  assert.ok(pages[0].blocks.some((b) => b.type === 'columns' && b.rule === true));
  assert.ok(pages[1].blocks.some((b) => b.type === 'headerBlock' && b.leftBox === 'dashed'));

  const tex = exportToLatex(combined, DEFAULT_STYLE_PROFILE, 'Exams', false);
  assert.ok(tex.includes('\\begin{vmatrix} 2 & -1 \\\\ 3 & 4 \\end{vmatrix}'));
  assert.ok(tex.includes('Magnétostatique \\& Électrostatique'));
  assert.ok(tex.includes('\\newpage'));
});

test('choiceGrid without \\square keeps checkbox false and dense photo page stays 1 A4 page', () => {
  const noCheckbox = parseDocumentSource(`\\begin{choices}[2]
\\item A
\\item B
\\end{choices}`);
  const cg = noCheckbox.find((b) => b.type === 'choiceGrid');
  assert.ok(cg && cg.type === 'choiceGrid');
  if (cg && cg.type === 'choiceGrid') {
    assert.equal(cg.checkbox, false);
  }

  const veryDense = Array.from({ length: 120 }, (_, i) => `${i + 1}. Question dense ${i + 1}`).join('\n');
  const blocks = parseDocumentSource(veryDense);
  const pages = paginateBlocks(blocks, DEFAULT_STYLE_PROFILE, true);
  assert.equal(pages.length, 1, '1 photo must strictly stay on 1 A4 page when autoFitOnePage is enabled');
});

test('structuredLayoutToSource strips XML control chars and maps alias block/field names', async () => {
  const { structuredLayoutToSource } = await import('./structuredLayout');
  const src = structuredLayoutToSource(
    {
      blocks: [
        { type: 'border', style: 'solid' } as never,
        { type: 'text', body: 'Hello\u0000\u000B & World' } as never,
        { type: 'equation', formula: 'E = mc^2' } as never,
        {
          type: 'exercice',
          label: 'Exercice 1',
          blocks: [{ type: 'question', prefix: '1)', value: 'Calculer $E$.' }],
        } as never,
        { type: 'footerBlock', rule: 'single', left: 'A.U : 2024', right: 'Page 1' } as never,
      ],
    },
    { logoAssetId: undefined, figureIdMap: new Map(), orderedFigures: [] }
  );

  assert.ok(!/[\u0000-\u0008\u000B\u000C\u000E-\u001F]/.test(src));
  assert.ok(src.includes('\\pageborder'));
  assert.ok(src.includes('Hello & World'));
  assert.ok(src.includes('$$E = mc^2$$'));
  assert.ok(src.includes('\\exercice{Exercice 1}'));
  assert.ok(src.includes('1) Calculer $E$.'));
  assert.ok(src.includes('\\footer[single]{A.U : 2024}{Page 1}'));
});

test('prevents dropped question text, pairs unreferenced figures with exercises, keeps inline slash, and parses 1°)', async () => {
  const { structuredLayoutToSource, countEmptyQuestionBlocks } = await import('./structuredLayout');

  // Empty question detection
  const badStats = countEmptyQuestionBlocks({
    blocks: [
      {
        type: 'exercise',
        label: 'Exercice 1',
        content: [
          { type: 'question', prefix: '1°)' },
          { type: 'question', prefix: '2°)' },
        ],
      },
    ],
  });
  assert.deepEqual(badStats, { total: 2, empty: 2 });

  // Fallbacks for question text (label, statement, nested content array) + figure hoisting & auto-pairing
  const figMap = new Map<string, { assetId: string; align: 'center' | 'right'; caption?: string }>([
    ['fig_1', { assetId: 'p1_fig_1', align: 'right' }],
    ['fig_2', { assetId: 'p1_fig_2', align: 'right' }],
  ]);
  const src = structuredLayoutToSource(
    {
      blocks: [
        { type: 'pageBorder', style: 'solid' },
        {
          type: 'exercise',
          label: 'Exercice 1 : (7 points)',
          italic: true,
          content: [
            { type: 'paragraph', text: 'On considère un segment de longueur 2a.' },
            { type: 'question', prefix: '1°)', label: 'Montrer que le champ s’écrit :' } as never,
            { type: 'figure', figureId: 'fig_1', align: 'right' },
            {
              type: 'question',
              prefix: '2°)',
              content: [{ type: 'paragraph', text: 'En déduire le champ créé par un fil infini.' }],
            } as never,
          ],
        } as never,
        {
          type: 'exercise',
          label: 'Exercice 2 : (7 points)',
          content: [
            { type: 'question', prefix: '1)', statement: 'Enoncer le théorème de Gauss.' } as never,
            { type: 'displayMath', latex: '\\Phi(\\vec{E}/S) = a^4' },
          ],
        } as never,
      ],
    },
    {
      logoAssetId: undefined,
      figureIdMap: figMap,
      orderedFigures: [
        { assetId: 'p1_fig_1', align: 'right' },
        { assetId: 'p1_fig_2', align: 'right' },
      ],
    }
  );

  assert.ok(src.includes('1°) Montrer que le champ s’écrit :'));
  assert.ok(src.includes('2°) En déduire le champ créé par un fil infini.'));
  assert.ok(src.includes('1) Enoncer le théorème de Gauss.'));
  assert.ok(src.includes('\\Phi(\\vec{E}/S) = a^4'), 'Inline slash must remain untouched in LaTeX');

  const fig1Idx = src.indexOf('p1_fig_1');
  const ex1Idx = src.indexOf('Exercice 1');
  const fig2Idx = src.indexOf('p1_fig_2');
  const ex2Idx = src.indexOf('Exercice 2');
  assert.ok(fig1Idx !== -1 && fig1Idx < ex1Idx, 'Hoisted right figure must appear before Exercice 1');
  assert.ok(fig2Idx !== -1 && fig2Idx > ex1Idx && fig2Idx < ex2Idx, 'Unreferenced fig_2 must auto-pair before Exercice 2');

  const parsed = parseDocumentSource(src);
  const q1 = parsed.find((b) => b.type === 'question' && b.rawPrefix === '1°)');
  assert.ok(q1, '1°) must parse as a question block');

  const pages = paginateBlocks(parsed, DEFAULT_STYLE_PROFILE, true);
  assert.equal(pages.length, 1);
  assert.ok(pages[0].blocks.some((b) => b.type === 'displayMath' && b.latex === '\\Phi(\\vec{E}/S) = a^4'));
});

test('single-line gemini-helium LaTeX output normalizes into crisp structured blocks (image_67d88857)', () => {
  const singleLine = `\\pageborder \\header[box=dashed]{\\textbf{Matière : Magnétostatique & Électrostatique} \\ \\textbf{Prof :} A. Hamine \\ \\textbf{Filières :} 1\\textsuperscript{ère} année MIP et PC / \\underline{\\textbf{\\textit{Durée : 1h30mim}}} \\ \\textbf{Date :} 30/05/2024}{\\logo{page_1_logo}} \\title{\\underline{\\textbf{Examen}}} \\subtitle{\\underline{\\textbf{\\textit{Magnétostatique & électrostatique}}}} \\begin{figure}[page_1_fig_1,right]{} \\end{figure} \\exercice{\\textit{Exercice 1 : (7 points)}} On considère un segment de longueur $2a$, portant une densité linéique de charge $\\lambda$ homogène et positive et de centre O. \\textit{(Voir figure 1)}. 1°) Montrer que le champ électrostatique au point M s’écrit comme suit : $$\\vec{E}(x) = \\frac{\\lambda}{2\\pi\\varepsilon_0 x} \\frac{a}{\\sqrt{a^2+x^2}} \\overrightarrow{u_x} \\quad \\text{Avec : } OM = x$$ 2°) En déduire en ce point M, le champ créé par un fil infini. \\begin{figure}[page_1_fig_2,right]{} \\end{figure} \\exercice{\\underline{\\textbf{\\textit{Exercice 2 : (7 points)}}}} On considère la surface fermée d’un cube d’arête a placé d’une région de l’espace ou règne un champ électrostatique $\\vec{E} = x^2 \\vec{i}$ ; \\textit{(Voir figure 2)}. 1) Enoncer le théorème de gauss. 2) En utilisant ce théorème, calculer le flux du champ électrostatique à travers la surface totale du cube, et montrer qu’il vaut : $$\\Phi(\\vec{E}/S) = a^4$$ 3) En déduire la charge intérieure q du cube. \\begin{figure}[page_1_fig_3,right]{} \\end{figure} \\exercice{\\underline{\\textbf{\\textit{Exercice 3 : (6 points)}}}} 1) Donner la loi de Biot & Savart pour le calcul du champ magnétique $\\vec{B}$ dans le cas d’un fil filiforme en fonction de $\\overrightarrow{PM}$, $I \\overrightarrow{dl}$ et les autres constantes ; \\textit{(Utiliser la figure 1)}. 2) A partir des différents procédés techniques énoncés en cours, - Redessiner \\underline{la figure 3}, dans votre copie d’examen. \\footer[double]{A.U : 2023-2024}{Page 1}`;

  const blocks = parseDocumentSource(singleLine);
  assert.equal(blocks[0].type, 'pageBorder');

  const hdr = blocks.find((b) => b.type === 'headerBlock');
  assert.ok(hdr && hdr.type === 'headerBlock');
  if (hdr && hdr.type === 'headerBlock') {
    assert.equal(hdr.leftBox, 'dashed');
    assert.equal(hdr.left.length, 4, 'Single-backslash separators in header must split into 4 lines');
    assert.equal(hdr.rightLogoAssetId, 'page_1_logo');
    assert.ok(!hdr.left.join(' ').includes('\\textsuperscript'), 'textsuperscript must be converted');
  }

  assert.ok(blocks.some((b) => b.type === 'title'));
  assert.ok(blocks.some((b) => b.type === 'subtitle'));
  assert.equal(blocks.filter((b) => b.type === 'figure').length, 3);
  assert.equal(blocks.filter((b) => b.type === 'exercise').length, 3);
  assert.ok(blocks.some((b) => b.type === 'question' && b.rawPrefix === '1°)'));
  assert.ok(blocks.some((b) => b.type === 'question' && b.rawPrefix === '2°)'));
  assert.equal(blocks.filter((b) => b.type === 'displayMath').length, 2);
  const ftr = blocks.find((b) => b.type === 'footerBlock');
  assert.ok(ftr && ftr.type === 'footerBlock' && ftr.rule === 'double' && ftr.left === 'A.U : 2023-2024' && ftr.right === 'Page 1');

  const pages = paginateBlocks(blocks, DEFAULT_STYLE_PROFILE, true);
  assert.equal(pages.length, 1);
});

test('inline \\texttt, \\quad, codeBlock, legacy single-col code tables, and side-by-side code+dottedlines parse cleanly', () => {
  const inlineSegs = parseInlineSegments(
    'Liste \\texttt{panier} et \\texttt{\\quad total = 0} puis \\quad fin.'
  );
  assert.ok(inlineSegs.some((s) => s.type === 'code' && s.value === 'panier'));
  assert.ok(inlineSegs.some((s) => s.type === 'code' && s.value === '    total = 0'));
  assert.ok(!inlineSegs.some((s) => s.value.includes('\\texttt') || s.value.includes('\\quad')));

  const pythonExam = `\\begin{choices}[4]
\\item \\square $\\Theta(1)$
\\item \\square $\\Theta(\\log n)$
\\item \\square $\\Theta(n)$
\\item \\square $\\Theta(n\\log n)$
\\end{choices}

\\begin{columns}{2}
\\begin{code}
def compute_sum(n: int) -> int:
    total = 0
    for i in range(1, n + 1):
        total += i
    return total
\\end{code}
\\columnbreak
\\dottedlines{6}
\\end{columns}

\\begin{tabular}{|l|}
\\hline
\\texttt{\\# Etat initial} \\\\
\\texttt{\\quad total = 0} \\\\
\\hline
\\end{tabular}
\\footer{2024/2025}{4/4}`;

  const blocks = parseDocumentSource(pythonExam);
  const grid = blocks.find((b) => b.type === 'choiceGrid');
  assert.ok(grid && grid.type === 'choiceGrid' && grid.cols === 4 && grid.checkbox === true);

  const cols = blocks.find((b) => b.type === 'columns');
  assert.ok(cols && cols.type === 'columns' && cols.rule === false);
  if (cols && cols.type === 'columns') {
    const codeBlk = cols.columns[0].find((b) => b.type === 'codeBlock');
    assert.ok(codeBlk && codeBlk.type === 'codeBlock');
    if (codeBlk && codeBlk.type === 'codeBlock') {
      assert.ok(codeBlk.code.includes('    total = 0'), 'Python indentation must survive normalization');
      assert.ok(codeBlk.code.includes('        total += i'), 'Nested indentation must survive normalization');
    }
    assert.ok(cols.columns[1].some((b) => b.type === 'dottedLines' && b.count === 6));
  }

  const upgradedLegacy = blocks.find((b) => b.type === 'codeBlock');
  assert.ok(upgradedLegacy && upgradedLegacy.type === 'codeBlock');
  if (upgradedLegacy && upgradedLegacy.type === 'codeBlock') {
    assert.ok(upgradedLegacy.code.includes('# Etat initial'));
    assert.ok(upgradedLegacy.code.includes('    total = 0'));
    assert.equal(upgradedLegacy.boxed, true);
  }

  const tex = exportToLatex(pythonExam, DEFAULT_STYLE_PROFILE, 'Algo', false);
  assert.ok(tex.includes('\\begin{verbatim}'));
  assert.ok(tex.includes('def compute_sum(n: int) -> int:'));
  assert.equal(paginateBlocks(blocks, DEFAULT_STYLE_PROFILE, true).length, 1);
});
