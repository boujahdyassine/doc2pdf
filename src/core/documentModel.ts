export type FontFamilyStyle = 'serif' | 'sans';
export type TitleAlignment = 'center' | 'left';
export type ExerciseHeadingStyle = 'underline' | 'bold' | 'boxed' | 'rule-below';
export type QuestionNumberStyle = 'dot' | 'paren' | 'bracket' | 'q-prefix';
export type SubquestionStyle = 'paren-letter' | 'dot-letter' | 'roman';

export interface StyleProfile {
  /** Whether this profile came from an uploaded example or the default LaTeX-like template */
  source: 'default' | 'extracted';
  /** Human-readable description of the visual layout (never contains text from the example) */
  summary: string;
  /** Original filename of the uploaded style example, if any */
  exampleName?: string;
  /** Main body font style */
  fontFamily: FontFamilyStyle;
  /** Base body font size in points (e.g. 10, 10.5, 11, 12) */
  fontSizePt: number;
  /** Line height multiplier (e.g. 1.35 to 1.65) */
  lineHeight: number;
  /** Page margins in millimeters (A4: 210 x 297 mm) */
  marginsMm: {
    top: number;
    right: number;
    bottom: number;
    left: number;
  };
  /** Alignment for document title */
  titleAlignment: TitleAlignment;
  /** Whether to draw a subtle horizontal rule beneath the title block */
  titleRule: boolean;
  /** Visual styling for exercise headings */
  exerciseHeadingStyle: ExerciseHeadingStyle;
  /** Primary ink accent color (hex) for headings/rules; kept restrained and printable */
  accentColor: string;
  /** Question numbering formatting */
  questionNumberStyle: QuestionNumberStyle;
  /** Subquestion numbering formatting */
  subquestionStyle: SubquestionStyle;
  /** Center display equations vs slight left indent */
  displayMathAlignment: 'center' | 'left-indent';
  /** Show page numbers at bottom */
  showPageNumbers: boolean;
  /** Optional header rule line (no copied text from style example!) */
  showHeaderRule: boolean;
  /** Two-column body layout if example clearly uses two columns */
  columns: 1 | 2;
}

export const DEFAULT_STYLE_PROFILE: StyleProfile = {
  source: 'default',
  summary:
    'Photo-faithful academic A4 layout: classic serif typography, preserving each photo’s own headers, borders, columns, alignment, numbering, checkboxes, figures, and footers.',
  fontFamily: 'serif',
  fontSizePt: 10.5,
  lineHeight: 1.36,
  marginsMm: {
    top: 14,
    right: 14,
    bottom: 14,
    left: 14,
  },
  titleAlignment: 'center',
  titleRule: false,
  exerciseHeadingStyle: 'underline',
  accentColor: '#141414',
  questionNumberStyle: 'dot',
  subquestionStyle: 'paren-letter',
  displayMathAlignment: 'center',
  showPageNumbers: false,
  showHeaderRule: false,
  columns: 1,
};

export interface TypoWarning {
  id: string;
  pageId: string;
  pageNumber: number;
  excerpt: string;
  note: string;
  dismissed?: boolean;
}

export type ConversionStatus =
  | 'idle'
  | 'queued'
  | 'converting'
  | 'done'
  | 'error';

export type Box2d = [number, number, number, number]; // [ymin, xmin, ymax, xmax] in 0..1000

export interface DetectedRegionItem {
  id: string;
  assetId: string;
  box_2d: Box2d;
  kind: 'header' | 'figure';
  align: 'center' | 'right';
  caption?: string;
  enhance?: boolean;
}

export interface PageSource {
  id: string;
  fileName: string;
  mimeType: string;
  /** Object URL or data URL used for original photo display */
  previewUrl: string;
  /** Raw image data URL (without rotation applied) */
  dataUrl: string;
  /** Clockwise rotation in degrees (0, 90, 180, 270) */
  rotation: 0 | 90 | 180 | 270;
  width?: number;
  height?: number;
  status: ConversionStatus;
  progress: number;
  progressLabel?: string;
  errorMessage?: string;
  errorCode?: string;
  /** Converted LaTeX-flavored editable source for this individual photo */
  latex?: string;
  /** True when user manually edited this page's text in the Editor */
  hasManualEdits?: boolean;
  /** Suspected typos kept as-is for user review */
  warnings: TypoWarning[];
  illegibleCount: number;
  convertedAt?: string;
  /** Asset IDs cropped from this page (logos, diagrams, physics figures) */
  assetIds?: string[];
  /** Stored crop bounding boxes so users can manually fine-tune crops without re-running AI */
  detectedRegions?: DetectedRegionItem[];
}

/** Maps cropped asset IDs to PNG data URLs */
export type DocumentAssets = Record<string, string>;

export interface InlineSegment {
  type: 'text' | 'math' | 'bold' | 'italic' | 'underline' | 'code' | 'illisible';
  value: string;
}

