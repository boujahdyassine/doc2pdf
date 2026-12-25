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
        case 'code':
          return `\\texttt{${escapeLatexText(seg.value)}}`;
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
  const ttl = title ? ` ${serializeInlineToTex(title)}` : '';
  switch (style.exerciseHeadingStyle) {
    case 'underline':
      return `\\vspace{0.6em}\n\\noindent{\\large\\bfseries\\textcolor{accent}{\\underline{${lbl}}${ttl}}}\\\\[0.25em]`;
    case 'boxed':
      return `\\vspace{0.6em}\n\\noindent\\fcolorbox{accent}{white}{\\strut\\hspace{0.4em}{\\large\\bfseries\\textcolor{accent}{${lbl}}${ttl}}\\hspace{0.4em}}\\\\[0.25em]`;
    case 'rule-below':
      return `\\vspace{0.6em}\n\\noindent{\\large\\bfseries\\textcolor{accent}{${lbl}}${ttl}}\\\\[-0.2em]\n\\textcolor{accent}{\\rule{\\linewidth}{0.6pt}}\\\\[0.25em]`;
    case 'bold':
      return `\\vspace{0.6em}\n\\noindent{\\large\\bfseries\\textcolor{accent}{${lbl}}${ttl}}\\\\[0.25em]`;
  }
}

