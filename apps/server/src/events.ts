import { randomUUID } from 'node:crypto';
import type { Sql } from './db';

/**
 * Tells a user's other devices to pull right away: open apps through their event stream, and
 * sleeping Android apps through `onChange` (a wake push, wake.ts). Once `listen` runs, changes
 * also go to the other server processes on the same database through Postgres LISTEN/NOTIFY, so
 * a stream held by another instance hears them too, and so do ended sessions (`whenEnded`).
 */
type Listener = () => void;

/**
 * How long an app waits before reconnecting a dropped event stream (SSE `retry:`, which
 * EventSource and readSSE follow): random 1–15 s, so a server restart doesn't bring every open
 * app back in the same second (NFhvZO7l).
 */
export const reconnectMs = () => 1_000 + Math.floor(Math.random() * 14_000);

/** Who listens for a list's changes through its read-only link (in place of a user ID) */
export const viewerKey = (spaceId: string) => `view:${spaceId}`;

const CHANNEL = 'ensydo_changes';
/** Sessions whose rows were deleted: the trigger of migration 050 sends their IDs (a JSON array). */
const ENDED_CHANNEL = 'ensydo_sessions_ended';
/** Users per NOTIFY: payloads must stay under Postgres's 8000 bytes (a uuid is 36). */
const CHUNK = 100;

/** A NOTIFY payload: who changed (`u`), the session that made it (`x`), the sending process (`o`). */
interface Message {
  o: string;
  u: string[];
  x?: string;
}

export class ChangeFeed {
  private listeners = new Map<string, Map<Listener, string>>();
  /** Per session ID: the streams to end once it's gone (logout, revoked, account deleted). */
  private enders = new Map<string, Set<Listener>>();
  /** This process, to skip its own NOTIFYs (it has delivered them already). */
  private readonly origin = randomUUID();
  private sql: Sql | undefined;

  /** Called on every notify, after the event streams (the Waker). */
  onChange?: (userIds: string[], exceptSession: string | undefined, by: string | undefined) => void;

  /**
   * Returns the unsubscribe function. Calling it twice is harmless: it never removes a newer
   * subscription's map (a stream that ended after the user's next one started).
   */
  subscribe(userId: string, sessionId: string, fn: Listener): () => void {
    let forUser = this.listeners.get(userId);
    if (!forUser) this.listeners.set(userId, (forUser = new Map()));
    forUser.set(fn, sessionId);
    return () => {
      forUser.delete(fn);
      if (forUser.size === 0 && this.listeners.get(userId) === forUser) {
        this.listeners.delete(userId);
      }
    };
  }

  /**
   * Calls `fn` once the session ends (its row is deleted, in any process on this database: heard
   * through `listen`). Returns the function that stops it.
   */
  whenEnded(sessionId: string, fn: Listener): () => void {
    let fns = this.enders.get(sessionId);
    if (!fns) this.enders.set(sessionId, (fns = new Set()));
    fns.add(fn);
    return () => {
      fns.delete(fn);
      if (fns.size === 0 && this.enders.get(sessionId) === fns) this.enders.delete(sessionId);
    };
  }

  /** Ends the streams of these sessions (deleted). */
  ended(sessionIds: Iterable<string>): void {
    for (const id of sessionIds) for (const fn of this.enders.get(id) ?? []) fn();
  }

  /** Open event streams of this process: apps (users) and read-only list links (`viewerKey`). */
  streamCounts(): { app: number; view: number } {
    let app = 0;
    let view = 0;
    for (const [key, fns] of this.listeners) {
      if (key.startsWith(viewerKey(''))) view += fns.size;
      else app += fns.size;
    }
    return { app, view };
  }

  /**
   * Notifies every listener of these users, except the session that made the change. `by`: the
   * user who made it (a change by someone else may end in a notice on the phone).
   */
  notify(userIds: Iterable<string>, exceptSession?: string, by?: string): void {
    const users = [...userIds];
    this.deliver(users, exceptSession);
    // Wakes only from the process that saw the change: the others would send them again.
    this.onChange?.(users, exceptSession, by);
    this.broadcast(users, exceptSession);
  }

  /**
   * Tells whoever has these lists open through their read-only link (`viewerKey`) to fetch them
   * again: like `notify`, without waking anyone's phone.
   */
  notifyViewers(spaceIds: Iterable<string>): void {
    const keys = [...spaceIds].map(viewerKey);
    if (!keys.length) return;
    this.deliver(keys, undefined);
    this.broadcast(keys, undefined);
  }

  /** Sends a change to the other processes (listen). */
  private broadcast(users: string[], exceptSession: string | undefined) {
    const sql = this.sql;
    if (!sql) return;
    for (let i = 0; i < users.length; i += CHUNK) {
      const message: Message = { o: this.origin, u: users.slice(i, i + CHUNK), x: exceptSession };
      sql`select pg_notify(${CHANNEL}, ${JSON.stringify(message)})`.catch((err: unknown) => {
        console.warn('change notify failed:', (err as Error).message);
      });
    }
  }

  /**
   * Hears the changes other processes make, and tells them about this one's. postgres.js keeps
   * one connection for it and listens again after a reconnect; changes in between are missed,
   * but apps pull when their stream reconnects. Returns the function that stops it.
   */
  async listen(sql: Sql): Promise<() => Promise<void>> {
    const changes = await sql.listen(CHANNEL, (payload) => {
      let message: Message;
      try {
        message = JSON.parse(payload) as Message;
      } catch {
        return;
      }
      if (message.o !== this.origin && Array.isArray(message.u)) this.deliver(message.u, message.x);
    });
    // Ended sessions come from the database itself (every process, this one too), so none is
    // skipped; missed ones (a reconnect) the streams' own periodic check finds.
    const ended = await sql.listen(ENDED_CHANNEL, (payload) => {
      let ids: unknown;
      try {
        ids = JSON.parse(payload);
      } catch {
        return;
      }
      if (Array.isArray(ids)) this.ended(ids.filter((id): id is string => typeof id === 'string'));
    });
    this.sql = sql;
    return async () => {
      this.sql = undefined;
      await Promise.all([changes.unlisten(), ended.unlisten()]);
    };
  }

  private deliver(users: string[], exceptSession: string | undefined) {
    for (const userId of users) {
      for (const [fn, sessionId] of this.listeners.get(userId) ?? []) {
        if (sessionId !== exceptSession) fn();
      }
    }
  }
}
