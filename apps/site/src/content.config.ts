import { docsSchema } from '@astrojs/starlight/schema';
import { defineCollection, z } from 'astro:content';
import { glob } from 'astro/loaders';

// The docs (Starlight, under /docs/): the pages in src/content/docs/docs, plus the repository's
// docs/crypto.md as /docs/encryption/ and docs/crypto-details.md as /docs/encryption/details/.
// Those two are the one description of the cryptography (kept in step with the code;
// crates/ensydo-server/ts-tests/crypto-doc.test.ts), so the site reads them from there instead of
// keeping a copy.
const CRYPTO_PAGES: Record<string, string> = {
  'docs/crypto.md': 'docs/encryption',
  'docs/crypto-details.md': 'docs/encryption/details',
};

export const collections = {
  docs: defineCollection({
    loader: glob({
      base: '../..',
      pattern: ['apps/site/src/content/docs/docs/**/[^_]*.{md,mdx}', ...Object.keys(CRYPTO_PAGES)],
      generateId: ({ entry }) =>
        CRYPTO_PAGES[entry] ??
        entry
          .replace(/^apps\/site\/src\/content\/docs\//, '')
          .replace(/\.mdx?$/, '')
          .replace(/\/index$/, '')
          .toLowerCase(),
    }),
    schema: docsSchema(),
  }),
  // The user guide (/guide/ and /guide/<topic>/; the features page links into it): pages in the website's own design, not Starlight's (users read
  // it, admins read the docs). One Markdown file per topic in src/content/guide; `shot` names a
  // picture from `pnpm marketing:shots` shown at its top. German in de/<topic>.md (lib/guide.ts).
  guide: defineCollection({
    loader: glob({ base: './src/content/guide', pattern: ['[^_]*.md', 'de/[^_]*.md'] }),
    schema: z.object({
      title: z.string(),
      description: z.string(),
      order: z.number(),
      shot: z.string().optional(),
      device: z.enum(['phone', 'browser']).optional(),
      alt: z.string().optional(),
    }),
  }),
};
