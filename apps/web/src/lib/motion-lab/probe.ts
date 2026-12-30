/**
 * The motion lab's probe: records where the task rows, the card open in place and their titles are
 * on every frame, and finds what a person sees as a jump. Used by the /motion playground (Record)
 * and by `pnpm motion:check`; `analyze` is pure, so it's unit-tested (probe.test.ts).
 *
 * What counts as wrong (each a finding):
 * - **jump**: something that is shown moves or changes size by more than `jumpPx` from one frame to
 *   the next, and far faster (px per ms) than on the frames around it (a steady fast motion isn't
 *   one, nor a frame that took twice as long).
 * Frames a View Transition draws (Back's nudge: snapshots, not the elements) aren't judged.
 * - **jank**: any of these on a frame that took longer than `longFrameMs`: dropped frames (the
 *   machine was busy), not the design. Reported, but a check doesn't fail on it.
 * - **handoff**: one element takes over from another (the card's title from the row's, the row
 *   from the card) in a different place than the other was on the frame before. Titles are
 *   compared by their text (textBoxOf), a row and its card by their top and height.
 * - **pop**: something appears or disappears at full opacity in the middle of the screen, without
 *   anything taking over from it (it should fade, fold or be handed off).
 * - **flash**: something's opacity changes by more than half in a single frame.
 * - **jitter**: something standing still steps by under a pixel and back on the next frame (a
 *   title a pixel off for a frame: what a 1x screen shows and the jump check can't see). Once
 *   per element and recording.
 * - **fraction**: a list (or board, or strip) scrolled by itself stops on a frame between device
 *   pixels: its rows are drawn blurred or a pixel off from one frame to the next (docs/motion.md:
 *   whole device pixels). Once per scroller and recording.
 * - **title**: the title of a task opening or closing in place doesn't move smoothly (`titlePath`):
 *   the first line of the title that's seen (the card's while it's shown, else the row's) changes
 *   hands with a step, jumps against the frames around it, or turns back.
 * - **cut**: the first line of a card's title is cut by the card's own edge (its clip).
 * - **overlap**: what's under a card's title (its description, …) is seen over the title.
 *
 * Record at a slow animation speed (1/20 or slower): at full speed, a 240 ms motion moves tens of
 * pixels per frame and small jumps hide in it.
 */

import { scrollDriven } from '../composite';
export interface Box {
  x: number;
  y: number;
  w: number;
  h: number;
  /** Opacity, with its ancestors' */
  o: number;
  /** Where the pointer was, for what follows it (the dragged task's copy): its moves count from
   * there. A test's mouse moves come a few px at a time, slower than frames on a busy machine: the
   * copy stood still between them and stepped with each, as a jump (0Jrcf7Aw). */
  p?: [number, number];
  /**
   * A Web Animation that moves it waits for its start (`Animation.pending`): the compositor plays
   * it from its first frame, but the main thread reads it a little way in and holds that until the
   * start comes back, while the screen moves on (`unhold`, hD5UQvqy).
   */
  pending?: true;
}

export interface Frame {
  /** ms since the recording started */
  t: number;
  boxes: Record<string, Box>;
  /** Where the scrollers are scrolled to (`scrollTop`, `scrollLeft`), by name */
  scrolls?: Record<string, [number, number]>;
  /** A View Transition draws this frame (snapshots, not the boxes: not judged) */
  vt?: boolean;
  /**
   * The window resized on this frame (an on-screen keyboard came or went): a list's rows the
   * browser moved with it (its scroll kept in range) aren't the motion's, so their jumps on it
   * aren't judged; a card's still are (AdUlO6IO)
   */
  resized?: boolean;
  /**
   * The phone's floating search is off the bar (FloatSearch `lifted`): MobileNav hides the bar at
   * once, so its card shrinking back behind the search isn't seen
   */
  searchLifted?: boolean;
  /** The gesture's second input came just before this frame (closed while opening, …) */
  input?: boolean;
  /** ms the page's own work took in this frame before it was sampled, when that's long: the
   * browser's compositor plays the animations on meanwhile, which the sample can't see */
  busy?: number;
}

export type FindingKind =
  | 'jump'
  | 'handoff'
  | 'pop'
  | 'flash'
  | 'fraction'
  | 'jitter'
  | 'title'
  | 'cut'
  | 'overlap'
  | 'stuck'
  | 'spill'
  | 'uncomposited'
  | 'underneath'
  | 'jank';

/**
 * What may be in one animation with a clip-path, for the compositor to play it (checked in
 * Chromium 156 with the main thread blocked: background-color and `left` there take the clip off it). Opacity didn't, there, but goes in an animation of its own all the
 * same (lib/clip-fade.ts): nothing else in it is how the clip was seen to stay on.
 */
const COMPOSITED_WITH_CLIP = ['clipPath', 'translate', 'scale'];

/**
 * An inset() clip in percentages with round corners: Chromium 156 plays it on the main thread
 * even alone in its animation (in px, or without `round`, it's composited).
 */
export const roundInPercent = (clip: string) =>
  /^inset\(.*%.*\bround\b/.test(clip) && !/\bround\s+0(px)?\s*\)$/.test(clip);

/** What fails a check; a `jank` (a jump on a frame that took too long) is the machine, not the design */
export const FAILING: FindingKind[] = [
  'jump',
  'handoff',
  'pop',
  'flash',
  'fraction',
  'jitter',
  'title',
  'cut',
  'overlap',
  'stuck',
  'spill',
  'uncomposited',
  'underneath',
];

/**
 * motion:check plays a scenario up to MOTION_RUNS times and fails only what every run finds
 * (`runs`: per run, per action, its findings). Whether another run can still change the verdict:
 * only while a failing finding is in every run so far. Most scenarios find none and play once.
 */
export const anotherRun = (runs: Pick<Finding, 'kind' | 'key'>[][][]) =>
  (runs[0] ?? []).some((found, i) =>
    found.some(
      (f) =>
        FAILING.includes(f.kind) &&
        runs.every((run) => run[i]?.some((g) => g.kind === f.kind && g.key === f.key)),
    ),
  );

export interface Finding {
  kind: FindingKind;
  key: string;
  /** Index into frames */
  frame: number;
  t: number;
  /** By how much (px, or opacity for a flash) */
  amount: number;
  detail: string;
  /** Others that did the same on the same frame (rows moving together), counted in */
  also?: string[];
}

export interface Recording {
  action: string;
  speed: number;
  frames: Frame[];
  findings: Finding[];
  /** The area the probe watched (the list), for drawing: edges count as off screen */
  area: { x: number; y: number; w: number; h: number };
}

export interface AnalyzeOptions {
  /** Moves smaller than this from one frame to the next are never a jump */
  jumpPx?: number;
  /** …and a jump is this many times as fast as on the frames before and after */
  jumpRatio?: number;
  /** Where things are allowed to appear and disappear: within this of the area's edges */
  edgePx?: number;
  /** A frame that took longer than this (ms) was dropped frames: what jumped on it is jank */
  longFrameMs?: number;
  /** The device pixel ratio the recording was made at (for `fraction`) */
  dpr?: number;
}

type Role = 'row' | 'card' | 'card-shown' | 'row-title' | 'card-title';

/**
 * A frame the page worked on this long (ms) before it was sampled was shown late: animations
 * started in it (a replay recorded then) show from where they are when it's shown, later than its
 * time. What jumped on it is jank, as on a long frame.
 */
const BUSY_MS = 24;

/**
 * A frame this long (ms), or worked on this long, is a stall: no calm machine draws one. How fast
 * something went over it says nothing (an animation that waited out the stall reads as standing,
 * one that ended in it as stopping), so a move next to one can't be told from a jump by the frames
 * around it: jank. (A runner busy with a release's e2e beside the motion gate, 4 fps for a while:
 * a card's last step of growing before its switch read as a jump, release 7080, jG4rVvFl.) A real
 * jump still shows on a machine that draws its frames.
 */
const STALL_MS = 150;

/**
 * Sampled for `titlePath` only, not judged on their own: a card's whole title (all its lines) and
 * the first line of what's under it.
 */
const PATH_ONLY = new Set(['card-lines', 'card-body', 'card-seen']);
/** What moves with the area itself (the pane's heading, as the sidebar comes or goes): its jumps
 * count also at the area's edges and outside it, and on a dropped frame */
const WITH_AREA = new Set(['pane-title']);
/** Over the page, not cut by the area's edges (a floating new task on a phone's keyboard, at the
 * screen's bottom): its jumps count at the edges too */
const OVER_AREA = new Set(['floating-card']);

/** "card-title:Oat milk" → role and task */
export function splitKey(key: string): { role: string; task: string } {
  const i = key.indexOf(':');
  return i < 0 ? { role: key, task: '' } : { role: key.slice(0, i), task: key.slice(i + 1) };
}

