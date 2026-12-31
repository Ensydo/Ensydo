import { expect, type Page } from '@playwright/test';
import { createHabit } from '@ensydo/kernel';
import {
  test,
  setUp,
  localDay,
  saved,
  settled,
  syncNow,
  habitCards,
  clippedEdges,
  emailOf,
  invitationSent,
  routinesByList,
  todayAsBoard,
} from './helpers';

// The cards (faces, lines): Year, as before Table was the default
test.beforeEach(habitCards);
// Grouped by list (Only me, each list, Shared with people): these are about lists
test.beforeEach(routinesByList);

/**
 * Sharing a routine, made obvious (FuAHxeXh): a routine is shared by the list it's in, so its
 * details have a Share button (the faces of the people it's shared with, once it is), Share lists
 * the lists under their areas (NATTSBKu) and can make a new shared list for it, and shared routines
 * show their people on the Routines page (cards, the list's heading with Share) and in Today.
 * People come first in Share (KSGxtCti): ticking them gives the routine a list of its own, which
 * never shows as a list (2026-12-04): its routine is under Shared with people.
 */

const card = (page: Page, name: string) => page.getByTestId('habit').filter({ hasText: name });

// @feature:habits.share @feature:share.routines
test('share a routine: the Share button, faces on cards and lists, headings and Today', async ({
  browser,
}) => {
  test.slow(); // two users
  const stamp = Date.now();
  const ctxB = await browser.newContext();
  const bob = await ctxB.newPage();
  await setUp(bob, `e2e-rshare-bob-${stamp}`);
  const ctx = await browser.newContext({ viewport: { width: 1280, height: 800 } });
  const a = await ctx.newPage();
  await setUp(a, `e2e-rshare-ann-${stamp}`, async (s) => {
    // Errands comes first in the sidebar, but nobody else is in it. (Its task gives Today's board
    // a column.)
    await s.list('Errands', {
      tasks: [{ title: 'Post', start: { date: localDay(0), time: null } }],
    });
    const flat = await s.list('Flat');
    await s.share(flat, bob);
    const day = { order: 'a0', startDate: localDay(-3) };
    await createHabit(s.engine, { ...day, name: 'Water the plants' }, flat.id);
    await createHabit(s.engine, { ...day, order: 'a1', name: 'Stretch' });
    await createHabit(s.engine, { ...day, order: 'a2', name: 'Read' });
    s.open('/routines');
  });
  await syncNow(bob);
  await ctxB.close();

  // The Flat routine's card shows Bob; the user's own don't show anyone.
  await expect(card(a, 'Water the plants').getByTestId('shared-faces')).toHaveAttribute(
    'aria-label',
    /^Shared with e2e-rshare-bob-/,
  );
  await expect(card(a, 'Stretch').getByTestId('shared-faces')).toHaveCount(0);

  // Flat's heading on the page: its people and Share, which opens the list's Share dialog.
  const flatGroup = a.getByTestId('habits-list-group').filter({ hasText: 'Flat' });
  await expect(
    flatGroup.getByTestId('habits-list-share').getByTestId('shared-faces'),
  ).toBeVisible();
  await flatGroup.getByTestId('habits-list-share').click();
  const dialog = a.getByTestId('share-dialog');
  await expect(dialog).toContainText('Share “Flat”');
  await a.keyboard.press('Escape');
  await expect(dialog).toHaveCount(0);

  // A routine of the user's own: Share in its details, a person with a +.
  await card(a, 'Stretch').click();
  const detail = a.getByTestId('habit-detail');
  const share = detail.getByTestId('habit-share');
  await expect(share).toHaveAccessibleName('Share routine');
  await share.click();
  const sheet = a.getByTestId('habit-move');
  await expect(sheet).toContainText('Share “Stretch”');
  // With people or In a list, one or the other: a routine of the user's own opens on With people.
  await expect(sheet.getByTestId('habit-share-way-people')).toHaveAttribute('aria-checked', 'true');
  await expect(sheet.getByTestId('habit-move-place')).toHaveCount(0);
  await expect(sheet.getByTestId('habit-move-go')).toHaveText('Share');
  // In a list: none picked yet; the lists in the sidebar's order (under their areas' names once
  // there are several; an area itself is no place, NATTSBKu), Bob's faces on Flat. No Only me: it
  // isn't shared, so there's nothing to take it back from.
  await sheet.getByTestId('habit-share-way-list').click();
  await expect(sheet.getByTestId('habit-share-person')).toHaveCount(0);
  await expect(sheet.getByTestId('habit-move-place')).toContainText('Choose a list');
  await expect(sheet.getByTestId('habit-move-go')).toBeDisabled();
  await sheet.getByTestId('habit-move-place').click();
  const lists = a.getByTestId('habit-move-lists');
  await expect(lists.getByRole('menuitem')).toHaveText([/Errands/, /Flat/]);
  await expect(
    lists.getByRole('menuitem', { name: /Flat/ }).getByTestId('shared-faces'),
  ).toBeVisible();
  await lists.getByRole('menuitem', { name: /Flat/ }).click();
  await expect(sheet.getByTestId('habit-move-place')).toContainText('Flat');
  await expect(sheet.getByTestId('habit-move-go')).toHaveText('Move to Flat');
  // The move gives the routine a new id. Its details stay open and in place all along: they used
  // to close and slide back in, the page's column widening and narrowing with them (2026-12-04).
  await a.evaluate(() => {
    const w = window as unknown as { __detail: string[] };
    w.__detail = [];
    const at = () => {
      const r = document.querySelector('[data-testid="habit-detail"]')?.getBoundingClientRect();
      w.__detail.push(r ? `${Math.round(r.x)},${Math.round(r.width)}` : 'gone');
      if (w.__detail.length < 90) requestAnimationFrame(at);
    };
    requestAnimationFrame(at);
  });
  await sheet.getByTestId('habit-move-go').click();
  await expect(sheet).toHaveCount(0);
  await expect
    .poll(() => a.evaluate(() => (window as unknown as { __detail: string[] }).__detail.length))
    .toBe(90);
  const boxes = await a.evaluate(() => (window as unknown as { __detail: string[] }).__detail);
  expect(new Set(boxes), boxes.join(' ')).toEqual(new Set([boxes[0]]));
  expect(boxes[0]).not.toBe('gone');

  // Shared now: under Flat with Bob's face, and the details' Share shows him.
  await expect(flatGroup.getByTestId('habit').filter({ hasText: 'Stretch' })).toBeVisible();
  await expect(card(a, 'Stretch').getByTestId('shared-faces')).toBeVisible();
  await expect(a.getByTestId('habit-detail').getByTestId('habit-share')).toHaveAccessibleName(
    /^Shared with e2e-rshare-bob-/,
  );
  // Shared, its list picker offers Only me too (taking it back to the user alone).
  await a.getByTestId('habit-detail').getByTestId('habit-share').click();
  await sheet.getByTestId('habit-move-place').click();
  await expect(lists.getByRole('menuitem')).toHaveText([/Only me/, /Errands/, /Flat/]);
  await a.keyboard.press('Escape');
  await expect(lists).toHaveCount(0);
  await a.keyboard.press('Escape');
  await expect(sheet).toHaveCount(0);

  // Someone new…: their address in place (already known: just ticked). No list in the sidebar:
  // the routine goes under Shared with people.
  await card(a, 'Read').click();
  await a.getByTestId('habit-detail').getByTestId('habit-share').click();
  await sheet.getByTestId('habit-share-someone-new').click();
  await sheet.getByTestId('habit-share-new-email').fill(emailOf(`e2e-rshare-bob-${stamp}`));
  await sheet.getByTestId('habit-share-new-add').click();
  await expect(
    sheet.getByTestId('habit-share-person').filter({ hasText: `e2e-rshare-bob-${stamp}` }),
  ).toHaveAttribute('aria-checked', 'true');
  await sheet.getByTestId('habit-move-go').click();
  await expect(sheet).toHaveCount(0);
  await expect(
    a.getByTestId('habits-group-people').getByTestId('habit').filter({ hasText: 'Read' }),
  ).toBeVisible();
  await expect(a.getByTestId('habits-list-heading').filter({ hasText: 'Read' })).toHaveCount(0);

  // Today as a board: a shared routine's row has its people after its list's name; the user's own
  // none.
  await saved(a);
  await a.goto('/today');
  await todayAsBoard(a);
  const today = a.getByTestId('today-habits');
  const row = (name: string) => today.getByTestId('list-habit').filter({ hasText: name });
  await expect(
    row('Water the plants').getByTestId('list-habit-list').getByTestId('shared-faces'),
  ).toBeVisible();
  // In a list of its own: no list's name, only its people once they've joined (2026-12-04)
  await expect(row('Read')).toBeVisible();
  await expect(row('Read').getByTestId('list-habit-list')).not.toContainText('Read');
  await ctx.close();
});

