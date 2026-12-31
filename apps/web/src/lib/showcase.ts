/**
 * Knowing the showcase projects ("Tour") a user added, to end them. Making one, and its few hundred
 * texts, is `showcase-add.ts`, which loads on its own.
 */
export type ShowcaseLocale = 'en' | 'de';

/** The project's description, by which an untouched one is known (`findShowcase`) */
export const projectBodies: Record<ShowcaseLocale, string> = {
  en: "Real tasks to try the app on: change, complete or delete them. Each list covers one part of the app; a task's title says what to try.\n\nDone? The banner below ends the tour; **Settings › Help** starts it again.",
  de: 'Echte Aufgaben zum Ausprobieren: Ändere, erledige oder lösche sie. Jede Liste zeigt einen Teil der App; der Titel einer Aufgabe sagt, was du ausprobieren kannst.\n\nFertig? Das Banner darunter beendet den Rundgang; unter **Einstellungen › Hilfe** startest du ihn wieder.',
};

/** The saved filter's name */
export const filterNames: Record<ShowcaseLocale, string> = {
  en: 'Tour: high priority',
  de: 'Rundgang: hohe Priorität',
};

/**
 * The project's description in showcases added before the app remembered them (setting
 * `showcases`): how `findShowcase` still knows them
 */
export const legacyProjectBodies = [
  // „ändere“ small after the colon (before the German texts were gone over)
  'Echte Aufgaben zum Ausprobieren: ändere, erledige oder lösche sie. Jede Liste zeigt einen Teil der App; der Titel einer Aufgabe sagt, was du ausprobieren kannst.\n\nFertig? Das Banner darunter beendet den Rundgang; unter **Einstellungen › Hilfe** startest du ihn wieder.',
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

/** The showcase projects added, by the project's ID (synced setting `showcases`) */
export type ShowcaseRecords = Record<string, { filter: string | null }>;

interface Findable {
  lists: readonly { id: string; icon: string | null; description: string }[];
  filters: readonly { id: string; name: string; rules: { tags?: string[] } }[];
}

/**
 * Whether the list `id` is a showcase project, and if so its saved filter (null: none left).
 * Projects added before the `showcases` setting are known by their untouched description.
 */
export function findShowcase(
  view: Findable,
  records: ShowcaseRecords,
  id: string,
): { filter: string | null } | null {
  const filterThere = (f: string | null) => (f && view.filters.some((x) => x.id === f) ? f : null);
  const record = records[id];
  if (record) return { filter: filterThere(record.filter) };
  const list = view.lists.find((l) => l.id === id);
  const untouched = [...Object.values(projectBodies), ...legacyProjectBodies].includes(
    list?.description ?? '',
  );
  if (!list || list.icon !== 'lucide:sparkles' || !untouched) return null;
  const filter = view.filters.find(
    (f) =>
      [...Object.values(filterNames), ...legacyFilterNames].includes(f.name) &&
      ['tour', 'showcase'].includes(f.rules.tags?.join() ?? ''),
  );
  return { filter: filter?.id ?? null };
}

/**
 * What ending the tour of project `id` trashes: its area (the project's area when it's named like
 * the project, as addShowcase makes it and foldAreas makes one of a tour from before areas) with
 * every list in it, else the project and the lists inside it (a tour not folded yet). A project
 * moved into another area, or renamed apart from its area, takes only itself.
 */
export function showcaseLists<
  L extends { id: string; name: string; parent: string | null; kind: 'list' | 'area' },
>(lists: readonly L[], id: string): string[] {
  const project = lists.find((l) => l.id === id);
  if (!project) return [];
  const area = lists.find(
    (l) => l.id === project.parent && l.kind === 'area' && l.name === project.name,
  );
  const top = area?.id ?? project.id;
  const inside = (at: string): string[] =>
    lists.filter((l) => l.parent === at).flatMap((l) => [l.id, ...inside(l.id)]);
  return [...new Set([top, project.id, ...inside(top)])];
}
