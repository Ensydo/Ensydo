import { getTheme, setTheme, type Theme } from './theme.js';

/** The theme picked on this device, shared by Settings and the account menu. */
export const themeChoice = $state<{ current: Theme }>({ current: getTheme() });

export function chooseTheme(theme: Theme) {
  themeChoice.current = theme;
  setTheme(theme);
}
