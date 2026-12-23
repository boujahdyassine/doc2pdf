import type {
  DocumentBlock,
  InlineSegment,
  PageSource,
  TableColAlign,
  TypoWarning,
} from './documentModel';

let idCounter = 0;
function nextId(prefix = 'blk'): string {
  idCounter += 1;
  return `${prefix}_${idCounter}`;
}

export function resetBlockIdCounter(): void {
  idCounter = 0;
}

/**
 * Splits an inline prose string into typed segments:
 * plain text, $inline math$, **bold**, \textbf{...}, *italic*, \emph{...},
 * \underline{...}, and [illisible] markers.
 */
export function parseInlineSegments(input: string): InlineSegment[] {
  const segments: InlineSegment[] = [];
  let i = 0;
  let buffer = '';

  const flushText = () => {
    if (buffer.length > 0) {
      segments.push({ type: 'text', value: buffer });
      buffer = '';
    }
  };

  while (i < input.length) {
    // Escaped dollar sign
    if (input[i] === '\\' && input[i + 1] === '$') {
      buffer += '$';
      i += 2;
      continue;
    }

    // Inline math: \( ... \)
    if (input[i] === '\\' && input[i + 1] === '(') {
      const end = input.indexOf('\\)', i + 2);
      if (end !== -1) {
        flushText();
        segments.push({ type: 'math', value: input.slice(i + 2, end).trim() });
        i = end + 2;
        continue;
      }
    }

    // Inline math: $ ... $
    if (input[i] === '$' && input[i + 1] !== '$') {
      let j = i + 1;
      let found = -1;
      while (j < input.length) {
        if (input[j] === '\\' && input[j + 1] === '$') {
          j += 2;
          continue;
        }
        if (input[j] === '$') {
          found = j;
          break;
        }
        j += 1;
      }
      if (found !== -1) {
        flushText();
        const expr = input.slice(i + 1, found).trim();
        if (expr.length > 0) {
          segments.push({ type: 'math', value: expr });
        }
        i = found + 1;
        continue;
      }
    }

    // [illisible] marker (case-insensitive)
    if (input[i] === '[') {
      const match = input.slice(i).match(/^\[(illisible|illegible)\]/i);
      if (match) {
        flushText();
        segments.push({ type: 'illisible', value: match[0] });
        i += match[0].length;
        continue;
      }
    }

    // \textbf{...}, \emph{...}, \textit{...}, \underline{...}
    if (input[i] === '\\') {
      const cmdMatch = input
        .slice(i)
        .match(/^\\(textbf|emph|textit|underline)\{/);
      if (cmdMatch) {
        const cmd = cmdMatch[1];
        const openIdx = i + cmdMatch[0].length - 1;
        const closeIdx = findMatchingBrace(input, openIdx);
        if (closeIdx !== -1) {
          flushText();
          const inner = input.slice(openIdx + 1, closeIdx);
          const type: InlineSegment['type'] =
            cmd === 'textbf'
              ? 'bold'
              : cmd === 'underline'
                ? 'underline'
                : 'italic';
          segments.push({ type, value: inner });
          i = closeIdx + 1;
          continue;
        }
      }
    }

    // Markdown **bold**
    if (input[i] === '*' && input[i + 1] === '*') {
      const end = input.indexOf('**', i + 2);
      if (end !== -1 && end > i + 2) {
        flushText();
        segments.push({ type: 'bold', value: input.slice(i + 2, end) });
        i = end + 2;
        continue;
      }
    }

    // Markdown *italic* (only when not preceded by space-only ambiguity)
    if (input[i] === '*' && input[i + 1] !== ' ' && input[i + 1] !== '*') {
      const end = input.indexOf('*', i + 1);
      if (end !== -1 && end > i + 1 && input[end - 1] !== ' ') {
        flushText();
        segments.push({ type: 'italic', value: input.slice(i + 1, end) });
        i = end + 1;
        continue;
      }
    }

    buffer += input[i];
    i += 1;
  }

  flushText();
  return segments;
}

export function findMatchingBrace(text: string, openIndex: number): number {
  let depth = 0;
  for (let i = openIndex; i < text.length; i += 1) {
    if (text[i] === '\\') {
      i += 1;
      continue;
    }
    if (text[i] === '{') depth += 1;
    else if (text[i] === '}') {
      depth -= 1;
      if (depth === 0) return i;
    }
  }
  return -1;
}

/**
 * Extracts optional \tag{...} inside a display math expression.
 */
function extractTag(latex: string): { latex: string; tag?: string } {
  const tagMatch = latex.match(/\\tag\{([^{}]+)\}/);
  if (!tagMatch) return { latex: latex.trim() };
  return {
    latex: latex.replace(tagMatch[0], '').trim(),
    tag: tagMatch[1].trim(),
  };
}

/**
 * Parses a LaTeX tabular column specification like "l|ccccc" or "|c|c|c|"
 * into per-column alignments and boundary vertical border flags.
 */
function parseTabularColSpec(spec: string): {
  alignments: TableColAlign[];
  verticalBorders: boolean[];
} {
  const alignments: TableColAlign[] = [];
  const verticalBorders: boolean[] = [false];
  const expanded = spec.replace(/\*\{(\d+)\}\{([^{}]+)\}/g, (_, count, inner) =>
    String(inner).repeat(Math.min(40, Math.max(0, Number(count) || 0)))
  );
  const cleaned = expanded
    .replace(/p\{[^{}]*\}/g, 'l')
    .replace(/m\{[^{}]*\}/g, 'l')
    .replace(/b\{[^{}]*\}/g, 'l');

  for (let i = 0; i < cleaned.length; i += 1) {
    const ch = cleaned[i];
    if (ch === '|') {
      verticalBorders[verticalBorders.length - 1] = true;
    } else if (ch === 'l' || ch === 'c' || ch === 'r') {
      alignments.push(ch);
      verticalBorders.push(false);
    }
  }

  return { alignments, verticalBorders };
}

/**
 * Splits a LaTeX table row by unescaped '&' outside braces and nested math/environments.
 */
function splitTableRowCells(row: string): string[] {
  const cells: string[] = [];
  let cur = '';
  let braceDepth = 0;
  let inMath = false;

  for (let i = 0; i < row.length; i += 1) {
    const ch = row[i];
    if (ch === '\\' && i + 1 < row.length) {
      cur += ch + row[i + 1];
      i += 1;
      continue;
    }
    if (ch === '$') {
      inMath = !inMath;
      cur += ch;
      continue;
    }
    if (ch === '{') braceDepth += 1;
    else if (ch === '}' && braceDepth > 0) braceDepth -= 1;

    if (ch === '&' && braceDepth === 0 && !inMath) {
      cells.push(cur.trim());
      cur = '';
    } else {
      cur += ch;
    }
  }
  cells.push(cur.trim());
  return cells;
}

/**
 * Parses a LaTeX \begin{tabular}{spec} ... \end{tabular} body into a table DocumentBlock.
 */
function parseLatexTabular(
  colSpecRaw: string,
  bodyRaw: string,
  caption?: string
): Extract<DocumentBlock, { type: 'table' }> | null {
  const spec = parseTabularColSpec(colSpecRaw);
  const rows: string[][] = [];
  const horizontalBorders: boolean[] = [false];

  // Tokenize by \\ (outside braces) while keeping rule tokens inline
  const normalizedBody = bodyRaw
    .replace(/\\(hline|toprule|midrule|bottomrule|hline\s*\\hline)\b/g, ' __HLINE__ ')
    .replace(/\\cline\{[^{}]*\}/g, ' __HLINE__ ');

  // Split into row chunks separated by \\ outside braces
  const chunks: string[] = [];
  let cur = '';
  let braceDepth = 0;
  for (let i = 0; i < normalizedBody.length; i += 1) {
    const ch = normalizedBody[i];
    if (ch === '{') braceDepth += 1;
    else if (ch === '}' && braceDepth > 0) braceDepth -= 1;

    if (ch === '\\' && normalizedBody[i + 1] === '\\' && braceDepth === 0) {
      chunks.push(cur);
      cur = '';
      i += 1;
      // skip optional row spacing like [4pt] (never eat math intervals like [0, 20[)
      if (normalizedBody[i + 1] === '[') {
        const endBr = normalizedBody.indexOf(']', i + 1);
        if (endBr !== -1) {
          const maybeLen = normalizedBody.slice(i + 2, endBr).trim();
          if (/^-?\d+(?:\.\d+)?(?:pt|em|ex|mm|cm|px)$/.test(maybeLen)) {
            i = endBr;
          }
        }
      }
      continue;
    }
    cur += ch;
  }
  if (cur.trim()) chunks.push(cur);

  for (const chunk of chunks) {
    let working = chunk.trim();
    if (!working) continue;

    // Leading horizontal rules apply to the boundary before this row
    while (working.startsWith('__HLINE__')) {
      horizontalBorders[horizontalBorders.length - 1] = true;
      working = working.slice('__HLINE__'.length).trim();
    }

    // Trailing horizontal rules (if no cells left, just mark boundary)
    let hasTrailingRule = false;
    while (working.endsWith('__HLINE__')) {
      hasTrailingRule = true;
      working = working.slice(0, -'__HLINE__'.length).trim();
    }

    // Remove stray inline __HLINE__ markers inside a cell chunk
    working = working.replace(/__HLINE__/g, '').trim();

    if (!working) {
      if (hasTrailingRule) {
        horizontalBorders[horizontalBorders.length - 1] = true;
      }
      continue;
    }

    const cells = splitTableRowCells(working).map((c) => c.trim());
    rows.push(cells);
    horizontalBorders.push(hasTrailingRule);
  }

  if (rows.length === 0) return null;

  const colCount = Math.max(
    spec.alignments.length,
    ...rows.map((r) => r.length),
    1
  );

  const alignments: TableColAlign[] = Array.from({ length: colCount }, (_, i) =>
    spec.alignments[i] || 'c'
  );
  const verticalBorders: boolean[] = Array.from({ length: colCount + 1 }, (_, i) =>
    spec.verticalBorders[i] || false
  );
  const normalizedRows = rows.map((r) =>
    Array.from({ length: colCount }, (_, i) => r[i] ?? '')
  );

  // If no explicit \hline at all, default to clean booktabs top/header/bottom borders
  const hasAnyRule = horizontalBorders.some(Boolean);
  if (!hasAnyRule) {
    horizontalBorders[0] = true;
    if (normalizedRows.length >= 2) horizontalBorders[1] = true;
    horizontalBorders[horizontalBorders.length - 1] = true;
  }

  return {
    id: nextId('tbl'),
    type: 'table',
    alignments,
    verticalBorders,
    rows: normalizedRows,
    horizontalBorders,
    caption,
  };
}

/**
 * Parses Markdown pipe tables:
 * | A | B |
 * | :--- | :---: |
 * | 1 | 2 |
 */
function parseMarkdownTable(tableLines: string[]): Extract<DocumentBlock, { type: 'table' }> | null {
  const splitPipe = (line: string): string[] => {
    const trimmed = line.trim().replace(/^\|/, '').replace(/\|$/, '');
    return trimmed.split('|').map((c) => c.trim());
  };
  if (tableLines.length < 2) return null;

  const isSeparator = (line: string): boolean => {
    const cells = splitPipe(line);
    return cells.length > 0 && cells.every((c) => /^:?-{2,}:?$/.test(c));
  };

  let sepIdx = -1;
  if (isSeparator(tableLines[1])) sepIdx = 1;

  const headerHasOuterPipes = tableLines[0].trim().startsWith('|');
  const alignmentsRaw: TableColAlign[] = [];
  const dataLines: string[] = [];

  if (sepIdx === 1) {
    const sepCells = splitPipe(tableLines[1]);
    for (const sc of sepCells) {
      if (sc.startsWith(':') && sc.endsWith(':')) alignmentsRaw.push('c');
      else if (sc.endsWith(':')) alignmentsRaw.push('r');
      else alignmentsRaw.push('l');
    }
    dataLines.push(tableLines[0], ...tableLines.slice(2));
  } else {
    dataLines.push(...tableLines);
  }

  const rows = dataLines.map(splitPipe).filter((r) => r.some((c) => c.length > 0));
  if (rows.length === 0) return null;

  const colCount = Math.max(...rows.map((r) => r.length), alignmentsRaw.length, 1);
  const alignments: TableColAlign[] = Array.from({ length: colCount }, (_, i) => alignmentsRaw[i] || 'c');
  const normalizedRows = rows.map((r) => Array.from({ length: colCount }, (_, i) => r[i] ?? ''));
  const verticalBorders = Array.from({ length: colCount + 1 }, (_, i) =>
    headerHasOuterPipes || (i > 0 && i < colCount)
  );
  const horizontalBorders = Array.from({ length: normalizedRows.length + 1 }, (_, i) =>
    i === 0 || i === 1 || i === normalizedRows.length
  );

  return {
    id: nextId('tbl'),
    type: 'table',
    alignments,
    verticalBorders,
    rows: normalizedRows,
    horizontalBorders,
  };
}

/**
 * Parses clean LaTeX-flavored document source into structured DocumentBlock[] AST.
 * Designed so users can edit text and math comfortably without boilerplate.
 */
export function parseDocumentSource(source: string): DocumentBlock[] {
  resetBlockIdCounter();
  const normalized = source.replace(/\r\n/g, '\n').trim();
  if (!normalized) return [];

  const blocks: DocumentBlock[] = [];
  const lines = normalized.split('\n');
  let i = 0;

  let pendingParagraph: string[] = [];
  const flushParagraph = () => {
    const text = pendingParagraph.join(' ').trim();
    if (text.length > 0) {
      blocks.push({ id: nextId('p'), type: 'paragraph', content: text });
    }
    pendingParagraph = [];
  };

  while (i < lines.length) {
    const rawLine = lines[i];
    const line = rawLine.trim();

    // Blank line ends paragraph
    if (line.length === 0) {
      flushParagraph();
      i += 1;
      continue;
    }

    // Comment line (ignore % page markers except special % --- page ---)
    if (line.startsWith('%')) {
      flushParagraph();
      i += 1;
      continue;
    }

    // Explicit page break
    if (line === '\\newpage' || line === '\\pagebreak') {
      flushParagraph();
      blocks.push({ id: nextId('pb'), type: 'pageBreak' });
      i += 1;
      continue;
    }

    // Horizontal rule / divider
    if (line === '---' || line === '\\hrule') {
      flushParagraph();
      blocks.push({ id: nextId('div'), type: 'divider' });
      i += 1;
      continue;
    }

    // University logo / top header banner crop: \logo{assetId} or \logo{assetId}{alt text}
    if (line.startsWith('\\logo{')) {
      flushParagraph();
      const open1 = line.indexOf('{');
      const close1 = findMatchingBrace(line, open1);
      const assetId = close1 !== -1 ? line.slice(open1 + 1, close1).trim() : line.slice(open1 + 1).trim();
      let alt: string | undefined;
      if (close1 !== -1 && line[close1 + 1] === '{') {
        const close2 = findMatchingBrace(line, close1 + 1);
        if (close2 !== -1) {
          alt = line.slice(close1 + 2, close2).trim() || undefined;
        }
      }
      if (assetId) {
        blocks.push({ id: nextId('logo'), type: 'logo', assetId, alt });
      }
      i += 1;
      continue;
    }

    // Bottom footer bar: \footer{Left text}{Right text}
    if (line.startsWith('\\footer{')) {
      flushParagraph();
      const open1 = line.indexOf('{');
      const close1 = findMatchingBrace(line, open1);
      const left = close1 !== -1 ? line.slice(open1 + 1, close1).trim() : line.slice(open1 + 1).trim();
      let right = '';
      if (close1 !== -1) {
        const afterFirst = line.slice(close1 + 1).trimStart();
        if (afterFirst.startsWith('{')) {
          const open2 = line.indexOf('{', close1 + 1);
          const close2 = findMatchingBrace(line, open2);
          right = close2 !== -1 ? line.slice(open2 + 1, close2).trim() : line.slice(open2 + 1).trim();
        } else if (i + 1 < lines.length && lines[i + 1].trim().startsWith('{')) {
          i += 1;
          const nextLine = lines[i].trim();
          const close2 = findMatchingBrace(nextLine, 0);
          right = close2 !== -1 ? nextLine.slice(1, close2).trim() : nextLine.slice(1).trim();
        }
      }
      if (left || right) {
        blocks.push({ id: nextId('ftr'), type: 'footerBlock', left, right });
      }
      i += 1;
      continue;
    }

    // Standalone "Left text \hfill Right text" -> clean footerBlock (never print literal \hfill!)
    if (/\\hfill\b/.test(line) && !line.startsWith('\\header')) {
      flushParagraph();
      const parts = line.split(/\s*\\hfill\s*/);
      const left = (parts[0] || '').trim();
      const right = parts.slice(1).join(' ').trim();
      if (left || right) {
        blocks.push({ id: nextId('ftr'), type: 'footerBlock', left, right });
      }
      i += 1;
      continue;
    }

    // Two-column institutional header: \header{Left 1 \\ Left 2}{Right 1 \\ Right 2}
    if (line.startsWith('\\header{')) {
      flushParagraph();
      const open1 = line.indexOf('{');
      const close1 = findMatchingBrace(line, open1);
      const leftRaw = close1 !== -1 ? line.slice(open1 + 1, close1).trim() : line.slice(open1 + 1).trim();
      let rightRaw = '';
      if (close1 !== -1) {
        const afterFirst = line.slice(close1 + 1).trimStart();
        if (afterFirst.startsWith('{')) {
          const open2 = line.indexOf('{', close1 + 1);
          const close2 = findMatchingBrace(line, open2);
          rightRaw = close2 !== -1 ? line.slice(open2 + 1, close2).trim() : line.slice(open2 + 1).trim();
        } else if (i + 1 < lines.length && lines[i + 1].trim().startsWith('{')) {
          // Handle second argument placed on the next line
          i += 1;
          const nextLine = lines[i].trim();
          const close2 = findMatchingBrace(nextLine, 0);
          rightRaw = close2 !== -1 ? nextLine.slice(1, close2).trim() : nextLine.slice(1).trim();
        }
      }
      const splitLines = (raw: string): string[] =>
        raw
          .split(/\s*\\\\\s*|\n+/)
          .map((s) => s.trim())
          .filter((s) => s.length > 0);
      const left = splitLines(leftRaw);
      const right = splitLines(rightRaw);
      if (left.length > 0 || right.length > 0) {
        blocks.push({ id: nextId('hdr'), type: 'headerBlock', left, right });
      }
      i += 1;
      continue;
    }

    // Separate \headerleft{...} / \headerright{...} lines (merge consecutive pair into one headerBlock)
    if (line.startsWith('\\headerleft{') || line.startsWith('\\headerright{')) {
      flushParagraph();
      const isLeft = line.startsWith('\\headerleft{');
      const open = line.indexOf('{');
      const close = findMatchingBrace(line, open);
      const raw = close !== -1 ? line.slice(open + 1, close).trim() : line.slice(open + 1).trim();
      const parts = raw
        .split(/\s*\\\\\s*|\n+/)
        .map((s) => s.trim())
        .filter((s) => s.length > 0);
      const prev = blocks[blocks.length - 1];
      if (prev && prev.type === 'headerBlock' && ((isLeft && prev.left.length === 0) || (!isLeft && prev.right.length === 0))) {
        if (isLeft) prev.left = parts;
        else prev.right = parts;
      } else {
        blocks.push({
          id: nextId('hdr'),
          type: 'headerBlock',
          left: isLeft ? parts : [],
          right: isLeft ? [] : parts,
        });
      }
      i += 1;
      continue;
    }

    // Title: \title{...} or # Title
    if (line.startsWith('\\title{')) {
      flushParagraph();
      const close = findMatchingBrace(line, line.indexOf('{'));
      const content = close !== -1 ? line.slice(7, close).trim() : line.slice(7).trim();
      blocks.push({ id: nextId('title'), type: 'title', content });
      i += 1;
      continue;
    }

    if (line.startsWith('# ') && !line.startsWith('## ')) {
      flushParagraph();
      blocks.push({ id: nextId('title'), type: 'title', content: line.slice(2).trim() });
      i += 1;
      continue;
    }

    // Subtitle / Meta
    if (line.startsWith('\\subtitle{')) {
      flushParagraph();
      const close = findMatchingBrace(line, line.indexOf('{'));
      const content = close !== -1 ? line.slice(10, close).trim() : line.slice(10).trim();
      blocks.push({ id: nextId('sub'), type: 'subtitle', content });
      i += 1;
      continue;
    }

    if (line.startsWith('\\meta{') || line.startsWith('\\date{')) {
      flushParagraph();
      const open = line.indexOf('{');
      const close = findMatchingBrace(line, open);
      const rawContent = close !== -1 ? line.slice(open + 1, close).trim() : line.slice(open + 1).trim();
      // Never print literal \\ or \hfill inside \meta
      const content = rawContent
        .replace(/\s*\\\\\s*/g, ' — ')
        .replace(/\s*\\hfill\s*/g, ' — ')
        .trim();
      if (content) {
        blocks.push({ id: nextId('meta'), type: 'meta', content });
      }
      i += 1;
      continue;
    }

    // Exercise heading: \exercice{Exercice 1}{Optional title} or ## Exercice ...
    if (line.startsWith('\\exercice{') || line.startsWith('\\exercise{')) {
      flushParagraph();
      const open1 = line.indexOf('{');
      const close1 = findMatchingBrace(line, open1);
      const label = close1 !== -1 ? line.slice(open1 + 1, close1).trim() : line.slice(open1 + 1).trim();
      let title: string | undefined;
      if (close1 !== -1 && line[close1 + 1] === '{') {
        const close2 = findMatchingBrace(line, close1 + 1);
        if (close2 !== -1) {
          title = line.slice(close1 + 2, close2).trim() || undefined;
        }
      }
      blocks.push({ id: nextId('ex'), type: 'exercise', label, title });
      i += 1;
      continue;
    }

    if (line.startsWith('## ')) {
      flushParagraph();
      const text = line.slice(3).trim();
      const exMatch = text.match(/^(Exercice\s+[\dA-Za-zIVX]+(?:\s*[:.\-–—]\s*)(.*)|Exercise\s+[\dA-Za-zIVX]+(?:\s*[:.\-–—]\s*)(.*))$/i);
      if (exMatch) {
        const parts = text.split(/\s*[:.\-–—]\s*/);
        const label = parts[0].trim();
        const title = parts.slice(1).join(' — ').trim() || undefined;
        blocks.push({ id: nextId('ex'), type: 'exercise', label, title });
      } else if (/^(Exercice|Exercise)\s+[\dA-Za-zIVX]+$/i.test(text)) {
        blocks.push({ id: nextId('ex'), type: 'exercise', label: text });
      } else {
        blocks.push({ id: nextId('h2'), type: 'heading', level: 2, content: text });
      }
      i += 1;
      continue;
    }

    if (line.startsWith('### ')) {
      flushParagraph();
      blocks.push({ id: nextId('h3'), type: 'heading', level: 3, content: line.slice(4).trim() });
      i += 1;
      continue;
    }

    // \section*{...} / \subsection*{...}
    if (line.startsWith('\\section*{') || line.startsWith('\\section{')) {
      flushParagraph();
      const open = line.indexOf('{');
      const close = findMatchingBrace(line, open);
      const content = close !== -1 ? line.slice(open + 1, close).trim() : line.slice(open + 1).trim();
      if (/^(Exercice|Exercise)\b/i.test(content)) {
        const sep = content.match(/^((?:Exercice|Exercise)\s+[\dA-Za-zIVX]+)\s*[:.\-–—]\s*(.+)$/i);
        if (sep) {
          blocks.push({ id: nextId('ex'), type: 'exercise', label: sep[1].trim(), title: sep[2].trim() });
        } else {
          blocks.push({ id: nextId('ex'), type: 'exercise', label: content });
        }
      } else {
        blocks.push({ id: nextId('h1'), type: 'heading', level: 1, content });
      }
      i += 1;
      continue;
    }

    if (line.startsWith('\\subsection*{') || line.startsWith('\\subsection{')) {
      flushParagraph();
      const open = line.indexOf('{');
      const close = findMatchingBrace(line, open);
      const content = close !== -1 ? line.slice(open + 1, close).trim() : line.slice(open + 1).trim();
      blocks.push({ id: nextId('h2'), type: 'heading', level: 2, content });
      i += 1;
      continue;
    }

    // Display math block: $$ ... $$ (single or multi-line)
    if (line.startsWith('$$')) {
      flushParagraph();
      const afterOpen = line.slice(2);
      const sameLineClose = afterOpen.indexOf('$$');
      if (sameLineClose !== -1) {
        const rawMath = afterOpen.slice(0, sameLineClose);
        const { latex, tag } = extractTag(rawMath);
        if (latex) {
          blocks.push({ id: nextId('math'), type: 'displayMath', latex, tag });
        }
        const rest = afterOpen.slice(sameLineClose + 2).trim();
        if (rest) pendingParagraph.push(rest);
        i += 1;
        continue;
      }

      const mathLines: string[] = afterOpen.length > 0 ? [afterOpen] : [];
      i += 1;
      while (i < lines.length) {
        const cur = lines[i];
        const closeIdx = cur.indexOf('$$');
        if (closeIdx !== -1) {
          if (cur.slice(0, closeIdx).trim()) {
            mathLines.push(cur.slice(0, closeIdx));
          }
          i += 1;
          break;
        }
        mathLines.push(cur);
        i += 1;
      }
      const { latex, tag } = extractTag(mathLines.join('\n'));
      if (latex) {
        blocks.push({ id: nextId('math'), type: 'displayMath', latex, tag });
      }
      continue;
    }

    // Display math block: \[ ... \]
    if (line.startsWith('\\[')) {
      flushParagraph();
      const afterOpen = line.slice(2);
      const sameLineClose = afterOpen.indexOf('\\]');
      if (sameLineClose !== -1) {
        const { latex, tag } = extractTag(afterOpen.slice(0, sameLineClose));
        if (latex) {
          blocks.push({ id: nextId('math'), type: 'displayMath', latex, tag });
        }
        i += 1;
        continue;
      }
      const mathLines: string[] = afterOpen.length > 0 ? [afterOpen] : [];
      i += 1;
      while (i < lines.length) {
        const cur = lines[i];
        const closeIdx = cur.indexOf('\\]');
        if (closeIdx !== -1) {
          if (cur.slice(0, closeIdx).trim()) {
            mathLines.push(cur.slice(0, closeIdx));
          }
          i += 1;
          break;
        }
        mathLines.push(cur);
        i += 1;
      }
      const { latex, tag } = extractTag(mathLines.join('\n'));
      if (latex) {
        blocks.push({ id: nextId('math'), type: 'displayMath', latex, tag });
      }
      continue;
    }

    // LaTeX tabular environment: \begin{tabular}{l|ccccc} ... \end{tabular}
    if (/^\\begin\{tabular\*?\}/.test(line)) {
      flushParagraph();
      const endRegex = /\\end\{tabular\*?\}/;
      const envLines: string[] = [line];
      if (!endRegex.test(line)) {
        i += 1;
        while (i < lines.length) {
          envLines.push(lines[i]);
          if (endRegex.test(lines[i])) {
            i += 1;
            break;
          }
          i += 1;
        }
      } else {
        i += 1;
      }
      const fullTabular = envLines.join('\n');
      const startMatch = fullTabular.match(/^\\begin\{tabular\*?\}(?:\[[^\]]*\])?(?:\{[^{}]*\}(?=\s*\{))?\s*\{/);
      let colSpec = '';
      let bodyStart = 0;
      if (startMatch) {
        const openBrace = startMatch[0].length - 1;
        const closeBrace = findMatchingBrace(fullTabular, openBrace);
        if (closeBrace !== -1) {
          colSpec = fullTabular.slice(openBrace + 1, closeBrace);
          bodyStart = closeBrace + 1;
        }
      }
      const endMatch = fullTabular.match(/\\end\{tabular\*?\}/);
      const bodyEnd = endMatch && endMatch.index !== undefined ? endMatch.index : fullTabular.length;
      const body = fullTabular.slice(bodyStart, bodyEnd);
      const parsedTable = parseLatexTabular(colSpec, body);
      if (parsedTable) {
        blocks.push(parsedTable);
      }
      continue;
    }

    // Figure / graph / diagram placeholder: \begin{figure}{Caption} Description \end{figure}
    // or \begin{tikzpicture} ... \end{tikzpicture}
    if (/^\\begin\{(figure\*?|tikzpicture|graph|diagram)\}/i.test(line)) {
      flushParagraph();
      const envMatch = line.match(/^\\begin\{(figure\*?|tikzpicture|graph|diagram)\}/i)!;
      const envName = envMatch[1];
      const endToken = `\\end{${envName}}`;
      const envLines: string[] = [line];
      if (!line.includes(endToken)) {
        i += 1;
        while (i < lines.length) {
          envLines.push(lines[i]);
          if (lines[i].includes(endToken)) {
            i += 1;
            break;
          }
          i += 1;
        }
      } else {
        i += 1;
      }
      const fullEnv = envLines.join('\n');
      const isTikz = /^tikzpicture$/i.test(envName);

      // Extract optional [options] such as [fig_1,right] or [right] or [fig_1]
      let assetId: string | undefined;
      let align: 'center' | 'right' | undefined;
      const parseFigureOptions = (optRaw: string) => {
        const tokens = optRaw
          .split(',')
          .map((t) => t.trim())
          .filter(Boolean);
        for (const tok of tokens) {
          const low = tok.toLowerCase();
          if (low === 'right' || low === 'r' || low === 'ci-contre') {
            align = 'right';
          } else if (low === 'center' || low === 'centered' || low === 'c' || low === 'h' || low === 'ht' || low === 'htbp' || low === 't' || low === 'b' || low === 'p') {
            if (low === 'center' || low === 'centered' || low === 'c') align = 'center';
          } else {
            assetId = tok;
          }
        }
      };

      const startBracket = fullEnv.match(/^\\begin\{(?:figure\*?|graph|diagram)\}\[([^\]]*)\]/i);
      if (startBracket) {
        parseFigureOptions(startBracket[1]);
      }

      // Extract optional caption from \begin{figure}{Caption} or \caption{...}
      let caption: string | undefined;
      const headerArgMatch = fullEnv.match(/^\\begin\{(?:figure\*?|graph|diagram)\}(?:\[[^\]]*\])?\s*\{/i);
      let bodyText = fullEnv;
      if (headerArgMatch) {
        const openIdx = headerArgMatch[0].length - 1;
        const closeIdx = findMatchingBrace(fullEnv, openIdx);
        if (closeIdx !== -1) {
          caption = fullEnv.slice(openIdx + 1, closeIdx).trim() || undefined;
          bodyText = fullEnv.slice(closeIdx + 1);
        }
      } else {
        bodyText = fullEnv.replace(/^\\begin\{[^}]+\}(?:\[[^\]]*\])?/, '');
      }

      // Also tolerate trailing [assetId] right after {Caption}
      const trailingOpt = bodyText.match(/^\s*\[([^\]]+)\]/);
      if (trailingOpt) {
        parseFigureOptions(trailingOpt[1]);
        bodyText = bodyText.slice(trailingOpt[0].length);
      }

      bodyText = bodyText.replace(endToken, '').trim();

      // Extract optional \includegraphics[...]{assetId}
      const incMatch = bodyText.match(/\\includegraphics(?:\[[^\]]*\])?\{([^}]+)\}/);
      if (incMatch) {
        assetId = assetId || incMatch[1].trim();
        bodyText = bodyText.replace(incMatch[0], '').trim();
      }

      const captionCmd = bodyText.match(/\\caption\{/);
      if (captionCmd && captionCmd.index !== undefined) {
        const openIdx = captionCmd.index + captionCmd[0].length - 1;
        const closeIdx = findMatchingBrace(bodyText, openIdx);
        if (closeIdx !== -1) {
          caption = caption || bodyText.slice(openIdx + 1, closeIdx).trim();
          bodyText = (bodyText.slice(0, captionCmd.index) + bodyText.slice(closeIdx + 1)).trim();
        }
      }

      // If figure wraps a tabular table, render the real table instead of a placeholder!
      if (/\\begin\{tabular\*?\}/.test(bodyText)) {
        const innerMatch = bodyText.match(/\\begin\{tabular\*?\}(?:\[[^\]]*\])?\s*\{/);
        if (innerMatch && innerMatch.index !== undefined) {
          const openBrace = innerMatch.index + innerMatch[0].length - 1;
          const closeBrace = findMatchingBrace(bodyText, openBrace);
          const endTab = bodyText.match(/\\end\{tabular\*?\}/);
          if (closeBrace !== -1 && endTab && endTab.index !== undefined) {
            const colSpec = bodyText.slice(openBrace + 1, closeBrace);
            const tabBody = bodyText.slice(closeBrace + 1, endTab.index);
            const parsedTable = parseLatexTabular(colSpec, tabBody, caption);
            if (parsedTable) {
              blocks.push(parsedTable);
              continue;
            }
          }
        }
      }

      const description = isTikz
        ? caption || 'Schéma / graphique TikZ présent sur la page originale (non rendu automatiquement).'
        : bodyText.replace(/\s+/g, ' ').trim() || 'Figure / graphique présent sur la page originale.';

      blocks.push({
        id: nextId('fig'),
        type: 'figure',
        caption,
        description,
        kind: isTikz || /graph/i.test(envName) ? 'graph' : /diagram/i.test(envName) ? 'diagram' : 'figure',
        assetId,
        align: align || 'center',
      });
      continue;
    }

    // Markdown pipe table (at least 2 consecutive lines with |)
    if (
      line.includes('|') &&
      i + 1 < lines.length &&
      lines[i + 1].trim().includes('|')
    ) {
      const tableLines: string[] = [];
      let j = i;
      while (j < lines.length && lines[j].trim().includes('|')) {
        tableLines.push(lines[j].trim());
        j += 1;
      }
      const parsedMdTable = parseMarkdownTable(tableLines);
      if (parsedMdTable) {
        flushParagraph();
        blocks.push(parsedMdTable);
        i = j;
        continue;
      }
    }

    // Math environments: \begin{align*}, \begin{equation*}, \begin{gather*}, \begin{cases}
    const mathEnvMatch = line.match(/^\\begin\{(align\*?|equation\*?|gather\*?|multline\*?|alignat\*?)\}/);
    if (mathEnvMatch) {
      flushParagraph();
      const envName = mathEnvMatch[1];
      const endToken = `\\end{${envName}}`;
      const envLines: string[] = [line];
      if (!line.includes(endToken)) {
        i += 1;
        while (i < lines.length) {
          envLines.push(lines[i]);
          if (lines[i].includes(endToken)) {
            i += 1;
            break;
          }
          i += 1;
        }
      } else {
        i += 1;
      }
      const { latex, tag } = extractTag(envLines.join('\n'));
      blocks.push({ id: nextId('math'), type: 'displayMath', latex, tag });
      continue;
    }

    // Callout / Remark / Definition / Theorem environment: \begin{callout}{Label} ... \end{callout}
    const calloutStart = line.match(/^\\begin\{(callout|theoreme|definition|remarque|proposition|lemme|exemple|rappel|indication)\}(?:\{([^{}]*)\})?/i);
    if (calloutStart) {
      flushParagraph();
      const envName = calloutStart[1];
      const label =
        calloutStart[2]?.trim() ||
        envName.charAt(0).toUpperCase() + envName.slice(1);
      const endToken = `\\end{${envName}}`;
      const bodyLines: string[] = [];
      const firstRest = line.slice(calloutStart[0].length).trim();
      if (firstRest && !firstRest.includes(endToken)) {
        bodyLines.push(firstRest);
      }
      if (!line.includes(endToken)) {
        i += 1;
        while (i < lines.length) {
          if (lines[i].includes(endToken)) {
            const before = lines[i].split(endToken)[0].trim();
            if (before) bodyLines.push(before);
            i += 1;
            break;
          }
          bodyLines.push(lines[i].trim());
          i += 1;
        }
      } else {
        const inner = line.slice(calloutStart[0].length).split(endToken)[0].trim();
        if (inner) bodyLines.push(inner);
        i += 1;
      }
      blocks.push({
        id: nextId('call'),
        type: 'callout',
        label,
        content: bodyLines.join(' ').trim(),
      });
      continue;
    }

    // Lists: \begin{itemize} / \begin{enumerate}
    const listEnv = line.match(/^\\begin\{(itemize|enumerate)\}/);
    if (listEnv) {
      flushParagraph();
      const ordered = listEnv[1] === 'enumerate';
      const endToken = `\\end{${listEnv[1]}}`;
      const items: string[] = [];
      i += 1;
      while (i < lines.length) {
        const l = lines[i].trim();
        if (l.includes(endToken)) {
          i += 1;
          break;
        }
        if (l.startsWith('\\item')) {
          items.push(l.replace(/^\\item\s*/, '').trim());
        } else if (items.length > 0 && l.length > 0) {
          items[items.length - 1] += ` ${l}`;
        }
        i += 1;
      }
      if (items.length > 0) {
        blocks.push({ id: nextId('list'), type: 'list', ordered, items });
      }
      continue;
    }

    // Markdown bullet list (- item or * item)
    if (/^[-•]\s+/.test(line)) {
      flushParagraph();
      const items: string[] = [];
      while (i < lines.length && /^[-•]\s+/.test(lines[i].trim())) {
        items.push(lines[i].trim().replace(/^[-•]\s+/, ''));
        i += 1;
      }
      blocks.push({ id: nextId('list'), type: 'list', ordered: false, items });
      continue;
    }

    // Subquestion: (a) ..., a) ..., a. ...
    const subMatch = line.match(/^(\([a-h]\)|[a-h][\)\.])\s+(.+)$/);
    if (subMatch && !/^[A-Z]/.test(subMatch[1])) {
      flushParagraph();
      blocks.push({
        id: nextId('sq'),
        type: 'subquestion',
        label: subMatch[1].replace(/^\(|\)$/g, '').replace(/[\)\.]$/, ''),
        content: subMatch[2].trim(),
      });
      i += 1;
      continue;
    }

    // Question: 1. ..., 1) ..., Q1. ..., Question 1 : ...
    const qMatch = line.match(/^(?:(Question\s+\d+)\s*[:.]\s*|(\d+)[\.\)]\s+)(.+)$/i);
    if (qMatch) {
      flushParagraph();
      const label = qMatch[1] ? qMatch[1] : qMatch[2];
      blocks.push({
        id: nextId('q'),
        type: 'question',
        label: label.trim(),
        content: qMatch[3].trim(),
      });
      i += 1;
      continue;
    }

    // Plain paragraph line
    pendingParagraph.push(line);
    i += 1;
  }

  flushParagraph();
  return blocks;
}

