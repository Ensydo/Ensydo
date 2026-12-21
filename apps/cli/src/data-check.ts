import { timingSafeEqual } from 'node:crypto';
import {
  openFromUser,
  openRecords,
  SyncEngine,
  unlockOnDevice,
  type IncomingShare,
  type OpenJob,
  type OpenResult,
  type Payload,
  type StorageAdapter,
  type Transport,
} from '@ensydo/kernel';
import { CliError, withUnlocked, type CliEnv } from './session';
import { SqliteStorage } from './storage';

/**
 * `ensydo data-check` (Rust phase 3's data gate, 06EIHxug): the Rust kernel must read every record
 * of a real account as the TS core does. Only the account's holder has its keys, so each user runs
 * it on their own account. It pulls the account into a throwaway database through a sync engine
 * that can't push (nothing reaches the server), and every record the TS core opens (keys, own and
 * shared lists, attachments, comments, history, profiles) goes through the kernel too; so do the
 * shares waiting on the server and the device's copy of the master key. What it reports are counts
 * and record IDs, never what a record holds.
 */

/** What the check calls in the Rust kernel (kernel.ts loads it): the TS functions they port. */
export interface Kernel {
  /** `sync/open.ts` `openRecords` */
  openRecords(jobs: OpenJob[]): Promise<OpenResult[]>;
  /** `keys.ts` `openFromUser` */
  openFromUser(
    sealed: string,
    senderPublicKey: string,
    recipient: Awaited<ReturnType<SyncEngine['shareIdentity']>>,
  ): Promise<unknown>;
  /** `account.ts` `unlockOnDevice` */
  unlockOnDevice(storage: Meta, userId: string): Promise<Uint8Array | undefined>;
}

type Meta = Pick<StorageAdapter, 'getMeta' | 'setMeta'>;

/** Something the kernel read differently from TS, or couldn't read where TS could. */
export interface Failure {
  kind: 'record' | 'share' | 'master key';
  /** The record's or share's ID */
  id: string;
  /** The record's type, as TS read it */
  type?: string;
  /** Why, in words (field names at most, never values) */
  why: string;
}

/** A record TS can't read either: not the kernel's failure, but shown, so it isn't missed. */
export interface Unreadable {
  id: string;
  /** decrypt: tampered with or corrupt; schema: a newer client's (or invalid); key: none here */
  why: 'decrypt' | 'schema' | 'key';
}

export interface Report {
  /** Records both read, and read the same */
  same: number;
  byType: Record<string, number>;
  bySpace: { personal: number; ownLists: number; sharedLists: number; profiles: number };
  unreadable: Unreadable[];
  /** Shares waiting on the server that both opened the same (or both refused the same way) */
  shares: number;
  /** The device's copy of the master key: whether the kernel opened it to the same key */
  masterKey: 'same' | 'not on this device';
  failures: Failure[];
}

/** A push or forget the check's engine tried: refused, so the server stays as it is. */
class ReadOnlyError extends Error {
  constructor() {
    super('data-check only reads');
  }
}

/** The server's transport for pulling only: no push, no forget, no files. */
function pullOnly(transport: Transport): Transport {
  return {
    pull: (cursors, epoch) => transport.pull(cursors, epoch),
    push: () => Promise.reject(new ReadOnlyError()),
    forget: () => Promise.reject(new ReadOnlyError()),
  };
}

type Opened = OpenResult | { threw: string };

const errorName = (e: unknown) => (e instanceof Error ? e.name || 'Error' : typeof e);

/** The fields (by name, payload keys and `fields.<name>`) where two payloads differ. */
export function differingFields(a: Payload, b: Payload): string[] {
  const out: string[] = [];
  const x = a as unknown as Record<string, unknown>;
  const y = b as unknown as Record<string, unknown>;
  const same = (u: unknown, w: unknown) => JSON.stringify(u) === JSON.stringify(w);
  for (const k of new Set([...Object.keys(x), ...Object.keys(y)])) {
    if (same(x[k], y[k])) continue;
    const [fx, fy] = [x[k], y[k]];
    if (k === 'fields' && fx && fy && typeof fx === 'object' && typeof fy === 'object') {
      const [gx, gy] = [fx as Record<string, unknown>, fy as Record<string, unknown>];
      for (const f of new Set([...Object.keys(gx), ...Object.keys(gy)]))
        if (!same(gx[f], gy[f])) out.push(`fields.${f}`);
    } else out.push(k);
  }
  // Same values, another order (byte parity breaks on it too).
  return out.length ? out : ['key order'];
}

