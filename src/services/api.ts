import type { DocumentAssets, GeminiModelInfo, StyleProfile } from '../core/documentModel';
import type { StructuredPageLayout } from '../core/structuredLayout';
import { exportToLatex } from '../core/texExporter';
import {
  type DetectedFigureRegion,
  type DetectedHeaderBanner,
  extractStyleFromExampleBrowser,
  GeminiClientError,
  listAccessibleImageModelsBrowser,
  transcribePageImageBrowser,
} from './geminiBrowser';
import { generateDocxBlobBrowser } from './exporters/docxBrowserExporter';
import { generatePdfBlobBrowser } from './exporters/pdfBrowserExporter';
import { printTypstPdf } from './typstEngine';

export { GeminiClientError as ApiError };

function safeFileSlug(title: string | undefined, ext: string): string {
  const base = (title || 'foliomath-document')
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/[^a-zA-Z0-9-_]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 64)
    .toLowerCase();
  return `${base || 'foliomath-document'}.${ext}`;
}

function triggerBlobDownload(blob: Blob, filename: string): void {
  const url = URL.createObjectURL(blob);
  const anchor = document.createElement('a');
  anchor.href = url;
  anchor.download = filename;
  document.body.appendChild(anchor);
  anchor.click();
  anchor.remove();
  window.setTimeout(() => URL.revokeObjectURL(url), 1500);
}

export async function testApiKey(apiKey: string): Promise<{
  models: GeminiModelInfo[];
  defaultModel: string;
  note: string;
}> {
  const models = await listAccessibleImageModelsBrowser(apiKey);
  return {
    models,
    defaultModel: models[0]?.id || '',
    note: 'Key verified. Billing/free-tier status is not returned by the Gemini models API.',
  };
}

export async function fetchAccessibleModels(apiKey: string): Promise<GeminiModelInfo[]> {
  return listAccessibleImageModelsBrowser(apiKey);
}

export async function extractStyleProfile(params: {
  apiKey: string;
  model: string;
  base64Data: string;
  mimeType: string;
  fileName: string;
}): Promise<StyleProfile> {
  return extractStyleFromExampleBrowser(params);
}

export async function convertPhotoPage(params: {
  apiKey: string;
  model: string;
  base64Data: string;
  mimeType: 'image/jpeg' | 'image/png' | 'image/webp';
  pageNumber: number;
  totalPages: number;
  onRetry?: (attempt: number, maxAttempts: number, status: number) => void;
}): Promise<{
  latex?: string;
  layout?: StructuredPageLayout;
  warnings: Array<{ excerpt: string; note: string }>;
  detectedTitle?: string;
  headerBanner?: DetectedHeaderBanner;
  figures?: DetectedFigureRegion[];
}> {
  return transcribePageImageBrowser(params);
}

export async function printDocumentViaTypst(params: {
  source: string;
  style: StyleProfile;
  assets?: DocumentAssets;
  applyStyleExample?: boolean;
  autoFitOnePage?: boolean;
  embedCrops?: boolean;
}): Promise<void> {
  const activeAssets = params.embedCrops === false ? undefined : params.assets;
  await printTypstPdf({
    source: params.source,
    style: params.style,
    assets: activeAssets,
    applyStyleExample: params.applyStyleExample,
    autoFitOnePage: params.autoFitOnePage,
  });
}

export async function downloadDocumentFile(params: {
  format: 'pdf' | 'docx' | 'tex';
  source: string;
  style: StyleProfile;
  title?: string;
  assets?: DocumentAssets;
  applyStyleExample?: boolean;
  autoFitOnePage?: boolean;
  embedCrops?: boolean;
}): Promise<void> {
  const filename = safeFileSlug(params.title, params.format);
  const activeAssets = params.embedCrops === false ? undefined : params.assets;

  if (params.format === 'tex') {
    const tex = exportToLatex(
      params.source,
      params.style,
      params.title,
      Boolean(params.applyStyleExample)
    );
    const blob = new Blob([tex], { type: 'application/x-tex;charset=utf-8' });
    triggerBlobDownload(blob, filename);
    return;
  }

  if (params.format === 'docx') {
    const blob = await generateDocxBlobBrowser({
      source: params.source,
      style: params.style,
      title: params.title,
      assets: activeAssets,
      applyStyleExample: params.applyStyleExample,
      autoFitOnePage: params.autoFitOnePage,
    });
    triggerBlobDownload(blob, filename);
    return;
  }

  const blob = await generatePdfBlobBrowser({
    source: params.source,
    style: params.style,
    title: params.title,
    assets: activeAssets,
    applyStyleExample: params.applyStyleExample,
    autoFitOnePage: params.autoFitOnePage,
  });
  triggerBlobDownload(blob, filename);
}