// @feature:habits.move @feature:habits.share
test('drag a routine into another list: at once when nobody else sees it, else Share asks first (NATTSBKu)', async ({
  browser,
}) => {
  test.slow(); // two users
  const stamp = Date.now();
  const ctxB = await browser.newContext();
  const bob = await ctxB.newPage();
  await setUp(bob, `e2e-rdrag-bob-${stamp}`);
  const ctx = await browser.newContext({ viewport: { width: 1280, height: 800 } });
  const a = await ctx.newPage();
  await setUp(a, `e2e-rdrag-ann-${stamp}`, async (s) => {
    const errands = await s.list('Errands');
    const flat = await s.list('Flat');
    await s.share(flat, bob);
    const day = { order: 'a0', startDate: localDay(-3) };
    await createHabit(s.engine, { ...day, name: 'Water the plants' }, flat.id);
    await createHabit(s.engine, { ...day, name: 'Sweep' }, errands.id);
    await createHabit(s.engine, { ...day, name: 'Stretch' });
    s.open('/routines');
  });
  await syncNow(bob);
  await ctxB.close();

  const group = (name: string) => a.getByTestId('habits-list-group').filter({ hasText: name });
  const inGroup = (list: string, name: string) =>
    group(list).getByTestId('habit').filter({ hasText: name });
  const sheet = a.getByTestId('habit-move');
  /** Onto the list's heading where it is now (it moves up as the routine leaves a group above) */
  const toHeading = async (list: string) => {
    const to = (await group(list).getByTestId('habits-list-heading').boundingBox())!;
    await a.mouse.move(to.x + 40, to.y + to.height / 2, { steps: 6 });
  };
  /** Dragged onto a list's heading, held there until it shows in that list */
  const dragOnto = async (name: string, list: string) => {
    await settled(a);
    const from = (await card(a, name).boundingBox())!;
    await a.mouse.move(from.x + 20, from.y + 14);
    await a.mouse.down();
    await expect(async () => {
      await toHeading(list);
      await expect(inGroup(list, name)).toHaveCount(1, { timeout: 500 });
    }).toPass();
    await a.mouse.up();
  };

  // Out of the user's own into Errands, which nobody else is in: moved at once, nothing asked.
  await expect(card(a, 'Stretch')).toBeVisible();
  const before = (await card(a, 'Stretch').getAttribute('data-habit-id'))!;
  await dragOnto('Stretch', 'Errands');
  // Moved: a new routine there and the old one gone, two writes. Until both are in, the page shows
  // the dropped card, then both or the old one alone, each a card of its own: one measured for the
  // next drag was gone by then (its box null, krpJRd81).
  await expect(a.locator(`[data-habit-id="${before}"]`)).toHaveCount(0);
  await expect(card(a, 'Stretch')).toHaveCount(1);
  await expect(inGroup('Errands', 'Stretch')).toBeVisible();
  await expect(sheet).toHaveCount(0);

  // On into Flat, shared with Bob: Share asks first, Flat picked, saying Bob will see it.
  await dragOnto('Stretch', 'Flat');
  await expect(sheet).toBeVisible();
  // Not moved while it asks: still in Errands.
  await expect(inGroup('Errands', 'Stretch')).toBeVisible();
  await expect(sheet.getByTestId('habit-move-place')).toContainText('Flat');
  await expect(sheet).toContainText(/e2e-rdrag-bob-.* will see it/);
  // Closed without moving: it stays in Errands.
  await a.keyboard.press('Escape');
  await expect(sheet).toHaveCount(0);
  await expect(inGroup('Errands', 'Stretch')).toBeVisible();

  // Again, and shared this time.
  await dragOnto('Stretch', 'Flat');
  await expect(sheet.getByTestId('habit-move-go')).toHaveText('Move to Flat');
  await sheet.getByTestId('habit-move-go').click();
  await expect(sheet).toHaveCount(0);
  await expect(inGroup('Flat', 'Stretch')).toBeVisible();
  await expect(inGroup('Errands', 'Stretch')).toHaveCount(0);
  await expect(card(a, 'Stretch').getByTestId('shared-faces')).toBeVisible();

  // Errands' only routine dragged over Flat: Errands keeps its heading while the drag lasts, so
  // it can go back there (and does, nothing asked).
  await settled(a);
  const from = (await card(a, 'Sweep').boundingBox())!;
  await a.mouse.move(from.x + 20, from.y + 14);
  await a.mouse.down();
  await expect(async () => {
    await toHeading('Flat');
    await expect(inGroup('Flat', 'Sweep')).toHaveCount(1, { timeout: 500 });
  }).toPass();
  await expect(group('Errands').getByTestId('habits-list-heading')).toBeVisible();
  await expect(async () => {
    await toHeading('Errands');
    await expect(inGroup('Errands', 'Sweep')).toHaveCount(1, { timeout: 500 });
  }).toPass();
  await a.mouse.up();
  await settled(a);
  await expect(sheet).toHaveCount(0);
  await expect(inGroup('Errands', 'Sweep')).toBeVisible();
  await expect(inGroup('Flat', 'Sweep')).toHaveCount(0);
  await ctx.close();
});

