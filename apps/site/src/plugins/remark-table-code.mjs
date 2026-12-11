// Code in a table cell (the encryption details' function names, crypto_aead_xchacha20poly1305_…)
// may break after its underscores, so a long name wraps at a word instead of mid-word or
// squeezing the other columns (MarkdownContent.astro has the table's width).
import { visit } from 'unist-util-visit';

const escape = (s) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');

export default function remarkTableCode() {
  return (tree) => {
    visit(tree, 'tableCell', (cell) => {
      visit(cell, 'inlineCode', (node, index, parent) => {
        if (!parent || index === undefined || !node.value.includes('_')) return;
        parent.children[index] = {
          type: 'html',
          value: `<code>${escape(node.value).replace(/_/g, '_<wbr>')}</code>`,
        };
      });
    });
  };
}
