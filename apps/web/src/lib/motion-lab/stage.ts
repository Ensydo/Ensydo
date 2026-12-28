/**
 * The motion lab's stage: the real app on demo data, in the /motion playground's frame or opened
 * by `pnpm motion:check`. A window named "motion-stage" boots into it instead of logging in: its
 * own database with the demo lists (scenarios.ts), no server and no sync, and device settings in
 * memory (hooks.client.ts), so nothing here touches the user's own data or settings.
 *
 * It answers to `window.motionStage` (MotionStage): speed, pause, the scenario's actions and the
 * probe (probe.ts).
 */
import {
  addAttachment,
  createComment,
  createHabit,
  createHabitCategory,
  createItem,
  createArea,
  createList,
  createSection,
  linkCode,
  newId,
  orderBetween,
  SyncEngine,
  trashTree,
  updateChecklist,
  updateItem,
  updateList,
  updateSettings,
  setPlacement,
  type Transport,
} from '@ensydo/kernel';
import { goto } from '$app/navigation';
import { resolve } from '$app/paths';
import { navigating, page } from '$app/state';
import { setAnimationSpeed, slowed } from '#lib/animation-speed.js';
import { holdEditorPreload, loadMarkdownEditor } from '#lib/markdown-editor.svelte.js';
import { activityCards } from '#lib/activity-card.svelte.js';
import { backPending } from '#lib/back.svelte.js';
import { feedback } from '#lib/feedback.svelte.js';
import { searchWarming } from '#lib/search-warm.js';
import { m } from '#lib/i18n.js';
import { flashTask } from '#lib/motion.svelte.js';
import { revealTask } from '#lib/workspace/actions.svelte.js';
import { undoable } from '#lib/undo.js';
import { prefs } from '#lib/prefs.svelte.js';
import { tunePlacing } from '#lib/details-place.js';
import { segmentOf, type VIEW_PATHS } from '#lib/routes.js';
import { DexieStorage, EnsydoDb } from '#lib/storage.js';
import { HOLD_MAX_MS, afterMotion, holdForMotion, warmCards, warmed } from '#lib/calm.js';
import { FrameMeter } from './frames';
import { addShowcase } from '#lib/showcase.js';
import { HOLD_MS } from '#lib/mobile-nav/add-drag.svelte.js';
import { localDate } from '#lib/dates.js';
import { touchOnly } from '#lib/pointer.js';
import {
  hasOverlayHost,
  imeMotion,
  imeStarted,
  keyboardOverlaid,
  setOverlayHost,
} from '#lib/keyboard.svelte.js';
import { isNative } from '#lib/native/platform.js';
import { native } from '#lib/native/bridge.js';
import { anotherDevice } from './remote';
import { seedBulk } from './bulk';
import { MemoryServer } from './memory-server';
import { openInWorker } from '#lib/open-worker.js';
import { Probe, settled, type AnalyzeOptions, type Recording } from './probe';
import { watchOverlaps, type OverlapReport } from './overlap-probe';
import { stageConfig, stageKey } from './stage-env';
import {
  COLORFUL,
  DEMO_HABITS,
  KEYBOARD_TOP,
  DEMO_LISTS,
  PATH_LISTS,
  matchesTitle,
  scenarioById,
  type DemoTask,
  type MotionAction,
  type Scenario,
} from './scenarios';

/** How long the slot bar's buttons are held before their card comes (MobileNav's HOLD_MS) */
const BAR_HOLD_MS = 420;

/** A point of a drag. `at`: the middle of what that selector finds when the drag gets there (it
 * may not be there yet when the gesture is made); x, y if it finds nothing. */
interface DragPoint {
  x: number;
  y: number;
  wait?: number;
  at?: string;
}

/** Where a drag's point is now */
function dragPoint(p: DragPoint): { x: number; y: number } {
  const r = p.at ? document.querySelector(p.at)?.getBoundingClientRect() : undefined;
  return r ? { x: r.left + r.width / 2, y: r.top + r.height / 2 } : { x: p.x, y: p.y };
}

/** How an action is done: the check does it with real input, the playground with events. */
export type Gesture =
  /** `text`: then written in the new task's title (what the tap or key opened) */
  | { type: 'tap'; x: number; y: number; text?: string }
  | { type: 'key'; key: string; text?: string }
  | { type: 'back' }
  /** Pressed at the first point, moved through the others (held `wait` ms there), let go at the
   * last */
  | { type: 'drag'; points: DragPoint[] }
  /** Done by the stage itself (`act`), not by input: a change from another device */
  | { type: 'call'; action: MotionAction }
  /** The on-screen keyboard: the window ends at `top` (px) while it's up, null once it's gone */
  | { type: 'keyboard'; top: number | null }
  /** One gesture, then `after` ms later (while what the first started still moves) the gesture
   * of `next`, as it is then. `until: 'entry'`: not before the card it opened has its history
   * entry (`MotionStage.entered`), however long that takes past `after` (a slow phone wrote it
   * later than 150 ms: Back then had nothing to close, or left the page, fl41i2A0). `until:
   * 'left'`: not before the Back that closed the card has landed (`MotionStage.left`): a tap
   * while SvelteKit still showed the card's entry wrote the card it opened over the list's entry,
   * and the next Back left the stage (ueVeDLVy). */
  | { type: 'then'; first: Gesture; next: MotionAction; after: number; until?: 'entry' | 'left' };

export interface MotionStage {
  scenario: Scenario;
  /** The demo data is there and the scenario's list is shown */
  ready: Promise<void>;
  setSpeed(speed: number): void;
  speed(): number;
  /** Pauses every running animation (motion driven by script, e.g. scrolling, goes on) */
  pause(): void;
  resume(): void;
  /** Moves paused animations on by `ms` of their own time */
  step(ms: number): void;
  /** How the action is done right now (null: it can't be, e.g. no row to switch to) */
  gesture(action: MotionAction): Gesture | null;
  /** Does the action with synthetic events */
  act(action: MotionAction): Promise<void>;
  /** Waits until nothing moves any more */
  settled(): Promise<void>;
  /** Search's warm-up is waiting for its time or under way (lib/search-warm.ts) */
  searchWarming(): boolean;
  /**
   * Plays the Android app's keyboard (ImeMotion.kt) in a browser from now on: something that rides
   * the keyboard can hold it over the page (`keyboardOverlay`) instead of the page shrinking
   */
  appKeyboard(): void;
  /**
   * The app's keyboard starts to move (`ime`): to `top` (px from the window's top; null: away),
   * `ms` long, on Android's curve, drawn as a plain panel sliding up or down. Returns whether the
   * page holds it overlaid: if not, the app's WebView shrinks to `top` now (the caller resizes).
   */
  ime(top: number | null, ms?: number): boolean;
  /** The open card has its history entry (a phone's: Back closes it), and no navigation is on
   * its way */
  entered(): boolean;
  /** The closed card's entry is gone, and no navigation is on its way */
  left(): boolean;
  /**
   * A card has only just begun riding open from its row (under a fifth of the way): `then`'s
   * second gesture waits until it's further. Due a fixed time after the first, it landed one
   * frame into a ride that began late (the editor loading on a busy runner): the card moved for
   * that frame, stood still as the close took over from there, and the probe read the one moving
   * frame between two still ones as a jump (switch-down-list, path-desktop-two, C67XP2KI).
   */
  rideJustBegun(): boolean;
  /** Lights up the first open task in sight, as a row found again is (/dev/done) */
  flash(): void;
  /** A change couldn't be saved: the app's problem banner for it (/dev/report-prompt) */
  notSaved(): void;
  /**
   * Shows the user's own change on another device (lib/own-edits.ts): the first call the task's,
   * the next while it shows the `other` task's too, folded into the same card
   */
  ownEdit(): void;
  /** Shows someone else's activity on a task of the scenario's list (ActivityCard) */
  activity(card: { title: string; body: string; task: string; by?: string }): void;
  probe: {
    start(action: string): void;
    /** A gesture's second input comes now (`then`) */
    input(): void;
    stop(options?: AnalyzeOptions): Promise<Recording>;
  };
  /** Where the title moving between a row and its card is over other text, frame by frame */
  overlaps: {
    start(): void;
    stop(): OverlapReport | null;
  };
  /** /dev/calm: how smooth an action was */
  frames: FrameMeter;
  /**
   * /dev/calm: another device changes `count` tasks and pushes them (with `realistic`; before the
   * measuring starts, as that happens on the other device)
   */
  prepareSync(count: number, added?: number): Promise<void>;
  /**
   * /dev/calm: a sync landing: with `realistic`, this app's sync pulls what `prepareSync` pushed;
   * without, `count` tasks are written to another list as a sync stores what it pulls.
   */
  syncBurst(count: number): Promise<void>;
  /**
   * With `realistic`: this app's sync pulls now, not first waiting for what moves (a sync whose
   * pull was under way when a motion began: sync-hold.spec)
   */
  syncNow(): Promise<void>;
}

/** No server: every sync fails as offline (the stage never syncs anyway). */
/**
 * How a drag gesture starts: held, then a few px at a time, so the drag (a mouse's starts after
 * 5 px) begins with the copy right under the pointer, not catching up with it in one frame.
 */
const START = [0, 2, 4, 6, 8];

/**
 * A drag that dnd-kit starts: on touch only after a 250 ms hold (lib/dnd.ts), so held there first;
 * a finger that moves sooner scrolls instead.
 */
function holdToDrag(points: DragPoint[]): DragPoint[] {
  const [first, ...rest] = points;
  if (!first || !touchOnly()) return points;
  return [{ ...first, wait: Math.max(first.wait ?? 0, 350) }, ...rest];
}

/** Who wrote the demo comments */
const ANA = '0b6f6a3e-5a8e-4f43-9a52-6d1c3a3c1a11';

