/**
 * Plan mode's planning hours (settings › Calendars): per weekday, Sunday first, from and to
 * ("HH:mm"), or null for a day without planning. Synced as the settings record's `planHours`;
 * missing: 8:00 to 21:00 every day.
 */
export type PlanDay = { from: string; to: string } | null;
export type PlanHours = PlanDay[];

export const DEFAULT_PLAN_DAY = { from: '08:00', to: '21:00' } as const;
export const DEFAULT_PLAN_HOURS: PlanHours = Array.from({ length: 7 }, () => ({
  ...DEFAULT_PLAN_DAY,
}));

/** Minutes after midnight of "HH:mm" ("24:00" is 1440) */
export const minutesOf = (hhmm: string) => {
  const [h, m] = hhmm.split(':').map(Number);
  return h! * 60 + m!;
};

/** A local day's planning hours in minutes, or null when it has none ("YYYY-MM-DD") */
export function planWindow(
  hours: PlanHours | null,
  day: string,
): { from: number; to: number } | null {
  const [y, mo, d] = day.split('-').map(Number);
  const plan = (hours ?? DEFAULT_PLAN_HOURS)[new Date(y!, mo! - 1, d!).getDay()];
  if (!plan) return null;
  const from = minutesOf(plan.from);
  const to = minutesOf(plan.to);
  return to > from ? { from, to } : null;
}

/** The times offered, every half hour from 0:00 to 24:00 */
export const PLAN_TIMES = Array.from({ length: 49 }, (_, i) => {
  const h = Math.floor(i / 2);
  return `${String(h).padStart(2, '0')}:${i % 2 ? '30' : '00'}`;
});

/**
 * Opens Settings › Calendars at its Planning hours (the calendar's View menu and phones' View
 * sheet): the section, then its group scrolled into sight once it's there
 */
export async function openPlanHours() {
  const { ui } = await import('#lib/ui.svelte.js');
  ui.settingsSection = 'calendars';
  ui.settings = true;
  const start = performance.now();
  const find = () => {
    const el = document.querySelector('[data-testid=plan-hours]');
    if (el) el.scrollIntoView({ block: 'start' });
    else if (performance.now() - start < 2000) requestAnimationFrame(find);
  };
  requestAnimationFrame(find);
}