/** What takes over from what: a row's title and the card's, the row and the card */
const PARTNER: Partial<Record<Role, Role>> = {
  row: 'card',
  card: 'row',
  // (What's seen of the card, cut by its scrollers: the row takes over from it too.)
  'card-shown': 'row',
  'row-title': 'card-title',
  'card-title': 'row-title',
};

/** How far it moved, less how far the pointer did when it follows the pointer in both */
const moved = (a: Box, b: Box) => {
  const [dx, dy] = a.p && b.p ? [b.p[0] - a.p[0], b.p[1] - a.p[1]] : [0, 0];
  return Math.max(
    Math.abs(b.x - a.x - dx),
    Math.abs(b.y - a.y - dy),
    Math.abs(a.w - b.w),
    Math.abs(a.h - b.h),
  );
};

const shown = (b: Box | undefined): b is Box => !!b && b.o > 0.05 && b.w > 0 && b.h > 0;

/**
 * Frames on which a box still read where it was on the frame before, waiting for its animation to
 * start (`Box.pending` on both): the main thread's stale reading, not what's drawn. A row's glide
 * made in a long task read 631, 602, 602, 512 px while the screen showed 602, 512, … (a CDP
 * screencast; phone-resort-changed › close-back, hD5UQvqy): the held frame made the first step a
 * jump out of standing still. Such a box is placed between the frames around it, by time. The
 * first pending frame stays as read: an animation starting away from where the box was is a jump.
 * Only when that first reading had moved (read a few ms in, so it plays): one still where the box
 * was hasn't started, on the screen either. A phone's sheet closing after a long task read 362,
 * 362 (383 ms later, pending), 526, 688: placed between, the 362 made its next step a jump
 * (FqYZHFV5, phone-habit-views › go-view, phone-tools › tools-slide).
 */
export function unhold(frames: Frame[]): Frame[] {
  /** The pending run frame i is in started moving on its first frame */
  const playing = (i: number, key: string) => {
    let k = i;
    while (frames[k - 1]?.boxes[key]?.pending) k--;
    const [a, b] = [frames[k - 1]?.boxes[key], frames[k]!.boxes[key]!];
    return !!a && (['x', 'y', 'w', 'h'] as const).some((p) => Math.abs(a[p] - b[p]) > 0.5);
  };
  const held = (i: number, key: string) =>
    !!frames[i]?.boxes[key]?.pending && !!frames[i - 1]?.boxes[key]?.pending && playing(i, key);
  if (!frames.some((f, i) => Object.keys(f.boxes).some((k) => held(i, k)))) return frames;
  const out = frames.map((f) => ({ ...f, boxes: { ...f.boxes } }));
  for (let i = 1; i < frames.length; i++)
    for (const key of Object.keys(frames[i]!.boxes)) {
      if (!held(i, key)) continue;
      // From the last frame read as it was to the next one not held.
      let j = i + 1;
      while (j < frames.length && held(j, key)) j++;
      const a = out[i - 1]!.boxes[key]!;
      const b = frames[j]?.boxes[key];
      if (!b) continue;
      const [ta, tb] = [out[i - 1]!.t, frames[j]!.t];
      const f = tb > ta ? (frames[i]!.t - ta) / (tb - ta) : 1;
      const at = (p: 'x' | 'y' | 'w' | 'h') => a[p] + (b[p] - a[p]) * f;
      out[i]!.boxes[key] = {
        ...frames[i]!.boxes[key]!,
        x: at('x'),
        y: at('y'),
        w: at('w'),
        h: at('h'),
      };
    }
  return out;
}

