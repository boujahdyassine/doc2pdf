import { useEffect, useMemo, useRef, useState } from 'react';
import {
  AlertTriangle,
  Check,
  ChevronDown,
  ChevronUp,
  Eye,
  EyeOff,
  Keyboard,
  Redo2,
  Replace,
  Search,
  Undo2,
  X,
} from 'lucide-react';
import type { TypoWarning } from '../core/documentModel';
import { countIllegibleMarkers, validateLatexSyntax } from '../core/latexParser';

interface SourceEditorPanelProps {
  documentTitle: string;
  onTitleChange: (title: string) => void;
  source: string;
  onSourceChange: (next: string) => void;
  warnings: TypoWarning[];
  onDismissWarning: (id: string) => void;
  isDemoLoaded: boolean;
  onClearDocument: () => void;
  editorFontSize?: number;
  editorWordWrap?: boolean;
  showPreview?: boolean;
  onTogglePreview?: () => void;
  autosaveStatus?: 'saved' | 'saving';
}

interface ToolbarAction {
  label: string;
  tooltip: string;
  snippet: string;
  cursorOffset?: number;
}

const TOOLBAR_GROUPS: Array<{ title: string; items: ToolbarAction[] }> = [
  {
    title: 'Math',
    items: [
      { label: 'Frac', tooltip: 'Insert fraction \\frac{a}{b}', snippet: '\\frac{}{}', cursorOffset: -3 },
      { label: 'Int', tooltip: 'Insert integral', snippet: '\\int_{a}^{b} f(x)\\,\\mathrm{d}x' },
      { label: 'Sum', tooltip: 'Insert summation', snippet: '\\sum_{n=0}^{+\\infty} u_n' },
      { label: 'Eq', tooltip: 'Insert display equation $$ ... $$', snippet: '\n$$\n\n$$\n', cursorOffset: -4 },
      { label: 'Det', tooltip: 'Insert 3x3 determinant', snippet: '\n$$\n\\begin{vmatrix}\n1 & 0 & 0 \\\\\n0 & 1 & 0 \\\\\n0 & 0 & 1\n\\end{vmatrix}\n$$\n' },
    ],
  },
  {
    title: 'Layout',
    items: [
      { label: 'Border', tooltip: 'Add page frame border', snippet: '\\pageborder\n' },
      { label: 'HdrBox', tooltip: 'Insert dashed header box + right logo', snippet: '\\header[box=dashed]{Matière : ... \\\\ Prof : ... \\\\ Date : ...}{\\logo{header}}\n' },
      { label: '2 Cols', tooltip: 'Insert two columns with vertical divider', snippet: '\n\\begin{columns}[rule]{2}\n\n\\columnbreak\n\n\\end{columns}\n' },
      { label: 'Choices', tooltip: 'Insert 2-column checkbox choices', snippet: '\n\\begin{choices}[2]\n\\item \\square A\n\\item \\square B\n\\item \\square C\n\\item \\square D\n\\end{choices}\n' },
      { label: 'Dots', tooltip: 'Insert 4 full-width dotted answer lines', snippet: '\n\\dottedlines{4}\n' },
      { label: 'Footer', tooltip: 'Insert footer with double horizontal rule', snippet: '\n\\footer[double]{A.U : 2024-2025}{Page 1}\n' },
    ],
  },
  {
    title: 'Blocks',
    items: [
      { label: 'Ex', tooltip: 'Insert exercise heading', snippet: '\n\\exercice{Exercice }\n', cursorOffset: -2 },
      { label: 'Check', tooltip: 'Insert bullet-free checkbox line', snippet: '\n\\checkbox ' },
      { label: 'Table', tooltip: 'Insert bordered table', snippet: '\n\\begin{tabular}{|l|c|c|}\n\\hline\nCol 1 & Col 2 & Col 3 \\\\\n\\hline\nA & B & C \\\\\n\\hline\n\\end{tabular}\n' },
      { label: '[illisible]', tooltip: 'Mark unreadable text', snippet: '[illisible]' },
    ],
  },
];

function escapeHtml(text: string): string {
  return text
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;');
}

/**
 * Lightweight, zero-dependency LaTeX syntax highlighter returning safe escaped HTML
 * strictly for our own synced overlay (never renders untrusted raw HTML).
 */