/** Why the kernel's reading of a record isn't TS's, or null when it is. */
export function verdict(ts: OpenResult, rust: Opened): string | null {
  if ('threw' in rust) return `the kernel threw ${rust.threw}`;
  if ('payload' in ts) {
    if (!('payload' in rust))
      return rust.error === 'decrypt'
        ? `the kernel couldn't decrypt it (${rust.reason})`
        : 'the kernel refused its payload';
    if (JSON.stringify(ts.payload) === JSON.stringify(rust.payload)) return null;
    return `read differently: ${differingFields(ts.payload, rust.payload).join(', ')}`;
  }
  if ('payload' in rust)
    return ts.error === 'schema'
      ? 'the kernel took a payload TS refuses'
      : "the kernel decrypted what TS couldn't";
  return ts.error === rust.error ? null : `TS: ${ts.error}, the kernel: ${rust.error}`;
}

export interface CheckOptions {
  /** The server's sync transport (only its pull is used) */
  transport: Transport;
  /** A fresh, empty storage the account is pulled into (thrown away after) */
  storage: StorageAdapter;
  userId: string;
  masterKey: Uint8Array;
  kernel: Kernel;
  /** The shares waiting on the server (GET /api/shares) */
  shares?: () => Promise<IncomingShare[]>;
  /**
   * The device's own storage, when TS opened the master key from its copy there: the kernel
   * opens it too (only reading), to the same key
   */
  device?: Meta;
}

export async function dataCheck(o: CheckOptions): Promise<Report> {
  const failures: Failure[] = [];
  /**
   * By space and record ID (an ID can be in two spaces), the last time it was opened: TS's result
   * and the kernel's verdict
   */
  const opened = new Map<
    string,
    { id: string; spaceId: string; ts: OpenResult; why: string | null }
  >();
  const at = (spaceId: string, id: string) => `${spaceId}/${id}`;

  const compare = async (jobs: OpenJob[]): Promise<OpenResult[]> => {
    const ts = await openRecords(jobs);
    let rust: Opened[];
    try {
      rust = await o.kernel.openRecords(jobs);
      if (rust.length !== jobs.length) throw new Error('the kernel returned another count');
    } catch {
      // One by one, to find the record it throws on.
      rust = await Promise.all(
        jobs.map((j) =>
          o.kernel.openRecords([j]).then(
            (r): Opened => r[0] ?? { threw: 'nothing' },
            (e: unknown) => ({ threw: errorName(e) }),
          ),
        ),
      );
    }
    jobs.forEach(({ address }, i) =>
      opened.set(at(address.spaceId, address.id), {
        id: address.id,
        spaceId: address.spaceId,
        ts: ts[i]!,
        why: verdict(ts[i]!, rust[i]!),
      }),
    );
    // The engine goes on with what TS read, as it would.
    return ts;
  };

  const engine = await SyncEngine.create({
    storage: o.storage,
    transport: pullOnly(o.transport),
    userId: o.userId,
    masterKey: o.masterKey,
    historyHoldMs: 0,
    openRecords: compare,
  });
  // A sync pulls first; its push (key records moved to keyed IDs, say) is refused. Again while
  // that leaves fewer records waiting, so what waited for those keys is opened (each pull retries
  // the records left pending); bounded, in case a push keeps being wanted.
  let waiting = Infinity;
  for (let pass = 0; pass < 5; pass++) {
    try {
      await engine.sync();
      break;
    } catch (err) {
      if (!(err instanceof ReadOnlyError)) throw err;
    }
    const left = (await o.storage.pending()).length;
    if (left >= waiting) break;
    waiting = left;
  }

  const spaces = new Map((await engine.spaces()).map((s) => [s.id, s]));
  const report: Report = {
    same: 0,
    byType: {},
    bySpace: { personal: 0, ownLists: 0, sharedLists: 0, profiles: 0 },
    unreadable: [],
    shares: 0,
    masterKey: 'not on this device',
    failures,
  };
  for (const { id, spaceId, ts, why } of opened.values()) {
    const type = 'payload' in ts ? ts.payload.type : undefined;
    if (why) {
      failures.push({ kind: 'record', id, ...(type ? { type } : {}), why });
      continue;
    }
    if (!('payload' in ts)) {
      report.unreadable.push({ id, why: ts.error });
      continue;
    }
    report.same++;
    report.byType[ts.payload.type] = (report.byType[ts.payload.type] ?? 0) + 1;
    const space = spaces.get(spaceId);
    if (spaceId === o.userId) report.bySpace.personal++;
    else if (space?.kind === 'profile') report.bySpace.profiles++;
    else if (space?.role === 'owner') report.bySpace.ownLists++;
    else report.bySpace.sharedLists++;
  }
  // Left pending without being opened: no key for them here (TS can't read them either).
  for (const r of await o.storage.pending())
    if (!opened.has(at(r.spaceId, r.id))) report.unreadable.push({ id: r.id, why: 'key' });

  if (o.shares) {
    const me = await engine.shareIdentity();
    for (const share of await o.shares()) {
      const read = (open: () => Promise<unknown>) =>
        open().then(
          (m) => `opened ${JSON.stringify(m)}`,
          (e: unknown) => `refused (${errorName(e)})`,
        );
      const ts = await read(() => openFromUser(share.sealed, share.from.publicKey, me));
      const rust = await read(() => o.kernel.openFromUser(share.sealed, share.from.publicKey, me));
      if (ts === rust) report.shares++;
      else
        failures.push({
          kind: 'share',
          id: share.id,
          type: share.kind,
          why: `TS ${ts.startsWith('opened') ? 'opened it' : ts}, the kernel ${rust.startsWith('opened') ? (ts.startsWith('opened') ? 'read it differently' : 'opened it') : rust}`,
        });
    }
  }

  if (o.device) {
    const device = o.device;
    // Only read: an old copy the TS unlock would seal anew stays as it is.
    const readOnly: Meta = { getMeta: (k) => device.getMeta(k), setMeta: async () => {} };
    // The baseline is data-check's own TS unlock (this module keeps the TS core, build.ts `keepTs`),
    // not `o.masterKey`: on the Rust build the session's unlock is the kernel's.
    const baseline = await unlockOnDevice(readOnly, o.userId);
    let key: Uint8Array | undefined;
    let why: string | null = null;
    try {
      key = await o.kernel.unlockOnDevice(readOnly, o.userId);
    } catch (e) {
      why = `the kernel threw ${errorName(e)}`;
    }
    if (key) {
      const same = !!baseline && key.length === baseline.length && timingSafeEqual(key, baseline);
      if (same) report.masterKey = 'same';
      else why = 'the kernel opened it to another key';
    } else why ??= "the kernel couldn't open it";
    if (why) failures.push({ kind: 'master key', id: 'device copy', why });
  }
  return report;
}

