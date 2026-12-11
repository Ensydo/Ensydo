/**
 * The list look lab (/dev/list-look): how a busy list's rows look, as knobs the user turns live
 * on the real app: the font and text, the checkbox, the room around rows, which details a row
 * shows and how (icons, tags, dates, people, marks), section headings and colours. A knob left
 * alone (missing from the look) writes nothing, so an untouched look is the app as it ships; a
 * set one is written over the app's rules while <html data-list-look> is on (the panel's "as it
 * ships" switch takes it off to compare). Presets are looks; the user saves their own.
 */

export type Device = 'desktop' | 'phone';

type Range = {
  kind: 'range';
  min: number;
  max: number;
  step: number;
  unit: 'px' | '%' | '×' | 'em' | '';
  /** What the app has (px at the device's root size) */
  ships: (d: Device) => number;
};
type Choice = { kind: 'choice'; options: [string, string][]; ships: string };
type Switch = { kind: 'switch'; ships: boolean };
export type Knob = (Range | Choice | Switch) & { group: Group; label: string; hint?: string };

export const GROUPS = [
  ['text', 'Font and text'],
  ['box', 'Checkbox'],
  ['row', 'Rows'],
  ['details', 'Details: which'],
  ['style', 'Details: how'],
  ['open', 'Open task'],
  ['headings', 'Headings and list'],
  ['colour', 'Colour'],
] as const;
export type Group = (typeof GROUPS)[number][0];

const root = (d: Device) => (d === 'desktop' ? 17 : 16);
const rem = (n: number) => (d: Device) => Math.round(n * root(d) * 100) / 100;
const fixed = (n: number) => () => n;

const range = (
  group: Group,
  label: string,
  min: number,
  max: number,
  step: number,
  unit: Range['unit'],
  ships: Range['ships'],
  hint?: string,
): Knob => ({ kind: 'range', group, label, min, max, step, unit, ships, hint });
const choice = (group: Group, label: string, options: [string, string][], hint?: string): Knob => ({
  kind: 'choice',
  group,
  label,
  options,
  ships: options[0]![0],
  hint,
});
const toggle = (group: Group, label: string, hint?: string): Knob => ({
  kind: 'switch',
  group,
  label,
  ships: true,
  hint,
});

