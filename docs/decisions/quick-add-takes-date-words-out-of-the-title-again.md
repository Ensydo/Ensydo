# Quick add takes date words out of the title

**The words read as a start date or repeat leave the title when they stand at its start or end**
("Call mom tomorrow 3pm" is "Call mom", "Steuer bis Freitag" is "Steuer"; a little word such a
date leaves behind, like "by", "on", "bis", "am", goes with it; "On Friday call mom" keeps its
capital: "Call mom"). In the middle they stay ("Black Friday deals", "Write the Sunday
newsletter", "Call mom tomorrow about taxes"), as do words clicked to stay text, and what's typed
when nothing else would be left. A date picked by hand (the When menu, the Android dialog) keeps
the words as typed. `QuickAdd.text` / `withoutDates` in `packages/core/src/quickadd.ts`.

**Why:** words left in the title go stale: "Send invoice yesterday" next to a Today chip reads
wrong a day later, "in 3 days" still says so a week on, and phone rows wrap. Only the edges, so a
wrong guess inside a name never eats words; what's marked at the edges is what goes.
