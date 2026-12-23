import { useMemo, useRef, useState } from 'react';
import { AlertTriangle, Check, Copy, X } from 'lucide-react';
import type { TypoWarning } from '../core/documentModel';
import { countIllegibleMarkers, validateLatexSyntax } from '../core/latexParser';

interface SourceEditorPanelProps {
  documentTitle: string;
  onTitleChange: (title: string) => void;
  source: string;
  onSourceChange: (value: string) => void;
  warnings: TypoWarning[];
  onDismissWarning: (id: string) => void;
  isDemoLoaded: boolean;
  onClearDocument: () => void;
}

const MATH_SNIPPETS: Array<{ label: string; snippet: string; ariaLabel: string }> = [
  { label: 'Fraction', snippet: '\\frac{a}{b}', ariaLabel: 'Insert fraction' },
  { label: 'Integral', snippet: '\\int_{a}^{b} f(t)\\,\\mathrm{d}t', ariaLabel: 'Insert integral' },
  { label: 'Sum', snippet: '\\sum_{n=1}^{+\\infty} u_n', ariaLabel: 'Insert sum' },
  { label: 'Display eq', snippet: '\n$$\n\n$$\n', ariaLabel: 'Insert centered equation block' },
  { label: 'Exercise', snippet: '\n\\exercice{Exercice 1}{Titre}\n', ariaLabel: 'Insert exercise heading' },
  { label: 'Header', snippet: '\\header{Université \\\\ Faculté}{Année universitaire \\\\ Filière / Semestre}\n', ariaLabel: 'Insert two-column top header' },
  {
    label: 'Table',
    snippet: '\n\\begin{tabular}{l|ccc}\n\\hline\nLabel & A & B & C \\\\\n\\hline\nValeur & 1 & 2 & 3 \\\\\n\\hline\n\\end{tabular}\n',
    ariaLabel: 'Insert LaTeX table',
  },
  { label: '[illisible]', snippet: '[illisible]', ariaLabel: 'Insert illisible marker' },
];