export const KNOBS = {
  // Font and text
  font: choice('text', 'Font', [
    ['inter', 'Inter (ships)'],
    ['inter-alt', 'Inter, round a'],
    ['system', 'System'],
    ['geist', 'Geist'],
    ['source', 'Source Sans'],
  ]),
  titleSize: range('text', 'Title size', 12, 20, 0.5, 'px', (d) =>
    d === 'desktop' ? rem(0.875)(d) : rem(1)(d),
  ),
  titleWeight: range('text', 'Title weight', 300, 600, 10, '', fixed(400)),
  titleLine: range('text', 'Title line height', 1.1, 1.8, 0.05, '×', fixed(1.4)),
  titleTracking: range('text', 'Title letter spacing', -0.03, 0.03, 0.0025, 'em', fixed(0)),
  titleInk: range('text', 'Title strength', 55, 100, 1, '%', fixed(100), 'How dark the title is'),
  metaSize: range('text', 'Details size', 9, 15, 0.25, 'px', (d) =>
    d === 'desktop' ? rem(0.75)(d) : rem(0.78125)(d),
  ),
  metaInk: range(
    'text',
    'Details strength',
    20,
    90,
    1,
    '%',
    fixed(55),
    'Grey dates, tags and counts: share of the text colour',
  ),
  iconSize: range('text', 'Detail icon size', 8, 16, 0.5, 'px', rem(0.75)),
  iconInk: range(
    'text',
    'Detail icon strength',
    30,
    100,
    5,
    '%',
    fixed(70),
    'Ships: 70 % for dates and tags, 60 % for the comment and files marks; set, all the same',
  ),

  // Checkbox
  boxSize: range('box', 'Size', 12, 26, 1, 'px', (d) =>
    d === 'desktop' ? rem(1)(d) : rem(1.1875)(d),
  ),
  boxBorder: range('box', 'Line', 1, 3, 0.25, 'px', fixed(2)),
  boxRadius: range('box', 'Corners', 0, 13, 0.5, 'px', fixed(4), '13: a circle'),
  boxInk: range('box', 'Line strength', 10, 80, 1, '%', fixed(25)),
  boxPriority: choice('box', 'Priority shows as', [
    ['ships', 'Line + tint (ships)'],
    ['line', 'Coloured line'],
    ['tint', 'Tint only'],
    ['dot', 'Dot in the box'],
    ['bar', 'Bar at the row edge'],
    ['flag', 'Flag after the title'],
    ['none', 'Nothing'],
  ]),
  boxFill: choice('box', 'Fill (no priority)', [
    ['ships', 'As it ships (tint in dark)'],
    ['none', 'None'],
    ['darker', 'Darker than the background'],
    ['lighter', 'Lighter than the background'],
  ]),
  boxFillAmount: range('box', 'Fill strength', 2, 50, 1, '%', fixed(8)),
  boxDraw: choice(
    'box',
    'Line drawing',
    [
      ['ships', 'Border (ships)'],
      ['smooth', 'Smooth'],
    ],
    'A border snaps to whole screen pixels (1.5 px draws as 1 at 100 %); smooth draws the exact width, softened at the edges',
  ),
  boxDone: choice('box', 'Done box', [
    ['ships', 'Grey (ships)'],
    ['accent', 'Accent'],
    ['line', 'Outline only'],
  ]),

  // Rows
  padTop: range('row', 'Room above', 0, 16, 1, 'px', (d) => (d === 'desktop' ? 3 : 6)),
  padBottom: range('row', 'Room below', 0, 16, 1, 'px', (d) => (d === 'desktop' ? 2 : 6)),
  padX: range('row', 'Side padding', 0, 20, 1, 'px', rem(0.5)),
  gap: range('row', 'Box to title', 4, 22, 1, 'px', rem(0.625)),
  divider: choice('row', 'Lines between rows', [
    ['none', 'None (ships)'],
    ['inset', 'From the title'],
    ['full', 'Full width'],
  ]),
  hover: choice('row', 'Hover', [
    ['ships', 'Grey (ships)'],
    ['faint', 'Fainter'],
    ['none', 'None'],
  ]),

  // Which details
  showDate: toggle('details', 'Start date'),
  showDeadline: toggle('details', 'Deadline'),
  showProgress: toggle('details', 'Subtasks / checklist count'),
  showTags: toggle('details', 'Tags'),
  showPeople: toggle('details', 'Assignee'),
  showComments: toggle('details', 'Comments mark'),
  showFiles: toggle('details', 'Files mark'),
  fileIcon: choice('style', 'Files mark icon', [
    ['ships', 'Paperclip (ships)'],
    ['file', 'File'],
  ]),
  showNotes: toggle('details', 'Notes mark'),
  showFilterBar: toggle('details', 'Filter bar above the list'),
  showAddRow: toggle('details', '“Add a task” rows'),

  // How details look
  placing: choice(
    'style',
    'Where details go',
    [
      ['last-line', 'After the title (ships)'],
      ['below', 'Own line if wrapped'],
      ['under', 'Always their own line'],
      ['side', 'Right of the first line'],
      ['truncate', 'One line, title cut'],
    ],
    'Ships: after the title’s last line, a line of their own when there’s no room',
  ),
  placingPhone: choice(
    'style',
    'On phones',
    [
      ['same', 'The same'],
      ['last-line', 'After the title'],
      ['below', 'Own line if wrapped'],
      ['under', 'Always their own line'],
      ['truncate', 'One line, title cut'],
    ],
    'Where details go on a phone (narrow: details at the right squeeze the title)',
  ),
  iconsBeside: choice(
    'style',
    'Only icons',
    [
      ['ships', 'Placed like any details (ships)'],
      ['yes', 'Stay beside the title'],
    ],
    'Details that are only icons (marks, a tag icon, an avatar) stay on the title’s line when they fit, even where the others go below',
  ),
  titleGap: range(
    'style',
    'Title to details (same line)',
    0,
    24,
    1,
    'px',
    fixed(4),
    'Ships: a space, about 4 px',
  ),
  detailGap: range('style', 'Space between details', 2, 16, 1, 'px', fixed(8)),
  iconDate: toggle('style', 'Calendar icon'),
  iconRepeat: toggle('style', 'Repeat icon'),
  iconBell: toggle('style', 'Reminder bell'),
  iconFlag: toggle('style', 'Deadline flag'),
  iconProgress: toggle('style', 'Progress icon'),
  progressRing: choice('style', 'Checklist ring', [
    ['ships', 'Blue, green when done (ships)'],
    ['grey', 'Grey'],
  ]),
  dateColour: choice('style', 'Date colours', [
    ['ships', 'Missed red, today blue (ships)'],
    ['missed', 'Only missed (red)'],
    ['none', 'All grey'],
  ]),
  tagStyle: choice('style', 'Tags as', [
    ['ships', 'Tag icon + name (ships)'],
    ['dot', 'Dot + name'],
    ['hash', '#name'],
    ['pill', 'Pill'],
    ['plain', 'Name only'],
  ]),
  tagDot: range(
    'style',
    'Tag dot size',
    4,
    10,
    1,
    'px',
    fixed(7),
    'Whole pixels, so the dot stays round',
  ),
  tagColour: toggle('style', 'Tag colours'),
  tagLimit: choice('style', 'Tags per row', [
    ['2', 'Two, then +N (ships)'],
    ['1', 'One, then +N'],
    ['count', 'Only how many'],
    ['icon', 'Only a grey tag icon'],
  ]),
  avatarSize: range('style', 'Avatar size', 10, 24, 1, 'px', rem(1)),
  avatarGrey: choice('style', 'Avatar', [
    ['ships', 'Colour, veiled (ships)'],
    ['full', 'Full colour'],
    ['grey', 'Grey'],
  ]),

  // Open task (card in place, floating card, side panel, phone sheet)
  descSize: range(
    'open',
    'Text size',
    12,
    20,
    0.25,
    'px',
    fixed(15),
    'Description, comments and checklist items: one size, as the app has it (the comment box on phones stays 16 px at least)',
  ),
  descLine: range('open', 'Line height (description, comments)', 1.2, 1.9, 0.05, '×', fixed(1.5)),
  descInk: range(
    'open',
    'Description strength',
    40,
    100,
    1,
    '%',
    fixed(100),
    'How dark its text is',
  ),
  descWeight: range('open', 'Text weight', 300, 500, 10, '', fixed(400)),
  descPara: range('open', 'Between paragraphs', 0, 1.25, 0.05, 'em', fixed(2 / 3)),
  descGap: range(
    'open',
    'Title to description',
    0,
    16,
    1,
    'px',
    fixed(4),
    'Ships: 4 px (6 in place)',
  ),

  // Headings
  sectionSize: range('headings', 'Section size', 11, 24, 0.5, 'px', rem(1)),
  sectionWeight: range('headings', 'Section weight', 400, 800, 50, '', fixed(600)),
  sectionCase: choice('headings', 'Section case', [
    ['ships', 'As written (ships)'],
    ['upper', 'SMALL CAPS'],
  ]),
  sectionColour: choice('headings', 'Section colour', [
    ['ships', 'List colour (ships)'],
    ['text', 'Text colour'],
    ['muted', 'Grey'],
  ]),
  sectionCount: toggle('headings', 'Section count'),
  sectionRule: choice('headings', 'Section line', [
    ['none', 'None (ships)'],
    ['line', 'Hairline under'],
    ['inline', 'Hairline after the name, on its baseline'],
  ]),
  sectionGap: range('headings', 'Room above sections', 0, 48, 1, 'px', rem(1.25)),
  listTitleSize: range('headings', 'List title size', 16, 36, 0.5, 'px', rem(1.5)),
  listTitleWeight: range('headings', 'List title weight', 400, 800, 50, '', fixed(700)),

  // Colour
  surface: choice(
    'colour',
    'Background',
    [
      ['ships', 'Warm white (ships)'],
      ['white', 'Pure white / neutral dark'],
      ['paper', 'Paper / warm dark'],
      ['cool', 'Cool grey'],
    ],
    'The whole app’s background, in light and dark',
  ),
  priorityTone: choice('colour', 'Priority colours', [
    ['ships', 'Red, amber, blue (ships)'],
    ['soft', 'Softer'],
    ['red', 'Shades of one red'],
    ['grey', 'Greys'],
  ]),
} satisfies Record<string, Knob>;

export type Key = keyof typeof KNOBS;
export const KEYS = Object.keys(KNOBS) as Key[];
export type Value = number | string | boolean;
/** What's tuned; a missing key is as it ships */
export type Look = Partial<Record<Key, Value>>;

export function shipsOf(k: Key, d: Device): Value {
  const knob: Knob = KNOBS[k];
  return knob.kind === 'range' ? knob.ships(d) : knob.ships;
}

/** The value in effect */
export function valueOf(look: Look, k: Key, d: Device): Value {
  return look[k] ?? shipsOf(k, d);
}

