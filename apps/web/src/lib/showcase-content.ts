/**
 * The copy of the showcase project (`showcase.ts`), in the two languages the app speaks. It lives
 * here and not in the message files: it is a few hundred short texts that belong together, and
 * the builder picks the language itself (so it can be tested for either). Keys: `<id>` is a title
 * or a name, `<id>.body` its description (Markdown). German has to have every key English has.
 * Keep it short: titles say what to try, descriptions are one to three sentences.
 */
export type ShowcaseLocale = 'en' | 'de';

const en = {
  // The area, and the list of the same name first in it
  project: 'Tour',
  'project.body':
    "Real tasks to try the app on: change, complete or delete them. Each list covers one part of the app; a task's title says what to try.\n\nDone? The banner below ends the tour; **Settings › Help** starts it again.",
  'sec.start': 'Start here',
  welcome: 'Open this task to read its description',
  'welcome.body':
    'A **task** has a title, a Markdown description and fields for date, priority, tags and more. The pin keeps it first in its list.',
  'welcome.cl1': 'Tick this line: a checklist is a quick list inside one task',
  'welcome.cl2': 'Then this one',
  'welcome.cl3': 'Edit a line by clicking its text',
  where: 'Where is everything?',
  'where.body':
    'Desktop: the sidebar, with **Lists**, **Routines** and **Calendar** switched at the top. Phone: **Browse** has your lists, Routines and Calendar. Ctrl/⌘+K finds anything.',
  routines: 'Track a habit in Routines',
  'routines.body':
    'A routine is a **Do**, **Avoid** or **Chore** you track every day, with a streak. Find **Routines** in the sidebar, or in Browse on a phone.',
  nested: 'Lists live in areas',
  'nested.body':
    'These lists are in the area *Tour*. Drag a list onto another area in the sidebar, or use **Move to area** in its menu.',
  remove: 'End the tour when you are done',
  'remove.body':
    'Tap **End the tour** in the banner at the top of the *Tour* list. The area and its lists go to the trash for 30 days.',

  // Dates & reminders
  'list.dates': 'Dates & reminders',
  'list.dates.body': 'Start dates, deadlines, repeats and the parts of **Today**.',
  'sec.starts': 'Start dates',
  today: 'Planned for today',
  'today.body':
    'A task with a **start date** shows in *Today* on that day. Change it with the **When** chip on the open task, or press `S` for today and `⇧S` for tomorrow.',
  tomorrow: 'Planned for tomorrow',
  'tomorrow.body': 'Tomorrow is in *Upcoming*, with the rest of the week.',
  soon: 'Starts in three days',
  'soon.body': '*Upcoming* groups tasks by day. Tasks without a date stay out.',
  timed: 'Starts in two days at 14:00, with a reminder',
  'timed.body':
    'A start date can have a **time** and **reminders**: this one reminds you 30 minutes before.',
  overdue: 'Overdue since yesterday',
  'overdue.body':
    'A past start date turns red, and the task shows under **Overdue** in *Today* until you move or complete it.',
  'sec.deadlines': 'Deadlines and duration',
  deadline: 'Starts today, must be done in a week',
  'deadline.body':
    'The **deadline** is separate from the start: the start says when to begin, the deadline when it is too late. Set it from **When** or with `⇧W`.',
  duration: 'Tomorrow 10:00, planned for 90 minutes',
  'duration.body': 'A **duration** makes a timed task a block in the *Calendar*.',
  'sec.repeats': 'Repeats',
  weekly: 'Repeats every Monday',
  'weekly.body': 'Completing a repeating task moves it to its next date. Try completing this one.',
  limited: 'Repeats daily, five times',
  'limited.body': 'A repeat can **end** after a number of times or on a date.',
  afterdone: 'Water the plants: every 2 weeks after you did it',
  'afterdone.body':
    'A repeat can count from the **completion day** instead of the due date, so a late task causes no catch-up.',
  'sec.views': 'Today, This Evening, Someday',
  evening: 'This Evening: something for after work',
  'evening.body':
    '*Today* has a **This Evening** part. Press `E`, or write "tonight" when you add a task.',
  someday: 'Someday: learn the ukulele',
  'someday.body': '**Someday** parks a task out of *Today* and *Anytime* until it gets a date.',
  anytime: 'Anytime: a task without a date',
  'anytime.body': 'No date: it waits in its list and in *Anytime*.',

  // Calendar
  'list.cal': 'Calendar',
  'list.cal.body': 'Tasks with a time and a duration are blocks in the **Calendar**.',
  'sec.cal': 'Tomorrow',
  cal1: 'Open Calendar and drag me to another hour',
  'cal1.body': 'Dragging a block changes its time. Drag its bottom edge to change the duration.',
  cal2: 'Lunch with Sam',
  'cal2.body': 'A plain task with a time and a duration of one hour.',
  cal3: 'Plan: drag a task without a time onto the day',
  'cal3.body':
    'Open **Plan** in the Calendar toolbar: it lists what is left to schedule. Drop a task on the day to give it a time.',

  // Organising
  'list.organising': 'Organising',
  'list.organising.body': 'Tags, priorities, subtasks, checklists, pins and finished tasks.',
  'sec.tags': 'Tags and priority',
  tag1: 'Tags can be shared by many tasks: click #tour',
  'tag1.body':
    'Add a tag in the task or type `#home` in the title. Opening a tag lists its tasks from all lists.',
  tag2: 'High priority with a tag and a date',
  'tag2.body':
    '**Priority** has four levels. The checkbox is coloured by it, and views can sort by it (keys `0`–`3`).',
  tag3: 'Nested tags: work/meeting',
  'tag3.body':
    'A slash nests a tag: `work/meeting` is inside `work`, and opening *work* includes it.',
  tag4: 'A low-priority errand',
  'tag4.body': 'The filter bar above a list shows only the tasks with a tag.',
  'sec.subtasks': 'Subtasks and checklists',
  subs: 'Plan a weekend trip (with subtasks)',
  'subs.body': '**Subtasks** are real tasks with their own dates and tags, nested under this one.',
  sub1: 'Book the train',
  sub2: 'Pack the bag',
  sub3: 'Check the weather',
  checklist: 'Shopping list (a checklist, not subtasks)',
  'checklist.body': 'A **checklist** is just lines to tick, with no dates. Add one with `X`.',
  'checklist.cl1': 'Oat milk',
  'checklist.cl2': 'Bread',
  'checklist.cl3': 'Tomatoes',
  'checklist.cl4': 'Coffee',
  'sec.states': 'Pinned and finished',
  pinned: 'Pinned: stays at the top of its list',
  'pinned.body': 'Pin a task with `P` or from **⋯**: it stays first, whatever the sort.',
  done: 'Completed tasks fold away',
  'done.body': 'Completed tasks wait in **Completed** for a while. Untick one to bring it back.',

  // Notes & comments
  'list.notes': 'Notes & comments',
  'list.notes.body': 'Markdown, notes, comments and sharing.',
  'sec.writing': 'Writing',
  markdown: 'Descriptions understand Markdown',
  'markdown.body':
    '# A heading\n\nText in **bold**, *italic* and `code`, a [link](https://example.com), and lists:\n\n- apples\n- pears\n\n1. first\n2. second\n\n> A quote\n\nTick boxes with `- [ ]` also work.',
  note: 'A note is an item without a checkbox',
  'note.body':
    'Notes are for things to keep: ideas, minutes, a recipe. They have tags and a description, but nothing to complete. Press `N` to add one.',
  attach: 'Attach files to a task',
  'attach.body':
    'Drop files into a task, or share them from your phone. They are encrypted on your device before upload.',
  'sec.together': 'Together',
  comments: 'Comments keep the discussion with the task',
  'comments.body': 'The comments are below the description. They can have files.',
  'comment.1': 'Comments are encrypted like the rest. Only people in the list can read them.',
  'comment.2': 'Mark a task as read by opening it: unread comments show a dot.',
  share: 'Share a list with someone',
  'share.body':
    "Use **Share** in a list's menu. Members see the same tasks, can be assigned tasks and comment. The tour stays yours until you share it.",

  // Board
  'list.board': 'Board',
  'list.board.body':
    'This list shows its sections as **columns**. Drag a card to another column; change the layout in the list menu.',
  'sec.ideas': 'Ideas',
  'sec.doing': 'Doing',
  'sec.finished': 'Finished',
  card1: 'Drag me to the next column',
  'card1.body': 'Cards show date, tags and subtask count. The list decides which.',
  card2: 'Add a card with the + at the bottom of a column',
  'card2.body': 'Columns are sections: rename them, or add more with the + at the right edge.',
  card3: 'Working on it',
  'card3.body': 'Dates and priorities work here too.',
  card4: 'Finished cards collect in the last column',
  'card4.body': "Completed tasks can be hidden in the list's view settings.",

  // Keyboard & quick add
  'list.keys': 'Keyboard & quick add',
  'list.keys.body': 'Shortcuts, the command palette and typing a task in one line.',
  'list.quick': 'Quick add',
  'list.quick.body': 'A whole task typed in one line, dates, tags and all.',
  'sec.keyboard': 'Keyboard and command palette',
  palette: 'Press Ctrl/⌘+K and type a few letters',
  'palette.body': '**Search** finds tasks, lists and tags. The same box runs commands.',
  commands: 'Type > in the palette to see all commands',
  'commands.body': 'Commands open a view, add a task, or act on the open task.',
  newkeys: 'Press T for a new task, N for a note, H for a routine',
  'newkeys.body': 'With nothing open, these add to the list you are in. `F` filters it.',
  keys: 'Open a task, then press C, S, ⇧S or 0–3',
  'keys.body':
    '`C` completes, `S` today, `⇧S` tomorrow, `E` this evening, `W` When, `⇧W` deadline, `0`–`3` priority, `M` moves it. `?` shows every shortcut.',
  'sec.quick': 'Quick add',
  quick1: 'Add a task: "Call mum tomorrow 5pm #home !high {fri}"',
  'quick1.body':
    'Write a date or time, `#tag`, `!high`, `!medium` or `!low`, `~List`, and a deadline in braces: `{fri}`.',
  quick2: 'Add a task: "Pay rent every month"',
  'quick2.body': 'Repeats work too: "every monday", "every 2 weeks", "daily".',
  quick3: 'Add a task: "Cinema tonight ~Tour"',
  'quick3.body': '"tonight" puts it in *This Evening*. `~Tour` files it in a list by name.',

  // Saved filter
  filter: 'Tour: high priority',
} as const;

