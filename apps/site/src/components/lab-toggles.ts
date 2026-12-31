/**
 * Design ideas a reader can switch on and off on the same page (the "spark" rounds). Each one is
 * `data-lab-<key>` on <html> while it is on: style an idea under `:root[data-lab-<key>]`, and it
 * is off when the attribute is gone. An idea with `options` is a choice between variants instead:
 * `data-lab-<key>="<option>"` (style under `:root[data-lab-<key>='a']`), its `off` option removes
 * the attribute. Only lab builds (PUBLIC_SPARK) have them: they start with the defaults and get
 * the switcher panel (LabSwitcher.astro) and `?<key>=1|0` (or `?<key>=<option>`) in the URL.
 * Other builds render without any of them until an idea is adopted for good.
 *
 * A new idea is one more line here.
 */
export type LabToggle =
  | { key: string; label: string; on: boolean }
  | { key: string; label: string; options: { value: string; label: string }[]; on: string };

export const LAB_TOGGLES: LabToggle[] = [
  // Round 4 (styles/lab/hero.css): calmer heroes. r3 is round 3's (the tilted plane), old round
  // 2's (the same, flat); a–e the calmer ones; c2 and c3 are c with ensydo.com's folded card and
  // its four highlights; live is ensydo.com's (origin/main), for reference, live-a/b/c the same with
  // lean text
  {
    key: 'hero',
    label: 'Hero',
    options: [
      { value: 'live', label: 'Live' },
      { value: 'live-a', label: 'Live A' },
      { value: 'live-b', label: 'Live B' },
      { value: 'live-c', label: 'Live C' },
      { value: 'r3', label: 'r3' },
      { value: 'old', label: 'Old' },
      { value: 'a', label: 'A' },
      { value: 'b', label: 'B' },
      { value: 'c', label: 'C' },
      { value: 'c2', label: 'C2' },
      { value: 'c3', label: 'C3' },
      { value: 'd', label: 'D' },
      { value: 'e', label: 'E' },
    ],
    on: 'live-a',
  },
  // Round 4 (styles/lab/frames.css): no browser window, a thin phone without status and gesture
  // bars, a light grey (default) or white in light mode; `old` shows round 3's frames
  {
    key: 'frames',
    label: 'Frames',
    options: [
      { value: 'mist', label: 'Grey' },
      { value: 'white', label: 'White' },
      { value: 'old', label: 'Old' },
    ],
    on: 'mist',
  },
  // Round 4 (styles/lab/width.css): the page's column (.wrap) wider; running text keeps its measure
  {
    key: 'width',
    label: 'Page width',
    options: [
      { value: '1120', label: '1120' },
      { value: '1200', label: '1200' },
      { value: '1280', label: '1280' },
    ],
    on: '1200',
  },
  // Round 4: the lean live heroes' one line (views/Home.astro `short`), three candidates
  {
    key: 'line',
    label: 'Short line',
    options: [
      { value: '1', label: 'Tasks, notes…' },
      { value: '2', label: 'Lists, boards…' },
      { value: '3', label: 'Plan your days…' },
      { value: '4', label: 'Tasks, notes… Alone…' },
    ],
    on: '1',
  },
  { key: 'island', label: 'Island header', on: true },
  { key: 'twotone', label: 'Two-tone headlines', on: true },
  // Round 4 (FeatureSections.astro): full feature sections before the tour. `off` is r3's page,
  // the tour right after the hero
  {
    key: 'structure',
    label: 'Page structure',
    options: [
      { value: 'off', label: 'r3' },
      { value: 'full', label: '4 + tour' },
      { value: 'cut', label: '4' },
      { value: 'two', label: '2 + tour' },
      { value: 'story', label: 'Story' },
    ],
    on: 'cut',
  },
  // The sections' card: around the visual only, or the whole section (text and visual) as one
  // tile across the page's column. Story keeps its visual tiles on wide screens
  {
    key: 'sectioncard',
    label: 'Section card',
    options: [
      { value: 'visual', label: 'Visual' },
      { value: 'full', label: 'Full' },
    ],
    on: 'full',
  },
  {
    key: 'lights',
    label: 'Lights',
    options: [
      { value: 'blue', label: 'Blue' },
      { value: 'mint', label: 'Mint' },
      { value: 'cyan', label: 'Cyan' },
    ],
    on: 'cyan',
  },
  {
    key: 'herolight',
    label: 'Hero light',
    options: [
      { value: 'off', label: 'Off' },
      { value: 'wash', label: 'Wash' },
      { value: 'pair', label: 'Pair' },
    ],
    on: 'pair',
  },
  // Round 5: the page is light only; the app's dark mode is shown once, on the calendar section
  // (FeatureSections.astro's SCHEME): a Light/Dark switch that flips its picture, or the picture
  // in dark with one more point
  {
    key: 'darkmode',
    label: 'App dark mode',
    options: [
      { value: 'switch', label: 'Switch' },
      { value: 'section', label: 'Dark picture' },
      { value: 'off', label: 'Off' },
    ],
    on: 'switch',
  },
  // Round 5: warm neutrals (the "paper" preset: warm ink and greys, a warm white
  // ground; styles/lab/warm.css), off by default to compare
  {
    key: 'warm',
    label: 'Warm neutrals',
    options: [
      { value: 'off', label: 'Off' },
      { value: 'paper', label: 'Paper' },
    ],
    on: 'off',
  },
];

/** The attributes <html> starts with: every idea that is on by default, every choice's default */
export const labDefaults = (): Record<string, string> =>
  Object.fromEntries(
    LAB_TOGGLES.filter((t) => t.on && t.on !== 'off').map((t) => [
      `data-lab-${t.key}`,
      t.on === true ? '' : String(t.on),
    ]),
  );