/** Only the values that differ from what ships (on this device) */
export function tidy(look: Look, d: Device): Look {
  const out: Look = {};
  for (const k of KEYS) {
    const v = look[k];
    if (v === undefined) continue;
    const s = shipsOf(k, d);
    if (typeof v === 'number' && typeof s === 'number' ? Math.abs(v - s) < 1e-6 : v === s) continue;
    out[k] = v;
  }
  return out;
}

/** A number as CSS writes it: no float noise */
export function num(n: number): string {
  return String(Math.round(n * 1000) / 1000);
}
const px = (n: number) => `${num(n)}px`;

export const ON = 'html[data-list-look]';
const ROW = `${ON} [data-testid=task] > div:not([data-testid])`;
/** A task's box in a row, and in the task's card (in place, floating or the side panel) */
const BOX = `${ON} :is([data-testid=task], [data-testid=task-detail], [data-testid=warm-detail]) [data-slot=checkbox]`;
/** A note's mark (NoteMark) where a task has its box */
const NOTE = `${ON} :is([data-testid=task], [data-testid=task-detail], [data-testid=warm-detail]) [data-slot=note-mark]`;
const META = `${ON} [data-testid=task-meta]`;
const TAG = `${ON} [data-testid=task-tag]`;
/** An open, prioritised task's box */
const PRIO = (p: number) => `${BOX}[data-priority='${p}']:not([data-checked])`;
/** The row of an open task with this priority (its own box, not a subtask's) */
const PRIO_LI = (p: number) =>
  `${ON} [data-testid=task]:has(> div > span > [data-slot=checkbox][data-priority='${p}']:not([data-checked]))`;

const ink = (pct: number) =>
  `color-mix(in oklab, var(--foreground) ${num(pct)}%, var(--background))`;

/** An open box's fill without a priority colour: null keeps the app's (a light tint in dark mode).
 * Translucent, so it darkens or lightens whatever the row is drawn on (hover, glass, the page). */
const boxFill = (how: string, pct: number) =>
  how === 'none'
    ? 'transparent'
    : how === 'darker'
      ? `rgb(0 0 0 / ${num(pct)}%)`
      : how === 'lighter'
        ? `rgb(255 255 255 / ${num(pct)}%)`
        : null;

/**
 * A note mark's outline and fold in its 16-unit drawing, for a box `size` px wide whose line is
 * `line` px and whose corners are `radius` px: the stroke is centred on the path, so the path runs
 * half a line inside the edge, as a border's middle does.
 */
export function notePath(size: number, line: number, radius: number) {
  const u = 16 / size;
  const i = (line / 2) * u;
  const r = Math.max(0.01, Math.min(radius * u, 5) - i);
  const e = 16 - i;
  const f = (n: number) => num(Math.round(n * 1000) / 1000);
  const outline = `M${f(i + r)} ${f(i)}H${f(e - 4.5)}L${f(e)} ${f(i + 4.5)}V${f(e - r)}A${f(r)} ${f(r)} 0 0 1 ${f(e - r)} ${f(e)}H${f(i + r)}A${f(r)} ${f(r)} 0 0 1 ${f(i)} ${f(e - r)}V${f(i + r)}A${f(r)} ${f(r)} 0 0 1 ${f(i + r)} ${f(i)}Z`;
  const fold = `M${f(e - 4.5)} ${f(i)}V${f(i + 3)}A1.5 1.5 0 0 0 ${f(e - 3)} ${f(i + 4.5)}H${f(e)}`;
  return { outline, fold };
}

/** Lucide's "file" (ISC), spelled out in absolute commands: the start check tells lab code by its strings */
const FILE_ICON =
  "url(\"data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg' viewBox='0 0 24 24' fill='none' stroke='black' stroke-width='2' stroke-linecap='round' stroke-linejoin='round'%3E%3Cpath d='M15 2H6A2 2 0 0 0 4 4V20A2 2 0 0 0 6 22H18A2 2 0 0 0 20 20V7L15 2Z'/%3E%3Cpath d='M14 2V6A2 2 0 0 0 16 8H20'/%3E%3C/svg%3E\")";

/** A small flag (our own shape: the start check tells lab code by its strings), drawn as a mask in the priority's colour */
const FLAG =
  "url(\"data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg' viewBox='0 0 24 24' fill='none' stroke='black' stroke-width='2.4' stroke-linecap='round' stroke-linejoin='round'%3E%3Cpath d='M5.5 21.5V3.5h12l-2.6 4.5 2.6 4.5h-12'/%3E%3C/svg%3E\")";

/** Priority colours (3 is the highest, red, as priority.ts has them) */
export function priorityColours(tone: string): Record<1 | 2 | 3, string> {
  const red = 'var(--color-red-500, oklch(63.7% 0.237 25.331))';
  const amber = 'var(--color-amber-500, oklch(76.9% 0.188 70.08))';
  const blue = 'var(--color-blue-500, oklch(62.3% 0.214 259.815))';
  if (tone === 'soft')
    return {
      3: `color-mix(in oklab, ${red} 70%, var(--muted-foreground))`,
      2: `color-mix(in oklab, ${amber} 70%, var(--muted-foreground))`,
      1: `color-mix(in oklab, ${blue} 55%, var(--muted-foreground))`,
    };
  if (tone === 'red')
    return {
      3: red,
      2: `color-mix(in oklab, ${red} 55%, var(--background))`,
      1: `color-mix(in oklab, ${red} 28%, var(--background))`,
    };
  if (tone === 'grey') return { 3: ink(80), 2: ink(55), 1: ink(35) };
  return { 3: red, 2: amber, 1: blue };
}

export const FONTS: Record<string, { family: string; face?: string; features?: string }> = {
  'inter-alt': { family: '', features: "'cv11' 1, 'ss01' 1" },
  system: { family: `system-ui, -apple-system, 'Segoe UI', Roboto, sans-serif` },
  geist: { family: `'Lab Geist', system-ui, sans-serif`, face: 'geist-latin-wght-normal.woff2' },
  source: {
    family: `'Lab Source Sans', system-ui, sans-serif`,
    face: 'source-sans-3-latin-wght-normal.woff2',
  },
};

