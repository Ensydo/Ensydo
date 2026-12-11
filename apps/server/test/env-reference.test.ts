import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { APP_SETTINGS, envName, HOSTED_REQUIRED } from '../src/env';
import { ENV_REFERENCE, HOSTED_SETTINGS, INTERNAL_SETTINGS } from '../src/env-reference';

const names = (groups: typeof ENV_REFERENCE) =>
  groups.flatMap((g) => g.vars.flatMap((v) => v.names));
const documented = names(ENV_REFERENCE);
const hosted = names(HOSTED_SETTINGS);

describe('env reference (docs site)', () => {
  it('documents every setting the server reads', () => {
    const internal: readonly string[] = INTERNAL_SETTINGS;
    const missing = APP_SETTINGS.filter((s) => !internal.includes(s)).filter(
      (s) => !documented.includes(envName(s)) && !hosted.includes(envName(s)),
    );
    expect(missing).toEqual([]);
  });

  it('documents only variables that exist', () => {
    const known = (name: string) =>
      /^(DATABASE_URL|PORT|HOST|TZ|OTEL_[A-Z_]+)$/.test(name) ||
      APP_SETTINGS.some((s) => envName(s) === name);
    expect([...documented, ...hosted].filter((name) => !known(name))).toEqual([]);
  });

  it('has every group on the docs page', () => {
    const page = readFileSync(
      new URL('../../site/src/content/docs/docs/self-hosting/configuration.mdx', import.meta.url),
      'utf8',
    );
    const missing = ENV_REFERENCE.map((g) => g.title).filter(
      (title) => !page.includes(`## ${title}\n\n<EnvTable group="${title}" />`),
    );
    expect(missing).toEqual([]);
  });

  it('names each variable once', () => {
    const all = [...documented, ...hosted];
    expect(all.length).toBe(new Set(all).size);
  });

  it('names every setting ENSYDO_PROFILE=hosted requires', () => {
    const profile = HOSTED_SETTINGS.flatMap((g) => g.vars).find((v) =>
      v.names.includes('ENSYDO_PROFILE'),
    )!;
    const missing = HOSTED_REQUIRED.map(envName).filter(
      (name) => !profile.description.includes(`\`${name}\``),
    );
    expect(missing).toEqual([]);
  });
});