export function analyze(
  recorded: Frame[],
  area: Recording['area'],
  { jumpPx = 6, jumpRatio = 3, edgePx = 24, longFrameMs = 50, dpr = 1 }: AnalyzeOptions = {},
): Finding[] {
  const frames = unhold(recorded);
  const findings: Finding[] = [];
  /** How long frame i took, if it took too long */
  const long = (i: number) => {
    const dt = frames[i]!.t - (frames[i - 1]?.t ?? frames[i]!.t);
    const busy = frames[i]!.busy ?? 0;
    return dt > longFrameMs ? dt : busy > BUSY_MS ? busy : 0;
  };
  /** How long the frame before or after frame i stalled, if one did (STALL_MS) */
  const stalledNear = (i: number) => {
    const took = (j: number) =>
      j < 1 || j >= frames.length
        ? 0
        : Math.max(frames[j]!.t - frames[j - 1]!.t, frames[j]!.busy ?? 0);
    const most = Math.max(took(i - 1), took(i + 1));
    return most >= STALL_MS ? most : 0;
  };
  /** How long a frame takes when none is dropped: the recording's usual one */
  const gaps = frames
    .slice(1)
    .map((f, i) => f.t - frames[i]!.t)
    .filter((d) => d > 0)
    .sort((a, b) => a - b);
  // (At most 60 Hz's: on a runner that misses every other vsync the usual frame is 33 ms, each one a
  // dropped frame, and a fade over two of them read as one frame's step, phone-tools, xKnVB8aJ.)
  const vsync = Math.min(gaps[Math.floor(gaps.length / 2)] ?? 1000 / 60, 1000 / 60);
  // Scrollers stopping between device pixels on a frame they moved on.
  const off = (v: number) => Math.abs(v * dpr - Math.round(v * dpr)) > 0.02;
  const fractioned = new Set<string>();
  for (let i = 1; i < frames.length; i++)
    for (const [name, [top, left]] of Object.entries(frames[i]!.scrolls ?? {})) {
      const was = frames[i - 1]!.scrolls?.[name];
      if (!was || fractioned.has(name) || (was[0] === top && was[1] === left)) continue;
      if (!off(top) && !off(left)) continue;
      fractioned.add(name);
      findings.push({
        kind: long(i) ? 'jank' : 'fraction',
        key: `scroll:${name}`,
        frame: i,
        t: frames[i]!.t,
        amount: Math.max(Math.abs(top - was[0]), Math.abs(left - was[1])),
        detail: `scrolled to ${top.toFixed(2)}, ${left.toFixed(2)} px, between device pixels (×${dpr})`,
      });
    }
  const keys = new Set(
    frames.flatMap((f) => Object.keys(f.boxes)).filter((k) => !PATH_ONLY.has(splitKey(k).role)),
  );
  // Under a pixel away and back: frames i-1 and i+1 the same, i a little off both.
  const sides = ['x', 'y', 'w', 'h'] as const;
  for (const key of keys)
    for (let i = 1; i + 1 < frames.length; i++) {
      const [a, b, c] = [frames[i - 1]!, frames[i]!, frames[i + 1]!].map((f) => f.boxes[key]);
      if (!shown(a) || !shown(b) || !shown(c)) continue;
      const step = Math.max(...sides.map((k) => Math.abs(b[k] - a[k])));
      const back = Math.max(...sides.map((k) => Math.abs(c[k] - a[k])));
      if (step < 0.25 || step >= 1 || back > 0.01) continue;
      const side = sides.find((k) => Math.abs(b[k] - a[k]) === step)!;
      findings.push({
        kind: long(i) || long(i + 1) ? 'jank' : 'jitter',
        key,
        frame: i,
        t: frames[i]!.t,
        amount: step,
        detail: `off by ${step.toFixed(2)} px for a frame (${side}), then back`,
      });
      break;
    }
  /** How fast it moved into frame i, in px per ms (frames don't all take as long) */
  const speed = (key: string, i: number) => {
    const a = frames[i - 1]?.boxes[key];
    const b = frames[i]?.boxes[key];
    if (!a || !b) return 0;
    return moved(a, b) / Math.max(1, frames[i]!.t - frames[i - 1]!.t);
  };
  /**
   * How long frame i took, if it missed a vsync and `key` moves on the same way after it: a
   * motion going on, not a snap. A curve that starts fast (a menu's 120 ms close on EASE.sheet)
   * covers 330 of 404 px in a 33 ms first frame and 61 px in the next, 5.6× as fast per ms, where
   * at 60 Hz its first two frames are as fast: the dropped frame, not the code (phone-undo's
   * menu-again on a busy runner, bfn1Sr2G).
   */
  const missed = (key: string, i: number) => {
    const dt = frames[i]!.t - (frames[i - 1]?.t ?? frames[i]!.t);
    const [a, b, c] = [frames[i - 1]?.boxes[key], frames[i]?.boxes[key], frames[i + 1]?.boxes[key]];
    if (dt < 1.5 * vsync || !a || !b || !shown(c)) return 0;
    const sides = (['x', 'y', 'w', 'h'] as const).map((k) => [b[k] - a[k], c[k] - b[k]] as const);
    const [step, next] = sides.reduce((m, s) => (Math.abs(s[0]) > Math.abs(m[0]) ? s : m));
    return step * next > 0 ? dt : 0;
  };
  /** Partly out of the area (off screen, under a sticky header): where rows come and go */
  const nearEdge = (b: Box) =>
    b.y < area.y + edgePx ||
    b.y + b.h > area.y + area.h - edgePx ||
    b.x < area.x + edgePx ||
    b.x + b.w > area.x + area.w - edgePx;
  /** Its kind: the role, and for the phone bar's parts what part (`nav:item`, `nav:button`) */
  const kindOf = (key: string) => {
    const { role, task } = splitKey(key);
    return role === 'nav' ? `nav:${splitKey(task).role}` : role;
  };
  /**
   * How far (dx, dy) what carries `key` moved into frame i: the farthest of its kind shown on frames
   * i-1 and i, if all of them that moved went one way (one layer moving them all). Not the nearest:
   * `unhold` puts a held frame's boxes partway along, so a row beside it read 20 px of the layer's
   * 267 (phone-list-switch › go-recent).
   */
  const carriedBy = (key: string, i: number): [number, number] | null => {
    const kind = kindOf(key);
    const shifts: [number, number][] = [];
    for (const [k, a] of Object.entries(frames[i - 1]!.boxes)) {
      const b = frames[i]!.boxes[k];
      if (k === key || !shown(a) || !shown(b) || kindOf(k) !== kind) continue;
      const s: [number, number] = [b.x - a.x, b.y - a.y];
      if (Math.hypot(...s) > 0.5) shifts.push(s);
    }
    const way = (v: number) => (Math.abs(v) < 0.5 ? 0 : Math.sign(v));
    const one = (n: 0 | 1) => new Set(shifts.map((s) => way(s[n])).filter(Boolean)).size <= 1;
    if (!shifts.length || !one(0) || !one(1)) return null;
    return shifts.reduce((m, s) => (Math.hypot(...s) > Math.hypot(...m) ? s : m));
  };
  /**
   * Gone with the phone bar's closing card, all of its items at once, so with none left to tell how
   * far they went (`carriedBy`): Browse's five lists at the card's foot, 165 px down on a close's
   * first moving frame that came one vsync late (phone-undo › menu-again). They ride on the card's
   * top edge. Only on such a frame, with the card still well on its way after it (one that snaps shut,
   * or all but, is a pop: this close goes on by a third of that step, the fastest, `missed`'s, by a
   * fifth), and only what that takes past the card's foot whole.
   */
  const leftWithCard = (key: string, i: number) => {
    const [a, b] = [frames[i - 1]!.boxes, frames[i]!.boxes];
    const [from, to] = [a['nav:surface'], b['nav:surface']];
    if (kindOf(key) !== 'nav:item' || !shown(from) || !shown(to)) return false;
    if (Object.keys(b).some((k) => kindOf(k) === 'nav:item' && shown(b[k]))) return false;
    const step = to.y - from.y;
    const next = (frames[i + 1]?.boxes['nav:surface']?.y ?? to.y) - to.y;
    if (!missed('nav:surface', i) || next <= Math.max(jumpPx, step / 10)) return false;
    return a[key]!.y + step >= Math.max(from.y + from.h, to.y + to.h);
  };

  for (const key of keys) {
    const { role, task } = splitKey(key);
    const partner = PARTNER[role as Role];
    const partnerKey = partner ? `${partner}:${task}` : null;
    for (let i = 1; i < frames.length; i++) {
      const prev = frames[i - 1]!.boxes[key];
      const cur = frames[i]!.boxes[key];
      const t = frames[i]!.t;
      if (shown(prev) && shown(cur)) {
        const d = moved(prev, cur);
        const v = speed(key, i);
        // (Handed over on the next frame: as fast as it goes on in the one taking over, a card's
        // title into its row's as both glide with the list after a busy frame, 8VaLVKxs.)
        const next = frames[i + 1];
        const into =
          partnerKey && next && !shown(next.boxes[key]) && shown(next.boxes[partnerKey])
            ? moved(cur, next.boxes[partnerKey]) / Math.max(1, next.t - t)
            : 0;
        const around = Math.max(speed(key, i - 1), speed(key, i + 1), into);
        const edge =
          !WITH_AREA.has(role) && !OVER_AREA.has(role) && (nearEdge(prev) || nearEdge(cur));
        if (d > jumpPx && v > jumpRatio * around && !edge) {
          // (What moves with the area glides by FLIP, whose first frame is where it was however
          // long that frame took: there a jump is one, also on a dropped frame. Unless it fades
          // as it moves: the phone's header sliding away or back (header-away.ts), a Web
          // Animation that goes on with the clock, so a long frame skips ahead on its curve.)
          const dropped = WITH_AREA.has(role) && cur.o === prev.o ? 0 : long(i) || missed(key, i);
          const stall = dropped ? 0 : stalledNear(i);
          findings.push({
            kind: dropped || stall ? 'jank' : 'jump',
            key,
            frame: i,
            t,
            amount: Math.round(d),
            detail:
              (dropped ? `on a frame that took ${Math.round(dropped)} ms: ` : '') +
              (stall ? `next to a frame that stalled ${Math.round(stall)} ms: ` : '') +
              `moved ${Math.round(d)} px in one frame (${fmt(v)} px/ms; ${fmt(around)} on the frames around it): ${describe(prev, cur)}`,
          });
        }
        const dO = Math.abs(cur.o - prev.o);
        // (A fade goes on while a frame is dropped: the bar's 160 ms one lost 0.63 over a 100 ms
        // frame, path-phone-note, TX8PYoCt. So over one missed vsync: the phone bar's 120 ms
        // fade as a drag starts lost 0.62 in 33 ms, 0.36 a frame, phone-drag-grouped, 9vH17IhQ;
        // not a pop, which stands where it went.)
        const dt = t - frames[i - 1]!.t;
        const vsyncs = Math.max(1, Math.round(dt / vsync));
        const after = frames[i + 1]?.boxes[key];
        // (Or fading out, and gone the next frame: a sheet's items as it closes, xKnVB8aJ.)
        const goesOn = after
          ? (after.o - cur.o) * (cur.o - prev.o) > 0
          : !!frames[i + 1] && cur.o < prev.o;
        const late = long(i) || (vsyncs > 1 && goesOn && dO / vsyncs <= 0.5 ? dt : 0);
        if (dO > 0.5)
          findings.push({
            kind: late ? 'jank' : 'flash',
            key,
            frame: i,
            t,
            amount: Math.round(dO * 100) / 100,
            detail:
              (late ? `on a frame that took ${Math.round(late)} ms: ` : '') +
              `opacity ${prev.o.toFixed(2)} → ${cur.o.toFixed(2)} in one frame`,
          });
        continue;
      }
      // Appeared (or disappeared): handed off from (to) its partner, or a pop.
      const came = !shown(prev) && shown(cur);
      const went = shown(prev) && !shown(cur);
      if (!came && !went) continue;
      const box = (came ? cur : prev)!;
      // The partner on the other side of the change: the one it takes over from, or hands over to.
      const other = partnerKey
        ? came
          ? frames[i - 1]!.boxes[partnerKey]
          : frames[i]!.boxes[partnerKey]
        : undefined;
      const otherBefore = partnerKey ? frames[i - 1]!.boxes[partnerKey] : undefined;
      const otherNow = partnerKey ? frames[i]!.boxes[partnerKey] : undefined;
      // A real handoff: the partner goes as this comes (or comes as this goes).
      const handoff = came
        ? shown(otherBefore) && !shown(otherNow)
        : !shown(otherBefore) && shown(otherNow);
      if (handoff && shown(other)) {
        // Said once, by the one that takes over.
        if (went) continue;
        // Titles: where the letters are, and how big. A row and its card: their top and height
        // (a row has no background, so its sides don't show; the card's do, wherever they are).
        const d =
          role === 'row' || role === 'card'
            ? Math.max(Math.abs(box.y - other.y), Math.abs(box.h - other.h))
            : Math.max(
                Math.abs(box.x - other.x),
                Math.abs(box.y - other.y),
                Math.abs(box.h - other.h),
              );
        // (As far as the one taking over goes on the next frame anyway: it's moving there. Or as
        // the one handing over went on the frame before: both glide with the list, the row out
        // of sight a frame on, 8VaLVKxs.)
        const going =
          1.5 *
          Math.max(speed(came ? key : partnerKey!, i + 1), speed(came ? partnerKey! : key, i - 1)) *
          (frames[i]!.t - frames[i - 1]!.t);
        if (d > Math.max(jumpPx, going))
          findings.push({
            kind: long(i) ? 'jank' : 'handoff',
            key,
            frame: i,
            t,
            amount: Math.round(d),
            detail: `${came ? 'took over from' : 'handed over to'} ${partnerKey} ${Math.round(d)} px away: ${describe(other, box)}`,
          });
        continue;
      }
      if (i === 0 || box.o < 0.9 || nearEdge(box)) continue;
      // The bar's buttons, hidden in one frame as the floating search comes loose (frames[i].searchLifted). Not its card or the card's rows: the search takes their
      // place, and one of them gone where it isn't is still a pop.
      if (went && kindOf(key) === 'nav:button' && frames[i]!.searchLifted) continue;
      // Gone past an edge (or come in from one) between two frames, at its own speed: the rows a
      // card growing past the screen slides out of sight, 50 px a frame (path-desktop-huge,
      // z782Reux). As far as it went on the frame before (after), and half as far again.
      const reach = 1.5 * speed(key, came ? i + 1 : i - 1) * (frames[i]!.t - frames[i - 1]!.t);
      if (
        reach &&
        nearEdge({
          ...box,
          x: box.x - reach,
          y: box.y - reach,
          w: box.w + 2 * reach,
          h: box.h + 2 * reach,
        })
      )
        continue;
      // Or carried past an edge on the frame its layer started to move, so with no speed of its
      // own yet: as far as the farthest of its kind that stayed in sight went on that frame. (Go
      // to's Inbox · Today · Upcoming, at the card's foot, went 248 px down past the screen's in
      // a card's close's first moving frame; Inbox and Upcoming were let off by the screen's
      // sides, Today in the middle "popped", phone-menus › menu-outside on busy runners, 4skIKqmA.)
      const shift = carriedBy(key, i);
      if (
        shift &&
        nearEdge({
          ...box,
          x: box.x + (came ? -shift[0] : shift[0]),
          y: box.y + (came ? -shift[1] : shift[1]),
        })
      )
        continue;
      if (went && leftWithCard(key, i)) continue;
      // Grown from nothing, or shrunk to it (uncovered by an edge, as Undo's ends): not a pop.
      if (box.w < 12 || box.h < 4) continue;
      // Titles come and go with their row or card; only the row and the card themselves count.
      if (role === 'row-title' || role === 'card-title') continue;
      // A task's card over its row comes as its row's strip and goes as it, over the row, the
      // same title in it (FloatTaskCard's ride, azenI0jP): the row there, at its top and height,
      // takes over (from) it where it is.
      // A new task's goes into the row it was added as, whichever that is, and comes growing
      // from the line where its row will be.
      const at = frames[came ? i : i - 1]!.boxes;
      const rows =
        role !== 'float'
          ? []
          : task === 'new'
            ? Object.keys(at)
                .filter((k) => k.startsWith('row:'))
                .map((k) => at[k])
            : [at[`row:${task}`]];
      if (
        rows.some(
          (row) =>
            shown(row) &&
            Math.max(Math.abs(row.y - box.y), Math.abs(row.h - box.h)) <= Math.max(2, jumpPx / 4),
        )
      )
        continue;
      const grows = frames[i + 1]?.boxes[key];
      if (role === 'float' && task === 'new' && came && grows && grows.h > box.h) continue;
      findings.push({
        kind: long(i) ? 'jank' : 'pop',
        key,
        frame: i,
        t,
        amount: Math.round(box.o * 100) / 100,
        detail: `${came ? 'appeared' : 'disappeared'} at full opacity at ${Math.round(box.x)},${Math.round(box.y)} (${Math.round(box.w)}×${Math.round(box.h)})`,
      });
    }
  }
  // An open card at rest holds all it shows: its title seen past its edge ran over the rows below
  // (a title longer than the screen).
  const last = frames.at(-1);
  if (last)
    for (const [key, seen] of Object.entries(last.boxes)) {
      const { role, task } = splitKey(key);
      const card = last.boxes[`card:${task}`];
      if (role !== 'card-seen' || !card) continue;
      const out = Math.max(card.y - seen.y, seen.y + seen.h - (card.y + card.h));
      if (out > 1)
        findings.push({
          kind: 'spill',
          key: `card-title:${task}`,
          frame: frames.length - 1,
          t: last.t,
          amount: Math.round(out),
          detail: `its title shows ${Math.round(out)} px past the card's edge`,
        });
    }
  findings.push(...titlePath(frames, longFrameMs));
  // What a View Transition drew (Back's nudge) isn't what the boxes say: not judged.
  const drawnByVt = (i: number) => !!(frames[i]?.vt || frames[i - 1]?.vt);
  const movedByResize = (f: Finding) =>
    f.kind === 'jump' && !!frames[f.frame]?.resized && splitKey(f.key).role.startsWith('row');
  return group(findings.filter((f) => !drawnByVt(f.frame) && !movedByResize(f))).sort(
    (a, b) => a.frame - b.frame || b.amount - a.amount,
  );
}