function highlightLatexLines(source: string): string {
  return source
    .split('\n')
    .map((line) => {
      if (line.trimStart().startsWith('%')) {
        return `<span class="text-stone-400 dark:text-zinc-500 italic">${escapeHtml(line)}</span>`;
      }
      let out = escapeHtml(line);
      // Highlight [illisible]
      out = out.replace(
        /\[(illisible|illegible)\]/gi,
        '<span class="text-red-700 dark:text-red-400 underline decoration-dashed">$&</span>'
      );
      // Highlight $...$ inline math
      out = out.replace(
        /(\$\$[^$]*\$\$|\$[^$]+\$)/g,
        '<span class="text-emerald-700 dark:text-emerald-400">$1</span>'
      );
      // Highlight LaTeX commands (\begin, \end, \title, etc.)
      out = out.replace(
        /(\\[a-zA-Z@]+\*?)/g,
        '<span class="text-[#283668] dark:text-[#9cb1ff] font-medium">$1</span>'
      );
      // Highlight braces & brackets
      out = out.replace(/([{}])/g, '<span class="text-amber-700 dark:text-amber-400">$1</span>');
      return out || ' ';
    })
    .join('\n');
}

export function SourceEditorPanel({
  documentTitle,
  onTitleChange,
  source,
  onSourceChange,
  warnings,
  onDismissWarning,
  isDemoLoaded,
  onClearDocument,
  editorFontSize = 13,
  editorWordWrap = true,
  showPreview = true,
  onTogglePreview,
  autosaveStatus = 'saved',
}: SourceEditorPanelProps) {
  const textareaRef = useRef<HTMLTextAreaElement>(null);
  const highlightRef = useRef<HTMLPreElement>(null);
  const gutterRef = useRef<HTMLDivElement>(null);

  const [warningsOpen, setWarningsOpen] = useState(true);
  const [searchOpen, setSearchOpen] = useState(false);
  const [findQuery, setFindQuery] = useState('');
  const [replaceQuery, setReplaceQuery] = useState('');
  const [activeMatchIdx, setActiveMatchIdx] = useState(0);
  const [shortcutsOpen, setShortcutsOpen] = useState(false);
  const [activeWarningId, setActiveWarningId] = useState<string | null>(null);
  const [warningFeedback, setWarningFeedback] = useState<string>('');

  // Undo / Redo history stack
  const historyRef = useRef<string[]>([source]);
  const historyIndexRef = useRef<number>(0);
  const lastPushRef = useRef<number>(0);
  const [canUndo, setCanUndo] = useState(false);
  const [canRedo, setCanRedo] = useState(false);

  const syncHistoryFlags = () => {
    setCanUndo(historyIndexRef.current > 0);
    setCanRedo(historyIndexRef.current < historyRef.current.length - 1);
  };

  // Record external source updates (e.g. fresh conversion or demo load)
  useEffect(() => {
    if (historyRef.current[historyIndexRef.current] !== source) {
      const now = Date.now();
      if (now - lastPushRef.current > 450 || Math.abs(source.length - (historyRef.current[historyIndexRef.current]?.length || 0)) > 20) {
        const nextHist = historyRef.current.slice(0, historyIndexRef.current + 1);
        nextHist.push(source);
        if (nextHist.length > 80) nextHist.shift();
        historyRef.current = nextHist;
        historyIndexRef.current = nextHist.length - 1;
        lastPushRef.current = now;
        syncHistoryFlags();
      } else {
        historyRef.current[historyIndexRef.current] = source;
      }
    }
  }, [source]);

  const commitChange = (next: string, immediate = false) => {
    if (immediate) {
      const nextHist = historyRef.current.slice(0, historyIndexRef.current + 1);
      if (nextHist[nextHist.length - 1] !== next) {
        nextHist.push(next);
        if (nextHist.length > 80) nextHist.shift();
        historyRef.current = nextHist;
        historyIndexRef.current = nextHist.length - 1;
      }
      lastPushRef.current = Date.now();
      syncHistoryFlags();
    }
    onSourceChange(next);
  };

  const handleUndo = () => {
    if (historyIndexRef.current <= 0) return;
    historyIndexRef.current -= 1;
    syncHistoryFlags();
    onSourceChange(historyRef.current[historyIndexRef.current]);
  };

  const handleRedo = () => {
    if (historyIndexRef.current >= historyRef.current.length - 1) return;
    historyIndexRef.current += 1;
    syncHistoryFlags();
    onSourceChange(historyRef.current[historyIndexRef.current]);
  };

  const activeWarnings = warnings.filter((w) => !w.dismissed);
  const syntaxIssues = useMemo(() => validateLatexSyntax(source), [source]);
  const illegibleCount = useMemo(() => countIllegibleMarkers(source), [source]);
  const lineCount = useMemo(() => Math.max(1, source.split('\n').length), [source]);
  const highlightedHtml = useMemo(() => highlightLatexLines(source), [source]);

  // Search matches
  const matchPositions = useMemo(() => {
    if (!findQuery) return [] as number[];
    const lowerSrc = source.toLowerCase();
    const lowerQ = findQuery.toLowerCase();
    const positions: number[] = [];
    let pos = 0;
    while ((pos = lowerSrc.indexOf(lowerQ, pos)) !== -1 && positions.length < 500) {
      positions.push(pos);
      pos += Math.max(1, lowerQ.length);
    }
    return positions;
  }, [source, findQuery]);

  useEffect(() => {
    setActiveMatchIdx(0);
  }, [findQuery]);

  const jumpToPos = (start: number, len: number) => {
    const el = textareaRef.current;
    if (!el) return;
    el.focus();
    el.setSelectionRange(start, start + len);
    const linesBefore = source.slice(0, start).split('\n').length;
    el.scrollTop = Math.max(0, (linesBefore - 4) * (editorFontSize * 1.6));
  };

  const handleFindNext = (dir: 1 | -1) => {
    if (matchPositions.length === 0) return;
    const nextIdx = (activeMatchIdx + dir + matchPositions.length) % matchPositions.length;
    setActiveMatchIdx(nextIdx);
    jumpToPos(matchPositions[nextIdx], findQuery.length);
  };

  const handleReplaceOne = () => {
    if (matchPositions.length === 0) return;
    const idx = matchPositions[activeMatchIdx] ?? matchPositions[0];
    const next = source.slice(0, idx) + replaceQuery + source.slice(idx + findQuery.length);
    commitChange(next, true);
  };

  const handleReplaceAll = () => {
    if (!findQuery || matchPositions.length === 0) return;
    const escaped = findQuery.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    const next = source.replace(new RegExp(escaped, 'gi'), replaceQuery);
    commitChange(next, true);
  };

  // Sync scroll across gutter, highlight layer, and textarea
  const handleScroll = () => {
    const el = textareaRef.current;
    if (!el) return;
    if (highlightRef.current) {
      highlightRef.current.scrollTop = el.scrollTop;
      highlightRef.current.scrollLeft = el.scrollLeft;
    }
    if (gutterRef.current) {
      gutterRef.current.scrollTop = el.scrollTop;
    }
  };

  // Keyboard shortcuts
  const handleKeyDown = (e: React.KeyboardEvent<HTMLTextAreaElement>) => {
    const mod = e.metaKey || e.ctrlKey;
    if (mod && e.key.toLowerCase() === 'f') {
      e.preventDefault();
      setSearchOpen(true);
    } else if (mod && e.key.toLowerCase() === 'h') {
      e.preventDefault();
      setSearchOpen(true);
    } else if (mod && e.key.toLowerCase() === 'z') {
      e.preventDefault();
      if (e.shiftKey) handleRedo();
      else handleUndo();
    } else if (mod && e.key.toLowerCase() === 'y') {
      e.preventDefault();
      handleRedo();
    } else if (e.key === 'Escape' && searchOpen) {
      setSearchOpen(false);
    }
  };

  const insertSnippet = (snippet: string, cursorOffset = 0) => {
    const el = textareaRef.current;
    if (!el) {
      commitChange(`${source}\n${snippet}`, true);
      return;
    }
    const start = el.selectionStart;
    const end = el.selectionEnd;
    const next = source.slice(0, start) + snippet + source.slice(end);
    commitChange(next, true);
    requestAnimationFrame(() => {
      el.focus();
      const pos = Math.max(0, start + snippet.length + cursorOffset);
      el.setSelectionRange(pos, pos);
    });
  };

  const jumpToWarning = (warning: TypoWarning) => {
    const el = textareaRef.current;
    setActiveWarningId(warning.id);
    if (!el) return;
    const excerpt = warning.excerpt.trim();
    const candidates = [
      excerpt,
      ...excerpt.split(/\s*(?:\.\.\.|…)\s*/).map((s) => s.trim()),
    ].filter((s) => s.length >= 2);
    let idx = -1;
    let matchedLen = 0;
    for (const c of candidates) {
      const found = source.toLowerCase().indexOf(c.toLowerCase());
      if (found !== -1) {
        idx = found;
        matchedLen = c.length;
        break;
      }
    }
    if (idx !== -1) {
      setWarningFeedback('');
      jumpToPos(idx, matchedLen);
    } else {
      setWarningFeedback(`Could not locate "${excerpt.slice(0, 32)}" in the editor.`);
    }
  };

  return (
    <div className="flex h-full flex-col">
      {/* Header row */}
      <div className="flex flex-wrap items-end justify-between gap-2 border-b border-stone-200 dark:border-zinc-800 px-4 py-3">
        <div className="min-w-0 flex-1">
          <label
            htmlFor="document-title-input"
            className="block text-[11px] font-medium text-stone-500 dark:text-stone-400"
          >
            Document filename / title
          </label>
          <input
            id="document-title-input"
            type="text"
            value={documentTitle}
            onChange={(e) => onTitleChange(e.target.value)}
            placeholder="Untitled document"
            className="mt-1 h-8 w-full rounded-md border border-stone-300 dark:border-zinc-700 bg-white dark:bg-zinc-900 px-2.5 text-sm text-stone-900 dark:text-stone-100 placeholder:text-stone-400 focus:border-[#283668] focus:outline-none focus:ring-1 focus:ring-[#283668]"
          />
        </div>

        <div className="flex items-center gap-1.5 text-[11px] text-stone-500 dark:text-stone-400">
          <span
            className={`inline-flex items-center gap-1 ${
              autosaveStatus === 'saving'
                ? 'text-amber-600 dark:text-amber-400'
                : 'text-emerald-700 dark:text-emerald-400'
            }`}
            title="All edits autosave locally in your browser"
          >
            <Check className="h-3 w-3" />
            <span>{autosaveStatus === 'saving' ? 'Saving...' : 'Saved'}</span>
          </span>
          <span aria-hidden="true">·</span>
          <span className="tabular-nums">{illegibleCount} [illisible]</span>
          {source.trim().length > 0 && (
            <>
              <span aria-hidden="true">·</span>
              <button
                type="button"
                onClick={onClearDocument}
                className="underline underline-offset-2 hover:text-stone-900 dark:hover:text-stone-100"
              >
                Clear
              </button>
            </>
          )}
        </div>
      </div>

      {/* Grouped toolbar + actions */}
      <div className="flex flex-wrap items-center justify-between gap-2 border-b border-stone-200 dark:border-zinc-800 bg-stone-50/80 dark:bg-zinc-900/60 px-3 py-1.5">
        <div className="flex flex-wrap items-center gap-2">
          {TOOLBAR_GROUPS.map((group) => (
            <div key={group.title} className="flex items-center gap-1">
              <span className="hidden xl:inline text-[10px] font-semibold uppercase tracking-wide text-stone-400 mr-0.5">
                {group.title}
              </span>
              {group.items.map((item) => (
                <button
                  key={item.label}
                  type="button"
                  title={item.tooltip}
                  onClick={() => insertSnippet(item.snippet, item.cursorOffset || 0)}
                  className="rounded border border-stone-200 dark:border-zinc-700 bg-white dark:bg-zinc-950 px-1.5 py-1 text-[11px] font-medium text-stone-700 dark:text-stone-300 transition-colors hover:border-[#283668]/40 hover:bg-stone-100 dark:hover:bg-zinc-800"
                >
                  {item.label}
                </button>
              ))}
            </div>
          ))}
        </div>

        <div className="flex items-center gap-1 shrink-0">
          <button
            type="button"
            onClick={handleUndo}
            disabled={!canUndo}
            title="Undo (Ctrl+Z)"
            aria-label="Undo"
            className="inline-flex h-7 w-7 items-center justify-center rounded border border-stone-200 dark:border-zinc-700 bg-white dark:bg-zinc-950 text-stone-600 dark:text-stone-300 hover:bg-stone-100 dark:hover:bg-zinc-800 disabled:opacity-35"
          >
            <Undo2 className="h-3.5 w-3.5" />
          </button>
          <button
            type="button"
            onClick={handleRedo}
            disabled={!canRedo}
            title="Redo (Ctrl+Shift+Z)"
            aria-label="Redo"
            className="inline-flex h-7 w-7 items-center justify-center rounded border border-stone-200 dark:border-zinc-700 bg-white dark:bg-zinc-950 text-stone-600 dark:text-stone-300 hover:bg-stone-100 dark:hover:bg-zinc-800 disabled:opacity-35"
          >
            <Redo2 className="h-3.5 w-3.5" />
          </button>
          <button
            type="button"
            onClick={() => setSearchOpen((v) => !v)}
            title="Search & Replace (Ctrl+F)"
            aria-label="Toggle search and replace"
            className={`inline-flex h-7 w-7 items-center justify-center rounded border text-stone-600 dark:text-stone-300 ${
              searchOpen
                ? 'border-[#283668] bg-[#283668]/10 text-[#283668] dark:border-[#8ea2ea] dark:text-[#8ea2ea]'
                : 'border-stone-200 dark:border-zinc-700 bg-white dark:bg-zinc-950 hover:bg-stone-100 dark:hover:bg-zinc-800'
            }`}
          >
            <Search className="h-3.5 w-3.5" />
          </button>
          <button
            type="button"
            onClick={() => setShortcutsOpen((v) => !v)}
            title="Keyboard shortcuts"
            aria-label="Keyboard shortcuts"
            className="inline-flex h-7 w-7 items-center justify-center rounded border border-stone-200 dark:border-zinc-700 bg-white dark:bg-zinc-950 text-stone-600 dark:text-stone-300 hover:bg-stone-100 dark:hover:bg-zinc-800"
          >
            <Keyboard className="h-3.5 w-3.5" />
          </button>
          {activeWarnings.length > 0 && (
            <button
              type="button"
              onClick={() => setWarningsOpen((v) => !v)}
              title={warningsOpen ? 'Hide typo warnings' : 'Show typo warnings'}
              className="inline-flex h-7 items-center gap-1 rounded border border-amber-300 dark:border-amber-800 bg-amber-50 dark:bg-amber-950/40 px-2 text-[11px] font-medium text-amber-800 dark:text-amber-200"
            >
              <AlertTriangle className="h-3 w-3" />
              <span>{activeWarnings.length}</span>
            </button>
          )}
          {onTogglePreview && (
            <button
              type="button"
              onClick={onTogglePreview}
              title={showPreview ? 'Hide preview pane' : 'Show preview pane'}
              aria-label={showPreview ? 'Hide preview pane' : 'Show preview pane'}
              className="hidden md:inline-flex h-7 items-center gap-1 rounded border border-stone-200 dark:border-zinc-700 bg-white dark:bg-zinc-950 px-2 text-[11px] font-medium text-stone-700 dark:text-stone-200 hover:bg-stone-100 dark:hover:bg-zinc-800"
            >
              {showPreview ? <EyeOff className="h-3.5 w-3.5" /> : <Eye className="h-3.5 w-3.5" />}
              <span>{showPreview ? 'Hide preview' : 'Preview'}</span>
            </button>
          )}
        </div>
      </div>

      {/* Shortcuts popover banner */}
      {shortcutsOpen && (
        <div className="flex flex-wrap items-center justify-between gap-2 border-b border-stone-200 dark:border-zinc-800 bg-stone-100 dark:bg-zinc-900 px-4 py-2 text-[11px] text-stone-700 dark:text-stone-300">
          <div className="flex flex-wrap gap-x-4 gap-y-1">
            <span><kbd className="rounded border border-stone-300 dark:border-zinc-700 bg-white dark:bg-zinc-950 px-1 font-code">Ctrl/⌘+Z</kbd> Undo</span>
            <span><kbd className="rounded border border-stone-300 dark:border-zinc-700 bg-white dark:bg-zinc-950 px-1 font-code">Ctrl/⌘+Shift+Z</kbd> Redo</span>
            <span><kbd className="rounded border border-stone-300 dark:border-zinc-700 bg-white dark:bg-zinc-950 px-1 font-code">Ctrl/⌘+F</kbd> Find & Replace</span>
            <span><kbd className="rounded border border-stone-300 dark:border-zinc-700 bg-white dark:bg-zinc-950 px-1 font-code">Esc</kbd> Close dialogs</span>
          </div>
          <button type="button" onClick={() => setShortcutsOpen(false)} aria-label="Close shortcuts">
            <X className="h-3.5 w-3.5" />
          </button>
        </div>
      )}

      {/* Search & Replace bar */}
      {searchOpen && (
        <div className="flex flex-wrap items-center gap-2 border-b border-stone-200 dark:border-zinc-800 bg-white dark:bg-zinc-950 px-3 py-2 text-xs">
          <div className="flex items-center gap-1 flex-1 min-w-[160px]">
            <Search className="h-3.5 w-3.5 text-stone-400 shrink-0" />
            <input
              type="text"
              value={findQuery}
              onChange={(e) => setFindQuery(e.target.value)}
              placeholder="Find..."
              autoFocus
              className="h-7 flex-1 min-w-0 rounded border border-stone-300 dark:border-zinc-700 bg-white dark:bg-zinc-900 px-2 text-xs"
            />
            <span className="tabular-nums text-[11px] text-stone-500 whitespace-nowrap">
              {matchPositions.length > 0 ? `${activeMatchIdx + 1}/${matchPositions.length}` : '0'}
            </span>
            <button
              type="button"
              onClick={() => handleFindNext(-1)}
              aria-label="Previous match"
              className="inline-flex h-7 w-7 items-center justify-center rounded border border-stone-200 dark:border-zinc-700 hover:bg-stone-100 dark:hover:bg-zinc-800"
            >
              <ChevronUp className="h-3.5 w-3.5" />
            </button>
            <button
              type="button"
              onClick={() => handleFindNext(1)}
              aria-label="Next match"
              className="inline-flex h-7 w-7 items-center justify-center rounded border border-stone-200 dark:border-zinc-700 hover:bg-stone-100 dark:hover:bg-zinc-800"
            >
              <ChevronDown className="h-3.5 w-3.5" />
            </button>
          </div>
          <div className="flex items-center gap-1 flex-1 min-w-[160px]">
            <Replace className="h-3.5 w-3.5 text-stone-400 shrink-0" />
            <input
              type="text"
              value={replaceQuery}
              onChange={(e) => setReplaceQuery(e.target.value)}
              placeholder="Replace with..."
              className="h-7 flex-1 min-w-0 rounded border border-stone-300 dark:border-zinc-700 bg-white dark:bg-zinc-900 px-2 text-xs"
            />
            <button
              type="button"
              onClick={handleReplaceOne}
              className="h-7 rounded border border-stone-300 dark:border-zinc-700 px-2 text-[11px] hover:bg-stone-100 dark:hover:bg-zinc-800"
            >
              Replace
            </button>
            <button
              type="button"
              onClick={handleReplaceAll}
              className="h-7 rounded border border-stone-300 dark:border-zinc-700 px-2 text-[11px] hover:bg-stone-100 dark:hover:bg-zinc-800"
            >
              All
            </button>
          </div>
          <button
            type="button"
            onClick={() => setSearchOpen(false)}
            aria-label="Close search"
            className="text-stone-400 hover:text-stone-700 dark:hover:text-stone-200"
          >
            <X className="h-4 w-4" />
          </button>
        </div>
      )}

      {isDemoLoaded && (
        <div className="border-b border-stone-200 dark:border-zinc-800 bg-[#283668]/5 dark:bg-[#8ea2ea]/10 px-4 py-1.5 text-xs text-[#283668] dark:text-[#b5c4f8]">
          Sample French sheet loaded. Upload your own photos anytime to replace it.
        </div>
      )}

      {syntaxIssues.length > 0 && (
        <div
          role="status"
          className="border-b border-amber-200 dark:border-amber-900/50 bg-amber-50 dark:bg-amber-950/40 px-4 py-1.5 text-xs text-amber-900 dark:text-amber-200"
        >
          <span className="font-semibold">Syntax check:</span> {syntaxIssues.join(' · ')}
        </div>
      )}

      {/* Collapsible warnings panel */}
      {activeWarnings.length > 0 && warningsOpen && (
        <div className="border-b border-amber-200 dark:border-amber-900/60 bg-amber-50/60 dark:bg-amber-950/25 px-4 py-2">
          <div className="flex items-center justify-between">
            <div className="flex items-center gap-1.5 text-xs font-medium text-amber-900 dark:text-amber-200">
              <AlertTriangle className="h-3.5 w-3.5 shrink-0" />
              <span>Suspected typos kept as printed ({activeWarnings.length})</span>
            </div>
            <button
              type="button"
              onClick={() => setWarningsOpen(false)}
              className="text-xs text-amber-800 dark:text-amber-300 underline underline-offset-2"
            >
              Hide
            </button>
          </div>
          {warningFeedback && (
            <p className="mt-1 text-[11px] text-amber-800 dark:text-amber-300">{warningFeedback}</p>
          )}
          <ul className="thin-scroll mt-1.5 max-h-28 space-y-1 overflow-y-auto pr-1">
            {activeWarnings.map((w) => (
              <li
                key={w.id}
                className={`flex items-start justify-between gap-2 rounded px-2 py-1 text-xs ${
                  activeWarningId === w.id
                    ? 'bg-amber-200/70 dark:bg-amber-900/50'
                    : 'hover:bg-amber-100/70 dark:hover:bg-amber-900/30'
                }`}
              >
                <button
                  type="button"
                  onClick={() => jumpToWarning(w)}
                  className="text-left min-w-0 flex-1"
                >
                  <span className="font-medium text-stone-900 dark:text-stone-100">
                    “{w.excerpt}”
                  </span>
                  <span className="block text-[11px] text-stone-600 dark:text-stone-400">
                    Page {w.pageNumber} · {w.note}
                  </span>
                </button>
                <button
                  type="button"
                  onClick={() => onDismissWarning(w.id)}
                  aria-label="Mark warning reviewed"
                  className="mt-0.5 text-amber-800 dark:text-amber-300 hover:opacity-70"
                >
                  <Check className="h-3.5 w-3.5" />
                </button>
              </li>
            ))}
          </ul>
        </div>
      )}

      {/* Editor body: Line numbers gutter + syntax highlight overlay + transparent textarea */}
      <div className="relative flex flex-1 min-h-0 overflow-hidden bg-white dark:bg-zinc-950">
        {/* Line numbers */}
        <div
          ref={gutterRef}
          aria-hidden="true"
          className="select-none overflow-hidden border-r border-stone-200 dark:border-zinc-800 bg-stone-50 dark:bg-zinc-900/60 px-2 py-3 text-right font-code text-stone-400 dark:text-zinc-500 tabular-nums shrink-0"
          style={{
            fontSize: `${editorFontSize}px`,
            lineHeight: 1.6,
            minWidth: '2.8rem',
          }}
        >
          {Array.from({ length: lineCount }, (_, idx) => (
            <div key={idx}>{idx + 1}</div>
          ))}
        </div>

        {/* Highlighted code + textarea stack */}
        <div className="relative flex-1 min-w-0 overflow-hidden">
          <pre
            ref={highlightRef}
            aria-hidden="true"
            className={`pointer-events-none absolute inset-0 m-0 overflow-hidden px-3 py-3 font-code ${
              editorWordWrap ? 'whitespace-pre-wrap break-words' : 'whitespace-pre'
            }`}
            style={{
              fontSize: `${editorFontSize}px`,
              lineHeight: 1.6,
            }}
            dangerouslySetInnerHTML={{ __html: highlightedHtml + '\n' }}
          />
          <textarea
            ref={textareaRef}
            aria-label="Editable LaTeX document source"
            spellCheck={false}
            wrap={editorWordWrap ? 'soft' : 'off'}
            value={source}
            onChange={(e) => commitChange(e.target.value, false)}
            onScroll={handleScroll}
            onKeyDown={handleKeyDown}
            placeholder={`Paste or convert a printed math page here...\n\n\\exercice{Exercice 1}\nCalculer la limite :\n$$\\lim_{x \\to 0} \\frac{\\sin x}{x} = 1$$`}
            className={`thin-scroll relative z-10 h-full w-full resize-none bg-transparent px-3 py-3 font-code text-transparent caret-stone-900 dark:caret-stone-100 selection:bg-[#283668]/25 dark:selection:bg-[#8ea2ea]/30 focus:outline-none ${
              editorWordWrap ? 'whitespace-pre-wrap break-words' : 'whitespace-pre overflow-x-auto'
            }`}
            style={{
              fontSize: `${editorFontSize}px`,
              lineHeight: 1.6,
            }}
          />
        </div>
      </div>
    </div>
  );
}
