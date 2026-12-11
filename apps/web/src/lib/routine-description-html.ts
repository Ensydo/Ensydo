import { inline } from './markdown-lite';
import { oneLine } from './routine-description';

/**
 * A routine's description as HTML (PPEBEJPI): markdown-lite's inline marks (everything escaped),
 * its links with their address.
 */

/** `[text](address)`, an address with balanced brackets in it (Wikipedia's) */
const LINK = /\[([^[\]]+)\]\(((?:[^()\s]|\([^()\s]*\))+)\)/g;
const ESC: Record<string, string> = { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' };

/** A link's address as an href: web and mail addresses only ('' for anything else) */
function href(url: string): string {
  const u = /^www\./i.test(url) ? `https://${url}` : url;
  return /^(https?:\/\/|mailto:)/i.test(u) ? u.replace(/[&<>"]/g, (c) => ESC[c]!) : '';
}

/**
 * The line as HTML. With `links`, a `[text](address)` link to a web or mail address is an `<a
 * href>` (the details open it); without (a card, which opens the details), only its text, marked.
 */
export function descriptionHtml(text: string, links = true): string {
  const urls: string[] = [];
  // The links' addresses aside (markdown-lite keeps only their text), outside code spans only:
  // their text between \u0002 and \u0001, the address's index after it.
  const marked = oneLine(text)
    .split(/(`[^`]+`)/)
    .map((part, i) =>
      i % 2
        ? part
        : part.replace(
            LINK,
            (_, t: string, u: string) => `\u0002${t}\u0001${urls.push(u) - 1}\u0001`,
          ),
    )
    .join('');
  const a = (h: string, t: string) =>
    h ? `<a href="${h}" target="_blank" rel="noopener noreferrer">${t}</a>` : `<a>${t}</a>`;
  return (
    inline(marked)
      // eslint-disable-next-line no-control-regex -- the placeholders put in above
      .replace(/\u0002([^\u0002]*?)\u0001(\d+)\u0001/g, (_, t: string, i: string) =>
        a(links ? href(urls[Number(i)]!) : '', t),
      )
      // A bare address markdown-lite marked as a link: to itself (escaped already)
      .replace(/<a>((?:https?:\/\/|mailto:|www\.)[^<]*)<\/a>/gi, (_, u: string) =>
        a(links ? href(u.replace(/&amp;/g, '&')) : '', u),
      )
  );
}
