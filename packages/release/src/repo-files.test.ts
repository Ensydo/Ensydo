// Files outside this package whose mistakes no other check sees: the workflows, the self-hosting
// compose file.
import { readdirSync, readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';

/** The workflows (.gitea/workflows), as `[file, text]`. */
const dir = new URL('../../../.gitea/workflows/', import.meta.url);
const workflows = readdirSync(dir)
  .filter((f) => /\.ya?ml$/.test(f))
  .map((f) => [f, readFileSync(new URL(f, dir), 'utf8')] as const);

describe('the workflows', () => {
  // Gitea refuses the v4 artifact actions (GHESNotSupportedError, run 4232): the step fails, inside
  // a job that failed already, and a red gate keeps no traces (14#11, e2e.yaml had v4.6.2).
  it('use the artifact actions at v3, which Gitea takes', () => {
    const found: string[] = [];
    for (const [file, text] of workflows)
      for (const m of text.matchAll(
        /uses:\s*actions\/(upload|download)-artifact@(\S+)(?:\s*#\s*v?(\d+))?/g,
      )) {
        const major = Number(m[3] ?? /^v?(\d+)/.exec(m[2]!)?.[1]);
        found.push(`${file}: ${m[1]}-artifact v${major || '?'}`);
      }
    expect(workflows.length).toBeGreaterThan(3);
    expect(found.length).toBeGreaterThan(0);
    expect(found.filter((f) => !f.endsWith(' v3'))).toEqual([]);
  });
});

describe('release.yaml', () => {
  // main's workflow ran on an older commit and called scripts it didn't have yet: 0.647.0 and
  // 0.648.0 shipped without an APK or live update (P90QCkU0). The run releases its own commit
  // (steps.ts version refuses another), so every checkout is that commit, never main.
  it('checks out the commit it releases in every job', () => {
    const text = workflows.find(([f]) => f === 'release.yaml')![1];
    const refs = [...text.matchAll(/^\s+REF: (.*)$/gm)].map((m) => m[1]);
    expect(refs.length).toBeGreaterThan(8);
    expect(
      refs.filter((r) => r !== '${{ github.sha }}' && r !== '${{ needs.version.outputs.sha }}'),
    ).toEqual([]);
    // Every job that checks out code has a REF
    const checkouts = text.match(/git checkout -qf/g)!.length;
    expect(refs.length).toBe(checkouts);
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