// @feature:habits.move
test('phones: Share with many lists keeps Move in reach, the lists scroll (NATTSBKu)', async ({
  browser,
}) => {
  const ctx = await browser.newContext({
    hasTouch: true,
    isMobile: true,
    viewport: { width: 412, height: 915 },
  });
  const a = await ctx.newPage();
  await setUp(a, `e2e-rshare-many-${Date.now()}`, async (s) => {
    for (let i = 1; i <= 16; i++) await s.list(`List ${i}`);
    await createHabit(s.engine, { order: 'a0', startDate: localDay(-3), name: 'Stretch' });
    s.open('/routines');
  });
  await card(a, 'Stretch').getByTestId('habit-name').click();
  await a.getByTestId('habit-sheet').getByRole('button', { name: 'Routine menu' }).click();
  await a.getByTestId('habit-move-open').click();
  const sheet = a.getByTestId('habit-move');
  await expect(sheet).toBeVisible();
  await settled(a);
  // The last list is picked by scrolling to it; Move is on the screen all along.
  const go = sheet.getByTestId('habit-move-go');
  await expect(go).toBeInViewport({ ratio: 1 });
  await sheet.getByTestId('habit-share-way-list').click();
  await sheet.getByTestId('habit-move-place').click();
  const last = a.getByTestId('habit-move-lists').getByRole('menuitem', { name: /List 16/ });
  await last.scrollIntoViewIfNeeded();
  await last.click();
  await expect(sheet.getByTestId('habit-move-place')).toContainText('List 16');
  await expect(go).toBeInViewport({ ratio: 1 });
  expect(await clippedEdges(a, '[data-testid=habit-move]')).toEqual([]);
  await go.click();
  await expect(sheet).toHaveCount(0);
  await expect(
    a.getByTestId('habits-list-group').filter({ hasText: 'List 16' }).getByTestId('habit'),
  ).toHaveText([/Stretch/]);
  await ctx.close();
});

