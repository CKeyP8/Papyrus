import type { FontFamilyId, LineHeightId, MarginId, PdfFilterId, ReadingThemeId } from './types';

export interface ThemePalette {
  id: ReadingThemeId;
  name: string;
  bg: string;
  surface: string;
  card: string;
  text: string;
  muted: string;
  border: string;
  accent: string;
  glassClass: string;
  dark: boolean;
  swatchBg: string;
  swatchText: string;
}

export const READING_THEMES: Record<ReadingThemeId, ThemePalette> = {
  paper: {
    id: 'paper',
    name: 'Paper',
    bg: '#FFFDF9',
    surface: '#F3EFE7',
    card: '#FFFFFF',
    text: '#151922',
    muted: '#7E828B',
    border: 'rgba(21, 25, 34, 0.09)',
    accent: '#2D5A8C',
    glassClass: 'ios-glass-light',
    dark: false,
    swatchBg: '#FFFDF9',
    swatchText: '#151922'
  },
  sepia: {
    id: 'sepia',
    name: 'Sepia',
    bg: '#F8F1E3',
    surface: '#EFE5D1',
    card: '#FBF6EC',
    text: '#3B2F23',
    muted: '#7B6855',
    border: 'rgba(92, 69, 43, 0.14)',
    accent: '#B5651D',
    glassClass: 'ios-glass-sepia',
    dark: false,
    swatchBg: '#F8F1E3',
    swatchText: '#3B2F23'
  },
  quiet: {
    id: 'quiet',
    name: 'Quiet',
    bg: '#2C2C2E',
    surface: '#3A3A3C',
    card: '#363639',
    text: '#EBEBF0',
    muted: '#AEAEB2',
    border: 'rgba(255, 255, 255, 0.11)',
    accent: '#8FB6E0',
    glassClass: 'ios-glass-quiet',
    dark: true,
    swatchBg: '#2C2C2E',
    swatchText: '#EBEBF0'
  },
  oled: {
    id: 'oled',
    name: 'Midnight',
    bg: '#000000',
    surface: '#161618',
    card: '#1C1C1E',
    text: '#D4D4D8',
    muted: '#8E8E93',
    border: 'rgba(255, 255, 255, 0.12)',
    accent: '#8FB6E0',
    glassClass: 'ios-glass-oled',
    dark: true,
    swatchBg: '#000000',
    swatchText: '#D4D4D8'
  }
};

export interface PdfFilterStyle {
  id: PdfFilterId;
  name: string;
  backdrop: string;
  cssFilter: string;
  text: string;
  muted: string;
  border: string;
  accent: string;
  glassClass: string;
  surface: string;
  dark: boolean;
  swatchBg: string;
  swatchText: string;
}

export const PDF_FILTERS: Record<PdfFilterId, PdfFilterStyle> = {
  original: {
    id: 'original',
    name: 'Original',
    backdrop: '#ECE8E0',
    cssFilter: 'none',
    text: '#151922',
    muted: '#7E828B',
    border: 'rgba(21,25,34,0.09)',
    accent: '#2D5A8C',
    glassClass: 'ios-glass-light',
    surface: '#F2F2F7',
    dark: false,
    swatchBg: '#FFFFFF',
    swatchText: '#1C1C1E'
  },
  sepia: {
    id: 'sepia',
    name: 'Sepia',
    backdrop: '#E7DCC6',
    cssFilter: 'sepia(0.28) brightness(0.97) contrast(0.96)',
    text: '#3B2F23',
    muted: '#7B6855',
    border: 'rgba(92,69,43,0.14)',
    accent: '#B5651D',
    glassClass: 'ios-glass-sepia',
    surface: '#EFE5D1',
    dark: false,
    swatchBg: '#FBF4E4',
    swatchText: '#3B2F23'
  },
  dark: {
    id: 'dark',
    name: 'Smart Dark',
    backdrop: '#121214',
    cssFilter: 'invert(0.89) hue-rotate(180deg) contrast(0.94)',
    text: '#EBEBF0',
    muted: '#AEAEB2',
    border: 'rgba(255,255,255,0.12)',
    accent: '#8FB6E0',
    glassClass: 'ios-glass-quiet',
    surface: '#2C2C2E',
    dark: true,
    swatchBg: '#1E1E22',
    swatchText: '#EBEBF0'
  },
  oled: {
    id: 'oled',
    name: 'OLED',
    backdrop: '#000000',
    cssFilter: 'invert(0.97) hue-rotate(180deg) contrast(1.04)',
    text: '#D8D8DC',
    muted: '#8E8E93',
    border: 'rgba(255,255,255,0.12)',
    accent: '#8FB6E0',
    glassClass: 'ios-glass-oled',
    surface: '#161618',
    dark: true,
    swatchBg: '#0B0B0D',
    swatchText: '#D8D8DC'
  }
};

export const FONT_MAP: Record<FontFamilyId, { label: string; className: string }> = {
  newsreader: { label: 'Newsreader', className: 'font-newsreader' },
  serif: { label: 'New York', className: 'font-ios-serif' },
  sans: { label: 'SF Pro', className: 'font-ios-sans' },
  classic: { label: 'Georgia', className: 'font-ios-classic' },
  editorial: { label: 'Charter', className: 'font-ios-editorial' }
};

export const LINE_HEIGHT_MAP: Record<LineHeightId, number> = {
  compact: 1.5,
  balanced: 1.68,
  relaxed: 1.9
};

export const MARGIN_MAP: Record<MarginId, number> = {
  narrow: 16,
  medium: 24,
  wide: 34
};
