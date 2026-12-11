import type { Sql } from './db';

/**
 * Deletes expired handshakes (migration 023: passkey ceremonies, device links, agent pairings).
 * Each flow deletes its own expired rows only when it starts again, so an expired device link
 * holding the sealed master key stayed until the next device link anyone made, and went into
 * every backup taken meanwhile (dpTOg0QI). Returns how many went.
 */
export async function sweepHandshakes(sql: Sql): Promise<number> {
  return (await sql`delete from handshakes where expires_at < now()`).count;
}

/**
 * Runs sweepHandshakes now and every hour. Not `exclusive`: one delete, and every instance running
 * it is harmless. Returns a stop function.
 */
export function startHandshakeSweep(sql: Sql): () => void {
  const run = () =>
    void sweepHandshakes(sql).catch((err) => console.error('handshake sweep failed', err));
  const timer = setInterval(run, 60 * 60_000);
  run();
  return () => clearInterval(timer);
}
