import {
  DEFAULT_STYLE_PROFILE,
  type GeminiModelInfo,
  type StyleProfile,
} from '../core/documentModel';
import { filterAndRankImageModels } from '../core/modelFilter';

export type GeminiErrorCode =
  | 'MISSING_KEY'
  | 'INVALID_KEY'
  | 'PERMISSION_DENIED'
  | 'RATE_LIMIT'
  | 'MODEL_NOT_FOUND'
  | 'SERVICE_UNAVAILABLE'
  | 'BAD_REQUEST'
  | 'NETWORK_ERROR'
  | 'PARSE_ERROR'
  | 'UNKNOWN';

export class GeminiClientError extends Error {
  code: GeminiErrorCode;
  status: number;

  constructor(code: GeminiErrorCode, message: string, status = 500) {
    super(message);
    this.name = 'GeminiClientError';
    this.code = code;
    this.status = status;
  }
}

const API_BASE = 'https://generativelanguage.googleapis.com/v1beta';

function mapGeminiError(err: unknown, httpStatus?: number): GeminiClientError {
  if (err instanceof GeminiClientError) return err;

  const rawMsg =
    err instanceof Error
      ? err.message
      : typeof err === 'string'
        ? err
        : 'Unexpected Gemini API error.';

  const upper = rawMsg.toUpperCase();

  if (
    httpStatus === 401 ||
    upper.includes('API_KEY_INVALID') ||
    upper.includes('API KEY NOT VALID') ||
    upper.includes('INVALID API KEY') ||
    upper.includes('UNAUTHENTICATED')
  ) {
    return new GeminiClientError(
      'INVALID_KEY',
      'Your Gemini API key appears invalid. Double-check it in Settings and make sure it comes from Google AI Studio.',
      401
    );
  }

  if (httpStatus === 403 || upper.includes('PERMISSION_DENIED')) {
    return new GeminiClientError(
      'PERMISSION_DENIED',
      'Access denied for this API key or model. Check key permissions in Google AI Studio or choose another model.',
      403
    );
  }

  if (
    httpStatus === 429 ||
    upper.includes('RESOURCE_EXHAUSTED') ||
    upper.includes('RATE LIMIT') ||
    upper.includes('QUOTA')
  ) {
    return new GeminiClientError(
      'RATE_LIMIT',
      'Rate limit or quota reached for this model. Wait a moment and retry, or switch to another model in Settings.',
      429
    );
  }

  if (httpStatus === 404 || upper.includes('NOT_FOUND')) {
    return new GeminiClientError(
      'MODEL_NOT_FOUND',
      'The selected model is not available for this API key. Click "Test key" in Settings to refresh the model list.',
      404
    );
  }

  if (
    httpStatus === 503 ||
    httpStatus === 502 ||
    httpStatus === 504 ||
    upper.includes('UNAVAILABLE') ||
    upper.includes('HIGH DEMAND') ||
    upper.includes('OVERLOADED')
  ) {
    return new GeminiClientError(
      'SERVICE_UNAVAILABLE',
      'This Gemini model is temporarily overloaded (503 high demand). Please click Retry in a few seconds, or switch to another model in Settings.',
      503
    );
  }

  if (
    err instanceof TypeError ||
    upper.includes('FAILED TO FETCH') ||
    upper.includes('NETWORKERROR') ||
    upper.includes('LOAD FAILED')
  ) {
    return new GeminiClientError(
      'NETWORK_ERROR',
      'Network error while contacting Google Gemini directly from your browser. Check your internet connection or browser extensions (ad blockers) and retry.',
      0
    );
  }

  if (httpStatus === 400 || upper.includes('INVALID_ARGUMENT')) {
    return new GeminiClientError(
      'BAD_REQUEST',
      `The Gemini API rejected the request: ${rawMsg.slice(0, 220)}`,
      400
    );
  }

  return new GeminiClientError('UNKNOWN', rawMsg.slice(0, 280), httpStatus || 500);
}

async function readErrorMessage(res: Response): Promise<string> {
  const text = await res.text().catch(() => '');
  try {
    const parsed = JSON.parse(text);
    if (parsed?.error?.message) {
      return `${parsed.error.status || res.status}: ${parsed.error.message}`;
    }
  } catch {
    // keep raw snippet
  }
  return text || `HTTP ${res.status}`;
}

