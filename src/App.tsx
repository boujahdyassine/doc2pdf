import { useCallback, useEffect, useRef, useState } from 'react';
import { Eye, FileCode2, Images, Settings, SplitSquareHorizontal } from 'lucide-react';
import { TopBar, type WorkspaceTab } from './components/TopBar';
import { PhotoQueuePanel } from './components/PhotoQueuePanel';
import { SourceEditorPanel } from './components/SourceEditorPanel';
import { DocumentPreview } from './components/DocumentPreview';
import { CompareView } from './components/CompareView';
import { SettingsPanel } from './components/SettingsPanel';
import { CropAdjustModal } from './components/CropAdjustModal';
import {
  DEFAULT_STYLE_PROFILE,
  type AppSettings,
  type DetectedRegionItem,
  type DocumentAssets,
  type GeminiModelInfo,
  type PageSource,
  type TypoWarning,
} from './core/documentModel';
import { combinePageSources, countIllegibleMarkers } from './core/latexParser';
import {
  structuredLayoutToSource,
  syncPagesFromCombinedSource,
} from './core/structuredLayout';
import { DEMO_DOCUMENT_SOURCE, DEMO_DOCUMENT_TITLE, DEMO_WARNINGS } from './core/demoData';
import { documentRepo, settingsRepo } from './services/storage';
import { convertPhotoPage, fetchAccessibleModels } from './services/api';
import {
  isSupportedImageFile,
  prepareImageForConversion,
  readFileAsDataUrl,
} from './utils/imagePrep';
import { cropAndEnhanceRegion } from './utils/imageCrop';

