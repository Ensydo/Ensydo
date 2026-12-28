/**
 * The text tuner (/dev/type-tune): font sizes, weights, line heights and row spacing of the real
 * app as numbers the user tunes live, apart for desktop (from 768 px) and phones, like the app's
 * own sizes. A value left alone (null) writes nothing, so an untouched tuner changes nothing; a
 * tuned one is written in px over the app's own rules while <html data-tune-type> is on (the
 * tuner's "as it ships" switch takes that attribute off to compare).
 */

export type Device = 'desktop' | 'phone';
export type Font = 'inter' | 'system';
/** A checklist line's box: the task row's rounded square (ships) or round (as it was) */
export type CheckShape = 'round' | 'row';

export interface DeviceTune {
  /** The root size every rem follows (menus, buttons, spacing): the Text size setting's px */
  root: number | null;
  listTitle: number | null;
  listTitleWeight: number | null;
  section: number | null;
  sectionWeight: number | null;
  /** Space above a section's heading */
  sectionGap: number | null;
  row: number | null;
  /** A row title's line height as a multiple of its size */
  rowLine: number | null;
  /** Space above each row (layout.css --task-row-pt) */
  rowPadTop: number | null;
  /** Space below each row (--task-row-pb) */
  rowPadBottom: number | null;
  /** A row's dates, tags, counts and description line */
  meta: number | null;
  detailTitle: number | null;
  detailTitleWeight: number | null;
  detailTitleLine: number | null;
  /** Descriptions, notes and comments */
  body: number | null;
  bodyLine: number | null;
  /** A checklist line's text (and the add field's) */
  checkText: number | null;
  /** A checklist line's box (and the add field's +) */
  checkBox: number | null;
  /** A checklist line's height (its least: a wrapping line grows) */
  checkRow: number | null;
  /** Desktop: how far a card opened in a list reaches past its row's sides, padded as much,
   *  so what's in it stays put */
  cardBleed: number | null;
  sidebar: number | null;
  /** The section names beside a list (desktop) */
  outline: number | null;
}

export interface Tune {
  font: Font;
  checkShape: CheckShape;
  desktop: DeviceTune;
  phone: DeviceTune;
}

export type Field = keyof DeviceTune;

/** Every value set: what ships, or what's in effect */
export type Values = Record<Field, number>;

export const FIELDS: Field[] = [
  'root',
  'listTitle',
  'listTitleWeight',
  'section',
  'sectionWeight',
  'sectionGap',
  'row',
  'rowLine',
  'rowPadTop',
  'rowPadBottom',
  'meta',
  'detailTitle',
  'detailTitleWeight',
  'detailTitleLine',
  'body',
  'bodyLine',
  'checkText',
  'checkBox',
  'checkRow',
  'cardBleed',
  'sidebar',
  'outline',
];

export function blank(): DeviceTune {
  return Object.fromEntries(FIELDS.map((f) => [f, null])) as unknown as DeviceTune;
}

export function defaults(): Tune {
  return { font: 'inter', checkShape: 'row', desktop: blank(), phone: blank() };
}

/** What the app's settings (Text size, Density) pick on <html> */
export interface Settings {
  text?: string;
  density?: string;
}

/** The root size the Text size setting gives (layout.css; the same on both devices) */
export function shippedRoot(_device: Device, s: Settings = {}): number {
  const steps: Record<string, number> = { xsmall: 14, small: 15, large: 17, xlarge: 18 };
  return steps[s.text ?? ''] ?? 16;
}

const round = (n: number) => Math.round(n);

