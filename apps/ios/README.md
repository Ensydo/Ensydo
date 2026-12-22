# Ensydo for iOS

A native app in SwiftUI over the Rust core (`crates/ensydo-core-uniffi`), as the native Android app
is one in Compose. How it's put together: [docs/architecture/ios.md](../../docs/architecture/ios.md).

- `EnsydoKit/`: a Swift package without UI: the core's bindings (`EnsydoCore`, generated), the driver
  loop, the screens' models and the session (`EnsydoKit`), with tests that run the real core.
- `Ensydo/`: the app. `Look/` has colours, icons and words, `Screens/` the screens.
- `EnsydoUITests/`: the app driven in the simulator; their recording is the video.
- `Ensydo.xcodeproj`: files in the folders above are in the project by being there.

## Build and run

On a Mac with Xcode 26, Rust and `uniffi-bindgen` (at the `uniffi` version in `crates/Cargo.lock`):

```sh
rustup target add aarch64-apple-ios-sim
apps/ios/scripts/core.sh sim      # the core, after a change in crates/
apps/ios/scripts/build.sh         # the app, for the simulator
apps/ios/scripts/shots.sh out     # screenshots and the videos
```

With an account, on a server of its own: `apps/ios/inspect` (its scripts say what they need).

Without a Mac: the workflow **iOS app** (`.github/workflows/ios.yml`) does the same on GitHub and
keeps the pictures as an artifact. `EnsydoKit` is tested on Linux as well, with a Swift 6.2 toolchain:

```sh
apps/ios/scripts/core.sh host && swift test --package-path apps/ios/EnsydoKit
```

`AccountTests` sign up and sync against a real server and are skipped without one: set `ENSYDO_TEST_SERVER=http://127.0.0.1:<port>` to a server on an empty database (`DATABASE_URL=… apps/ios/inspect/server.sh <dir>` starts one on port 8080). CI does so in rust.yml's `core-swift`.

The colours, type, corners, sizes and motion come from the native Android app's `Tokens.kt` and `Theme.kt`: `node apps/ios/scripts/tokens.ts`.