function extractTextFromInteraction(payload: Record<string, unknown>): string {
  if (typeof payload.output_text === 'string' && payload.output_text.trim()) {
    return payload.output_text.trim();
  }
  const steps = Array.isArray(payload.steps) ? payload.steps : [];
  const collected: string[] = [];
  for (const step of steps) {
    if (!step || typeof step !== 'object') continue;
    const rec = step as Record<string, unknown>;
    if (rec.type === 'model_output' && Array.isArray(rec.content)) {
      for (const block of rec.content) {
        if (block && typeof block === 'object') {
          const b = block as Record<string, unknown>;
          if (b.type === 'text' && typeof b.text === 'string') {
            collected.push(b.text);
          }
        }
      }
    }
  }
  return collected.join('').trim();
}

function extractTextFromGenerateContent(payload: Record<string, unknown>): string {
  const candidates = Array.isArray(payload.candidates) ? payload.candidates : [];
  const first = candidates[0] as Record<string, unknown> | undefined;
  const content = first?.content as Record<string, unknown> | undefined;
  const parts = Array.isArray(content?.parts) ? content.parts : [];
  return parts
    .map((p) => {
      if (p && typeof p === 'object' && typeof (p as Record<string, unknown>).text === 'string') {
        return String((p as Record<string, unknown>).text);
      }
      return '';
    })
    .join('')
    .trim();
}

function stripJsonFence(raw: string): string {
  return raw
    .replace(/^```(?:json)?\s*/i, '')
    .replace(/\s*```$/, '')
    .trim();
}

function isTransientStatus(status: number): boolean {
  return status === 500 || status === 502 || status === 503 || status === 504;
}

function waitMs(ms: number): Promise<void> {
  return new Promise((resolve) => window.setTimeout(resolve, ms));
}

async function fetchWithTransientRetry(
  url: string,
  init: RequestInit,
  onRetry?: (attempt: number, maxAttempts: number, status: number) => void,
  maxRetries = 2
): Promise<Response> {
  let attempt = 0;
  // eslint-disable-next-line no-constant-condition
  while (true) {
    const res = await fetch(url, init);
    if (!isTransientStatus(res.status) || attempt >= maxRetries) {
      return res;
    }
    attempt += 1;
    onRetry?.(attempt, maxRetries, res.status);
    await waitMs(attempt === 1 ? 1500 : 3000);
  }
}

/**
 * Calls the Gemini Interactions API directly from the browser (CORS-supported),
 * with automatic retry for transient 503/5xx spikes and fallback to generateContent
 * if a listed older model rejects /interactions.
 */
