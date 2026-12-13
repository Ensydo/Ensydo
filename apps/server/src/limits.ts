import { BlockList, isIP } from 'node:net';
import { getConnInfo } from '@hono/node-server/conninfo';
import type { Context, MiddlewareHandler } from 'hono';
import { dataKey } from './data-key';
import type { Sql } from './db';

/**
 * Counts hits per key in a fixed window, in this process's memory: for coarse limits on frequent
 * requests (telemetry, client errors, calendar fetches), which may be per instance. Limits that
 * guard logins and emails count in a `Counter` all instances share (`SharedLimiter`). `take`
 * counts a hit (or `cost` of them, e.g. bytes) and says whether it is still within the limit.
 */
export class RateLimiter {
  private windows = new Map<string, { count: number; since: number }>();

  constructor(
    private readonly max: number,
    private readonly windowMs: number,
  ) {}

  take(key: string, now = Date.now(), cost = 1): boolean {
    if (this.windows.size > 10_000) {
      for (const [k, w] of this.windows) if (now - w.since > this.windowMs) this.windows.delete(k);
    }
    const w = this.windows.get(key);
    if (!w || now - w.since > this.windowMs) {
      this.windows.set(key, { count: cost, since: now });
      return this.max >= cost;
    }
    return (w.count += cost) <= this.max;
  }

  /** Whole seconds until `key`'s window ends (at least 1): a 429's Retry-After */
  retryAfter(key: string, now = Date.now()): number {
    const w = this.windows.get(key);
    const left = w ? w.since + this.windowMs - now : 0;
    return Math.max(1, Math.ceil(left / 1000));
  }
}

/**
 * Counts per key in fixed windows that start with their first hit: in memory (one process,
 * tests) or in Postgres (`PgCounter`, shared by all instances).
 */
export interface Counter {
  /** Adds `cost` (a new window if the last one has ended) and returns the new count. */
  add(key: string, windowMs: number, cost?: number): Promise<number>;
  /** The count in the current window; 0 once it has ended. */
  get(key: string, windowMs: number): Promise<number>;
  /** Gives `cost` back (not below 0). */
  sub(key: string, cost?: number): Promise<void>;
  clear(key: string): Promise<void>;
}

export class MemoryCounter implements Counter {
  private windows = new Map<string, { count: number; since: number }>();

  constructor(private readonly now: () => number = Date.now) {}

  private live(key: string, windowMs: number) {
    const w = this.windows.get(key);
    return w && this.now() - w.since <= windowMs ? w : undefined;
  }

  async add(key: string, windowMs: number, cost = 1): Promise<number> {
    const now = this.now();
    if (this.windows.size > 10_000) {
      // Windows are a day at most.
      for (const [k, w] of this.windows)
        if (now - w.since > 24 * 60 * 60_000) this.windows.delete(k);
    }
    const w = this.live(key, windowMs);
    if (!w) {
      this.windows.set(key, { count: cost, since: now });
      return cost;
    }
    return (w.count += cost);
  }

  async get(key: string, windowMs: number): Promise<number> {
    return this.live(key, windowMs)?.count ?? 0;
  }

  async sub(key: string, cost = 1): Promise<void> {
    const w = this.windows.get(key);
    if (w) w.count = Math.max(0, w.count - cost);
  }

  async clear(key: string): Promise<void> {
    this.windows.delete(key);
  }
}

/**
 * A `Counter` in `rate_limits`, by the HMAC of the key with the data key (an IP address or an
 * email can't be found by trying them all, as with a plain hash); one upsert per hit. Rows past the
 * longest window (a day) go with `sweep` (`startRateLimitSweep`, hourly), so a dump holds at most
 * a day of them.
 */
export class PgCounter implements Counter {
  constructor(private readonly sql: Sql) {}

  private hash = (key: string) => dataKey().lookup('limit', key);

  /** Deletes the rows whose window has ended for every limit (none is longer than a day). */
  async sweep(): Promise<number> {
    return (await this.sql`delete from rate_limits where since < now() - interval '1 day'`).count;
  }

