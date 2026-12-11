# The Android app bundles its web code

- **The APK bundles the web app; it doesn't load it from the server** (`server.url`). The app talks to the server cross-origin (CORS for `https://localhost`).
  **Why:** Capacitor injects its native bridge only into pages it fetches itself. A page the service worker serves from cache (every offline start) would run without plugins, so no reminders or share intent. Bundled, the app starts offline and the server address can be chosen at first start.
- **The app sends its session token as `Authorization: Bearer`; the web keeps its httpOnly cookie.** Where the app signs in through the system browser, it gets the token through a one-time code (`app_codes`, hashed, the token sealed with a key from the code) traded together with a secret only the app knows (like PKCE, RFC 8252).
  **Why:** the browser's cookies don't reach the app, and another app that grabs the redirect gets a useless code. Keeping the codes in the database lets any server instance trade them.
