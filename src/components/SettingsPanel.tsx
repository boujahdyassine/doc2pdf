import { useRef, useState } from 'react';
import {
  CheckCircle2,
  Eye,
  EyeOff,
  FileDown,
  FileText,
  KeyRound,
  Loader2,
  Moon,
  RefreshCw,
  RotateCcw,
  Search,
  Sliders,
  Sun,
  Trash2,
  Type,
  Upload,
} from 'lucide-react';
import type {
  AppSettings,
  GeminiModelInfo,
  StyleProfile,
  UiFontSize,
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
  onResetDefaults: () => void;
}

export function SettingsPanel({
  settings,
  models,
  onModelsLoaded,
  onUpdateSettings,
  onDeleteKey,
  onRemoveStyleExample,
  onResetDefaults,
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

  const [resetMessage, setResetMessage] = useState('');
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
        model: settings.selectedModel || models[0]?.id || 'gemini-2.5-flash',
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
        text: 'Style example saved. Because photos decide layout by default, enable the checkbox below only if you want its fonts or margins to override.',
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
        model: settings.selectedModel || models[0]?.id || 'gemini-2.5-flash',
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

  const handleResetClick = () => {
    onResetDefaults();
    setStyleMessage(null);
    setResetMessage('Preferences reset to defaults. Your API key and model selection were kept.');
  };

  const activeStyle = settings.styleProfile || DEFAULT_STYLE_PROFILE;
  const isPdfExample =
    settings.styleExampleMimeType === 'application/pdf' ||
    settings.styleExampleName?.toLowerCase().endsWith('.pdf');

  const uiSizes: Array<{ id: UiFontSize; label: string }> = [
    { id: 'sm', label: 'Small' },
    { id: 'md', label: 'Medium' },
    { id: 'lg', label: 'Large' },
  ];

  return (
    <div className="thin-scroll h-full overflow-y-auto px-4 py-5 sm:px-8 sm:py-6">
      <div className="mx-auto max-w-2xl space-y-7 pb-10">
        <div className="flex flex-wrap items-start justify-between gap-4">
          <div>
            <h1 className="text-xl font-semibold tracking-tight text-stone-900 dark:text-stone-100">
              Settings
            </h1>
            <p className="mt-1 text-sm text-stone-600 dark:text-stone-400">
              Configure your Gemini API key, style preferences, workspace appearance, editor, magnifier, and export defaults.
            </p>
          </div>
          <button
            type="button"
            onClick={handleResetClick}
            className="inline-flex h-9 items-center gap-1.5 rounded-md border border-stone-300 dark:border-zinc-700 bg-white dark:bg-zinc-900 px-3 text-xs font-medium text-stone-700 dark:text-stone-200 transition-colors hover:bg-stone-100 dark:hover:bg-zinc-800 shrink-0"
          >
            <RotateCcw className="h-3.5 w-3.5" aria-hidden="true" />
            <span>Reset to defaults</span>
          </button>
        </div>

        {resetMessage && (
          <p
            role="status"
            className="rounded-md border border-emerald-200 dark:border-emerald-900/60 bg-emerald-50 dark:bg-emerald-950/30 px-3.5 py-2 text-xs text-emerald-800 dark:text-emerald-300"
          >
            {resetMessage}
          </p>
        )}

        {/* 1. API and model */}
        <section className="space-y-4 border-t border-stone-200 dark:border-zinc-800 pt-6">
          <div className="flex items-start gap-3">
            <KeyRound
              className="mt-0.5 h-5 w-5 shrink-0 text-stone-500 dark:text-stone-400"
              aria-hidden="true"
            />
            <div>
              <h2 className="text-base font-semibold text-stone-900 dark:text-stone-100">
                API and model
              </h2>
              <p className="mt-1 text-sm text-stone-600 dark:text-stone-400">
                Your Google AI Studio (Gemini) API key is saved only in this browser&apos;s local storage and sent directly to Google Gemini over HTTPS — there is no backend server. Never put your key in code or on GitHub.
              </p>
            </div>
          </div>

          <div className="space-y-3">
            <label
              htmlFor="gemini-api-key-input"
              className="block text-xs font-medium text-stone-700 dark:text-stone-300"
            >
              Gemini API Key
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

            <div className="pt-2">
              <label
                htmlFor="model-select"
                className="block text-xs font-medium text-stone-700 dark:text-stone-300 mb-1.5"
              >
                Vision Model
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
              <p className="mt-1.5 text-xs text-stone-500 dark:text-stone-400">
                {models.length > 0
                  ? models.find((m) => m.id === settings.selectedModel)?.tierNote ||
                    models[0]?.tierNote
                  : 'Google’s model list API does not indicate whether a model is free or paid for your key. Check Google AI Studio pricing if you hit quota limits.'}
              </p>
              <p className="mt-2 rounded border border-stone-200 dark:border-zinc-800 bg-stone-50 dark:bg-zinc-900/60 px-3 py-2 text-xs text-stone-600 dark:text-stone-400">
                To run a real Gemini test: paste your key above, click <strong>Test key</strong>, pick a vision model, then upload your exam photo(s) in <strong>Photos</strong> and click <strong>Convert</strong>. Your key never leaves this browser.
              </p>
            </div>
          </div>
        </section>

        {/* 2. Style example */}
        <section className="space-y-4 border-t border-stone-200 dark:border-zinc-800 pt-6">
          <div className="flex items-start gap-3">
            <FileText
              className="mt-0.5 h-5 w-5 shrink-0 text-stone-500 dark:text-stone-400"
              aria-hidden="true"
            />
            <div>
              <h2 className="text-base font-semibold text-stone-900 dark:text-stone-100">
                Style example
              </h2>
              <p className="mt-1 text-sm text-stone-600 dark:text-stone-400">
                Each uploaded photo always decides its own layout, columns, borders, alignment, and headers. A style example never copies text, titles, or filenames, and overrides are disabled by default.
              </p>
            </div>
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
                      ? settings.styleExampleName || 'Custom style saved'
                      : 'Photo-first academic style (default)'}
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

            <label className="flex items-start gap-2.5 rounded border border-stone-200 dark:border-zinc-800 bg-stone-50/70 dark:bg-zinc-950/60 p-3 text-xs text-stone-700 dark:text-stone-300 cursor-pointer">
              <input
                type="checkbox"
                checked={settings.applyStyleExample}
                onChange={(e) => onUpdateSettings({ applyStyleExample: e.target.checked })}
                className="mt-0.5 rounded border-stone-300 text-[#283668] focus:ring-[#283668]"
              />
              <span>
                <strong className="font-medium text-stone-900 dark:text-stone-100">
                  Apply style example overrides
                </strong>{' '}
                (off by default — photo decides layout). When enabled, typography and numbering rules from the uploaded example may override the photo&apos;s formatting.
              </span>
            </label>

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
                      text: 'Style example removed. Reverted to photo-first defaults.',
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

        {/* 3. Appearance */}
        <section className="space-y-4 border-t border-stone-200 dark:border-zinc-800 pt-6">
          <div className="flex items-start gap-3">
            <Sliders
              className="mt-0.5 h-5 w-5 shrink-0 text-stone-500 dark:text-stone-400"
              aria-hidden="true"
            />
            <div>
              <h2 className="text-base font-semibold text-stone-900 dark:text-stone-100">
                Appearance
              </h2>
              <p className="mt-1 text-sm text-stone-600 dark:text-stone-400">
                Affects only the workspace interface. The previewed and exported A4 document always stays crisp white.
              </p>
            </div>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
            <div className="space-y-2">
              <span className="block text-xs font-medium text-stone-700 dark:text-stone-300">
                Theme
              </span>
              <div
                role="radiogroup"
                aria-label="Website theme"
                className="inline-flex w-full items-center rounded-md border border-stone-200 dark:border-zinc-700 bg-stone-100 dark:bg-zinc-900 p-1"
              >
                <button
                  type="button"
                  role="radio"
                  aria-checked={settings.theme === 'light'}
                  onClick={() => onUpdateSettings({ theme: 'light' })}
                  className={`flex-1 inline-flex items-center justify-center gap-2 rounded px-3 py-1.5 text-sm font-medium transition-colors ${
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
                  className={`flex-1 inline-flex items-center justify-center gap-2 rounded px-3 py-1.5 text-sm font-medium transition-colors ${
                    settings.theme === 'dark'
                      ? 'bg-white text-stone-900 shadow-sm dark:bg-zinc-700 dark:text-white'
                      : 'text-stone-600 hover:text-stone-900 dark:text-stone-400 dark:hover:text-stone-100'
                  }`}
                >
                  <Moon className="h-4 w-4" aria-hidden="true" />
                  <span>Dark</span>
                </button>
              </div>
            </div>

            <div className="space-y-2">
              <span className="block text-xs font-medium text-stone-700 dark:text-stone-300">
                Interface text size
              </span>
              <div
                role="radiogroup"
                aria-label="Interface text size"
                className="inline-flex w-full items-center rounded-md border border-stone-200 dark:border-zinc-700 bg-stone-100 dark:bg-zinc-900 p-1"
              >
                {uiSizes.map((sz) => (
                  <button
                    key={sz.id}
                    type="button"
                    role="radio"
                    aria-checked={settings.uiFontSize === sz.id}
                    onClick={() => onUpdateSettings({ uiFontSize: sz.id })}
                    className={`flex-1 rounded px-2 py-1.5 text-sm font-medium transition-colors ${
                      settings.uiFontSize === sz.id
                        ? 'bg-white text-stone-900 shadow-sm dark:bg-zinc-700 dark:text-white'
                        : 'text-stone-600 hover:text-stone-900 dark:text-stone-400 dark:hover:text-stone-100'
                    }`}
                  >
                    {sz.label}
                  </button>
                ))}
              </div>
            </div>
          </div>
        </section>

        {/* 4. Editor */}
        <section className="space-y-4 border-t border-stone-200 dark:border-zinc-800 pt-6">
          <div className="flex items-start gap-3">
            <Type
              className="mt-0.5 h-5 w-5 shrink-0 text-stone-500 dark:text-stone-400"
              aria-hidden="true"
            />
            <div>
              <h2 className="text-base font-semibold text-stone-900 dark:text-stone-100">
                Editor
              </h2>
              <p className="mt-1 text-sm text-stone-600 dark:text-stone-400">
                Customize typography and line wrapping in the LaTeX source editor.
              </p>
            </div>
          </div>

          <div className="rounded-md border border-stone-200 dark:border-zinc-800 bg-white dark:bg-zinc-900 p-4 space-y-4">
            <div className="space-y-1.5">
              <div className="flex items-center justify-between text-xs">
                <label
                  htmlFor="editor-font-size"
                  className="font-medium text-stone-700 dark:text-stone-300"
                >
                  Editor font size
                </label>
                <span className="font-code tabular-nums text-stone-600 dark:text-stone-400">
                  {settings.editorFontSize} px
                </span>
              </div>
              <input
                id="editor-font-size"
                type="range"
                min={11}
                max={18}
                step={1}
                value={settings.editorFontSize}
                onChange={(e) => onUpdateSettings({ editorFontSize: Number(e.target.value) })}
                className="w-full accent-[#283668] dark:accent-[#8ea2ea]"
              />
              <div className="flex justify-between text-[11px] text-stone-400 tabular-nums">
                <span>11 px</span>
                <span>18 px</span>
              </div>
            </div>

            <label className="flex items-center justify-between gap-4 border-t border-stone-200 dark:border-zinc-800 pt-3 text-sm text-stone-700 dark:text-stone-300 cursor-pointer">
              <div>
                <span className="block font-medium text-stone-900 dark:text-stone-100">
                  Line wrapping
                </span>
                <span className="block text-xs text-stone-500 dark:text-stone-400">
                  Wrap long LaTeX lines to fit the editor width instead of scrolling horizontally.
                </span>
              </div>
              <input
                type="checkbox"
                checked={settings.editorWordWrap}
                onChange={(e) => onUpdateSettings({ editorWordWrap: e.target.checked })}
                className="h-4 w-4 rounded border-stone-300 text-[#283668] focus:ring-[#283668]"
              />
            </label>
          </div>
        </section>

        {/* 5. Magnifier */}
        <section className="space-y-4 border-t border-stone-200 dark:border-zinc-800 pt-6">
          <div className="flex items-start gap-3">
            <Search
              className="mt-0.5 h-5 w-5 shrink-0 text-stone-500 dark:text-stone-400"
              aria-hidden="true"
            />
            <div>
              <h2 className="text-base font-semibold text-stone-900 dark:text-stone-100">
                Magnifier
              </h2>
              <p className="mt-1 text-sm text-stone-600 dark:text-stone-400">
                Tune the synchronized hover lens used on the Compare page.
              </p>
            </div>
          </div>

          <div className="rounded-md border border-stone-200 dark:border-zinc-800 bg-white dark:bg-zinc-900 p-4 space-y-4">
            <div className="space-y-1.5">
              <div className="flex items-center justify-between text-xs">
                <label
                  htmlFor="magnifier-size"
                  className="font-medium text-stone-700 dark:text-stone-300"
                >
                  Magnifier size
                </label>
                <span className="font-code tabular-nums text-stone-600 dark:text-stone-400">
                  {settings.magnifierSize} px
                </span>
              </div>
              <input
                id="magnifier-size"
                type="range"
                min={140}
                max={320}
                step={10}
                value={settings.magnifierSize}
                onChange={(e) => onUpdateSettings({ magnifierSize: Number(e.target.value) })}
                className="w-full accent-[#283668] dark:accent-[#8ea2ea]"
              />
              <div className="flex justify-between text-[11px] text-stone-400 tabular-nums">
                <span>140 px</span>
                <span>320 px</span>
              </div>
            </div>

            <div className="space-y-1.5 border-t border-stone-200 dark:border-zinc-800 pt-3">
              <div className="flex items-center justify-between text-xs">
                <label
                  htmlFor="magnifier-zoom"
                  className="font-medium text-stone-700 dark:text-stone-300"
                >
                  Magnifier zoom level
                </label>
                <span className="font-code tabular-nums text-stone-600 dark:text-stone-400">
                  {settings.magnifierZoom.toFixed(2)}×
                </span>
              </div>
              <input
                id="magnifier-zoom"
                type="range"
                min={1.5}
                max={4.5}
                step={0.25}
                value={settings.magnifierZoom}
                onChange={(e) => onUpdateSettings({ magnifierZoom: Number(e.target.value) })}
                className="w-full accent-[#283668] dark:accent-[#8ea2ea]"
              />
              <div className="flex justify-between text-[11px] text-stone-400 tabular-nums">
                <span>1.5×</span>
                <span>4.5×</span>
              </div>
            </div>
          </div>
        </section>

        {/* 6. Export */}
        <section className="space-y-4 border-t border-stone-200 dark:border-zinc-800 pt-6">
          <div className="flex items-start gap-3">
            <FileDown
              className="mt-0.5 h-5 w-5 shrink-0 text-stone-500 dark:text-stone-400"
              aria-hidden="true"
            />
            <div>
              <h2 className="text-base font-semibold text-stone-900 dark:text-stone-100">
                Export
              </h2>
              <p className="mt-1 text-sm text-stone-600 dark:text-stone-400">
                Control default A4 preview zoom, single-page fitting, and embedded figure crops in PDF and Word exports.
              </p>
            </div>
          </div>

          <div className="rounded-md border border-stone-200 dark:border-zinc-800 bg-white dark:bg-zinc-900 p-4 space-y-4">
            <div className="space-y-1.5">
              <div className="flex items-center justify-between text-xs">
                <label
                  htmlFor="default-preview-zoom"
                  className="font-medium text-stone-700 dark:text-stone-300"
                >
                  Default preview zoom
                </label>
                <span className="font-code tabular-nums text-stone-600 dark:text-stone-400">
                  {Math.round(settings.defaultPreviewZoom * 100)}%
                </span>
              </div>
              <input
                id="default-preview-zoom"
                type="range"
                min={0.6}
                max={1.2}
                step={0.04}
                value={settings.defaultPreviewZoom}
                onChange={(e) =>
                  onUpdateSettings({ defaultPreviewZoom: Number(e.target.value) })
                }
                className="w-full accent-[#283668] dark:accent-[#8ea2ea]"
              />
              <div className="flex justify-between text-[11px] text-stone-400 tabular-nums">
                <span>60%</span>
                <span>120%</span>
              </div>
            </div>

            <label className="flex items-center justify-between gap-4 border-t border-stone-200 dark:border-zinc-800 pt-3 text-sm text-stone-700 dark:text-stone-300 cursor-pointer">
              <div>
                <span className="block font-medium text-stone-900 dark:text-stone-100">
                  Fit each photo onto one A4 page
                </span>
                <span className="block text-xs text-stone-500 dark:text-stone-400">
                  Automatically scales font size and spacing down gently so 1 photographed page equals 1 A4 page.
                </span>
              </div>
              <input
                type="checkbox"
                checked={settings.autoFitOnePage}
                onChange={(e) => onUpdateSettings({ autoFitOnePage: e.target.checked })}
                className="h-4 w-4 rounded border-stone-300 text-[#283668] focus:ring-[#283668]"
              />
            </label>

            <label className="flex items-center justify-between gap-4 border-t border-stone-200 dark:border-zinc-800 pt-3 text-sm text-stone-700 dark:text-stone-300 cursor-pointer">
              <div>
                <span className="block font-medium text-stone-900 dark:text-stone-100">
                  Embed cropped logos and figures
                </span>
                <span className="block text-xs text-stone-500 dark:text-stone-400">
                  Include enhanced cropped diagrams and faculty logos in downloaded PDF and Word files.
                </span>
              </div>
              <input
                type="checkbox"
                checked={settings.exportEmbedCrops}
                onChange={(e) => onUpdateSettings({ exportEmbedCrops: e.target.checked })}
                className="h-4 w-4 rounded border-stone-300 text-[#283668] focus:ring-[#283668]"
              />
            </label>
          </div>
        </section>

        {/* Bottom Reset Confirmation Note */}
        <div className="flex flex-wrap items-center justify-between gap-3 border-t border-stone-200 dark:border-zinc-800 pt-5 text-xs text-stone-500 dark:text-stone-400">
          <span>All settings persist automatically in this browser&apos;s local storage.</span>
          <button
            type="button"
            onClick={handleResetClick}
            className="underline underline-offset-2 hover:text-stone-900 dark:hover:text-stone-100"
          >
            Reset preferences (keeps API key)
          </button>
        </div>
      </div>
    </div>
  );
}