export type TableColAlign = 'l' | 'c' | 'r';
export type HeaderBoxStyle = 'none' | 'dashed' | 'solid';
export type FooterRuleStyle = 'none' | 'single' | 'double';

export type DocumentBlock =
  | { id: string; type: 'pageBorder'; style: 'solid' | 'double' | 'thin' }
  | { id: string; type: 'logo'; assetId: string; alt?: string; align?: 'center' | 'left' | 'right' }
  | {
      id: string;
      type: 'headerBlock';
      left: string[];
      right: string[];
      leftBox?: HeaderBoxStyle;
      rightBox?: HeaderBoxStyle;
      leftLogoAssetId?: string;
      rightLogoAssetId?: string;
    }
  | { id: string; type: 'title'; content: string; subtitle?: string }
  | { id: string; type: 'subtitle'; content: string }
  | { id: string; type: 'meta'; content: string }
  | {
      id: string;
      type: 'exercise';
      label: string;
      title?: string;
      hasColon?: boolean;
    }
  | { id: string; type: 'heading'; level: 1 | 2 | 3; content: string }
  | { id: string; type: 'question'; label: string; content: string; rawPrefix?: string }
  | { id: string; type: 'subquestion'; label: string; content: string; rawPrefix?: string }
  | { id: string; type: 'checkboxItem'; content: string }
  | { id: string; type: 'choiceGrid'; cols: number; checkbox: boolean; items: string[] }
  | { id: string; type: 'dottedLines'; count: number }
  | {
      id: string;
      type: 'columns';
      count: 2 | 3;
      rule: boolean;
      columns: DocumentBlock[][];
    }
  | { id: string; type: 'paragraph'; content: string }
  | { id: string; type: 'displayMath'; latex: string; tag?: string }
  | {
      id: string;
      type: 'table';
      alignments: TableColAlign[];
      verticalBorders: boolean[];
      rows: string[][];
      horizontalBorders: boolean[];
      caption?: string;
    }
  | {
      id: string;
      type: 'figure';
      caption?: string;
      description: string;
      kind?: 'figure' | 'graph' | 'diagram';
      assetId?: string;
      align?: 'center' | 'right';
    }
  | { id: string; type: 'list'; ordered: boolean; items: string[] }
  | { id: string; type: 'codeBlock'; code: string; language?: string; boxed?: boolean }
  | { id: string; type: 'callout'; label: string; content: string }
  | { id: string; type: 'footerBlock'; left: string; right: string; rule?: FooterRuleStyle }
  | { id: string; type: 'pageBreak' }
  | { id: string; type: 'divider' };

export interface GeminiModelInfo {
  id: string;
  displayName: string;
  description: string;
  inputTokenLimit?: number;
  outputTokenLimit?: number;
  supportedMethods: string[];
  recommended?: boolean;
  /** Honest note: Google's models.list API does not report free vs paid tier billing */
  tierNote: string;
}

export type ThemeMode = 'light' | 'dark';
export type UiFontSize = 'sm' | 'md' | 'lg';

export interface AppSettings {
  apiKey: string;
  selectedModel: string;
  theme: ThemeMode;
  styleProfile: StyleProfile;
  /** When false (default), the photographed page always decides its layout. */
  applyStyleExample: boolean;
  styleExampleDataUrl?: string;
  styleExampleMimeType?: string;
  styleExampleName?: string;
  /** Interface text scale */
  uiFontSize: UiFontSize;
  /** Source editor font size in px (11..18) */
  editorFontSize: number;
  /** Source editor line wrapping */
  editorWordWrap: boolean;
  /** Default A4 preview zoom factor (0.55..1.3) */
  defaultPreviewZoom: number;
  /** Compare magnifier lens diameter in px (140..320) */
  magnifierSize: number;
  /** Compare magnifier zoom multiplier (1.5..4.5) */
  magnifierZoom: number;
  /** Whether to embed cropped photo diagrams/logos in PDF/DOCX exports */
  exportEmbedCrops: boolean;
  /** Whether to auto-fit each photographed page onto a single A4 page */
  autoFitOnePage: boolean;
}

export interface SavedWorkspace {
  documentTitle: string;
  combinedSource: string;
  warnings: TypoWarning[];
  isDemoLoaded: boolean;
  updatedAt: string;
}

export const DEFAULT_SETTINGS: AppSettings = {
  apiKey: '',
  selectedModel: '',
  theme: 'light',
  styleProfile: DEFAULT_STYLE_PROFILE,
  applyStyleExample: false,
  uiFontSize: 'md',
  editorFontSize: 13,
  editorWordWrap: true,
  defaultPreviewZoom: 0.88,
  magnifierSize: 220,
  magnifierZoom: 2.5,
  exportEmbedCrops: true,
  autoFitOnePage: true,
};