/**
 * The title of a task opening or closing in place, as it's seen: the card's first line while the
 * card is shown, else the row's. It has to move as one smooth path from where the row has it to
 * where the card has it (and back), whatever the title's length or the row's place (CpuTJZ63):
 * - where the card takes over from the row (or hands back), its first line is where the row's
 *   was, give or take the step of the frames around it;
 * - no step is far bigger than the steps before and after it (`STEP_PX`, `STEP_RATIO`), and the
 *   path never turns back;
 * - the card's edge never cuts its first line, and what's under the title is never seen over it.
 * Each is said once per task and recording, on the first frame it happens.
 */
export function titlePath(frames: Frame[], longFrameMs = 50): Finding[] {
  /** A step bigger than this (px) may be a jump… */
  const STEP_PX = 2;
  /** …when it's this many times as fast as the steps before and after it */
  const STEP_RATIO = 2.5;
  /** Smaller turns are rounding */
  const TURN_PX = 0.75;
  /** A second input turns it around within this many frames (its first frame takes a while) */
  const TURN_FRAMES = 8;
  const findings: Finding[] = [];
  const tasks = new Set(
    frames.flatMap((f) =>
      Object.keys(f.boxes)
        .filter((k) => k.startsWith('card-title:'))
        .map((k) => splitKey(k).task),
    ),
  );
  for (const task of tasks) {
    const said = new Set<string>();
    const say = (rule: string, kind: FindingKind, i: number, amount: number, detail: string) => {
      if (said.has(rule)) return;
      said.add(rule);
      const dt0 = frames[i]!.t - (frames[i - 1]?.t ?? frames[i]!.t);
      const dt = dt0 > longFrameMs || (frames[i]!.busy ?? 0) <= BUSY_MS ? dt0 : longFrameMs + 1;
      findings.push({
        kind: dt > longFrameMs && kind === 'title' ? 'jank' : kind,
        key: `title:${task}`,
        frame: i,
        t: frames[i]!.t,
        amount: Math.round(amount * 10) / 10,
        detail: (dt > longFrameMs ? `on a frame that took ${Math.round(dt)} ms: ` : '') + detail,
      });
    };
    // The title seen on each frame.
    const seen = frames.map((f) => {
      const card = f.boxes[`card:${task}`];
      const title = f.boxes[`card-title:${task}`];
      if (shown(card) && shown(title)) return { from: 'card' as const, b: title, card };
      const row = f.boxes[`row-title:${task}`];
      return shown(row) ? { from: 'row' as const, b: row, card: undefined } : null;
    });
    const step = (i: number) => {
      const [a, b] = [seen[i - 1], seen[i]];
      if (!a || !b) return null;
      return {
        dx: b.b.x - a.b.x,
        dy: b.b.y - a.b.y,
        dh: b.b.h - a.b.h,
        dt: Math.max(1, frames[i]!.t - frames[i - 1]!.t),
      };
    };
    const size = (s: ReturnType<typeof step>) =>
      s ? Math.max(Math.abs(s.dx), Math.abs(s.dy), Math.abs(s.dh)) : 0;
    /** px per ms */
    const pace = (i: number) => {
      const s = step(i);
      return s ? size(s) / s.dt : 0;
    };
    /** The card's pace (px per ms) on frame i */
    const cardPace = (i: number) => {
      const [a, b] = [frames[i - 1]?.boxes[`card:${task}`], frames[i]?.boxes[`card:${task}`]];
      if (!shown(a) || !shown(b)) return 0;
      const d = Math.max(Math.abs(b.x - a.x), Math.abs(b.y - a.y), Math.abs(b.h - a.h));
      return d / Math.max(1, frames[i]!.t - frames[i - 1]!.t);
    };
    let lastTurn = null as { dx: number; dy: number } | null;
    for (let i = 1; i < frames.length; i++) {
      const s = step(i);
      const [a, b] = [seen[i - 1], seen[i]];
      if (!s || !a || !b) continue;
      const d = size(s);
      // (Its title gone from the screen on the next frame, a card's own pace goes on for it: a
      // card swiped up glides off at the screen's top, its title out of sight after one step.)
      const next = seen[i + 1] || b.from !== 'card' ? pace(i + 1) : cardPace(i + 1);
      const around = Math.max(pace(i - 1), next);
      const where = `x ${s.dx.toFixed(1)}, y ${s.dy.toFixed(1)}, size ${s.dh.toFixed(1)}`;
      if (a.from !== b.from) {
        // Changing hands: no further than the motion goes on the frames around it.
        const allowed = Math.max(1, 1.5 * around * s.dt);
        if (d > allowed)
          say(
            'handover',
            'title',
            i,
            d,
            `the ${b.from}'s title took over from the ${a.from}'s ${d.toFixed(1)} px away (${where})`,
          );
      } else if (d > STEP_PX && d / s.dt > STEP_RATIO * around)
        say(
          'jump',
          'title',
          i,
          d,
          `the ${b.from}'s title jumped ${d.toFixed(1)} px in one frame (${where}; ${(around * s.dt).toFixed(1)} px on the frames around it)`,
        );
      // Turning back: against the way it last moved.
      const turned = (now: number, before: number) =>
        Math.abs(now) > TURN_PX &&
        Math.abs(before) > TURN_PX &&
        Math.sign(now) !== Math.sign(before);
      // (Closed as it opens, opened as it closes: it goes back the way it came, from then on.)
      if (frames.slice(Math.max(0, i - TURN_FRAMES), i + 1).some((f) => f.input)) lastTurn = null;
      if (lastTurn && (turned(s.dy, lastTurn.dy) || turned(s.dx, lastTurn.dx)))
        say('turn', 'title', i, d, `the ${b.from}'s title turned back (${where})`);
      if (Math.abs(s.dx) > TURN_PX || Math.abs(s.dy) > TURN_PX)
        lastTurn = {
          dx: Math.abs(s.dx) > TURN_PX ? s.dx : (lastTurn?.dx ?? 0),
          dy: Math.abs(s.dy) > TURN_PX ? s.dy : (lastTurn?.dy ?? 0),
        };
    }
    // A new task's card has no row to come out of: its edge unfolding over the title reveals it.
    const fromRow = frames.some((f) => shown(f.boxes[`row-title:${task}`]));
    for (const [i, now] of seen.entries()) {
      if (now?.from !== 'card' || !now.card || !fromRow) continue;
      const { b, card } = now;
      const over = Math.max(card.y - b.y, b.y + b.h - (card.y + card.h));
      if (over > 1)
        say(
          'cut',
          'cut',
          i,
          over,
          `the card's edge cuts its title's first line by ${over.toFixed(1)} px`,
        );
      // What's under the title, where the card shows it, over the title's lines.
      const body = frames[i]!.boxes[`card-body:${task}`];
      // (What's seen of them: a title too tall for the card scrolls, cut at its scroller's end.)
      const lines = frames[i]!.boxes[`card-seen:${task}`] ?? frames[i]!.boxes[`card-lines:${task}`];
      if (!shown(body) || !lines) continue;
      const top = Math.max(body.y, card.y);
      const bottom = Math.min(body.y + body.h, card.y + card.h);
      const into = Math.min(lines.y + lines.h, bottom) - Math.max(lines.y, top);
      if (bottom - top > 0.5 && into > 1)
        say(
          'overlap',
          'overlap',
          i,
          into,
          `what's under the title shows ${into.toFixed(1)} px over its lines (opacity ${body.o.toFixed(2)})`,
        );
    }
  }
  return findings;
}

