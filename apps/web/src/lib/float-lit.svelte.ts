import { KeyedSet } from '#lib/keyed-set.svelte.js';

/**
 * Desktops: the open task's row, lit while its card is open (FloatCards). On the row itself
 * (`data-float-lit`), not on <html>: an attribute there restyled every element of the page
 * (jdiErjNs). (Apart from lib/float-card.ts: the e2e tests import that one in Node.)
 */
export const litRows = new KeyedSet<string>();
