// docs/crypto.md and docs/crypto-details.md link to each other and to the other docs as files (so
// the links work in the repo); on the site they're /docs/encryption/ and /docs/encryption/details/,
// and the other docs are only in the repo, so their links go to the source (`docs`: the repo's docs/
// folder on main, packages/core/src/forge.ts `repoFile('docs/')`).
import { visit } from 'unist-util-visit';

const PAGES = {
  'crypto.md': '/docs/encryption/',
  'crypto-details.md': '/docs/encryption/details/',
};

export default function remarkCryptoLinks({ docs } = {}) {
  return (tree, file) => {
    const fromDocs = /(^|\/)docs\/crypto(-details)?\.md$/.test(file?.path ?? '');
    visit(tree, 'link', (node) => {
      const m = /^(?:\.\/)?(crypto(?:-details)?\.md)(#.*)?$/.exec(node.url);
      if (m) node.url = PAGES[m[1]] + (m[2] ?? '');
      else if (fromDocs && docs && /^(?:\.\/)?[\w-]+(?:\/[\w-]+)*\.md(#.*)?$/.test(node.url))
        node.url = `${docs}${node.url.replace(/^\.\//, '')}`;
    });
  };
}
