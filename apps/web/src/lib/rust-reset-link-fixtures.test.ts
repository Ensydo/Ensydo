import { readFileSync, writeFileSync } from 'node:fs';
import { cwd, env } from 'node:process';
import { describe, expect, it } from 'vitest';
import { routeLaunch } from './app/launch-route';

/**
 * Vectors for the Rust core's reset links (`crates/ensydo-core/src/features/account/reset_link.rs`,
 * `tests/reset_link.rs`): the web's real `routeLaunch` on links that try its every rule. The app
 * takes them as App Links, so only https ones count; the server is the link's origin.
 *
 * After changing it: `UPDATE_RUST_FIXTURES=1 pnpm vitest run rust-reset-link` in `apps/web`, then
 * `pnpm format` (this test compares the file as `JSON.stringify` writes it).
 */
const file = `${cwd()}/../../crates/ensydo-core/fixtures/reset-links.fixture.json`;
const update = !!env.UPDATE_RUST_FIXTURES;

const LINKS = [
  'https://app.ensydo.com/reset-password#token=abc&email=a%40example.org',
  'https://app.ensydo.com/reset-password#email=a@example.org&token=abc',
  'https://self.example:8443/reset-password#token=t%20u&email=b%2Bc%40example.org&x=1',
  'https://app.ensydo.com:443/reset-password#token=abc&email=a@example.org',
  'https://Ensydo.Example.org/reset-password#token=abc&email=a@example.org',
  'https://app.ensydo.com/reset-password#token=abc&token=def&email=a@example.org',
  'https://app.ensydo.com/reset-password#token=abc',
  'https://app.ensydo.com/reset-password#email=a@example.org',
  'https://app.ensydo.com/reset-password#token=&email=a@example.org',
  'https://app.ensydo.com/reset-password?token=abc&email=a@example.org',
  'https://app.ensydo.com/reset-password/#token=abc&email=a@example.org',
  'https://app.ensydo.com/reset#token=abc&email=a@example.org',
  'https://app.ensydo.com/join#token=abc',
  'http://app.ensydo.com/reset-password#token=abc&email=a@example.org',
  'com.ensydo.app://reset-password#token=abc&email=a@example.org',
  'nonsense',
];

const state = { bundled: true, extension: false };

/** What the web's start reads from `url`, as the app takes it: an https App Link only. */
function read(url: string) {
  if (!URL.canParse(url)) return null;
  const u = new URL(url);
  const reset = routeLaunch(url, state).reset;
  return reset && u.protocol === 'https:' ? { server: u.origin, ...reset } : null;
}

describe('reset links for the Rust core', () => {
  it('match the fixture', () => {
    const now = { links: LINKS.map((url) => ({ url, link: read(url) })) };
    if (update) writeFileSync(file, `${JSON.stringify(now, null, 2)}\n`);
    const text = readFileSync(file, 'utf8');
    expect(JSON.stringify(JSON.parse(text))).toBe(JSON.stringify(now));
  });
});
