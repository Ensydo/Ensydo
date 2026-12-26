# Google Play: the pictures

The listing's graphics for `com.ensydo.app`, all generated, so they can be redone with one command
when the app or the icon changes. The texts are in `listing.md`.

## What Play asks for (Play Console help)

| Picture             | Play's rules                                                                                                           | Ours                                           |
| ------------------- | ---------------------------------------------------------------------------------------------------------------------- | ---------------------------------------------- |
| App icon            | 512×512 PNG, 32-bit with alpha, ≤ 1 MB, full-bleed square (Play rounds it)                                             | `icon-512.png`, committed (`pnpm assets`)      |
| Feature graphic     | 1024×500 JPEG or 24-bit PNG, no alpha; edges may be covered or cropped                                                 | `feature-<lang>.jpg`, the lockup in the middle |
| Phone screenshots   | 2–8, each side 320–3840 px, long side ≤ 2× the short one                                                               | six, 1080×1920 (9:16)                          |
| Wear OS screenshots | 1:1, ≥ 384 px; only the app's UI: no frame, no caption, no transparency or round mask; a tile shot recommended (WO-G5) | five, 908×908, the emulator's whole screen     |
| Tablet              | optional                                                                                                               | not yet (a new size in `pictures.ts`)          |

## The plan

The icon is the launcher icon: the cube on its white tile (`apps/web/static/icons/icon.svg`, as the legacy
launcher icons), written by `pnpm assets` (`assets/targets.ts`).

Each screenshot is the native app on an emulated phone (1080×2400, its own status bar in the
system's demo mode), in a drawn phone, with a short caption above it, large enough to read at
Play's thumbnail size. English and German (du-form, like the app). The data is the site's demo
account (`apps/web/e2e-marketing/demo.ts`, made-up tasks, a fixed day: Tuesday 10 Nov, 9:41).

| #   | Screen                                                        | Caption (en)            | Caption (de)               |
| --- | ------------------------------------------------------------- | ----------------------- | -------------------------- |
| 1   | Today: routines, Inbox, Home, the move                        | Plan your day           | Plane deinen Tag           |
| 2   | Quick add (the sheet) with `Call Anna tomorrow 9am #family`   | Type it, it’s scheduled | Eintippen, schon geplant   |
| 3   | The calendar                                                  | Your week at a glance   | Deine Woche im Blick       |
| 4   | "Pack the kitchen" open full screen: note, checklist, comment | Notes and checklists    | Notizen und Checklisten    |
| 5   | Routines                                                      | Build good routines     | Routinen aufbauen          |
| 6   | The moving list (sections, dates, tags), dark theme           | End-to-end encrypted    | Ende-zu-Ende verschlüsselt |

The feature graphic: the icon, "Ensydo" and the site's headline ("The private task manager." /
"Der private Aufgabenplaner.") in the middle, two phones (Today, the calendar) cut off at the
edges, where Play may cover them.

The background is the brand gradient with white captions (the dark theme's deeper pair of brand colours, so the captions read).

## Making them

From `apps/android`, on a pushed branch (the screens come from the app that branch builds):

```sh
pnpm pictures --shots            # takes the screens (~20 minutes), then frames them
pnpm pictures --from <folder>    # takes them from an inspection already unpacked there
pnpm pictures                    # frames the screens already in store/pictures/screens/ (seconds)
```

`--shots` runs the native app's inspection on GitHub (`native/inspect/run --script play-pictures`,
[its README](../native/inspect/README.md); it needs `gh`): an emulator signs in to a fresh demo
account on a throwaway server (`account demo en|de`) and walks through the scenes. Everything lands
in `store/pictures/` (not committed, and nothing uploads it):

- `<lang>/<n>-<scene>.png`: the screenshots, in the listing's order
- `feature-<lang>.jpg`: the feature graphic
- `index.html`: all of them, and how a phone shows the listing (open it in a browser)

## Wear OS (cr66aKDC)

The real watch app (its debug build) on a round Wear OS emulator, fed the watch demo view
(`android/wear/dev/demo-view.<lang>.json`: the demo account's Today and the next three days)
through `TestHooks`, at the demo's moment (Tue 10 Nov, 9:41) where the image allows `adb root`.
Play's rules for Wear OS screenshots (Wear OS app quality WO-G5): square,
only the app's interface, no device frame, no extra text, no transparent background or round
mask. So they are the emulator's whole square screen as it is: black outside the round display,
which is the app's own black background. No captions; the listing's text says the rest.

| #   | Scene      | What                                                         |
| --- | ---------- | ------------------------------------------------------------ |
| 1   | `today`    | Today: an overdue task, times, the + and the page dots       |
| 2   | `add`      | A new task from the +: "Added to Inbox" (debug `test_added`) |
| 3   | `upcoming` | Upcoming, a swipe away, by day                               |
| 4   | `tick`     | A task ticked off (the moment before the row goes)           |
| 5   | `tile`     | The tile: today's count and a +                              |

The AVD `wear-play`: `system-images;android-34;android-wear;x86_64`, device `wearos_large_round`,
its `config.ini` set to `hw.lcd.width = 908`, `hw.lcd.height = 908`, `hw.lcd.density = 640`
(the large round watch's 227 dp at twice its pixels, so they stay sharp in the listing):

```sh
echo no | avdmanager create avd -n wear-play -k "system-images;android-34;android-wear;x86_64" -d wearos_large_round
# then the three hw.lcd lines above in ~/.android/avd/wear-play.avd/config.ini
nohup setsid ../../dev/heavy emulator -avd wear-play -port 5612 -no-window -no-audio -no-boot-anim -gpu swiftshader_indirect > ~/emulator-wear.log 2>&1 < /dev/null &
adb -s emulator-5612 wait-for-device
ANDROID_SERIAL=emulator-5612 pnpm pictures --wear   # from apps/android: builds wear-debug.apk, takes the shots, frames all
# (Gradle reads the phone module too: it needs `pnpm exec cap sync android` once, as any build)
```

They land in `store/pictures/screens/wear/<scene>.<lang>.png` and, in the listing's order, in
`store/pictures/<lang>/wear-<n>-<scene>.png`, on `index.html` under each language. A new screen:
`WEAR` in `pictures.ts` and a step in `android/wear/dev/play-shots.sh`.

A new caption or screen: `SHOTS` in `pictures.ts` and a `shot` in
`native/inspect/steps/play-*.steps`. A tablet set: a tablet emulator for the inspection and a size
in `pictures.ts`.
