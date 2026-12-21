/** The page's turn between steps of a big merge: input, a frame (scheduler.yield where there) */
export const pauseForPage = (): Promise<void> => {
  const scheduler = (globalThis as { scheduler?: { yield?: () => Promise<void> } }).scheduler;
  return scheduler?.yield
    ? scheduler.yield()
    : new Promise((done) =>
        setTimeout(function syncYield() {
          done();
        }, 0),
      );
};
