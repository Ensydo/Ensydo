import { describe, expect, it } from 'vitest';
import { redact, redactIds, telemetryPath, telemetryUrl } from '@ensydo/kernel/redact';

const LIST = '7194f51f-a83b-447d-83f7-7534d1b4a35b';
const USER = '0a1b2c3d-4e5f-4061-8a7b-9c8d7e6f5a4b';
/** A Base62 ID (core's shortId) and its link code (the last 8 characters) */
const SHORT = '3fJ8kL2mN9pQ4rS7tU1vW5';
const CODE = 'HS7FANsw';

describe('redact', () => {
  it('cuts queries and fragments off URLs', () => {
    expect(redact('GET https://app.ensydo.com/share?title=Buy%20milk&text=x failed')).toBe(
      'GET https://app.ensydo.com/share failed',
    );
    expect(redact('com.ensydo.app://auth?code=abc#k')).toBe('com.ensydo.app://auth');
  });

  it('keeps stack frames readable', () => {
    const frame = 'at syncNow (https://app.ensydo.com/_app/immutable/chunks/CZYbrnwd.js:12:97595)';
    expect(redact(frame)).toBe(frame);
    expect(redact('Error: "Tap.then()" is not implemented on android')).toBe(
      'Error: "Tap.then()" is not implemented on android',
    );
    expect(redact('getBoundingClientRect is not a function')).toBe(
      'getBoundingClientRect is not a function',
    );
  });

  it('replaces emails, IDs and tokens', () => {
    expect(redact('no user carol@example.org')).toBe('no user <email>');
    expect(redact('item 7194f51f-a83b-447d-83f7-7534d1b4a35b gone')).toBe('item <id> gone');
    expect(redact('key 3fJ8kL2mN9pQ4rS7tU1vW5xY missing')).toBe('key <token> missing');
  });

  it('replaces list, filter and task codes and tag names in the app’s paths', () => {
    expect(redact(`no list at https://app.ensydo.com/l/${CODE}`)).toBe(
      'no list at https://app.ensydo.com/l/<id>',
    );
    expect(redact(`open /today/t/${CODE} failed`)).toBe('open /today/t/<id> failed');
    expect(redact(`/l/${SHORT}/t/${CODE}`)).toBe('/l/<id>/t/<id>');
    expect(redact(`/f/${CODE}, /tag/Groceries/t/${CODE}`)).toBe('/f/<id>, /tag/-/t/<id>');
    // Not a path of the app's: a word after `/t/` of another length
    expect(redact('see a/t/b and /t/short')).toBe('see a/t/b and /t/short');
  });

  it('drops long quoted values', () => {
    expect(redact('bad title "Call the dentist about the appointment on Friday"')).toBe(
      'bad title "…"',
    );
    expect(redact('no task "Call the dentist on Friday"')).toBe('no task "…"');
  });
});

describe('redactIds', () => {
  it('replaces IDs and paths’ codes only, for our own log lines', () => {
    expect(
      redactIds(
        `error: duplicate key value; Key (space_id, user_id)=(${LIST}, ${USER}) already exists.`,
      ),
    ).toBe('error: duplicate key value; Key (space_id, user_id)=(<id>, <id>) already exists.');
    expect(
      redactIds(`client info: {"message":"GET /l/${CODE} at /tag/Milk","user":"${USER}"}`),
    ).toBe('client info: {"message":"GET /l/<id> at /tag/-","user":"<id>"}');
    // Everything else stays: it's ours.
    const line = 'reminder emails sent: 3, "a quoted value that is quite long" at x.ts:12:97595';
    expect(redactIds(line)).toBe(line);
  });
});

