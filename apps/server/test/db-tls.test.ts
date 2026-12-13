import { describe, expect, it } from 'vitest';
import { ConfigError, databaseCaOf, loadConfig } from '../src/config';
import { connect, databaseTls } from '../src/db';
import { TEST_DATA_KEY } from './env';

// C5dZirhb: a hosted database reached over a network with `sslmode=require` encrypts, but takes
// any certificate. DATABASE_CA checks it, as libpq does with a root certificate.
const CA = '-----BEGIN CERTIFICATE-----\nMIIBszCCAVmgAwIBAgIUQ\n-----END CERTIFICATE-----';
const URL_REQUIRE = 'postgres://u:p@10.0.0.5:5432/ensydo?sslmode=require';

describe('the database connection with DATABASE_CA', () => {
  it('checks the chain against it, and the host name with sslmode=verify-full', () => {
    const chain = databaseTls(URL_REQUIRE, CA)!;
    expect(chain).toMatchObject({ ca: CA, rejectUnauthorized: true });
    // An address the certificate may not name: the chain decides, as libpq's verify-ca.
    expect(chain.checkServerIdentity?.('10.0.0.5', {} as never)).toBeUndefined();
    const full = databaseTls(URL_REQUIRE.replace('require', 'verify-full'), CA)!;
    expect(full).toEqual({ ca: CA, rejectUnauthorized: true });
  });

  it('leaves TLS to the URL without one', () => {
    expect(databaseTls(URL_REQUIRE, undefined)).toBeUndefined();
    const sql = connect(URL_REQUIRE);
    expect(sql.options.ssl).toBe('require');
    void sql.end();
  });

  it('hands the check to the driver (no connection is made here)', async () => {
    const sql = connect(URL_REQUIRE, CA);
    expect(sql.options.ssl).toMatchObject({ ca: CA, rejectUnauthorized: true });
    await sql.end();
  });

  it('is a PEM certificate or the server refuses to start', () => {
    expect(databaseCaOf({})).toBeUndefined();
    expect(databaseCaOf({ DATABASE_CA: '  ' })).toBeUndefined();
    expect(databaseCaOf({ DATABASE_CA: `\n${CA}\n` })).toBe(CA);
    expect(databaseCaOf({ DATABASE_CA: CA.replace(/\n/g, '\r\n') })).toBe(
      CA.replace(/\n/g, '\r\n'),
    );
    expect(() => databaseCaOf({ DATABASE_CA: '/etc/ssl/rdb.pem' })).toThrow(ConfigError);
    const env = {
      DATABASE_URL: URL_REQUIRE,
      ENSYDO_APP_URL: 'https://x',
      ENSYDO_DATA_KEY: TEST_DATA_KEY,
    };
    expect(loadConfig({ ...env, ENSYDO_DATABASE_CA: CA }).databaseCa).toBe(CA);
    expect(loadConfig(env).databaseCa).toBeUndefined();
    expect(() => loadConfig({ ...env, ENSYDO_DATABASE_CA: 'nope' })).toThrow(ConfigError);
  });
});
