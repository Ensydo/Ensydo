/** Light, dark or follow the system; per device (see docs/decisions.md). */
export type Theme = 'light' | 'dark' | 'system';

const THEME_KEY = 'ensydo:theme';

export function getTheme(): Theme {
  try {
    const t = localStorage.getItem(THEME_KEY);
    return t === 'light' || t === 'dark' ? t : 'system';
  } catch {
    return 'system';
  }
}

export function setTheme(theme: Theme) {
  try {
    if (theme === 'system') localStorage.removeItem(THEME_KEY);
    else localStorage.setItem(THEME_KEY, theme);
  } catch {
    // Storage blocked: applies until reload.
  }
  applyTheme(theme);
}

/** Also inlined in app.html, so the page never flashes in the wrong theme. */
export function applyTheme(theme = getTheme()) {
  const dark =
    theme === 'dark' || (theme === 'system' && matchMedia('(prefers-color-scheme: dark)').matches);
  document.documentElement.classList.toggle('dark', dark);
  syncThemeColor();
}

/**
 * The browser's and the phone's bar colour (`<meta name=theme-color>`): the page's own colour
 * once a Background other than the default is picked (appearance.ts BACKGROUNDS; html
 * data-light-bg / data-dark-bg), else the colours app.html starts with.
 */
export function syncThemeColor() {
  const html = document.documentElement;
  const dark = html.classList.contains('dark');
  // (The defaults, DEFAULT_BACKGROUND: not imported, this runs before the app's modules.)
  const picked = dark ? html.dataset.darkBg : html.dataset.lightBg;
  const own = picked && picked !== (dark ? 'ash' : 'white');
  const colour = own ? getComputedStyle(html).getPropertyValue('--background').trim() : '';
  for (const meta of document.querySelectorAll('meta[name=theme-color]')) {
    meta.setAttribute('content', colour || (dark ? '#252528' : '#ffffff'));
  }
}
