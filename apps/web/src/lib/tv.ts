import { createTV } from 'tailwind-variants/config';
import { mergeTheme, mergeWidths } from './utils.js';

/** tailwind-variants' `tv`, merging with our token names like `cn` (else `text-meta` in a variant
 * drops the variant's text colour as another colour). The ui components import it from here. */
export const tv = createTV({
  twMergeConfig: { extend: { theme: mergeTheme, classGroups: mergeWidths } },
});
