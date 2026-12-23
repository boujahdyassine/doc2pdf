import { useMemo, useRef, useState } from 'react';
import { AlertTriangle, Check, X } from 'lucide-react';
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
    const idx = source.toLowerCase().indexOf(excerpt.toLowerCase());
    if (idx === -1) return;
    el.focus();
    el.setSelectionRange(idx, idx + excerpt.length);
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
        <div className="mx-4 mt-2.5 rounded-md border border-amber-200 dark:border-amber-900/70 bg-amber-50/70 dark:bg-amber-950/30">
          <button
            type="button"
            aria-expanded={warningsOpen}
            onClick={() => setWarningsOpen((v) => !v)}
            className="flex w-full items-center justify-between gap-2 px-3 py-2 text-xs font-semibold text-amber-900 dark:text-amber-200"
          >
            <span className="inline-flex items-center gap-1.5">
              <AlertTriangle className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
              <span>Suspected typos kept as printed ({activeWarnings.length})</span>
            </span>
            <span className="text-[11px] font-medium underline underline-offset-2 opacity-80">
              {warningsOpen ? 'Hide' : 'Show'}
            </span>
          </button>
          {warningsOpen && (
            <ul className="divide-y divide-amber-200/70 dark:divide-amber-900/50 border-t border-amber-200/70 dark:border-amber-900/50 px-3 pb-1 max-h-44 overflow-y-auto thin-scroll">
              {activeWarnings.map((w) => (
                <li key={w.id} className="flex items-start justify-between gap-2 py-1.5 text-xs">
                  <div className="min-w-0">
                    <button
                      type="button"
                      onClick={() => locateExcerpt(w.excerpt)}
                      className="font-code text-[11px] font-medium text-amber-950 dark:text-amber-100 underline underline-offset-2 hover:opacity-75 text-left"
                    >
                      &ldquo;{w.excerpt}&rdquo;
                    </button>
                    <p className="mt-0.5 text-amber-900/80 dark:text-amber-200/80">
                      Page {w.pageNumber} · {w.note}
                    </p>
                  </div>
                  <button
                    type="button"
                    onClick={() => onDismissWarning(w.id)}
                    aria-label={`Dismiss warning for ${w.excerpt}`}
                    title="Dismiss"
                    className="shrink-0 rounded p-1 text-amber-800 hover:bg-amber-200/60 dark:text-amber-300 dark:hover:bg-amber-900/60"
                  >
                    <Check className="h-3.5 w-3.5" aria-hidden="true" />
                  </button>
                </li>
              ))}
            </ul>
          )}
        </div>
      )}

      {/* Editable LaTeX-flavored source textarea */}
      <div className="flex-1 min-h-[260px] p-4 flex flex-col">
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