/** The CSS a look writes over the app (only what it tunes) */
export function lookCss(input: Look, d: Device, fontBase = '/lab-fonts/'): string {
  const look = tidy(input, d);
  const has = (k: Key) => look[k] !== undefined;
  const v = <T extends Value>(k: Key) => valueOf(look, k, d) as T;
  const out: string[] = [];
  const rule = (sel: string, decls: (string | false | undefined)[]) => {
    const kept = decls.filter((x): x is string => !!x).map((x) => `${x} !important`);
    if (kept.length) out.push(`${sel} {\n  ${kept.join(';\n  ')};\n}`);
  };
  const hide = (sel: string) => rule(sel, ['display: none']);

  // Font
  if (has('font')) {
    const f = FONTS[v<string>('font')];
    if (f?.face)
      out.push(
        `@font-face { font-family: '${f.family.split("'")[1]}'; src: url('${fontBase}${f.face}') format('woff2'); font-weight: 100 900; font-display: swap; }`,
      );
    const sel = `${ON}, ${ON} body, ${ON} .font-sans, ${ON} input, ${ON} textarea, ${ON} button`;
    rule(sel, [
      f?.family && `font-family: ${f.family}`,
      f?.features && `font-feature-settings: ${f.features}`,
    ]);
  }

  // Title
  const lh = Math.round(v<number>('titleSize') * v<number>('titleLine'));
  rule(ON, [
    (has('titleSize') || has('titleLine')) && `--row-title-lh: ${px(lh)}`,
    has('padTop') && `--task-row-pt: ${px(v('padTop'))}`,
    has('padBottom') && `--task-row-pb: ${px(v('padBottom'))}`,
    // For the lines between rows and the bar
    `--ll-padx: ${has('padX') ? px(v('padX')) : '0.5rem'}`,
    `--ll-box: ${has('boxSize') ? px(v('boxSize')) : '1rem'}`,
    `--ll-gap: ${has('gap') ? px(v('gap')) : '0.625rem'}`,
  ]);
  rule(`${ON} [data-title-area]`, [
    has('titleSize') && `font-size: ${px(v('titleSize'))}`,
    has('titleWeight') && `font-weight: ${v<number>('titleWeight')}`,
    has('titleTracking') && `letter-spacing: ${num(v('titleTracking'))}em`,
  ]);
  rule(`${ON} [data-title-area] [data-testid=task-title]:not(.text-muted-foreground)`, [
    has('titleInk') && `color: ${ink(v('titleInk'))}`,
  ]);
  // Details: weight back to normal under a tuned title weight (overdue keeps its medium)
  rule(META, [
    has('titleWeight') && 'font-weight: 400',
    has('titleTracking') && 'letter-spacing: 0',
    has('detailGap') && `column-gap: ${px(v('detailGap'))}`,
  ]);
  if (has('titleGap')) {
    // Beside the title the row has a space before them (--ll-space: its width, ListLookTuner
    // measures it): a margin makes up the rest. In the title's row (side, truncate) a gap; a cut
    // title's details are placed by details-place.ts (`gap`).
    const gap = v<number>('titleGap');
    rule(
      `${ON} [data-details-place]:not([data-details-below]):not([data-details-row]):not([data-details-cut]) > [data-testid=task-meta]`,
      [`margin-left: calc(${px(gap)} - var(--ll-space, 4px))`],
    );
    rule(`${ON} [data-details-row]`, [`column-gap: ${px(gap)}`]);
  }
  rule(`${META}, ${META} *`, [has('metaSize') && `font-size: ${px(v('metaSize'))}`]);
  rule(`${META} .text-muted-foreground, ${META} [data-testid=task-marks]`, [
    has('metaInk') && `color: ${ink(v('metaInk'))}`,
  ]);
  rule(`${META} svg:not([data-slot] svg)`, [
    has('iconSize') && `width: ${px(v('iconSize'))}`,
    has('iconSize') && `height: ${px(v('iconSize'))}`,
  ]);
  // (The uploads' ring keeps its own; the comment mark's unread dot is in its icon)
  rule(`${META} svg:not([data-slot] svg):not([data-testid=progress-ring])`, [
    has('iconInk') && `opacity: ${num(v<number>('iconInk') / 100)}`,
  ]);

  // Checkbox (and a note's mark, which takes the box's size, line, corners and colours)
  const size = v<number>('boxSize');
  const line = v<number>('boxBorder');
  const smooth = v('boxDraw') === 'smooth';
  const radius = v<number>('boxRadius') >= 13 ? size / 2 : v<number>('boxRadius');
  rule(BOX, [
    has('boxSize') && `width: ${px(size)}`,
    has('boxSize') && `height: ${px(size)}`,
    !smooth && has('boxBorder') && `border-width: ${px(line)}`,
    has('boxRadius') &&
      `border-radius: ${v<number>('boxRadius') >= 13 ? '50%' : px(v('boxRadius'))}`,
  ]);
  rule(`${BOX} [data-slot=checkbox-indicator] > svg`, [
    has('boxSize') && `width: ${px(Math.round(size * 0.72))}`,
    has('boxSize') && `height: ${px(Math.round(size * 0.72))}`,
  ]);
  // Smooth: no border (its width snaps to whole device pixels); the line is an inset shadow of
  // the exact width in --ll-ring, which every state below sets instead of a border colour.
  if (smooth) {
    rule(BOX, ['border-width: 0']);
    rule(`${BOX}:not(:focus-visible)`, [
      `box-shadow: inset 0 0 0 ${px(line)} var(--ll-ring, transparent)`,
    ]);
    rule(`${BOX}[data-cancelled]`, [
      '--ll-ring: color-mix(in oklab, var(--muted-foreground) 38%, transparent)',
    ]);
  }
  const edge = (colour: string) => (smooth ? `--ll-ring: ${colour}` : `border-color: ${colour}`);
  const shipsInk = 'color-mix(in oklab, var(--muted-foreground) 47%, transparent)';
  const neutral = has('boxInk') ? ink(v('boxInk')) : smooth ? shipsInk : undefined;
  const prioStyle = v<string>('boxPriority');
  const fill = boxFill(v('boxFill'), v('boxFillAmount'));
  const fillSet = (has('boxFill') || has('boxFillAmount')) && !!fill;
  rule(
    `${BOX}:not([data-checked]):not([data-cancelled])${prioStyle === 'ships' || prioStyle === 'line' || prioStyle === 'tint' ? ':not([data-priority])' : ''}`,
    [!!neutral && edge(neutral), fillSet && `background-color: ${fill}`],
  );
  rule(`${NOTE}:not([data-priority])`, [
    !!neutral && `color: ${neutral}`,
    fillSet && `fill: ${fill}`,
  ]);
  /** How an open box with this priority is drawn: its line and its fill */
  const paint = (col: string): [string, string] => {
    if (prioStyle === 'ships') return [col, `color-mix(in oklab, ${col} 16%, transparent)`];
    if (prioStyle === 'line') return [col, fill ?? 'transparent'];
    if (prioStyle === 'tint')
      return [
        `color-mix(in oklab, ${col} 30%, transparent)`,
        `color-mix(in oklab, ${col} 28%, transparent)`,
      ];
    return [neutral ?? ink(25), fill ?? 'transparent'];
  };
  if (has('boxPriority') || has('priorityTone') || smooth) {
    const c = priorityColours(v('priorityTone'));
    for (const p of [1, 2, 3] as const) {
      const col = c[p];
      const [lineColour, fillColour] = paint(col);
      rule(PRIO(p), [edge(lineColour), `background-color: ${fillColour}`]);
      rule(`${NOTE}[data-priority='${p}']`, [`color: ${lineColour}`, `fill: ${fillColour}`]);
      if (prioStyle === 'dot')
        rule(`${PRIO(p)}::before`, [
          "content: ''",
          'position: absolute',
          'inset: 0',
          'margin: auto',
          'width: 40%',
          'height: 40%',
          'border-radius: 50%',
          `background: ${col}`,
        ]);
      if (prioStyle === 'bar')
        rule(`${PRIO_LI(p)}::before`, [
          "content: ''",
          'position: absolute',
          'left: 0',
          'top: 7px',
          'bottom: 7px',
          'width: 3px',
          'border-radius: 2px',
          'z-index: 1',
          `background: ${col}`,
        ]);
      if (prioStyle === 'flag')
        rule(
          `${ON} [data-testid=task]:has([data-slot=checkbox][data-priority='${p}']:not([data-checked])) [data-title-area] > [data-testid=task-title]::after`,
          [
            "content: ''",
            'display: inline-block',
            'width: 0.8em',
            'height: 0.8em',
            'margin-left: 0.35em',
            'vertical-align: -0.05em',
            `background: ${col}`,
            `mask: ${FLAG} center / contain no-repeat`,
          ],
        );
    }
  }
  if (has('boxSize') || has('boxBorder') || has('boxRadius')) {
    // The note's page: its outline as thick as the box's line, on the box's edge, with its corners
    rule(NOTE, [`width: ${px(size)}`, `height: ${px(size)}`]);
    const d = notePath(size, line, radius);
    rule(`${NOTE} mask:first-of-type path`, [
      `d: path('${d.outline}')`,
      `stroke-width: ${px(line)}`,
    ]);
    rule(`${NOTE} mask:last-of-type path:nth-child(1)`, [
      `d: path('${d.outline}')`,
      `stroke-width: ${px(line)}`,
    ]);
    rule(`${NOTE} mask:last-of-type path:nth-child(2)`, [
      `d: path('${d.fold}')`,
      `stroke-width: ${px(line * 0.75)}`,
    ]);
    rule(`${NOTE} mask:last-of-type path:nth-child(3)`, [`stroke-width: ${px(line * 0.75)}`]);
  }
  const done = v<string>('boxDone');
  if (done === 'accent')
    rule(`${BOX}[data-checked]`, [
      'background-color: var(--primary)',
      edge('var(--primary)'),
      'color: var(--primary-foreground)',
    ]);
  if (done === 'line')
    rule(`${BOX}[data-checked]`, [
      'background-color: transparent',
      edge(ink(25)),
      `color: ${ink(45)}`,
    ]);

  // Rows
  rule(ROW, [
    has('padX') && `padding-inline: ${px(v('padX'))}`,
    has('gap') && `column-gap: ${px(v('gap'))}`,
  ]);
  const divider = v<string>('divider');
  if (divider !== 'none') {
    rule(`${ON} [data-testid=task]:not([data-board-card]) > div:not([data-testid])::before`, [
      "content: ''",
      'position: absolute',
      'pointer-events: none',
      'bottom: 0',
      'right: 0',
      'height: 1px',
      'left: ' +
        (divider === 'inset' ? 'calc(var(--ll-padx) + var(--ll-box) + var(--ll-gap))' : '0'),
      'background: color-mix(in oklab, var(--foreground) 9%, transparent)',
    ]);
    // (Not under a section's last row: the next heading or the add row follows)
    hide(
      `${ON} [data-testid=task]:not([data-board-card]):last-child > div:not([data-testid])::before`,
    );
  }
  const hover = v<string>('hover');
  if (hover !== 'ships')
    rule(`${ON} [data-testid=task]:not([data-selected]):hover > div:not([data-testid])`, [
      `background-color: ${hover === 'none' ? 'transparent' : 'color-mix(in oklab, var(--accent) 35%, transparent)'}`,
    ]);

  // Which details
  if (v('showDate') === false) hide(`${META} [data-testid=due]`);
  if (v('showDeadline') === false) hide(`${META} [data-testid=deadline]`);
  if (v('showDate') === false || v('showDeadline') === false)
    hide(`${META} [data-testid=due] + [aria-hidden=true]`);
  if (v('showProgress') === false)
    hide(`${META} [data-testid=subtask-count], ${META} [data-testid=checklist-count]`);
  if (v('showTags') === false) hide(`${META} > span:has(> [data-testid=task-tag])`);
  if (v('showPeople') === false) hide(`${META} [data-testid=task-assignee]`);
  if (v('showComments') === false) hide(`${META} [data-testid=comment-count]`);
  if (v('showFiles') === false) hide(`${META} [data-testid=attachment-count]`);
  if (v('fileIcon') === 'file') {
    // The paperclip's own box, drawn as a file through a mask in its colour
    hide(`${META} [data-testid=attachment-count] > svg.lucide-paperclip > *`);
    rule(`${META} [data-testid=attachment-count] > svg.lucide-paperclip`, [
      'background: currentColor',
      `mask: ${FILE_ICON} center / contain no-repeat`,
    ]);
  }
  if (v('showNotes') === false) hide(`${META} [data-testid=notes-mark]`);
  if (v('showComments') === false && v('showFiles') === false && v('showNotes') === false)
    hide(`${META} [data-testid=task-marks]`);
  if (v('showFilterBar') === false) hide(`${ON} [data-testid=tag-filter]`);
  if (v('showAddRow') === false) hide(`${ON} [data-testid=add-row]`);

  // How details look
  if (v('iconDate') === false) hide(`${META} [data-testid=due] svg.lucide-calendar-days`);
  if (v('iconRepeat') === false) hide(`${META} [data-testid=due] svg.lucide-repeat`);
  if (v('iconBell') === false) hide(`${META} svg.lucide-bell`);
  if (v('iconFlag') === false) hide(`${META} [data-testid=deadline] svg.lucide-hourglass`);
  if (v('iconProgress') === false)
    hide(`${META} [data-testid=subtask-count] svg, ${META} [data-testid=checklist-count] svg`);
  if (v('progressRing') === 'grey')
    rule(`${ON} [data-testid=progress-ring] circle:last-child`, ['stroke: currentColor']);
  const dates = v<string>('dateColour');
  if (dates !== 'ships')
    rule(
      `${META} [data-testid=due].text-blue-600${dates === 'none' ? `, ${META} .text-destructive` : ''}`,
      [
        `color: ${has('metaInk') ? ink(v('metaInk')) : 'var(--muted-foreground)'}`,
        'font-weight: 400',
      ],
    );
  // (Only an icon: the tag's own icon, whatever the tags' style)
  const tags = v('tagLimit') === 'icon' ? 'ships' : v<string>('tagStyle');
  if (tags === 'plain' || tags === 'hash') hide(`${TAG} > svg`);
  if (tags === 'hash') rule(`${TAG} > span::before`, ["content: '#'", 'opacity: 0.6']);
  if (tags === 'dot' || tags === 'pill')
    rule(`${TAG} > svg`, [
      `width: ${px(v('tagDot'))}`,
      `height: ${px(v('tagDot'))}`,
      'border-radius: 50%',
      'background: currentColor',
      'margin-right: 0.25em',
      'stroke: none',
    ]);
  if (tags === 'dot' || tags === 'pill') hide(`${TAG} > svg > *`);
  if (tags === 'pill')
    rule(TAG, [
      'background: color-mix(in oklab, var(--foreground) 6.5%, transparent)',
      'padding: 0 0.55em',
      'border-radius: 999px',
      'line-height: 1.55',
    ]);
  if (v('tagColour') === false) rule(`${TAG} > svg`, ['color: inherit', 'opacity: 0.7']);
  const limit = v<string>('tagLimit');
  if (limit === '1') {
    hide(`${TAG} ~ [data-testid=task-tag], ${META} [data-testid=task-tags-more]`);
    rule(`${META} [data-ll-more]::after`, [
      'content: attr(data-ll-more)',
      'font-variant-numeric: tabular-nums',
      'line-height: 1.34',
      `font-size: ${has('metaSize') ? px(v('metaSize')) : '0.75rem'}`,
      `color: ${has('metaInk') ? ink(v('metaInk')) : 'var(--muted-foreground)'}`,
    ]);
  }
  if (limit === 'icon') {
    // Any tags: the first tag's icon alone, in the details' grey
    hide(`${TAG} ~ [data-testid=task-tag], ${META} [data-testid=task-tags-more], ${TAG} > span`);
    rule(`${TAG} > svg`, [
      'color: inherit',
      `opacity: ${has('iconInk') ? num(v<number>('iconInk') / 100) : 0.7}`,
    ]);
  }
  if (limit === 'count') {
    hide(`${TAG}, ${META} [data-testid=task-tags-more]`);
    rule(`${META} [data-ll-count]::after`, [
      'content: attr(data-ll-count)',
      'line-height: 1.34',
      `font-size: ${has('metaSize') ? px(v('metaSize')) : '0.75rem'}`,
      `color: ${has('metaInk') ? ink(v('metaInk')) : 'var(--muted-foreground)'}`,
    ]);
  }
  rule(`${META} [data-testid=task-assignee] [data-slot=avatar]`, [
    has('avatarSize') && `width: ${px(v('avatarSize'))}`,
    has('avatarSize') && `height: ${px(v('avatarSize'))}`,
    has('avatarSize') && `font-size: ${px(Math.max(7, v<number>('avatarSize') * 0.5))}`,
    v('avatarGrey') === 'grey' && 'filter: grayscale(1) contrast(1.15)',
  ]);
  if (v('avatarGrey') !== 'ships') hide(`${META} [data-testid=task-assignee]::after`);

  // Headings
  rule(`${ON} [data-section-label]`, [
    has('sectionSize') && `font-size: ${px(v('sectionSize'))}`,
    has('sectionWeight') && `font-weight: ${v<number>('sectionWeight')}`,
    v('sectionCase') === 'upper' && 'text-transform: uppercase',
    v('sectionCase') === 'upper' && 'letter-spacing: 0.06em',
  ]);
  const sc = v<string>('sectionColour');
  if (sc !== 'ships')
    rule(`${ON} [data-section-toggle]`, [
      `color: ${sc === 'text' ? 'var(--foreground)' : ink(62)}`,
    ]);
  if (v('sectionCount') === false) hide(`${ON} [data-testid=section-count]`);
  rule(`${ON} [data-section-heading]`, [has('sectionGap') && `margin-top: ${px(v('sectionGap'))}`]);
  if (v('sectionRule') === 'line')
    // (A background line, not ::after: the glass removes sticky headings' ::after)
    rule(`${ON} [data-section-heading]`, [
      'padding-bottom: 0.35rem',
      'margin-bottom: 0.25rem',
      'background-image: linear-gradient(color-mix(in oklab, var(--foreground) 12%, transparent), color-mix(in oklab, var(--foreground) 12%, transparent))',
      'background-size: calc(100% - 0.5rem - 6px) 1px',
      'background-position: 0.5rem 100%',
      'background-repeat: no-repeat',
    ]);
  if (v('sectionRule') === 'inline') {
    // The name's own row lines its parts up on their baseline: an empty box there sits with its
    // bottom on it. Lists: the toggle (name + count) takes the row, so ⋯ and + move to its end.
    const line = [
      "content: ''",
      'flex: 1 1 0',
      'min-width: 1.5rem',
      'height: 1px',
      'align-self: baseline',
      'margin-left: 0.5rem',
      'margin-right: 0.25rem',
      'background: color-mix(in oklab, var(--foreground) 14%, transparent)',
    ];
    rule(`${ON} [data-section-heading] > h2:has(> [data-section-toggle])`, ['flex: 1 1 0']);
    rule(`${ON} [data-section-heading] > h2 > [data-section-toggle]`, ['flex: 1 1 0']);
    // (The row's empty spacer after ⋯ and + would take half the room)
    rule(`${ON} [data-section-heading] > span.flex-1:empty`, ['display: none']);
    rule(`${ON} [data-section-heading] > h2 > [data-section-toggle]::after`, line);
    rule(`${ON} [data-section-heading] > h2:not(:has(> [data-section-toggle]))::after`, line);
  }
  // Open task: one text size for its description, comments (read, edited, written) and
  // checklist items, as the app has them; line height and paragraphs for the two text blocks,
  // the gap under the title for the description only.
  const IN_TASK = `${ON} :is([data-testid=task-detail], [data-testid=warm-detail], [data-testid=comments], [data-testid=comment-bar])`;
  const TEXT = `${IN_TASK} .markdown-editor .tiptap`;
  const DESC = `${ON} :is([data-testid=task-detail], [data-testid=warm-detail]) .markdown-editor:not(:is([data-testid=comments], [data-testid=comment-bar]) *)`;
  const CHECK = `${ON} [data-testid=checklist] textarea`;
  rule(`${TEXT}, ${CHECK}`, [
    has('descSize') && `font-size: ${px(v('descSize'))}`,
    has('descWeight') && `font-weight: ${v<number>('descWeight')}`,
    has('descInk') && `color: ${ink(v('descInk'))}`,
  ]);
  // (The comment box on phones: 16 px at least, or iPhones zoom in when it's focused)
  rule(`${IN_TASK} .markdown-editor.comment-field-touch .tiptap`, [
    has('descSize') && `font-size: max(${px(v('descSize'))}, 16px)`,
  ]);
  rule(TEXT, [has('descLine') && `line-height: ${num(v('descLine'))}`]);
  rule(`${TEXT} > :not(:first-child)`, [has('descPara') && `margin-top: ${num(v('descPara'))}em`]);
  rule(DESC, [has('descGap') && `margin-top: ${px(v('descGap'))}`]);

  rule(`${ON} [data-page-title]`, [
    has('listTitleSize') && `font-size: ${px(v('listTitleSize'))}`,
    has('listTitleWeight') && `font-weight: ${v<number>('listTitleWeight')}`,
  ]);

  // Colour
  const surface = v<string>('surface');
  const LIGHT = {
    white: 'oklch(1 0 0)',
    paper: 'oklch(0.985 0.012 85)',
    cool: 'oklch(0.982 0.004 250)',
  };
  const DARK = {
    white: 'oklch(0.2 0 0)',
    paper: 'oklch(0.215 0.01 70)',
    cool: 'oklch(0.215 0.012 255)',
  };
  if (surface !== 'ships') {
    rule(`${ON}:not(.dark)`, [`--background: ${LIGHT[surface as keyof typeof LIGHT]}`]);
    rule(`${ON}.dark`, [`--background: ${DARK[surface as keyof typeof DARK]}`]);
  }

  return out.join('\n');
}

