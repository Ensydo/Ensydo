import { Hono } from 'hono';
import { describe, expect, it } from 'vitest';
import { TEST_DATA_KEY } from './env';
import { loadConfig } from '../src/config';
import { clientIp, parseNetworks, proxyOnly } from '../src/limits';

/** The connection's address, where @hono/node-server's getConnInfo reads it. */
const from = (address: string) => ({ incoming: { socket: { remoteAddress: address } } });
const xff = (value: string) => ({ headers: { 'x-forwarded-for': value } });

describe('trusted proxies', () => {
  const caddy = parseNetworks('172.20.1.10');
  const app = new Hono()
    .get('/default', (c) => c.text(clientIp(c) ?? '-'))
    .get('/caddy', (c) => c.text(clientIp(c, caddy) ?? '-'));
  const ask = async (path: string, peer: string, header?: string) =>
    (await app.request(path, header ? xff(header) : {}, from(peer))).text();

  it('believes X-Forwarded-For only from a trusted proxy', async () => {
    // Through Caddy: the address Caddy appended.
    expect(await ask('/caddy', '172.20.1.10', '203.0.113.7')).toBe('203.0.113.7');
    expect(await ask('/caddy', '172.20.1.10', '172.20.1.50')).toBe('172.20.1.50');
    // Past Caddy, on the LAN: the header is ignored, whatever it says.
    expect(await ask('/caddy', '172.20.1.50', '203.0.113.7')).toBe('172.20.1.50');
    // Entries a client put before Caddy's don't count.
    expect(await ask('/caddy', '172.20.1.10', '1.1.1.1, 203.0.113.7')).toBe('203.0.113.7');
    // IPv4 mapped into IPv6, as Node reports it on a dual-stack socket.
    expect(await ask('/caddy', '::ffff:172.20.1.10', '203.0.113.7')).toBe('203.0.113.7');
  });

  it('trusts private addresses when TRUSTED_PROXIES is unset (as before)', async () => {
    expect(await ask('/default', '172.18.0.2', '10.0.0.5, 203.0.113.7')).toBe('203.0.113.7');
    expect(await ask('/default', '172.18.0.2', '172.20.1.50')).toBe('172.20.1.50');
    expect(await ask('/default', '203.0.113.9', '1.1.1.1')).toBe('203.0.113.9');
  });

  it('PROXY_ONLY lets in only the proxy and this host', async () => {
    const guarded = new Hono().use(proxyOnly(caddy)).get('/', (c) => c.text('ok'));
    const status = async (peer: string) => (await guarded.request('/', {}, from(peer))).status;
    expect(await status('172.20.1.10')).toBe(200);
    expect(await status('::ffff:172.20.1.10')).toBe(200);
    expect(await status('127.0.0.1')).toBe(200);
    expect(await status('::1')).toBe(200);
    expect(await status('172.20.1.50')).toBe(403);
    expect(await status('203.0.113.7')).toBe(403);
  });

  it('reads the settings', () => {
    const base = { DATABASE_URL: 'x', ENSYDO_DATA_KEY: TEST_DATA_KEY, ENSYDO_APP_URL: 'https://x' };
    expect(loadConfig(base).trustedProxies).toBeUndefined();
    const config = loadConfig({
      ...base,
      ENSYDO_TRUSTED_PROXIES: '172.20.1.10, 10.0.0.0/8 fd00::/8',
      ENSYDO_PROXY_ONLY: 'true',
    });
    expect(config.proxyOnly).toBe(true);
    expect(config.trustedProxies?.check('10.1.2.3')).toBe(true);
    expect(config.trustedProxies?.check('fd12::1', 'ipv6')).toBe(true);
    expect(config.trustedProxies?.check('172.20.1.11')).toBe(false);
    expect(() => loadConfig({ ...base, ENSYDO_TRUSTED_PROXIES: 'caddy' })).toThrow(
      'ENSYDO_TRUSTED_PROXIES: not an address or network: caddy',
    );
    expect(() => loadConfig({ ...base, ENSYDO_TRUSTED_PROXIES: '10.0.0.0/33' })).toThrow(
      /not an address or network/,
    );
    expect(() => loadConfig({ ...base, ENSYDO_PROXY_ONLY: 'true' })).toThrow(
      'ENSYDO_PROXY_ONLY needs ENSYDO_TRUSTED_PROXIES',
    );
  });
});
