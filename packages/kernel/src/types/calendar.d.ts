import { CalendarParseError, MAX_ATTENDEES } from '../data/calendar';
export { CalendarParseError, MAX_ATTENDEES };
export interface CalendarOccurrence {
  /** Stable per occurrence: `${uid}` for single events, `${uid}/${recurrence start as ISO}` for repeats */
  key: string;
  uid: string;
  /** SUMMARY, '' if missing */
  title: string;
  allDay: boolean;
  /** All-day: local dates 'YYYY-MM-DD', end exclusive (DTEND, or start + 1 day). Timed: epoch ms (UTC instants). */
  start: string | number;
  end: string | number;
  location: string | null;
  /** Plain text as in the file */
  description: string | null;
  /** URL property */
  url: string | null;
  status: 'confirmed' | 'tentative' | 'cancelled';
  /** Video call link if one is found: Google Meet / Zoom / Teams / Webex URL in X-GOOGLE-CONFERENCE, URL, LOCATION or DESCRIPTION */
  joinUrl: string | null;
  /**
   * The e-mail addresses (lower case) of attendees who declined it (ATTENDEE;PARTSTAT=DECLINED):
   * the app tells by the user's own addresses whether they declined it themselves. Missing in
   * occurrences parsed by older builds.
   */
  declinedBy?: string[];
  /** ORGANIZER (Rv6Ratd8), null if none */
  organizer?: EventPerson | null;
  /** ATTENDEEs with their answers (at most MAX_ATTENDEES), the organizer marked */
  attendees?: EventAttendee[];
  /** TRANSP:TRANSPARENT: shows as free (doesn't book the time) */
  free?: boolean;
  /** GEO or Apple's structured location: an exact spot */
  geo?: {
    lat: number;
    lon: number;
  } | null;
  /** ATTACH links (http(s) only) */
  attachments?: {
    url: string;
    name: string;
  }[];
  /**
   * Its own reminders (VALARM with DISPLAY or AUDIO), as minutes from its start (negative:
   * before), sorted, no repeats. Absolute triggers count from the first occurrence's start.
   */
  alarms?: number[];
}
/** Someone on an event: their name (CN) if given, and their address (lower case, '' if none) */
export interface EventPerson {
  name: string | null;
  email: string;
}
/** An attendee and their answer (PARTSTAT): ACCEPTED yes, DECLINED no, TENTATIVE maybe, else pending */
export interface EventAttendee extends EventPerson {
  status: 'yes' | 'no' | 'maybe' | 'pending';
  organizer: boolean;
}
export interface ParsedCalendar {
  /** X-WR-CALNAME */
  name: string | null;
  /** COLOR / X-APPLE-CALENDAR-COLOR if present */
  color: string | null;
  /** Sorted by start */
  occurrences: CalendarOccurrence[];
}
/**
 * The instant at which the wall clock of an IANA zone shows the given time. In a DST gap the
 * time moves forward by the gap (02:30 becomes 03:30); in an overlap the first one wins.
 * Returns null for an unknown zone.
 */
export declare function zonedTimeToEpoch(
  year: number,
  month: number,
  day: number,
  hour: number,
  minute: number,
  second: number,
  zone: string,
): number | null;
export declare function parseCalendar(
  ics: string,
  window: {
    from: number;
    to: number;
  },
  opts?: {
    maxOccurrences?: number;
  },
): ParsedCalendar;
/** An event or a dated task as an .ics file carries it ("Add to calendar", Rv6Ratd8) */
export interface IcsEvent {
  uid: string;
  title: string;
  allDay: boolean;
  /** All-day: local dates 'YYYY-MM-DD', end exclusive. Timed: epoch ms. */
  start: string | number;
  end: string | number;
  location?: string | null;
  description?: string | null;
  url?: string | null;
}
/**
 * A one-off copy as an iCalendar file (METHOD:PUBLISH): calendar apps import it as a new event,
 * nothing syncs back. Timed events in UTC, all-day ones as dates.
 */
export declare function toIcs(events: IcsEvent[], now?: number): string;
