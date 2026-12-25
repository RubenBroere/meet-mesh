import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import {
  ACCENT_THEMES,
  ACCENT_THEME_STORAGE_KEY,
  applyAccentTheme,
  clearCachedAccentTheme,
  DEFAULT_ACCENT_THEME,
  loadCachedAccentTheme,
  resolveAccentTheme,
  saveCachedAccentTheme,
} from '../utils/accentTheme';

describe('accentTheme utilities', () => {
  beforeEach(() => {
    delete document.documentElement.dataset.accent;
    window.localStorage.clear();
    document.head.innerHTML = `<link rel="icon" type="image/svg+xml" href="initial" />`;
  });

  afterEach(() => {
    delete document.documentElement.dataset.accent;
    window.localStorage.clear();
  });

  it('exposes all 10 palettes with SoftClay first as default', () => {
    expect(ACCENT_THEMES).toHaveLength(10);
    expect(ACCENT_THEMES[0]?.id).toBe('SoftClay');
    expect(ACCENT_THEMES[0]?.isDefault).toBe(true);
    expect(ACCENT_THEMES.map((t) => t.id)).toContain('WarmAmber');
    expect(ACCENT_THEMES.map((t) => t.id)).toContain('SteelBlue');
  });

  it('sets data-accent and updates SVG favicon href for non-default themes', () => {
    applyAccentTheme('OliveSage');
    expect(document.documentElement.dataset.accent).toBe('OliveSage');
    const favicon = document.querySelector<HTMLLinkElement>('link[rel="icon"]');
    expect(favicon?.getAttribute('href')).toContain(encodeURIComponent('#98B56A'));

    applyAccentTheme(DEFAULT_ACCENT_THEME);
    expect(document.documentElement.dataset.accent).toBeUndefined();
    expect(favicon?.getAttribute('href')).toContain(encodeURIComponent('#D4927A'));
  });

  it('caches, resolves, and clears stored accent themes safely', () => {
    expect(loadCachedAccentTheme()).toBe('SoftClay');
    saveCachedAccentTheme('SlateCyan');
    expect(window.localStorage.getItem(ACCENT_THEME_STORAGE_KEY)).toBe('SlateCyan');
    expect(loadCachedAccentTheme()).toBe('SlateCyan');

    window.localStorage.setItem(ACCENT_THEME_STORAGE_KEY, 'InvalidTheme');
    expect(loadCachedAccentTheme()).toBe('SoftClay');
    expect(resolveAccentTheme('NotATheme')).toBe('SoftClay');

    clearCachedAccentTheme();
    expect(window.localStorage.getItem(ACCENT_THEME_STORAGE_KEY)).toBeNull();
  });
});
