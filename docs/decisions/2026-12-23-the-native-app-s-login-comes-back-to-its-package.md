# The native Android app's login comes back to its package

[The Android app's login comes back through a verified App Link](the-android-app-s-login-comes-back-through-a-verified-app.md)
covers the Capacitor app (`com.ensydo.app`). The native app (`com.ensydo.nativeapp`) isn't named
for links in assetlinks.json until it takes over that package, so its "Continue with the browser"
needs its own way back.

- **For `t=native` the server answers, on every server, with an intent bound to the native app's
  package:** `intent://auth?…#Intent;scheme=com.ensydo.app;package=com.ensydo.nativeapp;…;end`,
  never a bare `com.ensydo.app://` address. **Why:** the native app's sign-in comes back only to
  this app, as the Capacitor app's does through its App Link; an intent by package name reaches
  only the installed app, whatever the server.
- **Where the browser can't open it, `S.browser_fallback_url` leads to `/api/auth/app-native`,** a
  page with a "Back to the app" button carrying the same intent (as `app-callback`'s does for the
  Capacitor app). **Why:** a login must not get stuck, and the page still names the package.
- **The native app keeps its intent filter for the scheme.** **Why:** a browser hands an intent
  only to an activity that is browsable for it, in the package it names.