const offline: Transport = {
  pull: () => Promise.reject(new TypeError('motion stage: no server')),
  push: () => Promise.reject(new TypeError('motion stage: no server')),
};
/** The same, taking the demo's attachments (DemoTask `files`) and keeping none of them */
const offlineFiles: Transport = {
  ...offline,
  files: {
    put: () => Promise.resolve(),
    get: () => Promise.reject(new TypeError('motion stage: no files')),
    copy: () => Promise.reject(new TypeError('motion stage: no files')),
  } as unknown as NonNullable<Transport['files']>,
};

/**
 * Writes the demo lists (and the title path's, when the scenario shows one of them); returns the
 * IDs by list name and the task titles by ID.
 */
async function seed(
  engine: SyncEngine,
  scenario: Scenario,
  { colorful = false, accent }: { colorful?: boolean; accent?: string } = {},
) {
  const lists = new Map<string, string>();
  const titles = new Map<string, string>();
  /** The members of the demo lists that are shared (DemoList `members`), by list ID */
  const members = new Map<string, { id: string; email: string }[]>();
  let listOrder: string | null = null;
  /** Tasks whose description ends in links to others: written once every task is there */
  const linking: { id: string; body: string; to: string[] }[] = [];
  const path = PATH_LISTS.some((l) => l.name === scenario.list) ? PATH_LISTS : [];
  // With areas of its own, a "Personal" one first: the lists that name no area show there.
  const areas = new Map<string, string>();
  if (scenario.lists?.some((l) => l.isArea))
    areas.set(
      'Personal',
      await createArea(engine, { name: 'Personal', order: orderBetween(null, 'a0') }),
    );
  for (const list of [...DEMO_LISTS, ...path, ...(scenario.lists ?? [])]) {
    listOrder = orderBetween(listOrder, null);
    if (list.isArea) {
      const area = await createArea(engine, {
        name: list.name,
        order: listOrder,
        icon: list.icon ?? null,
        color: list.color ?? null,
      });
      areas.set(list.name, area);
      lists.set(list.name, area);
      continue;
    }
    const id = await createList(engine, {
      name: list.name,
      order: listOrder,
      ...(list.inbox ? { inbox: true } : {}),
    });
    lists.set(list.name, id);
    const area = list.area ? areas.get(list.area) : undefined;
    if (area) await setPlacement(engine, id, area);
    if (list.icon || list.color)
      await updateList(engine, id, {
        icon: list.icon ?? null,
        color: list.color ?? null,
        tint: list.color ?? null,
      });
    // Shared with made-up people (no server: the stage answers `membersOf` itself)
    const people = new Map(
      (list.members ?? []).map((name) => [
        name,
        { id: crypto.randomUUID(), email: `${name.toLowerCase()}@example.com` },
      ]),
    );
    if (people.size) members.set(id, [...people.values()]);
    if (list.layout === 'board') await updateList(engine, id, { layout: 'board' });
    const look = colorful ? COLORFUL.lists[list.name] : undefined;
    if (look?.color) await updateList(engine, id, { ...look, tint: look.color });
    let order: string | null = null;
    const add = async (t: DemoTask, section: string | null, parent: string | null = null) => {
      order = orderBetween(order, null);
      const day = (add: number) => {
        const d = new Date();
        d.setDate(d.getDate() + add);
        return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
      };
      const due =
        t.in !== undefined
          ? day(t.in)
          : t.due === 'today'
            ? day(0)
            : t.due === 'tomorrow'
              ? day(1)
              : t.due;
      const taskId = await createItem(engine, id, {
        title: t.title,
        order,
        ...(t.body ? { body: t.body } : {}),
        ...(t.note ? { kind: 'note' as const } : {}),
        ...(t.priority ? { priority: t.priority } : {}),
        ...(t.tags || (colorful && COLORFUL.tags[t.title])
          ? {
              tags: [
                ...new Set([...(t.tags ?? []), ...((colorful && COLORFUL.tags[t.title]) || [])]),
              ],
            }
          : {}),
        ...(due ? { start: { date: due, time: t.time ?? null } } : {}),
        ...(t.deadline !== undefined ? { deadline: { date: day(t.deadline), time: null } } : {}),
        ...(t.repeat ? { repeat: { freq: t.repeat, interval: 1 } } : {}),
        ...(t.reminder && due ? { reminders: [-30] } : {}),
        ...(t.reminder && !due && t.deadline !== undefined
          ? { deadlineReminders: [-24 * 60 + 9 * 60] }
          : {}),
        ...(t.assignee && people.has(t.assignee) ? { assignee: people.get(t.assignee)!.id } : {}),
        ...(t.duration ? { duration: t.duration } : {}),
        ...(t.done ? { completedAt: new Date().toISOString() } : {}),
        ...(section ? { section } : {}),
        ...(parent ? { parent } : {}),
      });
      titles.set(taskId, t.title);
      for (let i = 0; i < (t.files ?? 0); i++)
        await addAttachment(engine, taskId, {
          name: ['contract.pdf', 'photo.jpg', 'notes.txt', 'statement.pdf'][i % 4]!,
          type: 'application/octet-stream',
          data: new Uint8Array(16),
        });
      if (t.links || t.body?.includes('{{'))
        linking.push({ id: taskId, body: t.body ?? '', to: t.links ?? [] });
      for (let i = 0; i < (t.comments ?? 0); i++)
        await createComment(engine, taskId, {
          body: `Comment ${i + 1}: worker started, see https://example.com/session/${i + 1} for what it did and what's left`,
          author: ANA,
          createdAt: new Date(Date.now() - (t.comments! - i) * 6e4).toISOString(),
        });
      for (const sub of t.subtasks ?? []) await add({ title: sub }, section, taskId);
      if (t.checklist) {
        await updateItem(engine, taskId, { checklistMode: true });
        let line: string | null = null;
        for (const c of t.checklist) {
          line = orderBetween(line, null);
          await updateChecklist(engine, taskId, {
            [await newId()]: {
              text: c.text,
              order: line,
              ...(c.done ? { done: new Date().toISOString() } : {}),
            },
          });
        }
      }
    };
    for (const t of list.tasks ?? []) await add(t, null);
    let sectionOrder: string | null = null;
    for (const s of list.sections ?? []) {
      sectionOrder = orderBetween(sectionOrder, null);
      const sectionId = await createSection(engine, id, { name: s.name, order: sectionOrder });
      for (const t of s.tasks) await add(t, sectionId);
    }
  }
  for (const { id, body, to } of linking) {
    const link = (title: string) => {
      const target = [...titles].find(([, t]) => t === title)?.[0];
      return target ? `${location.origin}/t/${linkCode(target)}` : null;
    };
    const links = to.flatMap((title) => link(title) ?? []);
    // (`{{title}}` in its text: a link to that task there.)
    const text = body.replace(/\{\{(.+?)\}\}/g, (_, title: string) => link(title) ?? title);
    await updateItem(engine, id, { body: [text, ...links].join(' ') });
  }
  // Habits for the Habits view (a scenario's `view: 'habits'`).
  // The last two in a category, the others without one.
  const evening = await createHabitCategory(engine, { name: 'Evening', order: 'a0' });
  const morning = scenario.habitsCategorized
    ? await createHabitCategory(engine, { name: 'Morning', order: orderBetween(null, 'a0') })
    : null;
  let habitOrder: string | null = null;
  for (const [i, name] of DEMO_HABITS.entries()) {
    habitOrder = orderBetween(habitOrder, null);
    await createHabit(engine, {
      name,
      order: habitOrder,
      startDate: new Date(Date.now() - 30 * 864e5).toISOString().slice(0, 10),
      category: i >= DEMO_HABITS.length - 2 ? evening : morning,
      ...(colorful ? { color: COLORFUL.habits[i] ?? null } : {}),
    });
  }
  for (const h of scenario.habitsIn ?? []) {
    habitOrder = orderBetween(habitOrder, null);
    await createHabit(
      engine,
      {
        name: h.name,
        order: habitOrder,
        startDate: new Date(Date.now() - 30 * 864e5).toISOString().slice(0, 10),
        mode: h.mode ?? 'together',
      },
      lists.get(h.list) ?? null,
    );
  }
  if (scenario.showcase) {
    // The showcase project (Settings → Add the showcase), as on a real account: its lists by name
    const made = await addShowcase(engine, {
      today: localDate(),
      author: ANA,
      locale: 'en',
      lastListOrder: listOrder,
    });
    const names = ['Showcase', 'Dates & reminders', 'Organising', 'Notes & comments', 'Board'];
    made.lists.forEach((id, i) => names[i] && lists.set(names[i], id));
  }
  if (colorful)
    await updateSettings(engine, { tagColors: COLORFUL.tagColors, ...(accent ? { accent } : {}) });
  return { lists, titles, members, listOrder };
}

/** The stages' databases: this, a stage's key and its start time */
const STAGE_DB = 'ensydo-motion-stage';
/** Deletes the stages' databases from more than a day ago (one in use then keeps going: its tab
 * is closed by now, or its delete waits until it is) */
async function forgetOldStages() {
  try {
    const all = (await indexedDB.databases?.()) ?? [];
    const before = Date.now() - 24 * 60 * 60 * 1000;
    for (const { name } of all) {
      if (!name?.startsWith(STAGE_DB)) continue;
      const at = Number(name.slice(name.lastIndexOf('-') + 1));
      // (The fixed name of before: always old)
      if (!(at > before)) indexedDB.deleteDatabase(name);
    }
  } catch {
    // (No list of databases: they stay.)
  }
}