/**
 * One finding for what moved together: the same kind on the same frame by the same change (rows
 * pushed down at once, a scroll), and an element with its own title. The first key stands for
 * them; the rest are in `also`.
 */
function group(findings: Finding[]): Finding[] {
  const groups = new Map<string, Finding>();
  for (const f of findings) {
    const change = f.detail.slice(f.detail.lastIndexOf(':') + 1).trim();
    const id = `${f.kind}|${f.frame}|${change}`;
    const g = groups.get(id);
    if (!g) groups.set(id, { ...f });
    else (g.also ??= []).push(f.key);
  }
  return [...groups.values()].map((g) =>
    g.also ? { ...g, detail: `${g.detail} (with ${g.also.length} more)` } : g,
  );
}

const fmt = (n: number) => (n >= 1 ? n.toFixed(1) : n.toFixed(2));

const describe = (a: Box, b: Box) => {
  const parts: string[] = [];
  const d = (n: number) => `${n > 0 ? '+' : ''}${Math.round(n)}`;
  if (Math.abs(b.x - a.x) >= 1) parts.push(`x ${d(b.x - a.x)}`);
  if (Math.abs(b.y - a.y) >= 1) parts.push(`y ${d(b.y - a.y)}`);
  if (Math.abs(b.w - a.w) >= 1) parts.push(`w ${d(b.w - a.w)}`);
  if (Math.abs(b.h - a.h) >= 1) parts.push(`h ${d(b.h - a.h)}`);
  return parts.join(', ') || 'no change';
};

/** The opacity it's shown with: its own times its ancestors' */
function opacity(el: Element) {
  let o = 1;
  // (Out of a shadow root too.)
  for (
    let e: Element | null = el;
    e && e !== document.body;
    e = e.parentElement ?? (e.parentNode instanceof ShadowRoot ? e.parentNode.host : null)
  ) {
    const s = getComputedStyle(e);
    o *= Number(s.opacity);
    if (s.visibility === 'hidden' || s.display === 'none') return 0;
    if (o < 0.01) return 0;
  }
  return o;
}

const boxOf = (el: Element): Box => {
  const r = el.getBoundingClientRect();
  // What's seen of it, when a clip cuts it to less (/dev/title's `layers`: inset(top right bottom
  // left …) in px), also mid-animation (a Web Animation's clip isn't in the element's style).
  const clip = /^inset\((.*)\)$/.exec(getComputedStyle(el).clipPath);
  if (clip) {
    // px, %, or calc(100% - …px) (Undo's ends, cut from the far side)
    const values =
      clip[1]!
        .split(' round ')[0]!
        .trim()
        .match(/calc\([^)]*\)|\S+/g) ?? [];
    const at = (i: number, size: number) => {
      const v = values[i] ?? values[i < 2 ? 0 : i - 2] ?? '0';
      const calc = /calc\(100% - ([-+\d.eE]+)px\)/.exec(v);
      if (calc) return size - parseFloat(calc[1]!);
      return v.endsWith('%') ? (size * parseFloat(v)) / 100 : parseFloat(v) || 0;
    };
    const [t, right, b, l] = [
      at(0, r.height),
      at(1, r.width),
      at(2, r.height),
      values.length > 3 ? at(3, r.width) : at(1, r.width),
    ];
    return {
      x: r.x + l,
      y: r.y + t,
      w: Math.max(0, r.width - l - right),
      h: Math.max(0, r.height - t - b),
      o: opacity(el),
    };
  }
  return { x: r.x, y: r.y, w: r.width, h: r.height, o: opacity(el) };
};

/**
 * Where a title's text is, as seen: from its left edge, a box as tall as its font around the middle
 * of its first line. The same for a field (the card's title being edited) and plain text (a row's,
 * whose box is taller than its text), so a handoff between them compares the letters.
 */
function textBoxOf(el: Element): Box {
  const s = getComputedStyle(el);
  const font = parseFloat(s.fontSize);
  const lineHeight = s.lineHeight === 'normal' ? font * 1.2 : parseFloat(s.lineHeight);
  const r = el.getBoundingClientRect();
  // Scaled while it glides (morph.ts): the font as shown.
  const scale = el instanceof HTMLElement && el.offsetHeight ? r.height / el.offsetHeight : 1;
  let left: number;
  let middle: number;
  let width: number;
  if (el instanceof HTMLTextAreaElement || el instanceof HTMLInputElement) {
    const px = (v: string) => parseFloat(v) * scale;
    left = r.left + px(s.borderLeftWidth) + px(s.paddingLeft);
    middle = r.top + px(s.borderTopWidth) + px(s.paddingTop) + (lineHeight * scale) / 2;
    width = r.width - px(s.paddingLeft) - px(s.paddingRight);
  } else {
    // The text's own lines: a range over the element's contents also gives the boxes of the
    // elements in it (a cut title is a block two lines tall), whose middle isn't a line's.
    const range = document.createRange();
    const lines: DOMRect[] = [];
    const walker = document.createTreeWalker(el, NodeFilter.SHOW_TEXT);
    for (let n = walker.nextNode(); n; n = walker.nextNode()) {
      if (!n.textContent?.trim()) continue;
      range.selectNodeContents(n);
      lines.push(...[...range.getClientRects()].filter((l) => l.width > 0));
    }
    const first = lines.reduce<DOMRect | undefined>(
      (a, l) => (!a || l.top < a.top ? l : a),
      undefined,
    );
    if (!first) return boxOf(el);
    left = Math.min(...lines.filter((l) => Math.abs(l.top - first.top) < 2).map((l) => l.left));
    middle = first.top + first.height / 2;
    width = Math.max(...lines.map((l) => l.right)) - left;
  }
  const h = font * scale;
  return { x: left, y: middle - h / 2, w: width, h, o: opacity(el) };
}

