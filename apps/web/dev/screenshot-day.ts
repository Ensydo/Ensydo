/**
 * The moment the screenshot run (`pnpm screenshots`) pretends it is, as E2E_NOW (MoKTUNXl): the
 * next Wednesday from the 12th to the 18th of a month, at 10:00. The demo data's dates are relative
 * ('today 3pm', 'tomorrow'), so with the real date the pictures changed every day, and a day at an
 * edge failed the release's visual gate (run 3906: Saturday the 31st, today in the habit month's
 * last column). Mid-month and mid-week is no edge of a week, month, year or daylight saving change
 * (Berlin's are on a last Sunday), and at most five weeks ahead the pictures still show the current
 * month or the next. The server keeps the real time: its own timestamps read as some days ago.
 */
export function screenshotDay(today = new Date()): string {
  const d = new Date(today.getFullYear(), today.getMonth(), today.getDate());
  while (d.getDay() !== 3 || d.getDate() < 12 || d.getDate() > 18) d.setDate(d.getDate() + 1);
  const pad = (n: number) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}T10:00`;
}