/** Boots `app` into the stage (instead of App.boot's login). */
export async function bootStage(app: {
  me: unknown;
  db: EnsydoDb | null;
  engine: SyncEngine | null;
  screen: string;
  demo: boolean;
  /** The real App has it (the boot host's type doesn't say so): the demo's shared lists */
  membersOf?: (listId: string) => { id: string; email: string | null }[];
}) {
  const config = stageConfig();
  const scenario = scenarioById(config.scenario);
  app.demo = true;
  const cold = config.coldEditor || scenario.coldEditor;
  if (cold) holdEditorPreload();
  // Its own database for each start: several stages on one page would seed over each other, and
  // a fixed name made a start wait for the delete of the last one's database, which the browser
  // holds back while any other tab still has it open (a lab and its "Open on its own" tab: the
  // stage never came up). Earlier starts' databases go a day later, unawaited.
  const key = stageKey();
  const name = `${STAGE_DB}${key ? `-${key}` : ''}-${Date.now()}`;
  void forgetOldStages();
  const db = new EnsydoDb(name);
  const userId = crypto.randomUUID();
  const masterKey = crypto.getRandomValues(new Uint8Array(32));
  // /dev/calm: a server in memory (or none: every sync fails as offline)
  const server = config.realistic ? new MemoryServer(userId) : null;
  const engine = await SyncEngine.create({
    storage: new DexieStorage(db),
    transport:
      server?.transport() ??
      ((scenario.lists ?? []).some((l) =>
        [...(l.tasks ?? []), ...(l.sections ?? []).flatMap((x) => x.tasks)].some((t) => t.files),
      )
        ? offlineFiles
        : offline),
    userId,
    masterKey: masterKey.slice(),
    ...(server ? { openRecords: openInWorker } : {}),
    // As the app's sync (sync-loop.svelte.ts): merged after a motion playing now.
    beforeMerge: (held) => holdForMotion(undefined, HOLD_MAX_MS - held),
  });
  const { lists, titles, members, listOrder } = await seed(engine, scenario, config);
  // A big account's other tasks (vqIA5OV6): the first-frame survey's 20k.
  // (Not with `realistic`: its sync would push them all during the taps measured.)
  if (config.bulk && config.realistic)
    throw new Error('stage: bulk and realistic don’t go together');
  if (config.bulk) await seedBulk(engine, config.bulk, listOrder);
  const own = app.membersOf;
  if (members.size && own) app.membersOf = (listId) => members.get(listId) ?? own(listId);
  const listId = lists.get(scenario.list)!;
  const listView = config.listView
    ? {
        ...(scenario.listView ?? { group: 'none', sort: 'manual', dir: 'asc' }),
        ...config.listView,
      }
    : scenario.listView;
  if (listView) await updateList(engine, listId, { view: listView });
  if (config.placing) tunePlacing(config.placing);
  window.tunePlacing = tunePlacing;
  // (Read when the workspace starts, below: list IDs are only known now.)
  if (scenario.listLook)
    localStorage.setItem('ensydo:list-looks', JSON.stringify({ [listId]: scenario.listLook }));
  const remote = server ? await anotherDevice(server, engine, userId, masterKey, listId) : null;
  const startPath = scenario.view
    ? segmentOf(scenario.view as (typeof VIEW_PATHS)[number])
    : `l/${linkCode(listId)}`;
  await goto(resolve('/[...path]', { path: startPath }), {
    replace: true,
  });
  app.me = { id: userId, email: 'owl@example.com', hasPassword: true };
  app.db = db;
  app.engine = engine;

  /** A task's title by its id (one added on the stage: as its row shows it) */
  const titleOf = (id: string) => {
    const known = titles.get(id);
    if (known) return known;
    // (Its row's: the card holds no row title, and keyed by its id now and its title then, the
    // probe saw a card come and go mid-switch. Kept once found: the showcase's tasks.)
    const found = document
      .querySelector(
        `main [data-testid=task][data-task-id="${CSS.escape(id)}"] [data-testid=task-title]`,
      )
      ?.textContent?.trim();
    if (!found) return id;
    if (scenario.showcase) titles.set(id, found);
    return found;
  };
  const idOf = (title: string) =>
    [...titles].find(([, t]) => matchesTitle(t, title))?.[0] ??
    // (Tasks the stage didn't write itself, the showcase's: by their rows)
    [...document.querySelectorAll('main [data-testid=task]')]
      .find((r) =>
        matchesTitle(r.querySelector('[data-testid=task-title]')?.textContent?.trim() ?? '', title),
      )
      ?.getAttribute('data-task-id') ??
    undefined;
  const probe = new Probe(titleOf);
  let overlapWatch: ReturnType<typeof watchOverlaps> | null = null;
  /** A change from another device: written to the stage's database, as a sync writes it */
  let synced = 0;
  const fromElsewhere = async (action: MotionAction) => {
    if (action === 'sync-add') {
      const title = synced++ ? `From another device ${synced}` : 'From another device';
      // Above the list's first task (the seed's first order).
      const order = orderBetween(null, orderBetween(null, null));
      const id = await createItem(engine, listId, { title, order });
      titles.set(id, title);
    } else if (action === 'sync-remove') {
      const id = idOf(scenario.other);
      if (id) await trashTree(engine, id);
    } else if (action === 'undo-in') {
      // As a task moved to another list: Undo first, Follow to that list at the end.
      const other = [...lists].find(([name]) => name !== scenario.list)?.[1];
      undoable('Moved to another list', () => {}, {
        short: 'Moved',
        to: other ? { listId: other } : undefined,
      });
    } else if (action === 'undo-out') feedback.dismiss();
    else if (action === 'pick') {
      // A long press on its title: Chromium's is a contextmenu from a touch (a row that can't be
      // dragged: one that can is picked when let go without moving, dnd-kit's).
      const title = row(scenario.task)?.querySelector('[data-title-area]');
      const r = title?.getBoundingClientRect();
      if (title && r)
        title.dispatchEvent(
          new PointerEvent('contextmenu', {
            bubbles: true,
            cancelable: true,
            composed: true,
            clientX: r.left + 16,
            clientY: r.top + r.height / 2,
            pointerType: 'touch',
          }),
        );
    } else if (action === 'activity-in')
      stage.activity({
        title: 'Ana commented',
        body: 'Get the one in the blue carton, the other one curdles in coffee.',
        task: scenario.task,
        by: 'Ana',
      });
    else if (action === 'own-edit') stage.ownEdit();
    else if (action === 'other-list') {
      const id = lists.get(scenario.otherList!)!;
      await goto(resolve('/[...path]', { path: `l/${linkCode(id)}` }));
    } else if (action === 'reveal') {
      // As a search's pick: scrolled to the middle of the list, then lit.
      const id = idOf(scenario.other);
      if (id) revealTask(id, 0, true);
    } else if (action === 'scroll-down') {
      const scroller = document.querySelector<HTMLElement>(
        '[data-list-pane] [data-glass-scroller]',
      );
      if (scroller) {
        scroller.scrollBy({ top: 300, behavior: 'smooth' });
        await new Promise((done) => {
          scroller.addEventListener('scrollend', done, { once: true });
          setTimeout(done, 1500);
        });
      }
    } else if (action === 'board-next') {
      // The column right of the one in view, at the board's middle, as its snap leaves it.
      const board = document.querySelector<HTMLElement>('main [data-testid=board]')!;
      const b = board.getBoundingClientRect();
      const next = [...board.querySelectorAll<HTMLElement>('[data-board-column]')].find(
        (c) => c.getBoundingClientRect().left > b.left + b.width / 2,
      );
      if (next) {
        const r = next.getBoundingClientRect();
        board.scrollBy({ left: r.left + r.width / 2 - (b.left + b.width / 2), behavior: 'smooth' });
        await new Promise((done) => {
          board.addEventListener('scrollend', done, { once: true });
          setTimeout(done, 1500);
        });
      }
    } else if (action === 'reveal-back') {
      const id = idOf(scenario.task);
      if (id) revealTask(id, 0, true);
    }
  };
  const row = (title: string) => {
    const id = idOf(title);
    return id
      ? document.querySelector<HTMLElement>(
          `main [data-testid=task][data-task-id="${CSS.escape(id)}"]`,
        )
      : null;
  };
  /** Where a click on the row opens it: its title */
  const rowPoint = (title: string): Gesture | null => {
    const el = row(title);
    const target = el?.querySelector('[data-title-area]') ?? el;
    if (!target) return null;
    const r = target.getBoundingClientRect();
    // Its first line, a little in: the title's middle may be a link or a tag.
    return {
      type: 'tap',
      x: r.left + Math.min(24, r.width / 2),
      y: r.top + Math.min(12, r.height / 2),
    };
  };
  /**
   * Scrolls the list up until a tap on the row reaches it: at the bottom of a short screen (the
   * emulator's, 734 px) it lies under the phone's bar, and the tap opened nothing (67yxCtpd).
   */
  const clearOfBar = (title: string) => {
    let scroller = row(title)?.parentElement;
    while (scroller && !/auto|scroll/.test(getComputedStyle(scroller).overflowY))
      scroller = scroller.parentElement;
    for (let i = 0; scroller && i < 20; i++) {
      const at = rowPoint(title);
      if (at?.type !== 'tap' || row(title)?.contains(document.elementFromPoint(at.x, at.y))) return;
      scroller.scrollTop += 16;
    }
  };
  /** A point beside the tasks: in the list's pane, but on nothing a click does something with */
  const outsidePoint = (): Gesture | null => {
    const main = document.querySelector('main')?.getBoundingClientRect();
    if (!main) return null;
    const ok = (x: number, y: number) => {
      const el = document.elementFromPoint(x, y);
      // (Phones: the scrim over the list while a task's card is open is outside it, and so is a new
      // task's floating over the page: its place not in sight yet as + was tapped, xDzlhfj8.)
      if (el?.closest('[data-testid=float-scrim], [data-testid=new-task-scrim]')) return true;
      // (Not on the card: on desktops' boards it's in the board, in `main`.)
      return (
        !!el &&
        !!el.closest('main') &&
        !el.closest(
          'li,button,input,textarea,a,label,form,[role=dialog],[role=menu],[data-float-card]',
        )
      );
    };
    const candidates = [
      ...[0.5, 0.75, 0.25, 0.9].map((f) => [main.left + 6, main.top + main.height * f]),
      ...[0.5, 0.75, 0.25].map((f) => [main.right - 6, main.top + main.height * f]),
      [main.left + main.width / 2, main.bottom - 24],
    ] as [number, number][];
    const at = candidates.find(([x, y]) => ok(x, y));
    return at ? { type: 'tap', x: at[0], y: at[1] } : null;
  };

  const entered = () =>
    !!(page.state.sheet || page.state.layers?.length) && !navigating.to && !backPending();
  const left = () => !page.state.sheet && !navigating.to && !backPending();
  const rideJustBegun = () =>
    [...document.querySelectorAll<HTMLElement>('[data-ride-shadow]')].some((layer) => {
      const card = layer.nextElementSibling as HTMLElement | null;
      if (!card?.matches('[data-float-card]') || card.dataset.closing !== undefined) return false;
      // (Its shadow's, or with no shadow (ensydo:grow-shadow none) the card's own ride)
      const ride =
        (layer.querySelector('[data-stand-cast]') ?? layer).getAnimations()[0] ??
        card.getAnimations()[0];
      const progress = ride?.effect?.getComputedTiming().progress;
      return progress != null && progress < 0.2;
    });
  /** `then`'s `until` (e2e-motion/perform.ts waits the same way) */
  const until = async (what: 'entry' | 'left') => {
    const end = performance.now() + 10_000;
    while (!(what === 'entry' ? entered : left)()) {
      if (performance.now() > end)
        throw new Error(
          what === 'entry'
            ? 'motion stage: the card got no history entry'
            : 'motion stage: the closed card’s history entry stayed',
        );
      await new Promise((r) => requestAnimationFrame(r));
    }
  };

  /** Does a gesture with synthetic events */
  const perform = async (g: Gesture, action: MotionAction): Promise<void> => {
    if (g.type === 'call') await fromElsewhere(action);
    else if (g.type === 'then') {
      await perform(g.first, action);
      await new Promise((r) => setTimeout(r, g.after));
      if (g.until) await until(g.until);
      // (C67XP2KI: not one frame into a ride that began late.)
      for (let i = 0; i < 120 && rideJustBegun(); i++)
        await new Promise((r) => requestAnimationFrame(r));
      probe.input();
      const next = stage.gesture(g.next);
      if (next) await perform(next, g.next);
    } else if (g.type === 'back') history.back();
    else if (g.type === 'keyboard') {
      // The playground's frame shrinks (no frame: a page can't resize its own window).
      // Back to its own height after (the lab's, inline: cleared, a frame is 150 px high).
      const frame = window.frameElement as HTMLElement | null;
      if (frame) {
        frame.dataset.height ??= frame.style.height;
        frame.style.height = g.top === null ? frame.dataset.height : `${g.top}px`;
        if (g.top === null) delete frame.dataset.height;
      }
    } else if (g.type === 'drag') await drag(g.points, () => probe.input());
    else if (g.type === 'key') {
      const target = document.activeElement ?? document.body;
      const init = { key: g.key, code: g.key, bubbles: true, cancelable: true };
      target.dispatchEvent(new KeyboardEvent('keydown', init));
      target.dispatchEvent(new KeyboardEvent('keyup', init));
    } else tap(g.x, g.y);
    if ((g.type === 'tap' || g.type === 'key') && g.text) await write(g.text);
  };

  let paused: Animation[] = [];
  const stage: MotionStage = {
    scenario,
    ready: (async () => {
      // MainApp mounts when the screen is ready; wait for the scenario's task to show.
      app.screen = 'ready';
      const start = performance.now();
      const ready = () =>
        scenario.view === 'habits'
          ? [...document.querySelectorAll('[data-testid=habit]')].some((c) =>
              c.textContent?.includes(scenario.task),
            )
          : scenario.view === 'calendar'
            ? document.querySelector('[data-testid=calendar-page] [data-cal-body]')
            : scenario.view === 'activity'
              ? document.querySelector('[data-testid=feed-card]')
              : row(scenario.task);
      while (!ready() && performance.now() - start < 15_000)
        await new Promise((r) => setTimeout(r, 50));
      // The rows in sight drawn before the list is scrolled: until then each has a one-line row's
      // height (content-visibility, layout.css). Scrolled in the frame they came in, those above
      // kept it, scrolled a frame later they had their own: the list started at one of two places.
      if (scenario.rowAt || scenario.scrollBy || scenario.scrollToEnd)
        await settled(titleOf, { still: 10, timeout: 5000 });
      if (scenario.rowAt)
        row(scenario.task)?.scrollIntoView({ block: scenario.rowAt, behavior: 'instant' });
      if (scenario.rowAt === 'end') clearOfBar(scenario.task);
      if (scenario.scrollBy) {
        for (let p = row(scenario.task)?.parentElement; p; p = p.parentElement)
          if (/auto|scroll/.test(getComputedStyle(p).overflowY)) {
            p.scrollTop = scenario.scrollBy;
            break;
          }
      }
      if (scenario.scrollToEnd) {
        const el = row(scenario.task);
        el?.scrollIntoView({ block: 'end', behavior: 'instant' });
        for (let p = el?.parentElement; p; p = p.parentElement)
          if (/auto|scroll/.test(getComputedStyle(p).overflowY)) {
            p.scrollTop = p.scrollHeight;
            break;
          }
      }
      // What a task's card loads the first time it opens, so that isn't recorded as dropped frames
      // (unless /dev/calm asks for it not to be loaded).
      if (!cold) await loadMarkdownEditor();
      // A task's details built ahead (WarmCard): as the app does it, before anyone taps.
      if (warmCards()) await Promise.race([warmed, new Promise((r) => setTimeout(r, 5000))]);
      await settled(titleOf, { still: 10, timeout: 5000 });
    })(),
    frames: new FrameMeter(),
    async prepareSync(count, added) {
      if (remote) await remote.prepare(count, added);
    },
    async syncNow() {
      if (remote) await engine.sync();
    },
    async syncBurst(count) {
      // As the app's sync does it (app.svelte.ts): with calm on, after the motion.
      if (remote) return afterMotion().then(() => engine.sync());
      const other = [...lists].find(([name]) => name !== scenario.list)?.[1] ?? listId;
      for (let i = 0; i < count; i++)
        await createItem(engine, other, {
          title: `Synced ${++synced}`,
          order: orderBetween(null, null),
        });
    },
    setSpeed(speed) {
      prefs.animationSpeed.current = String(speed);
      setAnimationSpeed(speed);
    },
    speed: () => Number(prefs.animationSpeed.current) || 1,
    pause() {
      paused = document.getAnimations().filter((a) => a.playState === 'running');
      for (const a of paused) a.pause();
    },
    resume() {
      for (const a of paused) if (a.playState === 'paused') a.play();
      paused = [];
    },
    step(ms) {
      for (const a of document.getAnimations())
        if (a.playState === 'paused' && typeof a.currentTime === 'number')
          a.currentTime = a.currentTime + ms;
    },
    gesture(action) {
      switch (action) {
        case 'open':
          return rowPoint(scenario.task);
        case 'switch': {
          // (On the other row, not on a control of the open card over it: a desktop's card over
          // the rows below it took the tap on its own bottom row, its place or When chip. Where
          // the card covers the row's title, a part of it that shows; covered whole, a part of
          // the card there that does nothing, as the tap did before the card grew its band.)
          const at = rowPoint(scenario.other);
          if (at?.type !== 'tap') return at;
          const hit = (x: number, y: number) => document.elementFromPoint(x, y);
          const onCard = (x: number, y: number) => !!hit(x, y)?.closest('[data-float-card]');
          if (!onCard(at.x, at.y)) return at;
          const el = row(scenario.other);
          const box = (el?.querySelector('[data-title-area]') ?? el)?.getBoundingClientRect();
          if (!el || !box) return at;
          const xs = [at.x, box.left + box.width / 2, box.right - 24];
          for (let y = box.top + 4; y < box.bottom - 2; y += 4)
            for (const x of xs)
              if (!onCard(x, y) && el.contains(hit(x, y))) return { type: 'tap', x, y };
          const control = (x: number, y: number) =>
            !!hit(x, y)?.closest(
              'button, a, input, textarea, [contenteditable=true], :is([role=button], [role=checkbox], [role=link], [role=menuitem], [role=combobox])',
            );
          if (!control(at.x, at.y)) return at;
          for (let y = box.top + 4; y < box.bottom - 2; y += 4)
            for (const x of xs) if (!control(x, y)) return { type: 'tap', x, y };
          return at;
        }
        case 'close-reopen':
          if (!document.querySelector('[data-float-card]')) return null;
          return {
            type: 'then',
            first:
              scenario.viewport === 'phone' ? { type: 'back' } : { type: 'key', key: 'Escape' },
            next: 'tap-title',
            after: 120 / stage.speed(),
            ...(scenario.viewport === 'phone' ? { until: 'left' as const } : {}),
          };
        case 'open-close': {
          const at = rowPoint(scenario.task);
          if (!at) return null;
          return {
            type: 'then',
            first: at,
            next: scenario.viewport === 'phone' ? 'close-back' : 'close-escape',
            after: 150 / stage.speed(),
            ...(scenario.viewport === 'phone' ? { until: 'entry' as const } : {}),
          };
        }
        case 'open-switch': {
          const at = rowPoint(scenario.task);
          if (!at) return null;
          return { type: 'then', first: at, next: 'switch', after: 150 / stage.speed() };
        }
        case 'delete': {
          const more = [
            ...document.querySelectorAll<HTMLElement>(
              '[data-float-card] [data-testid=detail-more]',
            ),
          ].find((b) => b.getClientRects().length > 0);
          const at = middleOf(more ?? null);
          if (!at) return null;
          return { type: 'then', first: at, next: 'delete-tile', after: 400 / stage.speed() };
        }
        case 'pick':
          return row(scenario.task) && !document.querySelector('[data-testid=batch-bar]')
            ? { type: 'call', action }
            : null;
        case 'pick-other':
          return document.querySelector('[data-testid=batch-bar]')
            ? rowPoint(scenario.other)
            : null;
        case 'unpick':
          return middleOf(document.querySelector('[data-testid=batch-clear]'));
        case 'batch-done': {
          const at = middleOf(document.querySelector('[data-testid=batch-more]'));
          if (!at) return null;
          return { type: 'then', first: at, next: 'batch-done-item', after: 400 / stage.speed() };
        }
        case 'batch-done-item':
          // (Phones: Mark as done is the menu's first item.)
          return middleOf(document.querySelector('[role=menu] [role=menuitem]'));
        case 'delete-tile':
          return middleOf(
            [...document.querySelectorAll<HTMLElement>('[data-testid=detail-delete]')].find(
              (b) => b.getClientRects().length > 0,
            ) ?? null,
          );
        case 'close-switch':
          if (!document.querySelector('[data-float-card]')) return null;
          return {
            type: 'then',
            first:
              scenario.viewport === 'phone' ? { type: 'back' } : { type: 'key', key: 'Escape' },
            next: 'switch',
            after: 120 / stage.speed(),
            ...(scenario.viewport === 'phone' ? { until: 'left' as const } : {}),
          };
        case 'tap-title': {
          // Its row's title, where a tap opens it again: the row is back in the list under the
          // card as it closes (unseen until the card has shrunk into it), and the closing card
          // takes no taps (inert). Else the open card's title.
          const id = idOf(scenario.task);
          const field =
            row(scenario.task)?.querySelector('[data-title-area]') ??
            document.querySelector(
              `[data-float-card][data-float-task="${CSS.escape(id ?? '')}"] [data-detail-title]`,
            );
          if (!field) return null;
          const r = field.getBoundingClientRect();
          return {
            type: 'tap',
            x: r.left + Math.min(24, r.width / 2),
            y: r.top + Math.min(10, r.height / 2),
          };
        }
        case 'close-escape':
          return { type: 'key', key: 'Escape' };
        case 'close-back':
          // Only when opening it added an entry (phones; a new task's card: a layer): else Back
          // leaves the page.
          return page.state.sheet || page.state.layers?.length ? { type: 'back' } : null;
        case 'close-outside':
          return outsidePoint();
        case 'new': {
          // The first one not added yet.
          const shown = [...document.querySelectorAll('main [data-testid=task-title]')].map((t) =>
            t.textContent?.trim(),
          );
          const text = scenario.newTitles?.find((t) => !shown.includes(t));
          if (!text) return null;
          // Desktop: T, with nothing under the pointer (a card at the end of the list's tasks
          // without a section).
          if (scenario.viewport === 'desktop') return { type: 'key', key: 't', text };
          const fab = document.querySelector('[data-testid=fab-add]')?.getBoundingClientRect();
          if (!fab) return null;
          return { type: 'tap', x: fab.left + fab.width / 2, y: fab.top + fab.height / 2, text };
        }
        case 'new-inbox': {
          // Desktop: I, a new task for the Inbox in a card over the page.
          if (scenario.viewport !== 'desktop') return null;
          const shown = [...document.querySelectorAll('main [data-testid=task-title]')].map((t) =>
            t.textContent?.trim(),
          );
          const text = scenario.newTitles?.find((t) => !shown.includes(t));
          return text ? { type: 'key', key: 'i', text } : null;
        }
        case 'add-enter':
          return { type: 'key', key: 'Enter' };
        case 'keyboard-up':
          return scenario.viewport === 'phone' ? { type: 'keyboard', top: KEYBOARD_TOP } : null;
        case 'keyboard-down':
          return scenario.viewport === 'phone' ? { type: 'keyboard', top: null } : null;
        case 'close-save':
          // In the card in place or the one floating over its row (outside <main> since 2c: for a
          // while phone-card-bar's ✓ was never tapped, fl41i2A0).
          return middleOf(
            [
              ...document.querySelectorAll<HTMLElement>(
                ':is(main, [data-float-card]) [data-testid=detail-save]',
              ),
            ].find((b) => b.getClientRects().length > 0) ?? null,
          );
        case 'plan-key':
          return scenario.viewport === 'desktop' ? { type: 'key', key: 'p' } : null;
        case 'plan-button':
          return middleOf(
            document.querySelector('[data-testid=calendar-toolbar] [data-testid=calendar-plan]'),
          );
        case 'plan-close':
          return middleOf(document.querySelector('[data-testid=calendar-plan-close]'));
        case 'calendar-menu':
          return middleOf(document.querySelector('[data-testid=calendar-menu]'));
        case 'plan-switch':
          return middleOf(
            document.querySelector('[data-testid=calendar-phone-menu] [data-testid=calendar-plan]'),
          );
        case 'plan-done':
          return middleOf(document.querySelector('[data-testid=calendar-plan-done]'));
        case 'plan-sheet':
          return middleOf(document.querySelector('[data-testid=calendar-plan-open]'));
        case 'plan-pick':
          return middleOf(
            document.querySelector('[data-testid=calendar-plan-sheet] [data-testid=tray-task]'),
          );
        case 'place-cancel':
          return middleOf(document.querySelector('[data-testid=calendar-place-cancel]'));
        case 'menu-go':
        case 'menu-places':
          return middleOf(document.querySelector(`[data-nav-button=${action.slice(5)}]`));
        case 'menu-view':
          // (The slot bar has no View: the list's header has it, beside its ⋯.)
          return middleOf(document.querySelector('main [data-testid=view-options]'));
        case 'slot-hold': {
          // Pressed and held still past the bar's hold (MobileNav's HOLD_MS, 420 ms): the slot's
          // card comes up; let go where it was, it stays open.
          const at = middleOf(document.querySelector('[data-nav-button=slot-0]'));
          if (at?.type !== 'tap') return null;
          return { type: 'drag', points: [{ ...at, wait: BAR_HOLD_MS + 250 }, at] };
        }
        case 'menu-again':
          return middleOf(document.querySelector('[data-nav-button][aria-expanded=true]'));
        case 'menu-other':
          return middleOf(document.querySelector('[data-nav-button][aria-expanded=false]'));
        case 'menu-outside': {
          // Above the card, at the screen's left edge: outside every item's band.
          const card = document.querySelector('[data-nav-surface]')?.getBoundingClientRect();
          if (!card || card.top < 80) return null;
          return { type: 'tap', x: 12, y: card.top - 60 };
        }
        case 'menu-pull-back':
        case 'menu-pull': {
          // Down from the open card's grip (Search's has none: its top), slowly, held still before
          // letting go (no flick): a little springs back, 60% of the card's height closes it
          // (lib/sheet's settleSheet).
          const card = document.querySelector('[role=menu][data-testid^=nav-menu-]');
          const grip = document.querySelector('[data-testid=nav-grip]')?.getBoundingClientRect();
          const top = grip?.height ? grip : card?.getBoundingClientRect();
          if (!top || !card) return null;
          const x = top.left + top.width / 2;
          const y = grip?.height ? top.top + top.height / 2 : top.top + 6;
          // (A little: past Chromium's ~15 px before it sends a move, short of 30%.)
          const by = action === 'menu-pull' ? card.getBoundingClientRect().height * 0.6 : 40;
          const points: { x: number; y: number; wait?: number }[] = [0, 0.25, 0.5, 0.75, 1].map(
            (f) => ({ x, y: y + by * f }),
          );
          points[points.length - 1]!.wait = 200;
          return { type: 'drag', points };
        }
        case 'menu-grow': {
          // Browse at its first height: up from its grip slowly to the screen's top (no flick),
          // held, let go: the card follows the finger up to its tall height and rests there
          // (lib/mobile-nav/menu's browseMove, Cf39MnzJ).
          const grip = document.querySelector('[data-testid=nav-grip]')?.getBoundingClientRect();
          if (!grip?.height || !document.querySelector('[data-testid=nav-menu-places]'))
            return null;
          const x = grip.left + grip.width / 2;
          const y = grip.top + grip.height / 2;
          const points: { x: number; y: number; wait?: number }[] = Array.from(
            { length: 13 },
            (_, i) => ({ x, y: y - (y - 8) * (i / 12) }),
          );
          points[points.length - 1]!.wait = 200;
          return { type: 'drag', points };
        }
        case 'fab-hold': {
          // Pressed and held still past HOLD_MS, then let go where it was.
          const f = document.querySelector('[data-testid=fab-add]')?.getBoundingClientRect();
          if (!f) return null;
          const at = { x: f.left + f.width / 2, y: f.top + f.height / 2 };
          return { type: 'drag', points: [{ ...at, wait: HOLD_MS + 250 }, at] };
        }
        case 'fab-note':
          // (The hold menu's Note, FFDjCKKn; the sheet's while its code hasn't loaded.)
          return middleOf(
            document.querySelector('[data-testid=hold-note]') ??
              document.querySelector('[data-testid=fab-add-note]'),
          );
        case 'header-more':
          return middleOf(document.querySelector('[data-header-more]'));
        case 'header-page':
          return middleOf(document.querySelector('[data-testid=list-sheet-move]'));
        case 'fab-drag': {
          // From + up to the task's row, then down past two more rows, in steps.
          const fab = document.querySelector<HTMLElement>('[data-testid=fab-add]');
          const el = row(scenario.task);
          if (!fab || !el) return null;
          const f = fab.getBoundingClientRect();
          const r = el.getBoundingClientRect();
          const from = { x: f.left + f.width / 2, y: f.top + f.height / 2 };
          const to = { x: r.left + r.width / 2, y: r.top + r.height * 0.3 };
          const up = [0.1, 0.25, 0.45, 0.65, 0.85, 1].map((k) => ({
            x: from.x + (to.x - from.x) * k,
            y: from.y + (to.y - from.y) * k,
          }));
          const down = [0.5, 1, 1.5, 2, 2, 2].map((k) => ({ x: to.x, y: to.y + r.height * k }));
          return {
            type: 'drag',
            points: [...START.map((d) => ({ x: from.x, y: from.y - d })), ...up, ...down],
          };
        }
        case 'drag-across': {
          // Held by its title, then right by a column (and a little down, among its cards).
          const el = row(scenario.task);
          const from = rowPoint(scenario.task);
          const column = el?.closest<HTMLElement>('[data-testid=column]');
          if (!el || !column || from?.type !== 'tap') return null;
          const by = column.offsetWidth + 12;
          const down = el.getBoundingClientRect().height * 1.5;
          const points = [
            ...START.map((d) => ({ x: from.x + d, y: from.y })),
            ...[0.1, 0.25, 0.45, 0.65, 0.85, 1, 1].map((f) => ({
              x: from.x + by * f,
              y: from.y + down * f,
            })),
          ];
          return { type: 'drag', points: holdToDrag(points) };
        }
        case 'check':
          return middleOf(row(scenario.task)?.querySelector('[role=checkbox]') ?? null);
        case 'complete-key':
          // (Opening focuses the card's title, where C would be typed: out of it first, as when
          // the title was left.)
          if (document.activeElement instanceof HTMLElement) document.activeElement.blur();
          return { type: 'key', key: 'c' };
        case 'fold-section': {
          const toggle = [
            ...document.querySelectorAll<HTMLElement>('main [data-section-toggle]'),
          ].find((t) => t.textContent?.trim().startsWith(scenario.foldSection ?? ''));
          return middleOf(toggle ?? null);
        }
        case 'activity-nudge':
        case 'activity-swipe':
        case 'activity-swipe-up': {
          // Held by its middle, moved a little (past where a swipe starts), then on in steps.
          const card = document.querySelector('[data-testid=activity-card]');
          const from = middleOf(card);
          if (!card || from?.type !== 'tap') return null;
          const r = card.getBoundingClientRect();
          const by =
            action === 'activity-nudge'
              ? [0.1, 0.2, 0.25, 0.2, 0.15, 0.15].map((f) => ({ x: r.width * f, y: 0 }))
              : action === 'activity-swipe'
                ? [0.1, 0.2, 0.35, 0.5, 0.6, 0.6].map((f) => ({ x: r.width * f, y: 0 }))
                : [0.15, 0.3, 0.5, 0.7, 0.8, 0.8].map((f) => ({ x: 0, y: -r.height * f }));
          const up = action === 'activity-swipe-up';
          const points = [
            ...START.map((d) => ({ x: from.x + (up ? 0 : d), y: from.y - (up ? d : 0) })),
            ...by.map((d) => ({ x: from.x + (up ? 0 : 8) + d.x, y: from.y - (up ? 8 : 0) + d.y })),
          ];
          return { type: 'drag', points };
        }
        case 'swipe-close':
        case 'swipe-close-up':
        case 'swipe-back': {
          // Held by its title (or near its bottom, going up), then on in steps of ~8 px: slowly,
          // no flick. Down 70 % of 45 % of the screen's height closes the card (lib/float-swipe.ts);
          // 6 % springs back (short of where a flick would count, too).
          const card = [...document.querySelectorAll<HTMLElement>('[data-float-card]')].find(
            (c) => c.dataset.closing === undefined,
          );
          const title = card?.querySelector('[data-detail-title]');
          if (!card || !title) return null;
          const up = action === 'swipe-close-up';
          const r = (up ? card : title).getBoundingClientRect();
          const from = {
            x: r.left + Math.min(40, r.width / 2),
            y: up ? Math.min(r.bottom, innerHeight) - 24 : r.top + r.height / 2,
          };
          let by = innerHeight * 0.45 * (action === 'swipe-back' ? 0.06 : 0.7) + 12;
          // Up from a card: to full screen and no further (on past it, the same swipe would
          // scroll its text: FloatTaskCard's `over`).
          if (up && card.dataset.state === 'card') by = Math.min(by, r.top - 24);
          const steps = Math.ceil(by / 8);
          const points = [
            ...START.map((d) => ({ x: from.x, y: from.y + (up ? -d : d) })),
            ...Array.from({ length: steps }, (_, i) => ({
              x: from.x,
              y: from.y + (up ? -1 : 1) * (8 + (by * (i + 1)) / steps),
            })),
          ];
          return { type: 'drag', points };
        }
        case 'swipe-hold': {
          // The user's slow pull (ZYZdc8X3): held by its title, down in steps of 2 px past where
          // the closing starts, still for 700 ms, then on and back a little, let go short of the
          // threshold (30 % of 45 % of the screen at most).
          const card = [...document.querySelectorAll<HTMLElement>('[data-float-card]')].find(
            (c) => c.dataset.closing === undefined,
          );
          const title = card?.querySelector('[data-detail-title]');
          if (!card || !title) return null;
          const r = title.getBoundingClientRect();
          const from = { x: r.left + Math.min(40, r.width / 2), y: r.top + r.height / 2 };
          const path = [
            ...Array.from({ length: 24 }, (_, i) => 10 + 2 * (i + 1)),
            ...Array.from({ length: 12 }, (_, i) => 58 + 2 * (i + 1)),
            ...Array.from({ length: 12 }, (_, i) => 82 - 2 * (i + 1)),
          ];
          const points: DragPoint[] = [
            ...START.map((d) => ({ x: from.x, y: from.y + d })),
            ...path.map((d, i) => ({
              x: from.x,
              y: from.y + d,
              ...(i === 23 ? { wait: 700 } : {}),
            })),
          ];
          return { type: 'drag', points };
        }
        case 'scroll-down':
          return document.querySelector('[data-list-pane] [data-glass-scroller]')
            ? { type: 'call', action }
            : null;
        case 'to-top': {
          const b = document.querySelector<HTMLElement>('[data-testid=to-top]');
          if (b?.checkVisibility({ visibilityProperty: true })) return middleOf(b);
          // Phones: none; the jump menu's button held, slid onto its ↑ and let go (Te60Nzzu)
          const j = document.querySelector<HTMLElement>('[data-testid=jump-menu-button]');
          const at = j?.checkVisibility({ visibilityProperty: true }) ? middleOf(j) : null;
          if (at?.type !== 'tap') return null;
          return {
            type: 'drag',
            points: [
              at,
              { x: at.x - 12, y: at.y - 24, wait: 200 },
              {
                x: at.x,
                y: at.y - 60,
                at: '[data-testid=jump-menu] [data-testid=jump-top]',
                wait: 100,
              },
            ],
          };
        }
        case 'board-next':
          return document.querySelector('main [data-testid=board]')
            ? { type: 'call', action }
            : null;
        case 'sync-add':
        case 'activity-in':
        case 'own-edit':
        case 'undo-in':
        case 'undo-out':
          return { type: 'call', action };
        case 'sync-remove':
        case 'reveal':
          return idOf(scenario.other) ? { type: 'call', action } : null;
        case 'reveal-back':
          return idOf(scenario.task) ? { type: 'call', action } : null;
        case 'filter-field': {
          const input = document.querySelector<HTMLElement>('[data-testid=filter-input]');
          if (input) {
            input.focus();
            return { type: 'key', key: 'Escape' };
          }
          if (document.activeElement instanceof HTMLElement) document.activeElement.blur();
          return { type: 'key', key: 'f' };
        }
        case 'outline-jump': {
          const names = [
            ...document.querySelectorAll<HTMLElement>(
              '[data-testid=section-outline] [data-outline-id]',
            ),
          ];
          const at = names.findIndex((n) => n.hasAttribute('aria-current'));
          return middleOf(names[(at + 1) % names.length] ?? null);
        }
        case 'due-open':
          return middleOf(
            [...document.querySelectorAll<HTMLElement>('button[data-kind=start]')].find(
              (b) => b.getClientRects().length > 0,
            ) ?? null,
          );
        case 'due-panel':
          return middleOf(document.querySelector('[data-testid=due-editor] [data-row=time]'));
        case 'due-back':
          // Desktop: the panel beside the menu closes by its row again.
          return middleOf(
            document.querySelector(
              '[data-testid=due-editor] [data-panel-back], [data-testid=due-editor] [data-row][aria-expanded=true]',
            ),
          );
        case 'due-deadline':
          return middleOf(document.querySelector('[data-testid=due-editor] [data-row=deadline]'));
        case 'routine-new':
          return middleOf(document.querySelector('[data-testid=fab-add]'));
        case 'routine-page':
          return middleOf(
            document.querySelector('[data-testid=habit-editor] [data-testid=habit-row-often]'),
          );
        case 'routine-back':
          return middleOf(document.querySelector('[data-testid=habit-editor] [data-panel-back]'));
        case 'routine-kind': {
          const chore = document.querySelector(
            '[data-testid=habit-editor] [data-testid=routine-kind-chore]',
          );
          return middleOf(
            chore?.getAttribute('aria-checked') === 'true'
              ? document.querySelector(
                  '[data-testid=habit-editor] [data-testid=routine-kind-build]',
                )
              : chore,
          );
        }
        case 'routine-custom':
          return middleOf(
            document.querySelector(
              '[data-testid=habit-editor] [data-testid=routine-often] [role=radio]:last-child',
            ),
          );
        case 'due-start':
          // Back from the deadline's page (desktop: its chip again closes the menu beside it).
          return middleOf(
            document.querySelector(
              '[data-testid=due-editor] [data-panel-back], [data-testid=due-editor] [data-row][aria-expanded=true]',
            ),
          );
        case 'move-open':
          return middleOf(
            [...document.querySelectorAll<HTMLElement>('[data-testid=detail-place]')].find(
              (b) => b.getClientRects().length > 0,
            ) ?? null,
          );
        case 'move-into': {
          const lists = [
            ...document.querySelectorAll<HTMLElement>(
              '[data-testid=place-sheet] [data-testid=move-list], [data-testid=move-menu] [data-testid=move-list]',
            ),
          ];
          return middleOf(
            lists.find((l) => l.textContent?.trim().startsWith(scenario.list)) ?? lists[0] ?? null,
          );
        }
        case 'move-section':
          return middleOf(
            [...document.querySelectorAll<HTMLElement>('[data-testid=move-section]')].find(
              (s) => s.getClientRects().length > 0 && s.textContent?.trim() === scenario.moveTo,
            ) ?? null,
          );
        case 'move-back':
          return middleOf(
            document.querySelector('[data-testid=place-sheet] [data-testid=move-back]'),
          );
        case 'priority-key':
          if (document.activeElement instanceof HTMLElement) document.activeElement.blur();
          return { type: 'key', key: '3' };
        case 'other-list':
          // (As its sidebar link goes there; a click on it here would load the page anew.)
          return scenario.otherList && lists.has(scenario.otherList)
            ? { type: 'call', action }
            : null;
        case 'list-back':
          return { type: 'back' };
        case 'follow-link':
          // In the open task's description (a card in place, the sheet or the side panel).
          return middleOf(
            [
              ...document.querySelectorAll(
                ':is([data-float-card], [data-testid=task-sheet], [data-testid=detail-panel]) .task-link',
              ),
            ].find(
              (chip) =>
                (chip.getAttribute('data-title') ?? chip.textContent?.trim()) === scenario.other,
            ) ?? null,
          );
        case 'sidebar-list': {
          const shown = document.querySelector('[data-testid=list] [aria-current=page]');
          const here = shown?.closest<HTMLElement>('[data-list-id]')?.dataset.listId;
          const to = lists.get(scenario.otherList!) === here ? scenario.list : scenario.otherList!;
          const id = lists.get(to);
          if (!id) return null;
          return middleOf(
            document.querySelector(
              `[data-testid=list][data-list-id="${CSS.escape(id)}"] [data-sidebar=menu-button]`,
            ),
          );
        }
        case 'places-list': {
          // (Browse is the desktop's sidebar: its list rows, the one shown current.)
          const card = '[data-testid=nav-menu-places]';
          const here = document
            .querySelector(`${card} [data-testid=list] [aria-current=page]`)
            ?.closest<HTMLElement>('[data-list-id]')?.dataset.listId;
          const to = lists.get(scenario.otherList!) === here ? scenario.list : scenario.otherList!;
          const id = lists.get(to);
          return id
            ? middleOf(
                document.querySelector(
                  `${card} [data-testid=list][data-list-id="${CSS.escape(id)}"] [data-sidebar=menu-button]`,
                ),
              )
            : null;
        }
        case 'go-recent':
          return middleOf(document.querySelector('[data-nav-item^="recent:"]'));
        case 'go-search':
          return middleOf(document.querySelector('[data-nav-item=search]'));
        case 'browse-settings':
          return middleOf(
            document.querySelector('[data-testid=nav-menu-places] [data-testid=browse-settings]'),
          );
        case 'browse-account':
          return middleOf(
            document.querySelector('[data-testid=nav-menu-places] [data-testid=sidebar-account]'),
          );
        case 'go-view':
          // (The header's View sheet, IcyrKPKB: the view after the one that's on.)
          return middleOf(
            document.querySelector('[data-testid=view-sheet] [aria-pressed=true]')
              ?.nextElementSibling ?? null,
          );
        case 'list-habit-open':
          return middleOf(
            [...document.querySelectorAll('main [data-testid=list-habit] button')].find(
              (b) => b.textContent?.trim() === scenario.task,
            ) ?? null,
          );
        case 'habit-open':
          return middleOf(
            [...document.querySelectorAll('[data-testid=habit]')].find((c) =>
              c.textContent?.includes(scenario.task),
            ) ?? null,
          );
        case 'habit-drag': {
          // Held by its name, moved a little, then across to the other card's column and down
          // onto it, in steps (over the card beside it first, as a hand would go).
          const card = (name: string) =>
            [...document.querySelectorAll('[data-testid=habit]')].find(
              (c) => c.querySelector('[data-testid=habit-name]')?.textContent?.trim() === name,
            );
          const held = card(scenario.task)?.querySelector('[data-testid=habit-name]');
          const onto = card(scenario.other ?? '');
          if (!held || !onto) return null;
          const a = held.getBoundingClientRect();
          const b = onto.getBoundingClientRect();
          const from = { x: a.left + 12, y: a.top + a.height / 2 };
          const to = { x: b.left + b.width / 2, y: b.top + b.height * 0.6 };
          const steps = [0.1, 0.25, 0.45, 0.65, 0.85, 1, 1];
          const points = [
            ...START.map((d) => ({ x: from.x, y: from.y + d })),
            ...steps.map((f) => ({ x: from.x + (to.x - from.x) * f, y: from.y + 8 })),
            ...steps.map((f) => ({ x: to.x, y: from.y + 8 + (to.y - from.y - 8) * f })),
          ];
          return { type: 'drag', points: holdToDrag(points) };
        }
        case 'habit-drag-out': {
          // Held by its name, moved a little, then up to just above the first heading, in steps.
          const held = [...document.querySelectorAll('[data-testid=habit]')]
            .find(
              (c) =>
                c.querySelector('[data-testid=habit-name]')?.textContent?.trim() === scenario.task,
            )
            ?.querySelector('[data-testid=habit-name]');
          const top = document.querySelector('[data-testid=habits] [data-testid=section]');
          if (!held || !top) return null;
          const a = held.getBoundingClientRect();
          const from = { x: a.left + 12, y: a.top + a.height / 2 };
          const to = { x: from.x + 20, y: top.getBoundingClientRect().top - 8 };
          const points = [
            ...START.map((d) => ({ x: from.x, y: from.y + d })),
            ...[0.1, 0.25, 0.45, 0.65, 0.85, 1, 1].map((f) => ({
              x: from.x + (to.x - from.x) * f,
              y: from.y + (to.y - from.y) * f,
            })),
          ];
          return { type: 'drag', points: holdToDrag(points) };
        }
        case 'sidebar-tool':
          return middleOf(
            document.querySelector(
              '[data-testid=tool-tasks]:not([aria-current]), [data-testid=tool-habits]:not([aria-current])',
            ),
          );
        case 'panel-widen':
        case 'panel-narrow': {
          // The task panel's left edge, 380 px across in 21 steps: past the snap at 1920 px, short of
          // where the list at the left narrows again
          const from = middleOf(document.querySelector('[data-testid=detail-resize]'));
          if (from?.type !== 'tap') return null;
          const dx = action === 'panel-widen' ? -380 : 380;
          const points = Array.from({ length: 22 }, (_, i) => ({
            x: from.x + (dx * i) / 21,
            y: from.y,
          }));
          return { type: 'drag', points };
        }
        case 'sidebar-fold':
          return middleOf(
            document.querySelector('[data-testid=sidebar-close], [data-testid=sidebar-open]'),
          );
        case 'fold-subtasks':
          return middleOf(row(scenario.task)?.querySelector('[data-testid=subtask-count]') ?? null);
        case 'open-parent':
          return middleOf(
            document.querySelector('[data-float-card] [data-testid=parent-task]') ?? null,
          );
        case 'quick-edit': {
          // Held by its title, then down onto Quick edit (where the bottom pill is; a desktop's
          // is at the bottom of the list pane), held there until it opens, and let go: on
          // Complete, at the open panel's bottom, or on the last of the scenario's options.
          const from = rowPoint(scenario.task);
          const main = document.querySelector('main')?.getBoundingClientRect();
          if (from?.type !== 'tap' || !main) return null;
          const to = { x: main.left + main.width / 2, y: innerHeight - 52 };
          const points: DragPoint[] = [
            ...START.map((d) => ({ x: from.x, y: from.y + d })),
            ...Array.from({ length: 30 }, (_, i) => (i + 1) / 30).map((f) => ({
              x: from.x + (to.x - from.x) * f,
              y: from.y + (to.y - from.y) * f,
            })),
            { ...to, wait: 600 },
            ...(scenario.quick ?? []).map((at) => ({
              ...to,
              at: `[data-testid=quick-edit] ${at}`,
              wait: 300,
            })),
          ];
          if (!scenario.quick) points.push(to);
          return { type: 'drag', points: holdToDrag(points) };
        }
        case 'checklist-check':
          return middleOf(
            document.querySelector(
              '[data-testid=checklist] > ul:first-of-type [data-testid=checklist-item] button[role=checkbox]',
            ),
          );
        case 'checklist-fold':
          return middleOf(document.querySelector('[data-testid=checklist-done]'));
        case 'checklist-drag': {
          // Its grip where there's one (a mouse), else held a moment by its middle (touch).
          const lines = document.querySelectorAll<HTMLElement>(
            '[data-testid=checklist] > ul:first-of-type [data-testid=checklist-item]',
          );
          const line = lines[0];
          if (!line || !lines[1]) return null;
          const grip = line.querySelector<HTMLElement>('[data-grip]');
          const from = middleOf(grip?.offsetParent ? grip : line);
          if (from?.type !== 'tap') return null;
          const by = lines[1].getBoundingClientRect().bottom - line.getBoundingClientRect().bottom;
          const points: DragPoint[] = [
            { x: from.x, y: from.y, wait: grip?.offsetParent ? 0 : 400 },
            ...[...START, ...[0.2, 0.45, 0.7, 0.9, 1, 1].map((f) => by * f)].map((d) => ({
              x: from.x,
              y: from.y + d,
            })),
          ];
          return { type: 'drag', points: holdToDrag(points) };
        }
        case 'drag-row': {
          // Held by its title, moved a little (the mouse starts a drag after 5 px), then down by
          // three rows' height in steps.
          const el = row(scenario.task);
          const from = rowPoint(scenario.task);
          if (!el || from?.type !== 'tap') return null;
          const by = el.getBoundingClientRect().height * 3;
          const points = [...START, ...[0.1, 0.25, 0.45, 0.65, 0.85, 1, 1].map((f) => by * f)].map(
            (d) => ({ x: from.x, y: from.y + d }),
          );
          return { type: 'drag', points: holdToDrag(points) };
        }
        case 'filter-done':
          return middleOf(document.querySelector('[data-testid=done-filter-chip]'));
        case 'filter-tag': {
          // One Tags chip (11Kcm9fH): opens its menu, then the tag in it, then it closes.
          const open = middleOf(document.querySelector('[data-testid=tags-filter]'));
          return open && { type: 'then', first: open, next: 'filter-tag-pick', after: 300 };
        }
        case 'filter-tag-pick': {
          const option = [
            ...document.querySelectorAll<HTMLElement>('[data-testid=tags-filter-option]'),
          ].find((o) => o.textContent?.includes(scenario.filterTag ?? ''));
          const pick = middleOf(option ?? null);
          return pick && { type: 'then', first: pick, next: 'filter-tag-close', after: 150 };
        }
        case 'filter-tag-close':
          return { type: 'key', key: 'Escape' };
      }
    },
    async act(action) {
      const g = stage.gesture(action);
      if (g) await perform(g, action);
    },
    searchWarming,
    async settled() {
      await settled(titleOf);
      // A phone's open card writes its entry a while after it opened (one opened again as it
      // closed: ~0.5 s, longer on a busy runner): the next action (Back) waits for it, or it
      // closed nothing (ueVeDLVy).
      if (scenario.viewport !== 'phone' || !document.querySelector('[data-float-card]')) return;
      const end = performance.now() + 5000;
      while (!entered() && performance.now() < end)
        await new Promise((r) => requestAnimationFrame(r));
    },
    appKeyboard() {
      setOverlayHost(() => {});
    },
    ime(top, ms = 285) {
      // Android's IME curve (PathInterpolator 0.2, 0, 0, 1), sampled as ImeMotion.kt sends it.
      const curve = Array.from({ length: 25 }, (_, i) => {
        const t = i / 24;
        let [lo, hi] = [0, 1];
        for (let k = 0; k < 30; k++) {
          const u = (lo + hi) / 2;
          const x = 3 * (1 - u) * (1 - u) * u * 0.2 + u * u * u;
          if (x < t) lo = u;
          else hi = u;
        }
        const u = (lo + hi) / 2;
        return Math.round((3 * (1 - u) * u * u + u * u * u) * 1000) / 1000;
      });
      imeStarted({ top, ms, curve });
      let kb = document.querySelector<HTMLElement>('[data-stage-keyboard]');
      if (!kb) {
        kb = document.createElement('div');
        kb.dataset.stageKeyboard = '';
        kb.style.cssText = `position:fixed;left:0;right:0;bottom:0;z-index:2147483647;pointer-events:none;background:#d0d3d9;height:${innerHeight - (top ?? KEYBOARD_TOP)}px;transform:translateY(100%)`;
        document.documentElement.append(kb);
      }
      const easing = `linear(${curve.join(', ')})`;
      const motion = kb.animate(
        [
          { transform: `translateY(${top === null ? 0 : 100}%)` },
          { transform: `translateY(${top === null ? 100 : 0}%)` },
        ],
        {
          duration: ms,
          easing,
          fill: 'forwards',
        },
      );
      // As a keyboard moves (the system's, not the page's): from the moment it said it would,
      // whatever the page is busy with then. Started when its first frame was drawn, behind the
      // card's close on a busy runner, the stand-in set off up to 280 px behind what moves on
      // its clock (`imeMotion.at`, the list leaving the keyboard's room), card-ime. (Never after
      // this frame's time, which `at`, read later in it, can be: a start ahead shows nothing.)
      const now = Number(document.timeline.currentTime ?? performance.now());
      motion.startTime = Math.min(imeMotion.current?.at ?? now, now);
      return keyboardOverlaid.current;
    },
    entered,
    left,
    rideJustBegun,
    flash() {
      const main = document.querySelector('main')?.getBoundingClientRect();
      const rows = document.querySelectorAll<HTMLElement>('main [data-testid=task][data-task-id]');
      const inSight = [...rows].find((el) => {
        const r = el.getBoundingClientRect();
        return r.height > 0 && r.top >= (main?.top ?? 0) + 40 && r.bottom < innerHeight - 100;
      });
      if (inSight) flashTask(inSight.dataset.taskId!);
    },
    notSaved() {
      feedback.warn({
        key: 'save',
        message: m.change_not_saved(),
        detail: m.change_not_saved_retry(),
      });
    },
    ownEdit() {
      const folding = activityCards.shown?.key === 'own';
      const lines = [
        { subject: `“${scenario.task}”`, detail: 'Tue → Fri · Priority changed: None → High' },
      ];
      if (folding && scenario.other)
        lines.push({ subject: `“${scenario.other}”`, detail: 'Completed' });
      const card = {
        key: 'own',
        by: null,
        device: 'phone' as const,
        title: lines.length > 1 ? `Your phone · ${lines.length} tasks` : 'Your phone',
        body: lines.map((l) => `${l.subject} ${l.detail}`).join(' · '),
        lines,
        to: { listId, taskId: idOf(scenario.task) },
      };
      if (folding) activityCards.update(card, true);
      else activityCards.show(card);
    },
    activity({ title, body, task, by }) {
      const taskId = idOf(task);
      activityCards.show({
        key: `activity:${taskId}`,
        by: by ? { userId: by, email: `${by.toLowerCase()}@example.com` } : null,
        title,
        body,
        to: { listId, taskId },
      });
    },
    probe: {
      start: (action) => probe.start(action, stage.speed()),
      input: () => probe.input(),
      stop: (options) => probe.stop(options),
    },
    overlaps: {
      start() {
        overlapWatch?.stop();
        overlapWatch = watchOverlaps();
      },
      stop() {
        const report = overlapWatch?.stop() ?? null;
        overlapWatch = null;
        return report;
      },
    },
  };
  window.motionStage = stage;
  // On a phone's app (the emulator): its own keyboard, as the app's start wires it (native/index.ts).
  if (isNative && native.plugin && !hasOverlayHost()) {
    const plugin = native.plugin;
    if (plugin.keyboardOverlay) setOverlayHost((on) => void plugin.keyboardOverlay?.({ on }));
    void plugin.addListener('ime', (e) => imeStarted(e));
  }
  await stage.ready;
}