/**
 * The first line of what `root` shows when it has no text (an empty description's placeholder):
 * its first element with a box, as tall as a line.
 */
function firstLine(root: Element | null): Box | null {
  for (let el = root?.firstElementChild; el; el = el.firstElementChild) {
    const r = el.getBoundingClientRect();
    if (r.height <= 0 || r.width <= 0) continue;
    if (el.firstElementChild && el.firstElementChild.getBoundingClientRect().top <= r.top + 1)
      continue;
    return { x: r.x, y: r.y, w: r.width, h: Math.min(r.height, 20), o: opacity(el as HTMLElement) };
  }
  return null;
}

/** The first line of text in `root`, as shown (null: none) */
function firstText(root: Element | null): Box | null {
  if (!root) return null;
  const walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT, {
    acceptNode: (n) => (n.textContent?.trim() ? NodeFilter.FILTER_ACCEPT : NodeFilter.FILTER_SKIP),
  });
  const node = walker.nextNode();
  if (!node?.parentElement) return null;
  const range = document.createRange();
  range.selectNodeContents(node);
  const first = [...range.getClientRects()].find((r) => r.width > 0);
  if (!first) return null;
  return {
    x: first.x,
    y: first.y,
    w: first.width,
    h: first.height,
    o: opacity(node.parentElement),
  };
}

/**
 * Where everything is now: each task's row and title, the card open in place and its title, keyed
 * by role and the task's title (`titleOf`). Only what's on screen.
 */
/** A View Transition is running (its pseudo-elements' animations) */
const inViewTransition = () =>
  document
    .getAnimations()
    .some((a) =>
      (a.effect as KeyframeEffect | null)?.pseudoElement?.startsWith('::view-transition'),
    );

/** Where the lists, the board and the sheets are scrolled to */
function sampleScrolls(): Record<string, [number, number]> {
  const found: Record<string, [number, number]> = {};
  const scrollers = document.querySelectorAll<HTMLElement>(
    'main .overflow-y-auto, [data-testid=board], [data-sheet-scroll]',
  );
  scrollers.forEach((el, i) => {
    const name = el.dataset.testid ?? el.closest('[data-testid]')?.getAttribute('data-testid');
    found[`${name ?? 'scroller'}#${i}`] = [el.scrollTop, el.scrollLeft];
  });
  return found;
}

const everywhere = (selector: string) => [...document.querySelectorAll(selector)];

/** What's seen of `el`, cut by every element between it and `root` that clips what it holds */
function seenIn(el: Element, root: Element): Box | null {
  const r = el.getBoundingClientRect();
  let [top, bottom, left, right] = [r.top, r.bottom, r.left, r.right];
  for (let p = el.parentElement; p && p !== root; p = p.parentElement) {
    const s = getComputedStyle(p);
    if (s.overflowY === 'visible' && s.overflowX === 'visible') continue;
    const b = p.getBoundingClientRect();
    [top, bottom, left, right] = [
      Math.max(top, b.top),
      Math.min(bottom, b.bottom),
      Math.max(left, b.left),
      Math.min(right, b.right),
    ];
  }
  if (bottom <= top || right <= left) return null;
  return { x: left, y: top, w: right - left, h: bottom - top, o: 1 };
}

/** Where the pointer is (its last move), while a recording runs */
let pointer: [number, number] | undefined;
const trackPointer = (e: PointerEvent) => (pointer = [e.clientX, e.clientY]);
/** (A finger's moves too: a card pulled down by touch, whose moves aren't always pointer events) */
const trackTouch = (e: TouchEvent) => {
  const t = e.touches[0];
  if (t) pointer = [t.clientX, t.clientY];
};

/**
 * A phone menu's item by what it shows, not its id: the stage's lists and places get new ids on
 * every load, so a finding on one never matched across motion.spec's runs and never failed (Tools'
 * lists going at full opacity, red in every run of phone-tools › tools-lists).
 */
export function navItemKey(item: string, el: Element) {
  return `nav:item:${item.replace(
    /[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/g,
    () => el.textContent?.trim() || '?',
  )}`;
}

export function sample(titleOf: (id: string) => string): Record<string, Box> {
  const boxes: Record<string, Box> = {};
  /** Keys found in a view's cross-fading copy (`data-motion-ghost`; none any more) */
  const ghosted = new Set<string>();
  const vw = innerWidth;
  const vh = innerHeight;
  // What pending animations move (Box.pending): few, if any, on a frame.
  const waiting = document
    .getAnimations()
    .flatMap((a) =>
      a.pending && a.effect instanceof KeyframeEffect && a.effect.target ? [a.effect.target] : [],
    );
  const add = (key: string, el: Element | null | undefined, text = false) => {
    if (!el) return;
    const b: Box = text ? textBoxOf(el) : boxOf(el);
    if (waiting.some((t) => t.contains(el))) b.pending = true;
    // (Dragged: a task's copy; a bar's card pulled down by its grip, BlcFu6D2.)
    if (pointer && el.closest('.drag-lift, [data-pulled]')) b.p = pointer;
    if (b.w <= 0 || b.h <= 0 || b.y > vh || b.y + b.h < 0 || b.x > vw || b.x + b.w < 0) return;
    // Two of a kind (a row being replaced by itself): the one shown most. But a view's copy
    // cross-fading with it (`data-motion-ghost`; the calendar's days once did) sits a few px apart: there it's
    // where the eye sees it, the two weighed by how much each is shown (taking the more shown one
    // made a jump on the frame they cross).
    const had = boxes[key];
    const copy = !!el.closest('[data-motion-ghost]');
    if (had && (copy || ghosted.has(key))) {
      const sum = had.o + b.o;
      const mix = (p: 'x' | 'y' | 'w' | 'h') =>
        sum > 0 ? (had[p] * had.o + b[p] * b.o) / sum : had[p];
      boxes[key] = { x: mix('x'), y: mix('y'), w: mix('w'), h: mix('h'), o: Math.max(had.o, b.o) };
      return;
    }
    if (copy) ghosted.add(key);
    if (had && had.o >= b.o) return;
    boxes[key] = b;
  };
  for (const el of everywhere('main [data-task-id]')) {
    const id = el.getAttribute('data-task-id')!;
    const title = titleOf(id);
    if (el.matches('[data-testid=inline-detail]')) {
      add(`card:${title}`, el);
      // What's seen of it, cut by what scrolls around it too: a board column's scroller shrank under
      // a long card closing and cut it off at once (1uUcIOju), which its own box doesn't show.
      const main = el.closest('main');
      const cut = main && seenIn(el, main);
      if (cut) {
        const own = boxOf(el);
        const top = Math.max(own.y, cut.y);
        const bottom = Math.min(own.y + own.h, cut.y + cut.h);
        if (bottom > top) boxes[`card-shown:${title}`] = { ...own, y: top, h: bottom - top };
      }
      const field = el.querySelector('[data-detail-title]');
      add(`card-title:${title}`, field, true);
      // For titlePath: all its lines, and the first line of what's under it.
      add(`card-lines:${title}`, field);
      // (What's seen of them: cut by what scrolls between them and the card.)
      if (field) {
        const seen = seenIn(field, el);
        if (seen) boxes[`card-seen:${title}`] = seen;
      }
      // (Phones: the title is in the card's scroller too, what's under it in data-inline-body.)
      const scroll =
        el.querySelector('[data-inline-body]') ?? el.querySelector('[data-testid=inline-scroll]');
      // (Text, or an empty description's placeholder above it: whichever is higher.)
      const under = [firstText(scroll), firstLine(scroll)]
        .filter((b): b is Box => !!b)
        .sort((a, b) => a.y - b.y)[0];
      if (under) boxes[`card-body:${title}`] = under;
    } else if (el.matches('[data-testid=task]')) {
      add(`row:${title}`, el);
      // Its own title, not a subtask's (they're inside it).
      const own = [...el.querySelectorAll('[data-title-area]')].find(
        (t) => t.closest('[data-task-id]') === el,
      );
      add(`row-title:${title}`, own, true);
    }
  }
  // A task's card over its row (FloatTaskCard, 2c), by its task: its box (what its clip shows),
  // which comes and goes as its row's strip. (Not its title: it rides on the card, see
  // e2e-motion/title-glide.spec.ts.) Beside its task
  // (a board's floating card, the calendar's): one card, switching glides it to the other task
  // (its box; the content changes hands as one fades out and the other in).
  // A new task's (L2LOsbUH): one, its title changing as it's written.
  for (const el of document.querySelectorAll<HTMLElement>('[data-float-card][data-float-task]'))
    add(
      el.dataset.sideOfCard
        ? 'float:card'
        : el.matches('[data-testid=new-task-card]')
          ? 'float:new'
          : `float:${titleOf(el.dataset.floatTask!)}`,
      el,
    );
  // The phone's bar: its surface (the pill, or the menu's card it grows into), its buttons and
  // the menu's items.
  add('nav:surface', document.querySelector('[data-nav-surface]'));
  for (const el of document.querySelectorAll('[data-nav-button]'))
    add(`nav:button:${el.getAttribute('data-nav-button')}`, el);
  // The copy of the bar's buttons fading out as it swaps them (mobile-nav/pill's fadeCopy): the same
  // buttons, going.
  for (const el of document.querySelectorAll('[data-nav-ghost]'))
    add(`nav:button:${el.getAttribute('data-nav-ghost')}`, el);
  // (Not the cards kept built but hidden, `content-visibility: hidden` in MobileNavMenu: they aren't
  // drawn. Counted, Places' tool row "popped" in Go to once Places got shorter, 2pooJP48.)
  for (const el of document.querySelectorAll('[data-nav-item]'))
    if (el.checkVisibility()) add(navItemKey(el.getAttribute('data-nav-item')!, el), el);
  // Anything else a scenario watches: by its data-probe name (the chrome: panels, buttons).
  for (const el of document.querySelectorAll('[data-testid=habit]'))
    add(`habit:${el.getAttribute('aria-label') ?? ''}`, el);
  // The filter bar's chips (they make room for its reset): by their start (the dot, the
  // icon), as a chip's own width changes with what it shows (its count, or its ×).
  for (const el of everywhere('[data-testid=done-filter-chip]'))
    add(`chip:${el.querySelector('.truncate')?.textContent?.trim()}`, el.firstElementChild ?? el);
  // A menu's chip (Tags, Assigned to) says what's chosen and swaps its icon: by its own name, and
  // by where it starts, a square as tall as it at its left edge. Its width is its label's: picking
  // a tag turns "Tags" into "breakfast" in one frame, a change of what it says, not a motion (a
  // 19 px width jump while it slid with the bar, yD5kUbJV).
  for (const el of everywhere('[data-testid=tags-filter], [data-testid=assignee-filter]')) {
    const key = `chip:${el.getAttribute('data-testid')}`;
    add(key, el);
    const b = boxes[key];
    if (b) boxes[key] = { ...b, w: Math.min(b.w, b.h) };
  }
  // The page header's buttons (they make room for the filter's field).
  for (const el of everywhere('header > [data-testid]'))
    add(`header:${el.getAttribute('data-testid')}`, el);
  for (const el of document.querySelectorAll('[data-testid=due-editor], [data-testid=place-sheet]'))
    add(el.hasAttribute('data-due-panel') ? 'due-panel' : el.getAttribute('data-testid')!, el);
  // The details beside the list (a setting): the panel, and its task's title.
  for (const el of document.querySelectorAll('[data-testid=detail-panel]')) {
    add('detail-panel', el);
    add('panel-title', el.querySelector('[data-detail-title]'), true);
  }
  for (const el of everywhere('[data-probe]')) add(`probe:${el.getAttribute('data-probe')}`, el);
  // The list pane's heading: the pane's edge as the eye sees it, gliding with the sidebar (the
  // pane's own box takes its place at once and fills the stage, where edges aren't checked, and
  // its edge glides on a layer). Where it starts only. Keyed by its words: another page's title
  // (Habits ↔ a list) is another one, which glides with the pane's edge from its own place, not
  // from where the old page's was (WyIEcUxi).
  const paneTitle = document.querySelector('[data-slot=sidebar-inset] header h1');
  const paneKey = `pane-title:${paneTitle?.textContent?.trim() ?? ''}`;
  add(paneKey, paneTitle, true);
  if (boxes[paneKey]) boxes[paneKey].w = 1;
  // A new task's card: by the title written in it, which its row will have.
  const fresh = document.querySelector('main [data-testid=new-task-card]');
  const field = fresh?.querySelector('[data-detail-title]');
  const written = fresh ? writtenIn(fresh) : '';
  // One floating over the page (phones: on the keyboard, AdUlO6IO): only where it is, as it
  // unfolds and folds away on its own instead of taking over from a row.
  const floating = document.querySelector('[data-testid=new-task-card][data-floating]');
  if (floating) add('floating-card', floating);
  if (fresh && written) {
    add(`card:${written}`, fresh);
    add(`card-title:${written}`, field, true);
  }
  return boxes;
}