// @feature:habits.share @feature:share.routines
test('share a routine with people: its own list, all of a list instead, only some of it (KSGxtCti)', async ({
  browser,
}) => {
  test.slow(); // three users
  const stamp = Date.now();
  const bobCtx = await browser.newContext();
  const bob = await bobCtx.newPage();
  const bobName = `e2e-rpeople-bob-${stamp}`;
  await setUp(bob, bobName);
  const catCtx = await browser.newContext();
  const cat = await catCtx.newPage();
  const catName = `e2e-rpeople-cat-${stamp}`;
  await setUp(cat, catName);
  const ctx = await browser.newContext({ viewport: { width: 1280, height: 800 } });
  const a = await ctx.newPage();
  await setUp(a, `e2e-rpeople-ann-${stamp}`, async (s) => {
    const flat = await s.list('Flat');
    await s.share(flat, bob);
    const gym = await s.list('Gym');
    await s.share(gym, cat);
    const day = { order: 'a0', startDate: localDay(-3) };
    await createHabit(s.engine, { ...day, name: 'Water the plants' }, flat.id);
    await createHabit(s.engine, { ...day, order: 'a1', name: 'Sweep' }, flat.id);
    await createHabit(s.engine, { ...day, order: 'a2', name: 'Stretch' });
    s.open('/routines');
  });
  await syncNow(bob);
  await syncNow(cat);
  await bobCtx.close();
  await catCtx.close();

  const group = (name: string) =>
    a.getByTestId('habits-list-group').filter({
      has: a.getByTestId('habits-list-heading').filter({ hasText: name }),
    });
  const sheet = a.getByTestId('habit-move');
  const person = (name: string) =>
    sheet.getByTestId('habit-share-person').filter({ hasText: name });
  const go = sheet.getByTestId('habit-move-go');
  const dialog = a.getByTestId('share-dialog');
  const shareOf = async (name: string) => {
    // Its details, unless they're open already (a click on its card would close them)
    const title = a.getByTestId('habit-detail').getByTestId('habit-title');
    if (!(await title.filter({ hasText: name }).count())) await card(a, name).click();
    await expect(title).toHaveText(name);
    await a.getByTestId('habit-detail').getByTestId('habit-share').click();
    await expect(sheet).toBeVisible();
  };
  let sent = Promise.resolve<unknown>(undefined);
  /** Share's invitations went out (they go after the sheet has closed) */
  const invited = async (who: string, list: string) => {
    await sent;
    await expect(a.getByText(new RegExp(`Invited ${who}.* to “${list}”`)).first()).toBeVisible();
  };
  /** Under Shared with people: in a list of its own, which isn't a list in the sidebar */
  const withPeople = (name: string) =>
    a.getByTestId('habits-group-people').getByTestId('habit').filter({ hasText: name });
  /** Its Share has these people ticked */
  const ticked = async (name: string, names: string[]) => {
    await shareOf(name);
    for (const n of names) await expect(person(n)).toHaveAttribute('aria-checked', 'true');
    await a.keyboard.press('Escape');
    await expect(sheet).toHaveCount(0);
  };
  /** The people a list's Share dialog lists (members and invitations) */
  const listShows = async (list: string, names: RegExp[]) => {
    await group(list).getByTestId('habits-list-share').click();
    for (const n of names) await expect(dialog).toContainText(n);
    await a.keyboard.press('Escape');
    await expect(dialog).toHaveCount(0);
  };

  // A routine of the user's own: everyone they share a list with, nobody ticked.
  await shareOf('Stretch');
  await expect(sheet.getByTestId('habit-share-person')).toHaveText([
    new RegExp(bobName),
    new RegExp(catName),
  ]);
  await expect(person(bobName)).toHaveAttribute('aria-checked', 'false');
  await expect(go).toBeDisabled();
  // Bob ticked: he'll see it, in a list of its own.
  await person(bobName).click();
  await expect(sheet.getByTestId('habit-share-note')).toContainText(`${bobName}`);
  await expect(go).toHaveText(new RegExp(`Share with ${bobName}`));
  sent = invitationSent(a);
  await go.click();
  await expect(sheet).toHaveCount(0);
  await expect(withPeople('Stretch')).toBeVisible();
  await expect(group('Stretch')).toHaveCount(0);
  await invited(bobName, 'Stretch');

  // In Flat with Bob, Cat ticked too: it would move out into its own list, or Cat joins all of
  // Flat instead.
  await shareOf('Water the plants');
  // In one of the user's lists: it opens on In a list, Flat picked.
  await expect(sheet.getByTestId('habit-share-way-list')).toHaveAttribute('aria-checked', 'true');
  await expect(sheet.getByTestId('habit-move-place')).toContainText('Flat');
  await sheet.getByTestId('habit-share-way-people').click();
  await expect(person(bobName)).toHaveAttribute('aria-checked', 'true');
  await expect(person(bobName)).toContainText('· Flat');
  await person(catName).click();
  await expect(sheet.getByTestId('habit-share-note')).toContainText(`${catName} isn't in Flat.`);
  await expect(go).toHaveText('Share with 2 people');
  const widen = sheet.getByTestId('habit-share-widen');
  await expect(widen).toHaveText(`Add ${catName} to all of Flat instead`);
  sent = invitationSent(a);
  await widen.click();
  await expect(sheet).toHaveCount(0);
  await expect(
    group('Flat').getByTestId('habit').filter({ hasText: 'Water the plants' }),
  ).toBeVisible();
  await invited(catName, 'Flat');
  await listShows('Flat', [new RegExp(bobName), new RegExp(catName)]);

  // Sweep, also in Flat: Cat (invited, not joined yet) counts as Flat's too. Bob taken off: it
  // moves into its own list with Cat, and says Bob won't see it.
  await shareOf('Sweep');
  await sheet.getByTestId('habit-share-way-people').click();
  await expect(person(catName)).toHaveAttribute('aria-checked', 'true');
  await person(bobName).click();
  await expect(sheet.getByTestId('habit-share-note')).toContainText(
    `${bobName} won't see “Sweep” any more.`,
  );
  await expect(sheet.getByTestId('habit-share-widen')).toHaveCount(0);
  sent = invitationSent(a);
  await go.click();
  await expect(sheet).toHaveCount(0);
  await expect(withPeople('Sweep')).toBeVisible();
  await expect(group('Flat').getByTestId('habit').filter({ hasText: 'Sweep' })).toHaveCount(0);
  await invited(catName, 'Sweep');
  await ticked('Sweep', [catName]);

  // Stretch's own list: ticking Cat too changes its people; no second list.
  await shareOf('Stretch');
  await expect(person(bobName)).toHaveAttribute('aria-checked', 'true');
  await person(catName).click();
  sent = invitationSent(a);
  await go.click();
  await expect(sheet).toHaveCount(0);
  await expect(withPeople('Stretch')).toHaveCount(1);
  await invited(catName, 'Stretch');
  await ticked('Stretch', [bobName, catName]);
  await ctx.close();
});