  async add(key: string, windowMs: number, cost = 1): Promise<number> {
    const [row] = await this.sql<{ count: number }[]>`
      insert into rate_limits as r (key, count, since) values (${this.hash(key)}, ${cost}, now())
      on conflict (key) do update set
        count = case when r.since < now() - ${windowMs} * interval '1 millisecond'
          then excluded.count else r.count + excluded.count end,
        since = case when r.since < now() - ${windowMs} * interval '1 millisecond'
          then now() else r.since end
      returning count`;
    return row!.count;
  }

  async get(key: string, windowMs: number): Promise<number> {
    const [row] = await this.sql<{ count: number }[]>`
      select count from rate_limits where key = ${this.hash(key)}
        and since >= now() - ${windowMs} * interval '1 millisecond'`;
    return row?.count ?? 0;
  }

  async sub(key: string, cost = 1): Promise<void> {
    await this.sql`
      update rate_limits set count = greatest(count - ${cost}, 0) where key = ${this.hash(key)}`;
  }

  async clear(key: string): Promise<void> {
    await this.sql`delete from rate_limits where key = ${this.hash(key)}`;
  }
}

/** Sweeps `rate_limits` now and every hour (each instance: the delete is cheap). Returns a stop function. */
export function startRateLimitSweep(counter: PgCounter): () => void {
  const run = () =>
    void counter.sweep().catch((err: unknown) => console.error('rate limit sweep failed', err));
  const timer = setInterval(run, 60 * 60_000);
  run();
  return () => clearInterval(timer);
}

/** Like RateLimiter, but counted in a `Counter` (all instances); `name` keeps limits apart. */
export class SharedLimiter {
  constructor(
    private readonly counter: Counter,
    private readonly name: string,
    private readonly max: number,
    private readonly windowMs: number,
  ) {}

  /** Also counts an IPv6 client's wider network (`wideKey`), at WIDE_FACTOR times the limit. */
  async take(key: string, cost = 1): Promise<boolean> {
    if ((await this.counter.add(`${this.name}:${key}`, this.windowMs, cost)) > this.max)
      return false;
    const wide = wideKey(key);
    return (
      !wide ||
      (await this.counter.add(`${this.name}:${wide}`, this.windowMs, cost)) <=
        this.max * WIDE_FACTOR
    );
  }
}

const networks = (list: [string, number][]): BlockList => {
  const blocks = new BlockList();
  for (const [net, bits] of list) blocks.addSubnet(net, bits, isIP(net) === 6 ? 'ipv6' : 'ipv4');
  return blocks;
};

/** This host: allowed with PROXY_ONLY too (the image's health check). */
const LOOPBACK = networks([
  ['127.0.0.0', 8],
  ['::1', 128],
]);

/** Private and local addresses: the proxies trusted when TRUSTED_PROXIES isn't set. */
export const PRIVATE_NETWORKS = networks([
  ['127.0.0.0', 8],
  ['10.0.0.0', 8],
  ['172.16.0.0', 12],
  ['192.168.0.0', 16],
  ['169.254.0.0', 16],
  ['::1', 128],
  ['fc00::', 7],
  ['fe80::', 10],
]);

/** Whether `ip` (IPv4 also mapped into IPv6, `::ffff:1.2.3.4`) is in `list`. */
export function inNetworks(list: BlockList, ip: string): boolean {
  const addr = ip.replace(/^::ffff:(?=\d+\.\d+\.\d+\.\d+$)/i, '').replace(/%.*$/, '');
  const type = isIP(addr);
  return type !== 0 && list.check(addr, type === 4 ? 'ipv4' : 'ipv6');
}

/**
 * TRUSTED_PROXIES: addresses and networks (`10.0.0.2`, `172.16.0.0/12`, `fd00::/8`), separated
 * by commas or spaces. Throws on anything else.
 */
