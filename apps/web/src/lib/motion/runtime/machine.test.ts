import { describe, expect, it } from 'vitest';
import { machine } from './machine';

type S = 'closed' | 'opening' | 'open' | 'closing';
type E = 'open' | 'opened' | 'close' | 'closed';

/** A card's machine whose motions end when the test says (a fake clock) */
function card(reduced = false) {
  const log: string[] = [];
  const ends: ((ended: boolean) => void)[] = [];
  const motion = (done: E) => () => ({
    done,
    play: () => (reduced ? Promise.resolve(true) : new Promise<boolean>((r) => ends.push(r))),
  });
  const m = machine<S, E>('closed', {
    closed: { on: { open: 'opening' }, enter: () => log.push('lit') },
    opening: { on: { opened: 'open', close: 'closing' }, motion: motion('opened') },
    open: { on: { close: 'closing' }, enter: () => log.push('focus') },
    closing: { on: { closed: 'closed', open: 'opening' }, motion: motion('closed') },
  });
  return { m, log, end: (ok = true) => ends.shift()?.(ok) };
}

const settle = () => new Promise((r) => setTimeout(r, 0));

describe('machine', () => {
  it('runs effects on entering states, after the motion ends', async () => {
    const { m, log, end } = card();
    m.send('open');
    expect(m.state).toBe('opening');
    expect(log).toEqual([]);
    end();
    await settle();
    expect(m.state).toBe('open');
    expect(log).toEqual(['focus']);
    m.send('close');
    end();
    await settle();
    expect(m.state).toBe('closed');
    expect(log).toEqual(['focus', 'lit']);
  });

  it('with reduced motion: the same states and effects in the same order', async () => {
    const seen: string[] = [];
    const { m, log } = card(true);
    m.subscribe((s) => seen.push(s));
    m.send('open');
    await settle();
    m.send('close');
    await settle();
    expect(seen).toEqual(['opening', 'open', 'closing', 'closed']);
    expect(log).toEqual(['focus', 'lit']);
  });

  it('an interrupted motion’s end is dropped: closing while opening never lands open', async () => {
    const { m, log, end } = card();
    m.send('open');
    m.send('close');
    end(false); // the opening was taken over
    end(); // the closing ends
    await settle();
    expect(m.state).toBe('closed');
    expect(log).toEqual(['lit']);
  });

  it('a late end of an old motion doesn’t move a machine that went on', async () => {
    const { m, end } = card();
    m.send('open');
    m.send('close');
    m.send('open'); // reopened before the closing ended
    end(true); // the first opening's end, late
    await settle();
    expect(m.state).toBe('opening');
    end(true); // the closing's
    end(true); // the second opening's
    await settle();
    expect(m.state).toBe('open');
  });

  it('entering a state again counts as a change: an older step can tell it was taken over', () => {
    const m = machine<'rest' | 'moving', 'move'>('rest', {
      rest: { on: { move: 'moving' } },
      moving: { on: { move: 'moving' } },
    });
    m.send('move');
    const first = m.entry;
    m.send('move');
    expect(m.state).toBe('moving');
    expect(m.entry).not.toBe(first);
  });

  it('ignores events a state has no transition for', () => {
    const { m } = card();
    expect(m.send('close')).toBe(false);
    expect(m.state).toBe('closed');
  });

  it('when() waits for a state', async () => {
    const { m, end } = card();
    m.send('open');
    let open = false;
    void m.when('open').then(() => (open = true));
    await settle();
    expect(open).toBe(false);
    end();
    await settle();
    expect(open).toBe(true);
  });
});
