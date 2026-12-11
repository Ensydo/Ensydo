import type { UsageReport } from '@ensydo/core/protocol';
import type { Sql } from './db';

/**
 * Anonymous usage statistics (pYYOGHqD, migration 062): which of a few named features a device
 * used on a day, under the device's random ID. Kept 30 days, as the privacy policy says.
 */
export const USAGE_KEEP_DAYS = 30;

/** Stores a device's days; a day and event it sent before stays as it was. */
export async function recordUsage(sql: Sql, report: UsageReport): Promise<void> {
  const rows = report.days.flatMap(({ day, events }) =>
    [...new Set(events)].map((event) => ({
      day,
      device: report.device,
      event,
      platform: report.platform,
    })),
  );
  if (!rows.length) return;
  await sql`
    insert into usage_events ${sql(rows, 'day', 'device', 'event', 'platform')}
    on conflict do nothing`;
}

/** Deletes what is older than USAGE_KEEP_DAYS. Returns how many rows went. */
export async function sweepUsage(sql: Sql): Promise<number> {
  return (await sql`delete from usage_events where day < current_date - ${USAGE_KEEP_DAYS}::int`)
    .count;
}

/**
 * Runs sweepUsage now and every hour. Not `exclusive`: one delete, harmless on every instance.
 * Returns a stop function.
 */
export function startUsageSweep(sql: Sql): () => void {
  const run = () => void sweepUsage(sql).catch((err) => console.error('usage sweep failed', err));
  const timer = setInterval(run, 60 * 60_000);
  run();
  return () => clearInterval(timer);
}

/** Devices per event and day, newest day first: what the statistics are read as. */
export async function usageCounts(
  sql: Sql,
): Promise<{ day: string; event: string; platform: string; devices: number }[]> {
  return sql`
    select to_char(day, 'YYYY-MM-DD') as day, event, platform, count(*)::int as devices
    from usage_events group by day, event, platform order by day desc, event, platform`;
}
