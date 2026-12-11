#!/usr/bin/env node
/**
 * Whether the fastest runner (named `desktop`: 4 slots, 32 GB, not always online) is online, for
 * dev/remote-check's box-wide slots and dev/land's choice where check, lint and unit run
 * (VE13XBUi). The other `large` runner (one slot) shares its host with the dev box, so a job there
 * costs the box's CPU as much as running it locally.
 *
 * The dev box's token can't read Gitea's runner list (it needs an admin or owner scope), so this
 * reads the runners of the repo's recent jobs instead: the fastest runner asks for jobs every
 * second, so while it's on with a free slot it takes nearly every job.
 * A job of its in the last WINDOW → online; jobs in it but none of its → offline; no job at all →
 * unknown, which counts as online (the runners are preferred; a wrong guess only queues a dispatch
 * on the one-slot runner, the box's own host). Cached for CACHE_MS in
 * ~/.cache/remote-check/runners.json, since dev/remote-check asks every 15 s while it waits.
 *
 * The command line (dev/remote-check's slot count, dev/land): src/runners-cli.ts.
 */
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { dirname, join } from 'node:path';
import type { Gitea } from './gitea.ts';

export const WINDOW_MS = 20 * 60_000;
export const CACHE_MS = 2 * 60_000;
/** dev/remote-check's box-wide slots: 2 + the fastest runner's 4 `large` slots, or 2. */
export const SLOTS = { online: 4, unknown: 4, offline: 2 } as const;

export type Desktop = 'online' | 'offline' | 'unknown';

export interface RunnerJob {
  runner_name: string | null;
  status: string;
  started_at: string;
  completed_at: string;
}

/** The fastest runner's state from recent jobs (see the file's comment). */
export function desktopState(jobs: RunnerJob[], now: number, window = WINDOW_MS): Desktop {
  const recent = jobs.filter((j) => {
    if (!j.runner_name) return false; // never picked up (waiting, skipped)
    if (j.status === 'running' || j.status === 'in_progress') return true;
    const last = Math.max(Date.parse(j.started_at) || 0, Date.parse(j.completed_at) || 0);
    return now - last <= window;
  });
  if (recent.some((j) => j.runner_name === 'desktop')) return 'online';
  return recent.length ? 'offline' : 'unknown';
}

interface RecentRun {
  id: number;
  status: string;
  updated_at?: string;
  started_at?: string;
}

/** The jobs of the runs that were going in the last `window`. */
export async function recentJobs(gitea: Pick<Gitea, 'get'>, now: number, window = WINDOW_MS) {
  const runs =
    (await gitea.get<{ workflow_runs?: RecentRun[] }>('/actions/runs?limit=20')).workflow_runs ??
    [];
  const live = runs.filter(
    (r) =>
      r.status !== 'completed' ||
      now - (Date.parse(r.updated_at ?? r.started_at ?? '') || 0) <= window,
  );
  const jobs: RunnerJob[] = [];
  for (const r of live)
    jobs.push(
      ...((await gitea.get<{ jobs?: RunnerJob[] }>(`/actions/runs/${r.id}/jobs`)).jobs ?? []),
    );
  return jobs;
}

export const CACHE = join(homedir(), '.cache/remote-check/runners.json');

/**
 * The fastest runner's state, from `cache` when it's fresh; `unknown` (not cached) when Gitea can't be
 * asked.
 */
export async function desktop(
  gitea: Pick<Gitea, 'get'>,
  now = Date.now(),
  cache = CACHE,
): Promise<Desktop> {
  try {
    const c = JSON.parse(readFileSync(cache, 'utf8')) as { at: number; desktop: Desktop };
    if (now - c.at < CACHE_MS) return c.desktop;
  } catch {
    // no cache yet
  }
  let state: Desktop;
  try {
    state = desktopState(await recentJobs(gitea, now), now);
  } catch {
    return 'unknown';
  }
  mkdirSync(dirname(cache), { recursive: true });
  writeFileSync(cache, JSON.stringify({ at: now, desktop: state }));
  return state;
}