async function callGeminiStructuredJson(params: {
  apiKey: string;
  model: string;
  systemInstruction: string;
  prompt: string;
  mediaBase64: string;
  mediaMimeType: string;
  schema: Record<string, unknown>;
  onRetry?: (attempt: number, maxAttempts: number, status: number) => void;
}): Promise<string> {
  const cleanKey = params.apiKey.trim();
  if (!cleanKey) {
    throw new GeminiClientError(
      'MISSING_KEY',
      'No Gemini API key provided. Paste your Google AI Studio API key in Settings.',
      401
    );
  }

  const isPdf = params.mediaMimeType === 'application/pdf';
  const interactionsBody = {
    model: params.model,
    system_instruction: params.systemInstruction,
    store: false,
    input: [
      {
        type: isPdf ? 'document' : 'image',
        mime_type: params.mediaMimeType,
        data: params.mediaBase64,
      },
      { type: 'text', text: params.prompt },
    ],
    response_format: {
      type: 'text',
      mime_type: 'application/json',
      schema: params.schema,
    },
  };

  try {
    const res = await fetchWithTransientRetry(
      `${API_BASE}/interactions`,
      {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'x-goog-api-key': cleanKey,
        },
        body: JSON.stringify(interactionsBody),
      },
      params.onRetry
    );

    if (res.ok) {
      const data = (await res.json()) as Record<string, unknown>;
      const text = extractTextFromInteraction(data);
      if (text) return stripJsonFence(text);
    } else if (res.status === 401 || res.status === 403 || res.status === 429) {
      const msg = await readErrorMessage(res);
      throw mapGeminiError(new Error(msg), res.status);
    } else if (res.status !== 400 && res.status !== 404) {
      const msg = await readErrorMessage(res);
      throw mapGeminiError(new Error(msg), res.status);
    }
  } catch (err) {
    if (err instanceof GeminiClientError && err.code !== 'MODEL_NOT_FOUND' && err.code !== 'BAD_REQUEST') {
      throw err;
    }
    if (err instanceof TypeError) {
      throw mapGeminiError(err);
    }
  }

  // Fallback to generateContent for models returned by models.list that don't route through /interactions
  const genBody = {
    systemInstruction: {
      parts: [{ text: params.systemInstruction }],
    },
    contents: [
      {
        role: 'user',
        parts: [
          {
            inlineData: {
              mimeType: params.mediaMimeType,
              data: params.mediaBase64,
            },
          },
          { text: params.prompt },
        ],
      },
    ],
    generationConfig: {
      responseMimeType: 'application/json',
      responseSchema: params.schema,
    },
  };

  let genRes: Response;
  try {
    genRes = await fetchWithTransientRetry(
      `${API_BASE}/models/${encodeURIComponent(params.model)}:generateContent`,
      {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'x-goog-api-key': cleanKey,
        },
        body: JSON.stringify(genBody),
      },
      params.onRetry
    );
  } catch (err) {
    throw mapGeminiError(err);
  }

  if (!genRes.ok) {
    const msg = await readErrorMessage(genRes);
    throw mapGeminiError(new Error(msg), genRes.status);
  }

  const genData = (await genRes.json()) as Record<string, unknown>;
  const genText = extractTextFromGenerateContent(genData);
  if (!genText) {
    throw new GeminiClientError(
      'PARSE_ERROR',
      'The model returned an empty response. Try again or pick another model in Settings.',
      502
    );
  }
  return stripJsonFence(genText);
}

/**
 * Validates the user's pasted API key and fetches accessible image-capable models
 * directly from Google Gemini in the browser. Never stores or logs the key.
 */
export async function listAccessibleImageModelsBrowser(
  apiKey: string
): Promise<GeminiModelInfo[]> {
  const clean = apiKey.trim();
  if (!clean) {
    throw new GeminiClientError(
      'MISSING_KEY',
      'No Gemini API key provided. Paste your Google AI Studio API key in Settings.',
      401
    );
  }

  let res: Response;
  try {
    res = await fetch(`${API_BASE}/models?pageSize=100`, {
      method: 'GET',
      headers: {
        'x-goog-api-key': clean,
      },
    });
  } catch (err) {
    throw mapGeminiError(err);
  }

  if (!res.ok) {
    const msg = await readErrorMessage(res);
    throw mapGeminiError(new Error(msg), res.status);
  }

  const data = (await res.json()) as {
    models?: Array<{
      name?: string;
      displayName?: string;
      description?: string;
      supportedGenerationMethods?: string[];
      inputTokenLimit?: number;
      outputTokenLimit?: number;
    }>;
  };

  const models = filterAndRankImageModels(data.models || []);
  if (models.length === 0) {
    throw new GeminiClientError(
      'MODEL_NOT_FOUND',
      'This key connected, but no image-capable Gemini generation models were returned.',
      404
    );
  }
  return models;
}

