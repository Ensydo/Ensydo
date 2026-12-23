import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { aboutLibraries, npmLibraries, OUT } from './licenses.ts';

interface File {
  libraries: { uniqueId: string; licenses: string[] }[];
  licenses: Record<string, { name: string; content: string }>;
}

/** Crates that ship no text of their license, which asks for none with a binary (MPL-2.0). */
const NO_TEXT = ['uniffi', 'uniffi_core', 'uniffi_pipeline'];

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

  it('has a license’s text for every entry but the allowed MPL crates', () => {
    for (const l of file.libraries) {
      const license = file.licenses[l.licenses[0]!];
      expect(license, l.uniqueId).toBeDefined();
      const name = l.uniqueId.replace(/^\w+:(.+)@.*$/, '$1');
      if (NO_TEXT.includes(name)) expect(license!.name, l.uniqueId).toBe('MPL-2.0');
      else expect(license!.content, l.uniqueId).toBeTruthy();
    }
  });
});
