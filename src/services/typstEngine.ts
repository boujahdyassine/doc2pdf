import {
  createTypstCompiler,
  createTypstRenderer,
  loadFonts,
  type TypstCompiler,
  type TypstRenderer,
} from '@myriaddreamin/typst.ts';
import { CompileFormatEnum } from '@myriaddreamin/typst.ts/compiler';
import type { DocumentAssets, StyleProfile } from '../core/documentModel';
import { generateTypstDocument } from '../core/typstGenerator';
import { dataUrlToUint8Array } from '../utils/imageCrop';

function resolveLocalWasmUrl(filename: string): string {
  if (typeof window !== 'undefined' && typeof document !== 'undefined') {
    return new URL(`typst/${filename}`, document.baseURI).href;
  }
  return `/typst/${filename}`;
}

let compilerPromise: Promise<TypstCompiler> | null = null;
let rendererPromise: Promise<TypstRenderer> | null = null;
let compileChain: Promise<unknown> = Promise.resolve();

function getCompiler(): Promise<TypstCompiler> {
  if (!compilerPromise) {
    compilerPromise = (async () => {
      const compiler = createTypstCompiler();
      await compiler.init({
        beforeBuild: [loadFonts([], { assets: ['text'] })],
        getModule: () => resolveLocalWasmUrl('typst_ts_web_compiler_bg.wasm'),
      });
      return compiler;
    })().catch((err) => {
      compilerPromise = null;
      throw err;
    });
  }
  return compilerPromise;
}

function getRenderer(): Promise<TypstRenderer> {
  if (!rendererPromise) {
    rendererPromise = (async () => {
      const renderer = createTypstRenderer();
      await renderer.init({
        getModule: () => resolveLocalWasmUrl('typst_ts_renderer_bg.wasm'),
      });
      return renderer;
    })().catch((err) => {
      rendererPromise = null;
      throw err;
    });
  }
  return rendererPromise;
}

function runExclusive<T>(task: () => Promise<T>): Promise<T> {
  const next = compileChain.then(task, task);
  compileChain = next.then(
    () => undefined,
    () => undefined
  );
  return next;
}

function formatDiagnostics(raw: unknown): string[] {
  if (!raw) return [];
  if (typeof raw === 'string') return raw.trim() ? [raw.trim()] : [];
  if (!Array.isArray(raw)) return [];
  return raw
    .map((d) => {
      if (typeof d === 'string') return d;
      if (d && typeof d === 'object') {
        const rec = d as { severity?: string; message?: string; range?: string };
        const sev = rec.severity ? `${rec.severity}: ` : '';
        const range = rec.range ? ` (${rec.range})` : '';
        return `${sev}${rec.message || ''}${range}`.trim();
      }
      return '';
    })
    .filter(Boolean);
}

function sanitizeSvgXml(raw: string): string {
  // eslint-disable-next-line no-control-regex
  return (raw || '')
    .replace(/<script\b[\s\S]*?<\/script>/gi, '')
    .replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F]/g, '');
}

/**
 * Splits a multi-page Typst SVG document into individual A4 page SVG strings
 * so the UI can render crisp separated A4 sheets (and CompareView can show 1 page cleanly).
 */
export function splitTypstSvgIntoPages(fullSvg: string): string[] {
  const cleanedSvg = sanitizeSvgXml(fullSvg);
  if (!cleanedSvg || typeof DOMParser === 'undefined') {
    return cleanedSvg ? [cleanedSvg] : [];
  }

  try {
    const parser = new DOMParser();
    const doc = parser.parseFromString(cleanedSvg, 'image/svg+xml');
    if (doc.querySelector('parsererror')) {
      return [];
    }
    const rootSvg = doc.querySelector('svg');
    if (!rootSvg) return [];

    const pageNodes = Array.from(rootSvg.querySelectorAll(':scope > g.typst-page'));
    if (pageNodes.length <= 1) {
      // Ensure responsive viewBox sizing for single page
      const cloned = rootSvg.cloneNode(true) as SVGSVGElement;
      if (!cloned.getAttribute('viewBox')) {
        const w = cloned.getAttribute('data-width') || cloned.getAttribute('width') || '595.28';
        const h = cloned.getAttribute('data-height') || cloned.getAttribute('height') || '841.89';
        cloned.setAttribute('viewBox', `0 0 ${parseFloat(w)} ${parseFloat(h)}`);
      }
      cloned.removeAttribute('width');
      cloned.removeAttribute('height');
      cloned.style.width = '100%';
      cloned.style.height = 'auto';
      cloned.style.display = 'block';
      return [new XMLSerializer().serializeToString(cloned)];
    }

    const sharedDefs = Array.from(rootSvg.querySelectorAll(':scope > defs')).map((el) =>
      el.outerHTML
    );
    const sharedStyles = Array.from(rootSvg.querySelectorAll(':scope > style')).map((el) =>
      el.outerHTML
    );
    const xmlns = rootSvg.getAttribute('xmlns') || 'http://www.w3.org/2000/svg';
    const xmlnsXlink = rootSvg.getAttribute('xmlns:xlink');
    const className = rootSvg.getAttribute('class') || 'typst-doc';

    return pageNodes.map((pg) => {
      const wAttr = pg.getAttribute('data-page-width') || '595.276';
      const hAttr = pg.getAttribute('data-page-height') || '841.89';
      const w = parseFloat(wAttr) || 595.276;
      const h = parseFloat(hAttr) || 841.89;

      const pgClone = pg.cloneNode(true) as SVGGElement;
      pgClone.setAttribute('transform', 'translate(0, 0)');

      const xlinkAttr = xmlnsXlink ? ` xmlns:xlink="${xmlnsXlink}"` : '';
      return `<svg xmlns="${xmlns}"${xlinkAttr} class="${className}" viewBox="0 0 ${w} ${h}" style="width:100%;height:auto;display:block;background:#ffffff">${sharedDefs.join('')}${sharedStyles.join('')}${new XMLSerializer().serializeToString(pgClone)}</svg>`;
    });
  } catch {
    return [fullSvg];
  }
}

