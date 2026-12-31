# iOS: from the first version to a release

What's between the app in `apps/ios` and one people can install, in the order to build it. How it works today: [architecture/ios.md](architecture/ios.md). How to build it: [apps/ios/README.md](../apps/ios/README.md). The state of every single feature is the `ios` column of [features/manifest.ts](../features/manifest.ts); this file has only the order and the reasons. As of 30 December 2026.

**Today:** it runs in the simulator only, unsigned. Steps 1 to 3 below are built, apart from what each of them lists as missing: an account can be made, lost and got back, lists shared, files attached, everything backed up, and all of it works without an account too.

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

### 1. The everyday screens (built)

Tasks, lists, areas, tags, saved filters, routines, search, reminders. New work on Android's look or features comes to iOS in the same change from now on, unless there's a good reason against it.

### 2. Safe for real data (built)

Backups (download, restore, the recovery key, daily ones into a folder), making an account and moving local tasks into it, the ways back in, deleting the account and everything on the device.

_Missing:_ passkeys are built and tested with one in software, but not shown until the app is signed for the server's domain, which needs the paid account (associated domains, step 4).

### 3. What people do every day (built)

Dragging the plus to where a task or routine goes, notes written with their looks, comments, attachments, editing their pictures, drawings, sharing, groups, choosing which routines show, commands in Search and what was searched for last, Updates, the calendar with its Plan mode, boards, notebooks, import, templates, first steps and tips.

_Missing:_ what the manifest calls `partial` or `gap` for `ios`, by how often it's used.

### 4. On a phone: TestFlight

Needs the Apple account.

- The core for `aarch64-apple-ios` with the release profile, and a start and scroll measured on a real phone.
- Signing and upload from the release workflow, started by hand. Uploads must be built with Xcode 26 or later ([Apple](https://developer.apple.com/news/upcoming-requirements/?id=04282026a)); we use it already.
- Up to 100 internal testers need no review. Outside testers, up to 10,000, do for the first build; a build runs for 90 days ([Apple](https://developer.apple.com/help/app-store-connect/test-a-beta-version/testflight-overview/)).
- **Push.** Reminders are planned on the phone and need none, but iOS keeps only the next 64, and what another device changes arrives only when the app syncs. The server needs a third transport beside UnifiedPush and FCM (`crates/ensydo-server/src/push/wake.rs`): Apple's, with a content-free wake. iOS doesn't promise to deliver silent ones, so important changes need a visible notification that the phone fills in itself. Only a server with our key can send them; self-hosted ones need the push relay in the [roadmap](roadmap.md).
- Associated domains: passkeys (the entitlement, the server's `apple-app-site-association`, the server in `SystemPasskeys.servers`, the origin a real iPhone sends among those the server accepts (`PASSKEY_ORIGINS`), then a test with a real one that unlocks) and links that open the app.
- Crash reports, opt-in, as on Android.

_Done when_ the owner has used it as their own app for two weeks without losing anything.

### 5. The App Store

- The icon without transparency, screenshots, description and privacy answers in English and German. The [privacy manifest](../apps/ios/Ensydo/PrivacyInfo.xcprivacy) is written, and every build checks it against the APIs the app uses; the owner still has to read what it says we collect, as the store's answers must say the same.
- A demo account for Apple's reviewers, who need a server that's running ([guideline 2.1](https://developer.apple.com/app-store/review/guidelines/#app-completeness)).
- Selling Sync, as decided below.
- VoiceOver, large text and iPad checked on every screen.

### 6. After that

A widget, Siri and Shortcuts, lock screen actions, an Apple Watch app. Search by meaning is written, behind a developer switch, and lacks what runs its model on an iPhone (ONNX Runtime built for iOS). Ask is built and waits behind its developer switch (Settings › About, seven taps on the version) until it is done on every app. The share sheet was pulled forward and is there: it's how tasks get in from other apps.

## Open decisions

**How Sync is sold.** Not needed before step 5. An app may let people use what they bought elsewhere, if it also sells it inside the app ([guideline 3.1.3(b)](https://developer.apple.com/app-store/review/guidelines/#multiplatform-services)).

- **Sell it in the app too** (recommended): clearly allowed, and the same choice as Google Play on Android. Apple takes a share, and the server gets a third payment provider, which [its payment code is made for](decisions/payment-providers-creem-and-google-play.md).
- **Sell nothing in the app:** less work. Free companions of a paid web tool may do so, without a word about buying elsewhere (3.1.3(f)), but Apple names only calls over the internet, cloud storage, email and web hosting. A task manager may be refused.

**Which iPhones.** The app asks for iOS 18 or later. Nothing forces that to change now.
