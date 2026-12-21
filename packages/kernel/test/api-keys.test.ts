import { describe, expect, it } from 'vitest';
import { addApiKey, apiKeys } from '@ensydo/kernel';
import type { ApiKeysApi } from '../src/types/api-keys';
import {
  API_KEY_PREFIX,
  apiKeyAuth,
  generateKey,
  newApiKey,
  openApiKey,
  openApiKeyName,
  sealApiKeyName,
  WrongApiKeyError,
} from '@ensydo/kernel';
import { toBase64 } from '@ensydo/kernel';
import type { ApiKeyInfo } from '../src/types/protocol';
import { SyncEngine } from '@ensydo/kernel';
import { MemoryStorage } from '@ensydo/kernel';

const ANN = '00000000-0000-4000-8000-0000000000a1';
const BOB = '00000000-0000-4000-8000-0000000000a2';

describe('API keys', () => {
  it('give the server `auth` and the sealed master key, which only the key opens', async () => {
    const mk = await generateKey();
    const k = await newApiKey(ANN, mk, 'Backup script');
    expect(k.apiKey).toMatch(new RegExp(`^${API_KEY_PREFIX}[\\w-]{43}$`));
    expect(k.id).toMatch(/^[0-9a-f-]{36}$/);
    expect(await apiKeyAuth(k.apiKey)).toBe(k.auth);
    expect(await apiKeyAuth(` ${k.apiKey}\n`)).toBe(k.auth);
    // Neither the key nor the master key is in what the server gets.
    const sent = JSON.stringify({ id: k.id, auth: k.auth, sealed: k.sealed, name: k.name });
    expect(sent).not.toContain(k.apiKey.slice(API_KEY_PREFIX.length));
    expect(sent).not.toContain(await toBase64(mk));
    expect(sent).not.toContain('Backup script');

    expect(await openApiKey(k.apiKey, ANN, k.id, k.sealed)).toEqual(mk);
    expect(await openApiKeyName(mk, k.id, k.name)).toBe('Backup script');
  });

  it("don't open for another user, key ID, key or master key", async () => {
    const mk = await generateKey();
    const k = await newApiKey(ANN, mk, 'x');
    const other = await newApiKey(ANN, mk, 'y');
    await expect(openApiKey(k.apiKey, BOB, k.id, k.sealed)).rejects.toThrow(WrongApiKeyError);
    await expect(openApiKey(k.apiKey, ANN, other.id, k.sealed)).rejects.toThrow(WrongApiKeyError);
    await expect(openApiKey(other.apiKey, ANN, k.id, k.sealed)).rejects.toThrow(WrongApiKeyError);
    expect(await openApiKeyName(await generateKey(), k.id, k.name)).toBeNull();
    expect(await openApiKeyName(mk, other.id, k.name)).toBeNull();
    // A name sealed for one key doesn't pass for another's.
    expect(await openApiKeyName(mk, k.id, await sealApiKeyName(mk, other.id, 'z'))).toBeNull();
  });

  it('refuse what isn’t a key', async () => {
    for (const bad of [
      '',
      'todo_key_',
      'todo_key_!!!',
      `todo_key_${'A'.repeat(42)}`,
      'A'.repeat(43),
    ])
      await expect(apiKeyAuth(bad)).rejects.toThrow(WrongApiKeyError);
  });

  it('are made by the engine and listed with their names', async () => {
    const mk = await generateKey();
    const engine = await SyncEngine.create({
      storage: new MemoryStorage(),
      transport: { pull: async () => ({}) as never, push: async () => ({}) as never },
      userId: ANN,
      masterKey: mk,
    });
    const stored: ApiKeyInfo[] = [];
    const api: ApiKeysApi = {
      list: async () => stored,
      create: async (key) => {
        stored.push({ id: key.id, name: key.name, createdAt: 'now', lastUsedAt: null });
      },
      revoke: async () => {},
    };
    const { id, apiKey } = await addApiKey(engine, api, `  ${'n'.repeat(150)} `);
    expect(apiKey.startsWith(API_KEY_PREFIX)).toBe(true);
    expect(await apiKeys(engine, api)).toEqual([
      { id, name: 'n'.repeat(100), createdAt: 'now', lastUsedAt: null },
    ]);
  });
});
