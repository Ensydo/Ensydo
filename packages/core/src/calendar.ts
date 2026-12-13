import ICAL from 'ical.js';
import { currentTime } from './host';

// Read-only calendar subscriptions (imported as @ensydo/core/calendar, so ical.js loads only
// where calendars are used): parse an ICS file and expand its events (with repeats,
// exceptions and overrides) into occurrences inside a time window. Plain TypeScript, no
// Node or DOM APIs.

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
  geo?: { lat: number; lon: number } | null;
  /** ATTACH links (http(s) only) */
  attachments?: { url: string; name: string }[];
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

/** Guests kept per event, at most: a company-wide invite lists thousands */
export const MAX_ATTENDEES = 100;

export interface ParsedCalendar {
  /** X-WR-CALNAME */
  name: string | null;
  /** COLOR / X-APPLE-CALENDAR-COLOR if present */
  color: string | null;
  /** Sorted by start */
  occurrences: CalendarOccurrence[];
}

export class CalendarParseError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'CalendarParseError';
  }
}

const DAY = 86_400_000;
// Per rule: stops FREQ=SECONDLY and rules that start far in the past
const MAX_ITERATIONS = 100_000;

// ---- Time zones ----

const formatters = new Map<string, Intl.DateTimeFormat | null>();

function formatterFor(zone: string): Intl.DateTimeFormat | null {
  let f = formatters.get(zone);
  if (f === undefined) {
    try {
      f = new Intl.DateTimeFormat('en-US', {
        timeZone: zone,
        hourCycle: 'h23',
        year: 'numeric',
        month: 'numeric',
        day: 'numeric',
        hour: 'numeric',
        minute: 'numeric',
        second: 'numeric',
      });
    } catch {
      f = null;
    }
    formatters.set(zone, f);
  }
  return f;
}

/** Offset of `zone` from UTC at an instant, in ms. */
function offsetAt(f: Intl.DateTimeFormat, utc: number): number {
  const p: Record<string, number> = {};
  for (const part of f.formatToParts(utc)) {
    if (part.type !== 'literal') p[part.type] = Number(part.value);
  }
  const wall = Date.UTC(p.year!, p.month! - 1, p.day, p.hour, p.minute, p.second);
  return wall - Math.floor(utc / 1000) * 1000;
}

/**
 * The instant at which the wall clock of an IANA zone shows the given time. In a DST gap the
 * time moves forward by the gap (02:30 becomes 03:30); in an overlap the first one wins.
 * Returns null for an unknown zone.
 */
export function zonedTimeToEpoch(
  year: number,
  month: number,
  day: number,
  hour: number,
  minute: number,
  second: number,
  zone: string,
): number | null {
  const f = formatterFor(zone);
  if (!f) return null;
  const guess = Date.UTC(year, month - 1, day, hour, minute, second);
  const before = offsetAt(f, guess - DAY);
  const after = offsetAt(f, guess + DAY);
  for (const o of before === after ? [before] : [before, after]) {
    if (offsetAt(f, guess - o) === o) return guess - o;
  }
  // Gap: use the offset from before the change
  return guess - before;
}

