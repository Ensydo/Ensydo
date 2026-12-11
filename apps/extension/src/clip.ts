import { Readability } from '@mozilla/readability';
import TurndownService from 'turndown';

/**
 * Injected into the page being saved (chrome.scripting, in the extension's isolated world): its
 * article as Markdown, like One-Click TickTick's page content. Defines `ensydoClip` for the
 * background script to call (sw.ts, `pageContent`), so the libraries load once per page.
 */

declare global {
  var ensydoClip: ((max: number) => string) | undefined;
}

globalThis.ensydoClip = (max: number) => {
  // Readability changes the document it reads.
  const article = new Readability(document.cloneNode(true) as Document).parse();
  if (!article?.content) return '';
  const turndown = new TurndownService({
    headingStyle: 'atx',
    codeBlockStyle: 'fenced',
    bulletListMarker: '-',
  });
  // The app shows no images from other sites (its CSP), and scripts or forms make no sense here.
  // (A rule: turndown.remove loses to the built-in image rule.)
  turndown.addRule('dropped', {
    filter: ['img', 'picture', 'video', 'audio', 'iframe', 'script', 'style', 'form'],
    replacement: () => '',
  });
  const markdown = turndown
    .turndown(article.content)
    // "-   item" (Turndown lines items up at 4) as people write it: "- item"
    .replace(/^(\s*)([-*]|\d+\.) {2,}/gm, '$1$2 ')
    .replace(/[ \t]+$/gm, '')
    .replace(/\n{3,}/g, '\n\n')
    .trim();
  if (markdown.length <= max) return markdown;
  // Cut at a paragraph, else a line, so no link or emphasis is left half.
  const cut = markdown.slice(0, max - 2);
  const at = Math.max(cut.lastIndexOf('\n\n'), cut.lastIndexOf('\n'));
  return `${at > max / 2 ? cut.slice(0, at) : cut}\n…`;
};
