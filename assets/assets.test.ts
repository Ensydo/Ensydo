import { createHash } from 'node:crypto';
import { existsSync, readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { frame } from './frame.ts';
import { lockup } from './lockup.ts';
import { FRAMES, SOURCES, TARGETS } from './targets.ts';

const here = dirname(fileURLToPath(import.meta.url));
const repo = join(here, '..');
const sha = (file: string) => createHash('sha256').update(readFileSync(file)).digest('hex');
const generated = JSON.parse(readFileSync(join(here, 'generated.json'), 'utf8')) as {
  sources: Record<string, string>;
  outputs: Record<string, string>;
};

// Doesn't draw anything (no browser in CI's unit run): pnpm assets records what it wrote from
// which sources, and this checks the repo still holds exactly that.
describe('assets', () => {
  it('were written from the sources as they are now', () => {
    for (const s of SOURCES)
      expect(sha(join(here, s)), `${s} changed: run pnpm assets`).toBe(generated.sources[s]);
  });

  it('wrote every target, and nothing changed them by hand since', () => {
    expect(Object.keys(generated.outputs).sort(), 'targets.ts changed: run pnpm assets').toEqual(
      TARGETS.map((t) => t.out).sort(),
    );
    for (const t of TARGETS) {
      expect(existsSync(join(repo, t.out)), `${t.out} is missing: run pnpm assets`).toBe(true);
      expect(
        sha(join(repo, t.out)),
        `${t.out} changed by hand: change assets/ and run pnpm assets`,
      ).toBe(generated.outputs[t.out]);
    }
  });

  it('PNGs are the size their target says', () => {
    for (const t of TARGETS) {
      if (t.kind !== 'png') continue;
      const b = readFileSync(join(repo, t.out));
      expect([b.readUInt32BE(16), b.readUInt32BE(20)], t.out).toEqual([t.size, t.size]);
    }
  });

  it("the README's lockup PNGs are the size lockup.ts lays out", () => {
    const mark = readFileSync(join(here, 'icon/mark.svg'), 'utf8'),
      name = readFileSync(join(here, 'wordmark/ensydo.svg'), 'utf8');
    for (const t of TARGETS) {
      if (t.kind !== 'lockup') continue;
      const l = lockup(mark, name, t.theme, t.scale),
        b = readFileSync(join(repo, t.out));
      expect([b.readUInt32BE(16), b.readUInt32BE(20)], t.out).toEqual([l.width, l.height]);
    }
  });

  // The framings aren't files under icon/ any more: frame.ts or FRAMES changed without pnpm assets
  it('SVGs written from a framing are what frame.ts makes now', () => {
    const mark = readFileSync(join(here, 'icon/mark.svg'), 'utf8');
    for (const t of TARGETS) {
      if (t.kind !== 'svg') continue;
      const got = createHash('sha256').update(frame(mark, FRAMES[t.from])).digest('hex');
      expect(got, `${t.out}: frame.ts or FRAMES changed: run pnpm assets`).toBe(
        generated.outputs[t.out],
      );
    }
  });

  // A zoom change in the colour tool can't crop the cube or its tick: each framing keeps both inside
  // the circle its platform always shows (of a 1024 side)
  const KEEPS = {
    // Android's adaptive icon: launchers may mask everything outside the 66 dp circle of 108 dp
    foreground: (33 / 108) * 1024,
    // the web app's maskable icon: the safe zone is the circle of 80% of the side
    maskable: 0.4 * 1024,
    // the legacy round launcher icons and the watch clip the tile to its full circle
    tile: 512,
    wear: 512,
  } satisfies Record<keyof typeof FRAMES, number>;

  it.each(Object.entries(KEEPS))(
    'the %s framing keeps the cube and its tick inside its circle',
    (name, r) => {
      const svg = frame(
        readFileSync(join(here, 'icon/mark.svg'), 'utf8'),
        FRAMES[name as keyof typeof FRAMES],
      );
      const cube = /<clipPath id="\w+"><path d="([^"]+)"/.exec(svg)?.[1];
      const tick = /<g clip-path="url\(#\w+\)"><path d="([^"]+)"/.exec(svg)?.[1];
      expect(cube && tick, 'mark.svg: no cube outline or tick').toBeTruthy();
      const place = placement(svg);
      for (const [what, d] of [
        ['cube', cube!],
        ['tick', tick!],
      ] as const) {
        const far = Math.max(
          ...outline(d).map(([x, y, slack]) => {
            const [px, py] = place(x, y);
            return Math.hypot(px - 512, py - 512) + slack * place.scale;
          }),
        );
        expect(
          far,
          `${name}: the ${what} reaches ${far.toFixed(1)} of ${r.toFixed(1)}`,
        ).toBeLessThanOrEqual(r);
      }
    },
  );
});

/** The points of a path of M, L, A and Z (mark.svg's), each with how far the curve can bulge out
 *  beyond the straight line to it: an arc of radius r over a chord c, by r − √(r² − c²/4) */
function outline(d: string): [number, number, number][] {
  const cmds = d.match(/[A-Za-z][^A-Za-z]*/g)!;
  const out: [number, number, number][] = [];
  for (const c of cmds) {
    const n = c.slice(1).split(/[ ,]+/).filter(Boolean).map(Number);
    const [x0, y0] = out.at(-1) ?? [0, 0];
    if (c[0] === 'M' || c[0] === 'L') out.push([n[0]!, n[1]!, 0]);
    else if (c[0] === 'A') {
      const [r, ry, , large, , x, y] = n as [
        number,
        number,
        number,
        number,
        number,
        number,
        number,
      ];
      if (r !== ry || large !== 0)
        throw new Error(`arc ${c}: only small circular arcs are handled`);
      const half = Math.hypot(x - x0, y - y0) / 2;
      const bulge = r - Math.sqrt(Math.max(0, r * r - half * half));
      out.at(-1)![2] = Math.max(out.at(-1)![2], bulge);
      out.push([x, y, bulge]);
    } else if (c[0] !== 'Z') throw new Error(`path command ${c[0]}: not handled`);
  }
  return out;
}

/** Maps a mark.svg point through the framing's nested `<g transform>`s (outermost first in the
 *  file) to the 1024 square; `scale` is how much a length grows */
function placement(svg: string) {
  // only frame()'s own groups, right after </defs>
  const head = /<\/defs>((?:<rect[^>]*\/>)?(?:<g transform="[^"]+">)+)/.exec(svg)![1]!;
  const ops = [...head.matchAll(/<g transform="([^"]+)">/g)]
    .flatMap((m) => [...m[1]!.matchAll(/(translate|scale)\(([^)]+)\)/g)])
    .map((m) => [m[1], m[2]!.split(' ').map(Number)] as const);
  const scale = ops.reduce((k, [op, n]) => (op === 'scale' ? k * n[0]! : k), 1);
  return Object.assign(
    (x: number, y: number) => {
      for (const [op, n] of ops.toReversed())
        if (op === 'scale') [x, y] = [x * n[0]!, y * n[0]!];
        else [x, y] = [x + n[0]!, y + n[1]!];
      return [x, y] as const;
    },
    { scale },
  );
}
