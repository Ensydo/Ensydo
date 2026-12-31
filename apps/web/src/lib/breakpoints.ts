/**
 * The widths where the layout changes, for `matchMedia` and `MediaQuery`: the same as Tailwind's
 * `sm:`, `md:` and `lg:`. In rem, never px: with a larger text size set in the browser (32 px
 * instead of 16) a rem query counts how much text fits, so at 1280 px the window is laid out as a
 * narrow one. A px query beside them would still say "desktop", and the page would be half of
 * each (bOl5nuCD). At the normal text size nothing differs.
 */
/** `max-xs:` (layout.css): a phone with large text, nothing at the normal size (20rem is 320 px there) */
export const FEW_WORDS = '(320px <= width < 20rem)';
export const PHONE = '(width < 40rem)';
export const SM_UP = '(width >= 40rem)';
export const MD_UP = '(width >= 48rem)';
export const LG_UP = '(width >= 64rem)';
