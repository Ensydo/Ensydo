# Someone invited again is let back in by the owner's own word

When someone leaves a list, one of the owner's devices makes a new key and marks them as gone. If another device of the owner invites them again at that moment, the mark can come after the invitation, and the person never gets a newer key: they see the list but nothing written from then on (7sJk3b7t).

- **The owner's devices note when they invited someone and when that person was gone** (`inviteTimes`, in the personal space). Invited later than gone, and still named by the server with the same public key: written back into the list.
  **Why not from the list's member record:** it is encrypted, not signed. Someone taken out still holds the key before and could write themselves back in. Only the owner's devices can write to the owner's personal space.
  **Why ask the server again:** the invitation may have been declined, or the person may have left once more. The server alone can bring nobody back, as the owner's invitation has to be the later one.
- **A mark takes the time from before the server was asked**, not from when it is written. **Why:** an invitation sent while the new key is being made is later than what the server answered.
- **Taking someone out counts as later than every invitation known**, whatever the device's clock says. **Why:** with a slow clock the removal would look older than the invitation, and the person would be let back in.
- **An invitation counts until the person holds the newest key**, then it's noted as over. **Why:** they may later be taken out by an app that writes no time, or by another owner, and an old invitation must not undo that. If the late mark arrives only after that, they stay out until they're invited again.
- **The identity generation is part of the record's ID. Why:** after a reset of the identity keys nothing from before may let anyone in.
- **Someone marked as gone by an app without this record stays out** if nothing was noted of them before. **Why:** there is no time to compare with, and staying out is the safe side; inviting them again brings them back.
