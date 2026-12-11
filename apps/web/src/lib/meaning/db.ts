import Dexie, { type EntityTable } from 'dexie';
import type { MeaningRow } from './index-store';

/**
 * Search by meaning's index blocks (sealed with the account's storage key; index-store.ts), in a
 * database of their own next to the account's (`<account db>-meaning`), deleted with it at logout
 * (app.svelte.ts `forget`). **Why its own:** a new table would raise the account database's
 * version for everyone, flag on or off: every open tab reloads, every desktop update copies it, and
 * an older build couldn't open it again.
 */
export class MeaningDb extends Dexie {
  blocks!: EntityTable<MeaningRow, 'id'>;
  constructor(accountDb: string) {
    super(meaningDbName(accountDb));
    this.version(1).stores({ blocks: 'id' });
  }
}

const meaningDbName = (accountDb: string) => `${accountDb}-meaning`;
