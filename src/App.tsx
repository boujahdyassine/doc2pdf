import { useCallback, useEffect, useRef, useState } from 'react';
import { Eye, FileCode2, Images, Settings, SplitSquareHorizontal } from 'lucide-react';
import { TopBar, type WorkspaceTab } from './components/TopBar';
import { PhotoQueuePanel } from './components/PhotoQueuePanel';
import { SourceEditorPanel } from './components/SourceEditorPanel';
import { DocumentPreview } from './components/DocumentPreview';
import { CompareView } from './components/CompareView';
import { SettingsPanel } from './components/SettingsPanel';
import {
  DEFAULT_STYLE_PROFILE,
  type AppSettings,
  type GeminiModelInfo,
  type PageSource,
  type TypoWarning,
} from './core/documentModel';
import { combinePageSources, countIllegibleMarkers } from './core/latexParser';
import { DEMO_DOCUMENT_SOURCE, DEMO_DOCUMENT_TITLE, DEMO_WARNINGS } from './core/demoData';
import { documentRepo, settingsRepo } from './services/storage';
import { convertPhotoPage, fetchAccessibleModels } from './services/api';
import {
  isSupportedImageFile,
  prepareImageForConversion,
  readFileAsDataUrl,
} from './utils/imagePrep';

type MobileView = 'photos' | 'editor' | 'preview' | 'compare' | 'settings';

let pageIdCounter = 0;
function makePageId(): string {
  pageIdCounter += 1;
  return `page_${Date.now()}_${pageIdCounter}`;
}

