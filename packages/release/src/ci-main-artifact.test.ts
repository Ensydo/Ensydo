import { spawnSync } from 'node:child_process';
import { chmodSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { delimiter, join, resolve } from 'node:path';
import { afterEach, beforeEach, expect, it } from 'vitest';

/** dev/ci-main-artifact.sh against a stand-in for `gh` that pages like GitHub's API. */
const SCRIPT = resolve(import.meta.dirname, '../../../dev/ci-main-artifact.sh');

let dir: string;

/** Artifact number `i` (0 the newest), of run 1000 + i. */
const artifact = (i: number, run: object = {}, over: object = {}) => ({
  created_at: new Date(Date.UTC(2026, 11, 31) - i * 60_000).toISOString(),
  expired: false,
  workflow_run: {
    id: 1000 + i,
    head_branch: 'cloud/some-branch',
    head_repository_id: 1,
    repository_id: 1,
    ...run,
  },
  ...over,
});
const main = { head_branch: 'main' };

/** Runs the script with these artifacts; `gone`: runs whose download fails. */
const run = (artifacts: object[], gone: number[] = []) => {
  writeFileSync(join(dir, 'artifacts.json'), JSON.stringify(artifacts));
  writeFileSync(join(dir, 'gone'), gone.map((id) => `${id}\n`).join(''));
  writeFileSync(join(dir, 'calls'), '');
  const r = spawnSync('bash', [SCRIPT, 'e2e-timings'], {
    cwd: dir,
    encoding: 'utf8',
    env: {
      ...process.env,
      PATH: `${dir}${delimiter}${process.env.PATH}`,
      GITHUB_REPOSITORY: 'o/r',
    },
  });
  return {
    status: r.status,
    out: r.stdout.trim(),
    calls: readFileSync(join(dir, 'calls'), 'utf8').trim().split('\n'),
  };
};

beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), 'main-artifact-'));
  writeFileSync(
    join(dir, 'gh'),
    `#!/usr/bin/env bash
set -euo pipefail
cd ${JSON.stringify(dir)}
echo "$1 $2 $3" >> calls
if [ "$1" = api ]; then
  [[ $2 =~ name=e2e-timings ]]
  [[ $2 =~ per_page=([0-9]+) ]] && per=\${BASH_REMATCH[1]}
  page=1; [[ $2 =~ [?\\&]page=([0-9]+) ]] && page=\${BASH_REMATCH[1]}
  node rows.js "$per" "$page" "$4"
else
  [ "$1 $2" = "run download" ]
  ! grep -qx "$3" gone
fi
`,
  );
  chmodSync(join(dir, 'gh'), 0o755);
  // gh brings its own jq, the test's container has none: this reads the one form the script asks
  // for, a row of fields per artifact.
  writeFileSync(
    join(dir, 'rows.js'),
    `const [per, page, query] = process.argv.slice(2);
const fields = /^\\s*\\.artifacts\\[\\] \\| \\[([^\\]]+)\\] \\| @tsv$/.exec(query)[1].split(',');
const all = JSON.parse(require('node:fs').readFileSync('artifacts.json', 'utf8'));
for (const artifact of all.slice((page - 1) * per, page * per)) {
  const at = (path) => path.trim().slice(1).split('.').reduce((o, key) => o?.[key], artifact);
  console.log(fields.map((path) => at(path) ?? '').join('\\t'));
}
`,
  );
});
afterEach(() => rmSync(dir, { recursive: true, force: true }));

it("finds main's newest behind more than a page of other branches' runs (5Pc6Ajlu)", () => {
  const list = Array.from({ length: 219 }, (_, i) =>
    artifact(i, [132, 180].includes(i) ? main : {}),
  );
  const r = run(list);
  expect(r.status).toBe(0);
  expect(r.out).toBe('e2e-timings of run 1132');
  expect(r.calls.filter((c) => c.startsWith('api'))).toHaveLength(2);
});

it("takes the next of main's when the newest can't be downloaded", () => {
  const r = run([artifact(0), artifact(1, main), artifact(2, main)], [1001]);
  expect(r.status).toBe(0);
  expect(r.out).toBe('e2e-timings of run 1002');
});

it("counts neither expired ones nor a fork's branch called main, and stops at the last page", () => {
  const r = run([
    artifact(0, main, { expired: true }),
    artifact(1, { ...main, head_repository_id: 2 }),
    ...Array.from({ length: 98 }, (_, i) => artifact(i + 2)),
  ]);
  expect(r.status).toBe(1);
  expect(r.out).toBe('no e2e-timings from a run on main');
  expect(r.calls).toHaveLength(2);
});

it('says so when there are none at all', () => {
  const r = run([]);
  expect(r.status).toBe(1);
  expect(r.out).toBe('no e2e-timings from a run on main');
});
