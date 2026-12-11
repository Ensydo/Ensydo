# Paid sync: plans on the hosted server, free self-hosting

Who pays and how is in [Billing accounts](billing-accounts.md),
[Payment providers](payment-providers-creem-and-google-play.md) and
[The sync trial](the-sync-trial.md); this is what a plan decides.

- **Billing is a server setting, off by default** (`ENSYDO_BILLING`). Off (every self-hosted
  server), everything syncs and the app shows no plans. On, **the lists an account owns sync only
  while its plan does**: a push leaves their records out (`PushResponse.paused`) and the client
  keeps them dirty, attachments into them get `402 sync_paused`. Pulls, sign-in, invitations, the
  personal and profile spaces and backups never wait for a plan.
  **Why:** the app must stay useful without paying; a lapse must never lose data or lock the app.
- **Lists count for their owner**, like the [abuse limits](abuse-limits.md): a member
  without a plan syncs in a paying owner's list, their own lists don't. An agent's plan is its
  person's. Invitees join free.
- **Free plans from an admin:** Settings › Server › People, for good or until a date; an
  invitation can carry one; `cli.js set-plan <email> free [<until>] | none`,
  `cli.js invite <email> --free`. `cli.js set-plan --all free` before switching billing on gives
  every existing account a free plan for good (the migration gives none, so self-hosted servers
  stay without rows).
- **Grace:** a failed payment keeps syncing 14 days (`past_due`), an ended period 3 days (a late
  webhook).
- **A paused account's synced copy is deleted 30 days after its plan ends**, like an ended
  trial's. (The deletion for paid plans isn't built yet.)
- **Payment on the web happens in the browser:** the app asks the server for a checkout or portal
  URL and opens it outside (a tab, the system browser). The Play build buys through Google Play
  only ([Buying Sync in the Play build](buying-sync-in-the-play-build.md)).
- **Servers without billing ask for support instead** (`ENSYDO_SUPPORT`, `ENSYDO_SUPPORT_URL`): a
  page in Settings (Support Ensydo), the sidebar's button ([Support Ensydo](support-ensydo-at-the-sidebar-s-bottom.md)),
  and one request as an offer banner from the third day or after 12 tasks, whichever comes first;
  either of its buttons ends it on every device. A synced switch (`supportPrompts`) hides them
  all. Never in the Play build (donations to the developer count as digital purchases there) nor
  in local mode.
