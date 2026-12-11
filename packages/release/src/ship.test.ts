import { execFileSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { Git } from './git.ts';
import {
  afterDeploy,
  alreadyTagged,
  canGoOn,
  deployCheck,
  digestOf,
  flakyTests,
  gateJob,
  homelabRunsApp,
  homelabRunsSite,
  liveVersion,
  onScaleway,
  pickRun,
  pin,
  pinSiteTfvars,
  pinTfvars,
  RELEASE_REF,
  releaseDispatch,
  serves,
  tfvarsHasSite,
  tfvarsVersion,
  verdict,
  type Job,
} from './ship-logic.ts';

const COMPOSE = `services:
  app:
    image: gitea.schorn.me/chrschorn/ensydo:0.579.0@sha256:aaa111
  backup:
    image: gitea.schorn.me/chrschorn/ensydo-backup:0.579.0@sha256:bbb222
  site:
    image: gitea.schorn.me/chrschorn/ensydo-site:0.579.0@sha256:eee555
`;

describe('homelab pins', () => {
  it('reads the live version', () => {
    expect(liveVersion(COMPOSE)).toBe('0.579.0');
    expect(() => liveVersion('services: {}')).toThrow(/no Ensydo image/);
  });

  it('pins one image at a time', () => {
    const once = pin(COMPOSE, 'ensydo', '0.580.0', 'sha256:ccc333');
    expect(once).toContain('chrschorn/ensydo:0.580.0@sha256:ccc333');
    expect(once).toContain('chrschorn/ensydo-backup:0.579.0@sha256:bbb222');
    expect(pin(once, 'ensydo-backup', '0.580.0', 'sha256:ddd444')).toContain(
      'ensydo-backup:0.580.0@sha256:ddd444',
    );
  });

  it('pins the website apart from the app', () => {
    const app = pin(COMPOSE, 'ensydo', '0.580.0', 'sha256:ccc333');
    expect(app).toContain('chrschorn/ensydo-site:0.579.0@sha256:eee555');
    const site = pin(app, 'ensydo-site', '0.580.0', 'sha256:fff666');
    expect(site).toContain('chrschorn/ensydo-site:0.580.0@sha256:fff666');
    expect(site).toContain('chrschorn/ensydo:0.580.0@sha256:ccc333');
    expect(liveVersion(site)).toBe('0.580.0');
  });

  it('reads the digest from imagetools inspect', () => {
    expect(digestOf('Name:      x\nMediaType: y\nDigest:    sha256:abc123\n')).toBe(
      'sha256:abc123',
    );
    expect(digestOf('ERROR: not found')).toBe('');
  });
});

// chrschorn/ensydo-infra's envs/prod.tfvars, as it is before the cutover.
const TFVARS = `environment     = "prod"
hostname        = "app.ensydo.com"
serve_hostname = false
running         = true

# The image (scripts/bump.sh; a deploy copies it into the registry with this digest)
image_source = "gitea.schorn.me/chrschorn/ensydo"
image_tag    = "0.670.0"
image_digest = "sha256:aaa111"
`;

describe('Scaleway pins (prod from the cutover on)', () => {
  it('serves app.ensydo.com from Scaleway only once prod serves its host name there', () => {
    expect(onScaleway(TFVARS)).toBe(false);
    expect(onScaleway(TFVARS.replace('serve_hostname = false', 'serve_hostname = true'))).toBe(
      true,
    );
    expect(
      onScaleway(TFVARS.replace('serve_hostname = false', 'serve_hostname  = true # moved')),
    ).toBe(true);
    expect(onScaleway('')).toBe(false);
  });

  it('bumps the site on the homelab only once the app is gone from its stack', () => {
    // A stack deploy brings up every service in it: with the app still pinned, a site bump would
    // start a second server next to Scaleway's.
    expect(homelabRunsApp(COMPOSE)).toBe(true);
    const siteOnly = `services:\n  site:\n    image: gitea.schorn.me/chrschorn/ensydo-site:0.579.0@sha256:eee555\n`;
    expect(homelabRunsApp(siteOnly)).toBe(false);
  });

  it('reads the version prod runs there', () => {
    expect(tfvarsVersion(TFVARS)).toBe('0.670.0');
    expect(() => tfvarsVersion('running = true')).toThrow(/no image_tag/);
  });

  it('pins tag and digest, and nothing else', () => {
    const next = pinTfvars(TFVARS, '0.671.0', 'sha256:bbb222');
    expect(next).toBe(
      TFVARS.replace('"0.670.0"', '"0.671.0"').replace('"sha256:aaa111"', '"sha256:bbb222"'),
    );
    expect(tfvarsVersion(next)).toBe('0.671.0');
    expect(() => pinTfvars('running = true', '0.671.0', 'sha256:bbb222')).toThrow(/no image_tag/);
    expect(() => pinTfvars('image_tag = "0.670.0"\n', '0.671.0', 'sha256:bbb222')).toThrow(
      /no image_digest/,
    );
  });
});

describe('the website on Scaleway (ZoxpbZIq)', () => {
  const WITH_SITE = `${TFVARS}
site_image_tag    = "0.670.0"
site_image_digest = "sha256:ccc333"
`;

  it('pins the site only once the tfvars have it', () => {
    expect(tfvarsHasSite(TFVARS)).toBe(false);
    expect(tfvarsHasSite(WITH_SITE)).toBe(true);
  });

  it("pins the site's tag and digest, and leaves the app's alone", () => {
    const app = pinTfvars(WITH_SITE, '0.671.0', 'sha256:bbb222');
    // The app's pair doesn't touch the site's lines (both end in image_tag).
    expect(app).toContain('site_image_tag    = "0.670.0"');
    expect(app).toContain('site_image_digest = "sha256:ccc333"');
    const both = pinSiteTfvars(app, '0.671.0', 'sha256:ddd444');
    expect(both).toBe(
      WITH_SITE.replace('image_tag    = "0.670.0"', 'image_tag    = "0.671.0"')
        .replace('"sha256:aaa111"', '"sha256:bbb222"')
        .replace('site_image_tag    = "0.670.0"', 'site_image_tag    = "0.671.0"')
        .replace('"sha256:ccc333"', '"sha256:ddd444"'),
    );
    expect(tfvarsVersion(both)).toBe('0.671.0');
    expect(() => pinSiteTfvars(TFVARS, '0.671.0', 'sha256:ddd444')).toThrow(/no site_image_tag/);
    expect(() =>
      pinSiteTfvars(`${TFVARS}site_image_tag = "0.670.0"\n`, '0.671.0', 'sha256:ddd444'),
    ).toThrow(/no site_image_digest/);
  });

  it('bumps the site on the homelab only while its stack still runs it', () => {
    expect(homelabRunsSite(COMPOSE)).toBe(true);
    expect(homelabRunsSite('services:\n  db:\n    image: postgres:18\n')).toBe(false);
  });
});

describe('gateJob', () => {
  it("takes visual's parts for visual, and only e2e's own jobs for e2e", () => {
    for (const n of ['visual', 'motion (1)', 'motion (2)', 'screenshots', 'android'])
      expect(gateJob('visual', n)).toBe(true);
    for (const n of ['e2e', 'tag', 'motionless', 'status'])
      expect(gateJob('visual', n)).toBe(false);
    expect(gateJob('e2e', 'e2e')).toBe(true);
    expect(gateJob('e2e', 'e2e (3)')).toBe(true);
    expect(gateJob('e2e', 'android')).toBe(false);
  });
});

describe('flakyTests', () => {
  it('lists the tests of the summary, once each', () => {
    const log = [
      '2026-10-30T00:22:07.1Z   ✓  1 [chromium] › e2e/a.spec.ts:1:1 › passes',
      '2026-10-30T00:22:07.2Z   1 flaky',
      '2026-10-30T00:22:07.3Z     [chromium] › e2e/phone.spec.ts:2540:3 › phone (dark): card',
      '2026-10-30T00:22:07.4Z   1 failed',
      '2026-10-30T00:22:07.5Z     [chromium] › e2e/phone.spec.ts:2540:3 › phone (dark): card',
      '2026-10-30T00:22:07.6Z   269 passed (26.7m)',
      '2026-10-30T00:22:07.7Z     [chromium] › e2e/later.spec.ts:1:1 › not in the summary',
    ].join('\n');
    expect(flakyTests(log)).toEqual(['[chromium] › e2e/phone.spec.ts:2540:3 › phone (dark): card']);
  });

  it("takes the gate's FLAKY lines over the summary, and drops the summary's ruler", () => {
    const summary = [
      '2026-11-05T13:24:50.1Z   2 failed',
      '2026-11-05T13:24:50.2Z     e2e-motion/motion.spec.ts:51:3 › phone-new-long-section ──────────',
      '2026-11-05T13:24:50.3Z     e2e-motion/motion.spec.ts:51:3 › phone-resort-changed ───────',
      '2026-11-05T13:24:50.4Z   1 skipped',
      '2026-11-05T13:24:50.5Z   121 passed (6.9m)',
    ];
    expect(flakyTests(summary.join('\n'))).toEqual([
      'e2e-motion/motion.spec.ts:51:3 › phone-new-long-section',
      'e2e-motion/motion.spec.ts:51:3 › phone-resort-changed',
    ]);
    const log = [
      ...summary,
      '2026-11-05T13:25:40.1Z FLAKY: e2e-motion/motion.spec.ts › phone-new-long-section',
      '2026-11-05T13:25:40.2Z FLAKY: e2e-motion/motion.spec.ts › phone-resort-changed',
      '2026-11-05T13:25:40.3Z flaky=2',
    ].join('\n');
    expect(flakyTests(log)).toEqual([
      'e2e-motion/motion.spec.ts › phone-new-long-section',
      'e2e-motion/motion.spec.ts › phone-resort-changed',
    ]);
  });
});

describe('verdict', () => {
  const job = (name: string, conclusion: string | null): Job => ({
    id: 1,
    name,
    status: 'completed',
    conclusion,
  });

  it('is none once the tag is made', () => {
    expect(verdict([job('version', 'success'), job('tag', 'success')], '')).toBeNull();
  });

  it.each([
    ['2026-10-30T00:51:00Z CI on e4ae90e is red, not releasing: https://x', 5],
    ['CI never ran on e4ae90e (only a push…)', 5],
    ['nothing to release: v0.580.0 is e4ae90e', 0],
    ['e4ae90e is older than v0.580.0', 2],
    ['something else entirely', 2],
  ])("names the version job's refusal: %s → %i", (line, code) => {
    const e = verdict(
      [job('version', 'failure'), job('tag', 'skipped')],
      `releasing e4ae90e as 0.580.0\n${line}\n`,
    )!;
    expect(e.code).toBe(code);
  });

  it("names the red gates and the site, once each (the run lists a called workflow's job twice)", () => {
    const jobs = [
      job('version', 'success'),
      job('e2e', 'success'),
      job('visual', 'failure'),
      job('visual', 'failure'),
      job('tag', 'skipped'),
    ];
    expect(verdict(jobs, '')).toMatchObject({
      code: 6,
      message: 'not releasing (push a fix): visual red',
    });
    expect(
      verdict(
        [
          job('version', 'success'),
          job('e2e', 'success'),
          job('site', 'failure'),
          job('tag', 'skipped'),
        ],
        '',
      ),
    ).toMatchObject({ code: 6, message: 'not releasing (push a fix): site red' });
    expect(
      verdict(
        [
          job('version', 'success'),
          job('e2e', 'success'),
          job('desktop-e2e', 'failure'),
          job('tag', 'skipped'),
        ],
        '',
      ),
    ).toMatchObject({ code: 6, message: 'not releasing (push a fix): desktop-e2e red' });
    expect(verdict([job('version', 'success'), job('tag', 'failure')], '')!.message).toMatch(
      /a gate or the tag failed/,
    );
  });
});

describe('after the image', () => {
  const job = (name: string, status: string, conclusion: string | null = null): Job => ({
    id: 1,
    name,
    status,
    conclusion,
  });
  // Run 3941: everything out but cli, hung on the small runner for 90 min.
  const hung = [
    job('tag', 'completed', 'success'),
    job('image', 'completed', 'success'),
    job('notes', 'completed', 'success'),
    job('android', 'completed', 'success'),
    job('cli', 'in_progress'),
    job('extension', 'completed', 'success'),
    job('desktop', 'completed', 'success'),
    job('windows', 'completed', 'success'),
    job('play', 'completed', 'success'),
    job('prune', 'waiting'),
  ];

  it('goes on to the deploy once the image job is done, not the whole run', () => {
    expect(canGoOn('in_progress', hung)).toBe(true);
    expect(
      canGoOn('in_progress', [job('tag', 'completed', 'success'), job('image', 'in_progress')]),
    ).toBe(false);
    expect(canGoOn('in_progress', [job('e2e', 'in_progress')])).toBe(false);
    expect(canGoOn('completed', [job('tag', 'completed', 'failure')])).toBe(true);
  });

  it('waits for the jobs after the deploy, without warnings until late', () => {
    expect(afterDeploy(hung, false)).toEqual({
      pending: ['cli', 'prune'],
      warnings: [],
      cli: false,
    });
  });

  it('names the hung jobs once late', () => {
    expect(afterDeploy(hung, true)).toEqual({
      pending: ['cli', 'prune'],
      warnings: [
        "WARNING: the release's cli job isn't done (in_progress)",
        "WARNING: the release's prune job isn't done (waiting)",
      ],
      cli: false,
    });
  });

  it('names failed jobs, and has the CLI once cli succeeded', () => {
    const done = hung.map((j) =>
      j.name === 'cli'
        ? job('cli', 'completed', 'success')
        : j.name === 'prune'
          ? job('prune', 'completed', 'success')
          : j.name === 'android'
            ? job('android', 'completed', 'failure')
            : j.name === 'play'
              ? job('play', 'completed', 'failure')
              : j,
    );
    expect(afterDeploy(done, false)).toEqual({
      pending: [],
      warnings: [
        "WARNING: the release's android job is failure",
        // The Google Play upload (RDNowZFa): nothing waits for it, the warning is its alarm.
        "WARNING: the release's play job is failure",
      ],
      cli: true,
    });
  });
});

/** A throwaway repo with releases: `release(v, migration?)` commits (adding the file) and tags. */
function releases() {
  const dir = mkdtempSync(join(tmpdir(), 'ship-test-'));
  const run = (...a: string[]) =>
    execFileSync('git', a, {
      cwd: dir,
      encoding: 'utf8',
      env: {
        ...process.env,
        GIT_AUTHOR_NAME: 't',
        GIT_AUTHOR_EMAIL: 't@t',
        GIT_COMMITTER_NAME: 't',
        GIT_COMMITTER_EMAIL: 't@t',
      },
    }).trim();
  run('init', '-q', '-b', 'main');
  mkdirSync(join(dir, 'apps/server/migrations'), { recursive: true });
  const release = (v: string, migration = '') => {
    if (migration) {
      writeFileSync(join(dir, 'apps/server/migrations', migration), '-- x\n');
      run('add', '.');
    }
    run('commit', '-q', '--allow-empty', '-m', `feat: ${v}`);
    run('tag', `v${v}`);
  };
  return { release, git: new Git(dir) };
}

describe('the deploy check (14#1)', () => {
  it('diffs the migrations from the live version, not the newest tag', () => {
    // v0.600.0 brought a drop and was held back (exit 3); v0.600.1 is a fix on top of it.
    const r = releases();
    r.release('0.599.0');
    r.release('0.600.0', '033_drop_x.sql');
    r.release('0.600.1');
    const { exit, migrations } = deployCheck(r.git, '0.600.1', '0.599.0', false);
    expect(migrations).toBe('A\tapps/server/migrations/033_drop_x.sql');
    expect(exit?.code).toBe(3);
    expect(exit?.message).toMatch(/since live 0\.599\.0/);
    expect(exit?.message).toMatch(/ensydo-ship deploy 0\.600\.1 --migrations-ok/);
  });

  it('deploys reviewed migrations with --migrations-ok, and none without asking', () => {
    const r = releases();
    r.release('0.597.1');
    r.release('0.598.0', '033_add_table.sql');
    r.release('0.598.1');
    expect(deployCheck(r.git, '0.598.0', '0.597.1', true)).toEqual({
      exit: null,
      migrations: 'A\tapps/server/migrations/033_add_table.sql',
    });
    expect(deployCheck(r.git, '0.598.1', '0.598.0', false)).toEqual({
      exit: null,
      migrations: '',
    });
  });

  it('refuses what prod runs already, or an unknown live version', () => {
    const r = releases();
    r.release('0.599.0');
    r.release('0.600.0');
    expect(deployCheck(r.git, '0.599.0', '0.600.0', true).exit).toMatchObject({
      code: 2,
      message: 'live is 0.600.0, not deploying 0.599.0',
    });
    expect(() => deployCheck(r.git, '0.600.0', '0.598.0', false)).toThrow(/no tag v0\.598\.0/);
  });
});

describe('a target that is tagged already', () => {
  it('is nothing to release when live, else names the deploy', () => {
    expect(alreadyTagged('v0.600.0', 'abc1234def', '0.600.0')).toMatchObject({
      code: 0,
      message: 'nothing to release: v0.600.0 is abc1234',
    });
    const e = alreadyTagged('v0.600.0', 'abc1234def', '0.599.0');
    expect(e.code).toBe(3);
    expect(e.message).toMatch(/^tagged but not deployed: .*ensydo-ship deploy 0\.600\.0 /);
  });
});

describe('prod runs the version (14#6)', () => {
  it('only with that version and its database', () => {
    expect(serves({ ok: true, version: '0.601.0', build: 1486, db: true }, '0.601.0')).toBe(true);
    expect(serves({ ok: false, version: '0.601.0', db: false }, '0.601.0')).toBe(false);
    expect(serves({ ok: true, version: '0.600.0', db: true }, '0.601.0')).toBe(false);
    expect(serves(null, '0.601.0')).toBe(false);
    expect(serves('<html>502</html>', '0.601.0')).toBe(false);
  });
});

describe('the Release run (14#5)', () => {
  const run = (id: number, created_at: string, path = 'release.yaml@refs/heads/main') => ({
    id,
    path,
    event: 'workflow_dispatch',
    created_at,
  });
  const others = [
    run(10, '2026-11-03T20:00:30Z'),
    run(11, '2026-11-03T20:00:40Z'),
    run(9, '2026-11-03T20:00:50Z', 'dev-check.yaml@refs/heads/main'),
    run(8, '2026-11-03T19:59:00Z'),
  ];

  it("takes the id Gitea answered the dispatch with, not another session's run", () => {
    expect(pickRun({ workflow_run_id: 11 }, others, '2026-11-03T20:00:00Z')).toBe(11);
  });

  it('falls back to the oldest Release run since the dispatch when the answer got lost', () => {
    expect(pickRun({}, others, '2026-11-03T20:00:00Z')).toBe(10);
    expect(pickRun({}, others, '2026-11-03T20:01:00Z')).toBe(0);
  });
});

describe('the Release dispatch (P90QCkU0)', () => {
  // main's release.yaml on an older commit called scripts it didn't have yet (0.647.0, 0.648.0
  // shipped without an APK): the run goes to a branch on the commit itself.
  it('moves the release branch to the commit, also back, and dispatches there', () => {
    const tmp = mkdtempSync(join(tmpdir(), 'ship-dispatch-'));
    const sh = (cwd: string, ...a: string[]) =>
      execFileSync('git', a, { cwd, encoding: 'utf8' }).trim();
    mkdirSync(join(tmp, 'origin.git'));
    sh(join(tmp, 'origin.git'), 'init', '-q', '--bare');
    mkdirSync(join(tmp, 'w'));
    const w = join(tmp, 'w');
    sh(w, 'init', '-q', '-b', 'main');
    sh(w, 'remote', 'add', 'origin', join(tmp, 'origin.git'));
    const commit = (m: string) => {
      writeFileSync(join(w, 'f'), m);
      sh(w, 'add', 'f');
      sh(w, '-c', 'user.name=t', '-c', 'user.email=t@t', 'commit', '-qm', m);
      return sh(w, 'rev-parse', 'HEAD');
    };
    const a = commit('feat: a');
    const b = commit('feat: b');
    sh(w, 'push', '-q', 'origin', 'main');
    const git = new Git(w);
    const at = () => sh(w, 'ls-remote', 'origin', `refs/heads/${RELEASE_REF}`).split('\t')[0];

    const d = releaseDispatch(b);
    git.run(...d.push);
    expect(at()).toBe(b);
    expect(d.body).toEqual({ ref: RELEASE_REF, inputs: { commit: b } });
    // A release of an older commit than the last attempt (that one turned red meanwhile)
    git.run(...releaseDispatch(a).push);
    expect(at()).toBe(a);
    // main stays where it was
    expect(sh(w, 'ls-remote', 'origin', 'refs/heads/main').split('\t')[0]).toBe(b);
    expect(RELEASE_REF).not.toBe('main');
  });
});
