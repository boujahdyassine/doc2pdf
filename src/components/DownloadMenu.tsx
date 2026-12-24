import { useEffect, useRef, useState } from 'react';
import { ChevronDown, Download, FileCode2, FileText, Loader2, Printer } from 'lucide-react';
import type { DocumentAssets, StyleProfile } from '../core/documentModel';
import { downloadDocumentFile } from '../services/api';

interface DownloadMenuProps {
  disabled: boolean;
  documentTitle: string;
  source: string;
  styleProfile: StyleProfile;
  assets?: DocumentAssets;
  applyStyleExample?: boolean;
  autoFitOnePage?: boolean;
  embedCrops?: boolean;
  onError: (msg: string) => void;
  onPrint: () => void;
}

export function DownloadMenu({
  disabled,
  documentTitle,
  source,
  styleProfile,
  assets,
  applyStyleExample = false,
  autoFitOnePage = true,
  embedCrops = true,
  onError,
  onPrint,
}: DownloadMenuProps) {
  const [open, setOpen] = useState(false);
  const [busyFormat, setBusyFormat] = useState<'pdf' | 'docx' | 'tex' | null>(null);
  const menuRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    function handleOutside(e: MouseEvent) {
      if (menuRef.current && !menuRef.current.contains(e.target as Node)) {
        setOpen(false);
      }
    }
    function handleKey(e: KeyboardEvent) {
      if (e.key === 'Escape') setOpen(false);
    }
    if (open) {
      document.addEventListener('mousedown', handleOutside);
      document.addEventListener('keydown', handleKey);
    }
    return () => {
      document.removeEventListener('mousedown', handleOutside);
      document.removeEventListener('keydown', handleKey);
    };
  }, [open]);

  const handleExport = async (format: 'pdf' | 'docx' | 'tex') => {
    setOpen(false);
    setBusyFormat(format);
    onError('');
    try {
      await downloadDocumentFile({
        format,
        source,
        style: styleProfile,
        title: documentTitle || 'FolioMath Document',
        assets,
        applyStyleExample,
        autoFitOnePage,
        embedCrops,
      });
    } catch (err) {
      onError(err instanceof Error ? err.message : `Failed to download ${format.toUpperCase()}.`);
    } finally {
      setBusyFormat(null);
    }
  };

  return (
    <div ref={menuRef} className="relative">
      <button
        type="button"
        disabled={disabled || busyFormat !== null}
        onClick={() => setOpen((v) => !v)}
        aria-expanded={open}
        aria-haspopup="menu"
        className="inline-flex h-9 items-center gap-2 rounded-md bg-[#283668] px-3.5 text-sm font-medium text-white transition-colors hover:bg-[#1d2850] disabled:cursor-not-allowed disabled:opacity-45 dark:bg-[#3b52a0] dark:hover:bg-[#4b63b8] whitespace-nowrap shrink-0 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#283668] focus-visible:ring-offset-2"
      >
        {busyFormat ? (
          <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" />
        ) : (
          <Download className="h-4 w-4" aria-hidden="true" />
        )}
        <span>{busyFormat ? `Exporting ${busyFormat.toUpperCase()}...` : 'Download'}</span>
        <ChevronDown className="h-3.5 w-3.5 opacity-80" aria-hidden="true" />
      </button>

      {open && (
        <div
          role="menu"
          className="absolute right-0 mt-2 w-72 rounded-md border border-stone-200 dark:border-zinc-700 bg-white dark:bg-zinc-900 p-1.5 shadow-lg z-50"
        >
          <button
            type="button"
            role="menuitem"
            onClick={() => handleExport('pdf')}
            className="flex w-full items-start gap-3 rounded px-3 py-2.5 text-left transition-colors hover:bg-stone-100 dark:hover:bg-zinc-800"
          >
            <FileText className="mt-0.5 h-4 w-4 shrink-0 text-[#283668] dark:text-[#8ea2ea]" aria-hidden="true" />
            <div>
              <div className="text-sm font-medium text-stone-900 dark:text-stone-100">
                PDF document (.pdf)
              </div>
              <div className="text-xs text-stone-500 dark:text-stone-400">
                Selectable text and vector math on A4
              </div>
            </div>
          </button>

          <button
            type="button"
            role="menuitem"
            onClick={() => handleExport('docx')}
            className="flex w-full items-start gap-3 rounded px-3 py-2.5 text-left transition-colors hover:bg-stone-100 dark:hover:bg-zinc-800"
          >
            <FileText className="mt-0.5 h-4 w-4 shrink-0 text-[#283668] dark:text-[#8ea2ea]" aria-hidden="true" />
            <div>
              <div className="text-sm font-medium text-stone-900 dark:text-stone-100">
                Word document (.docx)
              </div>
              <div className="text-xs text-stone-500 dark:text-stone-400">
                Native editable Word equations
              </div>
            </div>
          </button>

          <button
            type="button"
            role="menuitem"
            onClick={() => handleExport('tex')}
            className="flex w-full items-start gap-3 rounded px-3 py-2.5 text-left transition-colors hover:bg-stone-100 dark:hover:bg-zinc-800"
          >
            <FileCode2 className="mt-0.5 h-4 w-4 shrink-0 text-[#283668] dark:text-[#8ea2ea]" aria-hidden="true" />
            <div>
              <div className="text-sm font-medium text-stone-900 dark:text-stone-100">
                LaTeX source (.tex)
              </div>
              <div className="text-xs text-stone-500 dark:text-stone-400">
                Ready for Overleaf, XeLaTeX or pdfLaTeX
              </div>
            </div>
          </button>

          <div className="my-1 border-t border-stone-200 dark:border-zinc-800" />

          <button
            type="button"
            role="menuitem"
            onClick={() => {
              setOpen(false);
              onPrint();
            }}
            className="flex w-full items-start gap-3 rounded px-3 py-2 text-left transition-colors hover:bg-stone-100 dark:hover:bg-zinc-800"
          >
            <Printer className="mt-0.5 h-4 w-4 shrink-0 text-stone-500 dark:text-stone-400" aria-hidden="true" />
            <div>
              <div className="text-sm font-medium text-stone-900 dark:text-stone-100">
                Print / Save as PDF
              </div>
              <div className="text-xs text-stone-500 dark:text-stone-400">
                Prints the exact Typst-compiled A4 PDF
              </div>
            </div>
          </button>
        </div>
      )}
    </div>
  );
}
