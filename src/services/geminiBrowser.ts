import {
  DEFAULT_STYLE_PROFILE,
  type GeminiModelInfo,
  type StyleProfile,
} from '../core/documentModel';
import { normalizeLatexSource } from '../core/latexParser';
import { filterAndRankImageModels } from '../core/modelFilter';
import {
  countEmptyQuestionBlocks,
  type StructuredPageLayout,
} from '../core/structuredLayout';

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
  const outputs = Array.isArray(payload.outputs) ? payload.outputs : [];
  for (const out of outputs) {
    if (!out || typeof out !== 'object') continue;
    const rec = out as Record<string, unknown>;
    if (typeof rec.text === 'string' && rec.text.trim()) {
      collected.push(rec.text);
    } else if (Array.isArray(rec.content)) {
      for (const block of rec.content) {
        if (block && typeof block === 'object') {
          const b = block as Record<string, unknown>;
          if (typeof b.text === 'string' && b.text.trim()) {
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
  latex?: string;
  layout?: StructuredPageLayout;
  warnings: Array<{ excerpt: string; note: string }>;
  detectedTitle?: string;
  headerBanner?: DetectedHeaderBanner;
  figures?: DetectedFigureRegion[];
}> {
  const latexSchema: Record<string, unknown> = {
    type: 'object',
    properties: {
      detectedTitle: {
        type: 'string',
        description:
          'Short title printed on this page only. Never borrow or invent a title from another document.',
      },
      headerBanner: {
        type: 'object',
        properties: {
          box_2d: {
            type: 'array',
            items: { type: 'integer' },
            description:
              'Bounding box [ymin, xmin, ymax, xmax] in 0..1000 covering the ENTIRE university logo emblem AND ALL companion Arabic/Tifinagh/French text lines above and below it, leaving a tiny clean margin at the top so no characters are clipped. Exclude dashed info boxes and page borders.',
          },
        },
        required: ['box_2d'],
      },
      figures: {
        type: 'array',
        items: {
          type: 'object',
          properties: {
            id: {
              type: 'string',
              description: 'Unique short id like "fig_1", "fig_2", "fig_3".',
            },
            box_2d: {
              type: 'array',
              items: { type: 'integer' },
              description:
                'Very tight bounding box [ymin, xmin, ymax, xmax] in 0..1000 around ONLY the diagram, axes, vectors, arrows, and its printed Figure N label if directly beneath. Exclude surrounding prose lines.',
            },
            align: {
              type: 'string',
              enum: ['right', 'center'],
              description:
                'Use "right" if the figure sits to the right of its exercise text on the paper, otherwise "center".',
            },
            caption: {
              type: 'string',
              description: 'Only if a separate caption is printed outside box_2d.',
            },
          },
          required: ['id', 'box_2d'],
        },
      },
      latex: {
        type: 'string',
        description:
          'COMPLETE verbatim transcription of the entire page body in clean FolioMath LaTeX (NO \\documentclass or \\begin{document}). Include every exercise, every question sentence (never emit bare prefixes like "1°)" without their text), every formula, every figure placeholder, and the footer.',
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
  };

  const systemInstruction = `You are a meticulous mathematical and physics document transcriber converting a smartphone photo of a printed exam or exercise sheet into clean, faithful FolioMath LaTeX body markup inside JSON.

STRICT RULES:
1. Transcribe EVERY printed word, heading, exercise, question, subquestion, formula, table, answer line, and footer EXACTLY as printed in the original language (typically French). NEVER omit, summarize, translate, solve, or invent content.
2. The PHOTO decides the layout. Never borrow a title or filename from another document.
3. Write ampersands as plain "&" in plain text, titles, subtitles, headers, and footers (NOT "\\&", except inside math environments like tabular/vmatrix/pmatrix).
4. Ignore fingers, hands, desk background, shadows, folds, handwritten pen marks/answers, and bleed-through text.
5. Write [illisible] only when a printed word or symbol is genuinely unreadable. NEVER guess missing math.
6. Keep suspected typos EXACTLY as printed in "latex", and list each in "warnings" with a short verbatim excerpt and concise note.
7. Output BODY markup only inside "latex" (NO \\documentclass, NO \\usepackage, NO \\begin{document}, NO \\end{document}, NO markdown code fences).

TIGHT CROPPING ("headerBanner" and "figures"):
- Coordinates are normalized [ymin, xmin, ymax, xmax] in 0..1000 (0,0 top-left; 1000,1000 bottom-right).
- "headerBanner": If the page has a printed university logo/emblem/seal (with optional companion Arabic/Tifinagh/French faculty name), cover the ENTIRE emblem and EVERY line of its companion name (leave a small top/bottom margin so top Arabic/Tifinagh strokes are never sliced off; never include dashed info boxes or page borders).
- "figures": For EVERY printed diagram, vector figure, coordinate axes, curve, plot, histogram, circuit, or geometric drawing, return:
  - "id": "fig_1", "fig_2", "fig_3", ...
  - "box_2d": VERY TIGHT box around ONLY the drawing, axis labels, vector names, arrows, and its printed "Figure N" label if directly beneath. Zero stray prose words!
  - "align": "right" if the figure sits to the right of its exercise text, else "center".
  - "caption": omit when the printed "Figure N" label is already inside box_2d.

SUPPORTED FOLIOMATH LATEX COMMANDS (use in exact top-to-bottom reading order):
- Full-page frame: \\pageborder  (or \\pageborder{double} / \\pageborder{thin})
- Two-column header:
  \\header[box=dashed]{Matière : ... \\\\ Prof : ... \\\\ Date : ...}{\\logo{header}}
  (omit [box=dashed] if there is no box; put plain text lines separated by \\\\ on left/right when there is no logo box)
- Standalone centered graphic banner (only when no side-by-side header): \\logo{header}
- Centered title / subtitle (keep exact bold, italic, underline):
  \\title{\\underline{\\textbf{Examen}}}
  \\subtitle{\\underline{\\textbf{\\textit{Magnétostatique & électrostatique}}}}
- Student fill-in lines (side by side with " | ", rows with " \\\\ "):
  \\meta{Nom : ................ | Prénom : ................ \\\\ CNE : ................ | N° d'examen : ................}
- Multi-column body (set [rule] ONLY when a vertical divider line is printed between columns):
  \\begin{columns}[rule]{2}
  ...left column...
  \\columnbreak
  ...right column...
  \\end{columns}
- Checkbox answer choices WITHOUT bullets (NEVER use \\begin{tabular} with \\hline or | for borderless QCM choices!):
  Stacked: \\checkbox option text
  Side-by-side grid (use [2], [3], or [4] to match the printed row count!):
  \\begin{choices}[4]
  \\item \\square $\\Theta(1)$
  \\item \\square $\\Theta(\\log n)$
  \\item \\square $\\Theta(n)$
  \\item \\square $\\Theta(n\\log n)$
  \\end{choices}
- Code blocks / program listings / terminal output (Python, C, Java, pseudocode):
  ALWAYS use \\begin{code} ... \\end{code} with real newlines and 4-space indentation! NEVER fake code blocks using \\begin{tabular}, \\texttt, or \\quad.
  Use \\texttt{identifier} ONLY for short inline code names inside prose (e.g. \\texttt{panier}, \\texttt{compute_sum(n)}).
  Example code box on the LEFT + dotted answer lines on the RIGHT (NO [rule]!):
  \\begin{columns}{2}
  \\begin{code}
  def compute_sum(n: int) -> int:
      total = 0
      for i in range(1, n + 1):
          total += i
      return total
  \\end{code}
  \\columnbreak
  \\dottedlines{6}
  \\end{columns}
- Exercise heading (preserve exact casing, points, and italic):
  \\exercice{\\textit{Exercice 1 : (7 points)}}
  or with subtitle: \\exercice{EXERCICE 1 :}{Cocher la bonne réponse (une seule est vraie).}
- Figure placement:
  Put each RIGHT-aligned figure directly BEFORE its matching \\exercice{...} so our renderer puts them side by side:
  \\begin{figure}[fig_1,right]{}
  \\end{figure}
  For centered figures put align=center at the exact spot where it appears.
- Numbered questions & subquestions: keep exact printed prefix (1.), 1), 1°), a), b)) followed IMMEDIATELY on the same line by the COMPLETE printed sentence!
- Display math: $$ ... $$ (use \\begin{vmatrix}...\\end{vmatrix} for determinants, \\begin{pmatrix}...\\end{pmatrix} for matrices, \\begin{cases}...\\end{cases} for systems). Keep inline slash like \\Phi(\\vec{E}/S) = a^4 as written.
- Inline math: $ ... $
- Data tables (ONLY for actual tables with visible grid/borders, NEVER for QCM choices or code blocks): \\begin{tabular}{...} ... \\end{tabular} with \\hline where printed.
- Horizontal divider line: \\hrule
- Full-width blank dotted answer lines: \\dottedlines{4}
- Footer at bottom: \\footer[double]{A.U : 2023-2024}{Page 1} (use [single] for one line, omit bracket for no line).`;

  const prompt = `Transcribe page ${params.pageNumber} of ${params.totalPages} faithfully into the JSON fields ("latex", "headerBanner", "figures", "detectedTitle", "warnings").
Verify before finishing:
- Put EVERY command, \\pageborder, \\header, \\title, \\subtitle, \\begin{figure}...\\end{figure}, \\begin{code}...\\end{code}, \\exercice, question (1°), 2°), 1), 2), 3)), display equation $$...$$, and \\footer on its OWN line separated by real newlines (\\n) — NEVER join the whole page onto one line!
- Every exercise, every question (1°), 2°), 1), 2), 3), etc.), every subquestion, and every formula has its FULL verbatim printed text in "latex".
- Use \\begin{choices}[4] (or [2]/[3]) for borderless QCM answer options — NEVER \\begin{tabular} with borders.
- Use \\begin{code}...\\end{code} with real newlines and spaces for code blocks (and \\begin{columns}{2} without [rule] when dotted answer lines sit beside the code) — NEVER \\begin{tabular}/\\texttt/\\quad for code blocks. Use \\texttt{...} only for short inline identifiers.
- Use $1^{\\text{ère}}$ (not \\textsuperscript) and separate header lines with \\\\ (not single \\).
- Keep \\pageborder, dashed \\header[box=dashed]{...}{\\logo{header}}, exact bold/italic/underline on title/subtitle/exercises, plain "&" outside math, side-by-side \\begin{figure}[fig_N,right]{}\\end{figure} placed right before its matching \\exercice{...}, columns with [rule] only when a printed vertical line exists, bullet-free choices, \\dottedlines{N}, and \\footer with [single]/[double] rule when present.
- Include the ENTIRE university logo & top Arabic/Tifinagh line inside headerBanner.box_2d without clipping. Keep figure bounding boxes tight. Ignore fingers, shadows, background, and handwriting.`;

  const rawJson = await callGeminiStructuredJson({
    apiKey: params.apiKey,
    model: params.model.trim() || 'gemini-2.5-flash',
    systemInstruction,
    prompt,
    mediaBase64: params.base64Data,
    mediaMimeType: params.mimeType,
    onRetry: params.onRetry,
    schema: latexSchema,
  });

  let parsed: {
    latex?: string;
    layout?: StructuredPageLayout;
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
      'Could not parse the structured layout returned for this image. Please retry.',
      502
    );
  }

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
            caption:
              typeof f?.caption === 'string' && f.caption.trim() ? f.caption.trim() : undefined,
            align: f?.align === 'right' ? ('right' as const) : ('center' as const),
          } as DetectedFigureRegion;
        })
        .filter((item): item is DetectedFigureRegion => item !== null)
    : [];

  const rawLatex = typeof parsed.latex === 'string'
    ? parsed.latex.replace(/^```(?:latex|tex)?\s*/i, '').replace(/\s*```$/, '').trim()
    : undefined;
  const cleanLatex = rawLatex ? normalizeLatexSource(rawLatex) : undefined;

  const layout =
    parsed.layout && Array.isArray(parsed.layout.blocks) && parsed.layout.blocks.length > 0
      ? parsed.layout
      : undefined;

  if (!layout && !cleanLatex) {
    throw new GeminiClientError(
      'PARSE_ERROR',
      'The model returned no layout blocks for this photo. Please click Retry or choose another model in Settings.',
      502
    );
  }

  if (layout) {
    const qStats = countEmptyQuestionBlocks(layout);
    if (qStats.total >= 2 && qStats.empty > qStats.total / 2) {
      throw new GeminiClientError(
        'PARSE_ERROR',
        `The model omitted text for ${qStats.empty} of ${qStats.total} questions. Please click Retry or switch to another Gemini model in Settings.`,
        502
      );
    }
  }

  return {
    latex: cleanLatex,
    layout,
    warnings,
    detectedTitle: parsed.detectedTitle?.trim() || undefined,
    headerBanner,
    figures: figures.length > 0 ? figures : undefined,
  };
}