const counts = (m: Record<string, number>) =>
  Object.entries(m)
    .sort(([a, x], [b, y]) => y - x || a.localeCompare(b))
    .map(([k, n]) => `${k} ${n}`)
    .join(', ');

/** The report as `ensydo data-check` prints it: counts and IDs, never contents. */
export function formatReport(r: Report): string[] {
  const lines = [
    `Records read the same by TS and the Rust kernel: ${r.same}`,
    `  by type:  ${counts(r.byType) || 'none'}`,
    `  by space: personal ${r.bySpace.personal}, own lists ${r.bySpace.ownLists}, shared lists ${r.bySpace.sharedLists}, profiles ${r.bySpace.profiles}`,
    `Shares waiting on the server, opened the same: ${r.shares}`,
    `Master key (this device's copy): ${r.masterKey}`,
  ];
  if (r.unreadable.length) {
    const by = { decrypt: 'corrupt', schema: 'newer app or invalid', key: 'no key here' } as const;
    lines.push(`Records TS can't read either (not counted as failures): ${r.unreadable.length}`);
    for (const u of r.unreadable) lines.push(`  ${u.id}  ${by[u.why]}`);
  }
  lines.push(`Failures: ${r.failures.length}`);
  for (const f of r.failures)
    lines.push(`  ${f.kind} ${f.id}${f.type ? ` (${f.type})` : ''}: ${f.why}`);
  return lines;
}

/**
 * `ensydo data-check`: loads the kernel, then checks this login's account with the lock held. The
 * account is pulled into an in-memory database, so nothing here changes either. Exits 1 (a
 * CliError) when the kernel read anything differently.
 */
export async function dataCheckCommand(env: CliEnv): Promise<void> {
  // Only here: the kernel's glue is loaded a second time (kernel.ts) for the comparison.
  const kernel = await (env.kernel ?? (async () => (await import('./kernel')).loadKernel()))();
  await withUnlocked(env, async (u) => {
    env.err(`Checking ${u.session.email} on ${u.session.server} (only reading)…`);
    const storage = SqliteStorage.open(':memory:');
    try {
      const report = await dataCheck({
        transport: u.api.transport(),
        storage,
        userId: u.session.userId,
        masterKey: u.masterKey,
        kernel,
        shares: () => u.api.shares(),
        ...(u.onDevice ? { device: u.device } : {}),
      });
      for (const line of formatReport(report)) env.out(line);
      const n = report.failures.length;
      if (n) throw new CliError(`data-check: ${n} failure${n > 1 ? 's' : ''} (listed above)`);
    } finally {
      storage.close();
    }
  });
}