/**
 * Counts how many [illisible] markers appear in the source text.
 */
export function countIllegibleMarkers(source: string): number {
  const matches = source.match(/\[(illisible|illegible)\]/gi);
  return matches ? matches.length : 0;
}

/**
 * Lightweight syntax sanity checks for the live editor (balanced $$ and $, braces).
 */
export function validateLatexSyntax(source: string): string[] {
  const issues: string[] = [];

  // Count unescaped $$ pairs
  const displayDelims = source.match(/(?<!\\)\$\$/g);
  if (displayDelims && displayDelims.length % 2 !== 0) {
    issues.push('Unclosed display formula delimiter ($$).');
  }

  // Strip display math blocks before counting single $
  const withoutDisplay = source.replace(/(?<!\\)\$\$[\s\S]*?(?<!\\)\$\$/g, '');
  const singleDollars = withoutDisplay.match(/(?<!\\)\$/g);
  if (singleDollars && singleDollars.length % 2 !== 0) {
    issues.push('Unclosed inline formula delimiter ($).');
  }

  // Check curly braces balance
  let depth = 0;
  for (let i = 0; i < source.length; i += 1) {
    if (source[i] === '\\') {
      i += 1;
      continue;
    }
    if (source[i] === '{') depth += 1;
    else if (source[i] === '}') depth -= 1;
    if (depth < 0) {
      issues.push('Unexpected closing brace "}".');
      break;
    }
  }
  if (depth > 0) {
    issues.push(`Unclosed curly brace "{" (${depth} missing "}").`);
  }

  // Check mismatched \[ and \]
  const openBracket = (source.match(/\\\[/g) || []).length;
  const closeBracket = (source.match(/\\\]/g) || []).length;
  if (openBracket !== closeBracket) {
    issues.push('Unmatched display math delimiters \\[ and \\].');
  }

  return issues;
}

/**
 * Combines converted LaTeX outputs from multiple ordered pages into one unified document.
 */
export function combinePageSources(pages: PageSource[]): {
  combinedSource: string;
  warnings: TypoWarning[];
} {
  const parts: string[] = [];
  const warnings: TypoWarning[] = [];

  pages.forEach((page, idx) => {
    const pageNum = idx + 1;
    if (page.latex && page.latex.trim().length > 0) {
      parts.push(`% --- Page ${pageNum}: ${page.fileName} ---\n${page.latex.trim()}`);
    }
    page.warnings.forEach((w) => {
      warnings.push({
        ...w,
        pageNumber: pageNum,
      });
    });
  });

  return {
    combinedSource: parts.join('\n\n\\newpage\n\n'),
    warnings,
  };
}
