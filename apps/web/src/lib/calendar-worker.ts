import type { ParsedCalendar } from '@ensydo/kernel/calendar';
import { unpack } from './calendar-pack';
import type { CalendarRequest, CalendarResponse } from './calendar.worker';

let worker: Worker | undefined;
/** The worker couldn't start or crashed: calendars are parsed on this thread from then on. */
let broken = false;
let nextId = 0;
const waiting = new Map<
  number,
  { resolve: (r: CalendarResponse) => void; reject: (e: Error) => void }
>();

function fail(message: string) {
  broken = true;
  worker?.terminate();
  worker = undefined;
  for (const { reject } of waiting.values()) reject(new Error(message));
  waiting.clear();
}

function start(): Worker {
  const w = new Worker(new URL('./calendar.worker.ts', import.meta.url), { type: 'module' });
  w.onmessage = (e: MessageEvent<CalendarResponse>) => {
    waiting.get(e.data.id)?.resolve(e.data);
    waiting.delete(e.data.id);
  };
  w.onerror = (e) => {
    e.preventDefault?.();
    fail('The calendar worker failed');
  };
  w.onmessageerror = () => fail('The calendar worker failed');
  return w;
}

async function onThisThread(ics: string, window: { from: number; to: number }) {
  const { parseCalendar } = await import('@ensydo/kernel/calendar');
  return parseCalendar(ics, window);
}

/** parseCalendar in a Web Worker, or here if that doesn't work. Throws if it isn't a calendar. */
export async function parseInWorker(
  ics: string,
  window: { from: number; to: number },
): Promise<ParsedCalendar> {
  if (broken || typeof Worker === 'undefined') return onThisThread(ics, window);
  worker ??= start();
  const id = nextId++;
  let res: CalendarResponse;
  try {
    res = await new Promise<CalendarResponse>((resolve, reject) => {
      waiting.set(id, { resolve, reject });
      worker!.postMessage({ id, ics, window } satisfies CalendarRequest);
    });
  } catch {
    return onThisThread(ics, window);
  }
  if (!res.ok) throw new Error(res.message);
  return unpack(res.parsed);
}
