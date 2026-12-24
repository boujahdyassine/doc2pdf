import {
  DEFAULT_SETTINGS,
  DEFAULT_STYLE_PROFILE,
  type AppSettings,
  type SavedWorkspace,
  type UiFontSize,
} from '../../core/documentModel';
import type { DocumentRepository, SettingsRepository } from './types';

const SETTINGS_KEY = 'foliomath:settings:v1';
const WORKSPACE_KEY = 'foliomath:workspace:v1';

function safeReadJson<T>(key: string): T | null {
  try {
    const raw = window.localStorage.getItem(key);
    if (!raw) return null;
    return JSON.parse(raw) as T;
  } catch {
    return null;
  }
}

function safeWriteJson(key: string, value: unknown): void {
  try {
    window.localStorage.setItem(key, JSON.stringify(value));
  } catch {
    // Gracefully handle private browsing or quota exhaustion
  }
}

function clamp(n: unknown, min: number, max: number, fallback: number): number {
  const num = typeof n === 'number' && Number.isFinite(n) ? n : fallback;
  return Math.max(min, Math.min(max, num));
}

function normalizeUiFontSize(val: unknown): UiFontSize {
  if (val === 'sm' || val === 'md' || val === 'lg') return val;
  return DEFAULT_SETTINGS.uiFontSize;
}

export class LocalStorageSettingsRepository implements SettingsRepository {
  loadSettings(): AppSettings {
    const stored = safeReadJson<Partial<AppSettings>>(SETTINGS_KEY);
    if (!stored) return { ...DEFAULT_SETTINGS, styleProfile: { ...DEFAULT_STYLE_PROFILE } };

    return {
      apiKey: typeof stored.apiKey === 'string' ? stored.apiKey : '',
      selectedModel: typeof stored.selectedModel === 'string' ? stored.selectedModel : '',
      theme: stored.theme === 'dark' ? 'dark' : 'light',
      applyStyleExample:
        typeof stored.applyStyleExample === 'boolean' ? stored.applyStyleExample : false,
      styleProfile:
        stored.styleProfile && typeof stored.styleProfile === 'object'
          ? {
              ...DEFAULT_STYLE_PROFILE,
              ...stored.styleProfile,
              marginsMm: {
                ...DEFAULT_STYLE_PROFILE.marginsMm,
                ...(stored.styleProfile.marginsMm || {}),
              },
            }
          : { ...DEFAULT_STYLE_PROFILE },
      styleExampleDataUrl:
        typeof stored.styleExampleDataUrl === 'string'
          ? stored.styleExampleDataUrl
          : undefined,
      styleExampleMimeType:
        typeof stored.styleExampleMimeType === 'string'
          ? stored.styleExampleMimeType
          : undefined,
      styleExampleName:
        typeof stored.styleExampleName === 'string' ? stored.styleExampleName : undefined,
      uiFontSize: normalizeUiFontSize(stored.uiFontSize),
      editorFontSize: clamp(stored.editorFontSize, 11, 18, DEFAULT_SETTINGS.editorFontSize),
      editorWordWrap:
        typeof stored.editorWordWrap === 'boolean'
          ? stored.editorWordWrap
          : DEFAULT_SETTINGS.editorWordWrap,
      defaultPreviewZoom: clamp(
        stored.defaultPreviewZoom,
        0.55,
        1.3,
        DEFAULT_SETTINGS.defaultPreviewZoom
      ),
      magnifierSize: clamp(stored.magnifierSize, 140, 320, DEFAULT_SETTINGS.magnifierSize),
      magnifierZoom: clamp(stored.magnifierZoom, 1.5, 4.5, DEFAULT_SETTINGS.magnifierZoom),
      exportEmbedCrops:
        typeof stored.exportEmbedCrops === 'boolean'
          ? stored.exportEmbedCrops
          : DEFAULT_SETTINGS.exportEmbedCrops,
      autoFitOnePage:
        typeof stored.autoFitOnePage === 'boolean'
          ? stored.autoFitOnePage
          : DEFAULT_SETTINGS.autoFitOnePage,
    };
  }

  saveSettings(settings: AppSettings): void {
    try {
      window.localStorage.setItem(SETTINGS_KEY, JSON.stringify(settings));
    } catch {
      const compact: AppSettings = {
        ...settings,
        styleExampleDataUrl: undefined,
      };
      safeWriteJson(SETTINGS_KEY, compact);
    }
  }

  clearApiKey(): AppSettings {
    const current = this.loadSettings();
    const updated: AppSettings = { ...current, apiKey: '' };
    this.saveSettings(updated);
    return updated;
  }

  clearStyleExample(): AppSettings {
    const current = this.loadSettings();
    const updated: AppSettings = {
      ...current,
      applyStyleExample: false,
      styleProfile: { ...DEFAULT_STYLE_PROFILE },
      styleExampleDataUrl: undefined,
      styleExampleMimeType: undefined,
      styleExampleName: undefined,
    };
    this.saveSettings(updated);
    return updated;
  }

  resetPreferencesKeepApiKey(): AppSettings {
    const current = this.loadSettings();
    const updated: AppSettings = {
      ...DEFAULT_SETTINGS,
      apiKey: current.apiKey,
      selectedModel: current.selectedModel,
      styleProfile: { ...DEFAULT_STYLE_PROFILE },
    };
    this.saveSettings(updated);
    return updated;
  }
}

export class LocalStorageDocumentRepository implements DocumentRepository {
  loadWorkspace(): SavedWorkspace | null {
    const stored = safeReadJson<SavedWorkspace>(WORKSPACE_KEY);
    if (!stored || typeof stored.combinedSource !== 'string') return null;
    return {
      documentTitle: typeof stored.documentTitle === 'string' ? stored.documentTitle : '',
      combinedSource: stored.combinedSource,
      warnings: Array.isArray(stored.warnings) ? stored.warnings : [],
      isDemoLoaded: Boolean(stored.isDemoLoaded),
      updatedAt: typeof stored.updatedAt === 'string' ? stored.updatedAt : new Date().toISOString(),
    };
  }

  saveWorkspace(workspace: SavedWorkspace): void {
    safeWriteJson(WORKSPACE_KEY, workspace);
  }

  clearWorkspace(): void {
    try {
      window.localStorage.removeItem(WORKSPACE_KEY);
    } catch {
      // ignore
    }
  }
}
