/**
 * A task's title in its row (TaskRow). The card that grows out of the row keeps its width
 * (`--row-title-w`) but shows the open title (openTitle); its motion scales one into the other.
 */
/** A row's title: 16 px on phones (was 15), 15 on
 *  desktops */
export const ROW_TITLE = 'text-base leading-(--row-title-lh) font-normal md:text-sm';

/**
 * A task's title once it's open: a step bigger than its row's: desktops 18 px on a 25 px line, phones 16.5 px on 26, in rem so Text size scales it.
 * Semibold, except in a card in place: closing, it shrinks into its row's title (FloatTaskCard
 * scales it), and a weight can't change on the compositor, so it keeps the row's (semibold
 * narrowed to regular in the last frame: a jump). For the same reason its lines are
 * its row's (`--row-title-lh`), as much bigger as its letters: scaled down to the row's size, its
 * lines land on the row's. On 26 px they were 3 px apart a line, and jumped as the row took over
 * (LB7TQgjt). Not rounded to a pixel: 23 px for 22.69 put the letters half a
 * pixel off the line's middle, where its checkbox sits (phone.spec, hILmi7XO), and 22 or 24 its
 * lines off the row's again. Its first line starts on a whole pixel all the same.
 */
export function openTitle(touch: boolean, inPlace = false) {
  /* eslint-disable ensydo-style/tokens -- the open title's own sizes (type-tune pick) */
  if (inPlace)
    // (The row's title: 1rem, from md on 0.875rem; ROW_TITLE.)
    return touch
      ? 'text-[1.03125rem] leading-[calc(var(--row-title-lh)*1.03125)] md:leading-[calc(var(--row-title-lh)*1.03125/0.875)] font-normal'
      : 'text-[1.0588rem] leading-[calc(var(--row-title-lh)*1.0588)] md:leading-[calc(var(--row-title-lh)*1.0588/0.875)] font-normal';
  return touch
    ? 'text-[1.03125rem] leading-[round(1.5556em,1px)] font-semibold'
    : 'text-[1.0588rem] leading-[round(1.4em,1px)] font-semibold';
  /* eslint-enable ensydo-style/tokens */
}
