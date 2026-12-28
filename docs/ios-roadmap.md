# iOS: from the first version to a release

What's between the app in `apps/ios` and one people can install, in the order to build it. How it works today: [architecture/ios.md](architecture/ios.md). How to build it: [apps/ios/README.md](../apps/ios/README.md). The state of every single feature is the `ios` column of [features/manifest.ts](../features/manifest.ts); this file has only the order and the reasons. As of 28 December 2026.

**Today:** it runs in the simulator only, unsigned. Tasks, lists, areas, tags, routines, search and reminders work, without an account or logged in to one, with sync. It can't make an account, open attachments or share, and it has no backup.

**The look** follows the native Android app, except where iOS has its own way: glass, sheets, menus, back swipe ([DESIGN.md](../apps/ios/DESIGN.md)).

## What only the owner can do

| When             | What                                                                                                                                                                                                                                                                                                                                                                                                           |
| ---------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Before step 3    | **Optional: try it on an iPhone for free.** With a Mac, Xcode and a normal Apple Account the app can go onto one's own phone; it stops after 7 days and has to be installed again ([Apple](https://developer.apple.com/support/compare-memberships/)).                                                                                                                                                         |
| Before step 4    | **Join the Apple Developer Program**, 99 USD a year ([Apple](https://developer.apple.com/programs/enroll/)). As a person, the legal name shows as the seller; as an organisation it needs a legal entity and a D-U-N-S number. A sole proprietor enrols as a person.                                                                                                                                           |
| Before step 4    | **Make the keys** in Apple's account and put them in the protected `release` environment, as the Android ones are: an App Store Connect API key for uploads, a distribution certificate, and an APNs key for push.                                                                                                                                                                                             |
| Before the store | **Choose how Sync is sold on iOS** ([below](#open-decisions)), and sign Apple's agreement for paid apps if it's sold in the app.                                                                                                                                                                                                                                                                               |
| Before the store | **Say whether you're a trader** in the EU. A trader's address, phone number and email are shown on the app's page ([Apple](https://developer.apple.com/help/app-store-connect/manage-compliance-information/manage-european-union-digital-services-act-trader-requirements/)).                                                                                                                                 |
| Before the store | **Answer the encryption questions.** We bring our own standard encryption instead of the system's, so distribution in France needs a French encryption declaration ([Apple](https://developer.apple.com/help/app-store-connect/reference/app-information/export-compliance-documentation-for-encryption/)). Whether US rules ask for a yearly report too isn't checked yet.                                    |
| Before the store | **Settle the licence.** The repo is AGPL-3.0. The FSF held in 2010 that the App Store's terms conflict with the GPL ([Computerworld](https://www.computerworld.com/article/1347653/gplv2-blocks-vlc-from-apple-s-app-store.html)). Whoever holds all the copyright can publish there under other terms, which is a reason to have the contributor agreement before taking outside code. Worth a lawyer's look. |

Nothing in steps 1 to 3 waits for any of these.

## The steps

### 1. Finish what was left half done

On the branch `cloud/K5EMCfye-ios`, not on `next` yet:

- Folding sections, the pages for an area, a tag, a saved filter and "Assigned to me", and the Reminders page: written, to be compiled and looked at on a Mac.
- Two bugs: a task dropped below the last row jumps back, and a list's page stays open after the list is archived.
- **Android's look has moved on since 24 December:** by-date Today, the bar's five places, the list header, task tags as chips, folded subtasks, one look for sheets and menus, the calmer search. New pictures side by side, then the shared parts first.

_Done when_ all UI tests pass and each screen has been compared with today's Android.

### 2. Safe for real data

Before anyone keeps real tasks in it. Without an account, losing the Keychain entry loses everything.

1. **Backups:** download, restore and the recovery key. The core makes and reads them already; the app adds the zip and the Files sheet. Daily backups into a folder later, since iOS decides when an app runs in the background.
2. **Making an account**, with the recovery key and the emailed code, and moving local tasks into it.
3. **Every way back in:** password, recovery key, another device, a session the server ended, a store that doesn't open. Passkeys follow in step 4: they need the paid account (associated domains).
4. **Deleting the account and everything on the device.** Apple requires account deletion in the app wherever an account can be made ([guideline 5.1.1(v)](https://developer.apple.com/app-store/review/guidelines/#data-collection-and-storage)).

The account's calls and most settings pages are begun on `cloud/K5EMCfye-ios-settings`. _Done when_ a UI test makes an account, loses the app and gets its tasks back, and the security review has passed.

### 3. What people do every day

In this order, by how often it's used:

1. Comments: reply, edit, delete, unread, drafts.
2. Attachments: pictures, camera, files, viewer.
3. Sharing: invite, accept, members, assign, leave. With a security review.
4. Updates: "For you" beside Reminders.
5. The calendar, then boards and notebooks.
6. The remaining settings, import, templates, first steps and tips.

Files, sharing, Updates and the calendar are begun below the app on `cloud/K5EMCfye-ios-sharing-2`; their views were never compiled. _Done when_ a list shared between Android and iOS works both ways.

### 4. On a phone: TestFlight

Needs the Apple account.

- The core for `aarch64-apple-ios` with the release profile, and a start and scroll measured on a real phone.
- Signing and upload from the release workflow, started by hand. Uploads must be built with Xcode 26 or later ([Apple](https://developer.apple.com/news/upcoming-requirements/?id=04282026a)); we use it already.
- Up to 100 internal testers need no review. Outside testers, up to 10,000, do for the first build; a build runs for 90 days ([Apple](https://developer.apple.com/help/app-store-connect/test-a-beta-version/testflight-overview/)).
- **Push.** Reminders are planned on the phone and need none, but iOS keeps only the next 64, and what another device changes arrives only when the app syncs. The server needs a third transport beside UnifiedPush and FCM (`crates/ensydo-server/src/push/wake.rs`): Apple's, with a content-free wake. iOS doesn't promise to deliver silent ones, so important changes need a visible notification that the phone fills in itself. Only a server with our key can send them; self-hosted ones need the push relay in the [roadmap](roadmap.md).
- Passkeys and links that open the app (associated domains).
- Crash reports, opt-in, as on Android.

_Done when_ the owner has used it as their own app for two weeks without losing anything.

### 5. The App Store

- The icon without transparency, screenshots, description and privacy answers in English and German. The [privacy manifest](../apps/ios/Ensydo/PrivacyInfo.xcprivacy) is written, and every build checks it against the APIs the app uses; the owner still has to read what it says we collect, as the store's answers must say the same.
- A demo account for Apple's reviewers, who need a server that's running ([guideline 2.1](https://developer.apple.com/app-store/review/guidelines/#app-completeness)).
- Selling Sync, as decided below.
- VoiceOver, large text and iPad checked on every screen.

### 6. After that

A widget, the share sheet, Siri and Shortcuts, lock screen actions, Ask, search by meaning, an Apple Watch app. The share sheet is the first one to pull forward: it's how tasks get in from other apps.

## Open decisions

**How Sync is sold.** Not needed before step 5. An app may let people use what they bought elsewhere, if it also sells it inside the app ([guideline 3.1.3(b)](https://developer.apple.com/app-store/review/guidelines/#multiplatform-services)).

- **Sell it in the app too** (recommended): clearly allowed, and the same choice as Google Play on Android. Apple takes a share, and the server gets a third payment provider, which [its payment code is made for](decisions/payment-providers-creem-and-google-play.md).
- **Sell nothing in the app:** less work. Free companions of a paid web tool may do so, without a word about buying elsewhere (3.1.3(f)), but Apple names only calls over the internet, cloud storage, email and web hosting. A task manager may be refused.

**Which iPhones.** The app asks for iOS 18 or later. Nothing forces that to change now.
