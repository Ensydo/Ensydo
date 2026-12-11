# Decisions

One file per decision in [decisions/](decisions/), named `<slug>.md` after its title. Each says why, so we can tell later whether it still holds.

- **Finding one:** `ls docs/decisions/` or `git grep` across them.
- **Writing one:** a new file, headed `# <title>`, each point with a **Why:**. Never append to another decision's file for a new decision, and don't make an index of them (a shared file is what every parallel change collides on).
- **Replacing one:** keep the old file and say so at its top, under the title: `> **Superseded** by [<title>](<file>.md): <what changed>.` (or `> **Superseded in part** by …` with the part). The old reasoning stays readable; the note says what holds today.
