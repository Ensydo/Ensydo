import { randomBytes } from 'node:crypto';
import argon2 from 'argon2';
import { type Counter, WIDE_FACTOR, wideKey } from './limits';

/** Login passwords, hashed with argon2id (the library's defaults; PHC strings, so stronger parameters still verify old hashes). */

export const MIN_PASSWORD_LENGTH = 8;

export const hashPassword = (password: string) => argon2.hash(password, { type: argon2.argon2id });

export async function verifyPassword(password: string, hash: string): Promise<boolean> {
  try {
    return await argon2.verify(hash, password);
  } catch {
    // Not a hash argon2 can read.
    return false;
  }
}

/**
 * Checks what a client sent for a login password: `password`, the authKey from Ensydo's labels,
 * or, for a hash made with todo's labels, `old`, the same password's authKey from todo's (core
 * legacy-labels.ts; clients send both until every hash is a new one, `cli.js old-labels`).
 * 'old': only `old` matched, so the caller stores `password`'s hash from now on (upgradeHash).
 */
export async function verifyLogin(
  hash: string,
  password: string,
  old?: string,
): Promise<'ok' | 'old' | false> {
  if (await verifyPassword(password, hash)) return 'ok';
  return old !== undefined && (await verifyPassword(old, hash)) ? 'old' : false;
}

/** Hashed when the email is unknown, so a wrong email takes as long as a wrong password. */
let dummy: Promise<string> | undefined;
export const dummyHash = () => (dummy ??= hashPassword(randomBytes(16).toString('hex')));

/**
 * At most `running` argon2 jobs at once and `waiting` more in line; beyond that `acquire` answers
 * null (the route says 429). Each job takes 64 MiB and one of libuv's 4 threads, which `fs`
 * (attachments) and `dns.lookup` (calendars, link titles) share, so a burst of logins mustn't take
 * them all.
 */
export class Slots {
  private active = 0;
  private queue: (() => void)[] = [];

  constructor(
    private readonly running: number,
    private readonly waiting: number,
  ) {}

  /** A release function once a slot is free, null when the line is full. */
  async acquire(): Promise<(() => void) | null> {
    if (this.active < this.running) this.active++;
    else if (this.queue.length >= this.waiting) return null;
    // The releasing job hands its slot over, so `active` stays.
    else await new Promise<void>((resolve) => this.queue.push(resolve));
    let released = false;
    return () => {
      if (released) return;
      released = true;
      const next = this.queue.shift();
      if (next) next();
      else this.active--;
    };
  }

  /** `job` in a slot; undefined when the line is full. */
  async run<T>(job: () => Promise<T>): Promise<T | undefined> {
    const release = await this.acquire();
    if (!release) return undefined;
    try {
      return await job();
    } finally {
      release();
    }
  }
}

/** For every argon2 hash or verification a request can start. */
export const argon2Slots = new Slots(2, 16);

/**
 * Failed attempts per key (an email, an address), in a `Counter` all instances share. After `max`
 * within `windowMs`, attempts are refused until the window has passed, which makes guessing slow.
 * `take` counts an attempt before the password is checked, so concurrent requests can't all get
 * past the limit before the first failure lands; `refund` gives it back when it succeeded.
 */
export class LoginThrottle {
  constructor(
    private readonly counter: Counter,
    private readonly name: string,
    private readonly max = 10,
    private readonly windowMs = 15 * 60_000,
  ) {}

  private key = (key: string) => `${this.name}:${key}`;
  /** An IPv6 client's /48 too (limits.ts, wideKey), at WIDE_FACTOR times the limit. */
  private wide = (key: string) => {
    const wide = wideKey(key);
    return wide && this.key(wide);
  };

  async blocked(key: string): Promise<boolean> {
    const wide = this.wide(key);
    return (
      (await this.counter.get(this.key(key), this.windowMs)) >= this.max ||
      (!!wide && (await this.counter.get(wide, this.windowMs)) >= this.max * WIDE_FACTOR)
    );
  }

  /** Counts an attempt; false (and not counted) when it's blocked. */
  async take(key: string): Promise<boolean> {
    if ((await this.counter.add(this.key(key), this.windowMs)) > this.max) {
      await this.counter.sub(this.key(key));
      return false;
    }
    const wide = this.wide(key);
    if (wide && (await this.counter.add(wide, this.windowMs)) > this.max * WIDE_FACTOR) {
      await Promise.all([this.counter.sub(wide), this.counter.sub(this.key(key))]);
      return false;
    }
    return true;
  }

  async refund(key: string): Promise<void> {
    const wide = this.wide(key);
    await Promise.all([this.counter.sub(this.key(key)), wide && this.counter.sub(wide)]);
  }

  async fail(key: string): Promise<void> {
    const wide = this.wide(key);
    await Promise.all([
      this.counter.add(this.key(key), this.windowMs),
      wide && this.counter.add(wide, this.windowMs),
    ]);
  }

  /** Starts the key's count over; not its /48's, which one success shouldn't reset. */
  succeed(key: string): Promise<void> {
    return this.counter.clear(this.key(key));
  }
}