/** Labels with their values, for what the user copies */
export function show(k: Key, value: Value): string {
  const knob: Knob = KNOBS[k];
  if (knob.kind === 'switch') return value ? 'on' : 'off';
  if (knob.kind === 'choice') return knob.options.find(([o]) => o === value)?.[1] ?? String(value);
  if (knob.unit === '×') return `×${num(value as number)}`;
  if (knob.unit === '%') return `${num(value as number)} %`;
  if (knob.unit === 'em') return `${num(value as number)} em`;
  if (knob.unit === 'px') return `${num(value as number)} px`;
  return num(value as number);
}

/** What's tuned, as plain lines */
export function summary(look: Look, d: Device): string {
  const t = tidy(look, d);
  const keys = KEYS.filter((k) => t[k] !== undefined);
  if (!keys.length) return 'Nothing tuned: the app as it ships.';
  return keys
    .map((k) => `${KNOBS[k].label}: ${show(k, shipsOf(k, d))} → ${show(k, t[k]!)}`)
    .join('\n');
}

/** Looks someone saved: theirs, or from a preset */
export interface Saved {
  name: string;
  look: Look;
  /** When saved (ISO) */
  at?: string;
}

/** Reads a look from JSON (a saved one, or pasted): only known keys, values of the right kind */
export function parseLook(raw: unknown): Look {
  const out: Look = {};
  if (!raw || typeof raw !== 'object') return out;
  for (const k of KEYS) {
    const v = (raw as Record<string, unknown>)[k];
    const knob: Knob = KNOBS[k];
    if (knob.kind === 'range' && typeof v === 'number' && Number.isFinite(v)) out[k] = v;
    if (knob.kind === 'switch' && typeof v === 'boolean') out[k] = v;
    if (knob.kind === 'choice' && typeof v === 'string' && knob.options.some(([o]) => o === v))
      out[k] = v;
  }
  return out;
}