export default function App() {
  const [settings, setSettings] = useState<AppSettings>(() => settingsRepo.loadSettings());
  const [models, setModels] = useState<GeminiModelInfo[]>([]);
  const [activeTab, setActiveTab] = useState<WorkspaceTab>('photos');
  const [mobileView, setMobileView] = useState<MobileView>('photos');

  const [pages, setPages] = useState<PageSource[]>([]);
  const [comparePageId, setComparePageId] = useState<string | null>(null);
  const [isConverting, setIsConverting] = useState(false);

  const [documentTitle, setDocumentTitle] = useState<string>('');
  const [combinedSource, setCombinedSource] = useState<string>('');
  const [warnings, setWarnings] = useState<TypoWarning[]>([]);
  const [isDemoLoaded, setIsDemoLoaded] = useState(false);

  const [uploadNotice, setUploadNotice] = useState('');
  const [globalError, setGlobalError] = useState('');

  const pagesRef = useRef<PageSource[]>([]);
  pagesRef.current = pages;

  // Restore saved workspace source & warnings on first mount
  useEffect(() => {
    const saved = documentRepo.loadWorkspace();
    if (saved) {
      setDocumentTitle(saved.documentTitle);
      setCombinedSource(saved.combinedSource);
      setWarnings(saved.warnings);
      setIsDemoLoaded(saved.isDemoLoaded);
    }
  }, []);

  // Sync Tailwind v4 .dark class on <html>
  useEffect(() => {
    const root = document.documentElement;
    if (settings.theme === 'dark') {
      root.classList.add('dark');
    } else {
      root.classList.remove('dark');
    }
  }, [settings.theme]);

  // Persist settings via repository
  useEffect(() => {
    settingsRepo.saveSettings(settings);
  }, [settings]);

  // Persist workspace via repository
  useEffect(() => {
    documentRepo.saveWorkspace({
      documentTitle,
      combinedSource,
      warnings,
      isDemoLoaded,
      updatedAt: new Date().toISOString(),
    });
  }, [documentTitle, combinedSource, warnings, isDemoLoaded]);

  // Refresh available models silently if a key was already saved in browser storage
  useEffect(() => {
    if (!settings.apiKey.trim()) return;
    let cancelled = false;
    fetchAccessibleModels(settings.apiKey)
      .then((list) => {
        if (cancelled || list.length === 0) return;
        setModels(list);
        setSettings((prev) =>
          prev.selectedModel && list.some((m) => m.id === prev.selectedModel)
            ? prev
            : { ...prev, selectedModel: list[0].id }
        );
      })
      .catch(() => {
        // Silent on boot; user sees explicit message when clicking Test key or Convert
      });
    return () => {
      cancelled = true;
    };
    // Only run on initial mount for pre-saved key
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const handleUpdateSettings = useCallback((patch: Partial<AppSettings>) => {
    setSettings((prev) => ({ ...prev, ...patch }));
  }, []);

  const handleModelsLoaded = useCallback((loaded: GeminiModelInfo[], defaultModel: string) => {
    setModels(loaded);
    setSettings((prev) => ({
      ...prev,
      selectedModel:
        prev.selectedModel && loaded.some((m) => m.id === prev.selectedModel)
          ? prev.selectedModel
          : defaultModel || loaded[0]?.id || '',
    }));
  }, []);

  const handleDeleteKey = useCallback(() => {
    const cleared = settingsRepo.clearApiKey();
    setSettings(cleared);
    setModels([]);
  }, []);

  const handleRemoveStyleExample = useCallback(() => {
    const cleared = settingsRepo.clearStyleExample();
    setSettings(cleared);
  }, []);

  const handleAddFiles = useCallback(async (fileList: FileList | File[]) => {
    const files = Array.from(fileList);
    if (files.length === 0) return;

    const unsupported: string[] = [];
    const added: PageSource[] = [];

    for (const file of files) {
      if (!isSupportedImageFile(file)) {
        unsupported.push(file.name);
        continue;
      }
      try {
        const dataUrl = await readFileAsDataUrl(file);
        added.push({
          id: makePageId(),
          fileName: file.name,
          mimeType: file.type || 'image/jpeg',
          previewUrl: dataUrl,
          dataUrl,
          rotation: 0,
          status: 'idle',
          progress: 0,
          warnings: [],
          illegibleCount: 0,
        });
      } catch {
        unsupported.push(file.name);
      }
    }

    if (unsupported.length > 0) {
      setUploadNotice(
        `Skipped unsupported or unreadable file(s): ${unsupported.join(', ')}. Use JPG, PNG, or WebP photos.`
      );
    } else {
      setUploadNotice('');
    }

    if (added.length > 0) {
      setPages((prev) => [...prev, ...added]);
      setComparePageId((prev) => prev || added[0].id);
    }
  }, []);

  const syncCombinedFromPages = useCallback((nextPages: PageSource[]) => {
    const hasConverted = nextPages.some((p) => p.latex && p.latex.trim().length > 0);
    if (!hasConverted) return;
    const combined = combinePageSources(nextPages);
    setCombinedSource(combined.combinedSource);
    setWarnings(combined.warnings);
    setIsDemoLoaded(false);
  }, []);

  const handleMovePage = useCallback(
    (id: string, direction: 'up' | 'down') => {
      setPages((prev) => {
        const idx = prev.findIndex((p) => p.id === id);
        if (idx === -1) return prev;
        const target = direction === 'up' ? idx - 1 : idx + 1;
        if (target < 0 || target >= prev.length) return prev;
        const copy = [...prev];
        const [item] = copy.splice(idx, 1);
        copy.splice(target, 0, item);
        syncCombinedFromPages(copy);
        return copy;
      });
    },
    [syncCombinedFromPages]
  );

  const handleRotatePage = useCallback((id: string, delta: -90 | 90) => {
    setPages((prev) =>
      prev.map((p) => {
        if (p.id !== id) return p;
        const nextRot = (((p.rotation + delta) % 360) + 360) % 360;
        return { ...p, rotation: nextRot as 0 | 90 | 180 | 270 };
      })
    );
  }, []);

  const handleRemovePage = useCallback(
    (id: string) => {
      setPages((prev) => {
        const next = prev.filter((p) => p.id !== id);
        if (comparePageId === id) {
          setComparePageId(next[0]?.id || null);
        }
        syncCombinedFromPages(next);
        return next;
      });
    },
    [comparePageId, syncCombinedFromPages]
  );

  const runSinglePageConversion = useCallback(
    async (page: PageSource, pageNumber: number, totalPages: number): Promise<PageSource> => {
      const apiKey = settings.apiKey.trim();
      const model = settings.selectedModel || models[0]?.id || 'gemini-helium';

      setPages((prev) =>
        prev.map((p) =>
          p.id === page.id
            ? {
                ...p,
                status: 'converting',
                progress: 25,
                progressLabel: 'Preparing image...',
                errorMessage: undefined,
                errorCode: undefined,
              }
            : p
        )
      );

      try {
        const prepared = await prepareImageForConversion(page.dataUrl, page.rotation);

        setPages((prev) =>
          prev.map((p) =>
            p.id === page.id
              ? {
                  ...p,
                  progress: 55,
                  progressLabel: 'Transcribing text and formulas...',
                }
              : p
          )
        );

        const result = await convertPhotoPage({
          apiKey,
          model,
          base64Data: prepared.base64,
          mimeType: prepared.mimeType,
          pageNumber,
          totalPages,
          onRetry: (attempt, maxAttempts, status) => {
            setPages((prev) =>
              prev.map((p) =>
                p.id === page.id
                  ? {
                      ...p,
                      progress: 60,
                      progressLabel: `Model busy (${status}), retrying (${attempt}/${maxAttempts})...`,
                    }
                  : p
              )
            );
          },
        });

        const pageWarnings: TypoWarning[] = result.warnings.map((w, idx) => ({
          id: `${page.id}_w${idx}_${Date.now()}`,
          pageId: page.id,
          pageNumber,
          excerpt: w.excerpt,
          note: w.note,
        }));

        const updated: PageSource = {
          ...page,
          status: 'done',
          progress: 100,
          progressLabel: undefined,
          latex: result.latex,
          warnings: pageWarnings,
          illegibleCount: countIllegibleMarkers(result.latex),
          errorMessage: undefined,
          errorCode: undefined,
          convertedAt: new Date().toISOString(),
        };

        setPages((prev) => prev.map((p) => (p.id === page.id ? updated : p)));

        if (result.detectedTitle && pageNumber === 1) {
          setDocumentTitle((prev) => (prev.trim() ? prev : result.detectedTitle!));
        }

        return updated;
      } catch (err) {
        const message =
          err instanceof Error ? err.message : 'Failed to convert this image. Please retry.';
        const failed: PageSource = {
          ...page,
          status: 'error',
          progress: 0,
          progressLabel: undefined,
          errorMessage: message,
        };
        setPages((prev) => prev.map((p) => (p.id === page.id ? failed : p)));
        return failed;
      }
    },
    [models, settings.apiKey, settings.selectedModel]
  );

  const handleConvertAll = useCallback(async () => {
    setGlobalError('');
    if (!settings.apiKey.trim()) {
      setGlobalError('Add and test your Google AI Studio (Gemini) API key in Settings before converting.');
      setActiveTab('settings');
      setMobileView('settings');
      return;
    }

    const currentPages = pagesRef.current;
    if (currentPages.length === 0) return;

    setIsConverting(true);
    setPages((prev) =>
      prev.map((p) => ({
        ...p,
        status: 'queued',
        progress: 10,
        progressLabel: 'Waiting...',
        errorMessage: undefined,
      }))
    );

    const results: PageSource[] = [];
    for (let i = 0; i < currentPages.length; i += 1) {
      const updated = await runSinglePageConversion(
        currentPages[i],
        i + 1,
        currentPages.length
      );
      results.push(updated);
    }

    const combined = combinePageSources(results);
    if (combined.combinedSource.trim().length > 0) {
      setCombinedSource(combined.combinedSource);
      setWarnings(combined.warnings);
      setIsDemoLoaded(false);
    }
    setIsConverting(false);
  }, [runSinglePageConversion, settings.apiKey]);

  const handleConvertPending = useCallback(async () => {
    setGlobalError('');
    if (!settings.apiKey.trim()) {
      setGlobalError('Add and test your Google AI Studio (Gemini) API key in Settings before converting.');
      setActiveTab('settings');
      setMobileView('settings');
      return;
    }

    const currentPages = pagesRef.current;
    const pendingIndices = currentPages
      .map((p, i) => (p.status === 'idle' || p.status === 'error' ? i : -1))
      .filter((i) => i !== -1);

    if (pendingIndices.length === 0) return;

    setIsConverting(true);
    setPages((prev) =>
      prev.map((p) =>
        p.status === 'idle' || p.status === 'error'
          ? {
              ...p,
              status: 'queued',
              progress: 10,
              progressLabel: 'Waiting...',
              errorMessage: undefined,
            }
          : p
      )
    );

    const nextPages = [...currentPages];
    for (const idx of pendingIndices) {
      const updated = await runSinglePageConversion(
        currentPages[idx],
        idx + 1,
        currentPages.length
      );
      nextPages[idx] = updated;
    }

    syncCombinedFromPages(nextPages);
    setIsConverting(false);
  }, [runSinglePageConversion, settings.apiKey, syncCombinedFromPages]);

  const handleRetryPage = useCallback(
    async (pageId: string) => {
      setGlobalError('');
      if (!settings.apiKey.trim()) {
        setGlobalError('Add your Gemini API key in Settings before retrying.');
        setActiveTab('settings');
        setMobileView('settings');
        return;
      }

      const currentPages = pagesRef.current;
      const idx = currentPages.findIndex((p) => p.id === pageId);
      if (idx === -1) return;

      setIsConverting(true);
      const updated = await runSinglePageConversion(
        currentPages[idx],
        idx + 1,
        currentPages.length
      );
      const nextPages = currentPages.map((p) => (p.id === pageId ? updated : p));
      syncCombinedFromPages(nextPages);
      setIsConverting(false);
    },
    [runSinglePageConversion, settings.apiKey, syncCombinedFromPages]
  );

  const handleLoadDemo = useCallback(() => {
    setDocumentTitle(DEMO_DOCUMENT_TITLE);
    setCombinedSource(DEMO_DOCUMENT_SOURCE);
    setWarnings(DEMO_WARNINGS.map((w) => ({ ...w, dismissed: false })));
    setIsDemoLoaded(true);
    setGlobalError('');
  }, []);

  const handleClearDocument = useCallback(() => {
    setDocumentTitle('');
    setCombinedSource('');
    setWarnings([]);
    setIsDemoLoaded(false);
    documentRepo.clearWorkspace();
  }, []);

  const handleDismissWarning = useCallback((id: string) => {
    setWarnings((prev) =>
      prev.map((w) => (w.id === id ? { ...w, dismissed: true } : w))
    );
  }, []);

  const handleSelectTab = (tab: WorkspaceTab) => {
    setActiveTab(tab);
    setMobileView(tab);
  };

  const handleSelectForCompare = (id: string) => {
    setComparePageId(id);
    setActiveTab('compare');
    setMobileView('compare');
  };

  const activeWarningsCount = warnings.filter((w) => !w.dismissed).length;
  const activeStyle = settings.styleProfile || DEFAULT_STYLE_PROFILE;
  const styleLabel =
    activeStyle.source === 'extracted'
      ? `Custom style (${settings.styleExampleName || 'saved'})`
      : 'Default LaTeX style';

  const hasContent = combinedSource.trim().length > 0;

  return (
    <div className="flex h-screen flex-col overflow-hidden bg-[#f5f5f2] dark:bg-[#111214] text-stone-900 dark:text-stone-100">
      <TopBar
        activeTab={activeTab}
        onSelectTab={handleSelectTab}
        hasContent={hasContent}
        documentTitle={documentTitle}
        source={combinedSource}
        styleProfile={activeStyle}
        warningsCount={activeWarningsCount}
        photoCount={pages.length}
        onDownloadError={(msg) => setGlobalError(msg)}
        onPrint={() => window.print()}
      />

      {globalError && (
        <div
          role="alert"
          className="no-print flex items-center justify-between gap-4 border-b border-red-200 dark:border-red-900/60 bg-red-50 dark:bg-red-950/50 px-5 py-2.5 text-sm text-red-900 dark:text-red-200"
        >
          <span>{globalError}</span>
          <button
            type="button"
            onClick={() => setGlobalError('')}
            className="text-xs font-medium underline underline-offset-2 shrink-0"
          >
            Dismiss
          </button>
        </div>
      )}

      {/* Main Content Area */}
      <main className="flex-1 min-h-0 overflow-hidden pb-14 md:pb-0">
        {activeTab === 'settings' && (
          <div className="h-full bg-[#f5f5f2] dark:bg-[#111214]">
            <SettingsPanel
              settings={settings}
              models={models}
              onModelsLoaded={handleModelsLoaded}
              onUpdateSettings={handleUpdateSettings}
              onDeleteKey={handleDeleteKey}
              onRemoveStyleExample={handleRemoveStyleExample}
            />
          </div>
        )}

        {activeTab === 'compare' && (
          <div className="h-full">
            <CompareView
              pages={pages}
              selectedPageId={comparePageId}
              onSelectPageId={setComparePageId}
              onRotatePage={handleRotatePage}
              combinedSource={combinedSource}
              styleProfile={activeStyle}
              onLoadDemo={handleLoadDemo}
            />
          </div>
        )}

        {(activeTab === 'photos' || activeTab === 'editor') && (
          <div className="grid h-full grid-cols-1 md:grid-cols-[minmax(360px,460px)_1fr]">
            {/* Left workspace panel (Photos or Editor) */}
            <section
              className={`min-h-0 border-r border-stone-200 dark:border-zinc-800 bg-white dark:bg-zinc-950 ${
                mobileView === 'preview' ? 'hidden md:block' : 'block'
              }`}
            >
              {activeTab === 'photos' ? (
                <PhotoQueuePanel
                  pages={pages}
                  isConverting={isConverting}
                  hasApiKey={settings.apiKey.trim().length > 0}
                  activeModel={settings.selectedModel}
                  styleSummaryLabel={styleLabel}
                  onAddFiles={handleAddFiles}
                  onMovePage={handleMovePage}
                  onRotatePage={handleRotatePage}
                  onRemovePage={handleRemovePage}
                  onConvertAll={handleConvertAll}
                  onConvertPending={handleConvertPending}
                  onRetryPage={handleRetryPage}
                  onOpenSettings={() => handleSelectTab('settings')}
                  onLoadDemo={handleLoadDemo}
                  onOpenEditor={() => handleSelectTab('editor')}
                  onSelectForCompare={handleSelectForCompare}
                  uploadNotice={uploadNotice}
                />
              ) : (
                <SourceEditorPanel
                  documentTitle={documentTitle}
                  onTitleChange={setDocumentTitle}
                  source={combinedSource}
                  onSourceChange={setCombinedSource}
                  warnings={warnings}
                  onDismissWarning={handleDismissWarning}
                  isDemoLoaded={isDemoLoaded}
                  onClearDocument={handleClearDocument}
                />
              )}
            </section>

            {/* Right A4 preview (stays crisp white in dark mode and print mode!) */}
            <section
              className={`min-h-0 ${
                mobileView === 'preview' ? 'block' : 'hidden md:block'
              }`}
            >
              <DocumentPreview
                source={combinedSource}
                styleProfile={activeStyle}
                onLoadDemo={handleLoadDemo}
              />
            </section>
          </div>
        )}
      </main>

      {/* Mobile bottom navigation bar (<= 15% viewport height) */}
      <nav
        aria-label="Mobile navigation"
        className="no-print fixed inset-x-0 bottom-0 z-30 flex h-14 md:hidden items-center justify-around border-t border-stone-200 dark:border-zinc-800 bg-white dark:bg-zinc-950"
      >
        {(
          [
            { id: 'photos', label: 'Photos', icon: Images },
            { id: 'editor', label: 'Editor', icon: FileCode2 },
            { id: 'preview', label: 'Preview', icon: Eye },
            { id: 'compare', label: 'Compare', icon: SplitSquareHorizontal },
            { id: 'settings', label: 'Settings', icon: Settings },
          ] as const
        ).map((item) => {
          const Icon = item.icon;
          const isCurrent = mobileView === item.id;
          return (
            <button
              key={item.id}
              type="button"
              onClick={() => {
                setMobileView(item.id);
                if (item.id !== 'preview') {
                  setActiveTab(item.id);
                } else if (activeTab === 'settings' || activeTab === 'compare') {
                  setActiveTab('editor');
                }
              }}
              className={`flex h-full flex-1 flex-col items-center justify-center gap-0.5 text-[11px] font-medium transition-colors ${
                isCurrent
                  ? 'text-[#283668] dark:text-[#8ea2ea]'
                  : 'text-stone-500 dark:text-stone-400'
              }`}
            >
              <Icon className="h-4 w-4" aria-hidden="true" />
              <span>{item.label}</span>
            </button>
          );
        })}
      </nav>
    </div>
  );
}
