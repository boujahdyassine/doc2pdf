import type { DocumentBlock, StyleProfile } from './documentModel';
import { parseDocumentSource, parseInlineSegments } from './latexParser';
import { formatQuestionLabel, formatSubquestionLabel } from './pagination';

function escapeLatexText(text: string): string {
  return text
    .replace(/\\/g, '\\textbackslash{}')
    .replace(/([&%#_{}])/g, '\\$1')
    .replace(/~/g, '\\textasciitilde{}')
    .replace(/\^/g, '\\textasciicircum{}');
}

function serializeInlineToTex(text: string): string {
  const segments = parseInlineSegments(text);
  return segments
    .map((seg) => {
      switch (seg.type) {
        case 'math':
          return `$${seg.value}$`;
        case 'bold':
          return `\\textbf{${serializeInlineToTex(seg.value)}}`;
        case 'italic':
          return `\\emph{${serializeInlineToTex(seg.value)}}`;
        case 'underline':
          return `\\underline{${serializeInlineToTex(seg.value)}}`;
        case 'illisible':
          return `\\textcolor{illisible}{\\texttt{${escapeLatexText(seg.value)}}}`;
        case 'text':
          return escapeLatexText(seg.value);
      }
    })
    .join('');
}

function renderExerciseTex(label: string, title: string | undefined, style: StyleProfile): string {
  const lbl = serializeInlineToTex(label);
  const ttl = title ? ` \\emph{\\mdseries ${serializeInlineToTex(title)}}` : '';
  switch (style.exerciseHeadingStyle) {
    case 'underline':
      return `\\vspace{0.85em}\n\\noindent{\\large\\bfseries\\textcolor{accent}{\\underline{${lbl}}${ttl}}}\\\\[0.3em]`;
    case 'boxed':
      return `\\vspace{0.85em}\n\\noindent\\fcolorbox{accent}{white}{\\strut\\hspace{0.4em}{\\large\\bfseries\\textcolor{accent}{${lbl}}${ttl}}\\hspace{0.4em}}\\\\[0.3em]`;
    case 'rule-below':
      return `\\vspace{0.85em}\n\\noindent{\\large\\bfseries\\textcolor{accent}{${lbl}}${ttl}}\\\\[-0.2em]\n\\textcolor{accent}{\\rule{\\linewidth}{0.6pt}}\\\\[0.3em]`;
    case 'bold':
      return `\\vspace{0.85em}\n\\noindent{\\large\\bfseries\\textcolor{accent}{${lbl}}${ttl}}\\\\[0.3em]`;
  }
}

function renderBlockToTex(block: DocumentBlock, style: StyleProfile): string {
  switch (block.type) {
    case 'logo': {
      const safeId = block.assetId.replace(/[^a-zA-Z0-9_-]/g, '_');
      return `% En-tête / logo extrait depuis la photo originale\n\\begin{center}\n\\includegraphics[width=0.62\\linewidth]{assets/${safeId}.png}\n\\end{center}\\vspace{0.6em}`;
    }
    case 'footerBlock': {
      const left = serializeInlineToTex(block.left);
      const right = serializeInlineToTex(block.right);
      return `\\vfill\n\\noindent ${left} \\hfill ${right}`;
    }
    case 'headerBlock': {
      const leftLines = block.left.map((l) => serializeInlineToTex(l)).join(' \\\\ ');
      const rightLines = block.right.map((l) => serializeInlineToTex(l)).join(' \\\\ ');
      const leftPart = leftLines ? `\\begin{tabular}[t]{@{}c@{}}${leftLines}\\end{tabular}` : '';
      const rightPart = rightLines ? `\\begin{tabular}[t]{@{}r@{}}${rightLines}\\end{tabular}` : '';
      return `\\noindent${leftPart}\\hfill${rightPart}\\par\\vspace{1.6em}`;
    }
    case 'title': {
      const env = style.titleAlignment === 'center' ? 'center' : 'flushleft';
      const rule = style.titleRule ? '\n\\vspace{0.3em}\\noindent\\textcolor{accent}{\\rule{\\linewidth}{0.8pt}}\n' : '';
      return `\\begin{${env}}\n{\\LARGE\\bfseries\\textcolor{accent}{${serializeInlineToTex(block.content)}}}\n\\end{${env}}${rule}`;
    }
    case 'subtitle': {
      const env = style.titleAlignment === 'center' ? 'center' : 'flushleft';
      return `\\begin{${env}}\n{\\large ${serializeInlineToTex(block.content)}}\n\\end{${env}}`;
    }
    case 'meta': {
      const env = style.titleAlignment === 'center' ? 'center' : 'flushleft';
      return `\\begin{${env}}\n{\\small\\color{gray} ${serializeInlineToTex(block.content)}}\n\\end{${env}}`;
    }
    case 'exercise':
      return renderExerciseTex(block.label, block.title, style);
    case 'heading': {
      if (block.level === 1) return `\\section*{${serializeInlineToTex(block.content)}}`;
      if (block.level === 2) return `\\subsection*{${serializeInlineToTex(block.content)}}`;
      return `\\subsubsection*{${serializeInlineToTex(block.content)}}`;
    }
    case 'question': {
      const label = escapeLatexText(formatQuestionLabel(block.label, style));
      return `\\noindent\\textbf{${label}}~${serializeInlineToTex(block.content)}\\\\[0.35em]`;
    }
    case 'subquestion': {
      const label = escapeLatexText(formatSubquestionLabel(block.label, style));
      return `\\noindent\\hspace*{1.4em}\\textbf{${label}}~${serializeInlineToTex(block.content)}\\\\[0.25em]`;
    }
    case 'paragraph':
      return `${serializeInlineToTex(block.content)}\n`;
    case 'displayMath': {
      const hasEnv = /^\\begin\{(align\*?|equation\*?|gather\*?|multline\*?)\}/.test(block.latex.trim());
      if (hasEnv) {
        return block.latex.trim();
      }
      const tag = block.tag ? ` \\tag{${block.tag}}` : '';
      return `\\[\n${block.latex.trim()}${tag}\n\\]`;
    }
    case 'list': {
      const env = block.ordered ? 'enumerate' : 'itemize';
      const items = block.items.map((it) => `  \\item ${serializeInlineToTex(it)}`).join('\n');
      return `\\begin{${env}}\n${items}\n\\end{${env}}`;
    }
    case 'table': {
      const colSpecParts: string[] = [];
      for (let c = 0; c < block.alignments.length; c += 1) {
        if (block.verticalBorders[c]) colSpecParts.push('|');
        colSpecParts.push(block.alignments[c]);
      }
      if (block.verticalBorders[block.alignments.length]) colSpecParts.push('|');
      const colSpec = colSpecParts.join('');

      const bodyLines: string[] = [];
      if (block.horizontalBorders[0]) bodyLines.push('\\hline');
      block.rows.forEach((row, rIdx) => {
        const serializedRow = row.map((cell) => serializeInlineToTex(cell)).join(' & ');
        bodyLines.push(`${serializedRow} \\\\`);
        if (block.horizontalBorders[rIdx + 1]) bodyLines.push('\\hline');
      });

      const tableTex = `\\begin{center}\n\\begin{tabular}{${colSpec}}\n${bodyLines.join('\n')}\n\\end{tabular}\n\\end{center}`;
      if (block.caption) {
        return `${tableTex}\n\\begin{center}{\\small\\emph{${serializeInlineToTex(block.caption)}}}\\end{center}`;
      }
      return tableTex;
    }
    case 'figure': {
      const titleLabel = block.caption ? serializeInlineToTex(block.caption) : 'Figure';
      const desc = serializeInlineToTex(block.description);
      if (block.assetId) {
        const safeId = block.assetId.replace(/[^a-zA-Z0-9_-]/g, '_');
        const width = block.align === 'right' ? '0.38\\linewidth' : '0.58\\linewidth';
        const capLine = block.caption ? `\n\\\\[0.35em]{\\small ${titleLabel}}` : '';
        return `% Figure extraite depuis la photo originale : ${desc}\n\\begin{center}\n\\includegraphics[width=${width}]{assets/${safeId}.png}${capLine}\n\\end{center}`;
      }
      return `\\begin{center}\n\\fbox{\\parbox{0.86\\linewidth}{\\centering\\vspace{0.8em}\\textbf{${titleLabel}}\\\\[0.35em]{\\small\\emph{${desc}}}\\vspace{0.8em}}}\n\\end{center}`;
    }
    case 'callout':
      return `\\begin{quote}\n\\noindent\\textbf{${serializeInlineToTex(block.label)}.}~${serializeInlineToTex(block.content)}\n\\end{quote}`;
    case 'divider':
      return '\\vspace{0.5em}\\noindent\\rule{\\linewidth}{0.4pt}\\vspace{0.5em}';
    case 'pageBreak':
      return '\\newpage';
  }
}

export function exportToLatex(source: string, style: StyleProfile, title?: string): string {
  const blocks = parseDocumentSource(source);
  const accentHex = style.accentColor.replace('#', '').toUpperCase() || '141414';
  const fontSize = [10, 11, 12].reduce((prev, curr) =>
    Math.abs(curr - style.fontSizePt) < Math.abs(prev - style.fontSizePt) ? curr : prev
  );

  const fontSetup =
    style.fontFamily === 'sans'
      ? '\\usepackage{helvet}\n\\renewcommand{\\familydefault}{\\sfdefault}'
      : '\\usepackage{lmodern}';

  const pageStyle = style.showPageNumbers ? '\\pagestyle{plain}' : '\\pagestyle{empty}';
  const columnsOpt = style.columns === 2 ? ',twocolumn' : '';
  const fleqnOpt = style.displayMathAlignment === 'left-indent' ? ',fleqn' : '';

  const needsGraphicx = blocks.some(
    (b) => b.type === 'logo' || (b.type === 'figure' && Boolean(b.assetId))
  );
  const graphicxPkg = needsGraphicx ? '\n\\usepackage{graphicx}' : '';

  const preamble = `\\documentclass[${fontSize}pt,a4paper${columnsOpt}${fleqnOpt}]{article}
\\usepackage[utf8]{inputenc}
\\usepackage[T1]{fontenc}
\\usepackage[french]{babel}
\\usepackage{amsmath,amssymb,amsthm,mathtools}
\\usepackage{geometry}
\\usepackage{xcolor}
\\usepackage{ulem}
\\normalem
\\usepackage{setspace}
\\usepackage{enumitem}${graphicxPkg}
${fontSetup}

\\geometry{
  a4paper,
  top=${style.marginsMm.top}mm,
  right=${style.marginsMm.right}mm,
  bottom=${style.marginsMm.bottom}mm,
  left=${style.marginsMm.left}mm
}

\\definecolor{accent}{HTML}{${accentHex}}
\\definecolor{illisible}{HTML}{8B2635}

\\setstretch{${(style.lineHeight / 1.2).toFixed(2)}}
\\setlength{\\parindent}{0pt}
\\setlength{\\parskip}{0.45em}
${pageStyle}

% Exported by FolioMath${title ? ` — ${title.replace(/[\r\n]/g, ' ')}` : ''}
\\begin{document}
`;

  const body = blocks.map((b) => renderBlockToTex(b, style)).join('\n\n');

  return `${preamble}\n${body}\n\n\\end{document}\n`;
}
