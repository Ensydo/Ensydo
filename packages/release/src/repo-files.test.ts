// Files outside this package whose mistakes no other check sees: the release workflow, the
// self-hosting compose file.
import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';

describe('release.yml', () => {
  // main's workflow ran on an older commit and called scripts it didn't have yet: 0.647.0 and
  // 0.648.0 shipped without an APK or live update (P90QCkU0). The run releases its own commit
  // (gh-release.ts version refuses another), so every checkout of code is that commit, never main.
  it('checks out the commit it releases in every job', () => {
    const text = readFileSync(
      new URL('../../../.github/workflows/release.yml', import.meta.url),
      'utf8',
    );
    const refs = [...text.matchAll(/^\s+ref: (.*)$/gm)].map((m) => m[1]);
    expect(refs.length).toBeGreaterThan(8);
    // The checkouts without one read no code of the release: the version pick (main's history),
    // the images' sparse .github/actions, and the API calls of latest.
    const jobs = text
      .slice(text.indexOf('\njobs:\n'))
      .split(/\n(?= {2}[\w-]+:\n)/)
      .slice(1);
    const bare = jobs
      .filter((j) => /uses: actions\/checkout@/.test(j))
      .flatMap((j) =>
        j
          .split(/\n {6}- /)
          .filter((s) => /uses: actions\/checkout@/.test(s) && !/^\s+ref: /m.test(s))
          .map(() => j.slice(2, j.indexOf(':'))),
      );
    expect(bare.sort()).toEqual(['images', 'latest', 'version']);
    expect(refs.filter((r) => r !== '${{ needs.version.outputs.sha }}')).toEqual([]);
  });
});

describe('compose.example.yaml', () => {
  // On a VPS a port on all interfaces is the internet's, past the firewall: anyone could sign up
  // first and become the instance admin, over plain HTTP (03#3).
  it('publishes the app on localhost only', () => {
    const text = readFileSync(new URL('../../../compose.example.yaml', import.meta.url), 'utf8');
    const ports = [...text.matchAll(/^\s+- '([^']*:\d+)'\s*$/gm)].map((m) => m[1]);
    expect(ports).toEqual(['127.0.0.1:8080:8080']);
  });
});