export function parseNetworks(value: string): BlockList {
  const list = new BlockList();
  for (const entry of value.split(/[\s,]+/).filter(Boolean)) {
    const [addr = '', bits] = entry.split('/');
    const type = isIP(addr);
    const max = type === 4 ? 32 : 128;
    const prefix = bits === undefined ? max : Number(bits);
    if (!type || !/^\d*$/.test(bits ?? '') || !(prefix >= 0 && prefix <= max))
      throw new Error(`not an address or network: ${entry}`);
    list.addSubnet(addr, prefix, type === 4 ? 'ipv4' : 'ipv6');
  }
  return list;
}

const peerAddress = (c: Context): string | undefined => {
  try {
    return getConnInfo(c).remote.address;
  } catch {
    // Not served by @hono/node-server (tests).
    return undefined;
  }
};

/**
 * The key a rate limit counts an address under: an IPv6 address by its /64, which one
 * subscriber usually gets whole (so a fresh address per request doesn't give fresh limits).
 * IPv4, also mapped into IPv6, as it is.
 */
export function limitKey(ip: string): string {
  const mapped = /^::ffff:(\d+\.\d+\.\d+\.\d+)$/i.exec(ip);
  if (mapped) return mapped[1]!;
  const addr = ip.replace(/%.*$/, '');
  if (isIP(addr) !== 6) return ip;
  const [head = '', tail] = addr.split('::');
  const groups = (part: string) => (part ? part.split(':') : []);
  // An IPv4 tail (::1.2.3.4) is two groups.
  const width = (gs: string[]) => gs.reduce((n, g) => n + (g.includes('.') ? 2 : 1), 0);
  const h = groups(head);
  const t = tail === undefined ? [] : groups(tail);
  const all = [...h, ...Array<string>(8 - width(h) - width(t)).fill('0'), ...t];
  return `${all
    .slice(0, 4)
    .map((g) => parseInt(g, 16).toString(16))
    .join(':')}::/64`;
}

/**
 * How many /64s of one /48 together get the limit of one /64 times this. A /48 is one site's
 * allocation (a home, an office, a carrier's pool): counting it too keeps one site from
 * multiplying its limit across its /64s. It gets more than one /64's, as many people may share
 * one IPv4 address behind a carrier's NAT too.
 */
export const WIDE_FACTOR = 8;

/** The /48 an IPv6 limit key (`limitKey`: `a:b:c:d::/64`) is in, as a key; else undefined. */
export function wideKey(key: string): string | undefined {
  const m = /^([0-9a-f]{1,4}:[0-9a-f]{1,4}:[0-9a-f]{1,4}):[0-9a-f]{1,4}::\/64$/.exec(key);
  return m ? `${m[1]}::/48` : undefined;
}

/**
 * The client's address as a rate-limit key (`limitKey`: IPv6 by its /64; the limiters count its
 * /48 as well, `wideKey`). X-Forwarded-For counts
 * only from a trusted proxy (TRUSTED_PROXIES; private addresses when unset): then the client is
 * the nearest address in it that isn't a trusted proxy too, as each proxy appends the address it
 * got the request from (a client can only forge the entries before that). From anyone else the
 * header is ignored. Undefined when unknown.
 */
export function clientIp(c: Context, trusted: BlockList = PRIVATE_NETWORKS): string | undefined {
  const peer = peerAddress(c);
  if (peer && !inNetworks(trusted, peer)) return limitKey(peer);
  const hops = (c.req.header('x-forwarded-for') ?? '')
    .split(',')
    .map((s) => s.trim())
    .filter((s) => isIP(s));
  for (let i = hops.length - 1; i >= 0; i--)
    if (!inNetworks(trusted, hops[i]!)) return limitKey(hops[i]!);
  const ip = hops[0] ?? peer;
  return ip && limitKey(ip);
}

/**
 * PROXY_ONLY: refuses (403) connections that don't come from a trusted proxy or this host, so the
 * app can't be used past the reverse proxy (its headers, access log and client address).
 */
export function proxyOnly(trusted: BlockList): MiddlewareHandler {
  return async (c, next) => {
    const peer = peerAddress(c);
    if (peer && !inNetworks(trusted, peer) && !inNetworks(LOOPBACK, peer))
      return c.text('Only through the reverse proxy', 403);
    await next();
  };
}
