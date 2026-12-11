import { afterEach, expect, it, vi } from 'vitest';
import { shownNotices, showNotice } from './activity-notices';

class Fake {
  static all: Fake[] = [];
  onclick: (() => void) | null = null;
  onclose: (() => void) | null = null;
  tag: string;
  data: unknown;
  constructor(
    public title: string,
    o: NotificationOptions,
  ) {
    this.tag = o.tag ?? '';
    this.data = o.data;
    Fake.all.push(this);
  }
  close() {
    this.onclose?.();
  }
}
afterEach(() => {
  Fake.all = [];
  vi.unstubAllGlobals();
});

it('without a service worker (the desktop app) shows a window notification, replaceable by tag, and a tap opens it (zUesHenl)', async () => {
  vi.stubGlobal('Notification', Fake);
  vi.stubGlobal('window', { focus: () => {} });
  const open = vi.fn();
  await showNotice(undefined, 'Ann commented', { tag: 'activity:t1', data: { told: [1] } }, open);
  expect(Fake.all.map((n) => n.title)).toEqual(['Ann commented']);
  // What the one with this tag told is there to merge into the next.
  expect((await shownNotices(undefined, 'activity:t1')).map((n) => n.data)).toEqual([
    { told: [1] },
  ]);
  expect(await shownNotices(undefined, 'activity:other')).toEqual([]);
  // A newer one with the tag takes its place; the old one closing doesn't take the new one's entry.
  await showNotice(undefined, 'Ann and Bob', { tag: 'activity:t1', data: { told: [1, 2] } }, open);
  expect((await shownNotices(undefined)).map((n) => n.data)).toEqual([{ told: [1, 2] }]);
  Fake.all[0]!.onclose?.();
  expect(await shownNotices(undefined, 'activity:t1')).toHaveLength(1);
  Fake.all[1]!.onclick!();
  expect(open).toHaveBeenCalledOnce();
  // Closed (tapped): nothing left to merge.
  expect(await shownNotices(undefined)).toEqual([]);
});
