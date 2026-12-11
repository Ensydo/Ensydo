// ```mermaid blocks (docs/crypto.md's diagrams) become placeholders that src/components/mermaid.ts
// draws in the browser, in the site's colours, again whenever the theme changes. Expressive Code
// would otherwise show them as code.
import { visit } from 'unist-util-visit';

const escape = (s) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');

export default function remarkMermaid() {
  return (tree) => {
    visit(tree, 'code', (node, index, parent) => {
      if (node.lang !== 'mermaid' || !parent || index === undefined) return;
      parent.children[index] = {
        type: 'html',
        value: `<figure class="mermaid-diagram not-content" data-pagefind-ignore><pre class="mermaid-source">${escape(node.value)}</pre></figure>`,
      };
    });
  };
}
