export type PlatformSource =
  | 'epub'
  | 'pdf'
  | 'x'
  | 'reddit'
  | 'medium'
  | 'hn'
  | 'substack'
  | 'web';

export type DocumentKind = 'epub' | 'pdf' | 'article';
export type TranslationMode = 'original' | 'translated' | 'bilingual';

export type HighlightColor = 'yellow' | 'green' | 'blue' | 'pink';

export type ReadingThemeId = 'paper' | 'sepia' | 'quiet' | 'oled';
export type PdfFilterId = 'original' | 'sepia' | 'dark' | 'oled';
export type FontFamilyId = 'newsreader' | 'serif' | 'sans' | 'classic' | 'editorial';
export type LineHeightId = 'compact' | 'balanced' | 'relaxed';
export type MarginId = 'narrow' | 'medium' | 'wide';

export type AiProviderId =
  | 'openrouter'
  | 'gemini'
  | 'groq'
  | 'openai'
  | 'anthropic'
  | 'custom';

export interface TextParagraph {
  id: string;
  text: string;
  html?: string;
  imageUrl?: string;
  imageCaption?: string;
  isHeading?: boolean;
  isQuote?: boolean;
}

export interface ChapterContent {
  id: string;
  number: string;
  title: string;
  depth?: number;
  readTime: string;
  paragraphs: TextParagraph[];
}

export interface CommentItem {
  id: string;
  author: string;
  points?: string;
  text: string;
  depth?: number;
}

export interface SummaryText {
  tldr: string;
  bullets: string[];
}

export interface AiSummary extends SummaryText {
  modelUsed: string;
  createdAt: number;
  english?: SummaryText;
  showOriginal?: boolean;
}

/** Spoiler-free recap of a book up to a reading position. */
export interface AiRecap {
  /** Position the recap covers, as "chapter:paragraph". */
  upTo: string;
  story: string;
  recent: string[];
  modelUsed: string;
  createdAt: number;
}

export interface AiChatMessage {
  id: string;
  role: 'user' | 'assistant';
  content: string;
  createdAt: number;
}

export interface ChatThread {
  id: string;
  title: string;
  messages: AiChatMessage[];
  updatedAt: number;
  pinned?: boolean;
  /** The version of the summary used for the most recent follow-up. */
  summary?: SummaryText;
}

export interface PersonalNote {
  id: string;
  title: string;
  text: string;
  updatedAt: number;
  pinned?: boolean;
}

/** Character offset in the original chapter. A negative paragraph denotes the chapter header. */
export interface TextPosition {
  paragraph: number;
  offset: number;
  /** Vertical distance from the viewport top to the first visible line in scrolling mode. */
  inset?: number;
}

interface ArticleTranslation {
  version: 1;
  parts: string[];
  model?: string;
  provider?: AiProviderId;
}

export interface PapyrusDocument {
  id: string;
  kind: DocumentKind;
  platform: PlatformSource;
  title: string;
  author: string;
  subtitle?: string;
  sourceUrl?: string;
  /** Original post cover / EPUB cover / PDF page-1 thumbnail (data URL or remote URL) */
  coverImage?: string;
  coverTone?: string;
  /** Width / height of the stored cover, so the shelf lays it out before it loads. */
  coverAspect?: number;
  /** Colours sampled from the cover's edges, used to fill the space around a fitted image. */
  coverEdges?: string;
  /** The point of the cover worth keeping when a wide or tall image is cropped to 2:3, as percentages. */
  coverFocus?: { x: number; y: number };
  /** The article's own lead picture, the one shown inside its body. Preferred over a share image. */
  coverLead?: string;
  /** Keep source URLs for retry until the article has an offline cover. */
  coverCandidates?: string[];
  /** True for a source image, false for the generated fallback. */
  hasOriginalCover: boolean;
  fileSize?: string;
  addedAt: number;
  lastOpenedAt: number;

  // Reading Position
  currentChapter: number;
  currentPage: number; // 0-indexed page in the current whole-document layout
  totalPages: number;
  progressPct: number;
  position?: TextPosition;
  /** PDF Long scroll: distance from the current page's top to the viewport top, as a fraction of the page height. */
  pageOffset?: number;
  /** Per-document reading mode override (defaults to 'paged' for EPUB, 'scroll' for articles). */
  readMode?: 'paged' | 'scroll';

  // Content (EPUB chapters, adapted article chapter, or extracted PDF page text for search/AI/audio)
  chapters: ChapterContent[];
  /** Curated top comments for Reddit & Hacker News items */
  comments?: CommentItem[];
  /** PDF outline / TOC entries */
  pdfOutline?: { title: string; pageIdx: number }[];
  /** Indicates a raw binary PDF blob is stored in IndexedDB `blobs` store */
  hasBinaryBlob?: boolean;

  // Cached AI artifacts
  /** Completed segments, in the order defined by the versioned article translation plan. */
  englishTranslation?: ArticleTranslation;
  /** A replacement stays separate until every batch succeeds. */
  translationDraft?: Required<ArticleTranslation>;
  translationMode?: TranslationMode;
  summary?: AiSummary;
  recap?: AiRecap;
  /** Older imports have one conversation. Migrate it when loading the library. */
  chatHistory?: AiChatMessage[];
  chats?: ChatThread[];
}

export type ReadingProgress = Pick<PapyrusDocument,
  'currentChapter' | 'currentPage' | 'totalPages' | 'progressPct' | 'lastOpenedAt' | 'position' | 'readMode' | 'pageOffset'>;

export interface HighlightItem {
  id: string;
  docId: string;
  chapterIdx: number;
  pageIdx: number;
  paraId: string;
  color: HighlightColor;
  text: string;
  note: string;
  updatedAt?: number;
  pinned?: boolean;
  createdAt: number;
}

export interface BookmarkItem {
  id: string;
  docId: string;
  chapterIdx: number;
  pageIdx: number;
  position?: TextPosition;
  label: string;
  snippet: string;
  createdAt: number;
}

export interface AiConfig {
  provider: AiProviderId;
  apiKey: string;
  model: string;
  customBaseUrl: string;
}

export interface ReaderSettings {
  theme: ReadingThemeId;
  fontFamily: FontFamilyId;
  fontSize: number;
  lineHeight: LineHeightId;
  margins: MarginId;
  brightness: number;
  readMode: 'paged' | 'scroll';
  // PDF settings
  pdfFilter: PdfFilterId;
  pdfLayout: 'single' | 'scroll';
  pdfZoom: number;
  pdfCropMargins: boolean;
  // Audio settings
  speechRate: number;
  preferredVoiceURI: string;
  narrator?: import('./narration').Engine;
  voiceLanguage?: import('./narration').Language;
  narrationVoices?: Record<string, string>;
  openRouterSpeechKey?: string;
  // Extraction settings
  workerUrl: string;
  // AI
  ai: AiConfig;
}
