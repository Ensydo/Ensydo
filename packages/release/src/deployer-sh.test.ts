import { execFileSync, spawn } from 'node:child_process';
import {
  chmodSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, expect, it, onTestFinished } from 'vitest';

/**
 * deploy/deployer.sh, the dev instance's deploy loop (l7wK9WD7): it follows the forge's main as cloned,
 * and GitHub's main with ghcr.io's images once $STATE/upstream says so, across the squash's
 * unrelated history. Git is real (two local repos behind the forges' URLs); docker, flock and
 * sleep are stand-ins, and the loop ends at its `sleep 60`.
 */
const script = new URL('../../../deploy/deployer.sh', import.meta.url).pathname;
const GITEA = 'https://git.example.com/owner/ensydo.git';
const GITHUB = 'https://github.com/Ensydo/Ensydo.git';

function setup() {
  const root = mkdtempSync(join(tmpdir(), 'deployer-sh-'));
  onTestFinished(() => rmSync(root, { recursive: true, force: true }));
  const bin = join(root, 'bin');
  const state = join(root, 'state');
  mkdirSync(bin);
  mkdirSync(state);
  const gitconfig = join(root, 'gitconfig');
  const env: Record<string, string> = {
    PATH: `${bin}:${process.env.PATH}`,
    HOME: root,
    TMPDIR: root,
    STATE: state,
    GIT_CONFIG_GLOBAL: gitconfig,
    GIT_CONFIG_NOSYSTEM: '1',
    GIT_AUTHOR_NAME: 't',
    GIT_AUTHOR_EMAIL: 't@t',
    GIT_COMMITTER_NAME: 't',
    GIT_COMMITTER_EMAIL: 't@t',
  };
  const git = (cwd: string, ...args: string[]) =>
    execFileSync('git', args, { cwd, env, encoding: 'utf8' }).trim();
  // The forges' URLs point at local bare repos.
  const forge = (name: string, url: string) => {
    const dir = join(root, `${name}.git`);
    git(root, 'init', '-q', '--bare', '-b', 'main', dir);
    git(root, 'config', '--global', '--add', `url.file://${dir}.insteadOf`, url);
    return dir;
  };
  forge('gitea', GITEA);
  forge('github', GITHUB);
  // Commits `files` on top of `parent` (or as a new root) in a scratch worktree, pushes it to `url`'s main.
  const work = join(root, 'work');
  git(root, 'init', '-q', '-b', 'main', work);
  const commit = (url: string, files: Record<string, string>, parent?: string) => {
    if (parent) git(work, 'checkout', '-q', '--detach', parent);
    else git(work, 'checkout', '-q', '--orphan', `o${Math.random().toString(36).slice(2)}`);
    for (const [f, text] of Object.entries(files)) {
      mkdirSync(join(work, f, '..'), { recursive: true });
      writeFileSync(join(work, f), text);
    }
    git(work, 'add', '-A');
    git(work, 'commit', '-q', '-m', 'c');
    git(work, 'push', '-q', '-f', url, 'HEAD:refs/heads/main');
    return git(work, 'rev-parse', 'HEAD');
  };
  const calls = join(root, 'calls');
  const available = join(root, 'available');
  writeFileSync(calls, '');
  writeFileSync(available, '');
  const tool = (name: string, body: string) => {
    writeFileSync(join(bin, name), `#!/bin/sh\n${body}\n`);
    chmodSync(join(bin, name), 0o755);
  };
  // `docker pull` finds only the images listed in `available`.
  tool(
    'docker',
    `echo "$*" >> '${calls}'
if [ "$1" = pull ]; then grep -qx "$3" '${available}'; exit; fi
exit 0`,
  );
  tool('flock', 'shift; exec "$@"');
  // The loop's `sleep 60` ends the run (the deployer's other `sleep`, between `up` tries, too),
  // unless a test left a step in `on-sleep` for it: then that runs once and the loop goes on.
  const onSleep = join(root, 'on-sleep');
  tool(
    'sleep',
    `if [ -f '${onSleep}' ]; then sh '${onSleep}'; rm '${onSleep}'; exit 0; fi\nkill -TERM $PPID`,
  );
  let stderr = '';
  const run = () =>
    new Promise<number | null>((res) => {
      const child = spawn('sh', [script], { env, stdio: ['ignore', 'ignore', 'pipe'] });
      child.stderr.on('data', (d: Buffer) => (stderr += d.toString()));
      child.on('exit', (code, signal) => res(signal ? null : code));
    });
  const src = join(state, 'src');
  const read = (f: string) => (existsSync(f) ? readFileSync(f, 'utf8') : '');
  return {
    root,
    state,
    src,
    git,
    commit,
    run,
    stderr: () => stderr,
    onSleep: (step: string) => writeFileSync(onSleep, step),
    calls: () => read(calls).trim().split('\n').filter(Boolean),
    log: () => read(join(state, 'deploy.log')),
    deployed: () => read(join(state, 'deployed')).trim(),
    offer: (...images: string[]) => writeFileSync(available, images.join('\n') + '\n'),
    clone: () => git(root, 'clone', '-q', GITEA, src),
  };
}

const tree = { 'deploy/compose.yaml': 'name: ensydo\n', 'README.md': 'Ensydo\n' };