const DEFAULT_FALLBACK_MODEL = 'gemini-2.5-flash';
const DEFAULT_CROP_PAD_PCT = 0.002;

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
  const [cropModalPageId, setCropModalPageId] = useState<string | null>(null);
  const [isConverting, setIsConverting] = useState(false);

  const [documentTitle, setDocumentTitle] = useState<string>('');
  const [combinedSource, setCombinedSource] = useState<string>('');
  const [warnings, setWarnings] = useState<TypoWarning[]>([]);
  const [assets, setAssets] = useState<DocumentAssets>({});
  const [isDemoLoaded, setIsDemoLoaded] = useState(false);

  const [showPreview, setShowPreview] = useState(true);
  const [splitWidthPx, setSplitWidthPx] = useState<number>(480);
  const [isResizingSplit, setIsResizingSplit] = useState(false);
  const [autosaveStatus, setAutosaveStatus] = useState<'saved' | 'saving'>('saved');
  const [workspaceHydrated, setWorkspaceHydrated] = useState(false);

  const [uploadNotice, setUploadNotice] = useState('');
  const [globalError, setGlobalError] = useState('');

  const pagesRef = useRef<PageSource[]>([]);
  pagesRef.current = pages;
  const combinedSourceRef = useRef<string>('');
  combinedSourceRef.current = combinedSource;
  const splitContainerRef = useRef<HTMLDivElement>(null);

  // Restore full workspace (including uploaded photos, crops, assets, and edits) from IndexedDB
  useEffect(() => {
    let active = true;
    documentRepo
      .loadFullWorkspace()
      .then((saved) => {
        if (!active) return;
        if (saved) {
          let restoredSource = saved.combinedSource;
          if (/% --- Page [2-9]\d*:/.test(restoredSource)) {
            restoredSource = restoredSource.replace(
              /(\S[^\n]*\n\n)(% --- Page [2-9]\d*:[^\n]*---\n\\(?:logo|header)\{)/g,
              (match, before: string, marker: string) =>
                /\\(?:newpage|pagebreak)\s*$/.test(before) ? match : `${before}\\newpage\n\n${marker}`
            );
          }
          setDocumentTitle(saved.documentTitle);
          setCombinedSource(restoredSource);
          setWarnings(saved.warnings);
          setIsDemoLoaded(saved.isDemoLoaded);
          setAssets(saved.assets || {});
          const restoredPages = Array.isArray(saved.pages) ? saved.pages : [];
          setPages(restoredPages);
          if (restoredPages.length > 0) {
            setComparePageId(restoredPages[0].id);
          }
        }
      })
      .catch(() => {
        // Ignore IDB errors and fall back to fresh empty workspace
      })
      .finally(() => {
        if (active) setWorkspaceHydrated(true);
      });
    return () => {
      active = false;
    };
  }, []);

  // Sync Tailwind v4 .dark class and UI font size class on <html>
  useEffect(() => {
    const root = document.documentElement;
    if (settings.theme === 'dark') {
      root.classList.add('dark');
    } else {
      root.classList.remove('dark');
    }
    root.classList.remove('ui-size-sm', 'ui-size-md', 'ui-size-lg');
    root.classList.add(`ui-size-${settings.uiFontSize || 'md'}`);
  }, [settings.theme, settings.uiFontSize]);

  // Persist settings via repository
  useEffect(() => {
    settingsRepo.saveSettings(settings);
  }, [settings]);

  // Persist full workspace (pages, photos, crops, assets, source, warnings) in IndexedDB
  useEffect(() => {
    if (!workspaceHydrated) return;
    setAutosaveStatus('saving');
    const timer = window.setTimeout(() => {
      const syncedPages = syncPagesFromCombinedSource(pagesRef.current, combinedSource);
      documentRepo
        .saveFullWorkspace({
          documentTitle,
          combinedSource,
          warnings,
          isDemoLoaded,
          pages: syncedPages,
          assets,
          updatedAt: new Date().toISOString(),
        })
        .catch(() => {
          // Non-fatal: keep in-memory state working even if storage quota is full
        })
        .finally(() => {
          setAutosaveStatus('saved');
        });
    }, 320);
    return () => window.clearTimeout(timer);
  }, [workspaceHydrated, documentTitle, combinedSource, warnings, isDemoLoaded, pages, assets]);

  // Resizable split pane drag handlers (desktop)
  useEffect(() => {
    if (!isResizingSplit) return;
    const handleMove = (e: PointerEvent) => {
      const container = splitContainerRef.current;
      if (!container) return;
      const rect = container.getBoundingClientRect();
      const maxW = Math.max(360, rect.width - 360);
      const nextW = Math.max(320, Math.min(maxW, Math.round(e.clientX - rect.left)));
      setSplitWidthPx(nextW);
    };
    const handleUp = () => setIsResizingSplit(false);
    document.body.style.userSelect = 'none';
    document.body.style.cursor = 'col-resize';
    window.addEventListener('pointermove', handleMove);
    window.addEventListener('pointerup', handleUp);
    return () => {
      document.body.style.userSelect = '';
      document.body.style.cursor = '';
      window.removeEventListener('pointermove', handleMove);
      window.removeEventListener('pointerup', handleUp);
    };
  }, [isResizingSplit]);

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

  const handleResetDefaults = useCallback(() => {
    const reset = settingsRepo.resetPreferencesKeepApiKey();
    setSettings(reset);
    setSplitWidthPx(480);
    setShowPreview(true);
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
        const synced = syncPagesFromCombinedSource(prev, combinedSourceRef.current);
        const idx = synced.findIndex((p) => p.id === id);
        if (idx === -1) return prev;
        const target = direction === 'up' ? idx - 1 : idx + 1;
        if (target < 0 || target >= synced.length) return synced;
        const copy = [...synced];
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
        const synced = syncPagesFromCombinedSource(prev, combinedSourceRef.current);
        const removed = synced.find((p) => p.id === id);
        if (removed?.assetIds?.length) {
          setAssets((prevAssets) => {
            const copy = { ...prevAssets };
            for (const aid of removed.assetIds!) delete copy[aid];
            return copy;
          });
        }
        const next = synced.filter((p) => p.id !== id);
        if (comparePageId === id) {
          setComparePageId(next[0]?.id || null);
        }
        if (cropModalPageId === id) {
          setCropModalPageId(null);
        }
        if (next.length === 0) {
          setCombinedSource('');
          setWarnings([]);
        } else {
          syncCombinedFromPages(next);
        }
        return next;
      });
    },
    [comparePageId, cropModalPageId, syncCombinedFromPages]
  );

  const handleSaveCropRegion = useCallback(
    (
      pageId: string,
      region: DetectedRegionItem,
      croppedDataUrl: string,
      isNew?: boolean
    ) => {
      setAssets((prev) => ({ ...prev, [region.assetId]: croppedDataUrl }));
      setPages((prev) => {
        const synced = syncPagesFromCombinedSource(prev, combinedSourceRef.current);
        const next = synced.map((p) => {
          if (p.id !== pageId) return p;
          const existing = p.detectedRegions || [];
          const nextRegions =
            isNew || !existing.some((r) => r.id === region.id)
              ? [...existing.filter((r) => r.id !== region.id), region]
              : existing.map((r) => (r.id === region.id ? region : r));
          const nextAssetIds = Array.from(new Set([...(p.assetIds || []), region.assetId]));
          let nextLatex = p.latex || '';
          if (region.kind === 'figure' && nextLatex) {
            const escapedAsset = region.assetId.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
            const figAlignRegex = new RegExp(
              `\\\\begin\\{(figure\\*?|graph|diagram)\\}\\[${escapedAsset}(?:,[^\\]]*)?\\]`,
              'gi'
            );
            nextLatex = nextLatex.replace(
              figAlignRegex,
              (_, envName: string) => `\\begin{${envName}}[${region.assetId},${region.align}]`
            );
          }
          return {
            ...p,
            detectedRegions: nextRegions,
            assetIds: nextAssetIds,
            latex: nextLatex || p.latex,
          };
        });
        syncCombinedFromPages(next);
        return next;
      });
    },
    [syncCombinedFromPages]
  );

  const handleDeleteCropRegion = useCallback(
    (pageId: string, regionId: string) => {
      setPages((prev) => {
        const synced = syncPagesFromCombinedSource(prev, combinedSourceRef.current);
        const targetPage = synced.find((p) => p.id === pageId);
        const removedRegion = targetPage?.detectedRegions?.find((r) => r.id === regionId);
        if (removedRegion) {
          setAssets((prevAssets) => {
            const copy = { ...prevAssets };
            delete copy[removedRegion.assetId];
            return copy;
          });
        }
        const next = synced.map((p) => {
          if (p.id !== pageId) return p;
          const nextRegions = (p.detectedRegions || []).filter((r) => r.id !== regionId);
          const nextAssetIds = removedRegion
            ? (p.assetIds || []).filter((id) => id !== removedRegion.assetId)
            : p.assetIds;
          let nextLatex = p.latex || '';
          if (removedRegion && nextLatex) {
            const escapedAsset = removedRegion.assetId.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
            nextLatex = nextLatex
              .replace(new RegExp(`\\\\logo\\{${escapedAsset}\\}\\s*`, 'g'), '')
              .replace(
                new RegExp(
                  `\\\\begin\\{(?:figure\\*?|graph|diagram)\\}\\[${escapedAsset}[^\\]]*\\][\\s\\S]*?\\\\end\\{(?:figure\\*?|graph|diagram)\\}\\s*`,
                  'gi'
                ),
                ''
              );
          }
          return {
            ...p,
            detectedRegions: nextRegions,
            assetIds: nextAssetIds,
            latex: nextLatex || p.latex,
          };
        });
        syncCombinedFromPages(next);
        return next;
      });
    },
    [syncCombinedFromPages]
  );

  const handleAddLatexReference = useCallback(
    (pageId: string, snippet: string) => {
      setPages((prev) => {
        const synced = syncPagesFromCombinedSource(prev, combinedSourceRef.current);
        const next = synced.map((p) => {
          if (p.id !== pageId) return p;
          const base = p.latex?.trim() ? `${p.latex.trim()}\n\n` : '';
          return { ...p, latex: `${base}${snippet}`, hasManualEdits: true };
        });
        syncCombinedFromPages(next);
        return next;
      });
    },
    [syncCombinedFromPages]
  );

  const runSinglePageConversion = useCallback(
    async (
      page: PageSource,
      pageNumber: number,
      totalPages: number,
      overwriteTitle = false
    ): Promise<PageSource> => {
      const apiKey = settings.apiKey.trim();
      const model = settings.selectedModel || models[0]?.id || DEFAULT_FALLBACK_MODEL;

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
                  progressLabel: 'Transcribing layout and formulas...',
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

        // Crop detected logo banner and physics/math figures tightly from the rotated photo
        const croppedMap: DocumentAssets = {};
        const newAssetIds: string[] = [];
        const detectedRegions: DetectedRegionItem[] = [];
        let logoAssetId: string | undefined;
        const figureIdMap = new Map<
          string,
          { assetId: string; align: 'center' | 'right'; caption?: string }
        >();
        const orderedAssets: Array<{
          assetId: string;
          align: 'center' | 'right';
          caption?: string;
        }> = [];

        if (result.headerBanner?.box_2d || (result.figures && result.figures.length > 0)) {
          setPages((prev) =>
            prev.map((p) =>
              p.id === page.id
                ? {
                    ...p,
                    progress: 82,
                    progressLabel: 'Extracting logos and diagrams...',
                  }
                : p
            )
          );
        }

        if (result.headerBanner?.box_2d) {
          const logoCrop = await cropAndEnhanceRegion(
            prepared.dataUrl,
            result.headerBanner.box_2d,
            { padPct: DEFAULT_CROP_PAD_PCT, maxEdge: 1200, enhance: true }
          );
          if (logoCrop) {
            logoAssetId = `${page.id}_logo`;
            croppedMap[logoAssetId] = logoCrop.dataUrl;
            newAssetIds.push(logoAssetId);
            detectedRegions.push({
              id: 'header',
              assetId: logoAssetId,
              box_2d: result.headerBanner.box_2d,
              kind: 'header',
              align: 'right',
              enhance: true,
            });
          }
        }

        if (result.figures && result.figures.length > 0) {
          const detectedFigures = result.figures;
          for (let fi = 0; fi < detectedFigures.length; fi += 1) {
            const fig: (typeof detectedFigures)[number] = detectedFigures[fi];
            const figCrop = await cropAndEnhanceRegion(prepared.dataUrl, fig.box_2d, {
              padPct: DEFAULT_CROP_PAD_PCT,
              maxEdge: 1000,
              enhance: true,
            });
            if (!figCrop) continue;
            const rawId: string = fig.id || `fig_${fi + 1}`;
            const scopedId = `${page.id}_${rawId}`;
            croppedMap[scopedId] = figCrop.dataUrl;
            newAssetIds.push(scopedId);
            detectedRegions.push({
              id: rawId,
              assetId: scopedId,
              box_2d: fig.box_2d,
              kind: 'figure',
              align: fig.align || 'center',
              caption: fig.caption,
              enhance: true,
            });
            const entry: { assetId: string; align: 'center' | 'right'; caption?: string } = {
              assetId: scopedId,
              align: fig.align || 'center',
              caption: fig.caption,
            };
            figureIdMap.set(rawId, entry);
            orderedAssets.push(entry);
          }
        }

        // Convert structured layout blocks to canonical editable source (fallback to latex if returned)
        let pageLatex = '';
        if (result.layout?.blocks?.length) {
          pageLatex = structuredLayoutToSource(result.layout, {
            logoAssetId,
            figureIdMap,
            orderedFigures: orderedAssets,
          });
        } else {
          pageLatex = (result.latex || '')
            .replace(/^\s*\\documentclass(?:\[[^\]]*\])?\{[^}]*\}\s*$/gm, '')
            .replace(/^\s*\\usepackage(?:\[[^\]]*\])?\{[^}]*\}\s*$/gm, '')
            .replace(/^\s*\\begin\{document\}\s*$/gm, '')
            .replace(/^\s*\\end\{document\}\s*$/gm, '')
            .trim();
          if (logoAssetId) {
            if (/\\logo\{[^}]*\}/.test(pageLatex)) {
              pageLatex = pageLatex.replace(/\\logo\{[^}]*\}/, `\\logo{${logoAssetId}}`);
            } else {
              pageLatex = `\\logo{${logoAssetId}}\n\n${pageLatex}`;
            }
          }
          if (orderedAssets.length > 0) {
            let seqCursor = 0;
            const usedAssets = new Set<string>();
            pageLatex = pageLatex.replace(
              /\\begin\{(figure\*?|graph|diagram)\}(?:\[([^\]]*)\])?/gi,
              (match, envName: string, optRaw?: string) => {
                let matched: { assetId: string; align: 'center' | 'right' } | undefined;
                let explicitAlign: 'center' | 'right' | undefined;
                if (optRaw) {
                  const toks = optRaw
                    .split(',')
                    .map((t) => t.trim())
                    .filter(Boolean);
                  for (const tok of toks) {
                    const low = tok.toLowerCase();
                    if (low === 'right' || low === 'r' || low === 'ci-contre') {
                      explicitAlign = 'right';
                    } else if (low === 'center' || low === 'centered' || low === 'c') {
                      explicitAlign = 'center';
                    } else if (figureIdMap.has(tok)) {
                      matched = figureIdMap.get(tok);
                    }
                  }
                }
                if (!matched) {
                  while (
                    seqCursor < orderedAssets.length &&
                    usedAssets.has(orderedAssets[seqCursor].assetId)
                  ) {
                    seqCursor += 1;
                  }
                  if (seqCursor < orderedAssets.length) {
                    matched = orderedAssets[seqCursor];
                    seqCursor += 1;
                  }
                }
                if (!matched) return match;
                usedAssets.add(matched.assetId);
                const finalAlign = explicitAlign || matched.align || 'center';
                return `\\begin{${envName}}[${matched.assetId},${finalAlign}]`;
              }
            );

            // Auto-pair any cropped figures that Gemini listed in "figures" without referencing in "latex"
            const remaining = orderedAssets.filter((a) => !usedAssets.has(a.assetId));
            if (remaining.length > 0) {
              const chunks = pageLatex.split(/\n{2,}/);
              for (let ri = 0; ri < remaining.length; ri += 1) {
                const fig = remaining[ri];
                const numMatch =
                  fig.assetId.match(/fig[_-]?(\d+)/i) ||
                  (fig.caption || '').match(/figure\s*(\d+)/i);
                const figNum = numMatch ? Number(numMatch[1]) : ri + 1;
                const figStr = `\\begin{figure}[${fig.assetId},${fig.align || 'right'}]{}\n\\end{figure}`;

                let insertIdx = -1;
                if (figNum >= 1) {
                  const exRe = new RegExp(`^\\\\exercice\\{(?:\\\\textit\\{)?\\s*exercice\\s+${figNum}\\b`, 'i');
                  insertIdx = chunks.findIndex((c) => exRe.test(c.trim()));
                  if (insertIdx === -1) {
                    const refRe = new RegExp(`figure\\s*${figNum}\\b`, 'i');
                    const refIdx = chunks.findIndex((c) => refRe.test(c));
                    if (refIdx !== -1) {
                      for (let k = refIdx; k >= 0; k -= 1) {
                        if (chunks[k].trim().startsWith('\\exercice{')) {
                          insertIdx = k;
                          break;
                        }
                      }
                      if (insertIdx === -1) insertIdx = refIdx;
                    }
                  }
                }
                if (insertIdx !== -1) {
                  chunks.splice(insertIdx, 0, figStr);
                } else {
                  chunks.push(figStr);
                }
              }
              pageLatex = chunks.join('\n\n');
            }
          }
        }

        if (!pageLatex.trim()) {
          throw new Error(
            'The model returned no readable content for this photo. Please click Retry or pick another model in Settings.'
          );
        }

        // Update asset dictionary (removing stale crops from a previous run of this same page)
        setAssets((prevAssets) => {
          const nextAssets = { ...prevAssets };
          if (page.assetIds?.length) {
            for (const oldId of page.assetIds) {
              delete nextAssets[oldId];
            }
          }
          return { ...nextAssets, ...croppedMap };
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
          latex: pageLatex,
          warnings: pageWarnings,
          illegibleCount: countIllegibleMarkers(pageLatex),
          assetIds: newAssetIds,
          detectedRegions,
          errorMessage: undefined,
          errorCode: undefined,
          hasManualEdits: false,
          convertedAt: new Date().toISOString(),
        };

        setPages((prev) => prev.map((p) => (p.id === page.id ? updated : p)));

        if (pageNumber === 1) {
          if (overwriteTitle) {
            setDocumentTitle(result.detectedTitle || '');
          } else if (result.detectedTitle) {
            setDocumentTitle((prev) => (prev.trim() ? prev : result.detectedTitle!));
          }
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

    // Never borrow a stale title/filename from a previous document or demo
    setDocumentTitle('');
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
        currentPages.length,
        true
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

    const currentPages = syncPagesFromCombinedSource(
      pagesRef.current,
      combinedSourceRef.current
    );
    const pendingIndices = currentPages
      .map((p, i) => (p.status === 'idle' || p.status === 'error' ? i : -1))
      .filter((i) => i !== -1);

    if (pendingIndices.length === 0) return;

    setIsConverting(true);
    setPages(
      currentPages.map((p) =>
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
        currentPages.length,
        false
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

      const currentPages = syncPagesFromCombinedSource(
        pagesRef.current,
        combinedSourceRef.current
      );
      const idx = currentPages.findIndex((p) => p.id === pageId);
      if (idx === -1) return;

      setIsConverting(true);
      const updated = await runSinglePageConversion(
        currentPages[idx],
        idx + 1,
        currentPages.length,
        false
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
    setAssets({});
    setPages([]);
    setComparePageId(null);
    setCropModalPageId(null);
    setIsDemoLoaded(false);
    void documentRepo.clearFullWorkspace();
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
    settings.applyStyleExample && activeStyle.source === 'extracted'
      ? `Style override (${settings.styleExampleName || 'saved'})`
      : 'Photo decides layout';

  const hasContent = combinedSource.trim().length > 0;
  const cropModalPage = cropModalPageId
    ? pages.find((p) => p.id === cropModalPageId) || null
    : null;
  const desktopShowsPreview = activeTab === 'photos' || showPreview;

  return (
    <div className="flex h-screen flex-col overflow-hidden bg-[#f5f5f2] dark:bg-[#111214] text-stone-900 dark:text-stone-100">
      <TopBar
        activeTab={activeTab}
        onSelectTab={handleSelectTab}
        hasContent={hasContent}
        documentTitle={documentTitle}
        source={combinedSource}
        styleProfile={activeStyle}
        assets={assets}
        applyStyleExample={settings.applyStyleExample}
        autoFitOnePage={settings.autoFitOnePage}
        embedCrops={settings.exportEmbedCrops}
        warningsCount={activeWarningsCount}
        photoCount={pages.length}
        onDownloadError={(msg) => setGlobalError(msg)}
        onPrint={() => {
          setGlobalError('');
          window.print();
        }}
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
              onResetDefaults={handleResetDefaults}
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
              onAdjustCrops={(id) => setCropModalPageId(id)}
              combinedSource={combinedSource}
              styleProfile={activeStyle}
              assets={assets}
              defaultPreviewZoom={settings.defaultPreviewZoom}
              applyStyleExample={settings.applyStyleExample}
              autoFitOnePage={settings.autoFitOnePage}
              magnifierSize={settings.magnifierSize}
              magnifierZoom={settings.magnifierZoom}
              onLoadDemo={handleLoadDemo}
            />
          </div>
        )}

        {(activeTab === 'photos' || activeTab === 'editor') && (
          <div
            ref={splitContainerRef}
            className="flex h-full w-full min-h-0 flex-col md:flex-row"
          >
            {/* Left workspace panel (Photos or Editor) */}
            <section
              style={
                desktopShowsPreview
                  ? { width: undefined, ['--split-w' as string]: `${splitWidthPx}px` }
                  : undefined
              }
              className={`min-h-0 h-full bg-white dark:bg-zinc-950 border-r border-stone-200 dark:border-zinc-800 ${
                desktopShowsPreview
                  ? 'w-full md:w-[var(--split-w)] md:shrink-0'
                  : 'w-full flex-1'
              } ${mobileView === 'preview' ? 'hidden md:block' : 'block'}`}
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
                  onAdjustCrops={(id) => setCropModalPageId(id)}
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
                  editorFontSize={settings.editorFontSize}
                  editorWordWrap={settings.editorWordWrap}
                  showPreview={showPreview}
                  onTogglePreview={() => setShowPreview((v) => !v)}
                  autosaveStatus={autosaveStatus}
                />
              )}
            </section>

            {/* Draggable split divider (desktop only when preview is visible) */}
            {desktopShowsPreview && (
              <div
                role="separator"
                aria-orientation="vertical"
                aria-label="Resize workspace split panels"
                data-dragging={isResizingSplit ? 'true' : 'false'}
                onPointerDown={(e) => {
                  e.preventDefault();
                  setIsResizingSplit(true);
                }}
                onDoubleClick={() => setSplitWidthPx(480)}
                title="Drag to resize panels (double-click to reset)"
                className="split-resizer no-print hidden md:block w-[4px] shrink-0 bg-stone-200/70 dark:bg-zinc-800 transition-colors"
              />
            )}

            {/* Right A4 preview (stays crisp white in dark mode and print mode!) */}
            <section
              className={`min-h-0 h-full min-w-0 flex-1 ${
                mobileView === 'preview'
                  ? 'block'
                  : desktopShowsPreview
                    ? 'hidden md:block'
                    : 'hidden'
              }`}
            >
              <DocumentPreview
                source={combinedSource}
                styleProfile={activeStyle}
                assets={assets}
                defaultZoom={settings.defaultPreviewZoom}
                applyStyleExample={settings.applyStyleExample}
                autoFitOnePage={settings.autoFitOnePage}
                onLoadDemo={handleLoadDemo}
              />
            </section>
          </div>
        )}
      </main>

      {/* Manual Crop Adjuster Modal */}
      {cropModalPage && (
        <CropAdjustModal
          page={cropModalPage}
          onClose={() => setCropModalPageId(null)}
          onSaveRegion={handleSaveCropRegion}
          onDeleteRegion={handleDeleteCropRegion}
          onAddLatexReference={handleAddLatexReference}
        />
      )}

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
