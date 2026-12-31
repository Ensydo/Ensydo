/**
 * The migration map (docs/decisions/one-motion-runtime.md, phase 1): every place in the
 * app that animates outside the runtime, by file and kind. `migration-map.json` holds the counts;
 * this test fails when one goes up (a new animation outside the runtime) and asks for the file to
 * be rewritten when one goes down (migrated: the ratchet tightens). Phase 4 is done when it's empty.
 *
 * Rewrite it: `UPDATE_MOTION_MAP=1 npx vitest run --project node src/lib/motion/runtime/migration-map.test.ts`
 */
import { readFileSync, readdirSync, statSync, writeFileSync } from 'node:fs';
import { join, relative } from 'node:path';
import { describe, expect, it } from 'vitest';

const ROOT = new URL('../../../', import.meta.url).pathname; // apps/web/src/
const MAP = new URL('./migration-map.json', import.meta.url).pathname;

/** What counts, per kind: [regex, file kinds it applies to] */
export const KINDS = {
  /** `.animate(` outside the runtime */
  animate: [/\.animate\(/g, /\.(ts|svelte)$/],
  /**
   * Declared exceptions (`animateLayout`): animations that lay the page out on purpose, with their
   * reason. They stay when phase 4 ends; counted so a new one is seen.
   */
  layoutException: [/\banimateLayout\(/g, /\.(ts|svelte)$/],
  /**
   * Svelte transitions and animate: directives (the runtime's own aside: `motionIn`, `motionOut` and
   * `motionOutGlobal`, and folds.svelte.ts's `foldBlock`, `foldTogether`, `noticeMotion`,
   * `lineMotion`, which play through `foldAround` on the runtime)
   */
  svelteTransition: [
    /\s(transition|in|out|animate):(?!(motionIn|motionOut|motionOutGlobal|foldBlock|foldTogether|noticeMotion|lineMotion)\b)[a-zA-Z]/g,
    /\.svelte$/,
  ],
  /** tw-animate-css classes (bits-ui menus and dialogs) */
  twAnimate: [
    /\b(animate-in|animate-out|fade-in-\d|fade-out-\d|zoom-in-\d|zoom-out-\d|slide-in-from-|slide-out-to-)/g,
    /\.(ts|svelte)$/,
  ],
  /** Animations stacked onto each other */
  compositeAdd: [/composite:\s*['"`]?(add|accumulate)|stackOn\(|addOnto\(/g, /\.(ts|svelte)$/],
  /**
   * CSS transitions that lay out or that nobody can tell what they animate: `transition-all`,
   * `transition: all`, and transitions of a size or a place (height, width, top, left, inset).
   * A compositor-only state transition of an element itself (a chevron turning, a switch's thumb,
   * a swipe snapping back, a hover fade: `transition-transform`, `transition-opacity`) stays CSS
   * by design: it's not choreography and clashes with nothing. Colour and
   * shadow transitions don't move anything either.
   */
  cssTransition: [
    /(\btransition-all\b|\btransition-\[[^\]]*\b(all|height|width|top|left|inset)\b[^\]]*\]|\btransition(-property)?:\s*[^;{}]*\b(all|height|width|top|left|inset|max-height|margin)\b)/gm,
    /\.(svelte|css)$/,
  ],
} as const satisfies Record<string, readonly [RegExp, RegExp]>;

type Kind = keyof typeof KINDS;
type Map_ = Record<string, Partial<Record<Kind, number>>>;

/** Not counted: the runtime itself, the motion lab and its checks, tests */
const SKIP = [/^lib\/motion\/runtime\//, /^lib\/motion-lab\//, /\.test\.ts$/, /^routes\/dev\//];

/**
 * A file's own Svelte transitions that play through the runtime (built on `motionIn`/`motionOut`,
 * `play`, or a runtime helper): not counted in that file. Each is checked to still call into the
 * runtime (the test below), so the list can't go stale.
 */
export const RUNTIME_WRAPPERS: Record<string, string[]> = {
  'lib/components/app/DetailCard.svelte': ['panelIn', 'panelOut', 'contentIn'],
  'lib/components/viewer/SharedPage.svelte': ['panelIn', 'panelOut'],
  'lib/components/app/PageHeader.svelte': ['fieldIn', 'fieldOut'],
  'lib/components/app/ActivityCard.svelte': ['popIn', 'popOut'],
  'lib/components/app/CrashCard.svelte': ['popIn', 'popOut'],
  'lib/components/app/MoveSheet.svelte': ['slide', 'slideOut'],
  'lib/components/app/NewTaskCard.svelte': ['markOut', 'scrimOut'],
  'lib/components/app/EmptyList.svelte': ['emptyHint'],
  'lib/components/app/GroupDrop.svelte': ['emptyIn'],
  'lib/components/app/TaskRow.svelte': ['taskMotion'],
  'lib/components/app/SubtaskRows.svelte': ['rowLineMotion'],
  'lib/components/app/AddHoldMenu.svelte': ['grow'],
};
/** Where a wrapper is defined, when not in the file that uses it */
const DEFINED_IN: Record<string, string> = {
  emptyHint: 'lib/motion/panes.svelte.ts',
  emptyIn: 'lib/motion/rows.svelte.ts',
  taskMotion: 'lib/motion/card.svelte.ts',
  rowLineMotion: 'lib/motion/card.svelte.ts',
};
/**
 * Svelte transitions kept on their own on purpose, with why: each counts as a `layoutException`.
 * (A directive can't carry a `motion-exception:` comment.)
 */
const DECLARED_TRANSITIONS: Record<string, Record<string, string>> = {
  'lib/components/app/DropGhost.svelte': {
    ghostIn: 'its transform is the glide that follows the rows (glideToRest): it grows by scale',
    ghostOut:
      "hands over to the card by a custom property (--ghost-content) the runtime can't play",
  },
};
/** What a wrapper must call to count as on the runtime */
const RUNTIME_CALL =
  /\b(motionIn|motionOut|motionOutGlobal|coverOut|taskMotion|play|playMotion|uncover|foldAround|foldBlock|coverRow|revealRow|clipFade|slideBy)\(/;

function files(dir: string): string[] {
  return readdirSync(dir).flatMap((name) => {
    const path = join(dir, name);
    return statSync(path).isDirectory() ? files(path) : [path];
  });
}

/**
 * A declared exception that isn't an `animateLayout` call (a CSS transition that has to lay out,
 * an animation of a pseudo-element or a clock): a comment `motion-exception: <why>` on the line
 * itself or the line before. Both lines count as one `layoutException`, nothing else.
 */
const MARK = 'motion-exception:';
const declare = (src: string) => {
  const lines = src.split('\n');
  for (let i = 0; i < lines.length; i++) {
    if (!lines[i]!.includes(MARK)) continue;
    const own = /\S/.test(lines[i]!.replace(/\/\*.*?\*\/|<!--.*?-->|\/\/.*$/g, ''));
    lines[i] = 'animateLayout(';
    if (!own && i + 1 < lines.length) lines[++i] = '';
  }
  return lines.join('\n');
};

/** Comments don't animate: `//` lines and block comments are blanked before counting */
const uncomment = (src: string) =>
  declare(src)
    .replace(/\/\*[\s\S]*?\*\//g, '')
    .replace(/<!--[\s\S]*?-->/g, '')
    .replace(/^\s*\/\/.*$/gm, '');

export function scan(): Map_ {
  const out: Map_ = {};
  for (const path of files(ROOT).sort()) {
    const rel = relative(ROOT, path);
    if (SKIP.some((r) => r.test(rel))) continue;
    const src = uncomment(readFileSync(path, 'utf8'));
    const own = new Set(RUNTIME_WRAPPERS[rel] ?? []);
    const kept = DECLARED_TRANSITIONS[rel] ?? {};
    for (const [kind, [re, ext]] of Object.entries(KINDS) as [Kind, readonly [RegExp, RegExp]][]) {
      if (!ext.test(rel)) continue;
      const found = [...src.matchAll(re)];
      // (A directive's whole name, after the one letter the pattern takes.)
      const name = (m: RegExpExecArray) =>
        /^\w*/.exec(src.slice(m.index + m[0].length - 1))?.[0] ?? '';
      const n =
        kind === 'svelteTransition'
          ? found.filter((m) => !own.has(name(m)) && !(name(m) in kept)).length
          : found.length;
      const declared =
        kind === 'svelteTransition' ? found.filter((m) => name(m) in kept).length : 0;
      if (n) (out[rel] ??= {})[kind] = n;
      if (declared) (out[rel] ??= {}).layoutException = (out[rel]?.layoutException ?? 0) + declared;
    }
  }
  return out;
}

const totals = (m: Map_) => {
  const t: Partial<Record<Kind, number>> = {};
  for (const counts of Object.values(m))
    for (const [k, n] of Object.entries(counts) as [Kind, number][]) t[k] = (t[k] ?? 0) + n;
  return t;
};

describe('migration map', () => {
  const now = scan();
  if (process.env.UPDATE_MOTION_MAP) {
    writeFileSync(MAP, JSON.stringify({ totals: totals(now), files: now }, null, 2) + '\n');
  }
  const saved = JSON.parse(readFileSync(MAP, 'utf8')) as { files: Map_ };

  it('no file animates outside the runtime more than it did', () => {
    const worse: string[] = [];
    for (const [file, counts] of Object.entries(now))
      for (const [k, n] of Object.entries(counts) as [Kind, number][]) {
        const was = saved.files[file]?.[k] ?? 0;
        if (n > was) worse.push(`${file}: ${k} ${was} → ${n}`);
      }
    expect(
      worse,
      'new animation outside lib/motion/runtime: use play() or motionIn/motionOut',
    ).toEqual([]);
  });

  it('what counts as on the runtime through a wrapper still calls into it', () => {
    const off: string[] = [];
    for (const [rel, names] of Object.entries(RUNTIME_WRAPPERS)) {
      for (const name of names) {
        const src = uncomment(readFileSync(join(ROOT, DEFINED_IN[name] ?? rel), 'utf8'));
        // Its body: from its definition to the next definition at the same level.
        const at = src.search(new RegExp(`(function|const|let) ${name}\\b`));
        const body =
          at < 0
            ? ''
            : src
                .slice(at, at + 4000)
                .split(
                  DEFINED_IN[name]
                    ? /\n(?:export )?(?:function|const|let) /
                    : /\n {0,2}(?:function|const|let) /,
                )[0]!;
        if (!RUNTIME_CALL.test(body)) off.push(`${rel}: ${name}`);
      }
    }
    expect(off).toEqual([]);
  });

  it('the map is up to date (rewrite it when something moved onto the runtime)', () => {
    const better: string[] = [];
    for (const [file, counts] of Object.entries(saved.files))
      for (const [k, was] of Object.entries(counts) as [Kind, number][]) {
        const n = now[file]?.[k] ?? 0;
        if (n < was) better.push(`${file}: ${k} ${was} → ${n}`);
      }
    expect(better, 'UPDATE_MOTION_MAP=1 to tighten migration-map.json').toEqual([]);
  });
});