export interface TypstCompileParams {
  source: string;
  style: StyleProfile;
  assets?: DocumentAssets;
  applyStyleExample?: boolean;
  autoFitOnePage?: boolean;
  singlePageNumber?: number;
}

export interface TypstPreviewResult {
  pageSvgs: string[];
  pageCount: number;
  typstSource: string;
  diagnostics: string[];
  compileMs: number;
}

async function prepareCompilerFiles(
  compiler: TypstCompiler,
  generated: ReturnType<typeof generateTypstDocument>
): Promise<void> {
  compiler.resetShadow();
  for (const asset of generated.assets) {
    const bytes = dataUrlToUint8Array(asset.dataUrl);
    if (bytes && bytes.length > 0) {
      compiler.mapShadow(`/${asset.virtualPath}`, bytes);
    }
  }
  compiler.addSource('/main.typ', generated.typstSource);
}

/**
 * Compiles the document with Typst WASM to vector IR, then renders crisp SVG page(s).
 */
export async function compileTypstPreview(
  params: TypstCompileParams
): Promise<TypstPreviewResult> {
  const started = performance.now();
  const generated = generateTypstDocument(params);

  return runExclusive(async () => {
    const [compiler, renderer] = await Promise.all([getCompiler(), getRenderer()]);
    await prepareCompilerFiles(compiler, generated);

    const compiled = await compiler.compile({
      mainFilePath: '/main.typ',
      format: CompileFormatEnum.vector,
      diagnostics: 'full',
    });

    const diagnostics = formatDiagnostics(compiled.diagnostics);
    if (!compiled.result || compiled.result.length === 0) {
      throw new Error(
        diagnostics[0] || 'Typst failed to compile this document. Check the source for syntax errors.'
      );
    }

    const fullSvg = await renderer.renderSvg({
      format: 'vector',
      artifactContent: compiled.result,
      data_selection: {
        body: true,
        defs: true,
        css: true,
        js: false,
      },
    });

    if (!fullSvg || !fullSvg.includes('<svg')) {
      throw new Error(
        diagnostics[0] || 'Typst renderer returned empty SVG output. Please retry or check the Editor tab.'
      );
    }

    const pageSvgs = splitTypstSvgIntoPages(fullSvg);
    if (pageSvgs.length === 0) {
      throw new Error(
        diagnostics[0] || 'Typst generated an invalid SVG preview. Please check the Editor tab for stray characters.'
      );
    }

    return {
      pageSvgs,
      pageCount: pageSvgs.length,
      typstSource: generated.typstSource,
      diagnostics,
      compileMs: Math.round(performance.now() - started),
    };
  });
}

/**
 * Compiles the EXACT same Typst source directly to a vector A4 PDF Blob.
 */
export async function compileTypstPdfBlob(params: TypstCompileParams): Promise<Blob> {
  const generated = generateTypstDocument(params);

  return runExclusive(async () => {
    const compiler = await getCompiler();
    await prepareCompilerFiles(compiler, generated);

    const compiled = await compiler.compile({
      mainFilePath: '/main.typ',
      format: CompileFormatEnum.pdf,
      diagnostics: 'full',
    });

    const diagnostics = formatDiagnostics(compiled.diagnostics);
    if (!compiled.result || compiled.result.length === 0) {
      throw new Error(
        diagnostics[0] || 'Typst failed to export PDF. Check the source for syntax errors.'
      );
    }

    const copy = new Uint8Array(compiled.result.byteLength);
    copy.set(compiled.result);
    return new Blob([copy], { type: 'application/pdf' });
  });
}

/**
 * Compiles the Typst PDF and prints it cleanly via a hidden same-origin iframe
 * (never opens popups, never falls back to mismatched HTML/KaTeX browser print).
 */
export async function printTypstPdf(params: TypstCompileParams): Promise<void> {
  const blob = await compileTypstPdfBlob(params);
  const url = URL.createObjectURL(blob);

  await new Promise<void>((resolve) => {
    const iframe = document.createElement('iframe');
    iframe.style.position = 'fixed';
    iframe.style.right = '0';
    iframe.style.bottom = '0';
    iframe.style.width = '0';
    iframe.style.height = '0';
    iframe.style.border = '0';
    iframe.setAttribute('aria-hidden', 'true');
    iframe.src = url;

    const cleanup = () => {
      window.setTimeout(() => {
        iframe.remove();
        URL.revokeObjectURL(url);
      }, 60_000);
      resolve();
    };

    iframe.onload = () => {
      try {
        iframe.contentWindow?.focus();
        iframe.contentWindow?.print();
      } catch {
        // Ignore if sandboxed iframe blocks print(); caller can use Download PDF
      }
      cleanup();
    };

    iframe.onerror = cleanup;
    document.body.appendChild(iframe);
  });
}
