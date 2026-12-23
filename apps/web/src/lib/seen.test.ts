import {
  formatHlc,
  ViewBuilder,
  type LocalRecord,
  type Payload,
  type Received,
} from '@ensydo/kernel';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  _reset,
  awaySummary,
  AWAY_KEY,
  backgroundNotices,
  drain,
  dropPosted,
  marksToWrite,
  noteOwnMarks,
  notePosted,
  received,
  retractPosted,
  splitLive,
  stillUnseen,
  toldOf,
  type Told,
} from './activity';

const { markSeen } = vi.hoisted(() => ({ markSeen: vi.fn(async () => {}) }));
vi.mock('@ensydo/kernel', async (original) => ({
  ...(await original<typeof import('@ensydo/kernel')>()),
  markSeen,
}));

const ME = 'me';
const ANN = 'ann';
const LIST = '00000000-0000-4000-8000-000000000001';
const TASK = '00000000-0000-4000-8000-000000000100';
const MIN = 60_000;
const T0 = Date.parse('2026-10-21T08:00:00Z');
const t = formatHlc({ wall: T0 - 60 * MIN, counter: 0, device: 'aa' });

function rec(id: string, payload: unknown, seq = 1, spaceId = LIST): LocalRecord {
  return {
    id,
    spaceId,
    keyId: `${spaceId}:1`,
    payload: payload as LocalRecord['payload'],
    seq,
    dirty: false,
    rev: 1,
    synced: null,
    pending: null,
  };
}

const list = rec(LIST, { type: 'list', schema: 4, t, fields: { name: 'Shared', order: 'a0' } });
// Made by me, so I follow it: Ann's comments on it are told.
const task = rec(TASK, {
  type: 'item',
  schema: 4,
  t,
  fields: { title: 'Buy milk', order: 'a0', createdBy: ME },
});

/** Ann's comment, as stored and as a sync brings it in (with its server seq) */
function comment(n: number, seq: number, at: number) {
  const id = `00000000-0000-4000-8000-00000000020${n}`;
  const payload = {
    type: 'comment',
    schema: 4,
    t,
    fields: {
      item: TASK,
      body: `Comment ${n}`,
      author: ANN,
      createdAt: new Date(at).toISOString(),
    },
  } as unknown as Payload;
  const r: Received = { spaceId: LIST, id, before: null, after: payload, seq };
  return { record: rec(id, payload, seq), received: r };
}

/** The seen mark of LIST, synced from another device */
const seenRecord = (seq: number) =>
  rec('seen-' + seq, { type: 'seen', schema: 4, t, fields: { space: LIST, seq } }, 100, ME);

/** A device: its own local storage */
function device() {
  const store = new Map<string, string>();
  // It has looked before (a day ago): news from since then is told.
  store.set(`ensydo:activity-since:${ME}`, JSON.stringify(T0 - 24 * 60 * MIN));
  return {
    use() {
      vi.stubGlobal('localStorage', {
        getItem: (k: string) => store.get(k) ?? null,
        setItem: (k: string, v: string) => void store.set(k, v),
      });
    },
  };
}

const view = (records: LocalRecord[]) => new ViewBuilder().update(records);

