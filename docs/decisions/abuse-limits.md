# Abuse limits

Per-account limits on what the server stores and takes ([sync](../architecture/sync.md),
"Limits").

- **Generous on purpose,** far above what a busy person's lists need. **Why:** they're there
  against a runaway client, a script or a stolen session, not to ration anyone.
- **Shared lists count for their owner**, like attachments count for their uploader. **Why:** the
  owner can remove a member who fills their list.
- **Edits keep 5% headroom** past the byte limit. **Why:** a full account can still tidy up.
- **Constants, not settings:** an operator who needs other numbers can ask; tests set their own
  through `Config.limits`. No migration: usage is measured from `records` and cached in memory.
