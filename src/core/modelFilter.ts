import type { GeminiModelInfo } from './documentModel';

interface RawGeminiModel {
  name?: string;
  displayName?: string;
  description?: string;
  supportedGenerationMethods?: string[];
  inputTokenLimit?: number;
  outputTokenLimit?: number;
}

/**
 * Excludes models that do not accept image inputs for text/LaTeX transcription
 * (embeddings, TTS/audio-only, image/video-generation-only, deprecated 1.x/2.0 models).
 */
const EXCLUDED_NAME_PATTERNS = [
  /embedding/i,
  /imagen/i,
  /veo/i,
  /lyria/i,
  /tts/i,
  /whisper/i,
  /transcribe/i,
  /aqa/i,
  /bisect/i,
  /learnlm/i,
  /gemini-1\.0/i,
  /gemini-1\.5/i,
  /gemini-2\.0/i,
  /gemini-pro-vision/i,
  /^gemini-pro$/i,
  /image-generation/i,
  /-image$/i,
  /nano-banana/i,
  /live/i,
  /genie/i,
  /decision/i,
];

function isVisionCapableCandidate(raw: RawGeminiModel): boolean {
  const id = (raw.name || '').replace(/^models\//, '');
  if (!id) return false;

  const methods = raw.supportedGenerationMethods || [];
  const supportsGen =
    methods.includes('generateContent') ||
    methods.includes('interactions') ||
    methods.length === 0;
  if (!supportsGen) return false;

  if (EXCLUDED_NAME_PATTERNS.some((re) => re.test(id))) {
    return false;
  }

  return /gemini/i.test(id);
}

/**
 * Ranks current general-purpose multimodal Flash models first for math transcription.
 * Explicitly NEVER claims a model is free because Google's models.list endpoint
 * does not return billing/free-tier eligibility per API key.
 */
function scoreModelForDefault(id: string): number {
  const lower = id.toLowerCase();
  if (lower === 'gemini-helium') return 100;
  if (lower === 'gemini-2.5-flash') return 95;
  if (lower.includes('2.5-flash') && !lower.includes('lite')) return 92;
  if (lower.includes('3.5-flash-lite')) return 88;
  if (lower.includes('2.5-flash-lite')) return 86;
  if (lower.includes('flash') && !lower.includes('thinking') && !lower.includes('exp')) return 82;
  if (lower.includes('4-neon')) return 78;
  if (lower.includes('2.5-pro')) return 75;
  if (lower.includes('pro')) return 68;
  if (lower.includes('flash')) return 65;
  return 40;
}

export function filterAndRankImageModels(rawModels: RawGeminiModel[]): GeminiModelInfo[] {
  const seen = new Set<string>();
  const filtered: GeminiModelInfo[] = [];

  for (const raw of rawModels) {
    if (!isVisionCapableCandidate(raw)) continue;
    const id = (raw.name || '').replace(/^models\//, '');
    if (seen.has(id)) continue;
    seen.add(id);

    filtered.push({
      id,
      displayName: raw.displayName?.trim() || id,
      description: raw.description?.trim() || '',
      inputTokenLimit: raw.inputTokenLimit,
      outputTokenLimit: raw.outputTokenLimit,
      supportedMethods: raw.supportedGenerationMethods || [],
      recommended: false,
      tierNote:
        'Billing tier is not returned by the Gemini models API. Check Google AI Studio pricing for free-tier limits.',
    });
  }

  filtered.sort((a, b) => {
    const diff = scoreModelForDefault(b.id) - scoreModelForDefault(a.id);
    if (diff !== 0) return diff;
    return a.id.localeCompare(b.id);
  });

  if (filtered.length > 0) {
    filtered[0].recommended = true;
  }

  return filtered;
}
