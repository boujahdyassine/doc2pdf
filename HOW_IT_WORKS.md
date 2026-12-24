# FolioMath — How It Actually Works

This document describes how the **FolioMath** web application works based directly on the current source files in the repository (not on plans or assumptions). No application code was modified to produce this document, and no API keys or secrets are included.

---

## 1. Overview

### Architecture & Backend
- **There is NO backend server.** FolioMath is a **100% client-side Single Page Application (SPA)** (`"type": "module"`).
- All Gemini API requests go **directly from the user's browser** via `fetch()` over HTTPS to `https://generativelanguage.googleapis.com/v1beta`, authenticated with the `x-goog-api-key` header containing the key the user pasted into **Settings**.
- All image preparation, cropping, paper whitening, parsing, pagination, live preview rendering, and PDF / Word / LaTeX file generation happen **inside the browser**.
- All saved data stays in the user's browser `localStorage` (there is no database, login, or cross-device sync).

### Languages
- **TypeScript** (`.ts`, `.tsx`) — configured in `tsconfig.json` (`target: "ES2022"`, `module: "ESNext"`, `moduleResolution: "bundler"`, `jsx: "react-jsx"`, `noEmit: true`).
- **CSS** (`src/index.css`) with Tailwind CSS v4 (`@import "tailwindcss";` and `@custom-variant dark (&:where(.dark, .dark *));`).
- **HTML** (`index.html`), loading Google Fonts: `JetBrains Mono`, `Plus Jakarta Sans`, and `Source Serif 4`.
- **YAML** (`.github/workflows/deploy-pages.yml`) for GitHub Pages deployment.

### Libraries & Exact Versions (from `package.json`)

**Runtime dependencies (`dependencies`):**
| Package | Version | Purpose |
| --- | --- | --- |
| `react` | `^19.0.1` | UI framework |
| `react-dom` | `^19.0.1` | DOM rendering |
| `vite` | `^8.3.0` | Dev server and static production bundler |
| `@vitejs/plugin-react` | `^6.1.1` | React plugin for Vite |
| `@tailwindcss/vite` | `^4.3.3` | Tailwind CSS v4 Vite integration |
| `lucide-react` | `^0.546.0` | UI icons |
| `katex` | `^0.19.1` | Browser preview math rendering (HTML/CSS/fonts) |
| `@types/katex` | `^0.16.8` | TypeScript types for KaTeX |
| `mathjax-full` | `^3.2.1` | TeX → SVG conversion inside PDF exporter |
| `svg2pdf.js` | `^2.10.0` | Embeds MathJax SVGs as vectors inside jsPDF |
| `jspdf` | `^4.2.1` | Client-side PDF generation |
| `temml` | `^0.14.1` | TeX → MathML conversion inside Word exporter |
| `mathml2omml` | `^0.5.0` | MathML → Office Math Markup Language (OMML) for Word |
| `docx` | `^9.19.0` | Client-side `.docx` generation |

**Development dependencies (`devDependencies`):**
| Package | Version | Purpose |
| --- | --- | --- |
| `typescript` | `^7.0.2` | Type checking (`tsc --noEmit`) |
| `tailwindcss` | `^4.3.3` | Utility CSS framework |
| `autoprefixer` | `^10.4.21` | CSS vendor prefixing (listed in `devDependencies`) |
| `tsx` | `^4.21.0` | Runs unit tests (`tsx --test src/core/core.test.ts`) |
| `@types/node` | `^22.14.0` | Node types |
| `@types/react` | `^19.3.0` | React types |
| `@types/react-dom` | `^19.3.0` | React DOM types |

> Note: `package.json` specifies semver ranges (`^...`). The workspace has a `bun.lock` file and no `package-lock.json` file at the repo root, so exact resolved versions installed on another machine may differ if `npm install` is used.

---

## 2. Project Structure

```text
/
├── index.html                        # Entry HTML, meta tags, Google Fonts (Plus Jakarta Sans, Source Serif 4, JetBrains Mono)
├── package.json                      # Dependencies, devDependencies, and npm scripts
├── tsconfig.json                     # TypeScript configuration (noEmit, ES2022, bundler resolution)
├── vite.config.ts                    # Vite config: base './', MathJax version.js shim alias, copy-unbundled-src-assets plugin, DISABLE_HMR flag
├── README.md                         # Beginner-friendly overview and GitHub Pages guide
├── bun.lock                          # Bun lockfile (no package-lock.json present in root)
├── .github/
│   └── workflows/
│       └── deploy-pages.yml          # GitHub Actions workflow deploying ./dist to GitHub Pages
└── src/
    ├── main.tsx                      # Mounts <App /> and imports katex/dist/katex.min.css + src/index.css
    ├── index.css                     # Tailwind v4 import, font vars, .a4-paper styling, @media print rules, UI font scaling, split resizer
    ├── App.tsx                       # Root state container: pages queue, combinedSource, warnings, assets, settings, conversion loop, layout
    ├── core/                         # Pure TypeScript logic (no React/DOM required)
    │   ├── documentModel.ts          # All TypeScript types & defaults: StyleProfile, DocumentBlock AST, PageSource, AppSettings, DEFAULT_SETTINGS
    │   ├── latexParser.ts            # Custom LaTeX-flavored parser -> DocumentBlock[], inline segment parser, syntax check, combinePageSources
    │   ├── pagination.ts             # Block height estimator, computePageFitScale, paginateBlocks, question/subquestion label formatters
    │   ├── texExporter.ts            # Converts DocumentBlock[] AST -> standalone .tex file
    │   ├── modelFilter.ts            # Filters & ranks Gemini models.list results for vision-capable models
    │   ├── demoData.ts               # Built-in sample French exercise sheet ("TD n°3 — Séries numériques et intégrales")
    │   └── core.test.ts              # Unit tests executed via `npm test` (tsx --test)
    ├── services/
    │   ├── api.ts                    # Thin facade wrapping geminiBrowser, exporters, file slugging, and Blob downloads
    │   ├── geminiBrowser.ts          # Direct browser REST calls to Gemini (/interactions primary, :generateContent fallback, /models), prompts & schemas
    │   ├── exporters/
    │   │   ├── pdfBrowserExporter.ts # Client-side A4 PDF generator (jsPDF + mathjax-full + svg2pdf.js)
    │   │   └── docxBrowserExporter.ts# Client-side Word .docx generator (docx + temml + mathml2omml)
    │   └── storage/
    │       ├── types.ts              # SettingsRepository & DocumentRepository interfaces
    │       ├── localStorageRepo.ts   # LocalStorageSettingsRepository & LocalStorageDocumentRepository
    │       └── index.ts              # Exports singleton settingsRepo and documentRepo
    ├── utils/
    │   ├── imagePrep.ts              # FileReader data URL helper, base64 splitter, rotation + resize (maxEdge=2200, JPEG 0.9), file type checks
    │   ├── imageCrop.ts              # Box validation, adaptive tile grayscale paper whitening, canvas cropping, PNG dimension reader
    │   └── mathjaxVersionShim.ts     # Exports VERSION = '3.2.2' to replace mathjax-full/js/components/version.js under Vite
    └── components/
        ├── TopBar.tsx                # Header: wordmark, desktop tabs (Photos/Editor/Compare/Settings), DownloadMenu trigger
        ├── DownloadMenu.tsx          # Dropdown calling downloadDocumentFile('pdf' | 'docx' | 'tex') or window.print()
        ├── PhotoQueuePanel.tsx       # Drag-and-drop photo uploader, page ordering/rotation/delete, Convert / Retry controls
        ├── SourceEditorPanel.tsx     # LaTeX editor with snippet toolbar, undo/redo, find/replace, syntax check, typo warnings, regex syntax highlighter
        ├── DocumentPreview.tsx       # Renders DocumentBlock[] AST onto scaled A4 DOM sheets using KaTeX
        ├── CompareView.tsx           # Side-by-side Original Photo vs single-page A4 preview with linked/unlinked magnifying lenses
        ├── CropAdjustModal.tsx       # Interactive bounding-box editor for logo/figure crops with live whitened preview
        └── SettingsPanel.tsx         # API key test/model picker, style example upload/analysis, theme, UI size, editor, magnifier, export options
```

---

## 3. Full End-to-End Process (Photo Upload → File Download)

1. **Upload photo(s)**
   - User drops files or uses the file input in `src/components/PhotoQueuePanel.tsx` (`handleDrop` / `<input onChange>`).
   - Calls `handleAddFiles(fileList)` in `src/App.tsx`.
   - Each file is validated with `isSupportedImageFile(file)` in `src/utils/imagePrep.ts` (allows `image/jpeg`, `image/png`, `image/webp` or `.jpg/.jpeg/.png/.webp`).
   - Reads the file into a base64 data URL with `readFileAsDataUrl(file)` in `src/utils/imagePrep.ts`.
   - Appends a `PageSource` object (status `'idle'`, `rotation: 0`, `warnings: []`, `illegibleCount: 0`) to React state `pages` in `src/App.tsx`. *(Not saved to `localStorage`.)*