// Common Windows zone names (Outlook) to IANA, from CLDR windowsZones
const WINDOWS_ZONES: Record<string, string> = {
  'Dateline Standard Time': 'Etc/GMT+12',
  'UTC-11': 'Etc/GMT+11',
  'Hawaiian Standard Time': 'Pacific/Honolulu',
  'Alaskan Standard Time': 'America/Anchorage',
  'Pacific Standard Time': 'America/Los_Angeles',
  'Pacific Standard Time (Mexico)': 'America/Tijuana',
  'US Mountain Standard Time': 'America/Phoenix',
  'Mountain Standard Time': 'America/Denver',
  'Central America Standard Time': 'America/Guatemala',
  'Central Standard Time': 'America/Chicago',
  'Central Standard Time (Mexico)': 'America/Mexico_City',
  'Canada Central Standard Time': 'America/Regina',
  'SA Pacific Standard Time': 'America/Bogota',
  'Eastern Standard Time': 'America/New_York',
  'US Eastern Standard Time': 'America/Indianapolis',
  'Atlantic Standard Time': 'America/Halifax',
  'Newfoundland Standard Time': 'America/St_Johns',
  'E. South America Standard Time': 'America/Sao_Paulo',
  'Argentina Standard Time': 'America/Buenos_Aires',
  'SA Western Standard Time': 'America/La_Paz',
  'Pacific SA Standard Time': 'America/Santiago',
  'Greenwich Standard Time': 'Atlantic/Reykjavik',
  'GMT Standard Time': 'Europe/London',
  UTC: 'Etc/UTC',
  'W. Europe Standard Time': 'Europe/Berlin',
  'Central Europe Standard Time': 'Europe/Budapest',
  'Central European Standard Time': 'Europe/Warsaw',
  'Romance Standard Time': 'Europe/Paris',
  'W. Central Africa Standard Time': 'Africa/Lagos',
  'GTB Standard Time': 'Europe/Bucharest',
  'FLE Standard Time': 'Europe/Kiev',
  'E. Europe Standard Time': 'Europe/Chisinau',
  'Egypt Standard Time': 'Africa/Cairo',
  'South Africa Standard Time': 'Africa/Johannesburg',
  'Israel Standard Time': 'Asia/Jerusalem',
  'Turkey Standard Time': 'Europe/Istanbul',
  'Arab Standard Time': 'Asia/Riyadh',
  'Russian Standard Time': 'Europe/Moscow',
  'E. Africa Standard Time': 'Africa/Nairobi',
  'Arabian Standard Time': 'Asia/Dubai',
  'Iran Standard Time': 'Asia/Tehran',
  'Pakistan Standard Time': 'Asia/Karachi',
  'India Standard Time': 'Asia/Calcutta',
  'Bangladesh Standard Time': 'Asia/Dhaka',
  'SE Asia Standard Time': 'Asia/Bangkok',
  'China Standard Time': 'Asia/Shanghai',
  'Singapore Standard Time': 'Asia/Singapore',
  'W. Australia Standard Time': 'Australia/Perth',
  'Taipei Standard Time': 'Asia/Taipei',
  'Tokyo Standard Time': 'Asia/Tokyo',
  'Korea Standard Time': 'Asia/Seoul',
  'AUS Eastern Standard Time': 'Australia/Sydney',
  'E. Australia Standard Time': 'Australia/Brisbane',
  'New Zealand Standard Time': 'Pacific/Auckland',
};

type WallToEpoch = (y: number, m: number, d: number, h: number, mi: number, s: number) => number;

const localToEpoch: WallToEpoch = (y, m, d, h, mi, s) => new Date(y, m - 1, d, h, mi, s).getTime();
const utcToEpoch: WallToEpoch = (y, m, d, h, mi, s) => Date.UTC(y, m - 1, d, h, mi, s);

function ianaResolver(zone: string): WallToEpoch | null {
  if (!formatterFor(zone)) return null;
  return (y, m, d, h, mi, s) => zonedTimeToEpoch(y, m, d, h, mi, s, zone)!;
}

class Zones {
  private custom = new Map<string, InstanceType<typeof ICAL.Timezone>>();
  private cache = new Map<string, WallToEpoch>();

  constructor(root: InstanceType<typeof ICAL.Component>) {
    for (const vtz of root.getAllSubcomponents('vtimezone')) {
      try {
        const tzid = vtz.getFirstPropertyValue('tzid');
        if (typeof tzid === 'string') this.custom.set(tzid, new ICAL.Timezone(vtz));
      } catch {
        // A broken VTIMEZONE falls back to the name
      }
    }
  }

  /** Resolver for a TZID (null = floating, i.e. the runtime's local zone). */
  get(tzid: string | null): WallToEpoch {
    if (!tzid) return localToEpoch;
    let r = this.cache.get(tzid);
    if (!r) {
      r = this.build(tzid);
      this.cache.set(tzid, r);
    }
    return r;
  }

  private build(tzid: string): WallToEpoch {
    const tz = this.custom.get(tzid);
    if (tz) {
      return (y, m, d, h, mi, s) => {
        const wall = Date.UTC(y, m - 1, d, h, mi, s);
        const t = ICAL.Time.fromData({ year: y, month: m, day: d, hour: h, minute: mi, second: s });
        return wall - tz.utcOffset(t) * 1000;
      };
    }
    if (/^(utc|gmt|z)$/i.test(tzid)) return utcToEpoch;
    const direct = ianaResolver(tzid);
    if (direct) return direct;
    // "/mozilla.org/20050126_1/Europe/Berlin" and the like
    const parts = tzid.split('/').filter(Boolean);
    for (const n of [2, 1]) {
      if (parts.length >= n) {
        const r = ianaResolver(parts.slice(-n).join('/'));
        if (r) return r;
      }
    }
    const win = WINDOWS_ZONES[tzid.replace(/^"|"$/g, '')];
    if (win) {
      const r = ianaResolver(win);
      if (r) return r;
    }
    return localToEpoch;
  }
}

