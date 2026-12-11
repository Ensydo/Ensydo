/** Runs `tasks` with at most `limit` at once; failures are the tasks' own business. */
export async function pool(tasks: (() => Promise<void>)[], limit: number) {
  let next = 0;
  const worker = async () => {
    while (next < tasks.length) await tasks[next++]!().catch(() => {});
  };
  await Promise.all(Array.from({ length: Math.min(limit, tasks.length) }, worker));
}
