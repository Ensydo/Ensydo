import { readFileSync } from 'node:fs';
import { cwd } from 'node:process';
import { describe, expect, it } from 'vitest';
import { icsName, taskEvent } from './add-to-calendar';

/**
 * The cases the kernel's `task_event` and `ics_name` (crates/ensydo-kernel/src/calendar/task_event.rs,
 * Android's Add to calendar) are checked against too (`tests/add_to_calendar.rs`): this TS is the
 * reference until the web moves to the kernel, and the two can't drift.
 */
type Task = Parameters<typeof taskEvent>[0];
interface Fixture {
  events: {
    why: string;
    /** (A task without a start or a duration leaves them out.) */
    task: Omit<Task, 'start' | 'duration'> & Partial<Pick<Task, 'start' | 'duration'>>;
    event: {
      uid: string;
      title: string;
      allDay: boolean;
      start: string;
      end?: string;
      minutes?: number;
      description: string | null;
    } | null;
  }[];
  names: { title: string; name: string; jsName?: string }[];
}

const fixture = JSON.parse(
  readFileSync(`${cwd()}/../../crates/ensydo-kernel/fixtures/add-to-calendar.fixture.json`, 'utf8'),
) as Fixture;

describe('add to calendar, the kernel fixture', () => {
  it.each(fixture.events.map((c) => [c.why, c] as const))('taskEvent: %s', (_, c) => {
    const e = taskEvent({ start: null, duration: null, ...c.task });
    if (!c.event) return expect(e).toBeNull();
    const { start, end, minutes, ...rest } = c.event;
    expect(e).toMatchObject(rest);
    if (c.event.allDay) return expect([e!.start, e!.end]).toEqual([start, end]);
    const ms = new Date(start).getTime();
    expect([e!.start, e!.end]).toEqual([ms, ms + minutes! * 60_000]);
  });

  it.each(fixture.names.map((c) => [c.title, c] as const))('icsName(%j)', (_, c) => {
    // jsName's lone surrogate is escaped twice: undo the second.
    const want = c.jsName ? (JSON.parse(`"${c.jsName}"`) as string) : c.name;
    expect(icsName(c.title)).toBe(want);
  });
});
