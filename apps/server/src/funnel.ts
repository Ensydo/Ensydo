import type { Sql } from './db';
import { usageCounts } from './usage';

/**
 * The funnel from data the server already has (pYYOGHqD): nothing new is collected. Counts only,
 * never a person: sign-ups per week and campaign (users.signup_ref, Aq2zw1u5) and how many of
 * them started a trial, signed in on a second device and paid; accounts active in the last week;
 * accounts still active four weeks after signing up. People only, never agents. "Second device"
 * counts the sign-ins that exist now (signing out or expiring removes one): an approximation.
 */
export interface Funnel {
  /** Per sign-up week (its Monday) and campaign ('' without one), the last 12 weeks */
  cohorts: {
    week: string;
    ref: string;
    signups: number;
    trials: number;
    secondDevice: number;
    paid: number;
  }[];
  /** People with a device seen in the last 7 days */
  weeklyActive: number;
  /** Of the people who signed up 4 to 8 weeks ago, how many were seen in the last 7 days */
  retained: { signedUp: number; active: number };
}

export async function funnel(sql: Sql): Promise<Funnel> {
  const cohorts = await sql<Funnel['cohorts']>`
    with people as (
      select u.id, u.created_at, coalesce(u.signup_ref, '') as ref
      from users u
      where u.owner_id is null and u.created_at > date_trunc('week', now()) - interval '11 weeks'
    ),
    devices as (
      select user_id, count(*) as n from sessions where api_key_id is null group by user_id
    ),
    billing as (
      select a.person_id,
        bool_or(exists (select 1 from grants g where g.account_id = a.id and g.kind = 'trial'))
          as trial,
        bool_or(exists (select 1 from subscriptions s
          where s.account_id = a.id and s.status <> 'trialing')) as paid
      from billing_accounts a where a.person_id is not null group by a.person_id
    )
    select to_char(date_trunc('week', p.created_at), 'YYYY-MM-DD') as week, p.ref,
      count(*)::int as signups,
      count(*) filter (where b.trial)::int as trials,
      count(*) filter (where d.n >= 2)::int as "secondDevice",
      count(*) filter (where b.paid)::int as paid
    from people p
    left join devices d on d.user_id = p.id
    left join billing b on b.person_id = p.id
    group by 1, 2 order by 1 desc, 2`;
  const [active] = await sql<{ weekly: number; signedUp: number; retained: number }[]>`
    with seen as (
      select u.id, u.created_at, max(s.last_seen_at) as last_seen
      from users u left join sessions s on s.user_id = u.id
      where u.owner_id is null group by u.id
    )
    select
      count(*) filter (where last_seen > now() - interval '7 days')::int as weekly,
      count(*) filter (where created_at between now() - interval '8 weeks'
        and now() - interval '4 weeks')::int as "signedUp",
      count(*) filter (where created_at between now() - interval '8 weeks'
        and now() - interval '4 weeks' and last_seen > now() - interval '7 days')::int as retained
    from seen`;
  return {
    cohorts,
    weeklyActive: active!.weekly,
    retained: { signedUp: active!.signedUp, active: active!.retained },
  };
}

/**
 * Once a day, the funnel and the last week's usage statistics as one line in the server's log
 * (`stats report: {…}`): agents read it there (Cockpit on app.ensydo.com), no per-person view
 * exists. Each instance writes its own line. Returns a stop function.
 */
export function startStatsReport(sql: Sql, usage: boolean): () => void {
  let last = '';
  const run = async () => {
    const today = new Date().toISOString().slice(0, 10);
    if (today === last) return;
    const week = new Date(Date.now() - 7 * 86_400_000).toISOString().slice(0, 10);
    const report = {
      funnel: await funnel(sql),
      ...(usage ? { usage: (await usageCounts(sql)).filter((r) => r.day >= week) } : {}),
    };
    console.info('stats report:', JSON.stringify(report));
    // Only now: a failed report is tried again at the next tick.
    last = today;
  };
  const tick = () => void run().catch((err) => console.error('stats report failed', err));
  const timer = setInterval(tick, 60 * 60_000);
  tick();
  return () => clearInterval(timer);
}