export function SourceEditorPanel({
  documentTitle,
  onTitleChange,
  source,
  onSourceChange,
  warnings,
  onDismissWarning,
  isDemoLoaded,
  onClearDocument,
}: SourceEditorPanelProps) {
  const [warningsOpen, setWarningsOpen] = useState(true);
  const [locateNotice, setLocateNotice] = useState('');
  const [copiedList, setCopiedList] = useState(false);
  const textareaRef = useRef<HTMLTextAreaElement>(null);

  const syntaxIssues = useMemo(() => validateLatexSyntax(source), [source]);
  const illegibleCount = useMemo(() => countIllegibleMarkers(source), [source]);
  const activeWarnings = warnings.filter((w) => !w.dismissed);

  const insertSnippet = (snippet: string) => {
    const el = textareaRef.current;
    if (!el) {
      onSourceChange(source + snippet);
      return;
    }
    const start = el.selectionStart;
    const end = el.selectionEnd;
    const updated = source.slice(0, start) + snippet + source.slice(end);
    onSourceChange(updated);
    requestAnimationFrame(() => {
      el.focus();
      const pos = start + snippet.length;
      el.setSelectionRange(pos, pos);
    });
  };

  const locateExcerpt = (excerpt: string) => {
    const el = textareaRef.current;
    if (!el) return;
    const lowerSource = source.toLowerCase();
    const lowerExcerpt = excerpt.toLowerCase();
    let idx = lowerSource.indexOf(lowerExcerpt);
    let matchLen = excerpt.length;

    if (idx === -1) {
      // Fallback: match collapsed whitespace in case a line break sits inside the excerpt
      const escaped = excerpt
        .trim()
        .replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
        .replace(/\s+/g, '\\s+');
      if (escaped) {
        const match = new RegExp(escaped, 'i').exec(source);
        if (match) {
          idx = match.index;
          matchLen = match[0].length;
        }
      }
    }

    if (idx === -1 && /(\.\.\.|…)/.test(excerpt)) {
      // Fallback: Gemini occasionally joins two nearby phrases with an ellipsis
      const parts = excerpt
        .split(/\s*(?:\.\.\.|…)\s*/)
        .map((p) => p.trim())
        .filter((p) => p.length >= 3);
      for (const part of parts) {
        const hit = lowerSource.indexOf(part.toLowerCase());
        if (hit !== -1) {
          idx = hit;
          matchLen = part.length;
          break;
        }
      }
    }

    if (idx === -1) {
      setLocateNotice(`"${excerpt}" was not found in the current text (maybe already edited).`);
      return;
    }

    const lineNumber = source.slice(0, idx).split('\n').length;
    el.focus();
    el.setSelectionRange(idx, idx + matchLen);

    // Scroll matched line comfortably into view
    const computed = window.getComputedStyle(el);
    const lineHeight = parseFloat(computed.lineHeight) || 21;
    const approxTargetScroll = Math.max(0, (lineNumber - 3) * lineHeight);
    el.scrollTop = approxTargetScroll;
    setLocateNotice(`Highlighted on line ${lineNumber}.`);
  };

  const handleCopyWarnings = async (e: React.MouseEvent) => {
    e.stopPropagation();
    const text = activeWarnings
      .map((w) => `- "${w.excerpt}" (Page ${w.pageNumber}): ${w.note}`)
      .join('\n');
    try {
      await navigator.clipboard.writeText(text);
      setCopiedList(true);
      window.setTimeout(() => setCopiedList(false), 1800);
    } catch {
      setLocateNotice('Could not copy automatically. Select the warning text manually.');
    }
  };

  return (
    <div className="flex h-full flex-col">
      {/* Header */}
      <div className="flex items-end justify-between gap-3 border-b border-stone-200 dark:border-zinc-800 px-4 py-3">
        <div className="min-w-0 flex-1">
          <div className="flex items-center justify-between gap-2">
            <label
              htmlFor="doc-title-input"
              className="block text-xs font-medium text-stone-500 dark:text-stone-400"
            >
              Document filename / title
            </label>
            <span className="text-[11px] text-stone-500 dark:text-stone-400 tabular-nums shrink-0">
              {illegibleCount > 0 ? `${illegibleCount} [illisible]` : '0 [illisible]'}
            </span>
          </div>
          <input
            id="doc-title-input"
            type="text"
            value={documentTitle}
            onChange={(e) => onTitleChange(e.target.value)}
            placeholder="e.g. TD n°3 — Séries numériques"
            className="mt-1 w-full rounded border border-stone-200 dark:border-zinc-700 bg-white dark:bg-zinc-900 px-2.5 py-1.5 text-sm font-medium text-stone-900 dark:text-stone-100 focus:border-[#283668] focus:outline-none focus:ring-1 focus:ring-[#283668] dark:focus:border-[#8ea2ea]"
          />
        </div>
        {source.trim().length > 0 && (
          <button
            type="button"
            onClick={onClearDocument}
            className="mb-1.5 text-xs font-medium text-stone-500 hover:text-red-700 dark:text-stone-400 dark:hover:text-red-400 whitespace-nowrap shrink-0"
          >
            Clear
          </button>
        )}
      </div>

      {/* Subtle demo note when sample is loaded */}
      {isDemoLoaded && (
        <div className="border-b border-stone-200 dark:border-zinc-800 bg-stone-50 dark:bg-zinc-900/60 px-4 py-1.5 text-[11px] text-stone-600 dark:text-stone-400">
          Sample French sheet loaded for preview &amp; export testing. Converting your own photos replaces it.
        </div>
      )}

      {/* Quick insert toolbar */}
      <div className="flex flex-wrap items-center gap-1 border-b border-stone-200 dark:border-zinc-800 bg-stone-50/70 dark:bg-zinc-900/40 px-4 py-2">
        {MATH_SNIPPETS.map((item) => (
          <button
            key={item.label}
            type="button"
            aria-label={item.ariaLabel}
            onClick={() => insertSnippet(item.snippet)}
            className="rounded border border-stone-200 dark:border-zinc-700 bg-white dark:bg-zinc-900 px-2 py-1 text-xs font-medium text-stone-700 dark:text-stone-300 transition-colors hover:bg-stone-100 dark:hover:bg-zinc-800 whitespace-nowrap"
          >
            {item.label}
          </button>
        ))}
      </div>

      {/* Syntax issues banner */}
      {syntaxIssues.length > 0 && (
        <div
          role="alert"
          className="mx-4 mt-2.5 rounded-md border border-amber-300 dark:border-amber-800 bg-amber-50 dark:bg-amber-950/40 px-3 py-2 text-xs text-amber-900 dark:text-amber-200"
        >
          <div className="font-medium">Formula syntax check</div>
          <ul className="mt-1 list-disc pl-4 space-y-0.5">
            {syntaxIssues.map((issue, idx) => (
              <li key={idx}>{issue}</li>
            ))}
          </ul>
        </div>
      )}

      {/* Suspected typos warning panel (collapsible, kept untouched from transcription) */}
      {activeWarnings.length > 0 && (
        <div className="mx-4 mt-2.5 shrink-0 rounded-md border border-amber-200 dark:border-amber-900/70 bg-amber-50/70 dark:bg-amber-950/30">
          <div className="flex items-center justify-between gap-2 px-3 py-2">
            <button
              type="button"
              aria-expanded={warningsOpen}
              onClick={() => setWarningsOpen((v) => !v)}
              className="flex min-w-0 flex-1 items-center gap-1.5 text-left text-xs font-semibold text-amber-900 dark:text-amber-200"
            >
              <AlertTriangle className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
              <span className="truncate">
                Suspected typos kept as printed ({activeWarnings.length})
              </span>
            </button>
            <div className="flex items-center gap-2 shrink-0">
              <button
                type="button"
                onClick={handleCopyWarnings}
                className="inline-flex items-center gap-1 rounded px-1.5 py-0.5 text-[11px] font-medium text-amber-900/85 hover:bg-amber-200/50 dark:text-amber-200/90 dark:hover:bg-amber-900/50"
                title="Copy typo warning list"
              >
                {copiedList ? (
                  <>
                    <Check className="h-3 w-3" aria-hidden="true" />
                    <span>Copied</span>
                  </>
                ) : (
                  <>
                    <Copy className="h-3 w-3" aria-hidden="true" />
                    <span>Copy list</span>
                  </>
                )}
              </button>
              <button
                type="button"
                aria-expanded={warningsOpen}
                onClick={() => setWarningsOpen((v) => !v)}
                className="text-[11px] font-medium text-amber-900 dark:text-amber-200 underline underline-offset-2 opacity-80 hover:opacity-100"
              >
                {warningsOpen ? 'Hide' : 'Show'}
              </button>
            </div>
          </div>
          {warningsOpen && (
            <>
              <ul className="divide-y divide-amber-200/70 dark:divide-amber-900/50 border-t border-amber-200/70 dark:border-amber-900/50 px-3 pb-1 max-h-52 overflow-y-auto thin-scroll">
                {activeWarnings.map((w) => (
                  <li key={w.id} className="flex items-start justify-between gap-2 py-2 text-xs">
                    <div className="min-w-0">
                      <button
                        type="button"
                        onClick={() => locateExcerpt(w.excerpt)}
                        title="Jump to this excerpt in the editor"
                        className="font-code text-[11px] font-medium text-amber-950 dark:text-amber-100 underline underline-offset-2 hover:opacity-75 text-left break-words"
                      >
                        &ldquo;{w.excerpt}&rdquo;
                      </button>
                      <p className="mt-0.5 leading-snug text-amber-900/85 dark:text-amber-200/85">
                        Page {w.pageNumber} · {w.note}
                      </p>
                    </div>
                    <button
                      type="button"
                      onClick={() => onDismissWarning(w.id)}
                      aria-label={`Dismiss warning for ${w.excerpt}`}
                      title="Dismiss warning (keeps text unchanged)"
                      className="shrink-0 rounded p-1 text-amber-800/80 hover:bg-amber-200/60 hover:text-amber-950 dark:text-amber-300/80 dark:hover:bg-amber-900/60 dark:hover:text-amber-100"
                    >
                      <X className="h-3.5 w-3.5" aria-hidden="true" />
                    </button>
                  </li>
                ))}
              </ul>
              <div className="flex flex-wrap items-center justify-between gap-2 border-t border-amber-200/70 dark:border-amber-900/50 px-3 py-1.5 text-[11px] text-amber-900/75 dark:text-amber-200/75">
                <span>Click a quote to jump to it. Text is never auto-changed.</span>
                {locateNotice && (
                  <span className="font-medium text-amber-950 dark:text-amber-100">
                    {locateNotice}
                  </span>
                )}
              </div>
            </>
          )}
        </div>
      )}

      {/* Editable LaTeX-flavored source textarea */}
      <div className="flex-1 min-h-[220px] p-4 flex flex-col">
        <label htmlFor="latex-source-editor" className="sr-only">
          Editable text and LaTeX formulas
        </label>
        <textarea
          ref={textareaRef}
          id="latex-source-editor"
          value={source}
          onChange={(e) => onSourceChange(e.target.value)}
          spellCheck={false}
          placeholder={`Write or convert photos to populate your document.\n\nExample:\n\\title{TD n°1 — Analyse}\n\\exercice{Exercice 1}{Limites}\n1. Calculer $\\lim_{x \\to 0} \\frac{\\sin x}{x}$.\n$$\\int_0^1 x^2\\,\\mathrm{d}x = \\frac{1}{3}$$`}
          className="thin-scroll flex-1 w-full resize-none rounded-md border border-stone-200 dark:border-zinc-700 bg-white dark:bg-zinc-900 p-3.5 font-code text-[13px] leading-relaxed text-stone-900 dark:text-stone-100 placeholder:text-stone-400 dark:placeholder:text-zinc-500 focus:border-[#283668] focus:outline-none focus:ring-1 focus:ring-[#283668] dark:focus:border-[#8ea2ea]"
        />
        <p className="mt-2 flex items-center justify-between text-[11px] text-stone-500 dark:text-stone-400">
          <span>Use $...$ for inline math, $$...$$ for centered equations. Live preview updates automatically.</span>
          {activeWarnings.length === 0 && warnings.length > 0 && (
            <span className="inline-flex items-center gap-1">
              <X className="h-3 w-3" aria-hidden="true" />
              Warnings dismissed
            </span>
          )}
        </p>
      </div>
    </div>
  );
}
