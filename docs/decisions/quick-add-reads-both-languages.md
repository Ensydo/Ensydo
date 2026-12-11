# Quick add reads both languages, and short or numeric forms only when they're meant

Quick add reads dates in English and German titles, and must not read words that only look like
dates ("Do" in English, "24/7"). `packages/core/src/quickadd-titles.test.ts` is the table of
titles and what they read in both language settings.

- **English and German date words are read whatever the app's language is** ("Zahnarzt morgen 15
  Uhr" in an English app, "dentist tomorrow 3pm" in a German one). The language only breaks a tie
  and sets two defaults below. **Why:** people type in either language whatever their app's is; reading only the
  app's language skipped every German date in an English app and read English titles wrong in a
  German one.
- **A dotted date is always day.month** ("12.10.", "12.10.2027", "12.10.26", with a time next to
  it: "12.10. 15 Uhr"), read by our own matcher and hidden from chrono. Without a year it needs
  its last dot ("12.10" is a price or a version) and doesn't follow a word like Release, Version,
  Kapitel, Nr. **Why:** nobody writes the month first with dots, but chrono's English reader did
  ("12.10.2027" was 10 December), and the time lost the day.
- **A slashed date follows the region, not the language** (`dayFirst`: the browser's region for
  the app's language; month first only for en-US, en-PH and English without a region). Without a
  year it counts only at the title's start or end or after "on", "by", "bis" and the like, and
  never "24/7". **Why:** "support 24/7" became "support" on 24 July, "add 3/4 cup flour" got 4
  March.
- **Two-letter German day names (Mo Di Mi Do Fr Sa So) are the day only when something says so**,
  in every setting, German included: more date words with it ("Do 15 Uhr"), a little word before
  it ("bis Do", "ab Mo"; "am" only with a capital or at the title's end, because of "I am so
  tired"), or a capital and then a dot ("Mo.") or the title's end ("Müll Do"). Lower-case "müll
  do" stays text: an accepted cost. In the When menu's field and in "{…}" they're read
  in any case (in the field only in German: "so" is on its way to "someday"). **Why:** they're
  words in both languages; read always, a German app turned "Things to do" into "Things to" on Thursday and
  dated "not so fast" Sunday.
- **A length of time is no time** ("Stretch 5 min", "Study 2h", "plank 30 sec" stay as typed;
  "in 5 min" is still a time), nor are two bare numbers ("Meeting 9-10"). "15h" for 15 Uhr goes
  with it. **Why:** the words were cut from the title and the task got a time minutes away.
- **Digits alone are no tag** ("Issue #123 fix" keeps its number; "#2026-plan" is still a tag).
- **Where nothing shows what was read, the doubtful forms stay text** (`silent`: a subtask's
  line, pasted lists, the Android app's queue): a short German day by its capital alone and a
  slashed date without a year. **Why:** quick add's chip lets a wrong read be clicked back to
  text; these places have none.
- **Every "is this a date?" rule is in one place** (`accept` in `packages/core/src/quickadd.ts`);
  chrono only says what words could mean. Its results carry no usable parser names (the German
  reader sets none), so the rules go by the words found.

## German day words and ranges

- **"übernächsten Montag" is the Monday a week after the next one, "übernächste Woche" two weeks
  from today, "kommenden Freitag" the coming one**, and the word leaves the title with the day.
  **Why:** chrono's German reader only saw "Montag", so the task got the wrong Monday and the
  title kept "übernächsten".
- **"letzten Freitag", "vergangenen Freitag" and "last friday" are the Friday before today**, as
  "gestern"/"yesterday" is the day before ([Quick add takes date words out of the title again](quick-add-takes-date-words-out-of-the-title-again.md)).
  **Why:** dates are read forward, which turned the past Friday into the coming one.
- **Weeks after a day are added to it**: "Freitag in einer Woche", "morgen in 2 Wochen", "friday
  in a week". **Why:** only the day was read, a week early.
- **"Morgen" after "Guten", "am", "jeden" and the like is the morning**, not tomorrow, and stays
  text.
- **A range of dotted dates starts on its first day and stays in the title** ("Urlaub
  24.12.-31.12.", "24.12. bis 31.12.", "24.-31.12."), wherever it stands. **Why:** a task has no
  end date, so the title is the only place that still says until when; "24.-31.12." started on
  the 31st and left "24.-" behind.
- **A little word between a repeat and its start date leaves the title with them** ("Geburtstag
  jedes Jahr ab 24.12." is "Geburtstag", "pay rent every month from friday" is "pay rent").
