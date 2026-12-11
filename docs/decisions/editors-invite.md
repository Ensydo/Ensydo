# Editors invite

- **Owners and editors invite** people and their own agents to a list, and the lists shared inside it come along (an editor shares those on only where they're already shared inside it, never their own placement). Viewers don't invite, and **agents invite nobody**, not even as editors (`agent_cannot_invite`).
  **Why:** every member already holds the list key, so only the server's rule stood in the way; a list's people adding their own helpers is what sharing is for. Agents stay "it only sees the lists you add it to": a compromised agent's machine can't widen who reads a list.
- **Removing stays the owner's,** with the key rotation. Besides leaving, an editor may only withdraw an invitation they sent (members show `invitedBy`) and **take their own agent out** of any list. That removal rotates nothing unless they own the list: new key versions are the owner's (`kind: key` stays owner-only).
  **Why:** a rotation by an editor would need key versions from non-owners, which receivers don't take; an agent taken out loses the server's copy of the list at once, and the owner can still remove-and-rotate if needed.
- Not now: more roles (an admin who removes, read-only members). Handing a list to another owner is [Handing a list over](handing-a-list-over-make-owner.md).
  **Why:** nobody needs them yet; each needs server rules, UI and tests of its own.
