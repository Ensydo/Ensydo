/**
 * The import that's running, if any (f6udftS8): how many tasks it has made of how many. Held here,
 * not in the import's page, because the import goes on when Settings is closed (it runs in the
 * workspace's edit queue): opening Settings › Import again shows its bar, and a second import
 * waits for it to end.
 */
class ImportProgress {
  /** The tasks made so far and in all, or null when no import runs */
  current = $state<{ done: number; total: number } | null>(null);
  /**
   * How the last import ended ("Imported: …" or why it stopped), for its page (`source`, its test
   * ID prefix), also when that page was closed meanwhile; null once a new one starts.
   */
  outcome = $state<{ source: string; done?: string; error?: string } | null>(null);

  /** What the last import from `source` ended with */
  ended = (source: string) => (this.outcome?.source === source ? this.outcome : null);

  /** Runs `work` as the import, telling the bar each task it makes. */
  async run<T>(total: number, work: (made: (done: number) => void) => Promise<T>): Promise<T> {
    this.current = { done: 0, total };
    this.outcome = null;
    try {
      return await work((done) => {
        if (this.current) this.current.done = done;
      });
    } finally {
      this.current = null;
    }
  }
}

export const importProgress = new ImportProgress();
