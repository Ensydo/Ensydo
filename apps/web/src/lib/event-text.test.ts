import type { EventReminder, ReminderPush } from '@ensydo/kernel';
import { parseCalendar } from '@ensydo/kernel/calendar';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { icsName, taskEvent } from './add-to-calendar';
import {
  answerCounts,
  descriptionParts,
  descriptionText,
  eventHref,
  joinService,
  locationHref,
  myAnswer,
} from './event-text';
import { formats } from './format.svelte';
import { eventFor, eventNotification } from './reminder-notification';
import { eventLine } from './reminder-text';

const JOIN = 'https://meet.proton.me/join/id-abc#pwd-xyz';

describe('eventHref (Rv6Ratd8)', () => {
  it('opens web, mail and phone links, nothing else', () => {
    expect(eventHref('https://a.example/x')).toBe('https://a.example/x');
    expect(eventHref('www.example.com')).toBe('https://www.example.com/');
    expect(eventHref('mailto:a@b.de')).toBe('mailto:a@b.de');
    expect(eventHref('tel:+49 (30) 1234-56')).toBe('tel:+4930123456');
    expect(eventHref('tel:12')).toBeNull();
    expect(eventHref('javascript:alert(1)')).toBeNull();
    expect(eventHref('data:text/html,x')).toBeNull();
    expect(eventHref('example.com')).toBeNull();
  });
});