2. **Optional reorder / rotate before converting**
   - `handleMovePage(id, 'up' | 'down')` and `handleRotatePage(id, -90 | 90)` in `src/App.tsx`.
   - Note: rotation only changes `page.rotation` (`0 | 90 | 180 | 270`); the underlying `page.dataUrl` stays unrotated until conversion or cropping.

3. **Click Convert (or Retry / Convert remaining)**
   - `PhotoQueuePanel.tsx` triggers `handleConvertAll()`, `handleConvertPending()`, or `handleRetryPage(pageId)` in `src/App.tsx`.
   - Checks `settings.apiKey.trim()`. If empty, sets `globalError` and switches to the Settings tab.
   - `handleConvertAll()` clears `documentTitle` to `''` and loops **sequentially** (one page at a time) through `currentPages`, calling `runSinglePageConversion(page, i + 1, currentPages.length, true)`.

4. **Prepare image for Gemini**
   - Inside `runSinglePageConversion` (`src/App.tsx`), calls `prepareImageForConversion(page.dataUrl, page.rotation)` in `src/utils/imagePrep.ts`.
   - Draws the image onto a white-filled `<canvas>`, rotates it clockwise by `page.rotation`, downscales only if `max(width, height) > 2200` pixels, and exports it as **JPEG quality `0.9`**.

```ts
// src/utils/imagePrep.ts (lines 41-70)
const scale = Math.min(1, maxEdge / Math.max(srcW, srcH));
const drawW = Math.max(1, Math.round(srcW * scale));
const drawH = Math.max(1, Math.round(srcH * scale));
// ... rotates onto white canvas ...
const outDataUrl = canvas.toDataURL('image/jpeg', 0.9);
const { base64 } = dataUrlToBase64(outDataUrl);
resolve({ dataUrl: outDataUrl, base64, mimeType: 'image/jpeg' });
```

5. **Select model & send image to Gemini**
   - `const model = settings.selectedModel || models[0]?.id || 'gemini-helium';` (`src/App.tsx:451`).
   - Calls `convertPhotoPage(...)` in `src/services/api.ts`, which delegates to `transcribePageImageBrowser(...)` in `src/services/geminiBrowser.ts`.
   - `callGeminiStructuredJson(...)` sends the prepared JPEG + verbatim prompt + JSON schema to `POST /v1beta/interactions` (with fallback to `POST /v1beta/models/{model}:generateContent` on HTTP 400, 404, or empty text).
   - Receives JSON containing `latex`, `warnings`, and optional `detectedTitle`, `headerBanner.box_2d`, and `figures[]`.

6. **Crop & enhance detected logo and figures**
   - Back in `runSinglePageConversion` (`src/App.tsx:525–625`):
     - If `result.headerBanner?.box_2d` exists: calls `cropAndEnhanceRegion(prepared.dataUrl, box, { padPct: 0.015, maxEdge: 1200, enhance: true })` in `src/utils/imageCrop.ts`. Stores the PNG data URL under `${page.id}_logo` in `croppedMap` and replaces the first `\logo{...}` in `pageLatex` (or prepends `\logo{${logoAssetId}}\n\n` if no `\logo{...}` tag appeared).
     - For each item in `result.figures`: calls `cropAndEnhanceRegion(prepared.dataUrl, fig.box_2d, { padPct: 0.012, maxEdge: 1000, enhance: true })`. Stores under `${page.id}_${rawId}` (`rawId = fig.id || 'fig_' + (fi+1)`).
     - Runs a regex over `\begin{figure|figure*|graph|diagram}[...]` to rewrite figure IDs into page-scoped asset IDs and preserve/apply alignment (`right` or `center`), falling back to sequential matching if an ID wasn't found.
   - Merges `croppedMap` into React state `assets` (removing stale IDs from any previous conversion of that same page). Best-effort saved to `localStorage` under `foliomath:assets:v1`.

7. **Combine multi-page results**
   - `handleConvertAll()` (or `syncCombinedFromPages()` for partial runs/reorders/crop edits) calls `combinePageSources(results)` in `src/core/latexParser.ts`.
   - Joins non-empty per-page `latex` strings with `\n\n\newpage\n\n` and prefixes each page with `% --- Page ${pageNum}: ${page.fileName} ---\n`.
   - Re-indexes `pageNumber` on every `TypoWarning` and stores `combinedSource` and `warnings` in `App.tsx` state.
   - After a 280 ms debounce, `documentRepo.saveWorkspace(...)` writes `foliomath:workspace:v1` to `localStorage`.
   - If `pageNumber === 1`, `documentTitle` is updated from `result.detectedTitle` (`overwriteTitle = true` on full convert).

8. **Parse & paginate for live A4 preview**
   - `DocumentPreview` (`src/components/DocumentPreview.tsx`) memoizes:
     - `parseDocumentSource(source)` (`src/core/latexParser.ts`) → `DocumentBlock[]` AST.
     - `paginateBlocks(blocks, styleProfile, autoFitOnePage)` (`src/core/pagination.ts`) → `PaginatedPage[]`.
   - Each `PaginatedPage` is rendered as a `ScaledA4Sheet` (`794px` wide, `minHeight: 1123px`, scaled by CSS `transform: scale(zoom)`), using **KaTeX** for all `$...$` and `$$...$$` math.

9. **Optional manual edits & crop fixes**
   - User can edit `combinedSource` in `SourceEditorPanel.tsx` (instant live preview).
   - User can adjust or add/delete crop boxes in `CropAdjustModal.tsx` (calls `handleSaveCropRegion` / `handleDeleteCropRegion` / `handleAddLatexReference` in `src/App.tsx`).

10. **Download / Export**
    - Clicking **Download** opens `src/components/DownloadMenu.tsx`.
    - For **PDF**, **Word**, or **LaTeX**, calls `downloadDocumentFile(...)` in `src/services/api.ts`:
      - Computes a sanitized filename via `safeFileSlug(title, ext)` (strips accents, keeps `[a-zA-Z0-9-_]`, max 64 chars, lowercased).
      - Passes `activeAssets = embedCrops === false ? undefined : assets`.
      - Calls `exportToLatex(...)` (`.tex`), `generateDocxBlobBrowser(...)` (`.docx`), or `generatePdfBlobBrowser(...)` (`.pdf`).
      - Triggers download via a temporary `<a download>` element and `URL.createObjectURL(blob)` (revoked after 1500 ms).
    - For **Print / Save as PDF**, calls `window.print()` in `src/App.tsx:871`, using the `@media print` CSS in `src/index.css`.

---

## 4. Gemini Integration (`src/services/geminiBrowser.ts` & `src/core/modelFilter.ts`)

### Which Model Is Used
- **Model discovery:** `listAccessibleImageModelsBrowser(apiKey)` sends `GET https://generativelanguage.googleapis.com/v1beta/models?pageSize=100` with header `x-goog-api-key`.
- **Filtering & ranking (`filterAndRankImageModels` in `src/core/modelFilter.ts`):**
  - Keeps only models whose ID matches `/gemini/i` and whose `supportedGenerationMethods` includes `'generateContent'`, `'interactions'`, or is empty.
  - Excludes IDs matching: `embedding`, `imagen`, `veo`, `lyria`, `tts`, `whisper`, `transcribe`, `aqa`, `bisect`, `learnlm`, `gemini-1.0`, `gemini-1.5`, `gemini-2.0`, `gemini-pro-vision`, exact `gemini-pro`, `image-generation`, `-image$`, `nano-banana`, `live`, `genie`, `decision`.
  - Priority score (`scoreModelForDefault`):
    1. `gemini-helium` → `100`
    2. `gemini-2.5-flash` → `95`
    3. contains `2.5-flash` (not `lite`) → `92`
    4. contains `3.5-flash-lite` → `88`
    5. contains `2.5-flash-lite` → `86`
    6. contains `flash` (not `thinking`, not `exp`) → `82`
    7. contains `4-neon` → `78`
    8. contains `2.5-pro` → `75`
    9. contains `pro` → `68`
    10. contains `flash` → `65`
    11. anything else → `40`
  - Marks the top-ranked model `recommended: true`. Explicitly notes that billing/free-tier eligibility is **not** returned by the Gemini models API.
