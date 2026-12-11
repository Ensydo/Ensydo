import { describe, expect, it } from 'vitest';
import { TEST_DATA_KEY } from './env';
import { ConfigError, configWarnings, loadConfig, RELEASE_CERT_SHA256 } from '../src/config';
import { appEnv, envName, HOSTED_REQUIRED, withEnvNames } from '../src/env';

describe('config', () => {
  it('names every missing variable', () => {
    expect(() => loadConfig({ ENSYDO_SMTP_HOST: 'h' })).toThrow(
      new ConfigError('Missing required environment variables: DATABASE_URL, APP_URL'),
    );
  });

  describe('ENSYDO_PROFILE=hosted', () => {
    const base = {
      DATABASE_URL: 'x',
      ENSYDO_DATA_KEY: TEST_DATA_KEY,
      ENSYDO_APP_URL: 'https://x',
      ENSYDO_SMTP_HOST: 'smtp',
      ENSYDO_SMTP_FROM: 'a@x',
    };
    const hosted = {
      ...base,
      ENSYDO_PROFILE: 'hosted',
      ENSYDO_PASSWORD_SIGNUP: 'invite',
      ENSYDO_EMAILS_VERIFIED: 'false',
      ENSYDO_USER_DISCOVERY: 'off',
      ENSYDO_TELEMETRY_DEFAULT: 'false',
      ENSYDO_BILLING: 'off',
      ENSYDO_SUPPORT: 'off',
      ENSYDO_TRUSTED_PROXIES: '10.0.0.0/8',
      ENSYDO_OPERATOR_NAME: 'Op',
      ENSYDO_OPERATOR_EMAIL: 'op@x',
    };

    it('starts with every critical setting set', () => {
      expect(loadConfig(hosted)).toMatchObject({ userDiscovery: 'off', passwordSignup: 'invite' });
    });

    it('refuses to start while one falls back to its default', () => {
      for (const name of HOSTED_REQUIRED.map(envName)) {
        expect(() => loadConfig({ ...hosted, [name]: undefined }), name).toThrow(
          new RegExp(`ENSYDO_PROFILE=hosted: ${name} must be set`),
        );
        expect(() => loadConfig({ ...hosted, [name]: ' ' }), name).toThrow(/must be set/);
      }
    });

    it('names every unset setting at once', () => {
      expect(() => loadConfig({ ...base, ENSYDO_PROFILE: 'hosted' })).toThrow(
        `ENSYDO_PROFILE=hosted: ${HOSTED_REQUIRED.map(envName).join(', ')} must be set`,
      );
    });

    it('wants user discovery decided, not auto', () => {
      expect(() => loadConfig({ ...hosted, ENSYDO_USER_DISCOVERY: 'auto' })).toThrow(
        'ENSYDO_PROFILE=hosted: ENSYDO_USER_DISCOVERY must be on or off, not auto',
      );
    });

    it('keeps the defaults without a profile, and rejects unknown ones', () => {
      expect(loadConfig(base)).toMatchObject({ userDiscovery: 'auto', passwordSignup: 'open' });
      expect(() => loadConfig({ ...hosted, ENSYDO_PROFILE: 'prod' })).toThrow(
        'ENSYDO_PROFILE must be hosted or unset: prod',
      );
    });
  });

  it('trusts the current and the previous Android release key by default', () => {
    const base = { DATABASE_URL: 'x', ENSYDO_DATA_KEY: TEST_DATA_KEY, ENSYDO_APP_URL: 'https://x' };
    const [current, previous] = loadConfig(base).androidCertFingerprints;
    expect(current).toBe(RELEASE_CERT_SHA256);
    expect(previous).toMatch(/^58:A7:B1:/);
    expect(
      loadConfig({ ...base, ENSYDO_ANDROID_CERT_SHA256: 'ab:cd' }).androidCertFingerprints,
    ).toEqual(['AB:CD']);
  });

  it('rejects invalid URLs', () => {
    expect(() =>
      loadConfig({
        DATABASE_URL: 'x',
        ENSYDO_DATA_KEY: TEST_DATA_KEY,
        ENSYDO_APP_URL: 'nope',
      }),
    ).toThrow(/APP_URL is not a valid URL/);
  });

  it('reads who may sign up, email proofs and attachments', () => {
    const base = { DATABASE_URL: 'x', ENSYDO_DATA_KEY: TEST_DATA_KEY, ENSYDO_APP_URL: 'https://x' };
    expect(loadConfig(base)).toMatchObject({ passwordSignup: 'open' });
    expect(loadConfig({ ...base, ENSYDO_PASSWORD_SIGNUP: 'invite' })).toMatchObject({
      passwordSignup: 'invite',
    });
    expect(() => loadConfig({ ...base, ENSYDO_PASSWORD_SIGNUP: 'closed' })).toThrow(
      /ENSYDO_PASSWORD_SIGNUP must be open or invite/,
    );
    // Finding people by email (yHxA385P): auto unless set.
    expect(loadConfig(base)).toMatchObject({ userDiscovery: 'auto' });
    expect(
      loadConfig({
        ...base,
        ENSYDO_USER_DISCOVERY: 'OFF',
        ENSYDO_SMTP_HOST: 'mail.test',
        ENSYDO_SMTP_FROM: 'a@example.test',
      }),
    ).toMatchObject({ userDiscovery: 'off' });
    // Off asks people to accept by email: without SMTP nobody new could be invited.
    expect(() => loadConfig({ ...base, ENSYDO_USER_DISCOVERY: 'off' })).toThrow(/needs SMTP/);
    expect(loadConfig({ ...base, ENSYDO_AUTH_MAILS_PER_HOUR: '1000' })).toMatchObject({
      authMailsPerHour: 1000,
    });
    expect(() => loadConfig({ ...base, ENSYDO_AUTH_MAILS_PER_HOUR: '0' })).toThrow(
      /ENSYDO_AUTH_MAILS_PER_HOUR must be a whole number/,
    );
    expect(() => loadConfig({ ...base, ENSYDO_USER_DISCOVERY: 'maybe' })).toThrow(
      /ENSYDO_USER_DISCOVERY must be auto, on or off/,
    );
    // Addresses count as confirmed unless codes prove them, which needs SMTP.
    expect(loadConfig(base).emailsVerified).toBe(true);
    expect(() => loadConfig({ ...base, ENSYDO_EMAILS_VERIFIED: 'false' })).toThrow(
      /EMAILS_VERIFIED=false .* needs SMTP/,
    );
    expect(
      loadConfig({
        ...base,
        ENSYDO_EMAILS_VERIFIED: 'false',
        ENSYDO_SMTP_HOST: 'mail.example',
        ENSYDO_SMTP_FROM: 'a@example.test',
      }).emailsVerified,
    ).toBe(false);
    const files = { ...base, ENSYDO_FILES_DIR: '/data/files' };
    expect(loadConfig(files).files?.s3).toBeUndefined();
    expect(() => loadConfig({ ...files, ENSYDO_FILES_S3_BUCKET: 'b' })).toThrow(
      /FILES_S3_ENDPOINT/,
    );
    expect(
      loadConfig({
        ...files,
        ENSYDO_FILES_S3_ENDPOINT: 'https://s3.example',
        ENSYDO_FILES_S3_BUCKET: 'b',
        ENSYDO_FILES_S3_ACCESS_KEY_ID: 'k',
        ENSYDO_FILES_S3_SECRET_ACCESS_KEY: 's',
        ENSYDO_FILES_S3_SESSION_TOKEN: ' t ',
      }).files?.s3,
    ).toMatchObject({
      bucket: 'b',
      region: 'auto',
      endpoint: new URL('https://s3.example'),
      sessionToken: 't',
    });
    expect(() => loadConfig({ ...base, ENSYDO_MIGRATE_ON_START: 'maybe' })).toThrow(
      /true or false/,
    );
  });

  it('logs the Android app in through an App Link on the host its manifest verifies', () => {
    const base = { DATABASE_URL: 'x', ENSYDO_DATA_KEY: TEST_DATA_KEY };
    expect(loadConfig({ ...base, ENSYDO_APP_URL: 'https://app.ensydo.com' }).appLinkLogin).toBe(
      true,
    );
    expect(loadConfig({ ...base, ENSYDO_APP_URL: 'https://ensydo.example' }).appLinkLogin).toBe(
      false,
    );
    expect(
      loadConfig({
        ...base,
        ENSYDO_APP_URL: 'https://app.ensydo.com',
        ENSYDO_ANDROID_APP_LINK_LOGIN: 'false',
      }).appLinkLogin,
    ).toBe(false);
  });

  it('points the Android app to Google Play on app.ensydo.com only, unless set', () => {
    const base = { DATABASE_URL: 'x', ENSYDO_DATA_KEY: TEST_DATA_KEY };
    expect(loadConfig({ ...base, ENSYDO_APP_URL: 'https://app.ensydo.com' }).androidPlay).toBe(
      true,
    );
    expect(loadConfig({ ...base, ENSYDO_APP_URL: 'https://ensydo.example' }).androidPlay).toBe(
      false,
    );
    expect(
      loadConfig({ ...base, ENSYDO_APP_URL: 'https://ensydo.example', ENSYDO_ANDROID_PLAY: 'true' })
        .androidPlay,
    ).toBe(true);
  });

  it('ignores the removed single sign-on settings and names them at startup', () => {
    const base = { DATABASE_URL: 'x', ENSYDO_DATA_KEY: TEST_DATA_KEY, ENSYDO_APP_URL: 'https://x' };
    const old = {
      ...base,
      ENSYDO_OIDC_ISSUER: 'https://id.example',
      ENSYDO_OIDC_CLIENT_ID: 'c',
      ENSYDO_OIDC_2_ISSUER: 'https://other.example',
      ENSYDO_PASSWORD_LOGIN: 'false',
      ENSYDO_COOKIE_SECRET: 's',
      ENSYDO_OIDC_NAME: '',
    };
    const config = loadConfig(old);
    expect(config).toEqual(loadConfig(base));
    expect(configWarnings(config, old)).toEqual([
      expect.stringMatching(
        /^ENSYDO_OIDC_ISSUER, ENSYDO_OIDC_CLIENT_ID, ENSYDO_OIDC_2_ISSUER, ENSYDO_PASSWORD_LOGIN, ENSYDO_COOKIE_SECRET: ignored\. Single sign-on was removed/,
      ),
    ]);
    expect(configWarnings(loadConfig(base), base)).toEqual([]);
  });

  it('reads SMTP from separate variables, or from SMTP_URL', () => {
    const base = { DATABASE_URL: 'x', ENSYDO_DATA_KEY: TEST_DATA_KEY, ENSYDO_APP_URL: 'https://x' };
    expect(loadConfig(base).mail).toBeUndefined();
    expect(
      loadConfig({
        ...base,
        ENSYDO_SMTP_HOST: 'mail.example.com',
        ENSYDO_SMTP_USERNAME: 'ensydo',
        ENSYDO_SMTP_PASSWORD: 'secret',
        ENSYDO_SMTP_FROM: 'ensydo@example.com',
      }).mail,
    ).toEqual({
      transport: {
        host: 'mail.example.com',
        port: 587,
        secure: false,
        requireTLS: true,
        ignoreTLS: false,
        auth: { user: 'ensydo', pass: 'secret' },
      },
      from: '"Ensydo" <ensydo@example.com>',
    });
    expect(
      loadConfig({
        ...base,
        ENSYDO_SMTP_HOST: 'mail.example.com',
        ENSYDO_SMTP_SECURITY: 'TLS',
        ENSYDO_SMTP_FROM: 'a@example.com',
        ENSYDO_SMTP_FROM_NAME: 'My "ensydo"',
      }).mail,
    ).toMatchObject({
      transport: { port: 465, secure: true, requireTLS: false },
      from: '"My ensydo" <a@example.com>',
    });
    expect(
      loadConfig({
        ...base,
        ENSYDO_SMTP_HOST: 'h',
        ENSYDO_SMTP_SECURITY: 'off',
        ENSYDO_SMTP_PORT: '2525',
        ENSYDO_SMTP_FROM: 'a@b',
      }).mail,
    ).toMatchObject({ transport: { port: 2525, ignoreTLS: true } });
    expect(() => loadConfig({ ...base, ENSYDO_SMTP_HOST: 'h' })).toThrow(/SMTP_FROM is required/);
    expect(() =>
      loadConfig({
        ...base,
        ENSYDO_SMTP_HOST: 'h',
        ENSYDO_SMTP_FROM: 'a@b',
        ENSYDO_SMTP_SECURITY: 'ssl',
      }),
    ).toThrow(/SMTP_SECURITY/);
    expect(
      loadConfig({ ...base, ENSYDO_SMTP_URL: 'smtps://u:p@h', ENSYDO_SMTP_FROM: 'a@b' }).mail,
    ).toEqual({
      transport: 'smtps://u:p@h',
      from: '"Ensydo" <a@b>',
    });
    expect(() => loadConfig({ ...base, ENSYDO_SMTP_URL: 'smtps://u:p@h' })).toThrow(
      'ENSYDO_SMTP_FROM is required with ENSYDO_SMTP_URL',
    );
    // Replies go to SMTP_REPLY_TO when it's set, with either kind of transport.
    expect(
      loadConfig({
        ...base,
        ENSYDO_SMTP_HOST: 'h',
        ENSYDO_SMTP_FROM: 'notify@mail.example.com',
        ENSYDO_SMTP_REPLY_TO: ' support@example.com ',
      }).mail?.replyTo,
    ).toBe('support@example.com');
    expect(
      loadConfig({
        ...base,
        ENSYDO_SMTP_URL: 'smtps://u:p@h',
        ENSYDO_SMTP_FROM: 'a@b',
        ENSYDO_SMTP_REPLY_TO: 'support@example.com',
      }).mail,
    ).toEqual({
      transport: 'smtps://u:p@h',
      from: '"Ensydo" <a@b>',
      replyTo: 'support@example.com',
    });
    for (const bad of ['support', 'a@b, c@d', 'Support <s@example.com>', 'a@b\nBcc: x@y'])
      expect(() =>
        loadConfig({
          ...base,
          ENSYDO_SMTP_HOST: 'h',
          ENSYDO_SMTP_FROM: 'a@b',
          ENSYDO_SMTP_REPLY_TO: bad,
        }),
      ).toThrow(/SMTP_REPLY_TO is not one email address/);
  });

  it('reads the FCM service account, from the variable or a file', () => {
    const base = { DATABASE_URL: 'x', ENSYDO_DATA_KEY: TEST_DATA_KEY, ENSYDO_APP_URL: 'https://x' };
    const key = { project_id: 'ensydo-app', client_email: 'a@b.iam', private_key: 'PEM', other: 1 };
    expect(loadConfig(base).fcm).toBeUndefined();
    expect(loadConfig({ ...base, ENSYDO_FCM_SERVICE_ACCOUNT: JSON.stringify(key) }).fcm).toEqual({
      projectId: 'ensydo-app',
      credentials: { client_email: 'a@b.iam', private_key: 'PEM' },
    });
    expect(() => loadConfig({ ...base, ENSYDO_FCM_SERVICE_ACCOUNT: '{' })).toThrow(/not JSON/);
    expect(() => loadConfig({ ...base, ENSYDO_FCM_SERVICE_ACCOUNT: '{"project_id":"p"}' })).toThrow(
      /client_email/,
    );
    expect(() =>
      loadConfig({ ...base, ENSYDO_FCM_SERVICE_ACCOUNT_FILE: '/nonexistent/key.json' }),
    ).toThrow(/can't be read/);
  });

  it('reads the settings with the prefix only', () => {
    expect(() => loadConfig({ ENSYDO_APP_URL: 'https://x' })).toThrow(
      'Missing required environment variables: DATABASE_URL',
    );
    const both = {
      DATABASE_URL: 'x',
      ENSYDO_DATA_KEY: TEST_DATA_KEY,
      ENSYDO_APP_URL: 'https://new',
      APP_URL: 'https://old',
    };
    expect(loadConfig(both).appUrl.href).toBe('https://new/');
    // The names without the prefix aren't read.
    expect(() =>
      loadConfig({ DATABASE_URL: 'x', ENSYDO_DATA_KEY: TEST_DATA_KEY, APP_URL: 'https://old' }),
    ).toThrow('Missing required environment variables: ENSYDO_APP_URL');
    const old = loadConfig({ ...both, SMTP_HOST: 'h', SMTP_FROM: 'a@b' });
    expect(old.mail).toBeUndefined();
    // Not settings of ours: read as they are, never with the prefix.
    expect(appEnv({ PORT: '1', ENSYDO_PORT: '2' }).env.PORT).toBe('1');
    expect(appEnv({ VERSION: '1.0' }).env.VERSION).toBeUndefined();
    expect(withEnvNames('FILES_S3_BUCKET and SMTP_HOST, not ENSYDO_APP_URL')).toBe(
      'ENSYDO_FILES_S3_BUCKET and ENSYDO_SMTP_HOST, not ENSYDO_APP_URL',
    );
  });
});