const de: Record<keyof typeof en, string> = {
  project: 'Rundgang',
  'project.body':
    'Echte Aufgaben zum Ausprobieren: ändere, erledige oder lösche sie. Jede Liste zeigt einen Teil der App; der Titel einer Aufgabe sagt, was du ausprobieren kannst.\n\nFertig? Das Banner darunter beendet den Rundgang; unter **Einstellungen › Hilfe** startest du ihn wieder.',
  'sec.start': 'Hier anfangen',
  welcome: 'Öffne diese Aufgabe und lies die Beschreibung',
  'welcome.body':
    'Eine **Aufgabe** hat einen Titel, eine Beschreibung in Markdown und Felder für Datum, Priorität, Tags und mehr. Die Stecknadel hält sie oben in ihrer Liste.',
  'welcome.cl1': 'Hake diese Zeile ab: eine Checkliste ist eine schnelle Liste in einer Aufgabe',
  'welcome.cl2': 'Dann diese',
  'welcome.cl3': 'Klicke auf den Text einer Zeile, um sie zu ändern',
  where: 'Wo ist was?',
  'where.body':
    'Desktop: die Seitenleiste, oben mit dem Umschalter **Listen**, **Routinen** und **Kalender**. Handy: In **Übersicht** findest du Listen, Routinen und Kalender. Strg/⌘+K findet alles.',
  routines: 'Verfolge eine Gewohnheit in Routinen',
  'routines.body':
    'Eine Routine ist etwas zum **Tun**, **Vermeiden** oder eine **Pflicht**, die du täglich festhältst, mit Serie. **Routinen** findest du in der Seitenleiste, am Handy in der Übersicht.',
  nested: 'Listen liegen in Bereichen',
  'nested.body':
    'Diese Listen liegen im Bereich *Rundgang*. Ziehe eine Liste in der Seitenleiste auf einen anderen Bereich oder wähle in ihrem Menü **In Bereich verschieben**.',
  remove: 'Beende den Rundgang, wenn du fertig bist',
  'remove.body':
    'Tippe im Banner oben in der Liste *Rundgang* auf **Rundgang beenden**. Der Bereich und seine Listen liegen 30 Tage im Papierkorb.',

  'list.dates': 'Termine & Erinnerungen',
  'list.dates.body': 'Startdaten, Fristen, Wiederholungen und die Teile von **Heute**.',
  'sec.starts': 'Startdaten',
  today: 'Für heute geplant',
  'today.body':
    'Eine Aufgabe mit **Startdatum** erscheint an diesem Tag in *Heute*. Ändere es mit dem Chip **Wann** in der offenen Aufgabe, oder drücke `S` für heute und `⇧S` für morgen.',
  tomorrow: 'Für morgen geplant',
  'tomorrow.body': 'Morgen steht in *Demnächst*, mit dem Rest der Woche.',
  soon: 'Beginnt in drei Tagen',
  'soon.body': '*Demnächst* gruppiert nach Tagen. Aufgaben ohne Datum fehlen dort.',
  timed: 'Beginnt in zwei Tagen um 14:00, mit Erinnerung',
  'timed.body':
    'Ein Startdatum kann eine **Uhrzeit** und **Erinnerungen** haben: Diese erinnert dich 30 Minuten vorher.',
  overdue: 'Seit gestern überfällig',
  'overdue.body':
    'Ein vergangenes Startdatum wird rot, und die Aufgabe steht in *Heute* unter **Überfällig**, bis du sie verschiebst oder erledigst.',
  'sec.deadlines': 'Fristen und Dauer',
  deadline: 'Beginnt heute, muss in einer Woche fertig sein',
  'deadline.body':
    'Die **Frist** ist vom Start unabhängig: Der Start sagt, wann du anfängst, die Frist, wann es zu spät ist. Setze sie über **Wann** oder mit `⇧W`.',
  duration: 'Morgen 10:00, 90 Minuten eingeplant',
  'duration.body': 'Eine **Dauer** macht eine Aufgabe mit Uhrzeit zum Block im *Kalender*.',
  'sec.repeats': 'Wiederholungen',
  weekly: 'Wiederholt sich jeden Montag',
  'weekly.body':
    'Erledigst du eine wiederkehrende Aufgabe, rückt sie zum nächsten Datum vor. Erledige diese einmal.',
  limited: 'Wiederholt sich täglich, fünfmal',
  'limited.body': 'Eine Wiederholung kann nach einer Anzahl oder an einem Datum **enden**.',
  afterdone: 'Pflanzen gießen: alle 2 Wochen nach dem Erledigen',
  'afterdone.body':
    'Eine Wiederholung kann ab dem **Tag des Erledigens** zählen statt ab dem Fälligkeitsdatum, damit nichts nachzuholen ist.',
  'sec.views': 'Heute, Heute Abend, Irgendwann',
  evening: 'Heute Abend: etwas für nach der Arbeit',
  'evening.body':
    '*Heute* hat einen Teil **Heute Abend**. Drücke `E` oder schreibe beim Anlegen "heute Abend".',
  someday: 'Irgendwann: Ukulele lernen',
  'someday.body':
    '**Irgendwann** parkt eine Aufgabe außerhalb von *Heute* und *Jederzeit*, bis sie ein Datum bekommt.',
  anytime: 'Jederzeit: eine Aufgabe ohne Datum',
  'anytime.body': 'Kein Datum: Sie wartet in ihrer Liste und in *Jederzeit*.',

  'list.cal': 'Kalender',
  'list.cal.body': 'Aufgaben mit Uhrzeit und Dauer sind Blöcke im **Kalender**.',
  'sec.cal': 'Morgen',
  cal1: 'Öffne den Kalender und zieh mich auf eine andere Stunde',
  'cal1.body':
    'Ziehst du einen Block, ändert sich seine Uhrzeit. Ziehe an der Unterkante, um die Dauer zu ändern.',
  cal2: 'Mittagessen mit Sam',
  'cal2.body': 'Eine einfache Aufgabe mit Uhrzeit und einer Stunde Dauer.',
  cal3: 'Plan: zieh eine Aufgabe ohne Uhrzeit auf den Tag',
  'cal3.body':
    'Öffne **Plan** in der Kalender-Leiste: Dort steht, was noch einzuplanen ist. Lege eine Aufgabe auf den Tag, um ihr eine Uhrzeit zu geben.',

  'list.organising': 'Ordnen',
  'list.organising.body':
    'Tags, Prioritäten, Unteraufgaben, Checklisten, Anheften und erledigte Aufgaben.',
  'sec.tags': 'Tags und Priorität',
  tag1: 'Viele Aufgaben können denselben Tag haben: klicke auf #tour',
  'tag1.body':
    'Füge einen Tag in der Aufgabe hinzu oder tippe `#zuhause` in den Titel. Ein Tag zeigt seine Aufgaben aus allen Listen.',
  tag2: 'Hohe Priorität mit Tag und Datum',
  'tag2.body':
    'Die **Priorität** hat vier Stufen. Das Kästchen ist danach gefärbt, und Ansichten können danach sortieren (Tasten `0`–`3`).',
  tag3: 'Verschachtelte Tags: work/meeting',
  'tag3.body':
    'Ein Schrägstrich verschachtelt einen Tag: `work/meeting` liegt in `work`, und *work* zeigt ihn mit an.',
  tag4: 'Ein Botengang mit niedriger Priorität',
  'tag4.body': 'Die Filterleiste über einer Liste zeigt nur die Aufgaben mit einem Tag.',
  'sec.subtasks': 'Unteraufgaben und Checklisten',
  subs: 'Wochenendausflug planen (mit Unteraufgaben)',
  'subs.body':
    '**Unteraufgaben** sind echte Aufgaben mit eigenen Daten und Tags, unter dieser eingerückt.',
  sub1: 'Zugfahrkarte buchen',
  sub2: 'Tasche packen',
  sub3: 'Wetter prüfen',
  checklist: 'Einkaufsliste (eine Checkliste, keine Unteraufgaben)',
  'checklist.body':
    'Eine **Checkliste** sind nur Zeilen zum Abhaken, ohne Daten. Füge eine mit `X` hinzu.',
  'checklist.cl1': 'Hafermilch',
  'checklist.cl2': 'Brot',
  'checklist.cl3': 'Tomaten',
  'checklist.cl4': 'Kaffee',
  'sec.states': 'Angeheftet und erledigt',
  pinned: 'Angeheftet: bleibt oben in der Liste',
  'pinned.body': 'Hefte eine Aufgabe mit `P` oder über **⋯** an: Sie steht immer zuerst.',
  done: 'Erledigte Aufgaben klappen weg',
  'done.body':
    'Erledigte Aufgaben warten eine Weile unter **Erledigt**. Nimm den Haken weg, um sie zurückzuholen.',

  'list.notes': 'Notizen & Kommentare',
  'list.notes.body': 'Markdown, Notizen, Kommentare und Teilen.',
  'sec.writing': 'Schreiben',
  markdown: 'Beschreibungen verstehen Markdown',
  'markdown.body':
    '# Eine Überschrift\n\nText in **fett**, *kursiv* und `Code`, ein [Link](https://example.com) und Listen:\n\n- Äpfel\n- Birnen\n\n1. erstens\n2. zweitens\n\n> Ein Zitat\n\nAuch Kästchen mit `- [ ]` funktionieren.',
  note: 'Eine Notiz ist ein Eintrag ohne Kästchen',
  'note.body':
    'Notizen sind zum Aufbewahren: Ideen, Protokolle, ein Rezept. Sie haben Tags und eine Beschreibung, aber nichts zu erledigen. Drücke `N`, um eine anzulegen.',
  attach: 'Hänge Dateien an eine Aufgabe',
  'attach.body':
    'Ziehe Dateien in eine Aufgabe oder teile sie vom Handy. Sie werden vor dem Hochladen auf deinem Gerät verschlüsselt.',
  'sec.together': 'Gemeinsam',
  comments: 'Kommentare halten die Diskussion bei der Aufgabe',
  'comments.body': 'Die Kommentare stehen unter der Beschreibung. Sie können Dateien enthalten.',
  'comment.1':
    'Kommentare sind wie der Rest verschlüsselt. Nur Mitglieder der Liste können sie lesen.',
  'comment.2':
    'Öffne eine Aufgabe, um sie als gelesen zu markieren: Ungelesenes zeigt einen Punkt.',
  share: 'Teile eine Liste mit jemandem',
  'share.body':
    'Nutze **Teilen** im Menü einer Liste. Mitglieder sehen dieselben Aufgaben, können Aufgaben zugewiesen bekommen und kommentieren. Der Rundgang bleibt deiner, bis du ihn teilst.',

  'list.board': 'Board',
  'list.board.body':
    'Diese Liste zeigt ihre Abschnitte als **Spalten**. Ziehe eine Karte in eine andere Spalte; das Layout änderst du im Listenmenü.',
  'sec.ideas': 'Ideen',
  'sec.doing': 'In Arbeit',
  'sec.finished': 'Fertig',
  card1: 'Zieh mich in die nächste Spalte',
  'card1.body': 'Karten zeigen Datum, Tags und Zahl der Unteraufgaben. Die Liste stellt ein, was.',
  card2: 'Füge mit dem + unten in einer Spalte eine Karte hinzu',
  'card2.body':
    'Spalten sind Abschnitte: Benenne sie um oder füge mit dem + am rechten Rand weitere hinzu.',
  card3: 'Daran arbeite ich',
  'card3.body': 'Daten und Prioritäten funktionieren auch hier.',
  card4: 'Fertige Karten sammeln sich in der letzten Spalte',
  'card4.body': 'Erledigte Aufgaben lassen sich in den Ansichtseinstellungen der Liste ausblenden.',

  'list.keys': 'Tastatur & Schnelleingabe',
  'list.keys.body': 'Tastenkürzel, die Befehlspalette und eine Aufgabe in einer Zeile tippen.',
  'list.quick': 'Schnelleingabe',
  'list.quick.body': 'Eine ganze Aufgabe in einer Zeile, mit Datum, Tags und allem.',
  'sec.keyboard': 'Tastatur und Befehlspalette',
  palette: 'Drücke Strg/⌘+K und tippe ein paar Buchstaben',
  'palette.body':
    'Die **Suche** findet Aufgaben, Listen und Tags. Dasselbe Feld führt Befehle aus.',
  commands: 'Tippe > in der Palette, um alle Befehle zu sehen',
  'commands.body':
    'Befehle öffnen eine Ansicht, legen eine Aufgabe an oder wirken auf die offene Aufgabe.',
  newkeys: 'Drücke T für eine neue Aufgabe, N für eine Notiz, H für eine Routine',
  'newkeys.body': 'Ist nichts offen, landen sie in der Liste, in der du bist. `F` filtert sie.',
  keys: 'Öffne eine Aufgabe und drücke C, S, ⇧S oder 0–3',
  'keys.body':
    '`C` erledigt, `S` heute, `⇧S` morgen, `E` heute Abend, `W` Wann, `⇧W` Frist, `0`–`3` Priorität, `M` verschiebt. `?` zeigt alle Tastenkürzel.',
  'sec.quick': 'Schnelleingabe',
  quick1: 'Aufgabe anlegen: "Mama anrufen morgen 17 Uhr #zuhause !hoch {Freitag}"',
  'quick1.body':
    'Schreibe Datum oder Uhrzeit, `#tag`, `!hoch`, `!mittel` oder `!niedrig`, `~Liste` und eine Frist in Klammern: `{Freitag}`.',
  quick2: 'Aufgabe anlegen: "Miete zahlen jeden Monat"',
  'quick2.body': 'Auch Wiederholungen gehen: "jeden Montag", "alle 2 Wochen", "täglich".',
  quick3: 'Aufgabe anlegen: "Kino heute Abend ~Rundgang"',
  'quick3.body':
    '"heute Abend" legt sie in *Heute Abend*. `~Rundgang` legt sie in eine Liste nach Namen.',

  filter: 'Rundgang: hohe Priorität',
};