describe('telemetry URLs', () => {
  it('cut queries and tag names', () => {
    expect(telemetryPath('/tag/Groceries/t/abcdefgh?x=1#y')).toBe('/tag/-/t/:id');
    expect(telemetryPath('/tag/')).toBe('/tag/-');
    // A read-only link's token, whatever its letters (1i6f9mqd)
    expect(telemetryPath('/s/abcdefghijklmnopqrstuvwxyzabcdefghijklmnopq#secret')).toBe('/s/:id');
    expect(telemetryPath('/s/aaaa')).toBe('/s/:id');
    // Only a segment right after `s` is cut, not a word that starts with s
    expect(telemetryPath('/settings/sharing')).toBe('/settings/sharing');
    expect(telemetryPath('/v/abcdefghijklmnopqrstuvwxyzabcdefghijklmnopq#secret')).toBe('/v/:id');
    expect(telemetryPath('/api/view/aaaa/files/x')).toBe('/api/view/:id/files/x');
  });

  it('blank list, filter and task codes in the app’s paths', () => {
    expect(telemetryPath(`/l/${CODE}`)).toBe('/l/:id');
    expect(telemetryPath(`/t/${CODE}`)).toBe('/t/:id');
    expect(telemetryPath(`/f/${CODE}/t/${CODE}`)).toBe('/f/:id/t/:id');
    expect(telemetryPath(`/l/${SHORT}/t/${SHORT}`)).toBe('/l/:id/t/:id');
    expect(telemetryPath(`/today/t/${CODE}#x`)).toBe('/today/t/:id');
    expect(telemetryPath(`/l/${CODE}/`)).toBe('/l/:id/');
  });

  it('blank IDs in the API’s paths', () => {
    const passkey = 'AaBbCcDdEeFf0123456789_-AaBbCcDdEeFf0123456789';
    const link = 'Q2x-Hb_k3vZr8wPq1nT6yA';
    for (const [path, sent] of [
      [`/api/spaces/${LIST}/members`, '/api/spaces/:id/members'],
      [`/api/spaces/${LIST}/members/${USER}`, '/api/spaces/:id/members/:id'],
      [`/api/spaces/${LIST}/pending/${USER}`, '/api/spaces/:id/pending/:id'],
      [`/api/spaces/${LIST}/files/${USER}/copy`, '/api/spaces/:id/files/:id/copy'],
      [`/api/agents/${USER}/sessions/${LIST}`, '/api/agents/:id/sessions/:id'],
      [`/api/shares/${LIST}/accept`, '/api/shares/:id/accept'],
      [`/api/admin/users/${USER}`, '/api/admin/users/:id'],
      [`/api/links/${link}`, '/api/links/:id'],
      [`/api/passkeys/${passkey}/used`, '/api/passkeys/:id/used'],
      [`/api/x/backup-${LIST}.json`, '/api/x/backup-:id.json'],
      [
        `https://ensydo.test/api/spaces/${LIST}/rekey?x=${USER}`,
        'https://ensydo.test/api/spaces/:id/rekey',
      ],
    ])
      expect(telemetryPath(path!)).toBe(sent);
  });

  it('keep our own words, routes and files', () => {
    for (const path of [
      '/',
      '/today',
      '/settings/sharing',
      '/dev/motion',
      '/history',
      '/api/telemetry/v1/traces',
      '/api/spaces/:id/members',
      '/api/*',
      '/api/passkeys/options',
      '/api/auth/app-callback',
      '/api/app/download/v0.150.0/ensydo-0.150.0.apk',
      '/_app/immutable/chunks/CZYbrnwd.js',
      'https://ensydo.test',
      'https://ensydo.test/api/me',
    ])
      expect(telemetryPath(path)).toBe(path);
  });

  it('keep only the origin of other sites', () => {
    const own = ['https://ensydo.test'];
    expect(telemetryUrl('https://ensydo.test/tag/Milk?q=1', own)).toBe('https://ensydo.test/tag/-');
    expect(telemetryUrl(`https://ensydo.test/l/${CODE}/t/${CODE}`, own)).toBe(
      'https://ensydo.test/l/:id/t/:id',
    );
    expect(telemetryUrl(`/api/spaces/${LIST}/members`, own)).toBe('/api/spaces/:id/members');
    expect(telemetryUrl('https://calendar.example/ical/secret/basic.ics', own)).toBe(
      'https://calendar.example',
    );
    expect(telemetryUrl('/api/me?q=1', own)).toBe('/api/me');
    expect(telemetryUrl('data:text/plain,Milk', own)).toBe('data:');
  });
});
