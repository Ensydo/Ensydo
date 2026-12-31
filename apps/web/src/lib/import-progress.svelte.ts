/** What the bar counts, when it isn't tasks */
export type ImportUnit = 'notes' | 'files';

/**
 * The import that's running, if any (f6udftS8): how many tasks it has made of how many. Held here,
 * not in the import's page, because the import goes on when Settings is closed (it runs in the
 * workspace's edit queue): opening Settings › Import again shows its bar, and a second import
 * waits for it to end.
 */
class ImportProgress {
  /** What is made so far and in all (tasks, else `unit`), or null when no import runs */
  current = $state<{ done: number; total: number; unit?: ImportUnit } | null>(null);
  /**
   * How the last import ended ("Imported: …" or why it stopped), for its page (`source`, its test
   * ID prefix), also when that page was closed meanwhile; null once a new one starts. `list`: the one to open from there.
   */
  outcome = $state<{ source: string; done?: string; error?: string; list?: string | null } | null>(
    null,
  );

  /** What the last import from `source` ended with */
  ended = (source: string) => (this.outcome?.source === source ? this.outcome : null);

  /** Runs `work` as the import, telling the bar each task (or `unit`) it makes, and of how many when that's not `total`. */
  async run<T>(
    total: number,
    work: (made: (done: number, of?: number) => void) => Promise<T>,
    unit?: ImportUnit,
  ): Promise<T> {
    this.current = { done: 0, total, unit };
    this.outcome = null;
    try {
      return await work((done, of) => {
        if (this.current) this.current = { ...this.current, done, total: of ?? this.current.total };
      });
    } finally {
      this.current = null;
    }
  }
}

export const importProgress = new ImportProgress();
