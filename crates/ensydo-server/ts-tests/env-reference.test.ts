// The docs site's configuration page shows env-reference.ts group by group; the Rust server's
// config tests check the reference itself against what the server reads (src/config/tests.rs).
import { readFileSync } from 'node:fs';
import { expect, it } from 'vitest';
import { ENV_REFERENCE } from '../env-reference';

it('has every group on the docs page', () => {
  const page = readFileSync(
    new URL(
      '../../../apps/site/src/content/docs/docs/self-hosting/configuration.mdx',
      import.meta.url,
    ),
    'utf8',
  );
  const missing = ENV_REFERENCE.map((g) => g.title).filter(
    (title) => !page.includes(`## ${title}\n\n<EnvTable group="${title}" />`),
  );
  expect(missing).toEqual([]);
});
