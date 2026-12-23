import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { aboutLibraries, npmLibraries, OUT } from './licenses.ts';

interface File {
  libraries: { uniqueId: string; licenses: string[] }[];
  licenses: Record<string, unknown>;
}

describe('the native app’s licenses beside its Java libraries', () => {
  const file = JSON.parse(readFileSync(OUT, 'utf8')) as File;

  // Its crates: crates/ensydo-core-uniffi/tests/licenses.rs (this job has no Cargo).
  it('lists the npm packages in its assets: run `pnpm licenses:android` after an update', () => {
    const now = JSON.parse(aboutLibraries(npmLibraries())) as File;
    const npm = file.libraries.filter((l) => l.uniqueId.startsWith('npm:'));
    expect(npm).toEqual(now.libraries);
    for (const [hash, license] of Object.entries(now.licenses))
      expect(file.licenses[hash]).toEqual(license);
  });

  it('has a license for every entry', () => {
    for (const l of file.libraries) expect(file.licenses[l.licenses[0]!]).toBeDefined();
  });
});