describe('descriptionParts (Rv6Ratd8)', () => {
  it("takes Proton's join block out when the button replaces it, and keeps the rest", () => {
    const proton = [
      'Agenda: budget',
      '',
      '~-~-~-~-~-~-~-~-~-~-~-~-~-~-~-~-~-~-~-~-~-~-~-~-~-~-~-~-~-~',
      'Join Proton Meet: ' + JOIN,
      'Meeting ID: abc  Password: xyz',
      '~-~-~-~-~-~-~-~-~-~-~-~-~-~-~-~-~-~-~-~-~-~-~-~-~-~-~-~-~-~',
      'Notes: https://docs.example.com/n.',
    ].join('\r\n');
    const parts = descriptionParts(proton, JOIN);
    expect(parts).toEqual([
      { text: 'Agenda: budget\n\nNotes: ' },
      { text: 'https://docs.example.com/n', href: 'https://docs.example.com/n' },
      { text: '.' },
    ]);
    // Without a join button the block stays (it's the only way in)
    expect(
      descriptionParts(proton, null)!
        .map((p) => p.text)
        .join(''),
    ).toContain('Password');
  });

  it("takes Google's join block out of an HTML description and keeps its links", () => {
    const google =
      '<p>Hi <b>all</b>,<br>see <a href="https://docs.example.com/plan">the plan</a></p>' +
      '-::~:~::~:~:~:~:~:~:~:~:~:~:~:~:~:~:~:~:~:~:~:~:~:~:~:~:~:~::~:~::-<br>' +
      'Join with Google Meet: <a href="https://meet.google.com/abc-defg-hij">meet.google.com/abc-defg-hij</a><br>' +
      '-::~:~::~:~:~:~:~:~:~:~:~:~:~:~:~:~:~:~:~:~:~:~:~:~:~:~:~:~:~::~:~::-';
    expect(descriptionParts(google, 'https://meet.google.com/abc-defg-hij')).toEqual([
      { text: 'Hi all,\nsee ' },
      { text: 'the plan', href: 'https://docs.example.com/plan' },
    ]);
  });

  it('never makes a link of an unsafe href, and decodes entities as text', () => {
    const parts = descriptionParts(
      '<a href="javascript:alert(1)">click</a> &lt;b&gt; &amp; <script>x</script>',
      null,
    );
    expect(parts!.every((p) => !p.href)).toBe(true);
    expect(parts!.map((p) => p.text).join('')).toBe('click <b> &');
  });

  it('finds links, addresses and phone numbers in plain text, and tidies blank runs', () => {
    expect(descriptionParts('Mail a.b@c.de or call +49 30 1234567\n\n\n\nbye ', null)).toEqual([
      { text: 'Mail ' },
      { text: 'a.b@c.de', href: 'mailto:a.b@c.de' },
      { text: ' or call ' },
      { text: '+49 30 1234567', href: 'tel:+49301234567' },
      { text: '\n\nbye' },
    ]);
    expect(descriptionParts('  \n ', null)).toBeNull();
    expect(descriptionParts(null, null)).toBeNull();
  });

  it("reads Outlook's plain text with <link> and Name <address> as text, line breaks kept", () => {
    const outlook =
      'Join the meeting<https://teams.microsoft.com/l/meetup-join/1>\nAsk Ann <ann@x.de>\nor <a@x.de>';
    expect(descriptionParts(outlook, null)).toEqual([
      { text: 'Join the meeting<' },
      {
        text: 'https://teams.microsoft.com/l/meetup-join/1',
        href: 'https://teams.microsoft.com/l/meetup-join/1',
      },
      { text: '>\nAsk Ann <' },
      { text: 'ann@x.de', href: 'mailto:ann@x.de' },
      { text: '>\nor <' },
      { text: 'a@x.de', href: 'mailto:a@x.de' },
      { text: '>' },
    ]);
  });

  it("drops what's inside <style> and <script>, and keeps unknown <…> in HTML as text", () => {
    expect(
      descriptionParts('<style>p{color:red}</style><p>Hi <x-y></p><script>alert(1)</script>', null),
    ).toEqual([{ text: 'Hi <x-y>' }]);
  });

  it('copies as text with its links (Make task)', () => {
    expect(
      descriptionText('<a href="https://x.example/a">Doc</a> and https://y.example/', null),
    ).toBe('[Doc](https://x.example/a) and https://y.example/');
  });

  // Each took seconds at 50 KB (an address tried again at every word boundary, the HTML scans
  // searched to the end at every <): 200 KB of each now takes milliseconds (1GSQVFon).
  it('reads 200 KB of the worst text in linear time, links still found', () => {
    const units = ['a.', '<b ', '<p><!--', '<style>', '<a href="', '<b>a</b>\n\n\n', '<p>a.'];
    for (const unit of units) {
      const text = unit.repeat((200 * 1024) / unit.length);
      const start = performance.now();
      descriptionParts(text, JOIN);
      expect(performance.now() - start, unit).toBeLessThan(1500);
    }
    const long = `${'a. '.repeat(70_000)}mail a.b@c.de or call +49 30 1234567 at www.x.example`;
    expect(descriptionParts(long, null)?.filter((p) => p.href)).toEqual([
      { text: 'a.b@c.de', href: 'mailto:a.b@c.de' },
      { text: '+49 30 1234567', href: 'tel:+49301234567' },
      { text: 'www.x.example', href: 'https://www.x.example/' },
    ]);
    // An address is still found after a phone number ends inside its run (no word boundary there)
    expect(descriptionParts('+49 30 1234567x.y@b.cd', null)).toEqual([
      { text: '+49 30 1234567', href: 'tel:+49301234567' },
      { text: 'x' },
      { text: '.y@b.cd', href: 'mailto:.y@b.cd' },
    ]);
  });
});

describe('the rest of the card (Rv6Ratd8)', () => {
  it('names the call service', () => {
    expect(joinService(JOIN)).toBe('Proton Meet');
    expect(joinService('https://us02web.zoom.us/j/1')).toBe('Zoom');
    expect(joinService('https://meet.jit.si/room')).toBe('Jitsi Meet');
    expect(joinService('https://calls.example.com/x')).toBeNull();
    expect(joinService('not a url')).toBeNull();
  });

  it('opens a link location itself, an exact spot as a pin, else a search', () => {
    expect(locationHref('https://zoom.us/j/1', null)).toBe('https://zoom.us/j/1');
    expect(locationHref('Office', { lat: 52.5, lon: 13.4 })).toContain('mlat=52.5&mlon=13.4');
    expect(locationHref('Main St 1', null)).toBe(
      'https://www.openstreetmap.org/search?query=Main%20St%201',
    );
    expect(locationHref(null, null)).toBeNull();
  });

  it("finds the user's own answer and counts the others'", () => {
    const attendees = [
      { name: 'Ann', email: 'ann@x.de', status: 'yes' as const, organizer: true },
      { name: null, email: 'me@x.de', status: 'maybe' as const, organizer: false },
      { name: 'Bo', email: 'bo@x.de', status: 'pending' as const, organizer: false },
    ];
    expect(myAnswer({ attendees }, ['ME@x.de', null])).toBe('maybe');
    expect(myAnswer({ attendees }, ['other@x.de'])).toBeNull();
    expect(answerCounts(attendees)).toEqual({ yes: 1, no: 0, maybe: 1, pending: 1 });
  });
});

