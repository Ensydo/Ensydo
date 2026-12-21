import { readFileSync, writeFileSync } from 'node:fs';
import { cwd, env } from 'node:process';
import { describe, expect, it } from 'vitest';
import { bindDevice, openPasswordKeys, unlockOnDevice } from '@ensydo/kernel';
import type { AccountApi } from '../src/types/account';
import { fromBase64, toBase64, utf8 } from '@ensydo/kernel';
import { setHost } from '../src/shell/host';
import { LOGIN_KDF, seal } from '@ensydo/kernel';
import { OLD_LABELS } from '@ensydo/kernel';
import type { KeyBlob, KeysResponse } from '../src/types/protocol';
import { MemoryStorage } from '@ensydo/kernel';

/**
 * The Rust kernel's fixtures of account.ts' crypto (crates/ensydo-kernel, `tests/account.rs`):
 * what bindDevice keeps on the device, a sealed master key with todo's label sealed anew by
 * unlockOnDevice, and the key blob openPasswordKeys sets up on first use, each from a counter
 * for random bytes (1, 2, 3, … as bytes, as the Rust test's `Counter`), so Rust must write the
 * same bytes. After changing account.ts: `UPDATE_RUST_FIXTURES=1 pnpm vitest run rust-account`,
 * then `pnpm format`.
 */
const file = `${cwd()}/../../crates/ensydo-kernel/fixtures/account.fixture.json`;
const update = !!env.UPDATE_RUST_FIXTURES;

// Made up: 32 bytes of patterns, as base64.
const MASTER_KEY = 'AAcOFRwjKjE4P0ZNVFtiaXB3foWMk5qhqK+2vcTL0tk=';
const WRAP_KEY = 'BQwTGiEoLzY9REtSWWBnbnV8g4qRmJ+mrbS7wsnQ194=';
const LOCAL_KEY = 'CRAXHiUsMzpBSE9WXWRrcnmAh46VnKOqsbi/xs3U2+I=';
const USER = '00000000-0000-4000-8000-0000000000a1';

/** Random bytes from a counter: 1, 2, 3, … (wrapping), across calls. */
function counter() {
  let n = 0;
  return setHost({
    randomBytes: (size: number) => Uint8Array.from({ length: size }, () => (n = (n + 1) % 256)),
  });
}

/** An API that keeps what it was given. */
function fakeApi() {
  const state = { keys: null as KeysResponse | null, put: [] as KeyBlob[], sessionKey: '' };
  const api: AccountApi = {
    getKeys: async () => state.keys,
    putKeys: async (blob, rev) => {
      state.put.push(blob);
      state.keys = { blob, rev: rev + 1 };
      return rev + 1;
    },
    getSessionKey: async () => state.sessionKey,
    putSessionKey: async (key) => void (state.sessionKey = key),
    putIdentity: async () => {},
    getShares: async () => [],
    acceptShare: async () => true,
    declineShare: async () => {},
  };
  return { api, state };
}

async function cases() {
  const restore = counter();
  try {
    // bindDevice: the session key sent, the sealed key and the device copy kept.
    const bound = new MemoryStorage();
    const bind = fakeApi();
    await bindDevice(bound, bind.api, USER, await fromBase64(MASTER_KEY));
    const bindCase = {
      sessionKey: bind.state.sessionKey,
      sealedMasterKey: await bound.getMeta('sealedMasterKey'),
      sessionKeyCopy: await bound.getMeta('sessionKeyCopy'),
    };
    // A master key sealed with todo's label (before the rename): unlockOnDevice seals it anew.
    const old = await seal(
      await fromBase64(LOCAL_KEY),
      await fromBase64(MASTER_KEY),
      utf8(`${OLD_LABELS.sealedKey}\0device:${USER}`),
    );
    const legacy = new MemoryStorage();
    await legacy.setMeta('sealedMasterKey', JSON.stringify(old));
    await legacy.setMeta('sessionKeyCopy', LOCAL_KEY);
    const opened = await unlockOnDevice(legacy, USER);
    const resealCase = {
      old: JSON.stringify(old),
      opened: opened && (await toBase64(opened)),
      sealedMasterKey: await legacy.getMeta('sealedMasterKey'),
    };
    // openPasswordKeys on first use: the blob it puts, the new master and recovery keys.
    const first = fakeApi();
    const wrapKey = await fromBase64(WRAP_KEY);
    const keys = await openPasswordKeys(first.api, { authKey: '', wrapKey, kdf: LOGIN_KDF });
    const firstUse = {
      kdf: LOGIN_KDF,
      blob: JSON.stringify(first.state.put[0]),
      masterKey: await toBase64(keys.masterKey),
      recoveryKey: keys.recoveryKey,
    };
    return {
      user: USER,
      masterKey: MASTER_KEY,
      localKey: LOCAL_KEY,
      wrapKey: WRAP_KEY,
      bind: bindCase,
      reseal: resealCase,
      firstUse,
    };
  } finally {
    restore();
  }
}

describe('the Rust kernel’s account fixtures', () => {
  it('account.fixture.json holds what account.ts seals and sets up', async () => {
    const now = await cases();
    if (update) writeFileSync(file, utf8(`${JSON.stringify(now, null, 2)}\n`));
    expect(JSON.parse(new TextDecoder().decode(readFileSync(file)))).toEqual(now);
  });
});
