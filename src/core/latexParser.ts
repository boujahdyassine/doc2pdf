import type {
  DocumentBlock,
  FooterRuleStyle,
  HeaderBoxStyle,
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
 * Strips leading bullet/checkbox token from a line or choice item.
 * Returns whether the text started with a checkbox symbol.
 */
export function extractLeadingCheckbox(raw: string): { isCheckbox: boolean; content: string } {
  const trimmed = raw.trim();
  const match = trimmed.match(
    /^(?:[-•*]\s+)?(?:\\checkbox\b|\\square\b|\\Box\b|\$\\square\$|\$\\Box\$|□|☐)\s*/i
  );
  if (match) {
    return { isCheckbox: true, content: trimmed.slice(match[0].length).trim() };
  }
  return { isCheckbox: false, content: trimmed };
}

/**
 * Splits an inline prose string into typed segments:
 * plain text (with \& \% \_ \# \$ unescaped!), $inline math$, **bold**, \textbf{...},
 * *italic*, \emph{...}, \textit{...}, \underline{...}, and [illisible] markers.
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
    // Unescape common LaTeX punctuation inside text so "&" NEVER renders as "\&"
    if (input[i] === '\\' && i + 1 < input.length) {
      const next = input[i + 1];
      if (next === '$' || next === '&' || next === '%' || next === '_' || next === '#') {
        buffer += next;
        i += 2;
        continue;
      }
      if (next === '{' || next === '}') {
        buffer += next;
        i += 2;
        continue;
      }
      if (next === ' ') {
        buffer += ' ';
        i += 2;
        continue;
      }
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

    // \checkbox or \square inline symbol
    if (input[i] === '\\') {
      const cbMatch = input.slice(i).match(/^\\(checkbox|square|Box)\b\s*/);
      if (cbMatch) {
        buffer += '□ ';
        i += cbMatch[0].length;
        continue;
      }
      // \dotfill -> visual dots
      const dotMatch = input.slice(i).match(/^\\dotfill\b/);
      if (dotMatch) {
        buffer += ' ........................ ';
        i += dotMatch[0].length;
        continue;
      }
      // \qquad / \quad spacing macros in prose
      const qquadMatch = input.slice(i).match(/^\\qquad(?![a-zA-Z]) ?/);
      if (qquadMatch) {
        buffer += '\u00A0\u00A0\u00A0\u00A0\u00A0\u00A0\u00A0\u00A0';
        i += qquadMatch[0].length;
        continue;
      }
      const quadMatch = input.slice(i).match(/^\\quad(?![a-zA-Z]) ?/);
      if (quadMatch) {
        buffer += '\u00A0\u00A0\u00A0\u00A0';
        i += quadMatch[0].length;
        continue;
      }
      // \textrightarrow / \textleftarrow / \rightarrow in prose outside math
      const rarrowMatch = input.slice(i).match(/^\\(?:text)?rightarrow(?![a-zA-Z])/);
      if (rarrowMatch) {
        buffer += '→';
        i += rarrowMatch[0].length;
        continue;
      }
      const larrowMatch = input.slice(i).match(/^\\(?:text)?leftarrow(?![a-zA-Z])/);
      if (larrowMatch) {
        buffer += '←';
        i += larrowMatch[0].length;
        continue;
      }
      // \texttt{...} / \verb inline code
      const ttCmd = input.slice(i).match(/^\\texttt\{/);
      if (ttCmd) {
        const openIdx = i + ttCmd[0].length - 1;
        const closeIdx = findMatchingBrace(input, openIdx);
        if (closeIdx !== -1) {
          flushText();
          const inner = input
            .slice(openIdx + 1, closeIdx)
            .replace(/\\qquad(?![a-zA-Z]) ?/g, '        ')
            .replace(/\\quad(?![a-zA-Z]) ?/g, '    ')
            .replace(/\\(?:text)?rightarrow(?![a-zA-Z])/g, '→')
            .replace(/\\(?:text)?leftarrow(?![a-zA-Z])/g, '←')
            .replace(/\\&/g, '&')
            .replace(/\\%/g, '%')
            .replace(/\\_/g, '_')
            .replace(/\\#/g, '#')
            .replace(/\\\$/g, '$')
            .replace(/\\\{/g, '{')
            .replace(/\\\}/g, '}');
          segments.push({ type: 'code', value: inner });
          i = closeIdx + 1;
          continue;
        }
      }
      // \text{...} or \textrm{...} in prose
      const txtCmd = input.slice(i).match(/^\\text(?:rm)?\{/);
      if (txtCmd) {
        const openIdx = i + txtCmd[0].length - 1;
        const closeIdx = findMatchingBrace(input, openIdx);
        if (closeIdx !== -1) {
          buffer += input
            .slice(openIdx + 1, closeIdx)
            .replace(/\\&/g, '&')
            .replace(/\\%/g, '%')
            .replace(/\\_/g, '_')
            .replace(/\\#/g, '#')
            .replace(/\\\$/g, '$');
          i = closeIdx + 1;
          continue;
        }
      }
      // \textbf{...}, \emph{...}, \textit{...}, \underline{...}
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

    // Inline backtick code: `...`
    if (input[i] === '`') {
      const end = input.indexOf('`', i + 1);
      if (end !== -1 && end > i + 1) {
        flushText();
        segments.push({ type: 'code', value: input.slice(i + 1, end) });
        i = end + 1;
        continue;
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

    // Markdown *italic*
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

function parseLatexTabular(
  colSpecRaw: string,
  bodyRaw: string,
  caption?: string
): Extract<DocumentBlock, { type: 'table' }> | null {
  const spec = parseTabularColSpec(colSpecRaw);
  const rows: string[][] = [];
  const horizontalBorders: boolean[] = [false];

  const normalizedBody = bodyRaw
    .replace(/\\(hline|toprule|midrule|bottomrule|hline\s*\\hline)\b/g, ' __HLINE__ ')
    .replace(/\\cline\{[^{}]*\}/g, ' __HLINE__ ');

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

    while (working.startsWith('__HLINE__')) {
      horizontalBorders[horizontalBorders.length - 1] = true;
      working = working.slice('__HLINE__'.length).trim();
    }

    let hasTrailingRule = false;
    while (working.endsWith('__HLINE__')) {
      hasTrailingRule = true;
      working = working.slice(0, -'__HLINE__'.length).trim();
    }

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

  const colCount = Math.max(spec.alignments.length, ...rows.map((r) => r.length), 1);

  const alignments: TableColAlign[] = Array.from({ length: colCount }, (_, i) =>
    spec.alignments[i] || 'c'
  );
  const verticalBorders: boolean[] = Array.from({ length: colCount + 1 }, (_, i) =>
    spec.verticalBorders[i] || false
  );
  const normalizedRows = rows.map((r) =>
    Array.from({ length: colCount }, (_, i) => r[i] ?? '')
  );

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

function parseMarkdownTable(
  tableLines: string[]
): Extract<DocumentBlock, { type: 'table' }> | null {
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
  const alignments: TableColAlign[] = Array.from(
    { length: colCount },
    (_, i) => alignmentsRaw[i] || 'c'
  );
  const normalizedRows = rows.map((r) =>
    Array.from({ length: colCount }, (_, i) => r[i] ?? '')
  );
  const verticalBorders = Array.from(
    { length: colCount + 1 },
    (_, i) => headerHasOuterPipes || (i > 0 && i < colCount)
  );
  const horizontalBorders = Array.from(
    { length: normalizedRows.length + 1 },
    (_, i) => i === 0 || i === 1 || i === normalizedRows.length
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

function extractLogoCommand(rawLines: string[]): {
  logoAssetId?: string;
  remaining: string[];
} {
  let logoAssetId: string | undefined;
  const remaining: string[] = [];
  for (const line of rawLines) {
    const trimmed = line.trim();
    const logoMatch = trimmed.match(/^\\logo\{([^{}]+)\}$/);
    if (logoMatch && !logoAssetId) {
      logoAssetId = logoMatch[1].trim();
    } else if (trimmed.length > 0) {
      remaining.push(trimmed);
    }
  }
  return { logoAssetId, remaining };
}

function parseHeaderOptions(optRaw: string): {
  leftBox: HeaderBoxStyle;
  rightBox: HeaderBoxStyle;
} {
  let leftBox: HeaderBoxStyle = 'none';
  let rightBox: HeaderBoxStyle = 'none';
  const tokens = optRaw
    .split(',')
    .map((t) => t.trim().toLowerCase())
    .filter(Boolean);
  for (const tok of tokens) {
    if (tok === 'box=dashed' || tok === 'leftbox=dashed' || tok === 'dashed') {
      leftBox = 'dashed';
    } else if (tok === 'box=solid' || tok === 'leftbox=solid' || tok === 'solid') {
      leftBox = 'solid';
    } else if (tok === 'rightbox=dashed') {
      rightBox = 'dashed';
    } else if (tok === 'rightbox=solid') {
      rightBox = 'solid';
    }
  }
  return { leftBox, rightBox };
}

function parseLinesIntoBlocks(source: string): DocumentBlock[] {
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

    if (line.length === 0) {
      flushParagraph();
      i += 1;
      continue;
    }

    if (line.startsWith('%')) {
      flushParagraph();
      i += 1;
      continue;
    }

    if (line === '\\newpage' || line === '\\pagebreak') {
      flushParagraph();
      blocks.push({ id: nextId('pb'), type: 'pageBreak' });
      i += 1;
      continue;
    }

    // Page border: \pageborder or \pageborder{solid|double|thin}
    const borderMatch = line.match(/^\\pageborder(?:\{(solid|double|thin)\})?$/i);
    if (borderMatch) {
      flushParagraph();
      const styleRaw = (borderMatch[1] || 'solid').toLowerCase();
      blocks.push({
        id: nextId('bdr'),
        type: 'pageBorder',
        style: styleRaw === 'double' ? 'double' : styleRaw === 'thin' ? 'thin' : 'solid',
      });
      i += 1;
      continue;
    }

    // Horizontal rule / divider
    if (line === '---' || line === '\\hrule' || line === '\\hrulefill') {
      flushParagraph();
      blocks.push({ id: nextId('div'), type: 'divider' });
      i += 1;
      continue;
    }

    // Full-width dotted answer lines: \dottedlines{n} or \answerlines{n}
    const dotCmd = line.match(/^\\(?:dottedlines|answerlines)\{(\d+)\}$/i);
    if (dotCmd) {
      flushParagraph();
      const count = Math.max(1, Math.min(30, Number(dotCmd[1]) || 1));
      blocks.push({ id: nextId('dl'), type: 'dottedLines', count });
      i += 1;
      continue;
    }

    // Pure row of 12+ dots (or dot leaders / underscores) -> clean full-width dotted line(s)
    if (/^[.\u2026·\s]{14,}$/.test(line) && (line.match(/[.\u2026·]/g) || []).length >= 12) {
      flushParagraph();
      const prev = blocks[blocks.length - 1];
      if (prev && prev.type === 'dottedLines') {
        prev.count += 1;
      } else {
        blocks.push({ id: nextId('dl'), type: 'dottedLines', count: 1 });
      }
      i += 1;
      continue;
    }

    // Multi-column section: \begin{columns}[rule]{2} ... \columnbreak ... \end{columns}
    // Also supports \begin{multicols}{2} ... \end{multicols}
    const colStart = line.match(/^\\begin\{(columns|multicols)\}(?:\[([^\]]*)\])?(?:\{(\d+)\})?/i);
    if (colStart) {
      flushParagraph();
      const envName = colStart[1];
      const endToken = `\\end{${envName}}`;
      const optStr = (colStart[2] || '').toLowerCase();
      const rule = optStr.includes('rule') || optStr.includes('divider') || optStr.includes('line');
      const count = Number(colStart[3]) === 3 ? (3 as const) : (2 as const);

      const innerLines: string[] = [];
      let depth = 1;
      i += 1;
      while (i < lines.length) {
        const cur = lines[i];
        const curTrim = cur.trim();
        if (new RegExp(`^\\\\begin\\{${envName}\\}`, 'i').test(curTrim)) {
          depth += 1;
        } else if (curTrim.includes(endToken)) {
          depth -= 1;
          if (depth === 0) {
            i += 1;
            break;
          }
        }
        innerLines.push(cur);
        i += 1;
      }

      const rawSegments = innerLines.join('\n').split(/\\columnbreak\b/i);
      const parsedColumns = rawSegments.map((seg) => parseLinesIntoBlocks(seg));
      while (parsedColumns.length < count) parsedColumns.push([]);

      blocks.push({
        id: nextId('cols'),
        type: 'columns',
        count,
        rule,
        columns: parsedColumns.slice(0, count),
      });
      continue;
    }

    // Choice grid: \begin{choices}[2] ... \item \square ... \end{choices}
    const choicesStart = line.match(/^\\begin\{choices\}(?:\[(\d+)\])?/i);
    if (choicesStart) {
      flushParagraph();
      const cols = Math.max(1, Math.min(4, Number(choicesStart[1]) || 2));
      const endToken = '\\end{choices}';
      const items: string[] = [];
      let anyCheckbox = false;
      i += 1;
      while (i < lines.length) {
        const cur = lines[i].trim();
        if (cur.includes(endToken)) {
          i += 1;
          break;
        }
        if (/^\\(?:item|choice)\b/.test(cur)) {
          const stripped = cur.replace(/^\\(?:item|choice)\s*/, '').trim();
          const cb = extractLeadingCheckbox(stripped);
          if (cb.isCheckbox) anyCheckbox = true;
          items.push(cb.content);
        } else if (cur.length > 0 && items.length > 0) {
          items[items.length - 1] += ` ${cur}`;
        } else if (cur.length > 0) {
          const cb = extractLeadingCheckbox(cur);
          if (cb.isCheckbox) anyCheckbox = true;
          items.push(cb.content);
        }
        i += 1;
      }
      if (items.length > 0) {
        blocks.push({
          id: nextId('chg'),
          type: 'choiceGrid',
          cols,
          checkbox: anyCheckbox,
          items,
        });
      }
      continue;
    }

    // University logo / top header banner crop: \logo[left|right|center]{assetId}{alt?}
    if (line.startsWith('\\logo')) {
      const logoHead = line.match(/^\\logo(?:\[(left|right|center)\])?\{/i);
      if (logoHead) {
        flushParagraph();
        const align = (logoHead[1]?.toLowerCase() as 'left' | 'right' | 'center' | undefined) || 'center';
        const open1 = line.indexOf('{');
        const close1 = findMatchingBrace(line, open1);
        const assetId =
          close1 !== -1 ? line.slice(open1 + 1, close1).trim() : line.slice(open1 + 1).trim();
        let alt: string | undefined;
        if (close1 !== -1 && line[close1 + 1] === '{') {
          const close2 = findMatchingBrace(line, close1 + 1);
          if (close2 !== -1) {
            alt = line.slice(close1 + 2, close2).trim() || undefined;
          }
        }
        if (assetId) {
          blocks.push({ id: nextId('logo'), type: 'logo', assetId, alt, align });
        }
        i += 1;
        continue;
      }
    }

    // Bottom footer bar: \footer[double|single|none]{Left text}{Right text}
    const footerStart = line.match(/^\\footer(?:\[(double|single|none|rule)\])?\{/i);
    if (footerStart) {
      flushParagraph();
      const optRaw = (footerStart[1] || 'none').toLowerCase();
      const rule: FooterRuleStyle =
        optRaw === 'double' ? 'double' : optRaw === 'single' || optRaw === 'rule' ? 'single' : 'none';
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
        blocks.push({ id: nextId('ftr'), type: 'footerBlock', left, right, rule });
      }
      i += 1;
      continue;
    }

    // Standalone "Left text \hfill Right text" -> clean footerBlock
    if (/\\hfill\b/.test(line) && !line.startsWith('\\header')) {
      flushParagraph();
      const parts = line.split(/\s*\\hfill\s*/);
      const left = (parts[0] || '').trim();
      const right = parts.slice(1).join(' ').trim();
      if (left || right) {
        blocks.push({ id: nextId('ftr'), type: 'footerBlock', left, right, rule: 'none' });
      }
      i += 1;
      continue;
    }

    // Two-column institutional header: \header[box=dashed]{Left 1 \\ Left 2}{Right 1 \\ \logo{header}}
    const hdrStart = line.match(/^\\(?:header|headerbox)(?:\[([^\]]*)\])?\{/i);
    if (hdrStart) {
      flushParagraph();
      const isHeaderBoxAlias = line.toLowerCase().startsWith('\\headerbox');
      const opts = parseHeaderOptions(hdrStart[1] || (isHeaderBoxAlias ? 'box=dashed' : ''));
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
          i += 1;
          const nextLine = lines[i].trim();
          const close2 = findMatchingBrace(nextLine, 0);
          rightRaw = close2 !== -1 ? nextLine.slice(1, close2).trim() : nextLine.slice(1).trim();
        }
      }
      const splitLines = (raw: string): string[] =>
        raw
          .split(/\s*\\\\\s*|\s+\\\s+|\n+/)
          .map((s) => s.trim())
          .filter((s) => s.length > 0);
      const leftParsed = extractLogoCommand(splitLines(leftRaw));
      const rightParsed = extractLogoCommand(splitLines(rightRaw));
      if (
        leftParsed.remaining.length > 0 ||
        rightParsed.remaining.length > 0 ||
        leftParsed.logoAssetId ||
        rightParsed.logoAssetId
      ) {
        blocks.push({
          id: nextId('hdr'),
          type: 'headerBlock',
          left: leftParsed.remaining,
          right: rightParsed.remaining,
          leftBox: opts.leftBox !== 'none' ? opts.leftBox : undefined,
          rightBox: opts.rightBox !== 'none' ? opts.rightBox : undefined,
          leftLogoAssetId: leftParsed.logoAssetId,
          rightLogoAssetId: rightParsed.logoAssetId,
        });
      }
      i += 1;
      continue;
    }

    // Separate \headerleft{...} / \headerright{...}
    if (line.startsWith('\\headerleft{') || line.startsWith('\\headerright{')) {
      flushParagraph();
      const isLeft = line.startsWith('\\headerleft{');
      const open = line.indexOf('{');
      const close = findMatchingBrace(line, open);
      const raw = close !== -1 ? line.slice(open + 1, close).trim() : line.slice(open + 1).trim();
      const parts = raw
        .split(/\s*\\\\\s*|\s+\\\s+|\n+/)
        .map((s) => s.trim())
        .filter((s) => s.length > 0);
      const prev = blocks[blocks.length - 1];
      if (
        prev &&
        prev.type === 'headerBlock' &&
        ((isLeft && prev.left.length === 0) || (!isLeft && prev.right.length === 0))
      ) {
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

    // Exercise heading: \exercice{Exercice 1}{Optional title}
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
      const exMatch = text.match(
        /^(Exercice\s+[\dA-Za-zIVX]+(?:\s*[:.\-–—]\s*)(.*)|Exercise\s+[\dA-Za-zIVX]+(?:\s*[:.\-–—]\s*)(.*))$/i
      );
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

    // Display math block: $$ ... $$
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

    // Fenced code block: ```lang ... ```
    if (line.startsWith('```')) {
      flushParagraph();
      const lang = line.slice(3).trim() || undefined;
      const codeLines: string[] = [];
      i += 1;
      while (i < lines.length) {
        if (lines[i].trim().startsWith('```')) {
          i += 1;
          break;
        }
        codeLines.push(lines[i]);
        i += 1;
      }
      blocks.push({
        id: nextId('code'),
        type: 'codeBlock',
        code: codeLines.join('\n'),
        language: lang,
        boxed: true,
      });
      continue;
    }

    // Code block environment: \begin{code|verbatim|lstlisting|minted}[nobox|boxed]{lang?} ... \end{...}
    const codeEnvStart = line.match(/^\\begin\{(code|verbatim|lstlisting|minted)\}(?:\[([^\]]*)\])?(?:\{([^}]*)\})?/i);
    if (codeEnvStart) {
      flushParagraph();
      const envName = codeEnvStart[1];
      const optRaw = (codeEnvStart[2] || '').toLowerCase();
      const language = codeEnvStart[3]?.trim() || undefined;
      const boxed = !optRaw.includes('nobox') && !optRaw.includes('plain');
      const endToken = `\\end{${envName}}`;
      const codeLines: string[] = [];
      const sameLineRest = rawLine.slice(rawLine.indexOf(codeEnvStart[0]) + codeEnvStart[0].length);
      if (sameLineRest.includes(endToken)) {
        const inner = sameLineRest.slice(0, sameLineRest.indexOf(endToken));
        if (inner.length > 0) codeLines.push(inner.replace(/^\s/, ''));
        i += 1;
      } else {
        if (sameLineRest.trim().length > 0) {
          codeLines.push(sameLineRest);
        }
        i += 1;
        while (i < lines.length) {
          const curRaw = lines[i];
          const endIdx = curRaw.indexOf(endToken);
          if (endIdx !== -1) {
            const before = curRaw.slice(0, endIdx);
            if (before.trim().length > 0) {
              codeLines.push(before.replace(/\s+$/, ''));
            }
            i += 1;
            break;
          }
          codeLines.push(curRaw);
          i += 1;
        }
      }
      // Trim leading/trailing completely empty lines while keeping inner indentation intact
      while (codeLines.length > 0 && codeLines[0].trim() === '') codeLines.shift();
      while (codeLines.length > 0 && codeLines[codeLines.length - 1].trim() === '') codeLines.pop();
      // Dedent common leading spaces if every non-empty line shares them
      const nonEmptyIndents = codeLines
        .filter((l) => l.trim().length > 0)
        .map((l) => (l.match(/^[ \t]*/) || [''])[0].length);
      const minIndent = nonEmptyIndents.length > 0 ? Math.min(...nonEmptyIndents) : 0;
      const cleanCode = codeLines
        .map((l) => (minIndent > 0 ? l.slice(Math.min(minIndent, l.length)) : l))
        .join('\n');
      blocks.push({
        id: nextId('code'),
        type: 'codeBlock',
        code: cleanCode,
        language,
        boxed,
      });
      continue;
    }

    // LaTeX tabular environment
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
      const startMatch = fullTabular.match(
        /^\\begin\{tabular\*?\}(?:\[[^\]]*\])?(?:\{[^{}]*\}(?=\s*\{))?\s*\{/
      );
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
      const bodyEnd =
        endMatch && endMatch.index !== undefined ? endMatch.index : fullTabular.length;
      const body = fullTabular.slice(bodyStart, bodyEnd);
      const parsedTable = parseLatexTabular(colSpec, body);
      if (parsedTable) {
        // Automatically upgrade single-column tables made purely of \texttt{...} lines
        // into crisp monospace code blocks (fixes older CS/Python exam conversions seamlessly)
        const isSingleColCodeTable =
          parsedTable.alignments.length === 1 &&
          parsedTable.rows.length > 0 &&
          parsedTable.rows.every((r) => {
            const cell = (r[0] || '').trim();
            if (!cell) return true;
            return /^\\texttt\{[\s\S]*\}$/.test(cell) && findMatchingBrace(cell, cell.indexOf('{')) === cell.length - 1;
          }) &&
          parsedTable.rows.some((r) => (r[0] || '').trim().length > 0);
        if (isSingleColCodeTable) {
          const codeLines = parsedTable.rows.map((r) => {
            const cell = (r[0] || '').trim();
            if (!cell) return '';
            const openIdx = cell.indexOf('{');
            const closeIdx = findMatchingBrace(cell, openIdx);
            const inner = closeIdx !== -1 ? cell.slice(openIdx + 1, closeIdx) : cell;
            return inner
              .replace(/\\qquad(?![a-zA-Z]) ?/g, '        ')
              .replace(/\\quad(?![a-zA-Z]) ?/g, '    ')
              .replace(/\\(?:text)?rightarrow(?![a-zA-Z])/g, '→')
              .replace(/\\(?:text)?leftarrow(?![a-zA-Z])/g, '←')
              .replace(/\\&/g, '&')
              .replace(/\\%/g, '%')
              .replace(/\\_/g, '_')
              .replace(/\\#/g, '#')
              .replace(/\\\$/g, '$')
              .replace(/\\\{/g, '{')
              .replace(/\\\}/g, '}');
          });
          const hasBox =
            parsedTable.verticalBorders.some(Boolean) || parsedTable.horizontalBorders.some(Boolean);
          blocks.push({
            id: nextId('code'),
            type: 'codeBlock',
            code: codeLines.join('\n'),
            boxed: hasBox,
          });
        } else {
          blocks.push(parsedTable);
        }
      }
      continue;
    }

    // Figure / graph / diagram environment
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
          } else if (
            low === 'center' ||
            low === 'centered' ||
            low === 'c' ||
            low === 'h' ||
            low === 'ht' ||
            low === 'htbp' ||
            low === 't' ||
            low === 'b' ||
            low === 'p'
          ) {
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

      let caption: string | undefined;
      const headerArgMatch = fullEnv.match(
        /^\\begin\{(?:figure\*?|graph|diagram)\}(?:\[[^\]]*\])?\s*\{/i
      );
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

      const trailingOpt = bodyText.match(/^\s*\[([^\]]+)\]/);
      if (trailingOpt) {
        parseFigureOptions(trailingOpt[1]);
        bodyText = bodyText.slice(trailingOpt[0].length);
      }

      bodyText = bodyText.replace(endToken, '').trim();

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
          caption = caption || bodyText.slice(openIdx + 1, closeIdx).trim() || undefined;
          bodyText = (bodyText.slice(0, captionCmd.index) + bodyText.slice(closeIdx + 1)).trim();
        }
      }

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
        kind: isTikz || /graph/i.test(envName)
          ? 'graph'
          : /diagram/i.test(envName)
            ? 'diagram'
            : 'figure',
        assetId,
        align: align || 'center',
      });
      continue;
    }

    // Markdown pipe table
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

    // Math environments
    const mathEnvMatch = line.match(
      /^\\begin\{(align\*?|equation\*?|gather\*?|multline\*?|alignat\*?)\}/
    );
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

    // Callout environments
    const calloutStart = line.match(
      /^\\begin\{(callout|theoreme|definition|remarque|proposition|lemme|exemple|rappel|indication)\}(?:\{([^{}]*)\})?/i
    );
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
    // If all items start with a checkbox symbol, render as bullet-free checkboxItem blocks!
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
        const checked = items.map(extractLeadingCheckbox);
        if (!ordered && checked.every((c) => c.isCheckbox)) {
          checked.forEach((c) => {
            blocks.push({ id: nextId('cb'), type: 'checkboxItem', content: c.content });
          });
        } else {
          blocks.push({ id: nextId('list'), type: 'list', ordered, items });
        }
      }
      continue;
    }

    // Standalone checkbox line: \checkbox ..., \square ..., $\square$ ..., □ ..., - □ ...
    const cbLine = extractLeadingCheckbox(line);
    if (cbLine.isCheckbox) {
      flushParagraph();
      blocks.push({ id: nextId('cb'), type: 'checkboxItem', content: cbLine.content });
      i += 1;
      continue;
    }

    // Markdown bullet list (- item or • item)
    if (/^[-•]\s+/.test(line)) {
      flushParagraph();
      const items: string[] = [];
      while (i < lines.length && /^[-•]\s+/.test(lines[i].trim())) {
        items.push(lines[i].trim().replace(/^[-•]\s+/, ''));
        i += 1;
      }
      const checked = items.map(extractLeadingCheckbox);
      if (checked.every((c) => c.isCheckbox)) {
        checked.forEach((c) => {
          blocks.push({ id: nextId('cb'), type: 'checkboxItem', content: c.content });
        });
      } else {
        blocks.push({ id: nextId('list'), type: 'list', ordered: false, items });
      }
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
        rawPrefix: subMatch[1],
        content: subMatch[2].trim(),
      });
      i += 1;
      continue;
    }

    // Question: 1. ..., 1) ..., 1°) ..., Q1. ..., Question 1 : ...
    const qMatch = line.match(/^(?:(Question\s+\d+)\s*[:.]\s*|(\d+)(°[\.\)]?|[\.\)])\s+)(.+)$/i);
    if (qMatch) {
      flushParagraph();
      const label = qMatch[1] ? qMatch[1] : qMatch[2];
      const rawPrefix = qMatch[1] ? qMatch[1] : `${qMatch[2]}${qMatch[3]}`;
      blocks.push({
        id: nextId('q'),
        type: 'question',
        label: label.trim(),
        rawPrefix,
        content: qMatch[4].trim(),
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
 * Deterministically normalizes LaTeX source so even single-line outputs returned
 * by fast vision models (no \n between commands, questions, or math blocks) parse
 * into crisp, properly structured blocks without poisoning math delimiters.
 */
export function normalizeLatexSource(raw: string): string {
  if (!raw) return '';
  let src = raw.replace(/\r\n/g, '\n');

  // Convert \textsuperscript{...} and \textsubscript{...} so they render cleanly in KaTeX, PDF, DOCX, and TEX
  src = src.replace(/\\textsuperscript\{([^{}]+)\}/g, '$^{\\text{$1}}$');
  src = src.replace(/\\textsubscript\{([^{}]+)\}/g, '$_{\\text{$1}}$');

  // Helper: read an optional [...] and N balanced {...} arguments starting at pos
  const consumeArgs = (
    text: string,
    start: number,
    maxBraces: number,
    allowBracket: boolean
  ): number => {
    let p = start;
    while (p < text.length && (text[p] === ' ' || text[p] === '\t')) p += 1;
    if (allowBracket && text[p] === '[') {
      const closeB = text.indexOf(']', p + 1);
      if (closeB !== -1) {
        p = closeB + 1;
        while (p < text.length && (text[p] === ' ' || text[p] === '\t')) p += 1;
      }
    }
    let taken = 0;
    while (taken < maxBraces && text[p] === '{') {
      const closeC = findMatchingBrace(text, p);
      if (closeC === -1) break;
      p = closeC + 1;
      taken += 1;
      // Only skip horizontal whitespace between chained brace arguments when another '{' immediately follows
      let look = p;
      while (look < text.length && (text[look] === ' ' || text[look] === '\t')) look += 1;
      if (taken < maxBraces && text[look] === '{') {
        p = look;
      } else {
        break;
      }
    }
    return p;
  };

  // Macros that must sit on their own line at top level (never split inside {...} or math!)
  const blockCmdSpecs: Array<{
    cmd: string;
    braces: number;
    bracket: boolean;
    blankAfter: boolean;
  }> = [
    { cmd: '\\pageborder', braces: 1, bracket: false, blankAfter: false },
    { cmd: '\\header', braces: 2, bracket: true, blankAfter: true },
    { cmd: '\\headerleft', braces: 1, bracket: false, blankAfter: false },
    { cmd: '\\headerright', braces: 1, bracket: false, blankAfter: true },
    { cmd: '\\logo', braces: 1, bracket: true, blankAfter: true },
    { cmd: '\\title', braces: 1, bracket: false, blankAfter: true },
    { cmd: '\\subtitle', braces: 1, bracket: false, blankAfter: true },
    { cmd: '\\meta', braces: 1, bracket: false, blankAfter: true },
    { cmd: '\\exercice', braces: 2, bracket: true, blankAfter: true },
    { cmd: '\\exercise', braces: 2, bracket: true, blankAfter: true },
    { cmd: '\\dottedlines', braces: 1, bracket: false, blankAfter: true },
    { cmd: '\\answerlines', braces: 1, bracket: false, blankAfter: true },
    { cmd: '\\footer', braces: 2, bracket: true, blankAfter: false },
    { cmd: '\\hrulefill', braces: 0, bracket: false, blankAfter: true },
    { cmd: '\\hrule', braces: 0, bracket: false, blankAfter: true },
    { cmd: '\\newpage', braces: 0, bracket: false, blankAfter: true },
    { cmd: '\\pagebreak', braces: 0, bracket: false, blankAfter: true },
    { cmd: '\\columnbreak', braces: 0, bracket: false, blankAfter: true },
  ];

  const envRe = /^\\(begin|end)\{(figure\*?|graph|diagram|columns|choices|tabular|itemize|enumerate|remarque|callout|code|verbatim|lstlisting|minted)\}/i;
  const codeEnvStartRe = /^\\begin\{(code|verbatim|lstlisting|minted)\}(?:\[[^\]]*\])?(?:\{[^}]*\})?/i;

  const out: string[] = [];
  let i = 0;
  let braceDepth = 0;
  let inDisplayMath = false;
  let inInlineMath = false;
  let activeVerbatimEnd: string | null = null;

  const emitLineBreak = (double = false) => {
    while (out.length > 0 && (out[out.length - 1] === ' ' || out[out.length - 1] === '\t')) {
      out.pop();
    }
    if (out.length === 0) return;
    const prev = out[out.length - 1];
    if (double) {
      if (prev === '\n\n') return;
      if (prev === '\n') {
        out.push('\n');
      } else {
        out.push('\n\n');
      }
    } else if (prev !== '\n' && prev !== '\n\n') {
      out.push('\n');
    }
  };

  // Skip leading spaces immediately after we inserted a newline
  const skipSpaces = () => {
    while (i < src.length && (src[i] === ' ' || src[i] === '\t')) i += 1;
  };

  while (i < src.length) {
    const ch = src[i];

    // Inside verbatim / code block environment or fenced ``` block, emit 100% untouched
    if (activeVerbatimEnd) {
      if (src.startsWith(activeVerbatimEnd, i)) {
        if (activeVerbatimEnd === '```') {
          emitLineBreak(false);
        } else if (out.length > 0 && out[out.length - 1] !== '\n' && out[out.length - 1] !== '\n\n') {
          out.push('\n');
        }
        out.push(activeVerbatimEnd);
        i += activeVerbatimEnd.length;
        activeVerbatimEnd = null;
        emitLineBreak(true);
        skipSpaces();
        continue;
      }
      out.push(ch);
      i += 1;
      continue;
    }

    // Detect fenced ``` code block opening at top level
    if (braceDepth === 0 && src.startsWith('```', i)) {
      emitLineBreak(true);
      const nlIdx = src.indexOf('\n', i + 3);
      const endHeader = nlIdx !== -1 ? nlIdx : src.length;
      out.push(src.slice(i, endHeader));
      i = endHeader;
      activeVerbatimEnd = '```';
      continue;
    }

    // Inside display math $$...$$, emit verbatim until closing $$
    if (inDisplayMath) {
      if (ch === '\\' && src[i + 1] === '$') {
        out.push('\\$');
        i += 2;
        continue;
      }
      if (ch === '$' && src[i + 1] === '$') {
        out.push('$$');
        i += 2;
        inDisplayMath = false;
        emitLineBreak(true);
        skipSpaces();
        continue;
      }
      out.push(ch);
      i += 1;
      continue;
    }

    // Inside inline math $...$, keep intact until closing $ (or newline guard)
    if (inInlineMath) {
      if (ch === '\\' && src[i + 1] === '$') {
        out.push('\\$');
        i += 2;
        continue;
      }
      if (ch === '$') {
        out.push('$');
        i += 1;
        inInlineMath = false;
        if (/^\s*\d{1,2}(?:°[\.\)]?|[\.\)])\s+/.test(src.slice(i))) {
          emitLineBreak(true);
          skipSpaces();
        }
        continue;
      }
      // Guard against an unclosed $ running past a block macro like \exercice or \begin{figure}
      if (
        ch === '\\' &&
        (src.startsWith('\\begin{figure', i) ||
          src.startsWith('\\exercice{', i) ||
          src.startsWith('\\exercise{', i) ||
          src.startsWith('\\footer', i) ||
          src.startsWith('\\title{', i) ||
          src.startsWith('\\subtitle{', i))
      ) {
        inInlineMath = false;
        emitLineBreak(true);
        continue;
      }
      out.push(ch);
      i += 1;
      continue;
    }

    // Handle escaped chars
    if (ch === '\\' && i + 1 < src.length && (src[i + 1] === '$' || src[i + 1] === '{' || src[i + 1] === '}')) {
      out.push(ch, src[i + 1]);
      i += 2;
      continue;
    }

    // Detect $$ display math opening
    if (ch === '$' && src[i + 1] === '$' && braceDepth === 0) {
      emitLineBreak(true);
      out.push('$$');
      i += 2;
      inDisplayMath = true;
      continue;
    }

    // Detect single $ inline math opening
    if (ch === '$' && src[i + 1] !== '$') {
      out.push('$');
      i += 1;
      inInlineMath = true;
      continue;
    }

    // At top level (outside {...} braces), detect block-level commands and environments
    if (braceDepth === 0 && ch === '\\') {
      const codeMatch = src.slice(i).match(codeEnvStartRe);
      if (codeMatch) {
        emitLineBreak(true);
        out.push(codeMatch[0]);
        i += codeMatch[0].length;
        activeVerbatimEnd = `\\end{${codeMatch[1]}}`;
        continue;
      }

      const envMatch = src.slice(i).match(envRe);
      if (envMatch) {
        const isBegin = envMatch[1].toLowerCase() === 'begin';
        let endPos = i + envMatch[0].length;
        if (isBegin) {
          const envName = envMatch[2].toLowerCase();
          // Keep optional [opts] and {cols/label} on the same \begin line
          const maxB = envName === 'tabular' || envName === 'columns' || envName === 'remarque' || envName === 'callout' || envName.startsWith('figure') || envName === 'graph' || envName === 'diagram' ? 1 : 0;
          endPos = consumeArgs(src, endPos, maxB, true);
        }
        emitLineBreak(true);
        out.push(src.slice(i, endPos).trim());
        i = endPos;
        emitLineBreak(false);
        skipSpaces();
        continue;
      }

      // \item / \checkbox start their own lines
      if (src.startsWith('\\item', i) && !/[a-zA-Z]/.test(src[i + 5] || '')) {
        emitLineBreak(false);
        out.push('\\item');
        i += 5;
        continue;
      }
      if (src.startsWith('\\checkbox', i) && !/[a-zA-Z]/.test(src[i + 9] || '')) {
        emitLineBreak(false);
        out.push('\\checkbox');
        i += 9;
        continue;
      }

      let matchedSpec = false;
      for (const spec of blockCmdSpecs) {
        if (
          src.startsWith(spec.cmd, i) &&
          !/[a-zA-Z]/.test(src[i + spec.cmd.length] || '')
        ) {
          const endPos = consumeArgs(src, i + spec.cmd.length, spec.braces, spec.bracket);
          emitLineBreak(true);
          out.push(src.slice(i, endPos).trim());
          i = endPos;
          emitLineBreak(spec.blankAfter);
          skipSpaces();
          matchedSpec = true;
          break;
        }
      }
      if (matchedSpec) continue;
    }

    // Track brace depth for inline \textbf{...}, \underline{...}, etc.
    if (ch === '{') braceDepth += 1;
    else if (ch === '}' && braceDepth > 0) braceDepth -= 1;

    // Split inline-run-together question prefixes like ". 2°) En déduire" or "). 1) Enoncer" or "}$ 2°)"
    if (braceDepth === 0 && (ch === ' ' || ch === '\t')) {
      const rest = src.slice(i).match(/^\s+(\d{1,2}(?:°[\.\)]?|[\.\)]))\s+(?=[A-ZÉÈÊÀÂÎÏÔÛÙÇ$a-zàéèêô])/);
      if (rest) {
        const prevSlice = out.slice(Math.max(0, out.length - 6)).join('');
        if (/[.;:?!)\]$]$/.test(prevSlice.trimEnd())) {
          // Avoid splitting right after "figure 1." or "Exercice 1."
          const tail = out.slice(Math.max(0, out.length - 18)).join('').trimEnd();
          if (!/(?:figure|fig\.?|exercice|exercice|n°|page|du|et|au)\s*$/i.test(tail)) {
            emitLineBreak(true);
            out.push(rest[1] + ' ');
            i += rest[0].length;
            continue;
          }
        }
      }
      // Split ", - Redessiner" / "). - Redessiner" when a printed dash item runs inline
      const dashItem = src.slice(i).match(/^\s+(-\s+[A-ZÉÈÊÀÂÎÏÔÛÙÇ\\])/);
      if (dashItem) {
        const prevTrim = out.slice(Math.max(0, out.length - 4)).join('').trimEnd();
        if (/[.;:,)\]]$/.test(prevTrim)) {
          emitLineBreak(false);
          out.push(dashItem[1]);
          i += dashItem[0].length;
          continue;
        }
      }
    }

    out.push(ch);
    i += 1;
  }

  return out
    .join('')
    .replace(/\n{3,}/g, '\n\n')
    .trim();
}

/**
 * Parses clean LaTeX-flavored document source into structured DocumentBlock[] AST.
 */
export function parseDocumentSource(source: string): DocumentBlock[] {
  resetBlockIdCounter();
  return parseLinesIntoBlocks(normalizeLatexSource(source));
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

  const displayDelims = source.match(/(?<!\\)\$\$/g);
  if (displayDelims && displayDelims.length % 2 !== 0) {
    issues.push('Unclosed display formula delimiter ($$).');
  }

  const withoutDisplay = source.replace(/(?<!\\)\$\$[\s\S]*?(?<!\\)\$\$/g, '');
  const singleDollars = withoutDisplay.match(/(?<!\\)\$/g);
  if (singleDollars && singleDollars.length % 2 !== 0) {
    issues.push('Unclosed inline formula delimiter ($).');
  }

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
