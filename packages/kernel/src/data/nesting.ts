/**
 * Thrown by removeFromList when the person is still in lists shared inside the one they were
 * removed from: the server couldn't be reached (or failed) for those. Removing them again
 * finishes it (the lists they're already out of are skipped).
 */
export class StillInListsError extends Error {
  override name = 'StillInListsError';
  constructor(
    readonly lists: string[],
    options?: { cause?: unknown },
  ) {
    super(
      `They're still in ${lists.length} list(s) inside it (the server didn't answer): remove them again`,
      options,
    );
  }
}
