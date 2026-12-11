import Monitor from '@lucide/svelte/icons/monitor';
import Moon from '@lucide/svelte/icons/moon';
import Sun from '@lucide/svelte/icons/sun';
import { m, type LanguageChoice } from '#lib/i18n.js';
import { isNative } from '#lib/native/platform.js';

/** The language choices, each in its own name (General; the phone's list shows the chosen one). */
export function languages(): { value: LanguageChoice; label: string }[] {
  return [
    { value: 'system', label: isNative ? m.language_system_app() : m.language_system() },
    { value: 'en', label: 'English' },
    { value: 'de', label: 'Deutsch' },
  ];
}

/** The theme choices (Appearance; the phone's list shows the chosen one). */
export function themes() {
  return [
    { value: 'light', label: m.theme_light(), icon: Sun },
    { value: 'dark', label: m.theme_dark(), icon: Moon },
    { value: 'system', label: m.theme_system(), icon: Monitor },
  ] as const;
}