/** What the app ships, at a given root size: px, weights and line heights as multiples */
export function shipped(device: Device, root: number, s: Settings = {}): Values {
  const desk = device === 'desktop';
  const rem = (n: number) => n * root;
  // layout.css: --task-row-pt/-pb per density; desktop's normal one splits 0.15rem into whole px,
  // the extra one above (3 + 2 at 17 px)
  const even = (n: number) => [round(rem(n)), round(rem(n))];
  const [top, bottom] = desk
    ? s.density === 'compact'
      ? [0, 0]
      : s.density === 'roomy'
        ? even(0.375)
        : [Math.ceil(rem(0.15)), Math.floor(rem(0.15))]
    : s.density === 'compact'
      ? even(0.125)
      : s.density === 'roomy'
        ? even(0.625)
        : even(0.4375);
  return {
    root,
    listTitle: rem(1.5),
    listTitleWeight: 700,
    section: rem(1.1875),
    sectionWeight: 650,
    // SectionHeader: a list's sections (desktops: under their Add a task row)
    sectionGap: desk ? rem(0.625) : rem(2),
    row: desk ? rem(0.875) : rem(1),
    rowLine: 1.4,
    rowPadTop: top!,
    rowPadBottom: bottom!,
    meta: rem(0.75),
    // task-title.ts openTitle: desktops 1.125rem on a 1.4× line, phones 1.03125rem on 1.5556×
    detailTitle: desk ? rem(1.125) : rem(1.03125),
    detailTitleWeight: 600,
    detailTitleLine: desk ? 1.4 : 1.5556,
    // layout.css .markdown-editor .tiptap
    body: rem(0.9375),
    bodyLine: 1.5,
    // ChecklistRow, ChecklistField: the description's (0.9375rem: 15 px), the box
    // 1rem / 1.1875rem, the line min-h-8 / 2.25rem
    checkText: rem(0.9375),
    checkBox: desk ? rem(1) : rem(1.1875),
    checkRow: desk ? rem(2) : rem(2.25),
    // FloatTaskCard's bleed
    cardBleed: desk ? 4 : 0,
    sidebar: desk ? rem(0.875) : rem(0.9375),
    outline: 13,
  };
}

/** The value in effect: tuned, or shipped at the tuned root */
export function effective(d: DeviceTune, device: Device, s: Settings = {}): Values {
  const root = d.root ?? shippedRoot(device, s);
  const base = shipped(device, root, s);
  const out = { ...base };
  for (const f of FIELDS) if (d[f] !== null) out[f] = d[f]!;
  return out;
}

/** A number as CSS writes it: no float noise, no trailing zeros */
export function num(n: number): string {
  return String(Math.round(n * 100) / 100);
}
const px = (n: number) => `${num(n)}px`;

const ON = 'html[data-tune-type]';