export function parseSaved(raw: unknown): Saved[] {
  if (!Array.isArray(raw)) return [];
  return raw.flatMap((s) =>
    s && typeof s === 'object' && typeof (s as Saved).name === 'string'
      ? [
          {
            name: (s as Saved).name.slice(0, 60),
            look: parseLook((s as Saved).look),
            ...(typeof (s as Saved).at === 'string' ? { at: (s as Saved).at } : {}),
          },
        ]
      : [],
  );
}

export const FLAG_KEY = 'ensydo:list-look';
const LOOK_KEY = 'ensydo:list-look-values';
const SAVED_KEY = 'ensydo:list-look-saved';

/** This browser's own storage, on the demo stage too (its localStorage is in memory) */
const kept = (): Storage => (typeof window !== 'undefined' && window.deviceStorage) || localStorage;

export function loadLook(storage: Pick<Storage, 'getItem'> = kept()): Look {
  try {
    return parseLook(JSON.parse(storage.getItem(LOOK_KEY) ?? 'null'));
  } catch {
    return {};
  }
}
export function saveLook(look: Look, storage: Pick<Storage, 'setItem'> = kept()) {
  try {
    storage.setItem(LOOK_KEY, JSON.stringify(look));
  } catch {
    // (No storage: the look lasts as long as the page)
  }
}
export function loadSaved(storage: Pick<Storage, 'getItem'> = kept()): Saved[] {
  try {
    return parseSaved(JSON.parse(storage.getItem(SAVED_KEY) ?? 'null'));
  } catch {
    return [];
  }
}
export function storeSaved(saved: Saved[], storage: Pick<Storage, 'setItem'> = kept()) {
  try {
    storage.setItem(SAVED_KEY, JSON.stringify(saved));
  } catch {
    // (No storage)
  }
}

