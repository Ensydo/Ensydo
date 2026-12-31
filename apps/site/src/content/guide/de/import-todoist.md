---
title: Aus Todoist importieren
description: Hol dein ganzes Todoist-Konto mit deinem API-Token herüber.
order: 13
---

Ensydo liest dein Todoist-Konto direkt bei Todoist und legt deine Projekte und Aufgaben neu an. Dein
Gerät spricht direkt mit Todoist: Das Token, das du einfügst, und alles, was gelesen wird, gehen nie
über den Server von Ensydo, und das Token wird nicht gespeichert.

1. **Kopiere dein API-Token.** Öffne in Todoist **Einstellungen › Integrationen › Entwickler** und
   kopiere das **API-Token**.
2. **Lies dein Konto in Ensydo ein.** **Einstellungen › Import**, füge das Token in das Todoist-Feld
   ein und wähle **Von Todoist lesen**. Ensydo zeigt, wie viele Listen und Aufgaben es gefunden hat.
3. **Entscheide bei Listen, die du schon hast.** Heißt ein Projekt so wie eine deiner Listen,
   wählst du für jedes: **Zu meiner hinzufügen** legt seine Aufgaben in deine Liste, **Beide behalten** macht
   eine zweite Liste. Der Eingang von Todoist kommt immer in deinen Eingang.
4. **Importieren.** Mit einem Konto wird danach alles mit deinen anderen Geräten synchronisiert,
   wie jede andere Änderung auch.

> **Nur einmal importieren.** Importierst du ein zweites Mal, kommt jede Aufgabe noch einmal dazu,
> auch mit **Zu meiner hinzufügen**: Ensydo erkennt früher importierte Aufgaben nicht wieder. Willst du neu
> anfangen, lösch zuerst die importierten Listen.

## Was mitkommt

| In Todoist                                | In Ensydo                                                                            |
| ----------------------------------------- | ------------------------------------------------------------------------------------ |
| Projekte                                  | Listen                                                                               |
| Projekte mit Unterprojekten               | Bereiche; die eigenen Aufgaben des Projekts in einer Liste mit seinem Namen          |
| Projekte in der Board-Ansicht             | Listen, als Board angezeigt                                                          |
| Abschnitte                                | Abschnitte                                                                           |
| Aufgaben und Unteraufgaben                | Aufgaben und Unteraufgaben, in der Reihenfolge von Todoist                           |
| Beschreibungen                            | Beschreibungen                                                                       |
| Labels                                    | Tags                                                                                 |
| Prioritäten P1, P2, P3                    | Hoch, Mittel, Niedrig                                                                |
| Termine, Uhrzeiten                        | Termine und Uhrzeiten                                                                |
| Wiederkehrende Termine                    | Wiederholungen: täglich, wöchentlich an gewählten Tagen, monatlich, jährlich, alle n |
| `jeden!` bzw. `every!` (ab Erledigung)    | Wiederholungen, die ab dem Erledigen zählen                                          |
| Deadlines                                 | Fristen                                                                              |
| Erinnerungen vorher oder zu einer Uhrzeit | Erinnerungen                                                                         |
| Kommentare                                | Kommentare; angehängte Dateien als Links zur Kopie bei Todoist                       |
| Im letzten Jahr erledigte Aufgaben        | Erledigte Aufgaben                                                                   |

**Was nicht mitkommt:** archivierte Projekte, Projektkommentare, ortsbezogene Erinnerungen, Dauer
und wem eine Aufgabe in einem geteilten Projekt zugewiesen ist. Erledigte Aufgaben kommen nur mit,
wenn dein Todoist-Tarif das Archiv erledigter Aufgaben enthält, und nur aus den letzten 12 Monaten.
Wiederholungen, die Ensydo nicht kennt (z. B. „jeden 2. Dienstag“), kommen ohne Wiederholung
herüber, der Wortlaut aus Todoist steht in der Beschreibung der Aufgabe. Stell diese Wiederholungen
nach dem Import neu ein.

## Wenn etwas schiefgeht

- **„Todoist hat dieses Token nicht angenommen“**: Kopiere das Token noch einmal. Wenn du es in
  Todoist zurückgesetzt hast, funktioniert das alte nicht mehr.
- **„Todoist konnte nicht gelesen werden“**: Prüf deine Verbindung und versuch es noch einmal. Bis
  dahin wurde noch nichts importiert.
- **Der Import hat mittendrin abgebrochen:** Was schon importiert ist, bleibt. Lösch die Listen, die
  er angelegt hat, und importiere noch einmal, damit nichts doppelt da ist.