export async function extractStyleFromExampleBrowser(params: {
  apiKey: string;
  model: string;
  base64Data: string;
  mimeType: string;
  fileName: string;
}): Promise<StyleProfile> {
  const systemInstruction = `You are a typographic layout analyzer.
Inspect ONLY the visual layout, typography, spacing, margins, heading style, question numbering format, formula alignment, and muted ink color of the provided example page.
CRITICAL: NEVER copy, quote, summarize, or include ANY words, titles, course names, headers, dates, logos, or mathematical content from the example page in your output.`;

  const prompt = `Analyze the visual styling of this example document and return a JSON object describing ONLY its reusable layout and typography rules (for an A4 sheet). Do NOT copy any text, title, header, or exercise content.`;

  const rawJson = await callGeminiStructuredJson({
    apiKey: params.apiKey,
    model: params.model.trim() || 'gemini-2.5-flash',
    systemInstruction,
    prompt,
    mediaBase64: params.base64Data,
    mediaMimeType: params.mimeType,
    schema: {
      type: 'object',
      properties: {
        summary: {
          type: 'string',
          description:
            'One short neutral sentence describing only the typography and layout (e.g., serif font, centered title, boxed exercise headers, wide margins). Never quote text from the page.',
        },
        fontFamily: { type: 'string', enum: ['serif', 'sans'] },
        fontSizePt: { type: 'number' },
        lineHeight: { type: 'number' },
        marginsMm: {
          type: 'object',
          properties: {
            top: { type: 'number' },
            right: { type: 'number' },
            bottom: { type: 'number' },
            left: { type: 'number' },
          },
          required: ['top', 'right', 'bottom', 'left'],
        },
        titleAlignment: { type: 'string', enum: ['center', 'left'] },
        titleRule: { type: 'boolean' },
        exerciseHeadingStyle: {
          type: 'string',
          enum: ['underline', 'bold', 'boxed', 'rule-below'],
        },
        accentColor: { type: 'string' },
        questionNumberStyle: {
          type: 'string',
          enum: ['dot', 'paren', 'bracket', 'q-prefix'],
        },
        subquestionStyle: {
          type: 'string',
          enum: ['paren-letter', 'dot-letter', 'roman'],
        },
        displayMathAlignment: { type: 'string', enum: ['center', 'left-indent'] },
        showPageNumbers: { type: 'boolean' },
        showHeaderRule: { type: 'boolean' },
        columns: { type: 'integer', enum: [1, 2] },
      },
      required: [
        'summary',
        'fontFamily',
        'fontSizePt',
        'lineHeight',
        'marginsMm',
        'titleAlignment',
        'titleRule',
        'exerciseHeadingStyle',
        'accentColor',
        'questionNumberStyle',
        'subquestionStyle',
        'displayMathAlignment',
        'showPageNumbers',
        'showHeaderRule',
        'columns',
      ],
    },
  });

  let parsed: Partial<StyleProfile>;
  try {
    parsed = JSON.parse(rawJson) as Partial<StyleProfile>;
  } catch {
    throw new GeminiClientError(
      'PARSE_ERROR',
      'Could not read the style analysis returned by Gemini. Try again with another model.',
      502
    );
  }

  const clamp = (n: unknown, min: number, max: number, fallback: number): number => {
    const v = typeof n === 'number' && Number.isFinite(n) ? n : fallback;
    return Math.max(min, Math.min(max, v));
  };
  const hexColor =
    typeof parsed.accentColor === 'string' && /^#[0-9a-fA-F]{6}$/.test(parsed.accentColor)
      ? parsed.accentColor
      : '#141414';

  return {
    source: 'extracted',
    exampleName: params.fileName,
    summary:
      typeof parsed.summary === 'string' && parsed.summary.trim().length > 0
        ? parsed.summary.trim().slice(0, 260)
        : 'Extracted layout profile from your uploaded style example.',
    fontFamily: parsed.fontFamily === 'sans' ? 'sans' : 'serif',
    fontSizePt: clamp(parsed.fontSizePt, 9.5, 13, DEFAULT_STYLE_PROFILE.fontSizePt),
    lineHeight: clamp(parsed.lineHeight, 1.25, 1.75, DEFAULT_STYLE_PROFILE.lineHeight),
    marginsMm: {
      top: clamp(parsed.marginsMm?.top, 10, 38, 20),
      right: clamp(parsed.marginsMm?.right, 10, 38, 20),
      bottom: clamp(parsed.marginsMm?.bottom, 12, 38, 22),
      left: clamp(parsed.marginsMm?.left, 10, 38, 20),
    },
    titleAlignment: parsed.titleAlignment === 'left' ? 'left' : 'center',
    titleRule: Boolean(parsed.titleRule),
    exerciseHeadingStyle:
      parsed.exerciseHeadingStyle &&
      ['underline', 'bold', 'boxed', 'rule-below'].includes(parsed.exerciseHeadingStyle)
        ? parsed.exerciseHeadingStyle
        : 'underline',
    accentColor: hexColor,
    questionNumberStyle:
      parsed.questionNumberStyle &&
      ['dot', 'paren', 'bracket', 'q-prefix'].includes(parsed.questionNumberStyle)
        ? parsed.questionNumberStyle
        : 'dot',
    subquestionStyle:
      parsed.subquestionStyle &&
      ['paren-letter', 'dot-letter', 'roman'].includes(parsed.subquestionStyle)
        ? parsed.subquestionStyle
        : 'paren-letter',
    displayMathAlignment:
      parsed.displayMathAlignment === 'left-indent' ? 'left-indent' : 'center',
    showPageNumbers:
      typeof parsed.showPageNumbers === 'boolean' ? parsed.showPageNumbers : true,
    showHeaderRule: Boolean(parsed.showHeaderRule),
    columns: parsed.columns === 2 ? 2 : 1,
  };
}