/** The title written in a new task's card */
function writtenIn(card: Element) {
  const field = card.querySelector('[data-detail-title]');
  return (
    (field instanceof HTMLTextAreaElement || field instanceof HTMLInputElement
      ? field.value
      : field?.textContent) ?? ''
  ).trim();
}

/**
 * How long something that goes by itself has left (`data-not-motion`, TimeLeft.svelte): waited for,
 * the card it's on was gone, and the next step found nothing to swipe away
 */
const countdown = (a: Animation) =>
  a.effect instanceof KeyframeEffect && !!a.effect.target?.closest('[data-not-motion]');

/** Every animation is done and nothing has moved for `still` frames (at most `timeout` ms) */
export function settled(
  titleOf: (id: string) => string,
  { still = 20, timeout = 30_000 } = {},
): Promise<void> {
  return new Promise((resolve) => {
    const start = performance.now();
    let last = '';
    let same = 0;
    const tick = () => {
      const now = JSON.stringify([sample(titleOf), sampleScrolls()]);
      const running = document
        .getAnimations()
        .some((a) => a.playState === 'running' && !scrollDriven(a) && !countdown(a));
      same = now === last && !running ? same + 1 : 0;
      last = now;
      if (same >= still || performance.now() - start > timeout) done();
      else frame = requestAnimationFrame(tick);
    };
    let frame = requestAnimationFrame(tick);
    // (By the clock too: a browser that draws no frames calls no tick, and it waited for good.)
    const limit = setTimeout(() => done(), timeout);
    const done = () => {
      clearTimeout(limit);
      cancelAnimationFrame(frame);
      resolve();
    };
  });
}

/** Records every frame from `start` until `stop`, which waits for things to settle first. */
/** Whether another animation of the same element moves what `effect` (an added one) adds to */
function stacked(a: Animation, effect: KeyframeEffect, props: Set<string>) {
  const el = effect.target!;
  // (Or its own style, which the page may set while it plays: a dragged habit's.)
  if (
    !effect.pseudoElement &&
    el instanceof HTMLElement &&
    [...props].some((p) =>
      el.style.getPropertyValue(p.replace(/[A-Z]/g, (c) => `-${c.toLowerCase()}`)),
    )
  )
    return true;
  return el.getAnimations().some((b) => {
    const e = b.effect;
    return (
      b !== a &&
      e instanceof KeyframeEffect &&
      e.pseudoElement === effect.pseudoElement &&
      e.getKeyframes().some((k) => [...props].some((p) => p in k))
    );
  });
}

