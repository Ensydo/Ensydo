import { readFileSync, writeFileSync } from 'node:fs';
import { cwd, env } from 'node:process';
import { describe, expect, it } from 'vitest';
import { deviceLabel, isMobileDevice, timeAgo } from './devices';
import { getLocale } from './i18n';

/**
 * Vectors for the Rust core's device list (`crates/ensydo-core/src/features/account/devices.rs`,
 * `tests/devices.rs`): the web's real `deviceLabel`, `isMobileDevice` and `timeAgo` (in English)
 * on the user agents the server keeps and on times around each unit's edge.
 *
 * After changing it: `UPDATE_RUST_FIXTURES=1 pnpm vitest run rust-devices` in `apps/web`, then
 * `pnpm format` (this test compares the file as `JSON.stringify` writes it).
 */
const file = `${cwd()}/../../crates/ensydo-core/fixtures/devices.fixture.json`;
const update = !!env.UPDATE_RUST_FIXTURES;

const NOW = Date.parse('2026-12-17T12:00:00.000Z');

const AGENTS = [
  null,
  '',
  'Firefox · Android',
  'Chrome · Windows',
  'Safari · iOS',
  'Edge · macOS',
  'Chrome · Linux',
  'Firefox',
  'Browser',
  'Browser · Android',
  'Android app',
  'CLI',
  'Chrome extension',
  'Firefox extension',
  'Browser extension',
  'ensydo-cli/1.2.0 (linux)',
  'Mozilla/5.0 (Linux; Android 14; Pixel 8; wv) AppleWebKit/537.36 Chrome/120.0 Mobile Safari/537.36',
  'Mozilla/5.0 (iPhone; CPU iPhone OS 17_0 like Mac OS X) AppleWebKit/605.1.15 Version/17.0 Mobile/15E148 Safari/604.1',
  'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 Chrome/120.0 Safari/537.36 Edg/120.0',
  'Mozilla/5.0 (X11; Linux x86_64; rv:121.0) Gecko/20100101 Firefox/121.0',
  'curl/8.0',
];

/** Seconds before NOW. */
const AGES = [-30, 0, 59, 60, 61, 3599, 3600, 7199, 86399, 86400, 86400 * 45 + 7];
const TIMES = [
  ...AGES.map((s) => new Date(NOW - s * 1000).toISOString()),
  '2026-12-17',
  'not a date',
];

describe('the device list for the Rust core', () => {
  it('matches the fixture', () => {
    expect(getLocale()).toBe('en');
    const now = {
      now: NOW,
      agents: AGENTS.map((ua) => ({ ua, label: deviceLabel(ua), mobile: isMobileDevice(ua) })),
      times: TIMES.map((iso) => ({ iso, ago: timeAgo(iso, NOW) })),
    };
    if (update) writeFileSync(file, `${JSON.stringify(now, null, 2)}\n`);
    const text = readFileSync(file, 'utf8');
    expect(JSON.stringify(JSON.parse(text))).toBe(JSON.stringify(now));
  });
});
