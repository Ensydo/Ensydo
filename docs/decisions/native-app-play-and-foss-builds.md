# The native Android app has a Play and an F-Droid build

- **The native app (`apps/android/native`) has the Capacitor app's two flavors: `play`, and `foss` without any of Google's closed libraries.** What needs them (FCM, the document scanner, passkeys before Android 14, and what else the Capacitor app's Play build has) lives in `src/play`, with a counterpart of the same name in `src/foss` that says "not here". `noGoogleInFoss` fails when one of those libraries reaches the F-Droid build, through another library too.
  **Why:** the native app takes the Capacitor app's place ([native-switch.md](../native-switch.md)), whose `foss` build people without Google use. While the native app was only a second app on Google Play, one build was enough.
- **The scanner is still offered only where Play services are there** (`Scanner.available`).
  **Why:** a phone with the Play build may lack working Play services, so inside that build it stays a question for the running app.
- **FCM comes with the ID.** The Firebase project knows `com.ensydo.app` only, so the Play build under `com.ensydo.nativeapp` has no Firebase settings and wakes through UnifiedPush.
  **Why:** an entry for an ID that goes away with the switch would be work for nothing, and the switch then needs no change in the code.
- **Firebase asks Google for a token only once FCM is picked for an account on a server** (`firebase_messaging_auto_init_enabled` is off), and logging out makes the token invalid.
  **Why:** a local profile has no server that could wake it, so nothing of it should reach Google; and an old account's wakes must end with it.
- **The unit and screenshot tests run on the Play build; on the F-Droid build CI runs only those of what differs in it (`store`, `push`).**
  **Why:** the two differ in a few small files, and running every screenshot twice would double the slowest job.
