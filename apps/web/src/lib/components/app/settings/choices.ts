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

/** The overdue digest's times (Notifications; the core's Settings screen offers the same) */
export const NUDGE_TIMES = ['07:00', '08:00', '09:00', '10:00', '12:00', '18:00', '20:00'];

/** The streak reminder's times: the evening's (Notifications) */
export const STREAK_TIMES = [
  '12:00',
  '15:00',
  '17:00',
  '18:00',
  '19:00',
  '20:00',
  '21:00',
  '22:00',
];

/** The theme choices (Appearance; the phone's list shows the chosen one). */
export function themes() {
  return [
    { value: 'light', label: m.theme_light(), icon: Sun },
    { value: 'dark', label: m.theme_dark(), icon: Moon },
    { value: 'system', label: m.theme_system(), icon: Monitor },
  ] as const;
}