export const showcaseContent: Record<ShowcaseLocale, Record<keyof typeof en, string>> = { en, de };
export type ShowcaseKey = keyof typeof en;

/**
 * A touch screen with no keyboard (`keyboard: false`): what the copy says instead where it talks
 * about keys or clicks (Pg20egZv). Same keys, only those that differ.
 */
export const showcaseTouch: Record<ShowcaseLocale, Partial<Record<ShowcaseKey, string>>> = {
  en: {
    'welcome.cl3': 'Edit a line by tapping its text',
    'where.body':
      '**Browse** has your lists, Routines and Calendar. On a desktop it is the sidebar, with Lists, Routines and Calendar switched at the top.',
    'nested.body':
      "These lists are in the area *Tour*. Choose **Move to area** in a list's menu to move one.",
    'today.body':
      'A task with a **start date** shows in *Today* on that day. Change it with the **When** chip on the open task.',
    'deadline.body':
      'The **deadline** is separate from the start: the start says when to begin, the deadline when it is too late. Set it from **When**.',
    'evening.body': '*Today* has a **This Evening** part. Write "tonight" when you add a task.',
    'checklist.body': 'A **checklist** is just lines to tick, with no dates. Add one from **⋯**.',
    'pinned.body': 'Pin a task from **⋯**: it stays first, whatever the sort.',
    'note.body':
      'Notes are for things to keep: ideas, minutes, a recipe. They have tags and a description, but nothing to complete.',
    tag1: 'Tags can be shared by many tasks: tap #tour',
    'tag2.body':
      '**Priority** has four levels. The checkbox is coloured by it, and views can sort by it.',
  },
  de: {
    'welcome.cl3': 'Tippe auf den Text einer Zeile, um sie zu ändern',
    'where.body':
      'In der **Übersicht** findest du Listen, Routinen und Kalender. Am Desktop ist es die Seitenleiste, oben mit dem Umschalter Listen, Routinen und Kalender.',
    'nested.body':
      'Diese Listen liegen im Bereich *Rundgang*. Wähle im Menü einer Liste **In Bereich verschieben**, um eine zu verschieben.',
    'today.body':
      'Eine Aufgabe mit **Startdatum** erscheint an diesem Tag in *Heute*. Ändere es mit dem Chip **Wann** in der offenen Aufgabe.',
    'deadline.body':
      'Die **Frist** ist vom Start unabhängig: Der Start sagt, wann du anfängst, die Frist, wann es zu spät ist. Setze sie über **Wann**.',
    'evening.body': '*Heute* hat einen Teil **Heute Abend**. Schreibe beim Anlegen "heute Abend".',
    'checklist.body':
      'Eine **Checkliste** sind nur Zeilen zum Abhaken, ohne Daten. Füge eine über **⋯** hinzu.',
    'pinned.body': 'Hefte eine Aufgabe über **⋯** an: Sie steht immer zuerst.',
    'note.body':
      'Notizen sind zum Aufbewahren: Ideen, Protokolle, ein Rezept. Sie haben Tags und eine Beschreibung, aber nichts zu erledigen.',
    tag1: 'Viele Aufgaben können denselben Tag haben: tippe auf #tour',
    'tag2.body':
      'Die **Priorität** hat vier Stufen. Das Kästchen ist danach gefärbt, und Ansichten können danach sortieren.',
  },
};

