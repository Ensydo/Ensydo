/**
 * The accessibility check's verdict (BJoidY8h), apart from the browser so it's unit tested: which
 * of axe's findings fail the screenshot run, which are known (each with its task), and the report
 * the log prints. The runner: e2e-screenshots/axe.ts.
 *
 * Only `serious` and `critical` findings fail the run (and with it the release's `visual` gate);
 * `minor` and `moderate` ones, and known ones, are only listed (log, contact sheet).
 */

/** What fails the run. */
export const FAILS = new Set(['serious', 'critical']);

export interface AxeFinding {
  /** axe's rule, e.g. `color-contrast` */
  rule: string;
  impact: string;
  /** axe's one-line help, e.g. "Elements must meet minimum color contrast ratio thresholds" */
  help: string;
  /** CSS selectors of the elements that broke it */
  targets: string[];
  /** Each element's HTML as axe gives it (same order as targets; axe cuts long attribute values
   * short with `...`) */
  html: string[];
}

/**
 * Known findings that don't fail the run yet, each with the task that fixes it: `rule` alone, or
 * `rule` on elements whose HTML or selector contains `html` (axe cuts long attribute values short:
 * match an attribute's start). Keep this short; an entry goes when its task lands.
 */
export const KNOWN: { rule: string; html?: string; task: string }[] = [
  // Small inline targets: what they look like is the design's.
  { rule: 'target-size', task: 'bOl5nuCD' },
  // The colours are chosen design values, not a derived palette.
  { rule: 'color-contrast', task: 'tZaNhhnQ' },
  // The account menu has the theme's switch and Sync now among its items.
  { rule: 'aria-required-children', html: 'data-testid="account-menu"', task: 'THFMQleI' },
  // Routines, while they're redesigned: their cards and days.
  { rule: 'nested-interactive', html: 'data-testid="habit"', task: 'bOl5nuCD' },
  { rule: 'label-content-name-mismatch', html: 'data-testid="habit"', task: 'L22w05x9' },
  {
    rule: 'label-content-name-mismatch',
    html: 'aspect-square items-center justify-center rounded-full tabular-nums',
    task: 'L22w05x9',
  },
  {
    rule: 'label-content-name-mismatch',
    html: 'h-9 min-w-0 flex-1 cursor-pointer',
    task: 'L22w05x9',
  },
];

/** The KNOWN entry that covers element `i` of a finding, if any. */
export const known = (f: AxeFinding, i: number, list = KNOWN) =>
  list.find(
    (k) =>
      k.rule === f.rule &&
      (!k.html || f.html[i]!.includes(k.html) || f.targets[i]!.includes(k.html)),
  );

/** A screen as the screenshot tool took it, with what axe found there. */
export interface Checked {
  area: string;
  name: string;
  layout: string;
  theme: string;
  axe?: AxeFinding[];
}

/** How much of an element's HTML a line shows. */
const SHOWN = 160;

/**
 * Every finding once per rule and element (by its HTML), with the screens it's on: `lines` for
 * the log, `fails` the ones that fail the run, each with the first screen it's on.
 */
export function report(shots: Checked[], list = KNOWN): { lines: string[]; fails: string[] } {
  const byFinding = new Map<string, { line: string; fails: boolean; on: string[] }>();
  for (const s of shots)
    for (const f of s.axe ?? [])
      f.html.forEach((html, i) => {
        const key = `${f.rule} ${html}`;
        let seen = byFinding.get(key);
        if (!seen) {
          const k = known(f, i, list);
          const shown = html.replace(/\s+/g, ' ').slice(0, SHOWN);
          seen = {
            line: `${f.impact} ${f.rule} (${f.help})${k ? ` [known: ${k.task}]` : ''}\n    ${shown}`,
            fails: FAILS.has(f.impact) && !k,
            on: [],
          };
          byFinding.set(key, seen);
        }
        seen.on.push(`${s.layout}/${s.theme} ${s.area}/${s.name}`);
      });
  const all = [...byFinding.values()];
  const more = (n: number) => (n > 3 ? ` and ${n - 3} more` : '');
  return {
    lines: all.map((f) => `${f.line}\n    on ${f.on.slice(0, 3).join(', ')}${more(f.on.length)}`),
    fails: all.filter((f) => f.fails).map((f) => `${f.line}\n    on ${f.on[0]}`),
  };
}
