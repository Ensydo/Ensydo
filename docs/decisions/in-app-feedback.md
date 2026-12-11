# In-app feedback goes to app.ensydo.com, with a reply key on the device

- **Send feedback** (Settings › Help, the account menu, a problem banner's Tell us) sends one
  message, an optional screenshot (≤ 2 MB) and, on by default, device info (version, platform,
  device, language, local or synced, the last 20 redacted client errors), shown first under "See
  what's sent". **Why:** people should tell us "it has bug xyz" in the app, not in a store review.
- **It always goes to the server that takes feedback** (`ENSYDO_FEEDBACK`, on by default only on
  app.ensydo.com), never to a self-hosted server or a dev instance: the apps send to their default
  server, the web app to its own server if that takes feedback, else to app.ensydo.com, from any
  origin, without cookies. Local mode sends nothing else, and this only when the user taps Send.
  **Why:** feedback is about the app, and self-hosters don't receive it.
- **A reply key of 32 random bytes stays on the device; the server keeps its SHA-256** and answers
  the threads of that key. The app asks for replies at its start, at most every 6 hours, only while
  a thread is open (no reply yet, or one in the last 30 days), and once a minute while Settings ›
  Help is open. Signed in on that server, the account (and its email) goes along; otherwise an
  optional typed email. Logging out of an account forgets the key and the threads (local mode's
  Log out keeps them). **Why:** replies without an account, and nothing sent once a thread is over.
- **No IP addresses are stored**; 5 messages per address and hour, counted in memory. Feedback is
  in the database, never in telemetry. Threads go 180 days after their last message. **Why:** the
  feedback sheet's privacy promises.
- **One dot on the avatar, whatever it's for** (a new version, a reply, new feedback for an
  admin), and a dot on the menu item it's for.
- **Agents only draft, never send:** an admin allows an agent with "May read feedback and write
  drafts"; `ensydo feedback ls/show/draft` has no send. Sending, marking fixed and closing are for
  admins signed in themselves, never an agent or an API key. One email per new thread to the
  admins, holding only a link.
