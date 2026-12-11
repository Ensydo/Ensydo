# The Android app's login comes back through a verified App Link

The login in the browser can come back to the app by its scheme (`com.ensydo.app://auth?code=…`),
but any app can claim that scheme and start a login of its own (`/api/auth/login?app=<its
challenge>`); if the user signs in, or the browser is still signed in, it gets a code it can
trade with its own secret (RFC 8252 §8.1; PKCE can't help when the attacker starts the flow).

- **app.ensydo.com redirects to `https://app.ensydo.com/api/auth/app-callback?code=…`**
  (`ENSYDO_ANDROID_APP_LINK_LOGIN`, default on only for that host), an App Link Android opens only
  in the app `/.well-known/assetlinks.json` names. **Why:** the asset links were already there
  (task links, `/link`).
- **The page at that URL has a "Back to the app" button with an `intent://…;package=com.ensydo.app`
  link**, for when the browser shows it instead (Chrome leaves for an app only after a tap; APKs
  signed with a key the asset links don't list). **Why:** a login must not get stuck; an intent
  by package name still reaches only the installed app, never a scheme squatter.
- **Self-hosted servers keep the scheme.** **Why:** the official APK's manifest can only verify
  hosts it names; a self-hoster with their own build sets the variable.
- APKs without the intent filter for the link can't log in on app.ensydo.com: update the app.
