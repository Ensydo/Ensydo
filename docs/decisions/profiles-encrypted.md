# Profiles are encrypted

- **Profiles (name, picture, letters, colour) live encrypted in a profile space per user, read-only for the people they share lists with.** The key travels like a list key (share kind `profile`), accepted without asking. See also [A profile's key serves only its profile](a-profile-s-key-serves-only-its-profile.md).
  **Why:** it keeps the promise that the server sees no content, and reuses list sharing (keys, sealing, members) without new crypto. Someone you've never shared with sees only your email.
