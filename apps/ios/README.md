# Ensydo for iOS: getting started

A native app in SwiftUI over the Rust core (`crates/ensydo-core-uniffi`), as the native Android app
is one in Compose. It runs in the simulator only for now.

Read next: [how it's put together](../../docs/architecture/ios.md),
[how it looks](DESIGN.md), [what's still to come](../../docs/ios-roadmap.md).

## Where things are

- `EnsydoKit/`: a Swift package without UI: the core's bindings (`EnsydoCore`, generated), the driver
  loop, the screens' models and the session, with tests that run the real core.
- `Ensydo/`: the app. `Look/` has colours, icons and words, `Screens/` the screens.
- `EnsydoShare/`: the share extension: Ensydo in other apps' share sheets. It only puts what's
  shared aside (`EnsydoKit/Sources/EnsydoShares`), and the app makes tasks of it when it opens.
- `EnsydoUITests/`: the app driven in the simulator; their recordings are the videos.
- `inspect/`: the app logged in to a seeded account, for pictures beside Android's.
- `Ensydo.xcodeproj`: files in the folders above are in the project by being there. A new file needs
  no edit to it.

**Where does my change go?** What a task, list or routine does belongs in `crates/ensydo-core`, so
that every app gets it. Swift asks the core and draws the answer.

## What needs a Mac

|                                            | Linux | Mac | Without a Mac                                           |
| ------------------------------------------ | ----- | --- | ------------------------------------------------------- |
| `EnsydoKit` and its tests                  | yes   | yes |                                                         |
| Texts, colours and icons (`scripts/*.ts`)  | yes   | yes |                                                         |
| Syntax of the app's files                  | yes   | yes |                                                         |
| Compiling the app, the simulator, UI tests | no    | yes | [on GitHub](#without-a-mac)                             |
| An iPhone or iPad                          | no    | yes | [a file from GitHub](#on-a-phone-or-tablet-of-your-own) |

## Setup

Both need Node and pnpm (`pnpm install` in the repo) and Rust (the version comes from
`crates/rust-toolchain.toml`), and the generator of the Swift bindings, at the version of `uniffi` in
`crates/Cargo.lock`:

```sh
version=$(grep -A1 '^name = "uniffi"$' crates/Cargo.lock | sed -n 's/^version = "\(.*\)"$/\1/p')
cargo install --locked "uniffi@$version" --features cli --bin uniffi-bindgen
```

- **Mac:** Xcode 26 with an iOS simulator, and `rustup target add aarch64-apple-ios-sim`. An Apple
  silicon Mac: the core is built for its simulator only.
- **Linux:** a Swift 6.2 toolchain from [swift.org](https://www.swift.org/install/linux/).

## On a Mac: build and run

```sh
apps/ios/scripts/core.sh sim      # the core; again after a change in crates/
apps/ios/scripts/drawing.sh       # the drawing editor's page; again after a change in apps/web/src/lib/drawing
apps/ios/scripts/build.sh         # the app and its UI tests; errors are in apps/ios/build/build.log
open -a Simulator
xcrun simctl install booted apps/ios/build/dd/Build/Products/Debug-iphonesimulator/Ensydo.app
xcrun simctl launch booted com.ensydo.ios -demo YES
```

`-demo YES` opens a throwaway profile full of tasks. More arguments go straight to a screen, such as
`-tab upcoming` or `-list Groceries`: `Launch` in `Ensydo/EnsydoApp.swift` has them all.
`ENSYDO_SIM="iPhone 17"` picks another simulator (default: iPhone 17 Pro).

After the first `core.sh sim` and `build.sh`, `Ensydo.xcodeproj` can be run from Xcode as well.

**All pictures, videos and UI tests:** `apps/ios/scripts/shots.sh out`. One test:

```sh
. apps/ios/scripts/sim.sh
xcodebuild test-without-building -project apps/ios/Ensydo.xcodeproj -scheme Ensydo \
  -derivedDataPath apps/ios/build/dd -destination "id=$sim" \
  -only-testing:EnsydoUITests/TourTests/testTour
```

## On Linux or a Mac: the driver's tests

```sh
apps/ios/scripts/core.sh host
swift test --package-path apps/ios/EnsydoKit
swift test --package-path apps/ios/EnsydoKit --filter SessionTests   # some of them
```

`AccountTests` sign up and sync against a real server and are skipped without one. Build it, start it
on an empty Postgres database and name it:

```sh
(cd crates && cargo build --locked -p ensydo-server)
DATABASE_URL=postgres://… PLANS=1 MAILS=1 apps/ios/inspect/server.sh /tmp/ensydo-server     # ports 8080, 8081 (sync is paid for) and 8082 (mails codes)
ENSYDO_TEST_SERVER=http://127.0.0.1:8080 ENSYDO_TEST_PLANS_SERVER=http://127.0.0.1:8081 \
ENSYDO_TEST_MAIL_SERVER=http://127.0.0.1:8082 ENSYDO_TEST_MAILS=/tmp/ensydo-server/mails swift test --package-path apps/ios/EnsydoKit
```

A server takes 20 sign-ups an hour from one address, fewer than all the tests need: run them as CI
does, `--skip AccountTests` and then `--filter AccountTests`, with `truncate rate_limits` in between.

## Before a commit

```sh
node apps/ios/scripts/strings.ts                           # silent: every text has its German
(cd packages/release && npx vitest run src/ios.test.ts)    # texts, colours, the compared screens
swiftc -frontend -parse -swift-version 6 <file>            # on Linux: only the syntax
```

- **A new text** is written in English in the code, its German goes into `Localizable.xcstrings`.
- **A new icon** is a case in `Look/Icons.swift` with its [Lucide](https://lucide.dev) name, then
  `node apps/ios/scripts/glyphs.ts`.
- **Colours, type, corners, sizes and motion** come from the Android app: change them there, then
  `node apps/ios/scripts/tokens.ts`. Never edit `Look/Tokens.swift`.
- **A feature** gets its `ios` status in `features/manifest.ts`, and its UI test a line
  `// @feature:<id>`.

## Without a Mac

Two workflows run on GitHub's Macs, started by hand on your branch (Actions › Run workflow). They
aren't part of the merge gate, so look at them yourself.

- **iOS app** (`ios.yml`): builds the app once, then takes the pictures and runs each fifth of the UI
  tests on a Mac of its own. The artifacts `ios-pictures` and `ios-tests-1` to `ios-tests-5` hold the
  pictures, videos and logs, `ios-build` the build's log and `ios-app` the app for another simulator. It also runs by itself when `apps/ios`
  changes on `main` or `next`; on `next` not for a commit whose run by hand was green in every job at
  the first attempt (`packages/release/src/same-tree.ts`).
- **iOS app inspection** (`ios-inspect.yml`): the same app logged in to a seeded account beside a real
  server, and a picture of each screen in `inspect/screens.txt`, as the artifact `ios-inspect`.

Both for the same commit: start only **iOS app**, with `what` set to `both`
(`gh workflow run ios.yml --ref <branch> -f what=both`), so that the app is built once.

A UI test that takes over a minute gets its seconds in the list in `scripts/shots.sh`: the parts are
made about as long as each other by them.

A run takes around 40 minutes and Macs are few: parse the files and run the tests above first, and
put several changes into one run.

**On an iPad:** `what` set to `ipad` builds the app and runs only `scripts/ipad.sh`, on an iPad
simulator: the main pages upright and on their side, its columns, and the app as somebody else's signing leaves it
(`IpadTests.swift`, `scripts/signed-again.entitlements`). The artifact is `ios-ipad`.

**Beside Android:** `apps/android/native/inspect/run --script pairs --theme light --ref <branch>
--out <dir>` takes the same screens there, and `node apps/ios/inspect/pairs.ts <android> <ios> light
out.html` puts them side by side.

## On a phone or tablet of your own

**iOS app** with `what` set to `device` also builds the released app for a real iPhone or iPad
(`scripts/core.sh device`, `scripts/build.sh device`). The artifact `ios-device` holds `Ensydo.ipa`.
It isn't signed, and iOS runs only signed apps: whoever installs it signs it with their own Apple
Account, by Xcode on a Mac or a sideloading tool. It needs iOS or iPadOS 18. A free account's signature
lasts 7 days ([Apple](https://developer.apple.com/support/compare-memberships/)); installed again over
itself with the same account and bundle ID, the app keeps its data. **Deleting it deletes the data.**

What another signature changes:

- **The Keychain:** our group belongs to another team then, and iOS refuses it. The app takes the group
  of its own identifier instead, whatever else the tool wrote into the signature (`KeyGroup` in
  `Keys.swift`). Another account means another identifier, and an app that starts empty.
  Every app signed with the same Apple Account can read this one's keys (the tools allow each of them
  all of the account's groups). So sign nothing else with it: best a separate Apple Account just for
  this, since the tool is given its password too.
- **Sharing to Ensydo** needs the App Group `group.com.ensydo.ios`. Without it the share sheet's page
  says that this copy can't take anything; everything else works.
- **Push and links that open the app** aren't in the app yet, so nothing is lost.
