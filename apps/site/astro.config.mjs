// The website: the marketing pages (src/pages: what the app is, downloads), the features page and
// the user guide under /guide/ (src/content/guide, in the site's design) and, under /docs/, the docs (Starlight: self-hosting, the CLI and MCP server (its command and tool lists from apps/cli), the changelog (src/pages/docs/changelog.astro, from git), the encryption pages from the repo's docs/crypto.md and docs/crypto-details.md). `pnpm
// --filter @ensydo/site dev` (and `preview`) on Astro's usual port 4321 (ENSYDO_SITE_PORT moves it),
// `build` into dist/. Screenshots come from apps/web's
// `pnpm marketing:shots`.
import starlight from '@astrojs/starlight';
import { defineConfig } from 'astro/config';
import remarkCryptoLinks from './src/plugins/remark-crypto-links.mjs';
import remarkMermaid from './src/plugins/remark-mermaid.mjs';
import remarkTableCode from './src/plugins/remark-table-code.mjs';
import { repoFile } from './src/forge.ts';

export default defineConfig({
  site: 'https://app.ensydo.com',
  telemetry: false,
  server: { host: '0.0.0.0', port: Number(process.env.ENSYDO_SITE_PORT ?? 4321) },
  // The user guide moved out of the docs; old links keep working.
  redirects: {
    '/docs/guide/import-ticktick': '/guide/import-ticktick/',
    // Habits became Routines.
    '/guide/habits': '/guide/routines/',
    '/de/guide/habits': '/de/guide/routines/',
  },
  markdown: {
    remarkPlugins: [
      remarkMermaid,
      [remarkCryptoLinks, { docs: repoFile('docs/') }],
      remarkTableCode,
    ],
  },
  integrations: [
    starlight({
      title: 'Ensydo docs',
      description:
        'Running your own server, the CLI and its MCP server, and how the encryption works.',
      logo: { src: './public/favicon.svg', alt: 'Ensydo' },
      favicon: '/favicon.svg',
      // Ensydo's fonts and colours
      customCss: ['./src/styles/docs-theme.css'],
      head: [
        {
          tag: 'link',
          attrs: { rel: 'icon', href: '/favicon-32.png', type: 'image/png', sizes: '32x32' },
        },
        { tag: 'link', attrs: { rel: 'apple-touch-icon', href: '/apple-touch-icon.png' } },
        // Anonymous visit counts, as on the other pages (layouts/Base.astro; Aq2zw1u5)
        { tag: 'script', attrs: { src: '/stats/script.js', defer: true } },
      ],
      editLink: { baseUrl: repoFile('apps/site/', { edit: true }) },
      lastUpdated: true,
      components: {
        MarkdownContent: './src/components/MarkdownContent.astro',
        SocialIcons: './src/components/SocialIcons.astro',
      },
      sidebar: [
        {
          label: 'Self-hosting',
          items: [
            'docs/self-hosting/quick-start',
            'docs/self-hosting/configuration',
            'docs/self-hosting/reverse-proxy',
            'docs/self-hosting/sign-in',
            'docs/self-hosting/users',
            'docs/self-hosting/backups',
            'docs/self-hosting/data-key',
            'docs/self-hosting/upgrading',
            'docs/self-hosting/apps',
          ],
        },
        {
          label: 'CLI & agents',
          items: ['docs/cli', 'docs/cli/commands', 'docs/cli/mcp', 'docs/cli/scripting'],
        },
        { label: 'Encryption', items: ['docs/encryption', 'docs/encryption/details'] },
        { label: 'Changelog', link: '/docs/changelog/' },
      ],
    }),
  ],
});
