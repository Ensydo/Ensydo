/**
 * Keys for an element with `role="button"` that isn't a `<button>`: Enter and Space, like a real
 * one. Only on the element itself, so keys in a field or a link inside it keep their meaning.
 */
export function onActivate(fn: () => void) {
  return (e: KeyboardEvent) => {
    if (e.target !== e.currentTarget || (e.key !== 'Enter' && e.key !== ' ')) return;
    e.preventDefault();
    fn();
  };
}
