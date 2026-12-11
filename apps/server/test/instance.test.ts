import type { InstanceInfo } from '@ensydo/core/protocol';
import { describe, expect, it } from 'vitest';
import { createApp } from '../src/app';
import { loadConfig } from '../src/config';
import { testConfig, TEST_DATA_KEY } from './env';
import { Client, setupApp } from './helpers';

const { sql } = setupApp();

const info = async (config = testConfig) =>
  (await (
    await new Client(createApp({ config, sql })).request('/api/instance')
  ).json()) as InstanceInfo;

describe('GET /api/instance', () => {
  it('says who runs the instance and what it uses, without a login', async () => {
    expect(await info({ ...testConfig, mail: undefined, files: undefined })).toEqual({
      operator: {},
      telemetry: 'none',
      email: false,
      // Open sign-up without SMTP: nobody to email an invitation to (pending-shares.ts)
      shareInvites: null,
      // Found by email (USER_DISCOVERY, share-requests.test.ts)
      discovery: true,
      files: false,
      fcm: false,
      billing: null,
      donate: null,
      // In-app feedback (ouzTWmji): on in the tests' config
      feedback: true,
      // No model for search by meaning (n232y15P)
      models: null,
      // Anonymous usage statistics (USAGE_STATS, pYYOGHqD): on in the tests' config
      usageStats: true,
    });
    // Without USAGE_STATS the note doesn't mention them
    expect(await info({ ...testConfig, usageStats: false })).not.toHaveProperty('usageStats');
    // MODEL_URL as given; MODEL_DIR: this server's /models/
    expect(
      await info({ ...testConfig, models: { url: 'https://models.example/x', dir: '/m' } }),
    ).toMatchObject({ models: 'https://models.example/x' });
    expect(await info({ ...testConfig, staticDir: '/web', models: { dir: '/m' } })).toMatchObject({
      models: '/models',
    });
    // DOWNLOADS_S3_*: this server's signed links (routes/models.ts), before MODEL_DIR
    const s3 = {
      endpoint: new URL('https://s3.nl-ams.scw.cloud'),
      bucket: 'm',
      region: 'nl-ams',
      accessKeyId: 'k',
      secretAccessKey: 's',
    };
    expect(
      await info({ ...testConfig, staticDir: '/web', models: { dir: '/m' }, downloads: s3 }),
    ).toMatchObject({ models: '/api/models' });
    // MODEL_URL still wins over the downloads bucket
    expect(
      await info({ ...testConfig, models: { url: 'https://models.example/x' }, downloads: s3 }),
    ).toMatchObject({ models: 'https://models.example/x' });
    // An API-only server doesn't serve MODEL_DIR
    expect(
      await info({ ...testConfig, staticDir: undefined, models: { dir: '/m' } }),
    ).toMatchObject({ models: null });
    const base = {
      DATABASE_URL: 'x',
      ENSYDO_DATA_KEY: TEST_DATA_KEY,
      ENSYDO_APP_URL: 'https://ensydo.example',
    };
    expect(loadConfig({ ...base, ENSYDO_MODEL_URL: ' https://m.example/a ' }).models).toEqual({
      url: 'https://m.example/a',
    });
    expect(() => loadConfig({ ...base, ENSYDO_MODEL_URL: 'ftp://m.example' })).toThrow(/MODEL_URL/);
    expect(await info()).toMatchObject({ email: true, files: true });
    const { operator } = loadConfig({
      DATABASE_URL: 'x',
      ENSYDO_DATA_KEY: TEST_DATA_KEY,
      ENSYDO_APP_URL: 'https://ensydo.example',
      ENSYDO_OPERATOR_NAME: ' Jo Doe ',
      ENSYDO_OPERATOR_EMAIL: 'privacy@ensydo.example',
    });
    const telemetry = {
      endpoints: { traces: 'http://otel/v1/traces' },
      headers: {},
      serviceName: 'ensydo',
      defaultOn: false,
    };
    expect(await info({ ...testConfig, operator, telemetry })).toMatchObject({
      operator: { name: 'Jo Doe', email: 'privacy@ensydo.example' },
      telemetry: 'off',
    });
    expect(
      await info({ ...testConfig, telemetry: { ...telemetry, defaultOn: true } }),
    ).toMatchObject({ telemetry: 'on' });
  });

  it('leaves the operator out when the variables are empty', () => {
    const { operator } = loadConfig({
      DATABASE_URL: 'x',
      ENSYDO_DATA_KEY: TEST_DATA_KEY,
      ENSYDO_APP_URL: 'https://ensydo.example',
      ENSYDO_OPERATOR_NAME: '',
      ENSYDO_OPERATOR_EMAIL: ' ',
    });
    expect(operator).toEqual({});
  });
});
