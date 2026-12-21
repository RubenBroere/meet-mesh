import type { AccentTheme } from '../types';

export interface AccentThemeOption {
  id: AccentTheme;
  label: string;
  accent: string;
  hover: string;
  text: string;
  today: string;
  isDefault?: boolean;
}

export const DEFAULT_ACCENT_THEME: AccentTheme = 'SoftClay';
export const ACCENT_THEME_STORAGE_KEY = 'meetmesh:accent-theme';

/**
 * Canonical 10 WCAG AAA-verified accent palettes (DESIGN.md §3.2).
 * SoftClay is the default for all accounts and always used on public & sign-in views.
 */
export const ACCENT_THEMES: readonly AccentThemeOption[] = [
  {
    id: 'SoftClay',
    label: 'Soft Clay',
    accent: '#D4927A',
    hover: '#DFA38D',
    text: '#E8B6A3',
    today: '#1E1715',
    isDefault: true,
  },
  {
    id: 'OliveSage',
    label: 'Olive Sage',
    accent: '#98B56A',
    hover: '#A9C57E',
    text: '#BCD496',
    today: '#181C14',
  },
  {
    id: 'WarmSand',
    label: 'Warm Sand',
    accent: '#C7B38B',
    hover: '#D5C39E',
    text: '#DFD0B2',
    today: '#1C1A16',
  },
  {
    id: 'MutedCitrine',
    label: 'Muted Citrine',
    accent: '#B8BC66',
    hover: '#C6CA7A',
    text: '#D4D790',
    today: '#1B1C14',
  },
  {
    id: 'DustyRose',
    label: 'Dusty Rose',
    accent: '#D48A9A',
    hover: '#DF9DAA',
    text: '#E8B1BD',
    today: '#1E1618',
  },
  {
    id: 'Alabaster',
    label: 'Monochrome Alabaster',
    accent: '#D4D2CC',
    hover: '#E2E0DA',
    text: '#E6E4DF',
    today: '#1B1C20',
  },
  {
    id: 'SteelBlue',
    label: 'Steel Blue',
    accent: '#5BA8E0',
    hover: '#70B7EA',
    text: '#82C3F0',
    today: '#141B22',
  },
  {
    id: 'SlateCyan',
    label: 'Slate Cyan',
    accent: '#4EB0C4',
    hover: '#63BFD1',
    text: '#7ACEE0',
    today: '#141C1F',
  },
  {
    id: 'SeafoamTeal',
    label: 'Seafoam Teal',
    accent: '#46B39E',
    hover: '#5AC2AE',
    text: '#72D4C1',
    today: '#131D1B',
  },
  {
    id: 'WarmAmber',
    label: 'Warm Amber',
    accent: '#E09132',
    hover: '#EBA248',
    text: '#EBB060',
    today: '#1C1A17',
  },
] as const;

const THEME_BY_ID: Record<AccentTheme, AccentThemeOption> = ACCENT_THEMES.reduce(
  (acc, item) => {
    acc[item.id] = item;
    return acc;
  },
  {} as Record<AccentTheme, AccentThemeOption>,
);

export function isAccentTheme(value: unknown): value is AccentTheme {
  return typeof value === 'string' && Object.prototype.hasOwnProperty.call(THEME_BY_ID, value);
}

export function resolveAccentTheme(value: unknown): AccentTheme {
  return isAccentTheme(value) ? value : DEFAULT_ACCENT_THEME;
}

export function getAccentThemeOption(theme: AccentTheme): AccentThemeOption {
  return THEME_BY_ID[theme] ?? THEME_BY_ID[DEFAULT_ACCENT_THEME];
}

export function buildFaviconHref(accentHex: string): string {
  const encodedHex = encodeURIComponent(accentHex);
  return `data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg' viewBox='0 0 32 32'%3E%3Crect width='32' height='32' rx='4' fill='${encodedHex}'/%3E%3Cpath d='M8 23V9h3.4l4.6 8.4L20.6 9H24v14h-2.9v-8.8L17.2 21h-2.4l-3.9-6.8V23H8z' fill='%23111214'/%3E%3C/svg%3E`;
}

export function applyAccentTheme(theme: AccentTheme): void {
  if (typeof document === 'undefined') return;

  const resolved = resolveAccentTheme(theme);
  const root = document.documentElement;
  if (resolved === DEFAULT_ACCENT_THEME) {
    delete root.dataset.accent;
  } else {
    root.dataset.accent = resolved;
  }

  const favicon = document.querySelector<HTMLLinkElement>('link[rel="icon"]');
  if (favicon) {
    favicon.setAttribute('href', buildFaviconHref(getAccentThemeOption(resolved).accent));
  }
}

export function loadCachedAccentTheme(): AccentTheme {
  try {
    const raw = window.localStorage.getItem(ACCENT_THEME_STORAGE_KEY);
    return resolveAccentTheme(raw);
  } catch {
    return DEFAULT_ACCENT_THEME;
  }
}

export function saveCachedAccentTheme(theme: AccentTheme): void {
  try {
    window.localStorage.setItem(ACCENT_THEME_STORAGE_KEY, resolveAccentTheme(theme));
  } catch {
    // Ignore storage failures in restricted browser modes
  }
}

export function clearCachedAccentTheme(): void {
  try {
    window.localStorage.removeItem(ACCENT_THEME_STORAGE_KEY);
  } catch {
    // Ignore storage failures in restricted browser modes
  }
}
