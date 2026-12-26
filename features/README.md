# Feature parity

Ensydo's apps should do the same things: the web app, the native Android app and later iOS. [`manifest.ts`](manifest.ts) is the inventory they're measured against: every user-visible feature with a stable id, one line on what a user can do, and its status in each app.

## The manifest

```ts
{ id: 'reminders.snooze', title: 'Snooze a reminder from its notification', web: 'done', android: 'gap:AOu9VEaB' },
```

- **id**: `area.thing`, lowercase (`tasks.complete`, `settings.theme`). It's stable: tests and the other apps refer to it, so don't rename one lightly (rename its tags with it).
- **title**: one line, what a user can do or see. Not how it's built, not how it looks.
- **status per app**, required for `web` and `android` (the native app; the Capacitor app it replaced isn't tracked), `ios` (a first version) only where it has the feature:
  - `done`: the app has it.
  - `partial:<task>`: it has some of it; the task (its 8-character id from https://app.ensydo.com/t/…) finishes it.
  - `gap:<task>`: it doesn't have it; the task builds it there. Every gap has a task.
  - `n/a:<why>`: it doesn't belong in that app (e.g. the browser extension's handoff on Android).
- Sorted by id. `APPS` at its top says where each app's UI code and UI tests live (move the native app's paths there if it moves).

The first version was inventoried from the web app (its screens, settings, menus and e2e specs), so its features are `done` on the web, and the native app's are gaps linked to the task that builds them: the daily-driver features (Today, Upcoming, lists, the task card, quick add, search, reminders, sync) YAFjltcK, the notes editor (rich text, diagrams) AhwwSInz, drawings Dm6amjU1, account, sharing and attachment flows m6z6i52m, everything else the epic AOu9VEaB.

`pnpm --filter @ensydo/release test` checks the manifest (ids, statuses, order) and that every `@feature:` tag in a test names a feature in it.

## Tests name the features they cover

A UI test names each feature whose main path it exercises (what a user does, not only how it looks) in a comment line right above it:

```ts
// @feature:reminders.snooze @feature:reminders.set
test('snoozes a reminder', async ({ page }) => { … });
```

An Android UI test carries the same line (`// @feature:reminders.snooze` above the `@Test`). The scan reads the text of the test files under the paths in `APPS`, so the tag is per file in the matrix; the line above the test says which test it is.

Why a comment and not Playwright's `{ tag }`: a details argument makes Prettier re-wrap every test whose first line no longer fits, re-indenting its whole body (tagging the suite that way touched 30,000 lines), which conflicts with every branch editing the same specs. A comment line adds one line. To run a feature's specs: `grep -l @feature:<id> apps/web/e2e/*.spec.ts`.

`node packages/release/src/cli.ts features matrix` prints the matrix (feature × app, with the tests tagged for each) and the counts: done, partial, gap, n/a, features without a tagged test, UI tests without a tag. CI writes it into every run's summary (`check` job, step Feature parity).

## The pull-request check

`node packages/release/src/cli.ts features check <base> <head>` runs on every pull request and merge group (same step). It warns when:

- a `feat` commit changes one app's UI (`APPS[app].ui`: for the web, `apps/web/src` and its messages) and not the other's, and the manifest is untouched: a new or changed user-visible feature nobody recorded for the other app. Build it there too, or add or update its manifest entry (the other app `gap:<task>`) and tag its tests.
- the tests of a tagged feature changed on one app (a line of a test tagged with it, or the tag itself) while the other app has it `done` and this change leaves it alone: make the same change there, or set its status there to `partial:<task>`.

The first stays quiet when every tagged test the change touched is of a feature the other app has as `gap` or `partial` (its task carries the change over). Any change to the manifest also counts as recording it; reviewers check that it's the right entry.

- a test names an id the manifest doesn't have, or the manifest is invalid.

It notes new UI tests without a tag.

**False positives**: when the change isn't user-visible, or belongs on one app by nature, add a trailer to one of its commits:

```
Parity: only the web's keyboard focus ring, Android has none
```

The trailer goes in the message's last paragraph. The check prints the reason and drops those two warnings (not the ones about an invalid manifest or unknown ids). In the merge queue, a group's commits are checked together, so one trailer covers the group.

**Informational for now**: it never fails the run. It becomes blocking (`features check … --strict` in ci.yml) once the manifest is complete, i.e. its inventory was reviewed and every web e2e spec that covers a feature is tagged.

## The Capacitor app

The native app has replaced it as `com.ensydo.app` ([the switch](../docs/native-switch.md); [why with gaps left](../docs/decisions/the-switch-to-the-native-android-app-doesn-t-wait-for-every-gap.md)). Its code (`apps/android/android`) stays for the way back; new features aren't built there.

## Kernel writes (DR-2)

Every change a user can make is a core Event ([decision](../docs/decisions/2026-12-21-every-user-change-is-a-core-event.md)). `KERNEL_WRITES` at the end of the manifest lists every kernel function the web, the extension and the CLI call that writes, and how it's accounted for: `core` (the core Events it does the same as), `webOnly` or `bookkeeping` (with why), or `pending` (a direct call from before, with the task that moves it and its feature). `node packages/release/src/kernel-writes.ts` (in `pnpm check`) fails on a write with no entry, on an entry nothing calls, and when the count of pending ones isn't its pin, which only goes down.
