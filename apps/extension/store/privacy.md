# Store listings: privacy, data use and permissions

The answers the Chrome Web Store (Privacy practices tab) and AMO (data collection, reviewer notes)
ask for, each tied to the code that makes it true. Texts and pictures: [listing.md](listing.md).
Checked against `origin/main` (`scripts/build.ts`, `src/sw.ts`, `src/clip.ts`,
`apps/web/src/lib/native/extension.ts`, `apps/web/src/lib/telemetry.ts`). When the manifest's
permissions or what the extension sends change, update this file.

## What the extension handles

| Data                                                                             | When                                                                                                          | Where it goes                                                                                                     | Code                                                         |
| -------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------ |
| The page's title and address                                                     | only when you save it (popup Save or one-click, the context menu)                                             | into a task: queued in `chrome.storage.local`, then **encrypted in the browser** and synced to your Ensydo server | `sw.ts` `save()`                                             |
| Selected text, or the page's article as Markdown (≤16,000 characters, no images) | only when you save a page; the article only with the "page content" setting on (default) and nothing selected | the task's description, same way                                                                                  | `sw.ts` `readPage()`, `clip.ts`                              |
| A link's address and text                                                        | "Save link to Ensydo"                                                                                         | a task, same way                                                                                                  | `sw.ts` context menu                                         |
| Your tasks for today (titles, dates, lists)                                      | after each sync                                                                                               | `chrome.storage.local` in plain text, for the popup; never sent anywhere else, deleted on sign-out                | `native/extension.ts` (`snapshot`, `loggedOut`)              |
| Email address, password                                                          | logging in and unlocking (the app page, `app.html`)                                                           | email and password to your Ensydo server (stored there as a hash)                                                 | the web app's login (same as app.ensydo.com)                 |
| Settings (default day, list, page content, one-click)                            | when changed                                                                                                  | `chrome.storage.local` only                                                                                       | `native/extension.ts` `ClipSettings`                         |
| Diagnostics (timings, errors)                                                    | **never from the extension**, whatever the account's Send diagnostics says (the switch isn't shown there)     | nowhere                                                                                                           | `apps/web/src/lib/telemetry.ts`, `report.ts` (`isExtension`) |

Nothing is sent to anyone but the Ensydo server the user logs in to (app.ensydo.com by default, or
one they enter). No analytics or ad SDKs, no third-party requests, no remote code: every script is
in the package (the manifest's CSP is `script-src 'self' 'wasm-unsafe-eval'`, the WebAssembly being
the bundled libsodium). Pages the user doesn't save are never read: there are no content scripts,
and `clip.js` is injected only by `save()`.

## Chrome Web Store: Privacy practices tab

**Single purpose:**

> Save the web page you're on as a task in your Ensydo account (with the selected text or the
> page's article), and show and tick off the tasks due today.

**Permission justifications:**

| Permission                                            | Justification to paste                                                                                                                                                                                                 |
| ----------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `activeTab`                                           | Reads the title and address of the tab the user is on when they click Save in the popup, the toolbar shortcut or a context menu item, to make the task. Only that tab, only on that action.                            |
| `scripting`                                           | When the user saves a page, injects a script into that tab (granted by activeTab) to read the selected text, or the page's article as text, for the task's description. Nothing is injected otherwise.                 |
| `contextMenus`                                        | Adds "Save page / link / selection to Ensydo" to the right-click menu.                                                                                                                                                 |
| `storage`                                             | Keeps the extension's settings, the queue of saved pages until they are synced, and today's tasks shown in the popup, in the browser's local extension storage.                                                        |
| `offscreen`                                           | Runs the sync page (an offscreen document) that encrypts saved pages and syncs them with the user's Ensydo server, since a service worker can't use the browser storage (IndexedDB) and crypto code it needs for that. |
| `alarms`                                              | Syncs every 15 minutes so the popup's Today list is current.                                                                                                                                                           |
| Host permission `https://app.ensydo.com/*`            | The default Ensydo server, which the extension syncs the user's encrypted tasks with.                                                                                                                                  |
| Optional host permissions `https://*/*`, `http://*/*` | Ensydo is self-hosted: a user can log in to their own server instead. The extension asks for that one server's address only then, when it's entered on the login screen; nothing is granted at install.                |

**Remote code:** No, I am not using remote code. (All JavaScript and WebAssembly is in the
package.)

**Data usage** (what the developer "collects": data that leaves the browser to the developer's
server). The tasks reach app.ensydo.com, run by the developer, encrypted so that the server can't
read them. Chrome's form has no "encrypted" option, so tick what is sent, encrypted or not:

