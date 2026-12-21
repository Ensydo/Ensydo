import { MAX_TITLE_LENGTH } from '../data/page-title';
export { MAX_TITLE_LENGTH };
/** HTML character references in a title (numeric, and the common named ones). */
export declare function decodeEntities(text: string): string;
/** A page's title from its HTML: `<title>`, else `og:title`/`twitter:title`; null if none. */
export declare function pageTitle(html: string): string | null;