function renderBlockToTex(
  block: DocumentBlock,
  style: StyleProfile,
  useStyleOverride = false
): string {
  switch (block.type) {
    case 'pageBorder':
      return `% Page border (${block.style}) — rendered via fancybox/tikz in full LaTeX build`;
    case 'logo': {
      const safeId = block.assetId.replace(/[^a-zA-Z0-9_-]/g, '_');
      const alignEnv =
        block.align === 'left' ? 'flushleft' : block.align === 'right' ? 'flushright' : 'center';
      return `% En-tête / logo extrait depuis la photo originale\n\\begin{${alignEnv}}\n\\includegraphics[width=0.58\\linewidth]{assets/${safeId}.png}\n\\end{${alignEnv}}\\vspace{0.4em}`;
    }
    case 'footerBlock': {
      const left = serializeInlineToTex(block.left);
      const right = serializeInlineToTex(block.right);
      const rule =
        block.rule === 'double'
          ? '\\hrule height 0.5pt\\vspace{1.2pt}\\hrule height 0.5pt\\vspace{0.3em}\n'
          : block.rule === 'single'
            ? '\\hrule height 0.5pt\\vspace{0.3em}\n'
            : '';
      return `\\vfill\n${rule}\\noindent ${left} \\hfill ${right}`;
    }
    case 'headerBlock': {
      const leftLines = block.left.map((l) => serializeInlineToTex(l)).join(' \\\\ ');
      const rightLines = block.right.map((l) => serializeInlineToTex(l)).join(' \\\\ ');
      const leftLogo = block.leftLogoAssetId
        ? `\\includegraphics[width=0.38\\linewidth]{assets/${block.leftLogoAssetId.replace(/[^a-zA-Z0-9_-]/g, '_')}.png}`
        : '';
      const rightLogo = block.rightLogoAssetId
        ? `\\includegraphics[width=0.38\\linewidth]{assets/${block.rightLogoAssetId.replace(/[^a-zA-Z0-9_-]/g, '_')}.png}`
        : '';
      let leftInner = leftLogo
        ? leftLines
          ? `${leftLogo}\\\\[2pt]${leftLines}`
          : leftLogo
        : leftLines
          ? `\\begin{tabular}[t]{@{}l@{}}${leftLines}\\end{tabular}`
          : '';
      if (block.leftBox && block.leftBox !== 'none' && leftInner) {
        leftInner = `\\fbox{${leftInner}}`;
      }
      let rightInner = rightLogo
        ? rightLines
          ? `${rightLogo}\\\\[2pt]${rightLines}`
          : rightLogo
        : rightLines
          ? `\\begin{tabular}[t]{@{}r@{}}${rightLines}\\end{tabular}`
          : '';
      if (block.rightBox && block.rightBox !== 'none' && rightInner) {
        rightInner = `\\fbox{${rightInner}}`;
      }
      return `\\noindent${leftInner}\\hfill${rightInner}\\par\\vspace{1.1em}`;
    }
    case 'title': {
      const env = style.titleAlignment === 'center' ? 'center' : 'flushleft';
      const rule = style.titleRule
        ? '\n\\vspace{0.25em}\\noindent\\textcolor{accent}{\\rule{\\linewidth}{0.8pt}}\n'
        : '';
      return `\\begin{${env}}\n{\\Large ${serializeInlineToTex(block.content)}}\n\\end{${env}}${rule}`;
    }
    case 'subtitle': {
      const env = style.titleAlignment === 'center' ? 'center' : 'flushleft';
      return `\\begin{${env}}\n{\\large ${serializeInlineToTex(block.content)}}\n\\end{${env}}`;
    }
    case 'meta': {
      const env = style.titleAlignment === 'center' ? 'center' : 'flushleft';
      return `\\begin{${env}}\n{\\small ${serializeInlineToTex(block.content)}}\n\\end{${env}}`;
    }
    case 'exercise':
      return renderExerciseTex(block.label, block.title, style);
    case 'heading': {
      if (block.level === 1) return `\\section*{${serializeInlineToTex(block.content)}}`;
      if (block.level === 2) return `\\subsection*{${serializeInlineToTex(block.content)}}`;
      return `\\subsubsection*{${serializeInlineToTex(block.content)}}`;
    }
    case 'question': {
      const label = escapeLatexText(
        formatQuestionLabel(block.label, style, block.rawPrefix, useStyleOverride)
      );
      return `\\noindent\\textbf{${label}}~${serializeInlineToTex(block.content)}\\\\[0.25em]`;
    }
    case 'subquestion': {
      const label = escapeLatexText(
        formatSubquestionLabel(block.label, style, block.rawPrefix, useStyleOverride)
      );
      return `\\noindent\\hspace*{1.2em}\\textbf{${label}}~${serializeInlineToTex(block.content)}\\\\[0.2em]`;
    }
    case 'checkboxItem':
      return `\\noindent\\hspace*{0.8em}$\\square$~${serializeInlineToTex(block.content)}\\\\[0.15em]`;
    case 'choiceGrid': {
      const colSpec = 'l'.repeat(Math.max(1, block.cols));
      const rows: string[] = [];
      for (let i = 0; i < block.items.length; i += block.cols) {
        const slice = block.items.slice(i, i + block.cols);
        while (slice.length < block.cols) slice.push('');
        rows.push(
          slice
            .map((it) => (it ? `${block.checkbox ? '$\\square$~' : ''}${serializeInlineToTex(it)}` : ''))
            .join(' & ')
        );
      }
      return `\\noindent\\hspace*{0.6em}\\begin{tabular}{@{}${colSpec}@{}}\n${rows.join(' \\\\\n')}\n\\end{tabular}\\\\[0.2em]`;
    }
    case 'dottedLines':
      return Array.from({ length: block.count }, () => '\\noindent\\dotfill\\\\[0.45em]').join('\n');
    case 'columns': {
      const ruleSetup = block.rule ? '\\setlength{\\columnseprule}{0.5pt}\n' : '';
      const colsBody = block.columns
        .map((colBlocks) => colBlocks.map((b) => renderBlockToTex(b, style, useStyleOverride)).join('\n\n'))
        .join('\n\\columnbreak\n');
      return `${ruleSetup}\\begin{multicols}{${block.count}}\n${colsBody}\n\\end{multicols}`;
    }
    case 'paragraph':
      return `${serializeInlineToTex(block.content)}\n`;
    case 'displayMath': {
      const hasEnv = /^\\begin\{(align\*?|equation\*?|gather\*?|multline\*?)\}/.test(
        block.latex.trim()
      );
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
      const titleLabel = block.caption ? serializeInlineToTex(block.caption) : '';
      const desc = serializeInlineToTex(block.description);
      if (block.assetId) {
        const safeId = block.assetId.replace(/[^a-zA-Z0-9_-]/g, '_');
        const width = block.align === 'right' ? '0.36\\linewidth' : '0.56\\linewidth';
        const capLine = titleLabel ? `\n\\\\[0.3em]{\\small ${titleLabel}}` : '';
        return `% Figure extraite depuis la photo originale : ${desc}\n\\begin{center}\n\\includegraphics[width=${width}]{assets/${safeId}.png}${capLine}\n\\end{center}`;
      }
      return `\\begin{center}\n\\fbox{\\parbox{0.86\\linewidth}{\\centering\\vspace{0.7em}${titleLabel ? `\\textbf{${titleLabel}}\\\\[0.3em]` : ''}{\\small\\emph{${desc}}}\\vspace{0.7em}}}\n\\end{center}`;
    }
    case 'codeBlock':
      return `\\begin{verbatim}\n${block.code}\n\\end{verbatim}`;
    case 'callout':
      return `\\begin{quote}\n\\noindent\\textbf{${serializeInlineToTex(block.label)}.}~${serializeInlineToTex(block.content)}\n\\end{quote}`;
    case 'divider':
      return '\\vspace{0.4em}\\noindent\\rule{\\linewidth}{0.4pt}\\vspace{0.4em}';
    case 'pageBreak':
      return '\\newpage';
  }
}

