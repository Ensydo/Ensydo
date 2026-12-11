# Compatibility may break, data may not

- **Our own apps don't need to stay compatible with each other** (web, Android, CLI, server): a format change may need every client updated, and an old Android build or CLI may stop syncing until it is. **Data must not be lost:** format changes migrate what's there (a Postgres migration, or the clients converting records), never drop it.
  **Why:** instances hold real data, while keeping old clients working forever is effort that buys little.