/** The CSS for one device: only what was tuned */
export function deviceCss(d: DeviceTune, device: Device, s: Settings = {}): string {
  const e = effective(d, device, s);
  const rules: [string, string[]][] = [];
  const rule = (sel: string, decls: (string | false)[]) => {
    const kept = decls.filter((x): x is string => !!x).map((x) => `${x} !important`);
    if (kept.length) rules.push([sel, kept]);
  };
  const t = (f: Field) => d[f] !== null;

  rule(ON, [
    t('root') && `font-size: ${px(e.root)}`,
    // A row's line follows its size and line height; --row-line (layout.css) follows it
    (t('row') || t('rowLine')) && `--row-title-lh: ${px(round(e.row * e.rowLine))}`,
    t('rowPadTop') && `--task-row-pt: ${px(e.rowPadTop)}`,
    t('rowPadBottom') && `--task-row-pb: ${px(e.rowPadBottom)}`,
    // FloatTaskCard reads it as it opens (desktops, in a list)
    device === 'desktop' && t('cardBleed') && `--float-bleed: ${px(e.cardBleed)}`,
  ]);
  rule(`${ON} [data-page-title]`, [
    t('listTitle') && `font-size: ${px(e.listTitle)}`,
    t('listTitleWeight') && `font-weight: ${e.listTitleWeight}`,
  ]);
  rule(`${ON} [data-section-label]`, [
    t('section') && `font-size: ${px(e.section)}`,
    t('sectionWeight') && `font-weight: ${e.sectionWeight}`,
  ]);
  rule(`${ON} [data-section-heading]:has([data-section-toggle])`, [
    t('sectionGap') && `margin-top: ${px(e.sectionGap)}`,
  ]);
  rule(`${ON} [data-title-area]`, [t('row') && `font-size: ${px(e.row)}`]);
  rule(
    `${ON} [data-testid='task-meta'], ${ON} [data-testid='task-meta'] *, ${ON} [data-testid='task-description']`,
    [t('meta') && `font-size: ${px(e.meta)}`],
  );
  // The open task's checkbox and checklist ring sit on a line as high as the title's
  rule(`${ON} [data-detail-title-line]`, [
    t('detailTitle') && `font-size: ${px(e.detailTitle)}`,
    (t('detailTitle') || t('detailTitleLine')) &&
      `line-height: ${px(round(e.detailTitle * e.detailTitleLine))}`,
  ]);
  rule(`${ON} [data-detail-title]`, [
    t('detailTitle') && `font-size: ${px(e.detailTitle)}`,
    t('detailTitleWeight') && `font-weight: ${e.detailTitleWeight}`,
    (t('detailTitle') || t('detailTitleLine')) &&
      `line-height: ${px(round(e.detailTitle * e.detailTitleLine))}`,
  ]);
  rule(`${ON} .markdown-editor .tiptap`, [
    t('body') && `font-size: ${px(e.body)}`,
    t('bodyLine') && `line-height: ${num(e.bodyLine)}`,
  ]);
  const lines = `${ON} [data-testid='checklist-item'] :is(input, textarea), ${ON} [data-testid='checklist-add']`;
  // The lines are textareas at the row's top, their one line centred by padding, the box by its
  // margin (ChecklistRow): both follow what's tuned
  const check = t('checkText') || t('checkBox') || t('checkRow');
  rule(lines, [
    t('checkText') && `font-size: ${px(e.checkText)}`,
    check && `padding-block: ${px((e.checkRow - 1.2 * e.checkText) / 2)}`,
  ]);
  rule(
    `${ON} [data-testid='checklist-item'] [role='checkbox'], ${ON} [data-testid='checklist'] form > svg`,
    [
      t('checkBox') && `width: ${px(e.checkBox)}`,
      t('checkBox') && `height: ${px(e.checkBox)}`,
      check && `margin-top: ${px((e.checkRow - e.checkBox) / 2)}`,
    ],
  );
  rule(
    `${ON} [data-testid='checklist-item'] > div:not([data-testid]), ${ON} [data-testid='checklist'] form`,
    [t('checkRow') && `min-height: ${px(e.checkRow)}`],
  );
  rule(`${ON} [data-slot='sidebar-menu-button']`, [t('sidebar') && `font-size: ${px(e.sidebar)}`]);
  rule(`${ON} [data-testid='section-outline'] span.truncate`, [
    t('outline') && `font-size: ${px(e.outline)}`,
  ]);

  if (!rules.length) return '';
  const body = rules.map(([sel, decls]) => `  ${sel} {\n    ${decls.join(';\n    ')};\n  }`);
  const media = device === 'desktop' ? '(min-width: 768px)' : '(max-width: 767.98px)';
  return `@media ${media} {\n${body.join('\n')}\n}`;
}

export const SYSTEM_FONT = `system-ui, -apple-system, 'Segoe UI', Roboto, sans-serif`;

export function overrideCss(t: Tune, s: Settings = {}): string {
  const parts: string[] = [];
  if (t.checkShape === 'round')
    parts.push(
      `${ON} [data-testid='checklist-item'] [role='checkbox'] {\n  border-radius: 9999px !important;\n}`,
    );
  if (t.font === 'system')
    // --font-sans is inlined by Tailwind (@theme inline): set the family itself
    parts.push(
      `${ON}, ${ON} body, ${ON} .font-sans, ${ON} input, ${ON} textarea, ${ON} button {\n  font-family: ${SYSTEM_FONT} !important;\n}`,
    );
  for (const device of ['desktop', 'phone'] as const) {
    const css = deviceCss(t[device], device, s);
    if (css) parts.push(css);
  }
  return parts.join('\n');
}