describe('seen on one device, seen everywhere', () => {
  beforeEach(() => {
    _reset();
    vi.useFakeTimers();
    vi.setSystemTime(T0);
  });
  afterEach(() => vi.useRealTimers());

  it('phone offline, laptop online but unattended: nothing is lost, the phone catches up quietly', async () => {
    const laptop = device();
    const phone = device();
    const c1 = comment(1, 10, T0);
    const c2 = comment(2, 11, T0 + 5 * MIN);

    // The laptop gets both as they happen (live), and tells them.
    laptop.use();
    received([c1.received]);
    let told = await drain(view([list, task, c1.record]), ME, {});
    expect(splitLive(told).live).toHaveLength(1);
    vi.setSystemTime(T0 + 5 * MIN);
    received([c2.received]);
    told = [...told, ...(await drain(view([list, task, c1.record, c2.record]), ME, {}))];
    expect(told.map((e) => e.seq)).toEqual([10, 11]);
    // Nobody is there: the last input was half an hour before, when the laptop had synced up
    // to seq 5. That's as far as a mark may go: it doesn't cover the comments.
    const marks = marksToWrite(ME, { [LIST]: 5 }, new Map());
    expect(marks).toEqual({ [LIST]: 5 });
    const laptopTold = told.flatMap((e) => toldOf(e) ?? []);
    expect(stillUnseen(laptopTold, new Map([[LIST, 5]]))).toHaveLength(2);

    // An hour later the phone is back online: one pull brings the comments and the mark (5).
    vi.setSystemTime(T0 + 65 * MIN);
    phone.use();
    const records = [list, task, c1.record, c2.record, seenRecord(5)];
    const { notices, late } = await backgroundNotices(
      [c1.received, c2.received],
      records,
      ME,
      undefined,
      {},
    );
    // Not 2 notifications: one quiet summary of both.
    expect(notices).toEqual([]);
    expect(late.map((t) => t.q)).toEqual([10, 11]);
    expect(awaySummary(notePosted(ME, AWAY_KEY, late)).title).toBe('2 updates while you were away');

    // The user opens the phone (or taps the summary): the phone writes how far it had synced.
    const phoneMarks = marksToWrite(ME, { [LIST]: 11 }, new Map([[LIST, 5]]));
    expect(phoneMarks).toEqual({ [LIST]: 11 });
    noteOwnMarks(ME, phoneMarks);
    const seen = new Map([[LIST, 11]]);
    // What the laptop told goes once the mark gets there. The phone's own mark leaves its
    // notices alone (a tapped one is gone already; l2nJEgMT).
    expect(stillUnseen(laptopTold, seen)).toEqual([]);
    expect(retractPosted(ME, seen)).toEqual({ cancel: [], away: null });
  });

  it('a notification only shown on the phone (not tapped or swiped away) is not seen', async () => {
    const laptop = device();
    const phone = device();
    const c1 = comment(1, 10, T0);
    phone.use();
    const shown = await backgroundNotices(
      [c1.received],
      [list, task, c1.record],
      ME,
      undefined,
      {},
    );
    expect(shown.notices).toHaveLength(1);
    // No input on the phone, so no mark. The laptop, opened later, still tells it.
    vi.setSystemTime(T0 + 3 * 60 * MIN);
    laptop.use();
    received([c1.received]);
    const told = await drain(view([list, task, c1.record]), ME, {});
    expect(told.map((e) => e.seq)).toEqual([10]);
    // Old news by now: it goes into the quiet summary, not a notification of its own.
    expect(splitLive(told).late).toHaveLength(1);
  });

  it('both online, something happens now: both tell it, and it goes on the other once read', async () => {
    const laptop = device();
    const phone = device();
    const c3 = comment(3, 12, T0);
    const records = [list, task, c3.record, seenRecord(11)];

    laptop.use();
    received([c3.received]);
    const onLaptop = await drain(view(records), ME, {});
    expect(splitLive(onLaptop).live).toHaveLength(1);
    const laptopTold = onLaptop.flatMap((e) => toldOf(e) ?? []);

    phone.use();
    const { notices } = await backgroundNotices([c3.received], records, ME, undefined, {});
    expect(notices.map((n) => n.told?.q)).toEqual([12]);
    notePosted(ME, TASK, [notices[0]!.told!]);

    // Read on the laptop: its mark covers seq 12, and the phone's notification goes.
    laptop.use();
    expect(marksToWrite(ME, { [LIST]: 12 }, new Map([[LIST, 11]]))).toEqual({ [LIST]: 12 });
    phone.use();
    expect(retractPosted(ME, new Map([[LIST, 12]]))).toEqual({ cancel: [TASK], away: null });
    expect(stillUnseen(laptopTold, new Map([[LIST, 12]]))).toEqual([]);
  });

  it('seen on the phone before the laptop syncs: the laptop says nothing', async () => {
    const laptop = device();
    const c4 = comment(4, 13, T0);
    laptop.use();
    // The comment and the phone's mark come in the same pull.
    received([c4.received]);
    expect(await drain(view([list, task, c4.record, seenRecord(13)]), ME, {})).toEqual([]);
  });

  it('a mark is only written where told news is past it', () => {
    const laptop = device();
    laptop.use();
    // Nothing told on this device: own edits moving the sync position write nothing.
    expect(marksToWrite(ME, { [LIST]: 50 }, new Map())).toEqual({});
  });

  it('tapping one of several notices on the phone leaves the others', () => {
    const phone = device();
    phone.use();
    const OTHER = '00000000-0000-4000-8000-000000000101';
    notePosted(ME, `activity:${TASK}`, [{ k: 'a', s: LIST, q: 10 }]);
    notePosted(ME, `activity:${OTHER}`, [{ k: 'b', s: LIST, q: 11 }]);
    // The tap opens the app on that task: the phone marks the list seen up to 11.
    noteOwnMarks(ME, { [LIST]: 11 });
    expect(dropPosted(ME, `activity:${TASK}`)).toBe(true);
    expect(dropPosted(ME, `activity:${TASK}`)).toBe(false);
    expect(retractPosted(ME, new Map([[LIST, 11]]))).toEqual({ cancel: [], away: null });
    // Read further on the laptop: that mark is past the phone's own, so the other one goes.
    expect(retractPosted(ME, new Map([[LIST, 12]]))).toEqual({
      cancel: [`activity:${OTHER}`],
      away: null,
    });
  });

  it('the catch-up summary counts down as parts are seen elsewhere', () => {
    device().use();
    const told: Told[] = [
      { k: 'a', s: LIST, q: 10, h: 'Ann commented' },
      { k: 'b', s: LIST, q: 20, h: 'Ann completed a task' },
    ];
    notePosted(ME, AWAY_KEY, told);
    expect(retractPosted(ME, new Map([[LIST, 10]]))).toEqual({ cancel: [], away: [told[1]] });
    expect(awaySummary([told[1]!])).toEqual({
      title: 'One update while you were away',
      body: 'Ann completed a task',
    });
  });
});

