# Decisions

One file per decision in [decisions/](decisions/), named `<slug>.md` after its title. Each says why, so we can tell later whether it still holds.

- **Finding one:** `ls docs/decisions/` or `git grep` across them.
- **Writing one:** a new file, headed `# <title>`, each point with a **Why:**. Never append to another decision's file for a new decision, and don't make an index of them (a shared file is what every parallel change collides on).
- **Replacing one:** if the new decision replaces an old one entirely, delete the old file and update links to it. If it replaces only part, edit the old file so it says what holds today and link the new one.