/** Labels, for the panel and the copied summary */
export const LABELS: Record<Field, string> = {
  root: 'Root (everything else)',
  listTitle: 'List title',
  listTitleWeight: 'List title weight',
  section: 'Section heading',
  sectionWeight: 'Section weight',
  sectionGap: 'Space above sections',
  row: 'Task title (rows)',
  rowLine: 'Row line height',
  rowPadTop: 'Row padding above',
  rowPadBottom: 'Row padding below',
  meta: 'Row details (dates, tags)',
  detailTitle: 'Task panel title',
  detailTitleWeight: 'Panel title weight',
  detailTitleLine: 'Panel title line height',
  body: 'Description / comments',
  bodyLine: 'Description line height',
  checkText: 'Checklist text',
  checkBox: 'Checklist box',
  checkRow: 'Checklist line height',
  cardBleed: 'Card past the list (desktop)',
  sidebar: 'Sidebar items',
  outline: 'Section outline',
};

const isRatio = (f: Field) => f === 'rowLine' || f === 'detailTitleLine' || f === 'bodyLine';
const isWeight = (f: Field) => f.endsWith('Weight');

export function show(f: Field, v: number): string {
  if (isRatio(f)) return `×${num(v)}`;
  if (isWeight(f)) return String(v);
  return px(v);
}

/** What was tuned, as plain lines: what the user pastes into the task */
export function summary(t: Tune, s: Settings = {}): string {
  const lines: string[] = [];
  if (t.font !== 'inter') lines.push(`Font: ${t.font === 'system' ? 'system UI' : t.font}`);
  if (t.checkShape === 'round') lines.push('Checklist box: the row’s square → round');
  for (const device of ['desktop', 'phone'] as const) {
    const d = t[device];
    const e = effective(d, device, s);
    const base = shipped(device, shippedRoot(device, s), s);
    const tuned = FIELDS.filter((f) => d[f] !== null && Math.abs(e[f] - base[f]) > 0.001);
    if (!tuned.length) continue;
    lines.push(`${device === 'desktop' ? 'Desktop' : 'Phone'}:`);
    for (const f of tuned) lines.push(`  ${LABELS[f]}: ${show(f, base[f])} → ${show(f, e[f])}`);
  }
  return lines.length ? lines.join('\n') : 'Nothing tuned: everything as it ships.';
}

export function changed(t: Tune): string[] {
  const out: string[] = [];
  if (t.font !== 'inter') out.push('font');
  if (t.checkShape !== 'row') out.push('checklist box shape');
  for (const device of ['desktop', 'phone'] as const)
    for (const f of FIELDS) if (t[device][f] !== null) out.push(`${device} ${LABELS[f]}`);
  return out;
}

