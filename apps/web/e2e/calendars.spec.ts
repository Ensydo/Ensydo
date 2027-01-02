import { createServer, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { expect, type Locator } from '@playwright/test';
import { createCalendar } from '@ensydo/kernel';
import {
  account,
  clippedEdges,
  emailOf,
  localDay,
  now,
  phoneTool,
  phoneView,
  settingsTab,
  settled,
  shifted,
  tasks,
  test,
  setUp,
  toast,
  viewChoice,
  viewOptions,
} from './helpers';

/** A calendar file with events today: one all-day, a past and a coming one, and one tomorrow. */
function ics(): string {
  const d = now();
  const ymd = (x: Date) =>
    `${x.getFullYear()}${String(x.getMonth() + 1).padStart(2, '0')}${String(x.getDate()).padStart(2, '0')}`;
  const tomorrow = new Date(d.getFullYear(), d.getMonth(), d.getDate() + 1);
  // Floating times: the browser's own zone.
  const at = (day: Date, h: number) => `${ymd(day)}T${String(h).padStart(2, '0')}0000`;
  return [
    'BEGIN:VCALENDAR',
    'VERSION:2.0',
    'X-WR-CALNAME:Team',
    'BEGIN:VEVENT',
    'UID:allday',
    'SUMMARY:Offsite',
    `DTSTART;VALUE=DATE:${ymd(d)}`,
    `DTEND;VALUE=DATE:${ymd(tomorrow)}`,
    'END:VEVENT',
    'BEGIN:VEVENT',
    'UID:late',
    'SUMMARY:Design review',
    `DTSTART:${at(d, 23)}`,
    `DTEND:${ymd(d)}T233000`,
    'LOCATION:Room 2',
    'DESCRIPTION:Join https://meet.google.com/abc-defg-hij',
    'END:VEVENT',
    'BEGIN:VEVENT',
    'UID:tomorrow',
    'SUMMARY:Dentist',
    `DTSTART:${at(tomorrow, 10)}`,
    `DTEND:${at(tomorrow, 11)}`,
    'END:VEVENT',
    'END:VCALENDAR',
    '',
  ].join('\r\n');
}

/** A trip over three days from today: one bar in the calendar, not a chip a day */
function trip(): string {
  const d = new Date();
  const ymd = (x: Date) =>
    `${x.getFullYear()}${String(x.getMonth() + 1).padStart(2, '0')}${String(x.getDate()).padStart(2, '0')}`;
  const after = new Date(d.getFullYear(), d.getMonth(), d.getDate() + 3);
  return [
    'BEGIN:VCALENDAR',
    'VERSION:2.0',
    'X-WR-CALNAME:Trips',
    'BEGIN:VEVENT',
    'UID:trip',
    'SUMMARY:Hamburg trip',
    `DTSTART;VALUE=DATE:${ymd(d)}`,
    `DTEND;VALUE=DATE:${ymd(after)}`,
    'END:VEVENT',
    'END:VCALENDAR',
    '',
  ].join('\r\n');
}

/** Sun 28 Mar 2027, when Berlin's clocks go from 2:00 to 3:00: a meeting at 10:00 there */
const DST_DAY = '2027-03-28';
const dst = () =>
  [
    'BEGIN:VCALENDAR',
    'VERSION:2.0',
    'X-WR-CALNAME:Team',
    'BEGIN:VEVENT',
    'UID:dst',
    'SUMMARY:Team meeting',
    'DTSTART:20270328T080000Z',
    'DTEND:20270328T090000Z',
    'END:VEVENT',
    'END:VCALENDAR',
    '',
  ].join('\r\n');

/** Wed 10 Mar 2027, 10:00–11:00 in Berlin (09:00Z): a meeting the now line crosses at 10:15 */
const standup = () =>
  [
    'BEGIN:VCALENDAR',
    'VERSION:2.0',
    'X-WR-CALNAME:Team',
    'BEGIN:VEVENT',
    'UID:standup',
    'SUMMARY:Standup',
    'DTSTART:20270310T090000Z',
    'DTEND:20270310T100000Z',
    'END:VEVENT',
    'END:VCALENDAR',
    '',
  ].join('\r\n');

/** An invitation today that `me` declined, and one they accepted (vIohy5ee) */
const invites = (me: string) => {
  const d = now();
  const ymd = `${d.getFullYear()}${String(d.getMonth() + 1).padStart(2, '0')}${String(d.getDate()).padStart(2, '0')}`;
  return [
    'BEGIN:VCALENDAR',
    'VERSION:2.0',
    'X-WR-CALNAME:Invites',
    'BEGIN:VEVENT',
    'UID:declined-1',
    'SUMMARY:Declined sync',
    `DTSTART:${ymd}T100000`,
    `DTEND:${ymd}T110000`,
    `ATTENDEE;PARTSTAT=DECLINED:mailto:${me}`,
    'END:VEVENT',
    'BEGIN:VEVENT',
    'UID:accepted-1',
    'SUMMARY:Kept sync',
    `DTSTART:${ymd}T140000`,
    `DTEND:${ymd}T150000`,
    `ATTENDEE;PARTSTAT=ACCEPTED:mailto:${me}`,
    'END:VEVENT',
    'END:VCALENDAR',
    '',
  ].join('\r\n');
};

/**
 * An invitation tomorrow at 10:00 with what the card shows (Rv6Ratd8): Proton Meet's join block in
 * the description, an organizer and guests with their answers (`me` maybe; a room isn't a guest),
 * an attachment.
 */
const rich = (me: string) => {
  const d = now();
  const t = new Date(d.getFullYear(), d.getMonth(), d.getDate() + 1);
  const ymd = `${t.getFullYear()}${String(t.getMonth() + 1).padStart(2, '0')}${String(t.getDate()).padStart(2, '0')}`;
  const marker = '~-~-~-~-~-~-~-~-~-~-~-~-~-~-~-~-~-~-~-~-~-~-~-~-~-~-~-~-~-~-~-~';
  return [
    'BEGIN:VCALENDAR',
    'VERSION:2.0',
    'X-WR-CALNAME:Invites',
    'BEGIN:VEVENT',
    'UID:budget-1',
    'SUMMARY:Budget sync',
    `DTSTART:${ymd}T100000`,
    `DTEND:${ymd}T110000`,
    `DESCRIPTION:Agenda: https://docs.example.com/agenda\\n\\n${marker}\\nJoin Proton Meet: https://meet.proton.me/join/id-abc#pwd-xyz\\nPassword: xyz\\n${marker}`,
    'ORGANIZER;CN=Ann Lee:mailto:ann@example.com',
    'ATTENDEE;CN=Ann Lee;PARTSTAT=ACCEPTED:mailto:ann@example.com',
    `ATTENDEE;PARTSTAT=TENTATIVE:mailto:${me}`,
    'ATTENDEE;CN=Bo;PARTSTAT=DECLINED:mailto:bo@example.com',
    'ATTENDEE;CN=Room A;CUTYPE=ROOM;PARTSTAT=ACCEPTED:mailto:room-a@example.com',
    'ATTACH;FILENAME=Plan.pdf:https://files.example.com/plan.pdf',
    'END:VEVENT',
    'END:VCALENDAR',
    '',
  ].join('\r\n');
};

const SHOTS = process.env.CALENDAR_SHOTS;

let server: Server;
let calendarUrl: string;
/** Fetches of /counted-<n>.ics, by n (one per test) */
const counted = new Map<string, number>();
test.beforeAll(async () => {
  server = createServer((req, res) => {
    const count = req.url?.match(/^\/counted-(\w+)\.ics$/)?.[1];
    if (count) {
      counted.set(count, (counted.get(count) ?? 0) + 1);
      res.writeHead(200, { 'content-type': 'text/calendar' }).end(ics());
      return;
    }
    // (/work.ics: the same events under another link, as an invite in two calendars)
    if (req.url === '/team.ics' || req.url === '/work.ics')
      res.writeHead(200, { 'content-type': 'text/calendar' }).end(ics());
    else if (req.url === '/trip.ics')
      res.writeHead(200, { 'content-type': 'text/calendar' }).end(trip());
    else if (req.url === '/dst.ics')
      res.writeHead(200, { 'content-type': 'text/calendar' }).end(dst());
    else if (req.url?.startsWith('/invites.ics?me='))
      res
        .writeHead(200, { 'content-type': 'text/calendar' })
        .end(invites(decodeURIComponent(req.url.slice('/invites.ics?me='.length))));
    else if (req.url?.startsWith('/rich.ics?me='))
      res
        .writeHead(200, { 'content-type': 'text/calendar' })
        .end(rich(decodeURIComponent(req.url.slice('/rich.ics?me='.length))));
    else if (req.url === '/standup.ics')
      res.writeHead(200, { 'content-type': 'text/calendar' }).end(standup());
    else res.writeHead(404).end();
  });
  // Against the Docker image the server fetches the feed from the test container
  // (E2E_FEED_HOST, dev/compose.e2e.yaml), which listens for it on all interfaces.
  const host = process.env.E2E_FEED_HOST;
  await new Promise<void>((r) => server.listen(0, host ? '0.0.0.0' : '127.0.0.1', r));
  calendarUrl = `http://${host ?? '127.0.0.1'}:${(server.address() as AddressInfo).port}/team.ics`;
});
test.afterAll(() => new Promise<void>((r) => server.close(() => r())));

// @feature:calendars.add-ics @feature:calendars.events-in-today @feature:calendar.events @feature:calendars.manage
test('calendars: add an ICS link in Settings, events in Today and Upcoming, details, make a task, hide', async ({
  browser,
}) => {
  const a = await (await browser.newContext()).newPage();
  await setUp(a, `e2e-calendars-${Date.now()}`);

  await account(a, 'Settings');
  await settingsTab(a, 'Calendars');
  await expect(a.getByTestId('calendars-warning')).toContainText('never stores, logs or reads');
  await a.getByRole('button', { name: 'Add calendar' }).click();
  // Where to find the link: the guide's page on each provider, opened beside the app.
  await a.context().route('https://ensydo.com/**', (r) => r.fulfill({ body: 'guide' }));
  const guide = a.waitForEvent('popup');
  await a.getByTestId('calendar-link-help').click();
  await expect(await guide).toHaveURL('https://ensydo.com/guide/calendar-links/');
  await (await guide).close();
  // A link that isn't a calendar is refused.
  await a.getByLabel('Calendar link (ICS)').fill(calendarUrl.replace('team.ics', 'nope.ics'));
  await a.getByRole('button', { name: 'Add calendar' }).click();
  await expect(a.getByRole('alert')).toContainText('HTTP 404');
  await a.getByLabel('Calendar link (ICS)').fill(calendarUrl);
  await a.getByRole('button', { name: 'Add calendar' }).click();
  const cal = a.getByTestId('calendar');
  // Named after the calendar's own name.
  await expect(cal).toContainText('Team');
  await expect(cal.getByTestId('calendar-status')).toContainText('Updated');
  await a.keyboard.press('Escape');

  await a.getByTestId('view').filter({ hasText: 'Today' }).click();
  const schedule = a.getByTestId('schedule');
  await expect(schedule.getByTestId('schedule-event')).toHaveText([
    /Offsite/,
    /Design review.*11:00.*11:30/,
  ]);
  await expect(schedule).not.toContainText('Dentist');

  // Details, with the call link found in the description, and a task made from it.
  await schedule.getByTestId('schedule-event').filter({ hasText: 'Design review' }).click();
  const details = a.getByTestId('event-details');
  await expect(details).toContainText('Team · Read-only');
  await expect(details.getByRole('link', { name: 'Join Google Meet' })).toHaveAttribute(
    'href',
    'https://meet.google.com/abc-defg-hij',
  );
  await expect(details).toContainText('Room 2');
  await details.getByTestId('event-make-task').click();
  await expect(toast(a, 'Task added to the Inbox')).toBeVisible();
  await a.getByTestId('list').filter({ hasText: 'Inbox' }).click();
  await expect(tasks(a).filter({ hasText: 'Design review' })).toContainText('11:00');

  // Upcoming, by date: each day's events under its heading (6zRmgfRH), no Schedule of their own.
  await a.getByTestId('view').filter({ hasText: 'Upcoming' }).click();
  const tomorrow = a
    .getByTestId('smart-view')
    .locator('[data-group-drop]')
    .filter({ has: a.locator('[data-section-heading]', { hasText: 'Tomorrow' }) });
  await expect(tomorrow.getByTestId('schedule-event')).toHaveText([/Dentist/]);
  await expect(a.getByTestId('schedule')).toHaveCount(0);

  // Hidden: gone from the views.
  await account(a, 'Settings');
  await settingsTab(a, 'Calendars');
  await a.getByTestId('calendar').click();
  await a.getByTestId('calendar-show').click();
  await a.keyboard.press('Escape');
  await expect(a.getByTestId('schedule-event')).toHaveCount(0);
});

// @feature:calendars.add-ics @feature:calendar.events
test('calendars on a phone: added in Settings, event details in a sheet', async ({ browser }) => {
  const a = await (await browser.newContext({ hasTouch: true })).newPage();
  await setUp(a, `e2e-calendars-phone-${Date.now()}`);
  await a.setViewportSize({ width: 390, height: 800 });
  await phoneTool(a, 'settings');
  await a.getByRole('tab', { name: 'Calendars', exact: true }).click();
  await a.getByRole('button', { name: 'Add calendar' }).click();
  await a.getByLabel('Calendar link (ICS)').fill(calendarUrl);
  await a.getByRole('button', { name: 'Add calendar' }).click();
  await expect(a.getByTestId('calendar')).toContainText('Team');
  // Out by ×, from the section.
  await a.getByTestId('settings-close').click();
  await expect(a.getByTestId('settings-sheet')).toHaveCount(0);

  await phoneView(a, 'Today');
  const event = a.getByTestId('schedule-event').filter({ hasText: 'Design review' });
  // Rows are as big to tap as a task's (measured once the view has come in: mid-way it was
  // 39.99998).
  await expect(event).toBeVisible();
  await settled(a);
  expect((await event.boundingBox())!.height).toBeGreaterThanOrEqual(40);
  await event.click();
  const sheet = a.getByTestId('event-sheet');
  await expect(sheet.getByTestId('event-details')).toContainText('Room 2');
  await expect(a.locator('[data-slot=popover-content]')).toHaveCount(0);
});

// @feature:calendars.events-in-today
test('phone: the same events in two calendars show in each, Today, Upcoming and the calendar keep working (VavkN6mq)', async ({
  browser,
}) => {
  // An invite sits in a work and a private calendar with one UID: keyed by the UID alone, Today's
  // schedule had the same key twice and the list gave up (each_key_duplicate, a crash toast).
  const a = await (await browser.newContext({ hasTouch: true, isMobile: true })).newPage();
  await setUp(a, `e2e-calendars-twice-${Date.now()}`, async (s) => {
    const team = { kind: 'ics' as const, url: calendarUrl };
    const work = { kind: 'ics' as const, url: calendarUrl.replace('team.ics', 'work.ics') };
    await createCalendar(s.engine, { name: 'Team', color: 'blue', source: team, order: 'a0' });
    await createCalendar(s.engine, { name: 'Work', color: 'green', source: work, order: 'a1' });
  });
  await a.setViewportSize({ width: 390, height: 844 });
  await phoneView(a, 'Today');
  // One of each per calendar (the timed one and the all-day one)
  await expect(a.getByTestId('schedule-event').filter({ hasText: 'Design review' })).toHaveCount(2);
  await expect(a.getByTestId('schedule-event').filter({ hasText: 'Offsite' })).toHaveCount(2);
  await phoneView(a, 'Upcoming');
  await expect(a.getByTestId('schedule-event').filter({ hasText: 'Dentist' })).toHaveCount(2);
  // The calendar keys its blocks and bars by the event too
  await phoneTool(a, 'calendar');
  await expect(a.getByTestId('calendar-page')).toBeVisible();
  // (It opens on Month: the all-day event is a bar per calendar)
  await expect(a.getByTestId('calendar-span').filter({ hasText: 'Offsite' })).toHaveCount(2);
  await settled(a);
  await expect(a.getByTestId('crash-toast')).toHaveCount(0);
});

// 6zRmgfRH, JYUtw1eS: Upcoming showed the week's events in a block of day headings above the
// groups, and then the same days again for the tasks.
// @feature:calendars.events-under-day
test('Upcoming by date: each day’s events under its heading, above its tasks; grouped otherwise, the Schedule ends the view', async ({
  browser,
}) => {
  const a = await (await browser.newContext({ viewport: { width: 1280, height: 900 } })).newPage();
  await setUp(a, `e2e-calendars-by-day-${Date.now()}`, async (s) => {
    const source = { kind: 'ics' as const, url: calendarUrl };
    await createCalendar(s.engine, { name: 'Team', color: 'blue', source, order: 'a0' });
    await s.tasks(s.inbox, [
      { title: 'Pay rent', start: { date: localDay(1), time: null } },
      { title: 'Water the plants', start: { date: localDay(2), time: null } },
    ]);
    s.open('/upcoming');
  });
  const view = a.getByTestId('smart-view');
  const group = (heading: string | RegExp) =>
    view
      .locator('[data-group-drop]')
      .filter({ has: a.locator('[data-section-heading]', { hasText: heading }) });
  // Today has only events: its heading all the same, first; tomorrow's event above its task.
  await expect(group('Today').getByTestId('schedule-event')).toHaveText([
    /Offsite/,
    /Design review/,
  ]);
  await expect(group('Today').getByTestId('task')).toHaveCount(0);
  await expect(view.locator('[data-section-heading]').first()).toContainText('Today');
  const tomorrow = group('Tomorrow');
  await expect(tomorrow.getByTestId('schedule-event')).toHaveText([/Dentist/]);
  await expect(tomorrow.getByTestId('task')).toHaveText([/Pay rent/]);
  const event = (await tomorrow.getByTestId('schedule-event').boundingBox())!;
  const task = (await tomorrow.getByTestId('task').boundingBox())!;
  expect(event.y).toBeLessThan(task.y);
  await expect(view.locator('[data-group-drop]')).toHaveCount(3);
  await expect(view.getByTestId('schedule')).toHaveCount(0);

  // Its details name the day as it is from today, not from the day it's under (aANPPMy5)
  await tomorrow.getByTestId('schedule-event').click();
  const details = a.getByTestId('event-details');
  await expect(details).toContainText('Tomorrow · ');
  await expect(details).not.toContainText('Today');
  await a.keyboard.press('Escape');
  await expect(details).toHaveCount(0);

  // Grouped by list: the Inbox's group first, the week's events after it, by day.
  await viewOptions(a);
  await viewChoice(a, 'Group', 'List');
  await a.keyboard.press('Escape');
  const schedule = view.getByTestId('schedule');
  await expect(schedule.getByTestId('schedule-event')).toHaveText([
    /Offsite/,
    /Design review/,
    /Dentist/,
  ]);
  await expect(schedule).toContainText('Tomorrow');
  const last = (await view.getByTestId('task').last().boundingBox())!;
  expect((await schedule.boundingBox())!.y).toBeGreaterThan(last.y);
});

// @feature:search.events
test('search finds calendar events by title and location; one opens in the calendar at its day (zwPKuwNj)', async ({
  browser,
}) => {
  const a = await (await browser.newContext()).newPage();
  await setUp(a, `e2e-calendars-search-${Date.now()}`, async (s) => {
    const source = { kind: 'ics' as const, url: calendarUrl };
    await createCalendar(s.engine, { name: 'Team', color: 'blue', source, order: 'a0' });
    await s.list('Work', { tasks: ['Write the review notes'] });
  });
  // The feed is in: its events show in Today
  await a.getByTestId('view').filter({ hasText: 'Today' }).click();
  await expect(a.getByTestId('schedule-event').filter({ hasText: 'Offsite' })).toBeVisible();

  await a.getByTestId('sidebar-search').click();
  const popup = a.getByTestId('search-dialog');
  // By the location, and by the title, beside the tasks it finds
  await popup.getByTestId('search-input').fill('room 2');
  const event = popup.getByTestId('search-event');
  await expect(event).toHaveCount(1);
  await expect(event).toContainText('Design review');
  await expect(event.getByTestId('search-event-info')).toContainText('Today');
  await expect(event.getByTestId('search-event-info')).toContainText('Team · Room 2');
  await popup.getByTestId('search-input').fill('dentist');
  await expect(event).toHaveText(/Dentist.*Tomorrow/);
  await popup.getByTestId('search-input').fill('review');
  await expect(popup.getByTestId('search-task')).toContainText('Write the review notes');
  await expect(event).toContainText('Design review');

  // Opened: the calendar, its details beside the event
  await event.click();
  await expect(popup).toHaveCount(0);
  const page = a.getByTestId('calendar-page');
  await expect(page).toBeVisible();
  await expect(a.getByTestId('event-details')).toContainText('Room 2');
  await expect(a.getByTestId('event-details')).toContainText('Team');
});

// @feature:search.events
test('phone: the floating search finds an event; tapped, its sheet opens (zwPKuwNj)', async ({
  browser,
}) => {
  const a = await (await browser.newContext({ hasTouch: true, isMobile: true })).newPage();
  await setUp(a, `e2e-calendars-search-phone-${Date.now()}`, async (s) => {
    const source = { kind: 'ics' as const, url: calendarUrl };
    await createCalendar(s.engine, { name: 'Team', color: 'blue', source, order: 'a0' });
  });
  await a.setViewportSize({ width: 390, height: 844 });
  await phoneView(a, 'Today');
  await expect(a.getByTestId('schedule-event').filter({ hasText: 'Offsite' })).toBeVisible();

  await a.getByTestId('fab-go').tap();
  await a.getByTestId('nav-search').tap();
  await a.getByTestId('fs-input').fill('dentist');
  const hit = a.getByTestId('fs-float').locator('[data-testid=fs-result][data-fs-kind=event]');
  await expect(hit).toHaveCount(1);
  await expect(hit).toContainText('Dentist');
  await expect(hit).toContainText('Tomorrow');
  await hit.tap();
  await expect(a.getByTestId('fs-float')).toHaveCount(0);
  await expect(a.getByTestId('event-sheet').getByTestId('event-details')).toContainText('Team');
});

test('calendar view: a multi-day event is one bar, in the week and the month; hidden from the layers menu', async ({
  browser,
}) => {
  const a = await (await browser.newContext({ viewport: { width: 1400, height: 900 } })).newPage();
  await setUp(a, `e2e-calendars-span-${Date.now()}`);
  await account(a, 'Settings');
  await settingsTab(a, 'Calendars');
  await a.getByRole('button', { name: 'Add calendar' }).click();
  await a.getByLabel('Calendar link (ICS)').fill(calendarUrl.replace('team.ics', 'trip.ics'));
  await a.getByRole('button', { name: 'Add calendar' }).click();
  await expect(a.getByTestId('calendar')).toContainText('Trips');
  await expect(a.getByTestId('calendar').getByTestId('calendar-status')).toContainText('Updated');
  await a.keyboard.press('Escape');

  await a.getByTestId('tool-calendar').click();
  const page = a.getByTestId('calendar-page');
  await settled(a);
  // The trip's three days, as the browser counts them.
  const tripDays = await a.evaluate(() =>
    [0, 1, 2].map((i) => {
      const d = new Date();
      d.setDate(d.getDate() + i);
      return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
    }),
  );
  for (const key of ['w', 'm']) {
    await a.keyboard.press(key);
    const bars = page.getByTestId('calendar-span').filter({ hasText: 'Hamburg trip' });
    await expect(bars.first()).toBeVisible();
    // One bar per row of days it falls in, as wide as its days there together (not a chip a day).
    const cells = page.locator('[data-cal-drop=day]');
    const shown = (
      await Promise.all(tripDays.map((d) => cells.and(page.locator(`[data-day="${d}"]`)).count()))
    ).filter(Boolean).length;
    const day = (await cells.first().boundingBox())!.width;
    const n = await bars.count();
    expect(n).toBeLessThanOrEqual(2);
    let width = 0;
    for (let i = 0; i < n; i++) width += (await bars.nth(i).boundingBox())!.width;
    expect(Math.abs(width - shown * day)).toBeLessThan(8 * shown);
    if (SHOTS) await a.screenshot({ path: `${SHOTS}/span-${key}.png` });
  }

  await a.keyboard.press('l');
  await a
    .getByTestId('calendar-layers')
    .getByTestId('calendar-layer')
    .filter({ hasText: 'Trips' })
    .click();
  await expect(page.getByTestId('calendar-span')).toHaveCount(0);
  // The same switch as in Settings (the column's link goes straight there): hidden there too.
  await a.getByTestId('calendar-sidebar').getByTestId('calendar-settings-link').click();
  await a.getByTestId('calendar').click();
  await expect(a.getByTestId('calendar-show')).not.toBeChecked();
});

test('calendar view: on the day the clocks change, an event sits at its time, level with a task at the same time', async ({
  browser,
}) => {
  test.skip(shifted, 'pins its own clock');
  // The 23 hours of the day were scaled onto the grid's 24: the 10:00 meeting was drawn at 9:23,
  // 27 px above a task at 10:00 (lXyyRhvb).
  const a = await (
    await browser.newContext({
      viewport: { width: 1400, height: 900 },
      timezoneId: 'Europe/Berlin',
    })
  ).newPage();
  await a.clock.install({ time: new Date('2027-03-28T07:00:00Z') });
  await setUp(a, `e2e-calendars-dst-${Date.now()}`, async (s) => {
    await s.tasks(s.inbox, [
      { title: 'Standup', start: { date: DST_DAY, time: '10:00' }, duration: 30 },
    ]);
    const source = { kind: 'ics' as const, url: calendarUrl.replace('team.ics', 'dst.ics') };
    await createCalendar(s.engine, { name: 'Team', color: 'blue', source, order: 'a0' });
  });
  await a.getByTestId('tool-calendar').click();
  const page = a.getByTestId('calendar-page');
  await a.keyboard.press('d');
  const event = page.getByTestId('calendar-event').filter({ hasText: 'Team meeting' });
  const task = page.getByTestId('calendar-task').filter({ hasText: 'Standup' });
  await expect(event).toBeVisible();
  await expect(task).toBeVisible();
  await settled(a);
  const column = page
    .locator('[data-cal-drop=time]')
    .filter({ has: a.getByTestId('calendar-task').filter({ hasText: 'Standup' }) });
  const top = (await column.boundingBox())!.y;
  /** Px per hour in the desktop's time grid (CalendarPage's HOUR) */
  const HOUR = 44;
  expect(Math.round((await task.boundingBox())!.y - top)).toBe(10 * HOUR);
  expect(Math.round((await event.boundingBox())!.y - top)).toBe(10 * HOUR);
  if (SHOTS) await a.screenshot({ path: `${SHOTS}/dst-day.png` });
});

test(
  'the now line runs under an event at that minute, not through its title (JzEIUm07)',
  { tag: '@visual' },
  async ({ browser }) => {
    test.skip(shifted, 'pins its own clock');
    // Drawn over the blocks, the red line struck through "Standup" at its title: it read as
    // cancelled. Under them (and under a solid card below the see-through tint), none of its red
    // shows inside the event.
    const a = await (
      await browser.newContext({
        viewport: { width: 1400, height: 900 },
        timezoneId: 'Europe/Berlin',
      })
    ).newPage();
    await a.clock.install({ time: new Date('2027-03-10T09:15:00Z') });
    await setUp(a, `e2e-calendars-now-${Date.now()}`, async (s) => {
      const source = { kind: 'ics' as const, url: calendarUrl.replace('team.ics', 'standup.ics') };
      await createCalendar(s.engine, { name: 'Team', color: 'blue', source, order: 'a0' });
    });
    // Opened on Week before (the first start opens on Month: calendar-pass.spec.ts)
    await a.evaluate(() => localStorage.setItem('ensydo:calendar-range', '"week"'));
    await a.getByTestId('tool-calendar').click();
    const page = a.getByTestId('calendar-page');
    const event = page.getByTestId('calendar-event').filter({ hasText: 'Standup' });
    await expect(event).toBeVisible();
    await settled(a);
    const line = (await page.getByTestId('calendar-now').boundingBox())!;
    const box = (await event.boundingBox())!;
    // The line is at 10:15, inside the event.
    expect(line.y).toBeGreaterThan(box.y);
    expect(line.y).toBeLessThan(box.y + box.height);
    const shot = await a.screenshot({
      clip: { x: box.x + 2, y: box.y + 2, width: box.width - 4, height: box.height - 4 },
    });
    const red = await a.evaluate(async (b64) => {
      const bytes = Uint8Array.from(atob(b64), (c) => c.charCodeAt(0));
      const bmp = await createImageBitmap(new Blob([bytes], { type: 'image/png' }));
      const c = new OffscreenCanvas(bmp.width, bmp.height);
      const g = c.getContext('2d')!;
      g.drawImage(bmp, 0, 0);
      const px = g.getImageData(0, 0, bmp.width, bmp.height).data;
      let n = 0;
      for (let i = 0; i < px.length; i += 4)
        if (px[i]! > 170 && px[i + 1]! < 110 && px[i + 2]! < 110) n++;
      return n;
    }, shot.toString('base64'));
    expect(red, 'red pixels of the now line inside the event').toBe(0);
  },
);

test('calendar view: Configure under the column opens Settings › Calendars, a calendar added there shows in the column (RRPX7eYf)', async ({
  browser,
}) => {
  const a = await (await browser.newContext({ viewport: { width: 1400, height: 900 } })).newPage();
  await setUp(a, `e2e-calendars-configure-${Date.now()}`);
  await a.getByTestId('tool-calendar').click();
  await settled(a);
  // Where Tasks and Habits have New, the calendar has a Configure cog.
  await expect(a.getByTestId('sidebar-new')).toHaveCount(0);
  await a.getByRole('button', { name: 'Configure', exact: true }).click();
  await expect(a.getByTestId('calendars-warning')).toBeVisible();
  await a.getByRole('button', { name: 'Add calendar' }).click();
  await a.getByLabel('Calendar link (ICS)').fill(calendarUrl);
  await a.getByRole('button', { name: 'Add calendar' }).click();
  await expect(a.getByTestId('calendar')).toContainText('Team');
  await a.keyboard.press('Escape');
  await expect(
    a.getByTestId('calendar-sidebar').getByTestId('calendar-layer').filter({ hasText: 'Team' }),
  ).toBeVisible();
});

for (const phone of [false, true]) {
  // @feature:calendars.add-ics
  test(`a calendar's colour is picked from a dropdown, not shown in full (xMbQkXoD, ${phone ? 'phone' : 'desktop'})`, async ({
    browser,
  }) => {
    const a = await (await browser.newContext({ hasTouch: phone })).newPage();
    await setUp(a, `e2e-calendars-colour-${phone}-${Date.now()}`, async (s) => {
      const source = { kind: 'ics' as const, url: calendarUrl };
      await createCalendar(s.engine, { name: 'Team', color: 'blue', source, order: 'a0' });
    });
    if (phone) {
      await a.setViewportSize({ width: 390, height: 800 });
      await phoneTool(a, 'settings');
    } else await account(a, 'Settings');
    await settingsTab(a, 'Calendars');
    const cal = a.getByTestId('calendar');
    await expect(cal).toContainText('Team');
    const bg = (l: Locator) => l.evaluate((el) => getComputedStyle(el).backgroundColor);
    const dot = cal.getByTestId('calendar-dot');
    const blue = await bg(dot);
    // The list is short; a calendar opens on a tap (Rv6Ratd8), its colour there.
    await cal.click();
    const picker = a.getByTestId('calendar-color');

    // Closed: the colour as a swatch and its name, no swatches in the row.
    await expect(picker).toHaveAccessibleName('Colour: Blue');
    await expect(a.getByRole('radiogroup', { name: 'Colour' })).toHaveCount(0);
    expect(await bg(picker.getByTestId('color-dropdown-swatch'))).toBe(blue);

    // Open: all the colours; one picked closes it, and it's the calendar's colour.
    await picker.click();
    const swatches = a.getByRole('radiogroup', { name: 'Colour' });
    await expect(swatches).toBeVisible();
    await expect(swatches.getByRole('radio', { name: 'Blue' })).toHaveAttribute(
      'aria-checked',
      'true',
    );
    await swatches.getByRole('radio', { name: 'Green' }).click();
    await expect(swatches).toHaveCount(0);
    await expect(picker).toHaveAccessibleName('Colour: Green');
    const green = await bg(picker.getByTestId('color-dropdown-swatch'));
    expect(green).not.toBe(blue);

    // Escape closes the picker only, Settings stay; a custom colour keeps it open for its hue.
    if (!phone) {
      await picker.click();
      await expect(swatches).toBeVisible();
      await a.keyboard.press('Escape');
      await expect(swatches).toHaveCount(0);
      await expect(picker).toBeVisible();
    }
    await picker.click();
    await swatches.getByRole('radio', { name: 'Custom colour' }).click();
    await expect(a.getByTestId('color-hue')).toBeVisible();
    await expect(picker).toHaveAccessibleName('Colour: Custom colour');
    await swatches.getByRole('radio', { name: 'Green' }).click();
    await expect(swatches).toHaveCount(0);

    // Back in the list: the calendar's mark in its new colour.
    if (phone) {
      const sheet = a.getByTestId('calendar-sheet');
      // Its name is the sheet's title; Done takes one just typed and closes (9Y3J7A58).
      await expect(sheet.getByRole('heading', { name: 'Team' })).toBeVisible();
      // Its first card's edge isn't cut off under it.
      expect(await clippedEdges(a, '[data-testid="calendar-sheet"]')).toEqual([]);
      await sheet.getByTestId('calendar-name').fill('Crew');
      await sheet.getByTestId('sheet-done').click();
      await expect(sheet).toHaveCount(0);
      await expect(cal).toContainText('Crew');
    } else await a.getByTestId('calendar-back').click();
    await expect(dot).toBeVisible();
    expect(await bg(dot)).toBe(green);

    // Adding one: the same dropdown.
    await a.getByRole('button', { name: 'Add calendar' }).click();
    await expect(a.getByTestId('calendar-new-color')).toBeVisible();
    await expect(a.getByRole('radiogroup', { name: 'Colour' })).toHaveCount(0);
    await a.getByTestId('calendar-new-color').click();
    await expect(a.getByRole('radiogroup', { name: 'Colour' })).toBeVisible();
  });
}

test('calendar: events the user declined show struck through, and go with Show declined off', async ({
  browser,
}) => {
  const a = await (await browser.newContext({ viewport: { width: 1400, height: 900 } })).newPage();
  const user = `e2e-cal-declined-${Date.now()}`;
  await setUp(a, user);
  await account(a, 'Settings');
  await settingsTab(a, 'Calendars');
  await a.getByRole('button', { name: 'Add calendar' }).click();
  await a
    .getByLabel('Calendar link (ICS)')
    .fill(calendarUrl.replace('team.ics', `invites.ics?me=${encodeURIComponent(emailOf(user))}`));
  await a.getByRole('button', { name: 'Add calendar' }).click();
  await expect(a.getByTestId('calendar')).toContainText('Invites');
  await a.keyboard.press('Escape');

  await a.getByTestId('tool-calendar').click();
  await a.keyboard.press('1');
  const page = a.getByTestId('calendar-page');
  const declined = page.getByTestId('calendar-day').getByText('Declined sync');
  const kept = page.getByTestId('calendar-day').getByText('Kept sync');
  await expect(kept).toBeVisible();
  await expect(declined).toBeVisible();
  await expect(
    declined.locator('xpath=ancestor::*[contains(@class,"line-through")][1]'),
  ).toHaveCount(1);
  await expect(kept.locator('xpath=ancestor::*[contains(@class,"line-through")][1]')).toHaveCount(
    0,
  );

  await page.getByTestId('calendar-view-button').click();
  await a.getByTestId('calendar-show-declined').click();
  await a.keyboard.press('Escape');
  await expect(declined).toHaveCount(0);
  await expect(kept).toBeVisible();
});

// @feature:calendar.events
test('an invitation: Proton Meet button, your answer, guests, links, attachment, Add to calendar; notifications reach the server (Rv6Ratd8)', async ({
  browser,
}) => {
  const a = await (await browser.newContext({ viewport: { width: 1400, height: 900 } })).newPage();
  const user = `e2e-cal-rich-${Date.now()}`;
  await setUp(a, user);
  await account(a, 'Settings');
  await settingsTab(a, 'Calendars');
  await a.getByRole('button', { name: 'Add calendar' }).click();
  await a
    .getByLabel('Calendar link (ICS)')
    .fill(calendarUrl.replace('team.ics', `rich.ics?me=${encodeURIComponent(emailOf(user))}`));
  await a.getByRole('button', { name: 'Add calendar' }).click();
  const row = a.getByTestId('calendar');
  await expect(row.getByTestId('calendar-status')).toContainText('Updated');

  // The calendar opens from the short list: notifications 10 minutes before (new ones start off).
  await row.click();
  await expect(a.getByTestId('calendar-notify')).toHaveText('Off');
  await a.getByTestId('calendar-notify').click();
  await a.getByTestId('calendar-notify-10').click();
  await expect(a.getByTestId('calendar-notify')).toContainText('10');
  await expect(a.getByTestId('calendar-notify-all-day')).toBeChecked();
  await a.getByTestId('calendar-back').click();
  await expect(row.getByTestId('calendar-status')).toContainText('10');

  // The server gets its time (and a token), never the event.
  const fireAt = await a.evaluate(() => {
    const d = new Date();
    return new Date(d.getFullYear(), d.getMonth(), d.getDate() + 1, 9, 50).toISOString();
  });
  const schedule = () =>
    a.evaluate(
      async () =>
        (
          (await (await fetch('/api/reminders')).json()) as {
            reminders: { fire_at: string; token: string }[];
          }
        ).reminders,
    );
  await expect
    .poll(async () => (await schedule()).map((r) => r.fire_at), { timeout: 15_000 })
    .toContain(fireAt);
  expect(JSON.stringify(await schedule())).not.toContain('Budget');
  await a.keyboard.press('Escape');

  // The card
  await a.getByTestId('view').filter({ hasText: 'Upcoming' }).click();
  await a.getByTestId('schedule-event').filter({ hasText: 'Budget sync' }).click();
  const details = a.getByTestId('event-details');
  await expect(details.getByTestId('event-answer')).toHaveText('You: maybe');
  await expect(details.getByRole('link', { name: 'Join Proton Meet' })).toHaveAttribute(
    'href',
    'https://meet.proton.me/join/id-abc#pwd-xyz',
  );
  // The join block went with the button; the agenda's link stays, clickable.
  await expect(details).toContainText('Agenda:');
  await expect(details).not.toContainText('Password');
  await expect(details).not.toContainText('~-~');
  await expect(
    details.getByRole('link', { name: 'https://docs.example.com/agenda' }),
  ).toHaveAttribute('href', 'https://docs.example.com/agenda');
  // Guests folded, the room not among them
  const guests = details.getByTestId('event-guests');
  await expect(guests).toContainText('Ann Lee (organizer) + 2 guests');
  await expect(guests).toContainText('1 yes · 1 no · 1 maybe');
  await expect(details.getByTestId('event-guest')).toHaveCount(0);
  await guests.click();
  await expect(details.getByTestId('event-guest')).toHaveText([
    /Ann Lee.*organizer · yes/,
    new RegExp(`${emailOf(user)}.*maybe`),
    /Bo.*no/,
  ]);
  await expect(details.getByTestId('event-attachment')).toHaveAttribute(
    'href',
    'https://files.example.com/plan.pdf',
  );
  await expect(details.getByTestId('event-attachment')).toHaveText('Plan.pdf');

  // Add to calendar: an .ics a calendar app imports, with the description but not the join block
  const download = a.waitForEvent('download');
  await details.getByTestId('event-add-to-calendar').click();
  const file = await download;
  expect(file.suggestedFilename()).toBe('Budget sync.ics');
  const text = (await import('node:fs')).readFileSync((await file.path())!, 'utf8');
  expect(text).toContain('SUMMARY:Budget sync');
  expect(text).toContain('URL:https://meet.proton.me/join/id-abc#pwd-xyz');
  expect(text).not.toContain('Password');

  // Notifications off: the server's schedule loses it.
  await a.keyboard.press('Escape');
  await account(a, 'Settings');
  await settingsTab(a, 'Calendars');
  await a.getByTestId('calendar').click();
  await a.getByTestId('calendar-notify').click();
  await a.getByTestId('calendar-notify-off').click();
  await expect
    .poll(async () => (await schedule()).map((r) => r.fire_at), { timeout: 15_000 })
    .not.toContain(fireAt);
});

for (const phone of [false, true]) {
  // @feature:calendars.manage
  test(`a calendar added in an app loads in the browser only once agreed to; Refresh fetches now (T4DvURTL, ${phone ? 'phone' : 'desktop'})`, async ({
    browser,
  }) => {
    const a = await (
      await browser.newContext(
        phone
          ? { hasTouch: true, isMobile: true, viewport: { width: 390, height: 844 } }
          : { viewport: { width: 1400, height: 900 } },
      )
    ).newPage();
    const key = `${phone ? 'p' : 'd'}${Date.now()}`;
    const url = calendarUrl.replace('team.ics', `counted-${key}.ics`);
    await setUp(a, `e2e-calendars-consent-${key}`, async (s) => {
      // As the Android or desktop app adds one: fetched there directly, not agreed to for browsers
      const source = { kind: 'ics' as const, url };
      await createCalendar(s.engine, {
        name: 'Team',
        color: 'blue',
        source,
        order: 'a0',
        viaServer: false,
      });
    });
    const fetched = () => counted.get(key) ?? 0;
    if (phone) await phoneTool(a, 'calendar');
    else await a.getByTestId('tool-calendar').click();
    await settled(a);
    // Listed, with what loading it here means, and not fetched
    const column = phone
      ? a.getByTestId('calendar-layers-sheet')
      : a.getByTestId('calendar-sidebar');
    if (phone) await a.getByTestId('calendar-layers-button').click();
    await expect(column.getByTestId('calendar-layer').filter({ hasText: 'Team' })).toBeVisible();
    const consent = column.getByTestId('calendar-consent');
    await expect(consent).toContainText(
      'In the browser, this calendar loads through the Ensydo server',
    );
    // Nothing to refresh yet
    await expect(column.getByTestId('calendar-refresh-all')).toHaveCount(0);
    expect(fetched()).toBe(0);

    // Agreed: fetched, its events show, and the question is gone (synced: once per calendar)
    await consent.getByRole('button', { name: 'Show in browser' }).click();
    await expect(consent).toHaveCount(0);
    await expect.poll(fetched).toBe(1);
    await expect(column.getByTestId('calendar-updated')).toContainText('Updated');

    // Refresh: fetched again now, not in an hour or two
    await column.getByTestId('calendar-refresh-all').click();
    await expect.poll(fetched).toBe(2);
    await expect(column.getByTestId('calendar-updated')).toContainText('Updated');
    if (phone) await a.keyboard.press('Escape');
    await expect(a.getByTestId('calendar-page')).toContainText('Design review');
  });
}

// @feature:calendars.manage
test('Settings › Calendars: a calendar not agreed to for the browser says so, and asks (T4DvURTL)', async ({
  browser,
}) => {
  const a = await (await browser.newContext()).newPage();
  const key = `s${Date.now()}`;
  const url = calendarUrl.replace('team.ics', `counted-${key}.ics`);
  await setUp(a, `e2e-calendars-consent-settings-${key}`, async (s) => {
    const source = { kind: 'ics' as const, url };
    await createCalendar(s.engine, {
      name: 'Team',
      color: 'blue',
      source,
      order: 'a0',
      viaServer: false,
    });
  });
  await account(a, 'Settings');
  await settingsTab(a, 'Calendars');
  const cal = a.getByTestId('calendar');
  await expect(cal.getByTestId('calendar-status')).toHaveText('Not shown in the browser');
  // Opened: the same question on top, and no refreshing it meanwhile
  await cal.getByRole('button', { name: /Team/ }).click();
  await expect(a.getByTestId('calendar-refresh')).toBeDisabled();
  await a.getByTestId('calendar-open').getByRole('button', { name: 'Show in browser' }).click();
  await expect(a.getByTestId('calendar-consent')).toHaveCount(0);
  await expect.poll(() => counted.get(key) ?? 0).toBe(1);
  await expect(a.getByTestId('calendar-refresh')).toBeEnabled();
});