- **Fallback model strings (mismatch in current code):**
  - In `src/App.tsx:451` and `src/components/SettingsPanel.tsx:136,175`: `settings.selectedModel || models[0]?.id || 'gemini-helium'`.
  - Inside `src/services/geminiBrowser.ts:422` and `658`: `params.model.trim() || 'gemini-2.5-flash'`.
  - *(Uncertain: whether a given user's API key has access to `gemini-helium` or requires `/interactions` vs `:generateContent` cannot be verified without a live API key.)*

### What Is Sent & Endpoints
`callGeminiStructuredJson(...)` (`src/services/geminiBrowser.ts:219–350`):
1. **Primary endpoint:** `POST https://generativelanguage.googleapis.com/v1beta/interactions`
   - Headers: `Content-Type: application/json`, `x-goog-api-key: <user key>`
   - Body:
     ```json
     {
       "model": "<model>",
       "system_instruction": "<systemInstruction>",
       "store": false,
       "input": [
         { "type": "image" | "document", "mime_type": "<mime>", "data": "<base64>" },
         { "type": "text", "text": "<prompt>" }
       ],
       "response_format": {
         "type": "text",
         "mime_type": "application/json",
         "schema": "<JSON schema>"
       }
     }
     ```
     (`type` is `'document'` when `mediaMimeType === 'application/pdf'`, otherwise `'image'`.)
2. **Fallback endpoint:** `POST https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(model)}:generateContent`
   - Triggered **only** if `/interactions` returns HTTP `400`, HTTP `404`, or HTTP `200` with empty extracted text.
   - Body uses `systemInstruction.parts[0].text`, `contents[0].parts` (`inlineData` + `text`), and `generationConfig: { responseMimeType: 'application/json', responseSchema: schema }`.

### Exact Verbatim Prompts

#### A. Page Transcription (`transcribePageImageBrowser`, `src/services/geminiBrowser.ts:590–654`)

**`systemInstruction`:**
````text
You are a meticulous mathematical and physics transcriptionist converting a smartphone photo of a printed page into clean, structured LaTeX-flavored text. The goal is a CLEAN, FAITHFUL COPY of this exact page: same layout, same positions, same columns, same boxes, same borders, same alignment, same bold/italic/underline, without shadows, fingers, desk background, or handwritten marks.

STRICT CONVERSION RULES (MANDATORY):
1. Transcribe EXACTLY what is printed on the foreground page, in the ORIGINAL language (typically French).
2. The PHOTO decides the layout. Never apply formatting from another document and NEVER invent or borrow a title from another sheet.
3. DO NOT translate, solve, complete, simplify, correct, summarize, or add bullets, captions, or ANY text that is not printed on the paper.
4. Write ampersands as plain "&" (NEVER "\&") inside text/titles/headers/subtitles.
5. COMPLETELY IGNORE fingers, hands, desk/table background, shadows, folds, handwritten pen marks/scribbles/answers, and faint bleed-through text from the back of the sheet.
6. Whenever any word, symbol, index, exponent, or formula is genuinely unreadable, write exactly [illisible] in place of that part. NEVER guess missing math.
7. Keep ALL suspected typos, missing accents, grammatical mistakes, or odd symbols EXACTLY as printed in "latex". List each suspected typo in "warnings" with a SHORT CONTIGUOUS verbatim excerpt copied straight from "latex" and a concise note.

REAL LOGO, BANNER & FIGURE CROPPING (IMPORTANT):
- Bounding boxes use normalized coordinates [ymin, xmin, ymax, xmax] from 0 to 1000 relative to the full image (0,0 = top-left; 1000,1000 = bottom-right).
- "headerBanner": If the page has a printed UNIVERSITY LOGO, circular emblem/seal, crest, or graphical Arabic/Tifinagh/French header banner, return its TIGHT bounding box covering ONLY the emblem + its companion university name text (excluding neighboring boxes or borders).
- "figures": For EVERY printed physics diagram, vector drawing, coordinate system, curve, plot, histogram, circuit, or geometric shape on the page, return an entry in "figures":
  - "id": unique id like "fig_1", "fig_2", "fig_3"
  - "box_2d": [ymin, xmin, ymax, xmax] tightly framing ONLY the drawing + its axis labels, arrowheads, vector names, angles, and dashed guides. DO NOT clip adjacent prose lines or stray words (like "res i et j.") above/beside the drawing!
  - "caption": ONLY include this if a separate caption line is printed OUTSIDE your box_2d crop. If the printed label (e.g. "Figure 1") is already inside the cropped image, OMIT "caption" so it is NEVER duplicated!
  - "align": "right" if the drawing sits to the right of its exercise text on the paper, otherwise "center".

OUTPUT FORMATTING FOR "latex" FIELD (use ONLY these clean commands):
- Page border: If a printed rectangular frame/border surrounds the entire page, emit \pageborder (or \pageborder{double} if double-lined) as the VERY FIRST line.
- Top header:
  - Full-width centered graphic logo/banner: \logo{header}
  - Two-column header with text info box on the left AND graphic logo/banner on the right (common on exams!): \header[box=dashed]{Matière : ... \\ Prof : ... \\ Filières : ... \\ Date : ...}{\logo{header}} (use [box=solid] for a solid border box, or plain \header{...}{...} when there is no box).
  - Plain text two-column header (no logo): \header{Left 1 \\ Left 2}{Right 1 \\ Right 2}
  - NEVER stack a side-by-side header vertically, and NEVER retype text that is already inside a cropped \logo{header}.
- Title & subtitle: preserve exact original \textbf{...}, \textit{...}, and \underline{...} nesting! Example: \title{\textbf{\underline{Examen}}} and \subtitle{\textbf{\textit{\underline{Magnétostatique & Électrostatique}}}}. Only emit \title if printed on this page.
- Metadata / student fill-in line (e.g., "Nom : ..... Prénom : ....."): emit directly or in \meta{...} preserving dots.
- Exercise heading: \exercice{Exercice 1}{Optional title} (omit second braces if none; preserve original casing like EXERCICE 1 : ... if printed).
- Two-column body section (e.g. Q1–5 on left, Q6–10 on right): wrap inside
  \begin{columns}[rule]{2}
  ...left column content...
  \columnbreak
  ...right column content...
  \end{columns}
  (Omit [rule] only if there is no vertical divider line between the columns.)
- Checkboxes & multiple-choice options:
  - NEVER put bullet points ("-" or "\begin{itemize}") in front of checkboxes!
  - For stacked checkbox options, emit each on its own line starting with: \checkbox ...
  - For side-by-side answer choices (2 or more columns on the same row), use:
    \begin{choices}[2]
    \item \square Choice A
    \item \square Choice B
    \item \square Choice C
    \item \square Choice D
    \end{choices}
- Numbered questions: keep the exact printed prefix ("1. " or "1) "). Sub-questions: keep "(a) ", "a) ", or "a. ".
- Inline math: $...$ ; Display math: $$ ... $$ (use \begin{vmatrix}...\end{vmatrix} for determinants, \begin{pmatrix}...\end{pmatrix} for matrices, \begin{cases}...\end{cases} for systems).
- Full-width blank dotted answer lines: emit \dottedlines{N} (where N is the number of blank dotted lines printed below an exercise).
- Horizontal divider line across the page: emit \hrule on its own line.
- Tables: \begin{tabular}{colSpec} ... \end{tabular} keeping EVERY visible vertical bar (|) and horizontal line (\hline).
- Figures:
  - Right-side figure beside exercise text: emit \begin{figure}[fig_1,right]{} RIGHT BEFORE the exercise text/questions beside it. Leave braces {} EMPTY if the label is already inside the crop!
  - Centered figure: \begin{figure}[fig_1,center]{} (or {Caption} ONLY if printed outside the crop).
- Bottom footer line:
  - Double horizontal line above footer: \footer[double]{Left text}{Right text}
  - Single horizontal line above footer: \footer[single]{Left text}{Right text}
  - Plain footer: \footer{Left text}{Right text}
  - NEVER emit raw \hfill anywhere!
- Callouts / remarks: \begin{remarque}{Remarque} ... \end{remarque}
- Lists (ONLY when the paper actually has bullets or numbers): \begin{itemize} / \begin{enumerate}
- Separate paragraphs with a single blank line. Do NOT include \documentclass, \usepackage, \begin{document}, \end{document}, or markdown code fences.
````

**`prompt`:**
```text
Transcribe page ${params.pageNumber} of ${params.totalPages} as a faithful clean copy into the JSON schema. Preserve page border (\pageborder), side-by-side header boxes and logos (\header[box=dashed]{...}{\logo{header}}), exact bold/italic/underline on title & subtitle, plain "&" (never "\&"), multi-column sections with vertical divider (\begin{columns}[rule]{2}...\columnbreak...\end{columns}), bullet-free checkboxes (\checkbox or \begin{choices}[2]), full-width dotted answer lines (\dottedlines{N}), right-floated tight figure crops (no stray words and NO repeated caption text if the label is already inside the crop), and footer rules (\footer[double]{Left}{Right}). Ignore shadows, fingers, desk background, and handwritten marks. Use [illisible] only for truly unreadable symbols.
```

#### B. Style Example Extraction (`extractStyleFromExampleBrowser`, `src/services/geminiBrowser.ts:414–418`)

**`systemInstruction`:**
```text
You are a typographic layout analyzer.
Inspect ONLY the visual layout, typography, spacing, margins, heading style, question numbering format, formula alignment, and muted ink color of the provided example page.
CRITICAL: NEVER copy, quote, summarize, or include ANY words, titles, course names, headers, dates, logos, or mathematical content from the example page in your output.
```

**`prompt`:**
```text
Analyze the visual styling of this example document and return a JSON object describing ONLY its reusable layout and typography rules (for an A4 sheet). Do NOT copy any text, title, header, or exercise content.
```

### Response JSON Schemas

**Transcription schema (`required: ['latex', 'warnings']`):**
```json
{
  "type": "object",
  "properties": {
    "latex": { "type": "string" },
    "detectedTitle": { "type": "string" },
    "headerBanner": {
      "type": "object",
      "properties": {
        "box_2d": { "type": "array", "items": { "type": "integer" } }
      },
      "required": ["box_2d"]
    },
    "figures": {
      "type": "array",
      "items": {
        "type": "object",
        "properties": {
          "id": { "type": "string" },
          "box_2d": { "type": "array", "items": { "type": "integer" } },
          "caption": { "type": "string" },
          "align": { "type": "string", "enum": ["center", "right"] }
        },
        "required": ["id", "box_2d"]
      }
    },
    "warnings": {
      "type": "array",
      "items": {
        "type": "object",
        "properties": {
          "excerpt": { "type": "string" },
          "note": { "type": "string" }
        },
        "required": ["excerpt", "note"]
      }
    }
  },
  "required": ["latex", "warnings"]
}
```
Response post-processing:
- Strips optional markdown ```` ```json ```` / ```` ```latex ```` fences.
- Truncates `warnings[i].excerpt` to 140 chars and `note` to 260 chars.
- Sanitizes `figures[i].id` with `.replace(/[^a-zA-Z0-9_-]/g, '_')` and validates `box_2d` with `parseBox2d` (rejects boxes with `ymax - ymin < 15` or `xmax - xmin < 15`, swaps inverted coords, clamps to `0..1000`).

**Style profile schema (`required`: all 15 properties):**
`summary` (string), `fontFamily` (`'serif' | 'sans'`), `fontSizePt` (number, clamped `9.5..13`), `lineHeight` (number, clamped `1.25..1.75`), `marginsMm` (`top/right/bottom/left` numbers, clamped `10..38` / `12..38` bottom), `titleAlignment` (`'center' | 'left'`), `titleRule` (boolean), `exerciseHeadingStyle` (`'underline' | 'bold' | 'boxed' | 'rule-below'`), `accentColor` (6-digit hex validated with `/^#[0-9a-fA-F]{6}$/`, else `'#141414'`), `questionNumberStyle` (`'dot' | 'paren' | 'bracket' | 'q-prefix'`), `subquestionStyle` (`'paren-letter' | 'dot-letter' | 'roman'`), `displayMathAlignment` (`'center' | 'left-indent'`), `showPageNumbers` (boolean), `showHeaderRule` (boolean), `columns` (`1 | 2`).

### Error Handling & Retries
- `fetchWithTransientRetry(...)` (`src/services/geminiBrowser.ts:195–212`): automatically retries HTTP `500`, `502`, `503`, `504` up to **`maxRetries = 2`** times, waiting `1500 ms` before retry 1 and `3000 ms` before retry 2. Calls `onRetry(attempt, maxAttempts, status)` so the UI updates the progress label (`Model busy (503), retrying (1/2)...`).
- `mapGeminiError(...)` maps errors to `GeminiClientError` codes:
  - `MISSING_KEY` (401), `INVALID_KEY` (401), `PERMISSION_DENIED` (403), `RATE_LIMIT` (429 / quota / `RESOURCE_EXHAUSTED`), `MODEL_NOT_FOUND` (404), `SERVICE_UNAVAILABLE` (502/503/504 / high demand / overloaded), `NETWORK_ERROR` (0 / `TypeError` / failed to fetch — hints at ad blockers), `BAD_REQUEST` (400 / `INVALID_ARGUMENT`), `PARSE_ERROR` (502 / bad JSON or empty output), `UNKNOWN`.
- Errors on one page do **not** abort the loop in `handleConvertAll()`; that page gets `status: 'error'` with a **Retry** button while other pages proceed.
- For `/interactions` responses, HTTP `401`, `403`, `429`, and non-`400/404` errors fail immediately without falling back to `:generateContent`.
- **Important:** `extractStyleFromExampleBrowser` does NOT pass an `onRetry` callback, so retries happen silently during style extraction.

---

## 5. How Returned Content Becomes the Preview and Pages

### Step A — Parsing (`src/core/latexParser.ts`)
`parseDocumentSource(source)` resets the block ID counter and runs `parseLinesIntoBlocks(source)` line by line, producing a `DocumentBlock[]` AST. Supported syntax includes:
- `\newpage` or `\pagebreak` → `{ type: 'pageBreak' }`
- `\pageborder` or `\pageborder{solid|double|thin}` → `{ type: 'pageBorder', style }`
- `---`, `\hrule`, `\hrulefill` → `{ type: 'divider' }`
- `\dottedlines{n}`, `\answerlines{n}`, or lines of 14+ dot/space chars (12+ dots) → `{ type: 'dottedLines', count }` (clamped `1..30`)
- `\begin{columns}[rule]{2|3} ... \columnbreak ... \end{columns}` (or `multicols`) → `{ type: 'columns', count, rule, columns }` (recursively parsed!)
- `\begin{choices}[cols] ... \item \square ... \end{choices}` → `{ type: 'choiceGrid', cols, checkbox, items }`
- `\logo[left|right|center]{assetId}{alt?}` → `{ type: 'logo', ... }`
- `\footer[double|single|none]{left}{right}` or lines containing `\hfill` → `{ type: 'footerBlock', left, right, rule }`
- `\header[box=dashed|box=solid|rightbox=dashed|rightbox=solid]{left}{right}` (or `\headerbox`), `\headerleft{...}`, `\headerright{...}` → `{ type: 'headerBlock', ... }` (also extracts nested `\logo{id}`)
- `\title{...}` / `# ...`, `\subtitle{...}`, `\meta{...}` / `\date{...}`
- `\exercice{label}{title?}` / `\exercise{...}`, `## ...`, `### ...`, `\section*{...}`, `\subsection*{...}`
- `$$ ... $$`, `\[ ... \]`, `\begin{align*|equation*|gather*|multline*|alignat*}` → `{ type: 'displayMath', latex, tag }` (supports `\tag{...}`)
- `\begin{tabular}{colSpec} ... \end{tabular}` and Markdown pipe tables (`| ... |`) → `{ type: 'table', alignments, verticalBorders, rows, horizontalBorders, caption }`
- `\begin{figure|figure*|tikzpicture|graph|diagram}[id,right|center]{caption?} ... \end{figure}` → `{ type: 'figure', ... }` (also extracts `\includegraphics{id}` and `\caption{...}`, and parses nested `tabular` inside a figure as a `table`)
- Callouts: `\begin{callout|theoreme|definition|remarque|proposition|lemme|exemple|rappel|indication}{label?} ...`
- Lists: `\begin{itemize|enumerate}` and Markdown `- ` / `• ` bullets (if **every** item begins with a checkbox token, converts them into bullet-free `checkboxItem` blocks instead of a list!)
- Standalone checkbox lines (`\checkbox`, `\square`, `\Box`, `□`, `☐`, `- □`) → `{ type: 'checkboxItem' }`
- Subquestions: `(a) `, `a) `, `a. ` (lowercase `a–h`) → `{ type: 'subquestion', label, rawPrefix, content }`
- Questions: `1. `, `1) `, `Question 1 : ` → `{ type: 'question', label, rawPrefix, content }`
- Plain consecutive lines → merged into `{ type: 'paragraph', content }`. Lines starting with `%` are ignored as comments.

Inline text formatting is parsed by `parseInlineSegments(input)` (`src/core/latexParser.ts:41–200`), producing `text`, `math` (`$...$` or `\(...\)`), `bold` (`\textbf{...}` or `**...**`), `italic` (`\emph{...}`, `\textit{...}`, or `*...*`), `underline` (`\underline{...}`), and `illisible` (`[illisible]`/`[illegible]`). It also unescapes `\$`, `\&`, `\%`, `\_`, `\#`, `\{`, `\}`, and `\ ` into plain characters.

```ts
// src/core/latexParser.ts (lines 55-61)
if (input[i] === '\\' && i + 1 < input.length) {
  const next = input[i + 1];
  if (next === '$' || next === '&' || next === '%' || next === '_' || next === '#') {
    buffer += next;
    i += 2;
    continue;
  }
```

### Step B — Pagination & Page Fitting (`src/core/pagination.ts`)
- `estimateBlockHeightMm(block, style, contentWidthMm)` estimates each block's height in millimeters on A4 (`210 × 297 mm`).
  - Note: a right-aligned `figure` with an `assetId` is estimated as only `10 * fontScale` mm (assuming text wraps beside it); a centered `figure` is `48 * fontScale` mm.
  - `footerBlock` and `pageBorder` return `0` (reserved separately).
- `computePageFitScale(blocks, style, autoFitOnePage)` computes:
  - `scale = 1` if `!autoFitOnePage` or `estimatedHeightMm <= usableHeightMm`.
  - Otherwise `Math.max(0.72, Math.min(1, Math.sqrt(rawRatio) * 0.98))` where `rawRatio = usableHeightMm / estimatedHeightMm`.
- `paginateBlocks(blocks, style, autoFitOnePage)`:
  ```ts
  // src/core/pagination.ts (lines 222-227)
  const allReasonable = nonEmpty.every(
    (p) => computePageFitScale(p, style, true).estimatedHeightMm <= 460
  );
  if (hasExplicitBreaks || allReasonable) {
    return nonEmpty.map((p, idx) => buildPage(p, idx + 1));
  }
  ```
  - When `autoFitOnePage` is `true` (default), explicit `\newpage` chunks stay strictly 1-to-1 with 1 `PaginatedPage` each, **and** a single unbroken page stays on 1 page as long as `estimatedHeightMm <= 460`.
  - If `autoFitOnePage` is `false`, or if there are **no** `\newpage` breaks and `estimatedHeightMm > 460`, it splits automatically using a greedy vertical sum with heading orphan lookahead (`Math.min(usableHeightMm * 0.4, nextBlockHeight)`).

### Step C — Preview Rendering (`src/components/DocumentPreview.tsx`)
- `ScaledA4Sheet` wraps an `<article data-preview-page={pageNumber}>` sized at `794px` wide × `minHeight: 1123px` (96 dpi A4), scaled with CSS `transform: scale(zoom)`. A `ResizeObserver` measures `scrollHeight` so the outer container reserves the true scaled height.
- Effective margins:
  - Default (`applyStyleExample === false`): `{ top: 12, right: 12, bottom: 13, left: 12 }` mm (ignores `styleProfile.marginsMm`, which defaults to 14 mm!).
  - When `applyStyleExample === true`: uses `styleProfile.marginsMm`.
- **Page borders:** drawn on an inner wrapper `<div>` with `min-h-[1025px]` (`solid` `1.4px`, `double` `3px`, or `thin` `1px`).
- **Headers:** flex row (`justify-between`) with left `max-w-[52%]` and right `max-w-[48%]`, optional dashed/solid border boxes, and `mix-blend-multiply` logo `<img>`.
- **Columns:** CSS Grid (`gridTemplateColumns: repeat(count, minmax(0, 1fr))`), vertical divider via `border-l` when `block.rule` is true.
- **Figures:** right-aligned figures use CSS `float-right w-[35%] max-w-[235px]`; centered figures use `clear-both mx-auto max-w-[78%]`. Only the single block immediately after a right-floated figure receives `allowFloatBeside={true}` (so `exercise` won't apply `clear-both` when placed right after a right-floated figure).
- **Footers:** placed inside the inner flex column with `mt-auto`, rendering `parseInlineSegments` on both `left` and `right`, plus optional `border-t` (`single`) or `border-t-[3px] border-double` (`double`).
- **Math:** rendered with `katex.render(sanitized, el, { displayMode, throwOnError: false, strict: false, trust: false })`. `[illisible]` inside math is replaced with `\textcolor{#8b2635}{\text{[illisible]}}`.
- **Security:** images are only rendered if `isSafeImageDataUrl(url)` returns true (`data:image/(png|jpeg|jpg|webp);base64,...`).

---

## 6. How Figures Are Found and Cropped

1. **Detection (AI-only):**
   - There is **no** client-side computer vision, contour detector, or OCR bounding-box finder.
   - Gemini itself returns normalized integer bounding boxes `[ymin, xmin, ymax, xmax]` in `0..1000` for `headerBanner.box_2d` and `figures[].box_2d` inside the same `transcribePageImageBrowser` call.
   - `parseBox2d()` (`src/services/geminiBrowser.ts:562–573`) and `normalizeBox()` (`src/utils/imageCrop.ts:20–34`) clamp values to `0..1000`, fix swapped min/max, and reject boxes smaller than `15` units (1.5% of page width or height).

2. **Automatic Cropping (`cropAndEnhanceRegion`, `src/utils/imageCrop.ts:179–240`):**
   - Works on `prepared.dataUrl` (the already-rotated, ≤2200 px JPEG that Gemini saw).
   - Expands the box outward with padding:
     ```ts
     // src/utils/imageCrop.ts (lines 203-204)
     const padX = Math.round(((xmax - xmin) / 1000) * srcW * padPct + srcW * 0.004);
     const padY = Math.round(((ymax - ymin) / 1000) * srcH * padPct + srcH * 0.004);
     ```
     Called from `App.tsx` with `padPct: 0.015, maxEdge: 1200` for logos and `padPct: 0.012, maxEdge: 1000` for figures.
   - Draws onto a white `<canvas>` (scaled down if larger than `maxEdge`).
   - Outputs a **PNG** data URL (`canvas.toDataURL('image/png')`).

3. **Paper Whitening (`enhanceScanCanvas`, `src/utils/imageCrop.ts:50–173`):**
   - Converts RGB to grayscale luminance (`0.299R + 0.587G + 0.114B`).
   - Computes global 85th-percentile white point (clamped `125..252`).
   - Splits the crop into a coarse grid (`2..8` cols/rows, ~70 px tiles) and estimates each tile's local paper white as the **82nd percentile** (guards against solid dark seals by falling back to `globalWhite` if `tileWhite < globalWhite * 0.72`).
   - Bilinearly interpolates `localWhite` per pixel, computes `ratio = lum / localWhite`:
     - `ratio >= 0.87` → pure white (`255`)
     - `ratio <= 0.38` → dark charcoal (`14..48`)
     - in between → smooth power curve `Math.pow(t, 1.35)` from `48` to `255`
   - Outputs grayscale RGB (`r = g = b = out, a = 255`).

4. **Manual Adjustment (`src/components/CropAdjustModal.tsx`):**
   - Opened via the **Crops** button on a photo row or **Adjust crops** in Compare view.
   - Rotates `page.dataUrl` using `prepareImageForConversion` if `page.rotation !== 0` so coordinates match Gemini.
   - Lets the user drag boxes, resize via 8 handles (`nw/ne/sw/se/n/s/e/w`), nudge edges inward by 8 units (`Trim top/bottom/left/right`), expand all sides by 10 units, toggle `Whiten paper background & remove shadows`, switch figure alignment (`right` / `center`), or add/delete **Logo** and **Figure** boxes.
   - Crops with `padPct: 0, maxEdge: 1400` (`maxEdge: 900` for the live preview thumbnail).
   - **Notable quirks:**
     - `handleApplySelected` calls `onAddLatexReference` for newly added boxes (appending `\logo{...}` or `\begin{figure}...` to `page.latex`). **`handleApplyAll` does NOT call `onAddLatexReference` for newly added boxes.**
     - New manual boxes use `assetId = ${page.id.slice(0, 8)}_${id}` instead of `${page.id}_${rawId}`.

---

## 7. How the Style Example Is Analyzed and Applied

- **Upload & analysis (`src/components/SettingsPanel.tsx`):**
  - Accepts JPG, PNG, WebP, or PDF (`isSupportedStyleFile` in `src/utils/imagePrep.ts`).
  - If an API key is set, immediately calls `extractStyleProfile(...)` → `extractStyleFromExampleBrowser(...)` in `src/services/geminiBrowser.ts` (sends the file base64 with the verbatim prompt/schema from Section 4B).
  - If no API key is set yet, saves the raw file data URL so the user can click **Analyze layout** later.
  - Saves `styleProfile` (`source: 'extracted'`), `styleExampleDataUrl`, `styleExampleMimeType`, and `styleExampleName` in `settings` (`localStorage`). If `localStorage` quota is exceeded, `LocalStorageSettingsRepository.saveSettings()` retries **without** `styleExampleDataUrl` while keeping the extracted JSON `styleProfile`.

- **Default OFF (`applyStyleExample: false`):**
  - Defined in `DEFAULT_SETTINGS` (`src/core/documentModel.ts:255`).
  - The style example is **never sent** to Gemini during photo transcription (`transcribePageImageBrowser` does not receive `styleProfile`).
  - When `applyStyleExample === false` (default), the preview/exporters ignore most `styleProfile` overrides:
    - Font stays serif (`Source Serif 4` in preview, `times` in PDF, `Cambria` in Word).
    - Accent color stays `#141414`.
    - Margins stay `{ top: 12, right: 12, bottom: 13, left: 12 }` mm (in preview/PDF/Word; `texExporter.ts` still uses `style.marginsMm` which defaults to `14` mm!).
    - Title/subtitle/meta alignment stays centered (unless changed inside LaTeX).
    - Question/subquestion prefixes preserve `rawPrefix` from the photo (e.g. `1)` stays `1)`).
    - Exercise headings stay underlined bold.
    - Page numbers stay off unless a `\footer` block is printed.
    - Global `showHeaderRule` and 2-column page override stay off.
  - **Subtle leak even when `applyStyleExample === false`:** `styleProfile.fontSizePt` and `styleProfile.lineHeight` are **still used** by `paginateBlocks()`, `DocumentPreview`, `pdfBrowserExporter`, and `docxBrowserExporter`! So if a user uploaded a style example with a different font size or line height, those two values still affect layout even with the override checkbox unchecked.

- **When `applyStyleExample === true`:**
  - **Preview (`DocumentPreview.tsx`):** applies `fontFamily`, `accentColor`, `marginsMm`, `titleAlignment`, `titleRule`, `exerciseHeadingStyle` (`underline`/`bold`/`boxed`/`rule-below`), `questionNumberStyle`, `subquestionStyle`, `displayMathAlignment`, `showPageNumbers`, `showHeaderRule`, and `columns === 2`.
  - **PDF (`pdfBrowserExporter.ts`):** applies `fontFamily` (`times`/`helvetica`), `accentColor`, `marginsMm`, `titleAlignment`, `titleRule`, `questionNumberStyle`, `subquestionStyle`, `displayMathAlignment`, `showPageNumbers`, and `exerciseHeadingStyle` (`underline` vs non-underline only — does **NOT** draw `boxed` or `rule-below`). Does **NOT** apply `showHeaderRule` or `style.columns === 2`.
  - **Word (`docxBrowserExporter.ts`):** applies `fontFamily` (`Cambria`/`Calibri`), `accentColor`, `marginsMm`, `titleAlignment`, `questionNumberStyle`, `subquestionStyle`, `displayMathAlignment`, `showPageNumbers`, and `exerciseHeadingStyle` (`underline` vs non-underline only). Does **NOT** apply `titleRule`, `boxed`, `rule-below`, `showHeaderRule`, or `style.columns === 2`.
  - **LaTeX (`texExporter.ts`):** applies `fontFamily`, `accentColor`, `marginsMm`, `lineHeight`, `titleAlignment`, `titleRule`, `exerciseHeadingStyle` (all 4), `displayMathAlignment`, `showPageNumbers`, and `columns === 2` (`twocolumn` option, only when `useStyleOverride` is true). Question/subquestion formatting uses `useStyleOverride`.

---

## 8. How PDF, Word, LaTeX, and Print Exports Work (and Why They Differ from Preview)

### 1. PDF Export (`src/services/exporters/pdfBrowserExporter.ts`)
- Parses `source` with `parseDocumentSource` and paginates with `paginateBlocks`.
- Uses **jsPDF** (`a4`, portrait, unit `pt`, `compress: true`).
- **Fonts:** only standard built-in PDF fonts — `'times'` (serif), `'helvetica'` (sans), and `'courier'` (`[illisible]` & failed math fallback). It does **NOT** embed `Source Serif 4` or any custom Unicode/Arabic font.
- **Text sanitization:** `sanitizePdfText()` replaces narrow/non-breaking spaces with regular spaces and `\u2010-\u2012` / `\u2212` with `-`.
- **Math:** converts TeX → SVG in memory via `mathjax-full` (`TeX` with `AllPackages` + `SVG({ fontCache: 'none' })`, `exToPt = fontSizePt * 0.465`), replaces `currentColor` with `#141414`, parses with `DOMParser`, and draws vector paths into jsPDF via `doc.svg(...)` (`svg2pdf.js`). On error, falls back to italic text (inline) or `courier` wrapped text (display).
- **Layout:** custom `tokenizeInline()` → `wrapTokens()` → `drawLines()` engine inside `renderBlocksInRegion(...)`.
  - Draws `pageBorder` (`solid`/`double`/`thin`), `drawDashedRect()` for dashed header boxes, vector square checkboxes (`doc.rect`), native dotted lines (`doc.setLineDashPattern([1.2, 2.2], 0)` at `0.7pt`), vector tables, vertical column divider lines, and pinned bottom footers (`footerBaselineY = A4_HEIGHT_PT - outerBottom - borderPadBottom - 4`).
- **Why PDF differs from preview:**
  - Different math engine (MathJax SVG vs KaTeX) and different ex-to-pt sizing.
  - Different fonts (`times`/`helvetica` PDF metrics vs Google Fonts `Source Serif 4`/`Plus Jakarta Sans`), causing different line wrapping and widths.
  - No automatic page-break inside `renderBlocksInRegion()`: if a page is still taller than A4 at `fitScale = 0.72`, content runs past the bottom margin and overlaps the footer instead of breaking cleanly.
  - `pageFooter.left`/`right` and placeholder figure `heading` skip `parseInlineSegments()` (see Section 11).
  - `[illisible]` underline is a **solid** line (`doc.line`), not dashed.
  - Missing `style.columns === 2`, `showHeaderRule`, and `exerciseHeadingStyle: 'boxed' | 'rule-below'`.
  - Slightly different image max heights (centered figure: `165pt` PDF vs `230px` preview; right figure: `148pt` PDF vs `200px` preview).
  - Right-float tracking (`localFloat`) is single-level and only skips `clearLocalFloat()` on the single immediately following `exercise` (`justOpenedRightFloat`).

### 2. Word Export (`src/services/exporters/docxBrowserExporter.ts`)
- Parses and paginates the same way (`parseDocumentSource` + `paginateBlocks`), creating **one Word `section` per `PaginatedPage`**.
- Uses **`docx`** (`Document`, `Paragraph`, `Table`, `Footer`, `ImageRun`, `Packer.toBlob`).
- **Fonts:** `'Cambria'` (serif) or `'Calibri'` (sans), fallback math `'Cambria Math'`.
- **Editable equations:** converts TeX → MathML via `temml.renderToString(clean, { displayMode, throwOnError: false, xml: true })`, then MathML → OMML XML via `mml2omml(mathml)`, adds `xmlns:m` and `xmlns:w` namespaces (`normalizeOmmlNamespace`), wraps display math in `<m:oMathPara>`, and imports via `ImportedXmlComponent.fromXmlString(...)`. Falls back to italic `TextRun` on error.
- **Headers, columns, choice grids, footers:** built with Word `Table`s (borderless except where `leftBox`/`rightBox`, column rule, or footer top rule are specified).
- **Footers:** if `ftr.right` is purely digits (`/^\d+$/`), replaces it with dynamic `PageNumber.CURRENT`.
- **Why Word differs from preview:**
  - Microsoft Word / LibreOffice Writer lay out tables, font metrics, and OMML equations differently than HTML/CSS.
  - `lineTwips = Math.round(style.lineHeight * 185)` and `sizeHalfPt = Math.max(15, Math.round(style.fontSizePt * page.fitScale * 2))` (hard floor `7.5pt`).
  - **No CSS float-right support:** right-aligned figures are rendered as right-aligned standalone paragraphs **above** the exercise instead of beside the text!
  - `ftr.left`/`ftr.right`, `question.label`, `subquestion.label`, and `callout.label` skip `parseInlineSegments()`.
  - `pageBorder` uses Word page borders (`space: 12`), not an inner box hugging the content.
  - Missing `titleRule`, `showHeaderRule`, `style.columns === 2`, `exerciseHeadingStyle: 'boxed' | 'rule-below'`.
  - No `figure` placeholder box is rendered if `assetId` is missing (it outputs nothing!).

### 3. LaTeX Export (`src/core/texExporter.ts`)
- Calls `parseDocumentSource(source)` (does **not** paginate).
- Outputs a standalone `.tex` document with `\documentclass[${fontSize}pt,a4paper${columnsOpt}${fleqnOpt}]{article}` (`fontSize` snapped to `10`, `11`, or `12`), `inputenc`, `fontenc`, `[french]{babel}`, `amsmath,amssymb,amsthm,mathtools`, `geometry`, `xcolor`, `ulem` (`\normalem`), `setspace`, `enumitem`, plus `graphicx` / `multicol` if needed.
- Uses `lmodern` (serif) or `helvet` (sans).
- **Why LaTeX differs from preview:**
  - Output `.tex` references images as `assets/${safeId}.png`, **but FolioMath does NOT download a ZIP or bundle the cropped PNG files!** The user must supply/export those images separately to compile in Overleaf/pdfLaTeX.
  - `pageBorder` emits only a comment (`% Page border (...) — rendered via fancybox/tikz in full LaTeX build`).
  - `headerBlock` drops `dashed` vs `solid` distinction (both emit `\fbox{...}`).
  - Right-floated figures are emitted centered (`\begin{center}\includegraphics[width=0.36\linewidth]...\end{center}`), not wrapped with `wrapfig`.
  - `choiceGrid` uses a plain `tabular` without column-width wrapping, so long choices can overflow horizontally.
  - `footerBlock` emits `\vfill ... \noindent left \hfill right` inline instead of `fancyhdr`.
  - Margins come from `style.marginsMm` (default `14mm`) even when `useStyleOverride === false`.

### 4. Print / Save as PDF (`window.print()` + `src/index.css`)
- Hides everything marked `.no-print` (top bar, editor, toolbars, mobile nav) and prints the live DOM `.a4-paper` elements directly using the browser's own print engine and **KaTeX** fonts + `Source Serif 4`.
- **Why Print can differ from preview:**
  - Each `.a4-paper` uses `width: 210mm; min-height: 297mm; transform: none !important; page-break-after: always;`. Because it uses `min-height` (no `height: 297mm; overflow: hidden`), any content slightly taller than 297 mm overflows onto a second printed page.
  - Note: if the user prints while on the **Compare** tab, only the single visible comparison sheet is mounted inside `.print-only-container`.

---

## 9. Editor, Compare, and Settings Pages + Browser Storage

### Editor (`src/components/SourceEditorPanel.tsx`)
- Editable document title/filename input (`documentTitle`), live autosave indicator (`Saved` / `Saving...`), count of `[illisible]` markers, and **Clear** button.
- Grouped snippet toolbar (**Math**: Frac, Int, Sum, Eq, Det; **Layout**: Border, HdrBox, 2 Cols, Choices, Dots, Footer; **Blocks**: Ex, Check, Table, `[illisible]`).
- Undo/Redo stack (up to 80 snapshots, `Ctrl/⌘+Z`, `Ctrl/⌘+Shift+Z`, `Ctrl/⌘+Y`).
- Find & Replace bar (`Ctrl/⌘+F` / `Ctrl/⌘+H`, case-insensitive, Replace / Replace All, max 500 matches highlighted by count).
- Live syntax checker (`validateLatexSyntax`: balanced `$$`, `$`, `{}`, `\[`/`\]`).
- Collapsible **Suspected typos kept as printed** panel; clicking a warning jumps to the first case-insensitive match of the excerpt (or `...`-split segment) in the textarea; checkmark dismisses it.
- Custom zero-dependency regex syntax highlighter rendered on a `<pre>` behind a transparent `<textarea>` (scroll-synced with a line-number gutter).
- Resizable desktop split pane (`splitWidthPx`, default `480px`, double-click divider to reset) and Show/Hide preview toggle.

### Compare (`src/components/CompareView.tsx`)
- Side-by-side **Original Photo** (`activePage.dataUrl || activePage.previewUrl`, rotated via CSS `rotate(${activePage.rotation}deg)`) vs **Typeset Output** (single-page `DocumentPreview`).
- Page navigation (`<`/`>`), rotate clockwise button, and **Adjust crops** button.
- **Magnifier:** toggleable (`Esc` closes), **Linked / Unlinked** mode mirroring normalized `(nx, ny)` coordinates between both panes, adjustable zoom `1.5×..4.5×` via non-passive `wheel` event listener or two-finger pinch on touch devices.
  - Photo lens: circular `div` with CSS `backgroundImage` scaled to `dispW * zoomLevel`.
  - Preview lens: clones the live unscaled `794px` A4 DOM sheet inside a clipped circular container so KaTeX math stays vector-sharp.
- On mobile (`< lg`), switches to an **Original photo / Typeset output** toggle.

### Settings (`src/components/SettingsPanel.tsx`)
Six sections plus **Reset to defaults** (which keeps `apiKey` and `selectedModel`):
1. **API and model:** password/show toggle input for Gemini API key, **Test key**, **Delete key**, Vision Model dropdown with tier note disclaimer.
2. **Style example:** preview thumbnail (or PDF icon), summary/metrics, **Apply style example overrides** checkbox (off by default), **Upload image or PDF** / **Replace example**, **Analyze layout**, **Remove**.
3. **Appearance:** Light / Dark theme (keeps `.a4-paper` white), Interface text size (`Small` `14.5px`, `Medium` `16px`, `Large` `17.5px`).
4. **Editor:** font size slider (`11..18 px`), line wrapping toggle.
5. **Magnifier:** lens diameter (`140..320 px`), default zoom (`1.5×..4.5×`).
6. **Export:** default preview zoom (`60%..120%`), **Fit each photo onto one A4 page** (`autoFitOnePage`), **Embed cropped logos and figures** (`exportEmbedCrops`).

### What Is Saved in the Browser (`localStorage`)
| Key | Defined In | Contents | Notes |
| --- | --- | --- | --- |
| `foliomath:settings:v1` | `src/services/storage/localStorageRepo.ts` | Entire `AppSettings`: **plaintext `apiKey`**, `selectedModel`, `theme`, `applyStyleExample`, `styleProfile`, `styleExampleDataUrl`, `styleExampleMimeType`, `styleExampleName`, `uiFontSize`, `editorFontSize`, `editorWordWrap`, `defaultPreviewZoom`, `magnifierSize`, `magnifierZoom`, `exportEmbedCrops`, `autoFitOnePage`. | On quota error, drops `styleExampleDataUrl` and re-saves. |
| `foliomath:workspace:v1` | `src/services/storage/localStorageRepo.ts` | `SavedWorkspace`: `documentTitle`, `combinedSource`, `warnings`, `isDemoLoaded`, `updatedAt`. | Debounced 280 ms. On load, `App.tsx:98–104` auto-inserts `\newpage` before `% --- Page [2-9]\d*: ...\n\(logo|header){` if missing. |
| `foliomath:assets:v1` | `src/App.tsx:30` | `DocumentAssets` (`Record<string, string>` mapping asset IDs to cropped PNG data URLs). | Best-effort; silently skips if exceeding browser `localStorage` quota (~5 MB). |

**NOT saved (in-memory React state only — lost on page refresh):**
- `pages` (`PageSource[]`): uploaded original photo data URLs, file names, rotation angles, conversion statuses, per-page `latex`, and `detectedRegions` crop boxes.
- `models`: fetched list of accessible Gemini models (re-fetched silently on mount if `apiKey` is present).
- UI state: `activeTab`, `splitWidthPx`, undo/redo history, search query.

---

## 10. Running on Your PC & Deploying to GitHub Pages

### Local Scripts (`package.json`)
- `npm install` — install dependencies.
- `npm run dev` — starts Vite dev server on `http://localhost:3000` (`vite --port=3000 --host=0.0.0.0`).
- `npm run build` — builds static site into `dist/` (`vite build`).
- `npm run preview` — serves built `dist/` locally on port `4173` (`vite preview --port=4173 --host=0.0.0.0`).
- `npm run lint` — runs TypeScript type check (`tsc --noEmit`).
- `npm test` — runs unit tests (`tsx --test src/core/core.test.ts`).
- `npm run clean` — deletes `dist/`.

### Key Vite Config (`vite.config.ts`)
- `base: './'` — makes built asset URLs relative so GitHub Pages subpath hosting (`https://user.github.io/repo/`) works cleanly.
- Aliases `mathjax-full/js/components/version.js` to `src/utils/mathjaxVersionShim.ts` (and defines `PACKAGE_VERSION: '3.2.2'`) so `mathjax-full` bundles in Vite/browser without crashing on `fs`/`package.json`.
- Custom `copy-unbundled-src-assets` build plugin copies `src/assets` → `dist/src/assets` if present.
- `server.hmr` and `server.watch` are disabled only when `DISABLE_HMR === 'true'`.

### GitHub Pages Deployment (`.github/workflows/deploy-pages.yml`)
- Triggers on push to `main` or `master`, or manual `workflow_dispatch`.
- Permissions: `contents: read`, `pages: write`, `id-token: write`.
- Build job (Ubuntu, Node.js `22`):
  1. `actions/checkout@v4`
  2. `actions/setup-node@v4` (`node-version: 22`)
  3. `npm install --no-audit --no-fund`
  4. `npm run build`
  5. `actions/upload-pages-artifact@v3` (`path: ./dist`)
- Deploy job: `actions/deploy-pages@v4` targeting `github-pages` environment, then writes the live URL into `$GITHUB_STEP_SUMMARY`.
- Requires GitHub repository **Settings → Pages → Build and deployment → Source** set to **GitHub Actions**.
- Note: `.github/workflows/deploy-pages.yml` uses `npm install --no-audit --no-fund` (not `npm ci`). The repository contains `bun.lock` and no `package-lock.json`. *(In an earlier GitHub Actions run, peer dependency resolution between `vite@8` and an older `esbuild` version was reported; if `npm install` fails with `ERESOLVE` on GitHub Actions, verify resolved peer versions or pass `--legacy-peer-deps` / update the lockfile.)*

---

## 11. What Was Actually Tested, What Is Unfinished/Broken, and Likely Causes of the 4 Problems

### What Was Actually Tested
- **Unit tests (`npm test`):** `src/core/core.test.ts` — **15/15 passing** in the previous verification turn (covers `parseInlineSegments`, `parseDocumentSource`, `validateLatexSyntax`, `paginateBlocks`, `exportToLatex`, `filterAndRankImageModels`, `header`/`headerleft`/`headerright`, `tabular`/Markdown tables/`figure`/`tikzpicture`, `logo`/`footer`/`\hfill`/`\meta`, `imageCrop` helpers, `combinePageSources`, ampersand unescaping, photo-first layout commands, `autoFitOnePage`, `formatQuestionLabel`).
- **Build & type check:** `vite build` (`compile_applet`) and `tsc --noEmit` (`lint_applet`) passed with 0 errors in the previous verification turn.
- **Real browser verification (`playwright-cli`):** Verified preview, compare magnifier (desktop & mobile), editor, settings (light/dark), and exported 1-page PDFs (`physics_exam_v2.pdf`, `algebra_exam_v2.pdf`) using **manually provided faithful transcriptions and canvas crops** — final run had 0 console errors (after fixing a passive `wheel` listener warning in `CompareView.tsx`).
- **NOT tested:**
  - **Live Gemini API calls** (`listAccessibleImageModelsBrowser`, `transcribePageImageBrowser`, `extractStyleFromExampleBrowser`) were **never tested** in this container because no user API key is available.
  - Real-world Word (`.docx`) opening in Microsoft Word / LibreOffice Writer and real LaTeX (`.tex`) compilation in Overleaf/pdfLaTeX were **not** verified end-to-end.
  - `CropAdjustModal` end-to-end drag/save on real multi-page converted photos was not re-tested after live conversion.

### Unfinished, Subtle Bugs, or Incomplete Features Found in the Actual Code
1. **`Editor` edits get overwritten by page actions:** `SourceEditorPanel` edits `combinedSource`, not `pages[i].latex`. Reordering, rotating? (no, rotating alone doesn't sync), deleting a page, saving/deleting a crop, or converting pending pages calls `syncCombinedFromPages(nextPages)`, which rebuilds `combinedSource` from `pages[i].latex` and wipes out manual Editor edits.
2. **Original photos & crop boxes vanish on reload:** `pages` (`PageSource[]`) is React state only and never saved to `localStorage`, so after refreshing the page, Compare View shows "No original photo uploaded yet" and `CropAdjustModal` cannot be opened for previously converted pages.
3. **`CompareView` magnifier ignores photo rotation:** The lens renders `backgroundImage: url("${activePage.dataUrl}")` without applying `rotate(${activePage.rotation}deg)` (`src/components/CompareView.tsx:462–466`).
4. **`CompareView` preview lens cache key is stale-prone:** `host.dataset.sheetKey` only checks `${selectedPageId}_${combinedSource.length}` (`src/components/CompareView.tsx:115`), so same-length edits or updated crops won't refresh the lens clone.
5. **`CompareView` ignores manual `combinedSource` edits when `activePage.latex` exists:** Line 216 prefers `activePage.latex` over `combinedSource`.
6. **`CropAdjustModal` "Save all crops" skips LaTeX insertion:** Only `handleApplySelected` calls `onAddLatexReference` for newly created manual boxes (`src/components/CropAdjustModal.tsx:206–212`); `handleApplyAll` (`lines 218–236`) does not.
7. **`\begin{choices}` always draws checkboxes:** `src/core/latexParser.ts:661` sets `checkbox: anyCheckbox || true` (always `true`).
8. **LaTeX `.tex` export doesn't bundle cropped PNGs:** It writes `\includegraphics{assets/<id>.png}` without exporting the PNG files or a ZIP.
9. **Two different fallback model names:** `App.tsx` / `SettingsPanel.tsx` fall back to `'gemini-helium'`, while `geminiBrowser.ts` falls back to `'gemini-2.5-flash'`.
10. **PDF exporter has no Arabic/Tifinagh/extended Unicode font:** Non-Latin text outside cropped `\logo{header}` images will render garbled or blank with jsPDF's built-in standard fonts.
11. **`styleProfile.fontSizePt` and `lineHeight` leak when `applyStyleExample === false`** (see Section 7).
12. **`Settings` API key has no usage/quota bar:** Google's API does not expose remaining free-tier quota to client-side keys.

### Likely Causes of the 4 Specific Problems

#### 1. "The PDF looks very different from the photo"
- **Gemini output fidelity:** The entire layout depends on Gemini emitting the exact custom LaTeX commands (`\pageborder`, `\header[box=dashed]{...}{\logo{header}}`, `\begin{columns}[rule]{2}`, `\begin{choices}[2]`, `\dottedlines{N}`, `\footer[double]`). If Gemini omits them, stacks headers vertically, or emits plain Markdown bullets (`- ...`), the parser cannot reconstruct the original geometry.
- **Different fonts & rendering engines:** `pdfBrowserExporter.ts` only uses jsPDF's standard `'times'`/`'helvetica'`/`'courier'` fonts and MathJax SVGs (with `exToPt = fontSizePt * 0.465`), which differ in width, height, and visual weight from both the photographed exam and the KaTeX/`Source Serif 4` preview.
- **Missing exporter features:** `pdfBrowserExporter.ts` does not implement `boxed` or `rule-below` exercise headings, `showHeaderRule`, or `style.columns === 2`, and uses different figure height caps (`148pt`/`165pt` vs `200px`/`230px` in preview).
- **Float handling:** `pdfBrowserExporter.ts` only preserves a right-floated figure for the single immediately following `exercise` (`justOpenedRightFloat`); any intermediate block clears the float and pushes subsequent content below the figure.
- **Single-page overflow:** `pdfBrowserExporter.ts` never adds a page break inside `renderBlocksInRegion()`, so tall content overflows and collides with the footer.

#### 2. "`\&` appears as text"
- **Primary code bug — renderers/exporters bypassing `parseInlineSegments()`:** Although `parseInlineSegments()` in `src/core/latexParser.ts` (lines 55–72) unescapes `\&` → `&`, these exact places render raw strings directly **without** calling it:
  - `src/services/exporters/pdfBrowserExporter.ts:1408–1413` (`pageFooter.left` and `pageFooter.right`)
  - `src/services/exporters/docxBrowserExporter.ts:844,856` (`ftr.left` and `ftr.right`)
  - `src/services/exporters/pdfBrowserExporter.ts:1348–1350` (placeholder figure heading)
  - `src/components/DocumentPreview.tsx:422`, `pdfBrowserExporter.ts:1126`, `docxBrowserExporter.ts:697` (`callout.label`)
  - `pdfBrowserExporter.ts:973,990` and `docxBrowserExporter.ts:511,526` (`question`/`subquestion` labels)
  - `src/core/latexParser.ts:138–147` (`\text{...}` / `\textrm{...}` in prose copies raw inner text verbatim into `buffer`)
- **AI input cause:** Gemini models are heavily trained on LaTeX and frequently emit `\&` inside titles, headers, and subtitles despite Rule 4 of the system prompt forbidding it. Wherever one of the bypass paths above runs (especially footers), `\&` appears literally.

#### 3. "Figures are badly cropped"
- **AI-only bounding boxes:** `transcribePageImageBrowser` asks Gemini to guess `[ymin, xmin, ymax, xmax]` integers in `0..1000` in the same JSON response as text transcription. There is no image-level contour/layout segmentation or text-avoidance post-processing.
- **Unconditional outward padding:** `cropAndEnhanceRegion()` (`src/utils/imageCrop.ts:203–204`) adds `padPct` (`0.012` for figures, `0.015` for logos) **plus** `srcW * 0.004` / `srcH * 0.004` on all 4 sides, pulling in nearby stray words/lines when text sits close to a diagram (confirmed in earlier testing where stray text appeared beside a physics figure).
- **Smartphone skew / shadows:** Axis-aligned rectangles cannot exclude text bordering a tilted photo; `enhanceScanCanvas()` also converts everything to grayscale and uses an 82nd-percentile tile threshold, which can wash out faint thin arrows/labels or leave dark shadow bands if a shadow covers most of a tile.

#### 4. "One page becomes two"
- **The `460 mm` fallback in `paginateBlocks()` (`src/core/pagination.ts:222–227`):** Even with `autoFitOnePage === true`, if a document has **no explicit `\newpage`** (e.g. a single photo) and the **unscaled** `estimateBlockHeightMm` sum exceeds `460 mm`, `allReasonable` evaluates to `false` and `paginateBlocks()` falls back to automatic multi-page splitting at `usableHeightMm`! (Dense QCM sheets, tall matrices/display math, tables, or many `\dottedlines` can push the estimate past 460 mm.)
- **Explicit `\newpage` or setting off:** If `autoFitOnePage` is unchecked in Settings, or if Gemini emits a stray `\newpage` / `\pagebreak`, a single photo splits into two pages.
- **Browser Print & Word spillover:** Even when `paginateBlocks()` returns exactly **1** `PaginatedPage`,
  - **Print (`src/index.css:112–121`)** uses `min-height: 297mm` without fixed height/clipping, so content slightly taller than 297 mm spills onto a 2nd printed page.
  - **Word (`docxBrowserExporter.ts`)** relies on Word's own layout engine, table padding, and minimum `7.5pt` font floor (`sizeHalfPt >= 15`), so dense content can push the final lines onto page 2.
- **Historical restore regex:** `src/App.tsx:98–104` also injects `\newpage` on load before `% --- Page [2-9]\d*: ...\n\(logo|header){` if missing (intended for multi-page photos, not single pages).
