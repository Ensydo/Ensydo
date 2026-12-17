import { readFileSync, writeFileSync } from 'node:fs';
import { cwd, env } from 'node:process';
import { describe, expect, it } from 'vitest';
import { appJoinIntent, parseJoinLink } from './join-link';

/**
 * Vectors for the Rust core's join links (`crates/ensydo-core/src/features/account/join_link.rs`,
 * `tests/join_link.rs`): the web's real `parseJoinLink` on links that try its every rule.
 *
 * After changing it: `UPDATE_RUST_FIXTURES=1 pnpm vitest run rust-join-link` in `apps/web`, then
 * `pnpm format` (this test compares the file as `JSON.stringify` writes it).
 */
const file = `${cwd()}/../../crates/ensydo-core/fixtures/join-links.fixture.json`;
const update = !!env.UPDATE_RUST_FIXTURES;

/** What Android hands the app for the join page's intent: its data with the app's scheme. */
const fromIntent = (server: string, token: string) => {
  const intent = appJoinIntent(server, token, 'https://play.example/fallback');
  return `com.ensydo.app://${intent.slice('intent://'.length, intent.indexOf('#Intent'))}`;
};

const LINKS = [
  fromIntent('https://ensydo.example.org', 'tok-123_x'),
  fromIntent('https://ensydo.example.org:8443/', 'a b+c/d=='),
  fromIntent('http://localhost:5173', 'dev'),
  fromIntent('http://127.0.0.1:3000', 'dev'),
  fromIntent('http://[::1]:3000', 'dev'),
  fromIntent('http://ensydo.example.org', 'clear'),
  fromIntent('ftp://ensydo.example.org', 'x'),
  fromIntent('not a url', 'x'),
  fromIntent('https://ensydo.example.org', ''),
  'com.ensydo.app://join?server=https%3A%2F%2FEnsydo.Example.org%2Fsome%2Fpath&token=t',
  'com.ensydo.app://join/?server=https://e.example&token=t',
  'com.ensydo.app://join/more?server=https://e.example&token=t',
  'com.ensydo.app://join:80?server=https://e.example&token=t',
  'com.ensydo.app://auth?server=https://e.example&token=t',
  'com.ensydo.app:///join?server=https://e.example&token=t',
  'com.ensydo.app://join?token=t',
  'com.ensydo.app://join?server=https://e.example&token=t&token=u',
  'com.ensydo.app://join?server=https://bücher.example&token=t',
  'https://app.ensydo.com/join#token=abc',
  'https://app.ensydo.com:443/join#token=abc%20d',
  'https://self.example:8443/join#token=abc&x=1',
  'https://app.ensydo.com/join?token=abc',
  'https://app.ensydo.com/join/#token=abc',
  'https://app.ensydo.com/join#token=',
  'https://app.ensydo.com/t/abc',
  'http://app.ensydo.com/join#token=abc',
  'other.app://join?server=https://e.example&token=t',
  'nonsense',
  '',
];

describe('join links for the Rust core', () => {
  it('match the fixture', () => {
    const now = { links: LINKS.map((url) => ({ url, link: parseJoinLink(url) })) };
    if (update) writeFileSync(file, `${JSON.stringify(now, null, 2)}\n`);
    const text = readFileSync(file, 'utf8');
    expect(JSON.stringify(JSON.parse(text))).toBe(JSON.stringify(now));
  });
});
