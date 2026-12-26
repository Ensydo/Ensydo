# Lists with two keys of one version mend themselves

2026-12-26 (3ogqgHkQ)

A shared list whose devices hold different keys of the same version gets a new version from its owner's app, and every member's app that may write writes what it can read again under it, without anyone doing anything. Details: [crypto-details.md](../crypto-details.md#sharing), "Two keys of one version".

**Why:** Apps up to 0.716 could make a second key of one version while a list was handed over. Each side then can't read what the other writes, and it stays so after the app is updated, as a device never replaces a key it holds. All of the content is still readable on some member's device, so the apps can put it back together.

- **A newer version rather than choosing one of the two keys:** the server can't tell which device holds which, and a device that replaced its key couldn't read its own half any more.
- **Only the owner's own failure makes a new version**, at most once in 24 hours per list and device. Nobody can ask for one; a record that doesn't open can cause one, also one put in on purpose, and the limit keeps that from going on and on.
- **The content doesn't wait until everyone holds the new key**, unlike after an ordinary rotation: a member who's away for weeks would hold it back for everyone, and those without the key can't read new edits meanwhile either. The list's own record and the member records do wait: a new device checks by them whom the key comes from.