// @feature:share.routines
test('the routine shared with you: its invitation, no list in your sidebar, Leave routine; its list never in the trash', async ({
  browser,
}) => {
  test.slow(); // two users
  const stamp = Date.now();
  const bobCtx = await browser.newContext({ viewport: { width: 1280, height: 800 } });
  const bob = await bobCtx.newPage();
  const bobName = `e2e-rinvitee-bob-${stamp}`;
  await setUp(bob, bobName);
  const ctx = await browser.newContext({ viewport: { width: 1280, height: 800 } });
  const a = await ctx.newPage();
  const annName = `e2e-rinvitee-ann-${stamp}`;
  await setUp(a, annName, async (s) => {
    const flat = await s.list('Flat');
    await s.share(flat, bob);
    const day = { order: 'a0', startDate: localDay(-3) };
    await createHabit(s.engine, { ...day, name: 'Stretch' });
    await createHabit(s.engine, { ...day, order: 'a1', name: 'Read' });
    s.open('/routines');
  });
  await syncNow(bob);
  await expect(bob.getByTestId('list').filter({ hasText: 'Flat' })).toBeVisible();

  // Ann shares both with Bob: each in a list of its own.
  const sheet = a.getByTestId('habit-move');
  const detail = a.getByTestId('habit-detail');
  for (const name of ['Stretch', 'Read']) {
    await card(a, name).click();
    await expect(detail.getByTestId('habit-title')).toHaveText(name);
    await detail.getByTestId('habit-share').click();
    await sheet.getByTestId('habit-share-person').filter({ hasText: bobName }).click();
    const sent = invitationSent(a);
    await sheet.getByTestId('habit-move-go').click();
    await expect(sheet).toHaveCount(0);
    await sent;
    await expect(
      a.getByText(new RegExp(`Invited ${bobName}.* to “${name}”`)).first(),
    ).toBeVisible();
  }
  await saved(a);

  // Bob: invited to the routine, not to a list; once in, no list in his sidebar for it.
  const invitation = (name: string) => bob.getByTestId('invitation').filter({ hasText: name });
  await expect(async () => {
    await syncNow(bob);
    await expect(invitation('Read')).toBeVisible({ timeout: 1000 });
  }).toPass({ timeout: 20_000 });
  for (const name of ['Stretch', 'Read']) {
    await expect(invitation(name)).toContainText(
      `${emailOf(annName)} shared the routine “${name}”`,
    );
    await invitation(name).getByRole('button', { name: 'Accept' }).click();
    await expect(invitation(name)).toHaveCount(0);
  }
  await syncNow(bob);
  await bob.goto('/routines');
  await expect(card(bob, 'Read')).toBeVisible();
  await expect(card(bob, 'Stretch')).toBeVisible();
  for (const name of ['Stretch', 'Read'])
    await expect(bob.getByTestId('list').filter({ hasText: name })).toHaveCount(0);

  // Leave routine: asked first, then Read is gone from his Routines page.
  await card(bob, 'Read').click();
  const bobDetail = bob.getByTestId('habit-detail');
  await expect(bobDetail.getByTestId('habit-title')).toHaveText('Read');
  await bobDetail.getByRole('button', { name: 'Routine menu' }).click();
  await bob.getByTestId('habit-leave-routine').click();
  await bob.getByTestId('leave-list-dialog').getByTestId('leave-list-confirm').click();
  await expect(card(bob, 'Read')).toHaveCount(0, { timeout: 15_000 });
  // Still on his Routines page (it was no list to him, so there's nothing to go back from)
  await expect(bob).toHaveURL(/\/routines/);
  await expect(card(bob, 'Stretch')).toBeVisible();
  await bobCtx.close();

  // Ann takes Stretch back to herself (Bob's still in it, so Only me is offered): its emptied
  // list goes to the trash with the move, but it's no list to her, so the trash doesn't show it.
  await card(a, 'Stretch').click();
  await expect(detail.getByTestId('habit-title')).toHaveText('Stretch');
  await detail.getByTestId('habit-share').click();
  await sheet.getByTestId('habit-share-way-list').click();
  await sheet.getByTestId('habit-move-place').click();
  await a.getByTestId('habit-move-me').click();
  await sheet.getByTestId('habit-move-go').click();
  await expect(sheet).toHaveCount(0);
  await expect(
    a.getByTestId('habits-group-people').getByTestId('habit').filter({ hasText: 'Stretch' }),
  ).toHaveCount(0);
  await expect(card(a, 'Stretch')).toBeVisible();
  await saved(a);
  await a.goto('/trash');
  await expect(a.getByText('The trash is empty.')).toBeVisible();
  await ctx.close();
});