describe('Add to calendar (Rv6Ratd8)', () => {
  it('names the file safely', () => {
    expect(icsName('Call: mum / dad?')).toBe('Call mum dad.ics');
    expect(icsName('  ')).toBe('event.ics');
  });

  it('makes an event of a dated task that a calendar reads back', () => {
    expect(taskEvent({ id: 't', title: 'x', start: null, duration: null })).toBeNull();
    const timed = taskEvent(
      {
        id: 't1',
        title: 'Dentist [[link]]',
        start: { date: '2026-12-10', time: '14:30' },
        duration: null,
        body: ' Bring card ',
      },
      (s) => s.replace(/\[\[|\]\]/g, ''),
    );
    expect(timed).toMatchObject({ uid: 't1@ensydo', title: 'Dentist link', allDay: false });
    expect((timed!.end as number) - (timed!.start as number)).toBe(30 * 60_000);
    const allDay = taskEvent({
      id: 't2',
      title: 'Trip',
      start: { date: '2026-12-30', time: null },
      duration: 3 * 24 * 60,
    });
    expect(allDay).toMatchObject({ allDay: true, start: '2026-12-30', end: '2027-01-02' });
  });

  it('writes .ics that parses back', async () => {
    const { toIcs } = await import('@ensydo/kernel/calendar');
    const event = taskEvent({
      id: 't1',
      title: 'Dentist',
      start: { date: '2026-12-10', time: '14:30' },
      duration: 45,
      body: 'Bring card',
    })!;
    const parsed = parseCalendar(toIcs([event]), {
      from: new Date(2026, 11, 1).getTime(),
      to: new Date(2026, 11, 31).getTime(),
    });
    expect(parsed.occurrences).toHaveLength(1);
    expect(parsed.occurrences[0]).toMatchObject({
      title: 'Dentist',
      start: event.start,
      end: event.end,
      description: 'Bring card',
    });
  });
});

describe('event notifications (Rv6Ratd8)', () => {
  beforeAll(() => void (formats.time = '24'));
  afterAll(() => void (formats.time = 'auto'));

  const start = new Date(2026, 11, 10, 14, 0).getTime();
  const event: EventReminder = {
    id: 'event:c1/standup',
    at: start - 10 * 60_000,
    title: 'Standup',
    allDay: false,
    start,
    end: start + 3_600_000,
    calendar: 'Work',
    location: 'Room 1',
  };
  const msg: ReminderPush = {
    type: 'reminder',
    userId: 'u1',
    spaceId: '',
    itemId: event.id,
    fireAt: new Date(event.at).toISOString(),
  };

  it('says when and where, with the calendar, and has no buttons', () => {
    expect(eventLine(event, new Date(event.at))).toBe('At 14:00 · Room 1');
    const shown = eventNotification(msg, eventFor([event], msg));
    expect(shown.title).toBe('Standup');
    expect(shown.options.body).toBe('At 14:00 · Room 1 · Work');
    expect((shown.options as { actions: unknown[] }).actions).toEqual([]);
  });

  it('says the day for one not today, and all day for all-day ones', () => {
    const dayBefore = new Date(2026, 11, 9, 20, 0);
    expect(eventLine({ ...event, location: null }, dayBefore)).toMatch(/14:00$/);
    expect(eventLine({ ...event, location: null }, dayBefore)).not.toBe('At 14:00');
    expect(
      eventLine({ allDay: true, start: '2026-12-10', location: null }, new Date(2026, 11, 10, 9)),
    ).toMatch(/^All day /);
  });

  it('shows a plain reminder when this device lacks the event', () => {
    const shown = eventNotification(msg, eventFor([], msg));
    expect(shown.title).not.toBe('Standup');
    expect(shown.options.tag).toBe(event.id);
  });
});
