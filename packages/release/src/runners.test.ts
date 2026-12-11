import { existsSync, mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import {
  CACHE_MS,
  desktop,
  desktopState,
  recentJobs,
  SLOTS,
  WINDOW_MS,
  type RunnerJob,
} from './runners.ts';

const now = Date.parse('2026-11-06T02:00:00Z');
const ago = (min: number) => new Date(now - min * 60_000).toISOString();
const job = (runner: string | null, startedMin: number, doneMin?: number): RunnerJob => ({
  runner_name: runner,
  status: doneMin === undefined ? 'running' : 'completed',
  started_at: ago(startedMin),
  completed_at: doneMin === undefined ? '1970-01-01T00:00:00Z' : ago(doneMin),
});

describe('desktopState', () => {
  it('is online while the desktop runs a job, however long ago it started', () => {
    expect(desktopState([job('runner-a', 2, 1), job('desktop', 90)], now)).toBe('online');
  });

  it('is online when the desktop finished a job within the window', () => {
    expect(desktopState([job('desktop', 40, 15), job('runner-a', 3, 1)], now)).toBe('online');
  });

  it('is offline when recent jobs all went to other runners', () => {
    expect(desktopState([job('runner-a', 5, 2), job('runner-b', 4)], now)).toBe('offline');
  });

  it('forgets a desktop job that ended before the window', () => {
    const old = job('desktop', 60, WINDOW_MS / 60_000 + 1);
    expect(desktopState([old, job('runner-a', 5, 2)], now)).toBe('offline');
  });

  it('is unknown without recent picked-up jobs (never-started jobs have no runner)', () => {
    expect(desktopState([], now)).toBe('unknown');
    expect(desktopState([job(null, 0, 0), job('runner-a', 120, 100)], now)).toBe('unknown');
  });

  it('gives 4 remote-check slots unless the desktop is known to be off', () => {
    expect([SLOTS.online, SLOTS.unknown, SLOTS.offline]).toEqual([4, 4, 2]);
  });
});

describe('recentJobs and desktop', () => {
  const runs = [
    { id: 1, status: 'running', started_at: ago(90) },
    { id: 2, status: 'completed', updated_at: ago(5) },
    { id: 3, status: 'completed', updated_at: ago(60) },
  ];
  const jobsOf: Record<number, RunnerJob[]> = {
    1: [job('runner-a', 90)],
    2: [job('desktop', 15, 5)],
    3: [job('desktop', 70, 60)],
  };
  const fake = () => {
    const asked: string[] = [];
    return {
      asked,
      async get<T>(path: string): Promise<T> {
        asked.push(path);
        if (path.startsWith('/actions/runs?')) return { workflow_runs: runs } as T;
        return { jobs: jobsOf[Number(/runs\/(\d+)\/jobs/.exec(path)![1])] } as T;
      },
    };
  };

  it('reads only the jobs of runs going or updated within the window', async () => {
    const g = fake();
    const jobs = await recentJobs(g, now);
    expect(g.asked).toEqual([
      '/actions/runs?limit=20',
      '/actions/runs/1/jobs',
      '/actions/runs/2/jobs',
    ]);
    expect(jobs.map((j) => j.runner_name)).toEqual(['runner-a', 'desktop']);
  });

  it('takes no runs or jobs in an answer as none', async () => {
    expect(await recentJobs({ get: async <T>() => ({}) as T }, now)).toEqual([]);
  });

  it('caches the state for CACHE_MS, and is unknown (uncached) when Gitea fails', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'runners-'));
    const cache = join(dir, 'sub/runners.json');
    try {
      const broken = { get: async () => Promise.reject(new Error('down')) };
      expect(await desktop(broken, now, cache)).toBe('unknown');
      expect(existsSync(cache)).toBe(false);
      const g = fake();
      expect(await desktop(g, now, cache)).toBe('online');
      expect(JSON.parse(readFileSync(cache, 'utf8'))).toEqual({ at: now, desktop: 'online' });
      expect(await desktop(broken, now + CACHE_MS - 1, cache)).toBe('online');
      expect(await desktop(broken, now + CACHE_MS, cache)).toBe('unknown');
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });
});