/** Writes `text` in the new task's title, once it's there and focused */
async function write(text: string) {
  const start = performance.now();
  const field = () =>
    document.querySelector<HTMLElement>('[data-testid=new-task-card] [data-detail-title]');
  // (Focused once it shows: the card is built hidden until it's placed, and a hidden field takes
  // no focus; the text went nowhere then, KDpJFjf2.)
  const focused = () => {
    const f = field();
    f?.focus({ preventScroll: true });
    return !!f && document.activeElement === f;
  };
  while (!focused() && performance.now() - start < 3000)
    await new Promise((r) => requestAnimationFrame(r));
  if (!focused())
    return console.warn(`motion stage: the new card's title took no focus for "${text}"`);
  document.execCommand('insertText', false, text);
}

/** The middle of an element, to tap */
function middleOf(el: Element | null): Gesture | null {
  if (!el) return null;
  const r = el.getBoundingClientRect();
  return { type: 'tap', x: r.left + r.width / 2, y: r.top + r.height / 2 };
}

/**
 * A press dragged through `points`: the events go to what was pressed, as a captured pointer's
 * do, a frame apart. On a phone with touch events too (the swipe that closes a card listens to
 * those).
 */
async function drag(points: DragPoint[], letGo?: () => void) {
  const [first] = points;
  const el = first && document.elementFromPoint(first.x, first.y);
  if (!el) return;
  const touching = matchMedia('(pointer: coarse)').matches;
  const touch = (type: string, p: { x: number; y: number }) => {
    if (!touching) return;
    const t = new Touch({ identifier: 1, target: el, clientX: p.x, clientY: p.y });
    const on = type === 'touchend' ? [] : [t];
    el.dispatchEvent(
      new TouchEvent(type, {
        bubbles: true,
        cancelable: true,
        composed: true,
        touches: on,
        targetTouches: on,
        changedTouches: [t],
      }),
    );
  };
  const pointer = (p: { x: number; y: number }) => ({
    bubbles: true,
    cancelable: true,
    composed: true,
    clientX: p.x,
    clientY: p.y,
    button: 0,
    pointerId: 1,
    pointerType: matchMedia('(pointer: coarse)').matches ? 'touch' : 'mouse',
    isPrimary: true,
  });
  const frame = () => new Promise((r) => requestAnimationFrame(r));
  el.dispatchEvent(new PointerEvent('pointerdown', { ...pointer(first), buttons: 1 }));
  touch('touchstart', first);
  if (first.wait) await new Promise((r) => setTimeout(r, slowed(first.wait!)));
  let last = dragPoint(first);
  for (const p of points.slice(1)) {
    const to = dragPoint(p);
    // (Onto what `at` finds: in steps, as a hand moves.)
    for (const f of p.at ? [0.25, 0.5, 0.75] : []) {
      await frame();
      const at = { x: last.x + (to.x - last.x) * f, y: last.y + (to.y - last.y) * f };
      el.dispatchEvent(new PointerEvent('pointermove', { ...pointer(at), buttons: 1 }));
      touch('touchmove', at);
    }
    await frame();
    last = to;
    el.dispatchEvent(new PointerEvent('pointermove', { ...pointer(last), buttons: 1 }));
    touch('touchmove', last);
    if (p.wait) await new Promise((r) => setTimeout(r, slowed(p.wait!)));
  }
  await frame();
  // (Input: what moved with it may turn back from here.)
  letGo?.();
  el.dispatchEvent(new PointerEvent('pointerup', pointer(last)));
  touch('touchend', last);
}

/** A click (a tap on phones) at x, y with the events a real one has, in order */
function tap(x: number, y: number) {
  const el = document.elementFromPoint(x, y);
  if (!el) return;
  const touch = matchMedia('(pointer: coarse)').matches;
  const base = {
    bubbles: true,
    cancelable: true,
    composed: true,
    clientX: x,
    clientY: y,
    button: 0,
  };
  const pointer = {
    ...base,
    pointerId: 1,
    pointerType: touch ? 'touch' : 'mouse',
    isPrimary: true,
  };
  el.dispatchEvent(new PointerEvent('pointerdown', { ...pointer, buttons: 1 }));
  el.dispatchEvent(new MouseEvent('mousedown', { ...base, buttons: 1 }));
  if (
    el instanceof HTMLElement &&
    el.matches('input,textarea,[contenteditable],button,a,[tabindex]')
  )
    el.focus();
  el.dispatchEvent(new PointerEvent('pointerup', pointer));
  el.dispatchEvent(new MouseEvent('mouseup', base));
  // (A click's detail is its click count: 0 is a key's, which some buttons tell apart.)
  el.dispatchEvent(new MouseEvent('click', { ...base, detail: 1 }));
}
