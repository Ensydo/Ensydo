// docs/crypto.md and docs/crypto-details.md link to each other and to the other docs as files (so
// the links work in the repo); on the site they're /docs/encryption/ and /docs/encryption/details/,
// and the other docs are only in the repo, so their links go to the source (`source`: the repo's
// web URL).
import { visit } from 'unist-util-visit';

const PAGES = {
  'crypto.md': '/docs/encryption/',
  'crypto-details.md': '/docs/encryption/details/',
};

export default function remarkCryptoLinks({ source } = {}) {
  return (tree, file) => {
    const fromDocs = /(^|\/)docs\/crypto(-details)?\.md$/.test(file?.path ?? '');
    visit(tree, 'link', (node) => {
      const m = /^(?:\.\/)?(crypto(?:-details)?\.md)(#.*)?$/.exec(node.url);
      if (m) node.url = PAGES[m[1]] + (m[2] ?? '');
      else if (fromDocs && source && /^(?:\.\/)?[\w-]+(?:\/[\w-]+)*\.md(#.*)?$/.test(node.url))
        node.url = `${source}/src/branch/main/docs/${node.url.replace(/^\.\//, '')}`;
    });
  };
}
