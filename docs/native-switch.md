# The switch: the native Android app as com.ensydo.app

The native app (`apps/android/native`) replaces the Capacitor app (`apps/android/android`) as an
update in place: the same ID, the same signing key, a higher version code
([decision](decisions/the-native-android-app-is-a-build-of-its-own-beside-the-capacitor-app.md)).
Before the switch it was built as `com.ensydo.nativeapp` and installed beside it. This page is how
the switch is built, tested and undone.

## The ID, in one place

`ensydoAppId` in `apps/android/native/gradle.properties`, or `-PensydoAppId=…` for one build:
`com.ensydo.app` (the default) or `com.ensydo.nativeapp`; the build refuses anything else. The
Kotlin package is `com.ensydo.nativeapp` under both. What else changes with it:

|                               | as `com.ensydo.nativeapp`                                                                                                  | as `com.ensydo.app`                                                                                                                                     |
| ----------------------------- | -------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Name on the phone             | Ensydo Native                                                                                                              | Ensydo, as the Capacitor app (`app_name` in `app/build.gradle`)                                                                                         |
| Launcher component            | `com.ensydo.nativeapp.MainActivity`                                                                                        | `com.ensydo.app.MainActivity`, an alias with the Capacitor app's name, so the icon stays on the home screen (`app/src/successor/AndroidManifest.xml`)   |
| "Continue with the browser"   | `t=native`: the server answers with an intent for `com.ensydo.nativeapp`                                                   | without `t`, as the Capacitor app: the App Link on the default server, else the `com.ensydo.app` scheme; works with every server version (`handoff.rs`) |
| App Links (`assetlinks.json`) | not verified                                                                                                               | verified, as the server names `com.ensydo.app` with the release key                                                                                     |
| Passkeys                      | allowed (`get_login_creds`)                                                                                                | allowed; the origin is the signing key's hash, the same for both                                                                                        |
| File provider                 | `com.ensydo.nativeapp.files`                                                                                               | `com.ensydo.app.files` (the Capacitor app's is `.fileprovider`)                                                                                         |
| Daily backup's preferences    | `backup`                                                                                                                   | `backup-native`: the Capacitor app's `backup` stays as it was                                                                                           |
| Release notes                 | its own section, left out of Google Play's notes for the main app (`nativeApart`, `packages/release/src/release-notes.ts`) | its changes stand among everyone's                                                                                                                      |

CI reads the built APK for what's left of the app beside it: names, texts, provider, links and
permissions (`apps/android/scripts/check-identity.sh`).

What the two share under one ID, and why going back still works:

- **The Keystore key** (`ensydo-vault`), on purpose: the native app can open what the Capacitor app
  sealed. Nothing may delete it.
- **The UnifiedPush library's registration.** Background sync is on unless someone turned it off, so
  on its first start the native app takes the Capacitor app's registration over for itself, or ends it
  when another way is picked (`Wake.kt`). After an undo the Capacitor app registers again by itself if
  the native app had ended it; if it had taken it over, the Capacitor app may hold an address that no
  longer works, until its instant sync is turned off and on again. Its normal sync isn't affected.
- **Notification channels.** Reminders, activity and quick add go on with the Capacitor app's, so what
  someone set for them stays. Its `backup` channel is silent and stays so, so the native app tells of
  stopped backups on `backup-stopped`. The move deletes those the native app doesn't use
  (`OldJobs.kt`); after an undo the Capacitor app makes them again and Android gives them their
  settings back.
- **The system's crash records.** The native app tells only of crashes after it was installed.
- **WorkManager's database and the WebView's folder.** The work has other names, and the move cancels
  the Capacitor app's, which that app sets again when it comes back. The native app never clears the
  WebView's data: the Capacitor app's is still there when it comes back. The one exception is search by
  meaning's model (Cache Storage `ensydo-model`, ~124 MB, public; the native app's model is other
  files, so nothing of it is taken over): deleted once per move (`meaning/OldModel.kt`, `dropCache` in
  forget.js); after an undo the Capacitor app downloads it again
  ([decision](decisions/search-by-meaning-native-memory-and-the-old-model.md)).

Of the preference files only `backup` had the same name, so the native app's is `backup-native`; the
folder in it is taken over (`movein/OldSettings.kt`), with the reminders shown already and the choice
of instant sync.

## Two builds: play and foss

As the Capacitor app ([decision](decisions/native-app-play-and-foss-builds.md)): `play` has what
needs Google's libraries, `foss` none of them (`:app:noGoogleInFoss` checks it).

