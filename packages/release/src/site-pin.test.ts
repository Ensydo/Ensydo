import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import {
  parseSiteTag,
  releaseSitePin,
  SITE_PATHS,
  sitePin,
  siteRun,
  siteTag,
  tfvarsSiteTag,
  touchesSite,
  type Site,
} from './site-pin.ts';

const A = 'a'.repeat(40);
const B = 'b'.repeat(40);
const C = 'c'.repeat(40);
// main: A → B → C, each one after the other.
const order = [A, B, C];
const isAncestor = (x: string, y: string) => order.indexOf(x) <= order.indexOf(y);

describe('which changes a site deploy puts out (PcP4FokL)', () => {
  it('the site and the changelog code its build copies', () => {
    expect(touchesSite(['apps/site/src/pages/index.astro'])).toBe(true);
    expect(touchesSite(['apps/web/src/x.ts', 'packages/release/src/changelog.ts'])).toBe(true);
  });

  it('not the facts about the app, which come from the release', () => {
    expect(
      touchesSite([
        'docs/crypto.md',
        'apps/server/src/env-reference.ts',
        'apps/cli/src/commands.ts',
        'apps/web/e2e-marketing/tour.spec.ts',
        'pnpm-lock.yaml',
        'packages/release/src/changelog.test.ts',
        'apps/sitemap.ts',
      ]),
    ).toBe(false);
  });
});

describe('the site tag', () => {
  it("a site deploy's tag says its release and commit", () => {
    expect(siteTag('v0.686.0', A)).toBe(`0.686.0-site.${'a'.repeat(12)}`);
    expect(parseSiteTag(siteTag('0.686.0', A))).toEqual({
      release: '0.686.0',
      commit: 'a'.repeat(12),
    });
  });

  it("a release's own site is its version", () => {
    expect(parseSiteTag('0.686.0')).toEqual({ release: '0.686.0', commit: null });
  });

  it('refuses what it can not read back', () => {
    expect(() => siteTag('latest', A)).toThrow('not a release');
    expect(() => siteTag('0.686.0', 'abc123')).toThrow('not a full commit');
    expect(parseSiteTag('release-abc')).toBeNull();
    expect(parseSiteTag('')).toBeNull();
  });

  it("reads the tfvars' site tag", () => {
    expect(
      tfvarsSiteTag('image_tag = "0.686.0"\nsite_image_tag    = "0.686.0-site.abcabcabcabc"\n'),
    ).toBe('0.686.0-site.abcabcabcabc');
    expect(tfvarsSiteTag('image_tag = "0.686.0"\n')).toBe('');
  });
});

describe('a pin only moves forward (plan step 4)', () => {
  const site = (commit: string, release: string): Site => ({ commit, release });

  it("a site deploy after the release it's built on", () => {
    expect(sitePin(site(A, '1.0.0'), site(B, '1.0.0'), isAncestor).pin).toBe(true);
  });

  it('a release after a site deploy of an older commit', () => {
    expect(sitePin(site(A, '1.0.0'), site(B, '1.1.0'), isAncestor).pin).toBe(true);
  });

  it("a release whose commit is older than the live site's keeps that site", () => {
    const v = sitePin(site(C, '1.0.0'), site(B, '1.1.0'), isAncestor);
    expect(v.pin).toBe(false);
    expect(v.why).toContain('has commits');
  });

  it("a site deploy that finishes after a newer one doesn't put the older back", () => {
    expect(sitePin(site(C, '1.0.0'), site(B, '1.0.0'), isAncestor).pin).toBe(false);
  });

  it('never the facts of an older release (a build that started before the tag)', () => {
    const v = sitePin(site(B, '1.1.0'), site(C, '1.0.0'), isAncestor);
    expect(v.pin).toBe(false);
    expect(v.why).toContain("newer release's facts");
  });

  it('a site that is live already is not pinned again', () => {
    expect(sitePin(site(B, '1.0.0'), site(B, '1.0.0'), isAncestor)).toMatchObject({ pin: false });
  });

  it("the same pages with a newer release's facts (after a release kept them)", () => {
    expect(sitePin(site(C, '1.0.0'), site(C, '1.1.0'), isAncestor).pin).toBe(true);
  });

  it("goes ahead when the live tag can't be read back", () => {
    expect(sitePin(null, site(A, '1.0.0'), isAncestor).pin).toBe(true);
  });
});

describe("a release's own site", () => {
  const site = (commit: string, release: string): Site => ({ commit, release });
  it('pins it over an older site deploy', () => {
    expect(releaseSitePin(site(A, '1.0.0'), site(B, '1.1.0'), isAncestor)).toMatchObject({
      pin: true,
      behind: false,
    });
  });
  it("keeps main's newer pages and asks for a site deploy with the new facts", () => {
    expect(releaseSitePin(site(C, '1.0.0'), site(B, '1.1.0'), isAncestor)).toMatchObject({
      pin: false,
      behind: true,
    });
  });
  it('asks for nothing when that site has those facts already', () => {
    expect(releaseSitePin(site(C, '1.1.0'), site(B, '1.1.0'), isAncestor)).toMatchObject({
      pin: false,
      behind: false,
    });
  });
});

describe('the push run for a commit', () => {
  const r = (id: number, path: string, event: string, head_sha: string) => ({
    id,
    path,
    event,
    head_sha,
  });
  it("the newest Site deploy run of the commit's push", () => {
    expect(
      siteRun(
        [
          r(5, 'site-deploy.yaml@refs/heads/main', 'push', A),
          r(9, 'site-deploy.yaml@refs/heads/main', 'push', A),
          r(12, 'ci.yaml@refs/heads/main', 'push', A),
          r(13, 'site-deploy.yaml@refs/heads/main', 'workflow_dispatch', A),
          r(14, 'site-deploy.yaml@refs/heads/main', 'push', B),
        ],
        A,
      ),
    ).toBe(9);
  });
  it('0 when there is none', () => {
    expect(siteRun([], A)).toBe(0);
  });
});

// The workflows and the Dockerfile, read as text (no YAML parser in this package).
const read = (f: string) => readFileSync(new URL(`../../../${f}`, import.meta.url), 'utf8');

describe('the site deploy and its build agree', () => {
  it("site-deploy.yaml's paths are SITE_PATHS", () => {
    const yaml = read('.gitea/workflows/site-deploy.yaml');
    const paths = [...yaml.slice(yaml.indexOf('paths:')).matchAll(/^ {6}- '([^']+)'$/gm)].map((m) =>
      m[1]!.replace(/\*\*$/, ''),
    );
    expect(paths).toEqual(SITE_PATHS);
  });

  it("every file the site's image takes from outside apps/site is a fact, site code or an install input", () => {
    const facts = /^ {2}FACTS_FILES: (.+)$/m
      .exec(read('.gitea/workflows/site.yaml'))![1]!
      .split(' ');
    const copied = [...read('apps/site/Dockerfile').matchAll(/^COPY (?!--from)(.+) \S+$/gm)]
      .flatMap((m) => m[1]!.split(' '))
      .filter((f) => !f.startsWith('apps/site'));
    const install = ['package.json', 'pnpm-lock.yaml', 'pnpm-workspace.yaml', 'patches'];
    // A new COPY must pick a side: from the release (FACTS_FILES) or from main (SITE_PATHS).
    expect(
      copied.filter((f) => !facts.includes(f) && !touchesSite([f]) && !install.includes(f)),
    ).toEqual([]);
    expect(facts.filter((f) => !copied.includes(f))).toEqual([]);
  });
});
