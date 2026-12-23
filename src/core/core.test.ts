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
  assert.ok(tex.includes('\\begin{tabular}[t]{@{}c@{}}Université Ibn Zohr \\\\ Faculté Polydisciplinaire-Taroudant\\end{tabular}'));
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


