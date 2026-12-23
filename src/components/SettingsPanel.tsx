import { useRef, useState } from 'react';
import {
  CheckCircle2,
  Eye,
  EyeOff,
  FileText,
  KeyRound,
  Loader2,
  Moon,
  RefreshCw,
  Sun,
  Trash2,
  Upload,
} from 'lucide-react';
import type {
  AppSettings,
  GeminiModelInfo,
  StyleProfile,
} from '../core/documentModel';
import { DEFAULT_STYLE_PROFILE } from '../core/documentModel';
import { extractStyleProfile, testApiKey } from '../services/api';
import {
  dataUrlToBase64,
  isSupportedStyleFile,
  readFileAsDataUrl,
} from '../utils/imagePrep';

interface SettingsPanelProps {
  settings: AppSettings;
  models: GeminiModelInfo[];
  onModelsLoaded: (models: GeminiModelInfo[], defaultModel: string) => void;
  onUpdateSettings: (patch: Partial<AppSettings>) => void;
  onDeleteKey: () => void;
  onRemoveStyleExample: () => void;
}

export function SettingsPanel({
  settings,
  models,
  onModelsLoaded,
  onUpdateSettings,
  onDeleteKey,
  onRemoveStyleExample,
}: SettingsPanelProps) {
  const [showKey, setShowKey] = useState(false);
  const [testingKey, setTestingKey] = useState(false);
  const [keyStatus, setKeyStatus] = useState<{
    kind: 'success' | 'error';
    text: string;
  } | null>(null);

  const [extractingStyle, setExtractingStyle] = useState(false);
  const [styleMessage, setStyleMessage] = useState<{
    kind: 'success' | 'error';
    text: string;
  } | null>(null);

  const styleInputRef = useRef<HTMLInputElement>(null);

  const handleTestKey = async () => {
    const trimmed = settings.apiKey.trim();
    if (!trimmed) {
      setKeyStatus({
        kind: 'error',
        text: 'Paste your Google AI Studio (Gemini) API key first.',
      });
      return;
    }

    setTestingKey(true);
    setKeyStatus(null);
    try {
      const result = await testApiKey(trimmed);
      onModelsLoaded(result.models, result.defaultModel);
      setKeyStatus({
        kind: 'success',
        text: `Key is valid. Loaded ${result.models.length} image-capable models.`,
      });
    } catch (err) {
      setKeyStatus({
        kind: 'error',
        text: err instanceof Error ? err.message : 'Unable to verify API key.',
      });
    } finally {
      setTestingKey(false);
    }
  };

  const handleDeleteKey = () => {
    onDeleteKey();
    setKeyStatus({
      kind: 'success',
      text: 'API key removed from this browser.',
    });
  };

  const handleStyleUpload = async (file: File) => {
    if (!isSupportedStyleFile(file)) {
      setStyleMessage({
        kind: 'error',
        text: 'Please upload a JPG, PNG, WebP image or a PDF file.',
      });
      return;
    }

    setExtractingStyle(true);
    setStyleMessage(null);
    try {
      const dataUrl = await readFileAsDataUrl(file);
      const { base64, mimeType } = dataUrlToBase64(dataUrl);

      if (!settings.apiKey.trim()) {
        // Save file locally so it can be analyzed once a key is tested,
        // and clearly explain what happened.
        onUpdateSettings({
          styleExampleDataUrl: dataUrl,
          styleExampleMimeType: mimeType || file.type,
          styleExampleName: file.name,
        });
        setStyleMessage({
          kind: 'error',
          text: 'Example saved. Add and test your Gemini API key above, then click "Analyze layout" to extract its typography.',
        });
        return;
      }

      const extracted: StyleProfile = await extractStyleProfile({
        apiKey: settings.apiKey,
        model: settings.selectedModel || models[0]?.id || 'gemini-helium',
        base64Data: base64,
        mimeType: file.name.toLowerCase().endsWith('.pdf')
          ? 'application/pdf'
          : mimeType || file.type || 'image/jpeg',
        fileName: file.name,
      });

      onUpdateSettings({
        styleProfile: extracted,
        styleExampleDataUrl: dataUrl,
        styleExampleMimeType: file.name.toLowerCase().endsWith('.pdf')
          ? 'application/pdf'
          : mimeType || file.type,
        styleExampleName: file.name,
      });

      setStyleMessage({
        kind: 'success',
        text: 'Layout and typography extracted and saved. It will be reused for every conversion until replaced or removed.',
      });
    } catch (err) {
      setStyleMessage({
        kind: 'error',
        text: err instanceof Error ? err.message : 'Failed to analyze style example.',
      });
    } finally {
      setExtractingStyle(false);
    }
  };

  const handleReanalyzeSavedStyle = async () => {
    if (!settings.styleExampleDataUrl || !settings.apiKey.trim()) return;
    setExtractingStyle(true);
    setStyleMessage(null);
    try {
      const { base64, mimeType } = dataUrlToBase64(settings.styleExampleDataUrl);
      const extracted = await extractStyleProfile({
        apiKey: settings.apiKey,
        model: settings.selectedModel || models[0]?.id || 'gemini-helium',
        base64Data: base64,
        mimeType: settings.styleExampleMimeType || mimeType || 'image/jpeg',
        fileName: settings.styleExampleName || 'style-example',
      });
      onUpdateSettings({ styleProfile: extracted });
      setStyleMessage({
        kind: 'success',
        text: 'Style profile updated from your saved example.',
      });
    } catch (err) {
      setStyleMessage({
        kind: 'error',
        text: err instanceof Error ? err.message : 'Failed to analyze style example.',
      });
    } finally {
      setExtractingStyle(false);
    }
  };

  const activeStyle = settings.styleProfile || DEFAULT_STYLE_PROFILE;
  const isPdfExample =
    settings.styleExampleMimeType === 'application/pdf' ||
    settings.styleExampleName?.toLowerCase().endsWith('.pdf');

  return (
    <div className="thin-scroll h-full overflow-y-auto px-4 py-5 sm:px-8 sm:py-6">
      <div className="mx-auto max-w-2xl space-y-7">
        <div>
          <h1 className="text-xl font-semibold tracking-tight text-stone-900 dark:text-stone-100">
            Settings
          </h1>
          <p className="mt-1 text-sm text-stone-600 dark:text-stone-400">
            Configure your Gemini API key, model, reusable style example, and website appearance.
          </p>
        </div>

        {/* 1. API Key */}
        <section className="space-y-4 border-t border-stone-200 dark:border-zinc-800 pt-6">
          <div className="flex items-start gap-3">
            <KeyRound
              className="mt-0.5 h-5 w-5 shrink-0 text-stone-500 dark:text-stone-400"
              aria-hidden="true"
            />
            <div>
              <h2 className="text-base font-semibold text-stone-900 dark:text-stone-100">
                Google AI Studio (Gemini) API Key
              </h2>
              <p className="mt-1 text-sm text-stone-600 dark:text-stone-400">
                Your key is saved only in this browser&apos;s local storage and sent directly from your browser to Google Gemini over HTTPS — there is no backend server. Never put your key in code or on GitHub, and use this static site for your own personal key only.
              </p>
            </div>
          </div>

          <div className="space-y-3">
            <label
              htmlFor="gemini-api-key-input"
              className="block text-xs font-medium text-stone-700 dark:text-stone-300"
            >
              API Key
            </label>
            <div className="relative flex items-center">
              <input
                id="gemini-api-key-input"
                type={showKey ? 'text' : 'password'}
                value={settings.apiKey}
                onChange={(e) => {
                  onUpdateSettings({ apiKey: e.target.value });
                  if (keyStatus) setKeyStatus(null);
                }}
                placeholder="Paste your Google AI Studio API key"
                autoComplete="off"
                spellCheck={false}
                className="w-full rounded-md border border-stone-300 dark:border-zinc-700 bg-white dark:bg-zinc-900 py-2.5 pl-3 pr-10 font-code text-sm text-stone-900 dark:text-stone-100 focus:border-[#283668] focus:outline-none focus:ring-1 focus:ring-[#283668] dark:focus:border-[#8ea2ea]"
              />
              <button
                type="button"
                onClick={() => setShowKey((v) => !v)}
                aria-label={showKey ? 'Hide API key' : 'Show API key'}
                className="absolute right-2 rounded p-1.5 text-stone-500 hover:text-stone-800 dark:text-stone-400 dark:hover:text-stone-100"
              >
                {showKey ? (
                  <EyeOff className="h-4 w-4" aria-hidden="true" />
                ) : (
                  <Eye className="h-4 w-4" aria-hidden="true" />
                )}
              </button>
            </div>

            <div className="flex flex-wrap items-center gap-2.5">
              <button
                type="button"
                onClick={handleTestKey}
                disabled={testingKey}
                className="inline-flex h-9 items-center gap-2 rounded-md bg-[#283668] px-4 text-sm font-medium text-white transition-colors hover:bg-[#1d2850] disabled:opacity-50 dark:bg-[#3b52a0] dark:hover:bg-[#4b63b8]"
              >
                {testingKey && <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" />}
                <span>Test key</span>
              </button>

              <button
                type="button"
                onClick={handleDeleteKey}
                disabled={!settings.apiKey}
                className="inline-flex h-9 items-center gap-1.5 rounded-md border border-stone-300 dark:border-zinc-700 bg-white dark:bg-zinc-900 px-3.5 text-sm font-medium text-stone-700 dark:text-stone-200 transition-colors hover:border-red-300 hover:text-red-700 dark:hover:border-red-800 dark:hover:text-red-400 disabled:opacity-40"
              >
                <Trash2 className="h-3.5 w-3.5" aria-hidden="true" />
                <span>Delete key</span>
              </button>
            </div>

            {keyStatus && (
              <p
                role="status"
                className={`text-sm ${
                  keyStatus.kind === 'success'
                    ? 'text-emerald-700 dark:text-emerald-400'
                    : 'text-red-700 dark:text-red-400'
                }`}
              >
                {keyStatus.text}
              </p>
            )}
          </div>
        </section>

        {/* 2. Model selection */}
        <section className="space-y-3 border-t border-stone-200 dark:border-zinc-800 pt-6">
          <h2 className="text-base font-semibold text-stone-900 dark:text-stone-100">
            Vision Model
          </h2>
          <p className="text-sm text-stone-600 dark:text-stone-400">
            Populated from models your key can access that accept image inputs. Because Google&apos;s model list API does not indicate whether a model is free or paid for your key, check Google AI Studio pricing if you hit quota limits.
          </p>

          <div>
            <label
              htmlFor="model-select"
              className="block text-xs font-medium text-stone-700 dark:text-stone-300 mb-1.5"
            >
              Active model
            </label>
            <select
              id="model-select"
              value={settings.selectedModel}
              disabled={models.length === 0}
              onChange={(e) => onUpdateSettings({ selectedModel: e.target.value })}
              className="w-full rounded-md border border-stone-300 dark:border-zinc-700 bg-white dark:bg-zinc-900 px-3 py-2.5 text-sm text-stone-900 dark:text-stone-100 disabled:opacity-50 focus:border-[#283668] focus:outline-none focus:ring-1 focus:ring-[#283668] dark:focus:border-[#8ea2ea]"
            >
              {models.length === 0 ? (
                <option value="">Click &ldquo;Test key&rdquo; above to load available models</option>
              ) : (
                models.map((m) => (
                  <option key={m.id} value={m.id}>
                    {m.displayName} ({m.id}){m.recommended ? ' — Recommended default' : ''}
                  </option>
                ))
              )}
            </select>
            {models.length > 0 && (
              <p className="mt-2 text-xs text-stone-500 dark:text-stone-400">
                {models.find((m) => m.id === settings.selectedModel)?.tierNote ||
                  models[0]?.tierNote}
              </p>
            )}
          </div>
        </section>

        {/* 3. Style Example */}
        <section className="space-y-4 border-t border-stone-200 dark:border-zinc-800 pt-6">
          <div>
            <h2 className="text-base font-semibold text-stone-900 dark:text-stone-100">
              Style Example (Optional)
            </h2>
            <p className="mt-1 text-sm text-stone-600 dark:text-stone-400">
              Upload an image or PDF showing the layout and typography you want. Only layout, fonts, margins, and heading styles are copied — never its text, title, or header. Without one, FolioMath uses a clean LaTeX-like A4 serif style.
            </p>
          </div>

          <input
            ref={styleInputRef}
            type="file"
            accept="image/jpeg,image/png,image/webp,application/pdf,.jpg,.jpeg,.png,.webp,.pdf"
            aria-label="Upload style example image or PDF"
            className="hidden"
            onChange={(e) => {
              const file = e.target.files?.[0];
              if (file) {
                void handleStyleUpload(file);
                e.target.value = '';
              }
            }}
          />

          <div className="rounded-md border border-stone-200 dark:border-zinc-800 bg-white dark:bg-zinc-900 p-4 space-y-4">
            <div className="flex flex-col sm:flex-row sm:items-start gap-4">
              {settings.styleExampleDataUrl && (
                <div className="h-28 w-22 shrink-0 overflow-hidden rounded border border-stone-200 dark:border-zinc-700 bg-stone-50 dark:bg-zinc-800 flex items-center justify-center">
                  {isPdfExample ? (
                    <div className="text-center px-2">
                      <FileText className="mx-auto h-6 w-6 text-stone-500" aria-hidden="true" />
                      <span className="mt-1 block text-[10px] font-medium text-stone-600 dark:text-stone-300">
                        PDF
                      </span>
                    </div>
                  ) : (
                    <img
                      src={settings.styleExampleDataUrl}
                      alt="Uploaded style example preview"
                      referrerPolicy="no-referrer"
                      className="max-h-full max-w-full object-contain"
                    />
                  )}
                </div>
              )}

              <div className="flex-1 min-w-0">
                <div className="flex items-center gap-1.5 text-sm font-medium text-stone-900 dark:text-stone-100">
                  {activeStyle.source === 'extracted' && (
                    <CheckCircle2 className="h-4 w-4 text-emerald-600 dark:text-emerald-400 shrink-0" aria-hidden="true" />
                  )}
                  <span className="truncate">
                    {activeStyle.source === 'extracted'
                      ? settings.styleExampleName || 'Custom style active'
                      : 'Default LaTeX-like style'}
                  </span>
                </div>
                <p className="mt-1 text-xs text-stone-600 dark:text-stone-400 leading-relaxed">
                  {activeStyle.summary}
                </p>
                <p className="mt-2 text-xs text-stone-500 dark:text-stone-400 tabular-nums">
                  {activeStyle.fontFamily === 'serif' ? 'Serif' : 'Sans-serif'} ·{' '}
                  {activeStyle.fontSizePt}pt ·{' '}
                  {activeStyle.titleAlignment === 'center' ? 'Centered title' : 'Left title'} ·{' '}
                  {activeStyle.exerciseHeadingStyle} headings ·{' '}
                  {activeStyle.marginsMm.left}mm margins
                </p>
              </div>
            </div>

            <div className="flex flex-wrap items-center gap-2">
              <button
                type="button"
                disabled={extractingStyle}
                onClick={() => styleInputRef.current?.click()}
                className="inline-flex h-9 items-center gap-1.5 rounded-md border border-stone-300 dark:border-zinc-700 bg-white dark:bg-zinc-950 px-3.5 text-sm font-medium text-stone-800 dark:text-stone-200 hover:bg-stone-50 dark:hover:bg-zinc-800 disabled:opacity-50"
              >
                {extractingStyle ? (
                  <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" />
                ) : (
                  <Upload className="h-4 w-4" aria-hidden="true" />
                )}
                <span>
                  {settings.styleExampleName ? 'Replace example' : 'Upload image or PDF'}
                </span>
              </button>

              {settings.styleExampleDataUrl && settings.apiKey.trim() && (
                <button
                  type="button"
                  disabled={extractingStyle}
                  onClick={handleReanalyzeSavedStyle}
                  className="inline-flex h-9 items-center gap-1.5 rounded-md border border-stone-300 dark:border-zinc-700 px-3 text-sm font-medium text-stone-700 dark:text-stone-200 hover:bg-stone-50 dark:hover:bg-zinc-800 disabled:opacity-50"
                >
                  <RefreshCw className="h-3.5 w-3.5" aria-hidden="true" />
                  <span>Analyze layout</span>
                </button>
              )}

              {(settings.styleExampleName || activeStyle.source === 'extracted') && (
                <button
                  type="button"
                  disabled={extractingStyle}
                  onClick={() => {
                    onRemoveStyleExample();
                    setStyleMessage({
                      kind: 'success',
                      text: 'Style example removed. Reverted to the default LaTeX-like A4 layout.',
                    });
                  }}
                  className="inline-flex h-9 items-center gap-1.5 rounded-md px-3 text-sm font-medium text-stone-500 hover:text-red-700 dark:text-stone-400 dark:hover:text-red-400"
                >
                  <Trash2 className="h-3.5 w-3.5" aria-hidden="true" />
                  <span>Remove</span>
                </button>
              )}
            </div>

            {styleMessage && (
              <p
                role="status"
                className={`text-xs ${
                  styleMessage.kind === 'success'
                    ? 'text-emerald-700 dark:text-emerald-400'
                    : 'text-red-700 dark:text-red-400'
                }`}
              >
                {styleMessage.text}
              </p>
            )}
          </div>
        </section>

        {/* 4. Appearance */}
        <section className="space-y-3 border-t border-stone-200 dark:border-zinc-800 pt-6 pb-8">
          <div>
            <h2 className="text-base font-semibold text-stone-900 dark:text-stone-100">
              Website Appearance
            </h2>
            <p className="mt-1 text-sm text-stone-600 dark:text-stone-400">
              Switches only the workspace interface. The previewed and exported PDF always stays crisp white.
            </p>
          </div>

          <div
            role="radiogroup"
            aria-label="Website theme"
            className="inline-flex items-center rounded-md border border-stone-200 dark:border-zinc-700 bg-stone-100 dark:bg-zinc-900 p-1"
          >
            <button
              type="button"
              role="radio"
              aria-checked={settings.theme === 'light'}
              onClick={() => onUpdateSettings({ theme: 'light' })}
              className={`inline-flex items-center gap-2 rounded px-4 py-1.5 text-sm font-medium transition-colors ${
                settings.theme === 'light'
                  ? 'bg-white text-stone-900 shadow-sm dark:bg-zinc-700 dark:text-white'
                  : 'text-stone-600 hover:text-stone-900 dark:text-stone-400 dark:hover:text-stone-100'
              }`}
            >
              <Sun className="h-4 w-4" aria-hidden="true" />
              <span>Light</span>
            </button>
            <button
              type="button"
              role="radio"
              aria-checked={settings.theme === 'dark'}
              onClick={() => onUpdateSettings({ theme: 'dark' })}
              className={`inline-flex items-center gap-2 rounded px-4 py-1.5 text-sm font-medium transition-colors ${
                settings.theme === 'dark'
                  ? 'bg-white text-stone-900 shadow-sm dark:bg-zinc-700 dark:text-white'
                  : 'text-stone-600 hover:text-stone-900 dark:text-stone-400 dark:hover:text-stone-100'
              }`}
            >
              <Moon className="h-4 w-4" aria-hidden="true" />
              <span>Dark</span>
            </button>
          </div>
        </section>
      </div>
    </div>
  );
}
