/**
 * What Ask keeps on this device, in a database of its own next to the account's
 * (`<account db>-ai`, deleted with it at logout: app.svelte.ts `forget`), every row sealed with the
 * device's storage key (core's `sealJson`):
 *
 * - `secrets`: the model's API key (or a home computer's token), one per place (a provider at an
 *   address, setting.ts `consentKey`). Never synced and never sent anywhere but there.
 * - `sent`: what each request sent ("What was sent", Settings › Assist), kept 30 days. Only the time
 *   is plain, so old rows go without opening them.
 * - `undo`: the last change Ask made (changes.ts `Applied`), for "Undo last Ask change", 24 h.
 *
 * **Why its own database:** as search by meaning's (meaning/db.ts), a new table in the account's
 * would raise its version for everyone, the flag on or off.
 */
import Dexie, { type EntityTable } from 'dexie';
import type { LocalCrypto, LocalKey } from '@ensydo/kernel';
import { randomUuid } from '@ensydo/kernel/uuid';
import type { ChatRequest } from './client';
import { UNDO_MS, type Applied } from './changes';
import type { ProviderId } from './providers';
import { consentKey } from './setting';

interface SealedRow {
  id: string;
  s: Uint8Array;
}
interface SentRow extends SealedRow {
  /** When (ms), plain: rows older than KEEP_MS are deleted unopened */
  at: number;
}

/** A request as "What was sent" lists it */
export interface SentEntry {
  id: string;
  at: number;
  provider: ProviderId;
  /** The address it went to (no key) */
  base: string;
  model: string;
  request: ChatRequest;
}

/** "What was sent" keeps a request this long */
export const KEEP_MS = 30 * 24 * 3600_000;

export const aiDbName = (accountDb: string) => `${accountDb}-ai`;

export class AiDb extends Dexie {
  secrets!: EntityTable<SealedRow, 'id'>;
  sent!: EntityTable<SentRow, 'id'>;
  undo!: EntityTable<SentRow, 'id'>;
  constructor(accountDb: string) {
    super(aiDbName(accountDb));
    this.version(1).stores({ secrets: 'id', sent: 'id, at' });
    this.version(2).stores({ undo: 'id' });
    // Keys were kept by provider alone, without the address they were typed for: pasted once more
    this.version(3)
      .stores({})
      .upgrade((tx) => tx.table('secrets').clear());
  }
}

export interface Sealer {
  c: LocalCrypto;
  k: LocalKey;
}

const SECRETS = 'ai-secrets';
const SENT = 'ai-sent';
const UNDO = 'ai-undo';
/** The one row of `undo` */
const LAST = 'last';

export class AiStore {
  constructor(
    private readonly db: AiDb,
    private readonly sealer: Sealer,
  ) {}

  /** The key typed for `provider` at `base`: another address of the same provider has none */
  async key(provider: ProviderId, base: string): Promise<string | null> {
    const id = consentKey(provider, base);
    const row = await this.db.secrets.get(id);
    if (!row) return null;
    const { c, k } = this.sealer;
    return c.openJson<{ key: string }>(k, SECRETS, id, row.s).key;
  }

  async setKey(provider: ProviderId, base: string, key: string | null): Promise<void> {
    const id = consentKey(provider, base);
    if (!key) return void (await this.db.secrets.delete(id));
    const { c, k } = this.sealer;
    await this.db.secrets.put({ id, s: c.sealJson(k, SECRETS, id, { key }) });
  }

  /** Forgets the key of every place */
  async forgetKeys(): Promise<void> {
    await this.db.secrets.clear();
  }

  /** Keeps what a request sent (and drops what's past KEEP_MS) */
  async logSent(entry: Omit<SentEntry, 'id'>): Promise<string> {
    const id = `${entry.at.toString(36)}-${randomUuid()}`;
    const { c, k } = this.sealer;
    await this.db.sent.put({ id, at: entry.at, s: c.sealJson(k, SENT, id, { ...entry, id }) });
    await this.prune(entry.at);
    return id;
  }

  /** What was sent in the last 30 days, newest first */
  async sent(now = Date.now()): Promise<SentEntry[]> {
    await this.prune(now);
    const rows = await this.db.sent.orderBy('at').reverse().toArray();
    const { c, k } = this.sealer;
    return rows.map((r) => c.openJson<SentEntry>(k, SENT, r.id, r.s));
  }

  async clearSent(): Promise<void> {
    await this.db.sent.clear();
  }

  /** The last change Ask made, while it can be undone (else null, and it's gone) */
  async lastChange(now = Date.now()): Promise<Applied | null> {
    const row = await this.db.undo.get(LAST);
    if (!row) return null;
    if (now - row.at >= UNDO_MS) {
      await this.db.undo.delete(LAST);
      return null;
    }
    const { c, k } = this.sealer;
    return c.openJson<Applied>(k, UNDO, LAST, row.s);
  }

  /** Keeps `applied` as the last change (null: none, once it's undone) */
  async setLastChange(applied: Applied | null): Promise<void> {
    if (!applied) return void (await this.db.undo.delete(LAST));
    const { c, k } = this.sealer;
    await this.db.undo.put({ id: LAST, at: applied.at, s: c.sealJson(k, UNDO, LAST, applied) });
  }

  async prune(now = Date.now()): Promise<void> {
    await this.db.sent
      .where('at')
      .below(now - KEEP_MS)
      .delete();
  }
}