| Part                          | `play`                                                                             | `foss`        |
| ----------------------------- | ---------------------------------------------------------------------------------- | ------------- |
| Wakes (`push/`)               | FCM as `com.ensydo.app` (the Firebase project knows no other ID), else UnifiedPush | UnifiedPush   |
| Document scanner              | where Play services are                                                            | not offered   |
| Passkeys (Credential Manager) | every Android version, through Play services before Android 14                     | Android 14 on |

## Building an update of the Capacitor app to test

An update in place needs the same ID, the same signing key and a version code at least as high.
A debug build of the Capacitor app and a local release build of the native app are both signed with
the machine's `~/.android/debug.keystore` when Gradle runs on the machine itself, so they update
each other. (Not `apps/android/test/build-debug.sh`: it builds in Docker with another debug key and a
version code from `dev/build-number`.)

```sh
# The Capacitor app, a debug build, version code 1 (the web app in it: apps/android/README.md). Use it, so it has data.
(cd apps/android/android && ./gradlew assemblePlayDebug)
adb install -r apps/android/android/app/build/outputs/apk/play/debug/app-play-debug.apk
# The native app as its update (apps/android/native/README.md for what the build needs first).
cd apps/android/native
ENSYDO_VERSION_CODE=2 ./gradlew :app:assemblePlayRelease -PensydoAppId=com.ensydo.app
adb install -r app/build/outputs/apk/play/release/app-play-release.apk
# Back: the Capacitor app again, built with ENSYDO_VERSION_CODE=3.
```

`SMOKE_APP_ID=com.ensydo.app` tells the emulator smoke which app its APK is.

## The data move

At its first start as `com.ensydo.app` over a Capacitor app, the native app takes that app's data
over ([decision](decisions/the-capacitor-app-s-data-is-read-in-a-hidden-webview-and-stays.md)):
the session, tasks, files, drafts, waiting changes and this phone's settings. The code is
`movein/` in the native app (`Mover`: the steps; `Leftovers`: what waited in the old app;
`LeftProfile`: a profile kept beside an account;
`OldSettings`; `OldCopy`: deleting the old data when the person says so), `core/MoveGate.kt` (who has
to wait for it) and `moved_in.rs` in `ensydo-store-sqlite` and `ensydo-core-uniffi`.

Its state is files in `no_backup/move/`: `began`, `done`, `left` (how many entries couldn't be
moved, and whose), `waiting` (only a log-in opens the old data), `forget-…` (what is still to be
deleted), `keep-…` (becomes a `forget-…` when the disk is full), `joined-…` (a local profile that
Start syncing moved into an account: its old copy goes with that account). In the log it is
`EnsydoMove`: steps and counts, never content.

`done` also keeps how the old data looked then: the times and sizes of the files only the old app
writes, and its clock as stored (sealed). A `forget-…` keeps the same times and sizes: when the old app ran
again since (going back to it), the request is dropped, as the data isn't what the person deleted. When it ran again after `done`, the
next log-out or Delete everything warns first that only the old data has some of it, and a request
made then is written anew, never taken from an older file.

When nobody could read whose the old data is, `left` says so (`?`). It is read again at later starts;
until then the next confirmed log-out or Delete everything takes that data too, with the warning,
except a left profile that says whose it is and a kept `pending-move`.
A deletion that couldn't even be noted (a full disk) is done at once, and when that fails too, the app
says so, with another try.

The move also writes the new store's way back (`device/way-back`), for a phone that loses its Keystore key later
([decision](decisions/a-store-whose-key-is-lost-is-put-aside.md)).

The store also notes what was taken, as keyed digests (`moved_rows`): records, what waited in the old
app's lists, texts being written, quick adds and shared files. Should the switch be undone, a second
move can tell by them what has changed in the old app since. A store moved without them can't have
them later, so the first switch must have them already.

A move that fails is tried again; from the second failure on the person may go on without it. What
the last try left is then removed here, never the old data. Someone without an account can also save
what doesn't move as the app's normal backup file (`SaveCopy`, `OldSave`): only what can't be read is
left out, with its number on the screen, and the file opens with the recovery key.