// ---- Dates ----

const pad = (n: number, len = 2) => String(n).padStart(len, '0');
const dateStr = (y: number, m: number, d: number) => `${pad(y, 4)}-${pad(m)}-${pad(d)}`;

function addDays(date: string, days: number): string {
  const d = new Date(Date.parse(`${date}T00:00:00Z`) + days * DAY);
  return dateStr(d.getUTCFullYear(), d.getUTCMonth() + 1, d.getUTCDate());
}

function dateToLocalMs(date: string): number {
  const [y, m, d] = date.split('-').map(Number);
  return new Date(y!, m! - 1, d).getTime();
}

function daysBetween(a: string, b: string): number {
  return Math.round((Date.parse(`${b}T00:00:00Z`) - Date.parse(`${a}T00:00:00Z`)) / DAY);
}

interface Moment {
  isDate: boolean;
  utc: boolean;
  tzid: string | null;
  y: number;
  m: number;
  d: number;
  h: number;
  mi: number;
  s: number;
}

function momentOf(prop: InstanceType<typeof ICAL.Property>, value?: unknown): Moment | null {
  const v = (value ?? prop.getFirstValue()) as InstanceType<typeof ICAL.Time> | null;
  if (!v || typeof v !== 'object' || typeof v.year !== 'number') return null;
  const tzidParam = prop.getParameter('tzid');
  const tzid = typeof tzidParam === 'string' ? tzidParam : null;
  const utc = !v.isDate && !tzid && v.zone === ICAL.Timezone.utcTimezone;
  return {
    isDate: v.isDate,
    utc,
    tzid,
    y: v.year,
    m: v.month,
    d: v.day,
    h: v.isDate ? 0 : v.hour,
    mi: v.isDate ? 0 : v.minute,
    s: v.isDate ? 0 : v.second,
  };
}

function momentEpoch(mo: Moment, zones: Zones): number {
  if (mo.isDate) return dateToLocalMs(dateStr(mo.y, mo.m, mo.d));
  if (mo.utc) return utcToEpoch(mo.y, mo.m, mo.d, mo.h, mo.mi, mo.s);
  return zones.get(mo.tzid)(mo.y, mo.m, mo.d, mo.h, mo.mi, mo.s);
}

// ---- Events ----

interface RawEvent {
  vevent: InstanceType<typeof ICAL.Component>;
  uid: string;
  start: Moment;
  end: Moment | null;
  durationSec: number | null;
}

/** Who declined an event: the attendees with PARTSTAT=DECLINED, as their lower-case addresses */
function declinedBy(c: InstanceType<typeof ICAL.Component>): string[] {
  const out: string[] = [];
  for (const p of c.getAllProperties('attendee')) {
    if (String(p.getParameter('partstat') ?? '').toUpperCase() !== 'DECLINED') continue;
    const v = String(p.getFirstValue() ?? '')
      .replace(/^mailto:/i, '')
      .trim()
      .toLowerCase();
    if (v) out.push(v);
  }
  return out;
}

type Prop = InstanceType<typeof ICAL.Property>;
type Comp = InstanceType<typeof ICAL.Component>;

const param = (p: Prop, name: string): string | null => {
  const v = p.getParameter(name);
  const s = Array.isArray(v) ? v[0] : v;
  return typeof s === 'string' && s.trim() ? s.trim() : null;
};

/** A CAL-ADDRESS as a plain address: "mailto:" off, lower case */
const address = (p: Prop) =>
  String(p.getFirstValue() ?? '')
    .replace(/^mailto:/i, '')
    .trim()
    .toLowerCase();

function personOf(p: Prop): EventPerson {
  const email = address(p);
  return { name: param(p, 'cn')?.replace(/^"|"$/g, '') ?? null, email };
}

function organizerOf(c: Comp): EventPerson | null {
  const p = c.getFirstProperty('organizer');
  if (!p) return null;
  const who = personOf(p);
  return who.email || who.name ? who : null;
}