export class Probe {
  #frames: Frame[] = [];
  #frame = 0;
  #start = 0;
  #action = '';
  #speed = 1;
  #stopSampling = () => {};
  /** Animations looked at already, and what `#uncomposited` found */
  #seen = new WeakSet<Animation>();
  #mainThread: Finding[] = [];
  /**
   * A clip animated together with what the compositor can't play next to it (a background colour)
   * waits for the page's main thread, the clip with it: on a busy frame it stands still while the
   * transforms and fades go on (0s9XKDiv). The samples, read on the main
   * thread, can't see that; the keyframes can.
   */
  /**
   * A card in place (what's in it, its background layer) is drawn by its animations, played by the
   * compositor: under them, its own style must be where they end. A phone's compositor let go of an
   * opening card a frame before the page tidied it up, and that frame showed what was under the
   * animations, the card cut to its row's shape with its background clear (wIUz2uPa). The
   * samples, read on the main thread, see the animations' values; the inline style shows it.
   */
  #underneath(effect: KeyframeEffect) {
    const el = effect.target;
    if (!(el instanceof HTMLElement) || effect.pseudoElement || !el.closest('[data-place-card]'))
      return;
    const fill = effect.getTiming().fill;
    if (fill !== 'both' && fill !== 'forwards') return;
    const frames = effect.getKeyframes();
    const end = frames[frames.length - 1];
    if (!end) return;
    const scratch = document.createElement('div').style;
    const same = (prop: string, a: string, b: string) => {
      scratch.setProperty(prop, a);
      const x = scratch.getPropertyValue(prop);
      scratch.setProperty(prop, b);
      return x === scratch.getPropertyValue(prop);
    };
    for (const [key, value] of Object.entries(end)) {
      if (['offset', 'computedOffset', 'easing', 'composite'].includes(key)) continue;
      const prop = key.replace(/[A-Z]/g, (c) => `-${c.toLowerCase()}`);
      const under = el.style.getPropertyValue(prop);
      if (typeof value !== 'string' || !under || same(prop, under, value)) continue;
      // (By its task's title: its id is new on every run, and a finding fails only when every
      // run has it.)
      const id = el.closest('[data-task-id]')?.getAttribute('data-task-id');
      this.#mainThread.push({
        kind: 'underneath',
        key: `${el.tagName.toLowerCase()}${id ? `:${this.titleOf(id)}` : ''}`,
        frame: this.#frames.length,
        t: Math.max(0, performance.now() - this.#start),
        amount: 1,
        detail: `${prop} under its animation is ${under}, where it ends ${value}: a frame drawn without the animation shows it there`,
      });
      return;
    }
  }
  #uncomposited() {
    for (const a of document.getAnimations()) {
      if (this.#seen.has(a)) continue;
      this.#seen.add(a);
      const effect = a.effect;
      if (!(effect instanceof KeyframeEffect) || !effect.target?.closest('main')) continue;
      this.#underneath(effect);
      const props = new Set(
        effect
          .getKeyframes()
          .flatMap((k) => Object.keys(k))
          .filter((k) => !['offset', 'computedOffset', 'easing', 'composite'].includes(k)),
      );
      // Added to what's under it with nothing under it: played on the main thread for nothing
      // (stackOn). The list pane stood still beside the sliding sidebar while a long list was
      // drawn, then jumped (XCzX6yva).
      if (effect.composite !== 'replace' && !stacked(a, effect, props)) {
        const el = effect.target;
        this.#mainThread.push({
          // (Everywhere since a6V0YwV6: rows, habits, drags and the phone's bar too.)
          kind: 'uncomposited',
          key: `${el.tagName.toLowerCase()}${effect.pseudoElement ?? ''}:${[...props].join(',')}`,
          frame: this.#frames.length,
          t: Math.max(0, performance.now() - this.#start),
          amount: 1,
          detail: `${[...props].join(', ')} animated with composite ${effect.composite}, with nothing under it to add to: played on the main thread, it stands still on a busy frame`,
        });
      }
      if (!props.has('clipPath')) continue;
      const others = [...props].filter((p) => !COMPOSITED_WITH_CLIP.includes(p));
      const round = effect
        .getKeyframes()
        .some((k) => typeof k.clipPath === 'string' && roundInPercent(k.clipPath));
      if (!others.length && !round) continue;
      const el = effect.target;
      const id = el.closest('[data-task-id]')?.getAttribute('data-task-id');
      this.#mainThread.push({
        // (Everywhere since fc3RfHbj: folds, a new task's card and the chrome too.)
        kind: 'uncomposited',
        key: `${el.tagName.toLowerCase()}${effect.pseudoElement ?? ''}:${
          id
            ? this.titleOf(id)
            : (el.getAttribute('data-testid') ?? el.getAttribute('class')?.split(' ')[0] ?? '')
        }`,
        frame: this.#frames.length,
        t: Math.max(0, performance.now() - this.#start),
        amount: others.length || 1,
        detail: others.length
          ? `clip-path animated with ${others.join(', ')}: played on the main thread, it stands still on a busy frame`
          : 'clip-path inset() in % with round corners: played on the main thread, it stands still on a busy frame',
      });
    }
  }
  #input = false;
  /** The gesture's second input (its next frame says so): what moved may turn back there */
  input() {
    this.#input = true;
  }

  constructor(private readonly titleOf: (id: string) => string) {}

  get recording() {
    return this.#frame !== 0;
  }

  start(action: string, speed: number) {
    cancelAnimationFrame(this.#frame);
    this.#stopSampling();
    this.#frames = [];
    this.#mainThread = [];
    this.#action = action;
    this.#speed = speed;
    this.#start = performance.now();
    pointer = undefined;
    addEventListener('pointermove', trackPointer, { capture: true, passive: true });
    addEventListener('touchmove', trackTouch, { capture: true, passive: true });
    // Sampled as the frame is painted: after every requestAnimationFrame callback and its layout
    // (a ResizeObserver's turn), not in this one's (what the page's own callbacks put right before
    // the paint was read wrong: a closing card 8 px off for a frame that was never drawn).
    let at = 0;
    let height = innerHeight;
    const sentinel = document.createElement('div');
    sentinel.style.cssText =
      'position:fixed;left:-10px;top:0;width:1px;height:1px;pointer-events:none;visibility:hidden';
    document.body.append(sentinel);
    const observer = new ResizeObserver(() => {
      if (!at) return;
      // The frame's own time (what animations are computed for), not when this callback ran.
      const t = Math.max(0, at - this.#start);
      at = 0;
      // Called twice for one frame: its first sample stands.
      if (t <= (this.#frames.at(-1)?.t ?? -1)) return;
      const busy = Math.round(performance.now() - this.#start - t);
      this.#uncomposited();
      this.#frames.push({
        ...(busy > BUSY_MS ? { busy } : {}),
        t,
        boxes: sample(this.titleOf),
        scrolls: sampleScrolls(),
        ...(inViewTransition() ? { vt: true } : {}),
        ...(innerHeight !== height ? { resized: true } : {}),
        ...(document.querySelector('[data-search-lifted]') ? { searchLifted: true } : {}),
        ...(this.#input ? { input: true } : {}),
      });
      height = innerHeight;
      this.#input = false;
    });
    observer.observe(sentinel);
    this.#stopSampling = () => {
      removeEventListener('pointermove', trackPointer, { capture: true });
      removeEventListener('touchmove', trackTouch, { capture: true });
      observer.disconnect();
      sentinel.remove();
    };
    const tick = (now: number) => {
      at = now;
      sentinel.style.width = sentinel.style.width === '1px' ? '2px' : '1px';
      this.#frame = requestAnimationFrame(tick);
    };
    // The frame before anything happens.
    this.#frames.push({ t: 0, boxes: sample(this.titleOf), scrolls: sampleScrolls() });
    this.#frame = requestAnimationFrame(tick);
  }
  async stop(options?: AnalyzeOptions): Promise<Recording> {
    await settled(this.titleOf);
    cancelAnimationFrame(this.#frame);
    this.#stopSampling();
    this.#frame = 0;
    const main = document.querySelector('main')?.getBoundingClientRect();
    // (The page: the list pane's header is in it, and rows scrolled up under it are out of sight.
    // Counted from there, a row going under a header taller than `edgePx` was "seen" to pop.)
    const top = Math.max(
      main?.y ?? 0,
      document.querySelector('main header')?.getBoundingClientRect().bottom ?? 0,
    );
    const area = main
      ? { x: main.x, y: top, w: main.width, h: main.bottom - top }
      : { x: 0, y: 0, w: innerWidth, h: innerHeight };
    // The still frames at the end tell nothing.
    const frames = trimStill(this.#frames);
    return {
      action: this.#action,
      speed: this.#speed,
      frames,
      area,
      findings: [
        ...analyze(frames, area, { dpr: devicePixelRatio, ...options }),
        ...held(frames.length - 1, frames.at(-1)?.t ?? 0),
        ...this.#mainThread.splice(0),
      ],
    };
  }
}

/**
 * Animations over but still holding what they drew, once all is still: a row kept hidden or
 * faint, a block kept moved, whatever the layout says (the rows under a card opened while another
 * closed stayed hidden, 19:10 video). What ends must let go.
 */
function held(frame: number, t: number): Finding[] {
  return document.getAnimations().flatMap((a): Finding[] => {
    const effect = a.effect;
    // (Not one on a scroll timeline: scrolled to its end it reads finished, still where the
    // scroll is, which is no held motion: `scrollDriven`.)
    if (a.playState !== 'finished' || !(effect instanceof KeyframeEffect) || scrollDriven(a))
      return [];
    const { fill } = effect.getTiming();
    const el = effect.target;
    if ((fill !== 'forwards' && fill !== 'both') || !el?.closest('main')) return [];
    const props = [
      ...new Set(
        effect
          .getKeyframes()
          .flatMap((k) => Object.keys(k))
          .filter((k) => !['offset', 'computedOffset', 'easing', 'composite'].includes(k)),
      ),
    ];
    const id = el.closest('[data-task-id]')?.getAttribute('data-task-id');
    return [
      {
        kind: 'stuck',
        key: `${el.tagName.toLowerCase()}${id ? `:${id}` : ''}`,
        frame,
        t,
        amount: props.length,
        detail: `an animation over still holds ${props.join(', ')} on ${el.tagName.toLowerCase()}.${String(el.className).slice(0, 40)}`,
      },
    ];
  });
}

/** Drops the frames at the end in which nothing changed any more (keeping the first of them). */
function trimStill(frames: Frame[]) {
  let end = frames.length;
  const same = (a: Frame, b: Frame) =>
    JSON.stringify([a.boxes, a.scrolls]) === JSON.stringify([b.boxes, b.scrolls]);
  while (end > 2 && same(frames[end - 1]!, frames[end - 2]!)) end--;
  return frames.slice(0, end);
}