A move that didn't go well is in the phone's log only, so its page offers **Send report** (`MoveTrace`), the
crash report's sheet: a fixed set of our own words and numbers, shown first and sent only on that tap
([what's in it](architecture/telemetry.md#crash-reports-you-agree-to-and-always-send)). `trace` in the same folder
keeps how the tries went. When a later try works, perhaps with the app closed, the app's crash card asks about it once, unless they had already answered.

Titles and descriptions the old app hadn't stored yet (its `kept-edits.ts`) come along as the store's
`typedEdits`; the core writes them at its first start (`repo/typed_edits.rs` in the kernel): a title
changed since stays as it is, a description is merged.

A profile without an account that the old app kept beside a signed-in one (somebody logged out of it, or
Start syncing was cut short; `ensydo:local-left`, `ensydo:move`) comes along as the kept move Start syncing
in this app makes (`LeftProfile`): its records go through a store of their own (`move/left.db`), the core
packs them, and the app then asks what becomes of them, or goes on with what was answered. With nobody
signed in it opens again as itself. There's room for one: a second profile, one whose keys don't open here
and one's unsent drafts stay in the old data and are counted in `left`. It never holds up the account: when it
fails twice, or its tries were cut off four times (`left-tries`), it stays too.

**Known limit:** when an Add into an account was cut short in an old app without the fix and that account
then logged out (or logged out from the unlock screen), adding the same tasks to it again makes their
lists, and the tasks in them, twice. Nothing is missing
([NTAfPqfC](https://app.ensydo.com/t/NTAfPqfC)).

### After an undo: moving again

When `done` is there and the Capacitor app ran since (the times and sizes in `done` differ), both apps may
have what the other doesn't, so the start joins them (`MoveAgain`; `moved_in/again.rs` in
`ensydo-store-sqlite`; [decision](decisions/a-second-switch-joins-both-apps-data.md)):

- **The same account or profile on both sides:** a new store is made of both, beside them. Neither is
  written. The first move noted a keyed digest of every old record it took (`moved_rows`), so an old record that
  is unchanged since adds nothing. One changed on one side only is taken from there; one changed on both is merged as sync merges, and where
  that leaves a doubt, the other version goes to the kept versions (`rescued`). Lists' sync positions go back, so the server says again
  what was deleted there.
- **A deletion not sent yet gives way** to what the other app changed in that record or list since: sent, it would
  delete that change for good.
- **The swap:** the joined store is read back and compared with the merge worked out a second time. Then `ready` is written,
  and from there the move only goes forward: this app's store becomes `before.db`, the joined one takes its
  place, the session follows, `done` comes last. `before.db` goes once the app has opened the joined store
  (and with that account's log-out or Delete everything). A try cut off before `ready` starts again from
  the two untouched sources.
- **Somebody else in the Capacitor app now:** never joined. This app's store is set aside with its key
  (`aside/<n>/`), and the old app's data comes as at a first move. An account set aside keeps no session and opens after
  its log-in; a profile without an account opens with a tap on the start screen. If its owner is the one in the old app at a
  later switch, it comes back first and is joined.
- **Nobody signed in in the Capacitor app any more:** an account that came from there is signed out here
  too. Its store stays, with what it hadn't sent, and opens after its log-in. Somebody else who logs in is asked
  first and sets it aside.
- **Two different master keys:** nothing is sent until the password says which one is the account's.
- **A key that doesn't open the old data:** both sides stay as they are, and the app says so.

In the log: `joined: N left out, M kept apart`, then `moved, unreadable N`; `EnsydoAside` for what is set
aside and comes back.

**Known limits:**

- Without an account, something deleted for good in one app only may come back: no server knows of the
  deletion. The app says so after the join.
- A first move that never finished (`waiting`) goes on waiting for its account; it isn't joined.
- An account whose copy nothing could open again isn't set aside: the app says that the two can't be put together.
- What is set aside takes its tasks, files, unwritten taps and the new-task draft along; its quick adds, and what was
  shared for an account, wait where they are (what was shared to a profile without one goes with it). The backup folder, saved places and the search
  history go, as at a log-out.
- A store that comes back leaves its new-task draft behind when another one is being written: there's room for one.
- A profile without an account that the old app had left beside a signed-in account can come a second time as a
  kept Start syncing when this app's copy of it was set aside. Its tasks may then be there twice; none is missing.

### Proving it on an emulator

`native-inspect.yml` with `what: move` runs `apps/android/native/move/move.sh`: it installs
released APKs of the Capacitor app, fills them through their own UI (`old-app.ts`), updates them to
this native app (all signed anew with one throwaway key) and checks what's there. `steps` picks the
cases (empty: `account undo local oldest killed logout nobody lostkey join full left unsaved placed copy retried again
again-local again-other`; only by name: `running`, `heavy`, `wide` and
`look:<case>`, in large German with TalkBack, which needs an image with Google's apps: 36 and up), `run` takes the native APK of an earlier run instead of building it. The three `again` cases are the
switch, the undo and the switch once more: with an account, without one, and with somebody else logged in in between.
`compare` names the phones, one job each, as Android's API levels: `["26","28-small","30","31","33","36","37.2"]`
(empty: 36 alone; `-small` is a phone of 360 by 640 dp). Below 36 the emulator first gets a newer WebView, as
phones have it from Play: the ones in those images are too old for the Capacitor app. `lostkey` and `join`
run from 31 on only.

The ways into an account are cases of their own (`ways.sh`, its servers in `ways.yaml`: older releases
and one that takes only invited people); name them, an empty `steps` leaves them out: `servers revoked twostep`,
`browser invited unsynced`, `clock reset passkey`, `behind` (a run takes about three). They have only been tried on 36, and `browser` and `reset` need its Chrome. A real passkey needs a
phone: the emulator has none, so its case ends at Android's own sheet and logs in another way after it.

How the update reaches people is in `updates.sh`: the released Capacitor app offers it, the phone's browser
downloads it from the released server's page, and Android's installer puts it in. The releases come from a fake
feed (`feed.ts`), whose certificate the apps trust; the browsers are told to take it. The image under test has no
web app, so today's download page isn't in it: `apps/web/e2e/app-handoff.spec.ts` checks that one. Name the cases, `offered refused older narrow`, with the phones
`["24","28-32bit","26","31","36"]`; each runs the ones it's for:

- `offered` (Android 8 and up): installing from the browser not allowed yet, the download cut off once, then
  everything there without signing in or a network; the native app offers the release after it the same way.
- `refused` (Android 8 and up): a damaged APK, one signed by somebody else and a full phone; each time the Capacitor app stays as it was.
- `older` (24, Android 7): nothing is offered, unless the phone doesn't say which Android it has.
- `narrow` (`28-32bit`): it's offered, Android refuses the file, and the Capacitor app stays as it was.

## Version codes

Both apps take the release's build number (`ENSYDO_VERSION_CODE` in `release.yml`), which only
grows, so the first native release is above every Capacitor release before it, and a Capacitor
build of a later release is above that one.

## The switch

It's one commit, kept ready on the branch `cloud/RnuUe3AC-switch` and landed only when the owner
says so: `ensydoAppId` becomes `com.ensydo.app`, and `release.yml` signs and attaches the native
app's `-play.apk` and `-play.aab` where the Capacitor app's were, so servers offer it to phones and
the `play` job uploads it. The Capacitor app's `android` job then builds only the watch app; the
rolling pre-release `native` and its jobs go. Until that commit, releases are as they were.
It also makes app.ensydo.com (any server with App Link login) refuse the browser sign-in of
`com.ensydo.nativeapp`: that answer is bound to the ID alone, and once nobody needs the real app
under it, any app could be installed with that name.

Before it lands, all of this is on `main`:

1. The old app's data moves over on the first start, offline, without signing in again, and the
   emulator test of it is green (`native/move/move.sh`).
2. Home screen widgets and quick add over other apps, and the phone side of the watch app tried once with
   a real watch (or its emulator) paired: CI can't.
3. The store texts and pictures for the native app (`apps/android/store/`).

Then:

1. Stop the scheduled releases (`RELEASE_SCHEDULE`), or the next one takes the switch along by itself.
2. Land the branch on `main` as it is, with nothing newer beside it.
3. Run the Release workflow by hand on that commit with `play-only=true`. It builds, tests and signs
   everything as a release does, and once all of that is green puts **only the phone's bundle** on Google Play's internal testing
   track of `com.ensydo.app`: no tag, no GitHub release, no images, no APK of ours. The signing job
   refuses an APK whose certificate isn't the one of every release so far (`sign.sh`): Android would
   refuse it as an update.
4. The owner tries it on their own phone (below), then says go or no.
5. Go: release by hand, the same commit, and turn the schedule on again. That build has the same
   versionCode; Play takes one only once, so the `play` job leaves the bundle there and only sets the
   track again (`play.ts` `publish`): the testers keep the build they tried. The APK on GitHub is the
   second build of the same commit.
   No: undo it (below) before the schedule goes on again.

**The try.** It's a normal update from Google Play over the old app. **Every internal tester of
`com.ensydo.app` gets it**, usually within minutes and by itself where Play updates apps automatically:
an internal release can't be held to one person ([Google](https://support.google.com/googleplay/android-developer/answer/9845334)).
Who shouldn't have it yet comes off the list in the Play Console first.

- First sync, and make a backup file. Never uninstall the app: that deletes its data.
- Update Ensydo in Google Play. If Play offers no update or Android refuses it, stop: nothing has
  changed on the phone. That happens where the old app is our own APK and Play signs with another key.
- Going back on that phone needs a Capacitor build with a higher number, as for everyone ("Undoing
  it"): the next release after the switch is reverted. If the native app is fixed instead, the fix gets
  a higher number too, as every commit does.

**The key Play signs with.** The run's last job (`play-cert`) reads it from Play
([generatedapks.list](https://developers.google.com/android-publisher/api-ref/rest/v3/generatedapks/list))
and writes in the run's summary whether it's `RELEASE_CERT_SHA256`, `OLD_RELEASE_CERT_SHA256`
(`crates/ensydo-server/src/config.rs`) or another one. When Play doesn't say, because the service
account may not read it or has no answer yet, that job is red and says NOT CHECKED: the upload stands,
and "Re-run failed jobs" only asks again.

Whoever has our own APK is offered the update at once, by every server; there is no staged rollout
there. To stop it, delete the `-play.apk` from the GitHub release: servers stop offering it within
about 5 minutes, one that can't reach GitHub within a day. Phones that have it keep it. On Google
Play it reaches the internal track first; other tracks are promoted by hand, best as a staged
rollout.

Our own old app's update offer opens the server's `/android?apk`, which has our own APK also where
`/android` itself only shows Google Play (app.ensydo.com). So it doesn't matter there which key Play
signs with: ours installs over ours. Never send these people to Play instead. With the same key Play
updates them only if it has the version for them and their Google account once got Ensydo there; with
another key Android refuses Play's version, and the only way to it is to remove the app and its local
data ([Google](https://developer.android.com/google/play/app-updates)).

After the first release with it, a maintainer removes the rolling pre-release `native` on GitHub
(its last APK would stay there and never be updated).

People who test `com.ensydo.nativeapp` keep that app beside the new one, but it gets no more updates:
with an account they sign in to the new one and remove the old one (to sign in to the old one again,
use the email and password: "Continue with the browser" no longer works there); without one, they
move their tasks with a backup file first.

## Undoing it

Android never installs a lower version code, and Play takes none twice, so nobody goes back to an old
release: the way back is a **new** release with the Capacitor app in it.

1. `git revert` the switch's commit on `main`. Nothing else needs undoing: the Capacitor app is still
   in the tree, built and tested by CI.
2. Release. Its build number is higher, so phones and Play take it as any update.
3. On Play, stop the native version's rollout first (_Halt rollout_), which keeps it from more
   phones; those that have it get the new release.

The Capacitor app then opens on its own data, which the native app never changes or deletes
("What the two share", above), still signed in:

- **With an account,** what was done in the native app comes back with the next sync, if the native
  app had synced it. What it hadn't is lost with it, so ask people to sync first where that's possible.
- **Without an account,** the app is as it was on the day of the switch: tasks added since are only in
  the native app's store until a second switch. They can take them along with a backup file made before the update back.

The native app's files stay on the phone meanwhile, unused. A second switch later joins them with what was
done in the Capacitor app since ([moving again](#after-an-undo-moving-again)), so what an undo leaves behind comes back then.

## What changes for people

|                    | Capacitor app                                       | native app                                                                                                            |
| ------------------ | --------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------- |
| Android version    | 7 (API 24) and up                                   | 8 (API 26) and up; a phone on Android 7 keeps the last Capacitor version, which goes on working while the server does |
| Processor          | any                                                 | 64-bit only (`arm64-v8a`, `x86_64`); a 32-bit phone keeps the last Capacitor version                                  |
| APK from us        | 23 MB                                               | 80 MB: the Rust core and text recognition, uncompressed, for two processors. From Play a phone gets only its own part |
| Permissions gone   |                                                     | data sync as a foreground service, access to the local network                                                        |
| Permissions new    |                                                     | none that Android asks for                                                                                            |
| Play: data safety  | `apps/android/store/data-safety.md`                 | the same answers: the same server, the same Firebase token, the same opt-in statistics                                |
| Play: declarations | exact alarms (a calendar and reminder app), billing | the same; the foreground service declaration for data sync is no longer needed                                        |

Google Play doesn't offer the update to a phone that can't take it. Our own APK neither, on Android 7: the
release's text says the oldest Android it runs on (`ensydo-android: <n>`, the native app's `minSdk` once its
ID is the Capacitor app's), and the server leaves it out of the list the old app asks for when Android names
an older one in the request (`Dalvik/… Android 7.1`). The list is then empty: the page an offer opens has only
the newest APK, so an older one that would still run isn't offered either. A 32-bit phone doesn't say so: it is still offered
there; Android then refuses to install it, and the old app goes on as before.