/** Starting points, applied to the device being tuned (px at the shipped root) */
export const PRESETS: {
  id: string;
  name: string;
  desc: string;
  desktop: Partial<DeviceTune>;
  /** Phones' own values (as given, both devices set at once); without: desktop's, 1 px larger */
  phone?: Partial<DeviceTune>;
  checkShape?: CheckShape;
}[] = [
  {
    // What branch chksize-land ships, as values: the same as this build's own
    id: 'commit',
    name: 'Shipped values',
    desc: 'Desktop: open title 18 px (25 px line), description and checklist 16 px, checklist box 17 px square, lines 34 px, the card 4 px past its row. Phone: open title 16.5 px (26 px line), description and checklist 15 px, box 19 px square, lines 36 px.',
    checkShape: 'row',
    desktop: {
      detailTitle: 18,
      detailTitleLine: 1.4,
      body: 16,
      bodyLine: 1.5,
      checkText: 16,
      checkBox: 17,
      checkRow: 34,
      cardBleed: 4,
    },
    phone: {
      detailTitle: 16.5,
      detailTitleLine: 1.5556,
      body: 15,
      checkText: 15,
      checkBox: 19,
      checkRow: 36,
    },
  },
  {
    id: 'a',
    name: 'A: bigger rows',
    desc: 'Rows 16 px (the section headings’ size), a little more room',
    desktop: { row: 16, rowLine: 1.35, rowPadTop: 3, rowPadBottom: 3 },
  },
  {
    id: 'b',
    name: 'B: calmer headings',
    desc: 'Rows as they are; sections at row size, a smaller list title',
    desktop: { section: 15, sectionWeight: 600, listTitle: 21 },
  },
  {
    id: 'c',
    name: 'C: both, fewer sizes',
    desc: 'Rows 16 px, sections 16 px, list title 22 px, details and outline 13 px',
    desktop: {
      row: 16,
      rowLine: 1.35,
      rowPadTop: 3,
      rowPadBottom: 3,
      section: 16,
      listTitle: 22,
      meta: 13,
      outline: 13,
      detailTitle: 18,
    },
  },
  {
    id: 'airy',
    name: 'Airy rows',
    desc: 'Rows 15 px with lots of air, bold sections at row size, a big panel title',
    desktop: {
      listTitle: 22,
      section: 15,
      sectionWeight: 700,
      row: 15,
      rowLine: 1.4,
      rowPadTop: 8,
      rowPadBottom: 8,
      meta: 13,
      detailTitle: 20,
      detailTitleWeight: 700,
      detailTitleLine: 1.3,
      body: 15,
      bodyLine: 1.6,
    },
  },
];

/** A preset for a device: phones get the same steps 1 px larger where it's a text size */
export function presetFor(id: string, device: Device): DeviceTune {
  const p = PRESETS.find((x) => x.id === id);
  const out = blank();
  if (!p) return out;
  if (p.phone) return { ...out, ...(device === 'phone' ? p.phone : p.desktop) };
  for (const [f, v] of Object.entries(p.desktop) as [Field, number][]) {
    const pad = f === 'rowPadTop' || f === 'rowPadBottom';
    const bump = device === 'phone' && !isRatio(f) && !isWeight(f) && !pad;
    // Phones' rows keep at least their 6 px a side
    (out as Record<Field, number | null>)[f] =
      device === 'phone' && pad ? Math.max(v, 6) : bump ? v + 1 : v;
  }
  return out;
}

export const FLAG = 'ensydo:type-tune';
const KEY = 'ensydo:type-tune-values';

/**
 * Where the values are kept: this browser's own storage, also on the demo stage (whose
 * localStorage is in memory and starts afresh with every load)
 */
const kept = (): Storage => (typeof window !== 'undefined' && window.deviceStorage) || localStorage;

/** The demo the tuner runs on: the real app on the motion lab's demo lists (stage.ts) */
export const DEMO_SCENARIO = 'type-tune';

export function load(storage: Pick<Storage, 'getItem'> = kept()): Tune {
  const t = defaults();
  try {
    const saved = JSON.parse(storage.getItem(KEY) ?? 'null') as Partial<Tune> | null;
    if (!saved) return t;
    if (saved.font === 'system') t.font = 'system';
    if (saved.checkShape === 'round') t.checkShape = 'round';
    for (const device of ['desktop', 'phone'] as const)
      for (const f of FIELDS) {
        const v = saved[device]?.[f];
        if (typeof v === 'number' && Number.isFinite(v)) t[device][f] = v;
      }
    // Kept before rows had padding above and below apart: one value for both
    for (const device of ['desktop', 'phone'] as const) {
      const v = (saved[device] as { rowPad?: unknown } | undefined)?.rowPad;
      if (typeof v === 'number' && Number.isFinite(v))
        for (const f of ['rowPadTop', 'rowPadBottom'] as const) t[device][f] ??= v;
    }
  } catch {
    // (Unreadable: start from what ships)
  }
  return t;
}

export function save(t: Tune, storage: Pick<Storage, 'setItem'> = kept()) {
  try {
    storage.setItem(KEY, JSON.stringify(t));
  } catch {
    // (No storage: the values live as long as the page)
  }
}