const ANSWERS: Record<string, EventAttendee['status']> = {
  ACCEPTED: 'yes',
  DECLINED: 'no',
  TENTATIVE: 'maybe',
};

function attendeesOf(c: Comp, organizer: EventPerson | null): EventAttendee[] {
  const out: EventAttendee[] = [];
  for (const p of c.getAllProperties('attendee')) {
    if (out.length >= MAX_ATTENDEES) break;
    const who = personOf(p);
    if (!who.email && !who.name) continue;
    // Rooms and other resources aren't guests
    const kind = param(p, 'cutype')?.toUpperCase();
    if (kind === 'ROOM' || kind === 'RESOURCE') continue;
    out.push({
      ...who,
      status: ANSWERS[param(p, 'partstat')?.toUpperCase() ?? ''] ?? 'pending',
      organizer: !!organizer?.email && organizer.email === who.email,
    });
  }
  return out;
}

function geoOf(c: Comp): { lat: number; lon: number } | null {
  const ok = (lat: number, lon: number) =>
    Number.isFinite(lat) && Number.isFinite(lon) && Math.abs(lat) <= 90 && Math.abs(lon) <= 180
      ? { lat, lon }
      : null;
  const geo = c.getFirstPropertyValue('geo') as unknown;
  if (Array.isArray(geo) && geo.length >= 2) {
    const found = ok(Number(geo[0]), Number(geo[1]));
    if (found) return found;
  } else if (typeof geo === 'string') {
    const [lat, lon] = geo.split(/[;,]/).map(Number);
    const found = ok(lat!, lon!);
    if (found) return found;
  }
  const apple = textProp(c, 'x-apple-structured-location');
  const m = apple && /^geo:(-?[\d.]+),(-?[\d.]+)/i.exec(apple);
  return m ? ok(Number(m[1]), Number(m[2])) : null;
}

const isWeb = (s: string) => /^https?:\/\/[^\s]+$/i.test(s);

