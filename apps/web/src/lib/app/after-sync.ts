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
