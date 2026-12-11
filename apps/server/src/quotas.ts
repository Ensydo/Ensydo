import type { Sql } from './db';

/**
 * Per-account limits, so one account (or a stolen session) can't fill a shared server
 * (docs/architecture.md, "Limits"). Generous: the owner's own heavy use is far below them
 * (the Agents list, the busiest, had 3,700 records and 4.4 MB after 12 days; at most
 * 68 pushes a minute from one account).
 */
export interface Limits {
  /** Records in the lists an account owns (shared lists count for their owner) */
  records: number;
  /** What those records' ciphertexts may add up to */
  recordBytes: number;
  /** Lists an account may own */
  lists: number;
  /** Records an account may push per WRITE_WINDOW_MS (an import of thousands just takes longer) */
  writes: number;
  /** Ciphertext an account may push per WRITE_WINDOW_MS */
  writeBytes: number;
  /** Attachments in the lists an account owns, as records (their size has QUOTA_MB) */
  files: number;
  /** List invitations an account may send per day */
  invites: number;
  /** Server invitations an admin may make per day */
  joinInvitations: number;
  /** List invitations for people without an account (pending shares) an account may send per day */
  pendingInvites: number;
  /** Profile shares an account may send per day (one per person it shares a list with) */
  profileShares: number;
  /** Feedback messages one address may send per hour (counted in memory, never stored) */
  feedbackSends: number;
  /** Auth mails (codes, resets, "you already have an account") the whole server sends per hour */
  authMails: number;
}

const MB = 1024 * 1024;

export const DEFAULT_LIMITS: Limits = {
  records: 250_000,
  recordBytes: 1024 * MB,
  lists: 1000,
  writes: 20_000,
  writeBytes: 256 * MB,
  files: 20_000,
  invites: 100,
  joinInvitations: 50,
  pendingInvites: 10,
  profileShares: 1000,
  feedbackSends: 5,
  authMails: 300,
};

export const WRITE_WINDOW_MS = 10 * 60_000;
export const DAY_MS = 24 * 60 * 60_000;

/**
 * Edits of existing records (ticking off, moving to the trash) may go this far past the quota,
 * so an account at its limit can still tidy up; only new records stop at the limit.
 */
const EDIT_HEADROOM = 1.05;
/** How long a measured usage is trusted while it's well below the limit */
const FRESH_MS = 10 * 60_000;
/** Closer than this to the limit, usage is measured on every push that grows it */
const NEAR = 0.9;

interface Usage {
  records: number;
  bytes: number;
  at: number;
}

/** What one account's lists hold (live records only; purged ones keep no ciphertext). */
export async function measureUsage(sql: Sql, owner: string): Promise<Omit<Usage, 'at'>> {
  const [row] = await sql<{ records: number; bytes: string }[]>`
    select count(*)::int as records, coalesce(sum(octet_length(r.ciphertext)), 0) as bytes
    from space_members m join records r on r.space_id = m.space_id
    where m.user_id = ${owner} and m.role = 'owner' and r.ciphertext is not null`;
  return { records: row!.records, bytes: Number(row!.bytes) };
}

/**
 * The record quota, checked on push. Counting an account's records takes a scan of them, so a
 * measurement is kept in memory and pushes are added to it; it's measured again after a while
 * and on every push once near the limit, so the count only drifts where it doesn't matter.
 */
export class RecordQuota {
  private usage = new Map<string, Usage>();

  constructor(
    private readonly limits: Pick<Limits, 'records' | 'recordBytes'>,
    private readonly now: () => number = Date.now,
  ) {}

  /**
   * Whether `owner` may add `records` new records and `bytes` of ciphertext (negative: shrinks).
   * Counts them in when so. `unwritten`: what the same push counted in for them before and hasn't
   * written yet, which a measurement can't see.
   */
  async allows(
    sql: Sql,
    owner: string,
    add: { records: number; bytes: number },
    unwritten = { records: 0, bytes: 0 },
  ): Promise<boolean> {
    if (add.records <= 0 && add.bytes <= 0) return true;
    const { records: maxRecords, recordBytes: maxBytes } = this.limits;
    let u = this.usage.get(owner);
    const near =
      u && (u.records + add.records > maxRecords * NEAR || u.bytes + add.bytes > maxBytes * NEAR);
    if (!u || near || this.now() - u.at > FRESH_MS) {
      if (this.usage.size > 10_000) this.usage.clear();
      const measured = await measureUsage(sql, owner);
      u = {
        records: measured.records + unwritten.records,
        bytes: measured.bytes + unwritten.bytes,
        at: this.now(),
      };
      this.usage.set(owner, u);
    }
    const headroom = add.records > 0 ? 1 : EDIT_HEADROOM;
    if (add.records > 0 && u.records + add.records > maxRecords) return false;
    if (add.bytes > 0 && u.bytes + add.bytes > maxBytes * headroom) return false;
    u.records += add.records;
    u.bytes += add.bytes;
    return true;
  }
}