export interface DetectedHeaderBanner {
  box_2d: [number, number, number, number];
}

export interface DetectedFigureRegion {
  id: string;
  box_2d: [number, number, number, number];
  caption?: string;
  align?: 'center' | 'right';
}

function parseBox2d(raw: unknown): [number, number, number, number] | null {
  if (!Array.isArray(raw) || raw.length !== 4) return null;
  const nums = raw.map((v) => (typeof v === 'number' ? v : Number(v)));
  if (nums.some((n) => !Number.isFinite(n))) return null;
  const clamp = (n: number) => Math.max(0, Math.min(1000, Math.round(n)));
  const ymin = clamp(Math.min(nums[0], nums[2]));
  const ymax = clamp(Math.max(nums[0], nums[2]));
  const xmin = clamp(Math.min(nums[1], nums[3]));
  const xmax = clamp(Math.max(nums[1], nums[3]));
  if (ymax - ymin < 15 || xmax - xmin < 15) return null;
  return [ymin, xmin, ymax, xmax];
}

export async function transcribePageImageBrowser(params: {
  apiKey: string;
  model: string;
  base64Data: string;
  mimeType: 'image/jpeg' | 'image/png' | 'image/webp';
  pageNumber: number;
  totalPages: number;
  onRetry?: (attempt: number, maxAttempts: number, status: number) => void;
}): Promise<{
  latex: string;
  warnings: Array<{ excerpt: string; note: string }>;
  detectedTitle?: string;
  headerBanner?: DetectedHeaderBanner;
  figures?: DetectedFigureRegion[];
}> {
  const systemInstruction = `You are a meticulous mathematical and physics transcriptionist converting a smartphone photo of a printed page into clean, structured LaTeX-flavored text, while preserving visual fidelity to the original layout.

STRICT CONVERSION RULES (MANDATORY):
1. Transcribe EXACTLY what is printed on the foreground page, in the ORIGINAL language (typically French).
2. DO NOT translate, solve, complete, simplify, correct, summarize, or add ANY explanation or text.
3. COMPLETELY IGNORE fingers, hands, desk/table background, shadows, folds, pen doodles not part of the printed exercise, and faint bleed-through text coming from the back of the sheet.
4. Whenever any word, symbol, index, exponent, or formula is blurry, cut off, hidden by a finger, or genuinely unreadable, write exactly [illisible] in place of that part. NEVER guess or invent missing math.
5. Keep ALL suspected typos, missing accents, grammatical mistakes, or odd symbols EXACTLY as printed in the transcription. List each suspected typo in the "warnings" array with a SHORT CONTIGUOUS verbatim excerpt copied straight from "latex" (never join distant phrases with "...") and a concise note explaining what looks suspicious.

REAL LOGO, BANNER & FIGURE CROPPING (IMPORTANT):
- Bounding boxes use normalized coordinates [ymin, xmin, ymax, xmax] from 0 to 1000 relative to the full image (0,0 = top-left; 1000,1000 = bottom-right).
- "headerBanner": If the top of the page has a printed UNIVERSITY LOGO, circular emblem/seal, crest, or graphical Arabic/Tifinagh/French header banner, return its TIGHT bounding box covering the ENTIRE banner (both the emblem AND the companion university text beside it, with a small breathing margin). In "latex", put \\logo{header} on its own line FIRST, and DO NOT retype the banner text as plain text, \\meta{...}, or \\header{...} with \\\\.
- "figures": For EVERY printed physics diagram, vector drawing, coordinate system, curve, cardioid, plot, histogram, circuit, or geometric shape on the page, return an entry in "figures" with:
  - "id": short unique id like "fig_1", "fig_2"
  - "box_2d": [ymin, xmin, ymax, xmax] tightly framing the ENTIRE drawing including ALL axis labels, arrowheads, vector names, angles, tick labels, and dashed guides (do NOT include the surrounding question paragraphs, and do NOT include the FIGURE caption line below if you put it in "caption")
  - "caption": exact printed caption below the drawing if any (e.g. "FIGURE 1 – Cardioïde"), otherwise omit
  - "align": "right" if the diagram sits on the right side beside text/questions (e.g. "Figure Ci-contre"), otherwise "center".

OUTPUT FORMATTING FOR "latex" FIELD (use ONLY these clean commands so the editor & exporters render sharply):
- Top graphic logo/banner (when "headerBanner" is returned): \\logo{header}
- Two-column plain-text institutional header (ONLY when there is NO graphical emblem/logo banner — just plain text in top-left and top-right corners): \\header{Left line 1 \\\\ Left line 2}{Right line 1 \\\\ Right line 2} — put this FIRST, before \\title{...}. Do NOT merge both corners into \\meta{...} or \\title{...}, and NEVER leave raw \\\\ inside \\meta{...}.
- Document title (centered main sheet heading like "TD2: Algèbre II" or "TD: Mécanique du point– Série n° 1", only if printed on this page): \\title{...}
- Single centered metadata line (ONLY if there is a single centered line with no emblem): \\meta{...}
- Exercise heading: \\exercice{Exercice 1}{Optional title} (omit second braces if no title)
- Other section heading: \\section*{...} or \\subsection*{...}
- Numbered questions: start line with "1. ", "2. ", etc.
- Sub-questions: start line with "(a) ", "(b) ", etc.
- Inline mathematics: $...$
- Display / centered equations: wrap on their own lines with $$ ... $$ (use \\begin{cases}...\\end{cases}, \\begin{pmatrix}...\\end{pmatrix}, \\begin{align*}...\\end{align*} inside $$ when appropriate; use \\mathrm{d}t, \\mathbb{R}, \\ge, \\le, \\sum, \\int, \\lim, \\dfrac / \\frac cleanly).
- Tables (data tables, frequency tables, sign tables, variation tables): ALWAYS put each row on its own line inside \\begin{tabular}{colSpec} ... \\end{tabular}, with $...$ for math inside cells. Inspect EVERY visible vertical bar (|) and horizontal line (\\hline) carefully — if a vertical line separates column 1 and column 2, ALWAYS include | in colSpec (e.g. l|ccccc); if a horizontal line separates two rows, ALWAYS include \\hline between those rows. Never drop inner lines.
- Figures / physics diagrams / curves / graphs: ALWAYS link them to the matching entry in "figures" using its id and alignment:
  - For a centered figure: place \\begin{figure}[fig_1,center]{Exact caption if printed} where it appears on the page.
  - For a right-side figure ("Figure Ci-contre") sitting beside questions: place \\begin{figure}[fig_1,right]{} RIGHT BEFORE the question lines it sits beside so it floats on the right! (Only include a caption if a caption is printed directly under the drawing.)
  Example:
  \\begin{figure}[fig_1,center]{FIGURE 1 – Cardioïde}
  Brief factual description of the diagram visible on the photo.
  \\end{figure}
- Bottom footer line (if printed at the bottom edge with text on the left and a page number or short label on the right): ALWAYS emit \\footer{Left text}{Right text} at the end of "latex". NEVER emit raw \\hfill anywhere!
- Remarks / definitions / theorems / hints boxed on the page: \\begin{remarque}{Remarque} ... \\end{remarque} (or definition, theoreme, proposition, indication, exemple).
- Bullet lists: \\begin{itemize} \\item ... \\end{itemize}
- Numbered lists: \\begin{enumerate} \\item ... \\end{enumerate}
- Separate paragraphs with a single blank line.
- Do NOT include \\documentclass, \\usepackage, \\begin{document}, or \\end{document}.
- Do NOT wrap the output in markdown code fences.`;

  const prompt = `Transcribe page ${params.pageNumber} of ${params.totalPages} faithfully into the JSON schema requested. If there is a university logo/banner at the top, return its tight box_2d in "headerBanner" and emit \\logo{header} (do not retype it with \\\\). If there are any physics diagrams, graphs, vectors, or curves, return their tight box_2d entries in "figures" and link them with \\begin{figure}[id,align]{Caption}. If there is a bottom footer line, emit \\footer{Left}{Right} (never raw \\hfill). Never guess unreadable parts (use [illisible]), keep suspected typos untouched in "latex" and report them in "warnings", and ignore fingers, shadows, background, and bleed-through.`;

  const rawJson = await callGeminiStructuredJson({
    apiKey: params.apiKey,
    model: params.model.trim() || 'gemini-2.5-flash',
    systemInstruction,
    prompt,
    mediaBase64: params.base64Data,
    mediaMimeType: params.mimeType,
    onRetry: params.onRetry,
    schema: {
      type: 'object',
      properties: {
        latex: { type: 'string' },
        detectedTitle: { type: 'string' },
        headerBanner: {
          type: 'object',
          properties: {
            box_2d: {
              type: 'array',
              items: { type: 'integer' },
              description: 'Tight bounding box [ymin, xmin, ymax, xmax] in 0..1000 covering the full logo emblem and companion banner text.',
            },
          },
          required: ['box_2d'],
        },
        figures: {
          type: 'array',
          items: {
            type: 'object',
            properties: {
              id: { type: 'string' },
              box_2d: {
                type: 'array',
                items: { type: 'integer' },
                description: 'Tight bounding box [ymin, xmin, ymax, xmax] in 0..1000 covering the entire diagram including axes, labels, and arrows.',
              },
              caption: { type: 'string' },
              align: { type: 'string', enum: ['center', 'right'] },
            },
            required: ['id', 'box_2d'],
          },
        },
        warnings: {
          type: 'array',
          items: {
            type: 'object',
            properties: {
              excerpt: { type: 'string' },
              note: { type: 'string' },
            },
            required: ['excerpt', 'note'],
          },
        },
      },
      required: ['latex', 'warnings'],
    },
  });

  let parsed: {
    latex?: string;
    detectedTitle?: string;
    headerBanner?: { box_2d?: unknown };
    figures?: Array<{ id?: string; box_2d?: unknown; caption?: string; align?: string }>;
    warnings?: Array<{ excerpt?: string; note?: string }>;
  };

  try {
    parsed = JSON.parse(rawJson);
  } catch {
    throw new GeminiClientError(
      'PARSE_ERROR',
      'Could not parse the transcription returned for this image. Please retry.',
      502
    );
  }

  const cleanLatex = (parsed.latex || '')
    .replace(/^```(?:latex|tex)?\s*/i, '')
    .replace(/\s*```$/, '')
    .trim();

  const warnings = Array.isArray(parsed.warnings)
    ? parsed.warnings
        .filter((w) => w && typeof w.excerpt === 'string' && w.excerpt.trim().length > 0)
        .map((w) => ({
          excerpt: w.excerpt!.trim().slice(0, 140),
          note: (w.note || 'Suspected typo kept verbatim.').trim().slice(0, 260),
        }))
    : [];

  const headerBox = parseBox2d(parsed.headerBanner?.box_2d);
  const headerBanner = headerBox ? { box_2d: headerBox } : undefined;

  const figures: DetectedFigureRegion[] = Array.isArray(parsed.figures)
    ? parsed.figures
        .map((f, idx) => {
          const box = parseBox2d(f?.box_2d);
          if (!box) return null;
          return {
            id: (f?.id || `fig_${idx + 1}`).trim().replace(/[^a-zA-Z0-9_-]/g, '_'),
            box_2d: box,
            caption: typeof f?.caption === 'string' && f.caption.trim() ? f.caption.trim() : undefined,
            align: f?.align === 'right' ? ('right' as const) : ('center' as const),
          } as DetectedFigureRegion;
        })
        .filter((item): item is DetectedFigureRegion => item !== null)
    : [];

  return {
    latex: cleanLatex,
    warnings,
    detectedTitle: parsed.detectedTitle?.trim() || undefined,
    headerBanner,
    figures: figures.length > 0 ? figures : undefined,
  };
}