- [x] **Personally identifiable information**: the email address of the account.
- [x] **Authentication information**: the password (sent to log in, stored as a hash).
- [x] **Website content**: the title, address, selected text or article of pages the user saves,
      end-to-end encrypted.
- [ ] Health, financial and payment, personal communications, location, web history, user
      activity: not collected. (Web history means browsing history: the extension sees only the pages
      the user explicitly saves, which are website content. User activity means clicks, keystrokes
      and the like: not monitored.)

Certifications, all three ticked: data isn't sold or transferred to third parties outside the
approved use cases; isn't used or transferred for purposes unrelated to the single purpose; isn't
used or transferred to determine creditworthiness or for lending.

**Privacy policy URL:** https://ensydo.com/privacy (its "Browser extension" section covers
what the extension handles).

**Test instructions** (Chrome's tab of that name): a reviewer account on app.ensydo.com, see
"Reviewer account" below.

## AMO: data collection and reviewer notes

**Data collection permissions** (the manifest's `browser_specific_settings.gecko.data_collection_permissions`,
required for new add-ons since 2025-11-03, shown by Firefox at install), as `scripts/build.ts`
writes it. Mozilla counts any data that leaves the browser, and its categories have no exception
for encrypted data or the user's own server:

```json
"data_collection_permissions": {
  "required": ["websiteContent", "browsingActivity", "personallyIdentifyingInfo", "authenticationInfo"]
}
```

- `websiteContent`: selected text and article text of saved pages.
- `browsingActivity` ("visited URLs"): the address of each saved page. Arguably website content
  only, but declaring it costs nothing and a reviewer won't flag it.
- `personallyIdentifyingInfo`: the account's email address.
- `authenticationInfo`: the login.
- No `technicalAndInteraction`: the extension sends no diagnostics (telemetry and error reports
  are off in it, `isExtension` in `apps/web/src/lib/telemetry.ts` and `report.ts`). Turning them
  on there would need it as an optional permission, checked with
  `browser.permissions.contains({ data_collection: ['technicalAndInteraction'] })`.

**Privacy policy:** AMO asks for one when an add-on sends data: https://ensydo.com/privacy
(paste the URL, or its text if AMO wants it inline).

**Source code:** AMO requires the source when the package is built or minified (Vite, esbuild).
Upload a zip of the commit's source with the build steps (the "Notes to reviewer" below), or
`web-ext sign --upload-source-code <zip>` in CI.

**Notes to reviewer** (paste):

```text
The extension is the Ensydo web app's build (SvelteKit + Vite) plus a background script (sw.js) and a
page reader (clip.js, esbuild bundle of Mozilla Readability and Turndown). Source is uploaded; it is
also public at https://gitea.schorn.me/chrschorn/ensydo (apps/extension, apps/web).

Build (Node 24 or later, pnpm 12.11.2 as in package.json's packageManager):
  pnpm install --frozen-lockfile
  pnpm --filter @ensydo/extension build
The Firefox package is apps/extension/dist-firefox (ensydo-extension-firefox.zip).

Testing: sign in on the extension's app page (it opens on first use) with the reviewer account
below. Click the toolbar icon on any article and press "Save this page": the page is saved as a
task in the Inbox, shown in the popup's Today list.

Data: page title, address and selected text/article are sent only when the user saves a page,
end-to-end encrypted (libsodium, bundled WebAssembly) to the user's Ensydo server (app.ensydo.com or
their own). No third-party services, no remote code.

Reviewer account: <email> / <password>, passphrase <passphrase>
```

## Reviewer account

Both stores' reviewers need to log in. Make a throwaway account on app.ensydo.com (password
login), set it up with a passphrase, add a couple of tasks due today, and put the three values in
Chrome's Test instructions and AMO's Notes to reviewer. Delete it after the review, or keep it for
later versions (each version is reviewed again). Never the user's own account.

## Follow-ups

Done (https://app.ensydo.com/t/kTRFycMy): the Firefox manifest above with
telemetry off in the extension, the icons (`icons/`, written by `pnpm assets`), the screenshots
(`dev/store-shots.ts`, see [listing.md](listing.md#screenshots-the-plan)) and the privacy page's
Browser extension section (`PrivacyNote.svelte`).

1. **Releasing to the stores** after the first listing exists: AMO with `web-ext sign --channel
listed --upload-source-code` in release.yaml's `extension` job (each version is reviewed, so the
   rolling unlisted .xpi stays for self-hosters); Chrome through the Chrome Web Store API (an OAuth
   client and refresh token as repo secrets), or uploading the zip by hand per release.