function attachmentsOf(c: Comp): { url: string; name: string }[] {
  const out: { url: string; name: string }[] = [];
  for (const p of c.getAllProperties('attach')) {
    const url = String(p.getFirstValue() ?? '').trim();
    if (!isWeb(url) || out.some((a) => a.url === url)) continue;
    let name = param(p, 'filename') ?? param(p, 'x-filename') ?? param(p, 'label');
    if (!name) {
      // The link's last path segment, else its host
      const m = /^https?:\/\/([^/?#]+)([^?#]*)/i.exec(url);
      const last = m?.[2]?.split('/').filter(Boolean).at(-1);
      try {
        name = last ? decodeURIComponent(last) : (m?.[1] ?? url);
      } catch {
        name = last ?? url;
      }
    }
    out.push({ url, name });
    if (out.length >= 20) break;
  }
  return out;
}

/** Minutes from the event's start of its DISPLAY and AUDIO alarms */
function alarmsOf(c: Comp, startMs: number, spanMs: number): number[] {
  const out = new Set<number>();
  for (const a of c.getAllSubcomponents('valarm')) {
    const action = String(a.getFirstPropertyValue('action') ?? 'DISPLAY').toUpperCase();
    if (action !== 'DISPLAY' && action !== 'AUDIO') continue;
    const trigger = a.getFirstProperty('trigger');
    const v = trigger?.getFirstValue() as unknown;
    if (!trigger || !v || typeof v !== 'object') continue;
    let minutes: number | null = null;
    if ('toSeconds' in v && typeof v.toSeconds === 'function') {
      const fromEnd = param(trigger, 'related')?.toUpperCase() === 'END';
      minutes = (v.toSeconds() as number) / 60 + (fromEnd ? spanMs / 60_000 : 0);
    } else if ('toUnixTime' in v && typeof v.toUnixTime === 'function') {
      minutes = ((v.toUnixTime() as number) * 1000 - startMs) / 60_000;
    }
    // Within four weeks either way: anything else is a broken file
    if (minutes !== null && Number.isFinite(minutes) && Math.abs(minutes) <= 40_320)
      out.add(Math.round(minutes));
  }
  return [...out].sort((a, b) => a - b);
}

function textProp(c: InstanceType<typeof ICAL.Component>, name: string): string | null {
  const v = c.getFirstPropertyValue(name);
  if (v == null) return null;
  const s = String(v);
  return s === '' ? null : s;
}

const JOIN_HOSTS = [
  /(^|\.)meet\.google\.com$/,
  /(^|\.)zoom\.(us|com)$/,
  /(^|\.)zoomgov\.com$/,
  /^teams\.microsoft\.com$/,
  /^teams\.live\.com$/,
  /(^|\.)webex\.com$/,
  // Rv6Ratd8
  /^meet\.proton\.me$/,
  /^meet\.jit\.si$/,
  /^8x8\.vc$/,
  /(^|\.)whereby\.com$/,
  /(^|\.)gotomeeting\.com$/,
  /^meet\.goto\.com$/,
];

/** RFC 7986 CONFERENCE: its first web link, a video one first */
function conferenceUrl(c: Comp): string | null {
  const links = c
    .getAllProperties('conference')
    .map((p) => ({ url: String(p.getFirstValue() ?? '').trim(), feature: param(p, 'feature') }))
    .filter((l) => isWeb(l.url));
  return (links.find((l) => /video/i.test(l.feature ?? '')) ?? links[0])?.url ?? null;
}

function findJoinUrl(texts: (string | null)[]): string | null {
  for (const text of texts) {
    if (!text) continue;
    for (const m of text.matchAll(/https?:\/\/[^\s<>"'\\]+/gi)) {
      const url = m[0].replace(/[).,;:!]+$/, '');
      const host = /^https?:\/\/(?:[^/?#@]*@)?([^/?#:]+)/i.exec(url)?.[1]?.toLowerCase();
      if (host && JOIN_HOSTS.some((re) => re.test(host))) return url;
    }
  }
  return null;
}

function rawEvent(vevent: InstanceType<typeof ICAL.Component>): RawEvent | null {
  const startProp = vevent.getFirstProperty('dtstart');
  if (!startProp) return null;
  const start = momentOf(startProp);
  if (!start) return null;
  const endProp = vevent.getFirstProperty('dtend');
  const end = endProp ? momentOf(endProp) : null;
  let durationSec: number | null = null;
  const dur = vevent.getFirstPropertyValue('duration') as InstanceType<typeof ICAL.Duration> | null;
  if (dur && typeof dur.toSeconds === 'function') durationSec = dur.toSeconds();
  return { vevent, uid: textProp(vevent, 'uid') ?? '', start, end, durationSec };
}

/** Length of the event: days for all-day, ms for timed. */
function spanOf(ev: RawEvent, zones: Zones): number {
  const { start, end } = ev;
  if (start.isDate) {
    if (end) {
      const days = daysBetween(dateStr(start.y, start.m, start.d), dateStr(end.y, end.m, end.d));
      if (days >= 1) return days;
    } else if (ev.durationSec !== null && ev.durationSec > 0) {
      return Math.max(1, Math.ceil(ev.durationSec / 86400));
    }
    return 1;
  }
  if (end) {
    const ms = momentEpoch(end, zones) - momentEpoch(start, zones);
    return ms > 0 ? ms : 0;
  }
  if (ev.durationSec !== null && ev.durationSec > 0) return ev.durationSec * 1000;
  return 0;
}

interface Instance {
  /** Wall-clock date of the instance (for all-day: the day) */
  date: string;
  startMs: number;
}

type Extras = Pick<
  CalendarOccurrence,
  'joinUrl' | 'declinedBy' | 'organizer' | 'attendees' | 'free' | 'geo' | 'attachments' | 'alarms'
>;
/** What's the same for every occurrence of an event, worked out once (a series shares it) */
const extras = new WeakMap<RawEvent, Extras>();

function extrasOf(ev: RawEvent, span: number, zones: Zones): Extras {
  let x = extras.get(ev);
  if (x) return x;
  const c = ev.vevent;
  const organizer = organizerOf(c);
  x = {
    joinUrl:
      conferenceUrl(c) ??
      findJoinUrl([
        textProp(c, 'x-google-conference'),
        textProp(c, 'x-microsoft-skypeteamsmeetingurl'),
        textProp(c, 'url'),
        textProp(c, 'location'),
        textProp(c, 'description'),
      ]),
    declinedBy: declinedBy(c),
    organizer,
    attendees: attendeesOf(c, organizer),
    free: String(c.getFirstPropertyValue('transp') ?? '').toUpperCase() === 'TRANSPARENT',
    geo: geoOf(c),
    attachments: attachmentsOf(c),
    alarms: alarmsOf(c, momentEpoch(ev.start, zones), ev.start.isDate ? span * DAY : span),
  };
  extras.set(ev, x);
  return x;
}

function buildOccurrence(
  ev: RawEvent,
  span: number,
  at: Instance,
  key: string,
  zones: Zones,
): CalendarOccurrence {
  const c = ev.vevent;
  const allDay = ev.start.isDate;
  const status = String(c.getFirstPropertyValue('status') ?? '').toUpperCase();
  const location = textProp(c, 'location');
  const description = textProp(c, 'description');
  const url = textProp(c, 'url');
  let start: string | number;
  let end: string | number;
  if (allDay) {
    start = at.date;
    end = addDays(at.date, span);
  } else {
    start = at.startMs;
    end = at.startMs + span;
  }
  return {
    key,
    uid: ev.uid,
    title: textProp(c, 'summary') ?? '',
    allDay,
    start,
    end,
    location,
    description,
    url,
    status:
      status === 'CANCELLED' ? 'cancelled' : status === 'TENTATIVE' ? 'tentative' : 'confirmed',
    ...extrasOf(ev, span, zones),
  };
}

function isoOf(at: Instance, allDay: boolean): string {
  return allDay ? at.date : new Date(at.startMs).toISOString();
}

function instanceFromMoment(mo: Moment, zones: Zones): Instance {
  return {
    date: dateStr(mo.y, mo.m, mo.d),
    startMs: momentEpoch(mo, zones),
  };
}

/** Key to match an EXDATE / RECURRENCE-ID against an instance. */
function matchKey(mo: Moment, zones: Zones): string[] {
  if (mo.isDate) return [`d:${dateStr(mo.y, mo.m, mo.d)}`];
  return [`t:${momentEpoch(mo, zones)}`];
}

function instanceKeys(at: Instance, allDay: boolean): string[] {
  return allDay ? [`d:${at.date}`] : [`t:${at.startMs}`, `d:${at.date}`];
}

function valuesOf(c: InstanceType<typeof ICAL.Component>, name: string): [Moment, unknown][] {
  const out: [Moment, unknown][] = [];
  for (const prop of c.getAllProperties(name)) {
    for (const value of prop.getValues() as unknown[]) {
      // RDATE periods carry their start
      const v =
        value && typeof value === 'object' && 'start' in value && !('year' in value)
          ? (value as { start: unknown }).start
          : value;
      const mo = momentOf(prop, v);
      if (mo) out.push([mo, v]);
    }
  }
  return out;
}

/** The instances of one series (no overrides applied), up to `to`. */
function expand(ev: RawEvent, zones: Zones, to: number): Instance[] {
  const { start } = ev;
  const allDay = start.isDate;
  const c = ev.vevent;
  const resolve = (y: number, m: number, d: number, h: number, mi: number, s: number) =>
    start.utc ? utcToEpoch(y, m, d, h, mi, s) : zones.get(start.tzid)(y, m, d, h, mi, s);
  const toInstance = (y: number, m: number, d: number, h: number, mi: number, s: number) => ({
    date: dateStr(y, m, d),
    startMs: allDay ? dateToLocalMs(dateStr(y, m, d)) : resolve(y, m, d, h, mi, s),
  });

  const first = toInstance(start.y, start.m, start.d, start.h, start.mi, start.s);
  const out: Instance[] = [first];
  const seen = new Set<string>([instanceKeys(first, allDay)[0]!]);
  const add = (at: Instance) => {
    const k = instanceKeys(at, allDay)[0]!;
    if (!seen.has(k)) {
      seen.add(k);
      out.push(at);
    }
  };

  for (const [mo] of valuesOf(c, 'rdate')) {
    if (mo.isDate !== allDay) continue;
    if (mo.utc) {
      add({ date: dateStr(mo.y, mo.m, mo.d), startMs: momentEpoch(mo, zones) });
    } else {
      add(toInstance(mo.y, mo.m, mo.d, mo.h, mo.mi, mo.s));
    }
  }

  for (const prop of c.getAllProperties('rrule')) {
    const recur = prop.getFirstValue() as InstanceType<typeof ICAL.Recur> | null;
    if (!recur) continue;
    // UNTIL is compared here as an instant, not as a wall-clock time
    let untilMs = Infinity;
    if (recur.until) {
      const u = recur.until;
      untilMs = u.isDate
        ? dateToLocalMs(addDays(dateStr(u.year, u.month, u.day), 1)) - 1
        : u.zone === ICAL.Timezone.utcTimezone
          ? utcToEpoch(u.year, u.month, u.day, u.hour, u.minute, u.second)
          : resolve(u.year, u.month, u.day, u.hour, u.minute, u.second);
      recur.until = null;
    }
    try {
      const wall = ICAL.Time.fromData({
        year: start.y,
        month: start.m,
        day: start.d,
        hour: start.h,
        minute: start.mi,
        second: start.s,
        isDate: allDay,
      });
      const it = recur.iterator(wall);
      for (let i = 0; i < MAX_ITERATIONS; i++) {
        const t = it.next();
        if (!t) break;
        const at = toInstance(t.year, t.month, t.day, t.hour, t.minute, t.second);
        if (at.startMs > untilMs || at.startMs >= to) break;
        add(at);
      }
    } catch {
      // Invalid rule: keep what we have
    }
  }
  return out;
}

function parseText(ics: string): InstanceType<typeof ICAL.Component> {
  let text = ics.replace(/^\uFEFF/, '').replace(/\r\n?/g, '\n');
  if (!/^BEGIN:VCALENDAR/im.test(text)) throw new CalendarParseError('Not an iCalendar file');
  const attempt = (t: string) => {
    const begins = (t.match(/^BEGIN:VCALENDAR\s*$/gim) ?? []).length;
    const ends = (t.match(/^END:VCALENDAR\s*$/gim) ?? []).length;
    if (ends < begins) t = `${t.replace(/\s+$/, '')}\nEND:VCALENDAR\n`;
    const jcal = ICAL.parse(t) as unknown;
    // Several VCALENDARs in one file: use the first
    const first = Array.isArray(jcal) && Array.isArray(jcal[0]) ? jcal[0] : jcal;
    return new ICAL.Component(first as never);
  };
  try {
    return attempt(text);
  } catch {
    // Drop lines the parser rejects (no property name or colon), then retry
    const unfolded = text.replace(/\n[ \t]/g, '');
    text = unfolded
      .split('\n')
      .filter((l) => l === '' || /^[A-Za-z0-9-]+[:;]/.test(l))
      .join('\n');
    try {
      return attempt(text);
    } catch {
      throw new CalendarParseError('Could not parse the iCalendar file');
    }
  }
}

export function parseCalendar(
  ics: string,
  window: { from: number; to: number },
  opts: { maxOccurrences?: number } = {},
): ParsedCalendar {
  const max = opts.maxOccurrences ?? 5000;
  const root = parseText(ics);
  if (root.name !== 'vcalendar') throw new CalendarParseError('Not an iCalendar file');
  const zones = new Zones(root);

  const masters: RawEvent[] = [];
  const overrides = new Map<string, { ev: RawEvent; rid: Moment }[]>();
  for (const vevent of root.getAllSubcomponents('vevent')) {
    try {
      const ev = rawEvent(vevent);
      if (!ev) continue;
      const ridProp = vevent.getFirstProperty('recurrence-id');
      const rid = ridProp ? momentOf(ridProp) : null;
      if (rid) {
        const list = overrides.get(ev.uid) ?? [];
        list.push({ ev, rid });
        overrides.set(ev.uid, list);
      } else {
        masters.push(ev);
      }
    } catch {
      // Skip a broken event
    }
  }

  const found: CalendarOccurrence[] = [];
  const usedKeys = new Set<string>();
  const push = (o: CalendarOccurrence): boolean => {
    const startMs = typeof o.start === 'number' ? o.start : dateToLocalMs(o.start);
    const endMs = typeof o.end === 'number' ? o.end : dateToLocalMs(o.end);
    if (startMs >= window.to || (endMs <= window.from && startMs < window.from)) return false;
    let key = o.key;
    for (let n = 2; usedKeys.has(key); n++) key = `${o.key}#${n}`;
    usedKeys.add(key);
    found.push({ ...o, key });
    return true;
  };

  const masterUids = new Set<string>();
  for (const ev of masters) {
    try {
      masterUids.add(ev.uid);
      const span = spanOf(ev, zones);
      const allDay = ev.start.isDate;
      const c = ev.vevent;
      const recurring = c.hasProperty('rrule') || c.hasProperty('rdate');
      const ovs = overrides.get(ev.uid) ?? [];
      const hasSeries = recurring || ovs.length > 0;

      const instances = expand(ev, zones, window.to);

      const excluded = new Set<string>();
      for (const [mo] of valuesOf(c, 'exdate'))
        for (const k of matchKey(mo, zones)) excluded.add(k);
      // Overridden instances (moved, changed or cancelled) are replaced by the override
      const replaced = new Set<string>();
      for (const { rid } of ovs) {
        for (const k of matchKey(rid, zones)) replaced.add(k);
      }

      let count = 0;
      for (const at of instances) {
        const keys = instanceKeys(at, allDay);
        if (keys.some((k) => excluded.has(k) || replaced.has(k))) continue;
        const key = hasSeries ? `${ev.uid}/${isoOf(at, allDay)}` : ev.uid;
        if (push(buildOccurrence(ev, span, at, key, zones)) && ++count >= max) break;
      }
    } catch {
      // Skip a broken event
    }
  }

  for (const list of overrides.values()) {
    for (const { ev, rid } of list) {
      try {
        const status = String(ev.vevent.getFirstPropertyValue('status') ?? '').toUpperCase();
        // An override that cancels an occurrence only hides the original
        if (status === 'CANCELLED' && masterUids.has(ev.uid)) continue;
        const at = instanceFromMoment(ev.start, zones);
        const origin = instanceFromMoment(rid, zones);
        push(
          buildOccurrence(
            ev,
            spanOf(ev, zones),
            at,
            `${ev.uid}/${isoOf(origin, rid.isDate)}`,
            zones,
          ),
        );
      } catch {
        // Skip a broken event
      }
    }
  }

  const startOf = (o: CalendarOccurrence) =>
    typeof o.start === 'number' ? o.start : dateToLocalMs(o.start);
  found.sort((a, b) => startOf(a) - startOf(b) || a.key.localeCompare(b.key));

  const rawColor = textProp(root, 'color') ?? textProp(root, 'x-apple-calendar-color');
  return {
    name: textProp(root, 'x-wr-calname'),
    color: rawColor,
    occurrences: found.slice(0, max),
  };
}

// ---- Writing ----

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

const icsDate = (date: string) => {
  const [y, m, d] = date.split('-').map(Number);
  return ICAL.Time.fromData({ year: y!, month: m!, day: d!, isDate: true });
};
const icsInstant = (ms: number) => ICAL.Time.fromJSDate(new Date(ms), true);

/**
 * A one-off copy as an iCalendar file (METHOD:PUBLISH): calendar apps import it as a new event,
 * nothing syncs back. Timed events in UTC, all-day ones as dates.
 */
export function toIcs(events: IcsEvent[], now = currentTime()): string {
  const cal = new ICAL.Component(['vcalendar', [], []]);
  cal.addPropertyWithValue('prodid', '-//Ensydo//Ensydo//EN');
  cal.addPropertyWithValue('version', '2.0');
  cal.addPropertyWithValue('calscale', 'GREGORIAN');
  cal.addPropertyWithValue('method', 'PUBLISH');
  for (const e of events) {
    const ev = new ICAL.Component('vevent');
    ev.addPropertyWithValue('uid', e.uid);
    ev.addPropertyWithValue('dtstamp', icsInstant(now));
    ev.addPropertyWithValue('summary', e.title);
    if (e.allDay) {
      const start = e.start as string;
      const end = (e.end as string) > start ? (e.end as string) : addDays(start, 1);
      ev.addPropertyWithValue('dtstart', icsDate(start));
      ev.addPropertyWithValue('dtend', icsDate(end));
    } else {
      const start = e.start as number;
      ev.addPropertyWithValue('dtstart', icsInstant(start));
      ev.addPropertyWithValue('dtend', icsInstant(Math.max(start, e.end as number)));
    }
    if (e.location?.trim()) ev.addPropertyWithValue('location', e.location.trim());
    if (e.description?.trim()) ev.addPropertyWithValue('description', e.description.trim());
    if (e.url && /^https?:\/\//i.test(e.url)) ev.addPropertyWithValue('url', e.url);
    cal.addSubcomponent(ev);
  }
  return `${cal.toString().replace(/\r?\n/g, '\r\n')}\r\n`;
}
