// Expanding a calendar's repeats takes 100–1000 ms on a phone; here it doesn't hold up the UI.
import { parseCalendar } from '@ensydo/kernel/calendar';
import { pack, type PackedCalendar } from './calendar-pack';

export interface CalendarRequest {
  id: number;
  ics: string;
  window: { from: number; to: number };
}

export type CalendarResponse =
  { id: number; ok: true; parsed: PackedCalendar } | { id: number; ok: false; message: string };

self.onmessage = (e: MessageEvent<CalendarRequest>) => {
  const { id, ics, window } = e.data;
  try {
    self.postMessage({
      id,
      ok: true,
      parsed: pack(parseCalendar(ics, window)),
    } satisfies CalendarResponse);
  } catch (err) {
    self.postMessage({
      id,
      ok: false,
      message: err instanceof Error ? err.message : String(err),
    } satisfies CalendarResponse);
  }
};
