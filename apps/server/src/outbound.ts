import { lookup as dnsLookup, type LookupAddress } from 'node:dns';
import https from 'node:https';
import { BlockList, isIP, type LookupFunction } from 'node:net';

/**
 * Requests the server makes to addresses its users give it (calendar links, Web Push and
 * UnifiedPush endpoints) must not reach the server's own network: internal-only services
 * often answer anyone on the LAN.
 */

// Loopback, private, link-local, CGNAT, multicast, reserved and unspecified addresses, plus IPv6
// forms that carry an IPv4 address (IPv4-compatible, NAT64, 6to4).
const blocked = new BlockList();
for (const [net, bits] of [
  ['0.0.0.0', 8],
  ['10.0.0.0', 8],
  ['100.64.0.0', 10],
  ['127.0.0.0', 8],
  ['169.254.0.0', 16],
  ['172.16.0.0', 12],
  ['192.0.0.0', 24],
  ['192.168.0.0', 16],
  ['198.18.0.0', 15],
  ['224.0.0.0', 3],
] as const)
  blocked.addSubnet(net, bits, 'ipv4');
for (const [net, bits] of [
  ['::', 96],
  ['fc00::', 7],
  ['fe80::', 10],
  ['ff00::', 8],
  ['64:ff9b::', 96],
  ['2002::', 16],
] as const)
  blocked.addSubnet(net, bits, 'ipv6');

export function isBlockedAddress(ip: string): boolean {
  const mapped = /^::ffff:(\d+\.\d+\.\d+\.\d+)$/i.exec(ip);
  if (mapped) return blocked.check(mapped[1]!, 'ipv4');
  const family = isIP(ip);
  if (family === 4) return blocked.check(ip, 'ipv4');
  if (family === 6) return blocked.check(ip, 'ipv6');
  return true;
}

/** A URL's host without IPv6 brackets. */
export const hostOf = (url: URL) => url.hostname.replace(/^\[|\]$/g, '');

/**
 * Whether a URL names a blocked address itself (`https://10.0.0.1/`): such hosts skip the DNS
 * lookup, so `safeLookup` never sees them.
 */
export const blockedLiteral = (url: URL) => {
  const host = hostOf(url);
  return isIP(host) !== 0 && isBlockedAddress(host);
};

/** The error code of a connection `safeLookup` refused. */
export const BLOCKED_CODE = 'EBLOCKED';

/**
 * A DNS lookup that refuses names resolving to a blocked address (any of them), at connection
 * time, so a name can't point somewhere else between a check and the request (DNS rebinding).
 * `allowed`: let private addresses through (a host the operator named).
 */
export const safeLookup =
  (allowed = false): LookupFunction =>
  (hostname, options, callback) =>
    dnsLookup(hostname, { ...options, all: true }, (err, addresses) => {
      if (err) return callback(err, '', 0);
      const list = addresses as LookupAddress[];
      if (!allowed && list.some((a) => isBlockedAddress(a.address)))
        return callback(Object.assign(new Error('blocked'), { code: BLOCKED_CODE }), '', 0);
      if (options.all) return (callback as (e: null, a: LookupAddress[]) => void)(null, list);
      const first = list[0];
      if (!first)
        return callback(Object.assign(new Error('no address'), { code: 'ENOTFOUND' }), '', 0);
      callback(null, first.address, first.family);
    });

/**
 * An https agent for user-given endpoints: every connection goes through `safeLookup`. Pooled
 * sockets were checked when they connected; IP literals need `blockedLiteral` first.
 */
export const publicAgent = () => new https.Agent({ keepAlive: true, lookup: safeLookup() });

/** A push endpoint (Web Push, UnifiedPush) that must not be sent to: unparsable or a blocked address. */
export function blockedEndpoint(endpoint: string): boolean {
  if (!URL.canParse(endpoint)) return true;
  const url = new URL(endpoint);
  return url.protocol !== 'https:' || blockedLiteral(url);
}

/** Whether a request failed because `safeLookup` refused its host. */
export const wasBlocked = (err: unknown) => (err as { code?: unknown })?.code === BLOCKED_CODE;
