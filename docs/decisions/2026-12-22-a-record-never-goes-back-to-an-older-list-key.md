# A record never goes back to an older list key

9RlP1tPL. Someone taken out of a list keeps its old key. Working together with the server they could write with it, and devices merged that like anyone's edit.

- **A device keeps its copy of a record when the server gives one under an older version of the list's key**, and sends its copy again where the user may write. With unsent changes here the two still merge, except for a member record.
  **Why:** none of our apps writes over a newer key with an older one: without the newer key an app can't merge the server's copy, so its push waits. Unsent changes are under the newest key whatever the server's copy was under, so there an honest edit can meet them; a member record says who gets the next key, so it takes no chances.
- **A rotation writes the member records of those who are gone again under the new key at once**, not only once everyone holds it; the others' follow with the rest of the list.
  **Why:** the removal itself is what the old key must not take back. The others wait because a device with only the older key looks in those records whether the new key comes from someone in the list; under the new key it couldn't read them and would stay on the old one.
- **A handover older than the newest key version the owner sent counts no more on any of the user's devices** (`seen` in the owner record).
  **Why:** the version a device holds isn't enough: the server can keep a key record from a new device and replay an old handover to it.
- **New records under an old key are still taken**, a new member record too.
  **Why:** apps that haven't the new key yet write them, and refusing them would lose tasks and lock out people invited around a rotation. The cost: with the old key and the server's help, a former member can still name someone new, as they could before they left.