/**
 * The project's description in showcases added before the app remembered them (setting
 * `showcases`): how `findShowcase` still knows them
 */
export const legacyProjectBodies = [
  // "Each list in this area" (older text, before the shorter tour copy)
  "Real tasks to try the app on: change, complete or delete them. Each list in this area covers one part of the app; each task's title says what to try, its description explains the feature.\n\nDone? The banner below ends the tour; **Settings › Help** starts it again.",
  'Echte Aufgaben zum Ausprobieren: ändere, erledige oder lösche sie. Jede Liste hier zeigt einen Teil der App; der Titel jeder Aufgabe sagt, was du ausprobieren kannst, die Beschreibung erklärt die Funktion.\n\nFertig? Das Banner darunter beendet den Rundgang; unter **Einstellungen › Hilfe** startest du ihn wieder.',
  // "Each list inside" (older text, from before lists were in an area)
  "Real tasks to try the app on: change, complete or delete them. Each list inside covers one area; each task's title says what to try, its description explains the feature.\n\nDone? The banner below ends the tour; **Settings › Help** starts it again.",
  'Echte Aufgaben zum Ausprobieren: ändere, erledige oder lösche sie. Jede Liste darin zeigt einen Bereich; der Titel jeder Aufgabe sagt, was du ausprobieren kannst, die Beschreibung erklärt die Funktion.\n\nFertig? Das Banner darunter beendet den Rundgang; unter **Einstellungen › Hilfe** startest du ihn wieder.',
  // "End the tour at the top of this list" (older text; 7PC9CFC9)
  'A tour of the app, made of real tasks you can change, complete and delete.\n\nEvery **list inside** this project covers one area; every task says in its title what to try and explains the feature in its description. Dates are relative to the day it was added.\n\nDone with it? **End the tour** at the top of this list moves it all to the trash, its filter too. You can start it again from **Settings › Help** any time.',
  'Eine Tour durch die App, aus echten Aufgaben, die du ändern, erledigen und löschen kannst.\n\nJede **Liste in diesem Projekt** zeigt einen Bereich; der Titel jeder Aufgabe sagt, was du ausprobieren kannst, und die Beschreibung erklärt die Funktion. Die Daten sind relativ zum Tag, an dem das Projekt angelegt wurde.\n\nFertig damit? **Rundgang beenden** oben in dieser Liste legt alles in den Papierkorb, auch seinen Filter. Unter **Einstellungen › Hilfe** kannst du ihn jederzeit wieder starten.',
  // Named Showcase (older text; NDThBpTl)
  'A tour of the app, made of real tasks you can change, complete and delete.\n\nEvery **list inside** this project covers one area; every task says in its title what to try and explains the feature in its description. Dates are relative to the day it was added.\n\nDone with it? **Remove showcase** at the top of this list moves it all to the trash, its filter too. You can add it again from **Settings › Help** any time.',
  'Eine Tour durch die App, aus echten Aufgaben, die du ändern, erledigen und löschen kannst.\n\nJede **Liste in diesem Projekt** zeigt einen Bereich; der Titel jeder Aufgabe sagt, was du ausprobieren kannst, und die Beschreibung erklärt die Funktion. Die Daten sind relativ zum Tag, an dem das Projekt angelegt wurde.\n\nFertig damit? **Showcase entfernen** oben in dieser Liste legt alles in den Papierkorb, auch ihren Filter. Unter **Einstellungen › Hilfe** kannst du sie jederzeit wieder hinzufügen.',
  'A tour of the app, made of real tasks you can change, complete and delete.\n\nEvery **list inside** this project covers one area; every task says in its title what to try and explains the feature in its description. Dates are relative to the day it was added.\n\nDone with it? Open the list menu (⋯) and delete the project. You can add it again from the **Help** menu any time.',
  'Eine Tour durch die App, aus echten Aufgaben, die du ändern, erledigen und löschen kannst.\n\nJede **Liste in diesem Projekt** zeigt einen Bereich; der Titel jeder Aufgabe sagt, was du ausprobieren kannst, und die Beschreibung erklärt die Funktion. Die Daten sind relativ zum Tag, an dem das Projekt angelegt wurde.\n\nFertig damit? Öffne das Listenmenü (⋯) und lösche das Projekt. Über das Menü **Hilfe** kannst du es jederzeit wieder hinzufügen.',
];

/** The saved filter's name in showcases added before it was the Tour */
export const legacyFilterNames = ['Showcase: high priority', 'Showcase: hohe Priorität'];