describe('presence', () => {
  const listeners = new Map<string, (e: Event) => void>();
  let visible = true;
  let focused = true;

  beforeEach(() => {
    markSeen.mockClear();
    listeners.clear();
    vi.stubGlobal('document', {
      get visibilityState() {
        return visible ? 'visible' : 'hidden';
      },
      hasFocus: () => focused,
      addEventListener: (type: string, fn: (e: Event) => void) => listeners.set(type, fn),
      removeEventListener: () => {},
    });
    vi.stubGlobal('window', {
      addEventListener: (type: string, fn: (e: Event) => void) => listeners.set(type, fn),
      removeEventListener: () => {},
    });
    // (What's told is worked out after a frame.)
    vi.stubGlobal('requestAnimationFrame', (fn: () => void) => setTimeout(fn));
    device().use();
  });
  afterEach(() => vi.unstubAllGlobals());

  async function setup() {
    const { Presence } = await import('./seen');
    // Told news in LIST up to seq 12 on this device.
    received([comment(1, 12, Date.now()).received]);
    await drain(view([list, task, comment(1, 12, Date.now()).record]), ME, {});
    const engine = { cursors: async () => ({ [LIST]: 12 }) };
    const p = new Presence(
      () => engine as never,
      () => ME,
      () => new Map(),
      () => {},
    );
    p.start();
    return p;
  }

  it('a visible, focused tab nobody uses marks nothing', async () => {
    const p = await setup();
    expect(p.present()).toBe(false);
    await p.flush();
    expect(markSeen).not.toHaveBeenCalled();
    // Events the app makes itself aren't the user.
    listeners.get('pointerdown')!({ isTrusted: false } as Event);
    await p.flush();
    expect(markSeen).not.toHaveBeenCalled();
    p.stop();
  });

  it('input marks what was synced then; the tab going away writes it', async () => {
    const p = await setup();
    listeners.get('keydown')!({ isTrusted: true } as Event);
    expect(p.present()).toBe(true);
    await vi.waitFor(() =>
      expect(markSeen).toHaveBeenCalledWith(expect.anything(), { [LIST]: 12 }),
    );
    // Two minutes without input: not there any more.
    expect(p.present(Date.now() + 2 * MIN)).toBe(false);
    // Unfocused (another window in front): not there either.
    focused = false;
    expect(p.present()).toBe(false);
    focused = true;
    visible = false;
    expect(p.present()).toBe(false);
    visible = true;
    p.stop();
  });
});
