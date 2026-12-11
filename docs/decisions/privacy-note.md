# Privacy note

- **The app has a per-server privacy note** (`PrivacyDialog.svelte`), a dialog from the login
  screen and Settings › Privacy & security; the password sign-up form shows a two-sentence
  version with a link to it. `GET /api/instance` (no login) tells it who runs the server
  (`ENSYDO_OPERATOR_NAME`, `ENSYDO_OPERATOR_EMAIL`) and what it uses (telemetry, SMTP,
  attachments, push), so a self-hosted server's note is true for it.
  **Why a dialog in the app:** the Android app has no privacy page on its server's origin, and
  leaving the app's page would start it again.
- **It names what the server still sees** (email, sign-in, list memberships, sizes and times,
  reminder times, devices, IPs in logs) and that the web app's code comes from the server, in two
  cards, "Only you can read" and "The server sees", and says outright that a list is a random ID
  to the server. **Why:** the note should promise nothing the code doesn't keep, and "which lists
  you are in" read as if the server knew their names.
- **Ensydo's own privacy policy as the developer is a static page of the website**
  (https://ensydo.com/privacy, `apps/site/src/views/Privacy.astro`), not a route of the app.
  **Why:** the app stores need a policy that's readable without JavaScript.
