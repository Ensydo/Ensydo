// oy3ABmLw: a contact's post-quantum key is pinned next to their X25519 key (trust on first use):
// the first one seen is taken without a warning, also for a contact pinned before it existed
// (keeping `verified`), and a different one later is a changed key.
import { describe, expect, it } from 'vitest';
import { deriveKemIdentity, generateKey } from '@ensydo/kernel';
import type { UserInfo } from '../../src/types/protocol';
import { checkKey, getContact, trustContact } from '@ensydo/kernel';
import { SyncEngine } from '@ensydo/kernel';
import { FAKE_USER_ID, FakeServer } from '../../../test-support/src/fake-server';
import { MemoryStorage } from '@ensydo/kernel';

const engine = async () =>
  SyncEngine.create({
    storage: new MemoryStorage(),
    transport: new FakeServer().transport(),
    userId: FAKE_USER_ID,
    masterKey: await generateKey(),
    historyHoldMs: 0,
  });

const kem = async () => (await deriveKemIdentity(await generateKey())).kemPublicKey;

async function bob(): Promise<UserInfo> {
  const other = await engine();
  return {
    id: 'bob',
    email: 'bob@example.org',
    publicKey: (await other.identity()).publicKey,
    kemPublicKey: (await other.kemIdentity()).kemPublicKey,
  };
}

describe('pinning the post-quantum key (oy3ABmLw)', () => {
  it('is remembered with the contact; another one later is a changed key', async () => {
    const ann = await engine();
    const user = await bob();
    await trustContact(ann, user, true);
    expect((await getContact(ann, user.id))?.kemPublicKey).toBe(user.kemPublicKey);
    expect(await checkKey(ann, user)).toEqual({ status: 'known', verified: true });
    // The server swaps only the KEM key.
    expect(await checkKey(ann, { ...user, kemPublicKey: await kem() })).toEqual({
      status: 'changed',
      verified: false,
    });
    // The same X25519 key with no KEM key (not registered yet): nothing to compare, still known.
    expect(await checkKey(ann, { ...user, kemPublicKey: null })).toEqual({
      status: 'known',
      verified: true,
    });
  });

  it('is taken once for a contact pinned before it existed, keeping verified', async () => {
    const ann = await engine();
    const user = await bob();
    await trustContact(ann, { ...user, kemPublicKey: null }, true);
    expect((await getContact(ann, user.id))?.kemPublicKey).toBeNull();
    expect(await checkKey(ann, user)).toEqual({ status: 'known', verified: true });
    expect((await getContact(ann, user.id))?.kemPublicKey).toBe(user.kemPublicKey);
    // From then on another one warns.
    expect((await checkKey(ann, { ...user, kemPublicKey: await kem() })).status).toBe('changed');
  });

  it('takes no first KEM key that isn’t one', async () => {
    const ann = await engine();
    const user = await bob();
    await trustContact(ann, { ...user, kemPublicKey: null }, true);
    expect((await checkKey(ann, { ...user, kemPublicKey: 'bm90IGEga2V5' })).status).toBe('changed');
    expect((await getContact(ann, user.id))?.kemPublicKey).toBeNull();
  });
});
