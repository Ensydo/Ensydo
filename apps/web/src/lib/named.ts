/**
 * The name of a control that stands on many rows ("Mark as done", "List menu"), with what it's for:
 * "List menu: Groceries". A screen reader lists controls without the row around them, where twenty
 * of the same name tell nothing. Without a name for the row yet, what it does alone.
 */
export function named(what: string, of: string | null | undefined): string {
  const name = of?.trim();
  return name ? `${what}: ${name}` : what;
}
