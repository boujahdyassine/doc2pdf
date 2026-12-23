# FolioMath

Turn smartphone photos of printed exercise sheets (especially university mathematics in French) into clean, LaTeX-style typeset **PDF**, editable **Word (.docx)**, and **LaTeX (.tex)** documents — **100% in your browser**, ready to host for free on **GitHub Pages** (`https://yourusername.github.io/project-name/`).

No backend server is required.

---

## Features

- **Runs fully in the browser**: Works as a static site on GitHub Pages (even under a `/project-name/` subpath) and on your own computer.
- **Multi-photo workflow**: Upload one or several photos (JPG, PNG, WebP) by drag-and-drop or file picker. Preview, reorder, rotate 90°, remove, and combine them into one document in your chosen order.
- **Faithful transcription rules**: Transcribes strictly in the original language without translating, solving, or summarizing. Ignores fingers, background, shadows, and bleed-through. Marks unreadable sections `[illisible]` and keeps suspected typos untouched while listing them as warnings.
- **Reusable style example**: Upload an image or PDF showing the layout and typography you want. Only layout and styling are extracted — never text, headers, or titles. Saved in your browser and reused until replaced or removed.
- **Live editor & comparison**: Compare your original photo side by side with the typeset A4 page, and edit text or LaTeX formulas with instant live preview.
- **Three real client-side downloads**:
  - **PDF (`.pdf`)** — selectable text and razor-sharp vector equations (generated right in your browser with jsPDF, svg2pdf.js, and MathJax SVG — never screenshots).
  - **Word (`.docx`)** — native editable Word equations (OMML), built in your browser.
  - **LaTeX (`.tex`)** — ready to compile with Overleaf, pdfLaTeX, or XeLaTeX.
  - **Print / Save as PDF** — uses your browser's native print engine with KaTeX fonts.
- **Light & dark mode** — switches the workspace interface while keeping the previewed and exported PDF crisp white.

---

## Host on GitHub Pages (Beginner Step-by-Step Guide)

> **Before you start**: Make sure you **never** put your Google AI Studio API key in any file. You will paste it inside **Settings** after the website opens, and it stays only inside your own browser.

### Step 1: Create a free GitHub account
1. Go to [https://github.com](https://github.com) and sign up (or log in).

### Step 2: Create a new repository
1. Click the **+** button in the top-right corner of GitHub → **New repository**.
2. Give it a name (for example `foliomath` — avoid spaces).
3. Choose **Public** *(free GitHub Pages hosting works on public repositories)*.
4. Leave **"Add a README file"** unchecked (this project already has one).
5. Click **Create repository**.
6. Copy the repository URL shown on the page — it looks like:
   ```text
   https://github.com/YOURUSERNAME/foliomath.git
   ```

### Step 3: Push your project code to GitHub
**Option A — Using AI Studio's GitHub panel (easiest):**
Click the GitHub export/sync button in AI Studio and connect it to the repository you just created.

**Option B — Using your computer's terminal:**
1. Download/unzip this project folder onto your PC.
2. Install **Git** from [https://git-scm.com](https://git-scm.com) if you don't already have it.
3. Open a terminal inside the project folder and run these commands one by one (replace `YOURUSERNAME` and `foliomath` with your own):
   ```bash
   git init
   git add .
   git commit -m "Initial commit"
   git branch -M main
   git remote add origin https://github.com/YOURUSERNAME/foliomath.git
   git push -u origin main
   ```

### Step 4: Turn on GitHub Pages
1. Open your repository on GitHub.
2. Click **Settings** (top tab bar of the repository).
3. In the left sidebar, click **Pages**.
4. Under **Build and deployment** → **Source**, change the dropdown from **Deploy from a branch** to **GitHub Actions**.
5. That's it! This project already includes `.github/workflows/deploy-pages.yml`.

### Step 5: Wait for the build and show the link at the top right
1. Click the **Actions** tab at the top of your repository.
2. You will see **"Deploy to GitHub Pages"** running (it takes about 1–2 minutes).
3. When it shows a green checkmark, click the run to see your clickable website link:
   ```text
   https://YOURUSERNAME.github.io/foliomath/
   ```
4. To display that clickable link in the **top-right "About" box** of your repository:
   - Go back to your repository's main page (**Code** tab).
   - Click the **gear icon** next to **About** on the right side.
   - Check **"Use your GitHub Pages website"**.
   - Click **Save changes**.
5. Click that link, open **Settings** inside FolioMath, paste your Google AI Studio API key, and click **Test key**.

*(Whenever you push new changes to `main` later, GitHub Actions automatically rebuilds and updates your site.)*

---

## Running Locally on Your Computer (Optional)

1. Install **Node.js LTS** (version 20 or 22) from [https://nodejs.org](https://nodejs.org).
2. Open a terminal inside the project folder and run:
   ```bash
   npm install
   npm run dev
   ```
3. Open [http://localhost:3000](http://localhost:3000).

To run the unit tests:
```bash
npm test
```

---

## What Cannot Work (or Has Limits) on GitHub Pages

- **No shared secret API key**: Because GitHub Pages only hosts static files (no backend server), it cannot keep a shared API key secret. Each person who opens the site enters their **own** Google AI Studio API key in **Settings**, stored only in their browser.
- **No cross-device sync or database**: Everything (your key, saved style example, and current document) is stored in that single browser's `localStorage`. Closing or switching from your PC to your phone will not sync data until you add a backend/database later.
- **Browser network/privacy extensions**: Because requests go directly from your browser to `generativelanguage.googleapis.com`, strict ad blockers, school/corporate firewalls, or certain browser extensions can occasionally block requests.
- **API billing/free-tier label**: Google's model list API does not tell us whether a model is free or paid for your key, so FolioMath never guesses a model is free — check Google AI Studio pricing if you hit quota limits.
- **Large style-example files in browser storage**: Browser `localStorage` is usually capped around ~5 MB, so if you upload a very large PDF as a style example, FolioMath keeps the extracted layout profile even if the browser cannot cache the original PDF file bytes.

---

## Project Structure (Ready for a Future Database)

```text
.github/workflows/deploy-pages.yml   # Automatic GitHub Pages deployment
public/.nojekyll                     # Ensures GitHub Pages serves all built files
vite.config.ts                       # Relative base ('./') for subpath hosting
src/
  core/                              # Pure logic (no React/DOM deps)
    documentModel.ts                 # Document AST, StyleProfile, PageSource, Settings types
    latexParser.ts                   # LaTeX-flavored parser, validator, page combiner
    pagination.ts                    # Smart A4 pagination (no split formulas/orphan headings)
    texExporter.ts                   # Standalone compile-ready .tex generator
    modelFilter.ts                   # Filters Gemini models list to vision-capable models
    core.test.ts                     # Unit tests (npm test)
  services/
    geminiBrowser.ts                 # Direct browser calls to Google Gemini REST API
    api.ts                           # Unified client interface for Gemini + exports
    exporters/
      pdfBrowserExporter.ts          # Browser-side jsPDF + svg2pdf.js + MathJax SVG exporter
      docxBrowserExporter.ts         # Browser-side docx + Temml + mathml2omml OMML exporter
    storage/                         # Database-ready repository layer
      types.ts                       # SettingsRepository & DocumentRepository interfaces
      localStorageRepo.ts            # Current browser localStorage implementation
      index.ts                       # Swap this provider to add Postgres/Supabase/Firebase later
  components/                        # Modular React UI components
```
