import { describe, expect, it, vi } from 'vitest';
import { lookOnlyNotice } from './look-only';

describe('what became of changes in a list one can only look at now', () => {
  const does = () => ({ told: vi.fn(), show: vi.fn() });

  it('says what is in Drafts, what is not kept, and what is back', () => {
    const lost = { a: 'list', b: 'habitLog', c: 'habitLog', d: 'somethingNew' };
    const n = lookOnlyNotice({ spaceId: 'l', kept: ['1', '2'], lost, back: true }, 'Trip', does());
    expect(n.message).toBe('You can only look at Trip now');
    expect(n.detail).toBe(
      "2 changes weren't sent. They're kept in Drafts. " +
        "Not sent and not kept: check-ins, the list's name and settings, and other changes. " +
        'What you moved or deleted there is back where it was.',
    );
  });

  it('stays until it is closed or Drafts are shown', () => {
    const d = does();
    const n = lookOnlyNotice({ spaceId: 'l', kept: ['1'], lost: {}, back: false }, 'Trip', d);
    expect(n.detail).toBe("1 change wasn't sent. It's kept in Drafts.");
    expect(d.told).not.toHaveBeenCalled();
    n.onclose!();
    expect(d.told).toHaveBeenCalledOnce();
    n.more![0]!.run();
    expect(d.told).toHaveBeenCalledTimes(2);
    expect(d.show).toHaveBeenCalledOnce();
  });

  it('offers no Drafts where nothing is in them', () => {
    const n = lookOnlyNotice({ spaceId: 'l', kept: [], lost: {}, back: true }, 'Trip', does());
    expect(n.more).toEqual([]);
  });
});
