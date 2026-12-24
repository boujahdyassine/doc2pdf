import tailwindcss from '@tailwindcss/vite';
import react from '@vitejs/plugin-react';
import fs from 'fs';
import path from 'path';
import type { Plugin } from 'vite';
import { defineConfig } from 'vite';

const TYPST_WASM_FILES = [
  {
    urlPath: '/typst/typst_ts_web_compiler_bg.wasm',
    outName: 'typst_ts_web_compiler_bg.wasm',
    srcPath: path.resolve(
      __dirname,
      'node_modules/@myriaddreamin/typst-ts-web-compiler/pkg/typst_ts_web_compiler_bg.wasm'
    ),
  },
  {
    urlPath: '/typst/typst_ts_renderer_bg.wasm',
    outName: 'typst_ts_renderer_bg.wasm',
    srcPath: path.resolve(
      __dirname,
      'node_modules/@myriaddreamin/typst-ts-renderer/pkg/typst_ts_renderer_bg.wasm'
    ),
  },
];

function typstWasmPlugin(): Plugin {
  const serveWasm = (reqUrl: string | undefined, res: NodeJS.WritableStream & { setHeader: (k: string, v: string) => void; end: (b?: Buffer) => void }, next: () => void) => {
    const cleanUrl = (reqUrl || '').split('?')[0];
    const match = TYPST_WASM_FILES.find((f) => cleanUrl.endsWith(f.urlPath));
    if (!match || !fs.existsSync(match.srcPath)) {
      next();
      return;
    }
    res.setHeader('Content-Type', 'application/wasm');
    res.setHeader('Cache-Control', 'public, max-age=3600');
    fs.createReadStream(match.srcPath).pipe(res);
  };

  return {
    name: 'foliomath-typst-wasm',
    configureServer(server) {
      server.middlewares.use((req, res, next) => serveWasm(req.url, res, next));
    },
    configurePreviewServer(server) {
      server.middlewares.use((req, res, next) => serveWasm(req.url, res, next));
    },
    closeBundle(error?: Error): void {
      if (error) return;
      const distTypst = path.resolve(__dirname, 'dist/typst');
      fs.mkdirSync(distTypst, { recursive: true });
      for (const file of TYPST_WASM_FILES) {
        if (fs.existsSync(file.srcPath)) {
          fs.copyFileSync(file.srcPath, path.join(distTypst, file.outName));
        }
      }
    },
  };
}

export default defineConfig(() => {
  return {
    base: './',
    plugins: [
      react(),
      tailwindcss(),
      typstWasmPlugin(),
      // Copies src/assets into dist/ so root-relative URLs like
      // "/src/assets/images/..." (e.g. generate_image output) still resolve
      // in production builds. Do not remove.
      {
        name: 'copy-unbundled-src-assets',
        apply: 'build',
        closeBundle(error?: Error): void {
          if (error) {
            return;
          }
          const distDir = path.resolve(__dirname, 'dist');
          const srcAssets = path.resolve(__dirname, 'src/assets');
          const distAssets = path.resolve(distDir, 'src/assets');
          if (fs.existsSync(distDir) && fs.existsSync(srcAssets)) {
            fs.cpSync(srcAssets, distAssets, { recursive: true, force: true });
          }
        },
      },
    ],
    // Pre-bundle pre-installed React hook libraries at boot so lazy discovery
    // with HMR disabled cannot split React across mismatched .vite/deps hashes.
    optimizeDeps: {
      include: ['react', 'react-dom', 'react-dom/client', 'lucide-react', 'tex2typst'],
      exclude: ['@myriaddreamin/typst-ts-web-compiler', '@myriaddreamin/typst-ts-renderer'],
    },
    define: {
      PACKAGE_VERSION: JSON.stringify('3.2.2'),
    },
    resolve: {
      dedupe: ['react', 'react-dom'],
      alias: {
        '@': path.resolve(__dirname, '.'),
        [path.resolve(__dirname, 'node_modules/mathjax-full/js/components/version.js')]: path.resolve(
          __dirname,
          'src/utils/mathjaxVersionShim.ts'
        ),
        'mathjax-full/js/components/version.js': path.resolve(
          __dirname,
          'src/utils/mathjaxVersionShim.ts'
        ),
      },
    },
    server: {
      // HMR is disabled in AI Studio via DISABLE_HMR env var.
      // Do not modify—file watching is disabled to prevent flickering during agent edits.
      hmr: process.env.DISABLE_HMR !== 'true',
      // Disable file watching when DISABLE_HMR is true to save CPU during agent edits.
      watch: process.env.DISABLE_HMR === 'true' ? null : {},
    },
  };
});
