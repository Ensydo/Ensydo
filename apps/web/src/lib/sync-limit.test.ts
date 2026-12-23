import { describe, expect, it, vi } from 'vitest';
import { changesRefusedNotice, storageFullNotice, syncLimitNotice } from './sync-limit';

vi.mock('./i18n', () => ({
  m: new Proxy({}, { get: (_, key) => () => String(key) }),
}));
const updateNow = vi.hoisted(() => vi.fn());
vi.mock('./update-now', () => ({ updateNow }));

describe('sync limit banners', () => {
  it('say which limit the server refused a sync for', () => {
    expect(syncLimitNotice('too_many_lists')?.message).toBe('sync_limit_lists');
    expect(syncLimitNotice('too_many_writes')?.message).toBe('sync_limit_writes');
    expect(syncLimitNotice('update')?.message).toBe('sync_update');
    expect(syncLimitNotice('nope')).toBeNull();
  });

  it('offer Update for a version the server no longer syncs with, not Tell us (BEDaDKMt)', () => {
    const n = syncLimitNotice('update')!;
    expect(n).toMatchObject({ update: true, action: { label: 'update_app_short' } });
    void n.action!.run();
    expect(updateNow).toHaveBeenCalledTimes(1);
  });

  it("say whose storage is full when a sync left lists out: the user's own, or a list's owner", () => {
    const roles = new Map([
      ['mine', 'owner'],
      ['shared', 'editor'],
    ]);
    expect(storageFullNotice([], roles)).toBeNull();
    expect(storageFullNotice(['shared'], roles)?.message).toBe('sync_limit_shared_storage');
    // Their own account first: that's theirs to tidy up.
    expect(storageFullNotice(['shared', 'mine'], roles)?.message).toBe('sync_limit_storage');
    // A list made here that the server hasn't listed yet is theirs.
    expect(storageFullNotice(['new'], roles)).toEqual({
      key: 'sync-limit',
      message: 'sync_limit_storage',
      detail: 'sync_limit_storage_detail',
    });
  });

  it('says when the server refused single changes', () => {
    expect(changesRefusedNotice(0)).toBeNull();
    expect(changesRefusedNotice(2)).toEqual({
      key: 'sync-limit',
      message: 'sync_refused',
      detail: 'sync_refused_detail',
    });
  });
});
