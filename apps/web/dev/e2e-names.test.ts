import { existsSync, mkdirSync, mkdtempSync, rmSync, utimesSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { claimName, runClaims } from '../e2e/names';

// The e2e workers' names (ruLJ3qIS): copies of a test under --repeat-each made the same
// `${Date.now()}` name and signed up one address twice, so one setUp failed with wrong_code.
describe('e2e names', () => {
  let root: string;
  afterEach(() => rmSync(root, { recursive: true, force: true }));

  it('gives a name to the first worker and a variant of it to the next', () => {
    root = mkdtempSync(join(tmpdir(), 'names-'));
    const name = 'e2e-routines-page-1765960000000';
    expect(claimName(root, name)).toBe(name);
    const second = claimName(root, name);
    const third = claimName(root, name);
    expect(second).toMatch(/^e2e-routines-page-1765960000000-[0-9a-f]{8}$/);
    expect(third).not.toBe(second);
    expect(claimName(root, 'with/slash')).toBe('with/slash');
  });

  it("keeps this run's claims and drops runs older than a day", () => {
    root = mkdtempSync(join(tmpdir(), 'names-'));
    const old = join(root, '111');
    const recent = join(root, '222');
    mkdirSync(old);
    mkdirSync(recent);
    const twoDaysAgo = (Date.now() - 2 * 86_400_000) / 1000;
    utimesSync(old, twoDaysAgo, twoDaysAgo);
    expect(runClaims(root, '333')).toBe(join(root, '333'));
    expect(existsSync(old)).toBe(false);
    expect(existsSync(recent)).toBe(true);
    expect(existsSync(join(root, '333'))).toBe(true);
  });
});