export function exportToLatex(
  source: string,
  style: StyleProfile,
  title?: string,
  useStyleOverride = false
): string {
  const blocks = parseDocumentSource(source);
  const effAccent = useStyleOverride ? style.accentColor : '#141414';
  const effFontSizePt = useStyleOverride ? style.fontSizePt : 10.5;
  const effLineHeight = useStyleOverride ? style.lineHeight : 1.32;
  const effMargins = useStyleOverride
    ? style.marginsMm
    : { top: 12, right: 12, bottom: 13, left: 12 };
  const effFontFamily = useStyleOverride ? style.fontFamily : 'serif';
  const effShowPageNumbers = useStyleOverride ? style.showPageNumbers : false;
  const effMathAlign = useStyleOverride ? style.displayMathAlignment : 'center';

  const accentHex = effAccent.replace('#', '').toUpperCase() || '141414';
  const fontSize = [10, 11, 12].reduce((prev, curr) =>
    Math.abs(curr - effFontSizePt) < Math.abs(prev - effFontSizePt) ? curr : prev
  );

  const fontSetup =
    effFontFamily === 'sans'
      ? '\\usepackage{helvet}\n\\renewcommand{\\familydefault}{\\sfdefault}'
      : '\\usepackage{lmodern}';

  const pageStyle = effShowPageNumbers ? '\\pagestyle{plain}' : '\\pagestyle{empty}';
  const columnsOpt = style.columns === 2 && useStyleOverride ? ',twocolumn' : '';
  const fleqnOpt = effMathAlign === 'left-indent' ? ',fleqn' : '';

  const needsGraphicx = blocks.some(
    (b) =>
      b.type === 'logo' ||
      (b.type === 'headerBlock' && Boolean(b.leftLogoAssetId || b.rightLogoAssetId)) ||
      (b.type === 'figure' && Boolean(b.assetId))
  );
  const needsMulticol = blocks.some((b) => b.type === 'columns');
  const extraPkgs = [
    needsGraphicx ? '\\usepackage{graphicx}' : '',
    needsMulticol ? '\\usepackage{multicol}' : '',
  ]
    .filter(Boolean)
    .join('\n');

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
\\usepackage{enumitem}${extraPkgs ? `\n${extraPkgs}` : ''}
${fontSetup}

\\geometry{
  a4paper,
  top=${effMargins.top}mm,
  right=${effMargins.right}mm,
  bottom=${effMargins.bottom}mm,
  left=${effMargins.left}mm
}

\\definecolor{accent}{HTML}{${accentHex}}
\\definecolor{illisible}{HTML}{8B2635}

\\setstretch{${(effLineHeight / 1.2).toFixed(2)}}
\\setlength{\\parindent}{0pt}
\\setlength{\\parskip}{0.35em}
${pageStyle}

% Exported by FolioMath${title ? ` — ${title.replace(/[\r\n]/g, ' ')}` : ''}
\\begin{document}
`;

  const body = blocks.map((b) => renderBlockToTex(b, style, useStyleOverride)).join('\n\n');

  return `${preamble}\n${body}\n\n\\end{document}\n`;
}
