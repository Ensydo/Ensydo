/** One piece of the housekeeping after a sync (App's afterSync) */
export interface AfterSyncJob<C> {
  /** What a failure is reported as (report.ts) */
  name: string;
  /** Whether it runs this time: asked when its turn comes, after the jobs before it ran. */
  when?: (ctx: C) => boolean;
  run: (ctx: C) => unknown;
}

/**
 * Runs the jobs in order, one after the other. A job that fails is reported and the rest still
 * run: one piece of housekeeping (an upload, a prompt) never keeps the others from happening.
 * What jobs hand on to later ones goes in `ctx`.
 */
export async function runJobs<C>(
  jobs: readonly AfterSyncJob<C>[],
  ctx: C,
  report: (where: string, err: unknown) => void,
) {
  for (const job of jobs) {
    try {
      if (job.when && !job.when(ctx)) continue;
      await job.run(ctx);
    } catch (err) {
      report(job.name, err);
    }
  }
}

/**
 * Empties the trash (`purge`), unless comments from before version 12 don't have their task's tag
 * yet (DexieStorage.tagLater, at idle after a start): a purged task's comments are found by it,
 * and one missed would stay for good. Then a later sync does it (zQK6zDIE). Says whether it ran.
 */
export async function emptyTrash(
  storage: { untaggedLeft(): Promise<boolean> },
  purge: () => Promise<unknown>,
): Promise<boolean> {
  if (await storage.untaggedLeft()) return false;
  await purge();
  return true;
}