// @feature:habits.share @feature:share.routines
test("a routine's Share: someone invited stays when another is ticked before the server tells of them (FKJsVtod)", async ({
  browser,
}) => {
  test.slow(); // three users
  const stamp = Date.now();
  const bobCtx = await browser.newContext();
  const bob = await bobCtx.newPage();
  const bobName = `e2e-rlate-bob-${stamp}`;
  await setUp(bob, bobName);
  const catCtx = await browser.newContext();
  const cat = await catCtx.newPage();
  const catName = `e2e-rlate-cat-${stamp}`;
  await setUp(cat, catName);
  const ctx = await browser.newContext({ viewport: { width: 1280, height: 800 } });
  const a = await ctx.newPage();
  await setUp(a, `e2e-rlate-ann-${stamp}`, async (s) => {
    const flat = await s.list('Flat');
    await s.share(flat, bob, { accept: false });
    const gym = await s.list('Gym');
    await s.share(gym, cat);
    await createHabit(s.engine, { order: 'a0', startDate: localDay(-3), name: 'Sweep' }, flat.id);
    s.open('/routines');
  });
  await syncNow(cat);
  await catCtx.close();

  // The server's answer who's invited comes only after the first tick.
  let answer = () => {};
  const ticked = new Promise<void>((done) => (answer = done));
  await a.route(/\/api\/spaces\/[^/]+\/members$/, async (route) => {
    if (route.request().method() === 'GET') await ticked;
    await route.continue();
  });
  await card(a, 'Sweep').click();
  await a.getByTestId('habit-detail').getByTestId('habit-share').click();
  const sheet = a.getByTestId('habit-move');
  await sheet.getByTestId('habit-share-way-people').click();
  const person = (name: string) =>
    sheet.getByTestId('habit-share-person').filter({ hasText: name });
  await person(catName).click();
  await expect(person(catName)).toHaveAttribute('aria-checked', 'true');
  await expect(person(bobName)).toHaveCount(0);
  answer();
  await expect(person(bobName)).toHaveAttribute('aria-checked', 'true');
  await expect(person(catName)).toHaveAttribute('aria-checked', 'true');
  await expect(sheet.getByTestId('habit-share-note')).not.toContainText("won't see");
  await expect(sheet.getByTestId('habit-move-go')).toHaveText('Share with 2 people');
  await ctx.close();
});

