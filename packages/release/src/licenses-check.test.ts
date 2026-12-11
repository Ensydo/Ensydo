import { describe, expect, it } from 'vitest';
import { compatible, fromAndroid, fromPnpm, incompatible } from './licenses-check.ts';

describe('licenses-check', () => {
  it('passes permissive and GPL-3-compatible licenses', () => {
    for (const l of [
      'MIT',
      'Apache-2.0',
      'MPL-2.0',
      '(Apache-2.0 WITH LLVM-exception)',
      'GPL-3.0-or-later',
    ])
      expect(compatible(l), l).toBe(true);
  });

  it('refuses what AGPL-3.0-only cannot take', () => {
    for (const l of [
      'GPL-2.0-only',
      'GPL-2.0',
      'SSPL-1.0',
      'CC-BY-NC-4.0',
      'BUSL-1.1',
      'Unknown',
      '',
    ])
      expect(compatible(l), l).toBe(false);
  });

  it('reads expressions: one side of an OR, both of an AND', () => {
    expect(compatible('(BSD-3-Clause OR GPL-2.0)')).toBe(true);
    expect(compatible('EPL-2.0 OR GPL-3.0-or-later')).toBe(true);
    expect(compatible('(MIT AND Zlib)')).toBe(true);
    expect(compatible('MIT AND SSPL-1.0')).toBe(false);
    expect(compatible('(GPL-2.0-only OR SSPL-1.0)')).toBe(false);
    expect(compatible('(MIT OR (Apache-2.0 AND SSPL-1.0))')).toBe(true);
  });

  it("takes a package's license from KNOWN when its metadata has none", () => {
    const deps = fromPnpm(
      JSON.stringify({ Unknown: [{ name: 'khroma' }, { name: 'mystery' }], MIT: [{ name: 'a' }] }),
      'apps/web',
    );
    expect(incompatible(deps)).toEqual([
      { name: 'mystery', license: 'Unknown', where: 'apps/web' },
    ]);
  });

  it("maps Gradle's license names and lets the Play build's excepted Google libraries through", () => {
    const deps = fromAndroid(
      JSON.stringify([
        { name: 'androidx.core:core', license: 'The Apache Software License, Version 2.0' },
        { name: 'com.google.mlkit:common', license: 'ML Kit Terms of Service' },
        { name: 'x:y', license: 'GNU General Public License, version 2' },
        { name: 'x:z' },
      ]),
    );
    expect(incompatible(deps).map((d) => d.name)).toEqual(['x:y', 'x:z']);
  });
});