describe('deployer.sh', { timeout: 20_000 }, () => {
  it("deploys the old forge's main with its images while $STATE/upstream doesn't exist", async () => {
    const t = setup();
    const g1 = t.commit(GITEA, tree);
    t.clone();
    writeFileSync(join(t.state, 'deployed'), `${g1}\n`);
    const g2 = t.commit(GITEA, { 'README.md': 'Ensydo 2\n' }, g1);
    t.offer(
      `git.example.com/owner/ensydo:sha-${g2}`,
      `git.example.com/owner/ensydo-backup:sha-${g2}`,
    );

    expect(await t.run()).toBeNull(); // ended at the loop's sleep
    expect(t.deployed()).toBe(g2);
    expect(t.git(t.src, 'rev-parse', 'HEAD')).toBe(g2);
    expect(t.git(t.src, 'config', '--get', 'remote.origin.url')).toBe(GITEA);
    expect(t.calls()).toContain(`tag git.example.com/owner/ensydo:sha-${g2} ensydo:main`);
    expect(t.calls().some((c) => c.includes('compose') && c.includes(' up -d '))).toBe(true);
    expect(t.stderr()).toBe(''); // no complaint about the missing file every minute
  });

  it("switches to GitHub's main and ghcr.io's images when $STATE/upstream names it, across unrelated history", async () => {
    const t = setup();
    const g1 = t.commit(GITEA, tree);
    t.clone();
    writeFileSync(join(t.state, 'deployed'), `${g1}\n`);
    // The squash: a new root with the same tree, then C.
    const r = t.commit(GITHUB, tree);
    const c = t.commit(GITHUB, { 'README.md': 'Ensydo, public\n' }, r);
    t.offer(`ghcr.io/ensydo/ensydo:sha-${c}`, `ghcr.io/ensydo/ensydo-backup:sha-${c}`);
    writeFileSync(join(t.state, 'upstream'), `${GITHUB}\n`);

    expect(await t.run()).toBeNull();
    expect(t.git(t.src, 'config', '--get', 'remote.origin.url')).toBe(GITHUB);
    expect(t.log()).toContain(`following ${GITHUB}`);
    expect(t.deployed()).toBe(c);
    expect(t.git(t.src, 'rev-parse', 'HEAD')).toBe(c);
    expect(t.calls()).toContain(`pull -q ghcr.io/ensydo/ensydo:sha-${c}`);
    expect(t.calls()).toContain(`tag ghcr.io/ensydo/ensydo-backup:sha-${c} ensydo-backup:main`);
    // deploy/ is the same on both sides: no restart of the deployer.
    expect(t.calls().some((c) => c.startsWith('run '))).toBe(false);
  });

  it("restarts itself when deploy/ differs on GitHub's main, and waits for images that aren't there yet", async () => {
    const t = setup();
    const g1 = t.commit(GITEA, tree);
    t.clone();
    writeFileSync(join(t.state, 'deployed'), `${g1}\n`);
    const c = t.commit(GITHUB, { ...tree, 'deploy/compose.yaml': 'name: ensydo\n# changed\n' });
    writeFileSync(join(t.state, 'upstream'), GITHUB);

    // No images on ghcr.io yet: it waits and keeps the running version.
    expect(await t.run()).toBeNull();
    expect(t.log()).toContain(`waiting for CI's images of ${c}`);
    expect(t.deployed()).toBe(g1);
    expect(t.git(t.src, 'rev-parse', 'HEAD')).toBe(g1);

    t.offer(`ghcr.io/ensydo/ensydo:sha-${c}`, `ghcr.io/ensydo/ensydo-backup:sha-${c}`);
    expect(await t.run()).toBe(0); // exits for the helper to restart it with the new script
    expect(t.deployed()).toBe(c);
    expect(t.log()).toContain('deploy/ changed, restarting the deployer');
    expect(t.calls().some((c) => c.startsWith('run -d --rm'))).toBe(true);
  });

  it("waits for GitHub's head, not for an old commit still waiting when the switch comes", async () => {
    const t = setup();
    const g1 = t.commit(GITEA, tree);
    t.clone();
    writeFileSync(join(t.state, 'deployed'), `${g1}\n`);
    const g2 = t.commit(GITEA, { 'README.md': 'Ensydo 2\n' }, g1);
    const c = t.commit(GITHUB, { ...tree, 'README.md': 'Ensydo, public\n' });
    // g2 waits for its images; during that minute the cut-over writes the file.
    t.onSleep(`echo '${GITHUB}' > '${join(t.state, 'upstream')}'`);

    expect(await t.run()).toBeNull();
    const log = t.log();
    expect(log).toContain(`waiting for CI's images of ${g2}`);
    expect(log.indexOf(`waiting for CI's images of ${c}`)).toBeGreaterThan(
      log.indexOf(`following ${GITHUB}`),
    );
    expect(t.calls()).not.toContain(`pull -q ghcr.io/ensydo/ensydo:sha-${g2}`);
  });

  it('goes back to the old forge when $STATE/upstream names it again (rollback)', async () => {
    const t = setup();
    const g1 = t.commit(GITEA, tree);
    t.clone();
    t.git(t.src, 'remote', 'set-url', 'origin', GITHUB);
    const c = t.commit(GITHUB, { ...tree, 'README.md': 'Ensydo, public\n' });
    writeFileSync(join(t.state, 'deployed'), `${c}\n`);
    writeFileSync(join(t.state, 'upstream'), GITEA);
    t.offer(
      `git.example.com/owner/ensydo:sha-${g1}`,
      `git.example.com/owner/ensydo-backup:sha-${g1}`,
    );

    expect(await t.run()).toBeNull();
    expect(t.git(t.src, 'config', '--get', 'remote.origin.url')).toBe(GITEA);
    expect(t.deployed()).toBe(g1);
    expect(t.calls()).toContain(`tag git.example.com/owner/ensydo:sha-${g1} ensydo:main`);
  });
});