// @feature:habits.share @feature:habits.watch
test("a routine's Share opened again shows the role just given to someone invited (FKJsVtod)", async ({
  browser,
}) => {
  test.slow(); // two users
  const stamp = Date.now();
  const bobCtx = await browser.newContext();
  const bob = await bobCtx.newPage();
  const bobName = `e2e-rrole-bob-${stamp}`;
  await setUp(bob, bobName);
  const ctx = await browser.newContext({ viewport: { width: 1280, height: 800 } });
  const a = await ctx.newPage();
  await setUp(a, `e2e-rrole-ann-${stamp}`, async (s) => {
    // Bob is someone Ann shares a list with, so Share offers them.
    await s.share(await s.list('Flat'), bob);
    await createHabit(s.engine, { order: 'a0', startDate: localDay(-3), name: 'Sweep' });
    s.open('/routines');
  });
  await card(a, 'Sweep').click();
  const share = a.getByTestId('habit-detail').getByTestId('habit-share');
  const sheet = a.getByTestId('habit-move');
  await share.click();
  await sheet.getByTestId('habit-share-person').filter({ hasText: bobName }).click();
  const sent = invitationSent(a);
  await sheet.getByTestId('habit-move-go').click();
  await expect(sheet).toHaveCount(0);
  await sent;
  await saved(a);
  await syncNow(a);

  // Invited to do it too, not joined yet: from now on Bob only watches.
  const role = sheet.getByTestId('habit-share-role').filter({ hasText: bobName });
  await share.click();
  await expect(role.getByTestId('habit-share-does')).toHaveAttribute('aria-checked', 'true');
  await role.getByTestId('habit-share-watches').click();
  const changed = a.waitForResponse(
    (r) => /\/api\/spaces\/[^/]+\/members/.test(r.url()) && r.request().method() !== 'GET',
  );
  await sheet.getByTestId('habit-move-go').click();
  expect((await changed).ok()).toBe(true);
  await expect(sheet).toHaveCount(0);

  const answered = a.waitForResponse(
    (r) => /\/api\/spaces\/[^/]+\/members$/.test(r.url()) && r.request().method() === 'GET',
  );
  await share.click();
  await answered;
  await expect(role.getByTestId('habit-share-watches')).toHaveAttribute('aria-checked', 'true');
  await expect(sheet.getByTestId('habit-move-go')).toBeDisabled();
  await ctx.close();
  await bobCtx.close();
});
