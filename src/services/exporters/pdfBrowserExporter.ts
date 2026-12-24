import type { DocumentAssets, StyleProfile } from '../../core/documentModel';
import { compileTypstPdfBlob } from '../typstEngine';

/**
 * Exports a vector A4 PDF compiled directly by Typst (identical engine & source
 * as the live DocumentPreview — replaces the old jsPDF + MathJax exporter).
 */
export async function generatePdfBlobBrowser(params: {
  source: string;
  style: StyleProfile;
  title?: string;
  assets?: DocumentAssets;
  applyStyleExample?: boolean;
  autoFitOnePage?: boolean;
}): Promise<Blob> {
  return compileTypstPdfBlob({
    source: params.source,
    style: params.style,
    assets: params.assets,
    applyStyleExample: params.applyStyleExample,
    autoFitOnePage: params.autoFitOnePage,
  });
}
