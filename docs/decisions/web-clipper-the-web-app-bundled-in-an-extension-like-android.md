# Web clipper: the web app bundled in an extension, like Android

> **Superseded** in part by [Browser extension](../architecture/extension.md): Firefox is supported now, with a background script and an iframe in place of the service worker and offscreen document.

- **The browser extension is the web app's build plus a service worker,** with the Android app's snapshot and queue in `chrome.storage` and its background page in an offscreen document ([Browser extension](../architecture/extension.md)).
  **Why:** as much reuse as possible. Login, passphrase, unlock, sync and the queue's task creation are the existing code; a separate client on core (like the CLI) would have needed its own login and unlock screens.
- **A Save button saves:** the popup opens with a prominent "Save this page" button at the top (focused, so the shortcut then Enter saves); it saves with the default date (Today) and list (Inbox); dates and Undo are one more click, and a page saved before isn't saved again.
  **Why:** opening the popup to look at Today shouldn't add the page.
- **The popup never waits for crypto or the network:** it shows the snapshot and queues.
- Chromium only for now (`chrome.offscreen`); Firefox would need its event page instead.