/** The demo: the real app on one busy, shared list (scenarios.ts BUSY_LISTS) */
export const DEMO_SCENARIO = 'busy-list';

/** A starting point: a calmer look, as a set of knobs */
export interface Preset {
  id: string;
  name: string;
  /** One line: what it does */
  desc: string;
  /** Why it's calmer */
  why?: string;
  look: Look;
}

export const PRESETS: Preset[] = [
  {
    id: 'yours-2',
    name: 'Yours: New look 2',
    desc: 'Your second look, to tune further.',
    why: 'A thin smooth box line with no fill, priority as a coloured line, one grey tag icon instead of the tags, a file for attachments, a grey checklist ring and grey avatars, larger section names with a hairline after them.',
    look: {
      boxBorder: 1.5,
      boxInk: 30,
      boxPriority: 'line',
      boxFill: 'none',
      boxDraw: 'smooth',
      fileIcon: 'file',
      detailGap: 10,
      progressRing: 'grey',
      tagStyle: 'pill',
      tagDot: 6,
      tagLimit: 'icon',
      avatarGrey: 'grey',
      sectionSize: 18,
      sectionRule: 'inline',
    },
  },
  {
    id: 'yours-1',
    name: 'Yours: New look 1',
    desc: 'Your own look, to tune further.',
    why: 'A smaller box with a thinner, smooth, stronger line and no fill, priority as a coloured line, details always on their own line with a little more room, tags as small dots, grey avatars, larger section names with a hairline after them.',
    look: {
      boxSize: 16,
      boxBorder: 1.5,
      boxInk: 40,
      boxPriority: 'line',
      boxFill: 'none',
      boxDraw: 'smooth',
      placing: 'under',
      detailGap: 10,
      tagStyle: 'dot',
      tagDot: 6,
      avatarGrey: 'grey',
      sectionSize: 18,
      sectionRule: 'inline',
    },
  },
  {
    id: 'quieter',
    name: 'Quieter',
    desc: 'The same rows with less ink: icons only where a word can’t say it.',
    why: 'No calendar icon, tags as small dots (one, then +N), only missed dates in red, no marks for notes and files, grey avatars, priority as a coloured line without the fill.',
    look: {
      metaInk: 45,
      iconDate: false,
      tagStyle: 'dot',
      tagLimit: '1',
      dateColour: 'missed',
      showNotes: false,
      showFiles: false,
      avatarGrey: 'grey',
      avatarSize: 14,
      boxBorder: 1.5,
      boxInk: 30,
      boxPriority: 'line',
    },
  },
  {
    id: 'two-lines',
    name: 'Two lines',
    desc: 'Every row the same shape: the title, then its details on a line of their own.',
    why: 'Titles start and end in one column, details always sit under them in small grey text, round checkboxes, a little more air, small-caps section headings with a hairline. Nothing jumps between beside and below.',
    look: {
      placing: 'under',
      titleSize: 15,
      padTop: 4,
      padBottom: 3,
      boxSize: 18,
      boxRadius: 13,
      boxBorder: 1.5,
      boxInk: 30,
      boxPriority: 'line',
      priorityTone: 'soft',
      metaSize: 12,
      metaInk: 48,
      iconDate: false,
      iconBell: false,
      tagStyle: 'hash',
      tagColour: false,
      tagLimit: '1',
      dateColour: 'missed',
      showNotes: false,
      showFiles: false,
      avatarGrey: 'grey',
      avatarSize: 14,
      sectionCase: 'upper',
      sectionSize: 12,
      sectionColour: 'muted',
      sectionRule: 'line',
      sectionCount: false,
      showAddRow: false,
    },
  },
  {
    id: 'right-edge',
    name: 'Right edge',
    desc: 'Titles on the left, details lined up at the right edge, a hairline between rows.',
    why: 'The eye reads titles down one edge and dates down the other, like a table. Tags as small grey dots, priority as the box’s coloured line. On phones the details go under the title (no room at the right).',
    look: {
      placing: 'side',
      placingPhone: 'under',
      metaInk: 48,
      iconDate: false,
      iconBell: false,
      tagStyle: 'dot',
      tagColour: false,
      tagLimit: '1',
      dateColour: 'missed',
      showNotes: false,
      showFiles: false,
      avatarGrey: 'grey',
      avatarSize: 15,
      divider: 'inset',
      hover: 'faint',
      padTop: 5,
      padBottom: 5,
      boxPriority: 'line',
      boxBorder: 1.5,
      boxInk: 30,
    },
  },
  {
    id: 'essentials',
    name: 'Essentials',
    desc: 'Only what decides what to do next: dates, deadlines, progress and new comments.',
    why: 'Tags, people and most marks stay in the task (the filter bar still finds them; the comment mark stays for its unread dot); priority is a thin bar at the row’s edge; no “Add a task” rows between sections.',
    look: {
      showTags: false,
      showPeople: false,
      placing: 'below',
      sectionGap: 28,
      showFiles: false,
      showNotes: false,
      dateColour: 'missed',
      iconDate: false,
      iconBell: false,
      boxPriority: 'bar',
      boxInk: 30,
      boxBorder: 1.5,
      titleSize: 15,
      titleLine: 1.45,
      metaInk: 50,
      showAddRow: false,
      sectionCount: false,
    },
  },
  {
    id: 'shared',
    name: 'Essentials + people',
    desc: 'Essentials for shared lists: who it’s assigned to and reminders stay.',
    why: 'Dates, deadlines and progress, plus a small grey avatar, the reminder bell and the comment mark; tags, files and notes stay in the task. Priority as the box’s line.',
    look: {
      showTags: false,
      showFiles: false,
      showNotes: false,
      avatarGrey: 'grey',
      avatarSize: 15,
      iconDate: false,
      dateColour: 'missed',
      boxPriority: 'line',
      priorityTone: 'soft',
      boxBorder: 1.5,
      boxInk: 30,
      metaInk: 50,
      titleSize: 15,
      placing: 'below',
      showAddRow: false,
      sectionCount: false,
      sectionGap: 28,
    },
  },
  {
    id: 'ledger',
    name: 'Ledger (Geist)',
    desc: 'Dense and orderly, in another typeface: Geist, hairlines, small-caps sections.',
    why: 'For long lists: tighter rows separated by hairlines instead of air, details at the right, one grey for everything but a missed date.',
    look: {
      font: 'geist',
      titleSize: 14,
      titleWeight: 430,
      padTop: 4,
      padBottom: 4,
      divider: 'inset',
      placing: 'side',
      placingPhone: 'under',
      metaSize: 12,
      metaInk: 50,
      iconDate: false,
      iconBell: false,
      tagStyle: 'hash',
      tagColour: false,
      tagLimit: '1',
      dateColour: 'missed',
      showNotes: false,
      showFiles: false,
      avatarGrey: 'grey',
      avatarSize: 14,
      boxPriority: 'line',
      priorityTone: 'soft',
      boxRadius: 5,
      boxBorder: 1.5,
      boxInk: 32,
      sectionCase: 'upper',
      sectionSize: 11.5,
      sectionColour: 'muted',
      sectionRule: 'line',
      showAddRow: false,
    },
  },
];
