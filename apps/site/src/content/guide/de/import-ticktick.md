---
title: Aus TickTick importieren
description: Hol deine Listen und Aufgaben in ein paar Minuten von TickTick herüber.
order: 11
---

Ensydo liest die Backup-Datei von TickTick und legt daraus deine Listen und Aufgaben neu an. Die
Datei wird auf deinem Gerät gelesen und verschlüsselt; so wie sie ist, geht sie nie an einen Server.

1. **Mach in TickTick ein Backup.** Öffne in der Web-App von TickTick (ticktick.com)
   **Einstellungen › Konto** und erstelle dort ein Backup („Generate Backup“). Du bekommst eine
   CSV-Datei.
2. **Öffne den Import in Ensydo.** **Einstellungen › Import**, dann **TickTick-Backup wählen…** und
   die Datei auswählen. Ensydo zeigt, wie viele Listen und Aufgaben es gefunden hat.
3. **Entscheide bei Listen, die du schon hast.** Heißt eine Liste im Backup so wie eine deiner
   Listen, wählst du für jede: **Zu meiner hinzufügen** legt die Aufgaben aus dem Backup in deine Liste,
   **Beide behalten** macht eine zweite Liste. Listen ohne Namensgleichheit werden immer neu
   angelegt.
4. **Importieren.** Mit einem Konto wird danach alles mit deinen anderen Geräten synchronisiert,
   wie jede andere Änderung auch.

> **Nur einmal importieren.** Importierst du dasselbe Backup ein zweites Mal, kommt jede Aufgabe
> noch einmal dazu, auch mit **Zu meiner hinzufügen**: Ensydo erkennt früher importierte Aufgaben nicht wieder.
> Willst du neu anfangen, lösch zuerst die importierten Listen.

## Was mitkommt

| In TickTick                               | In Ensydo                                                                            |
| ----------------------------------------- | ------------------------------------------------------------------------------------ |
| Listen                                    | Listen                                                                               |
| Ordner                                    | Bereiche mit den Listen des Ordners                                                  |
| Kanban-Spalten                            | Abschnitte                                                                           |
| Aufgaben und Unteraufgaben                | Aufgaben und Unteraufgaben                                                           |
| Checklisten                               | Checklisten, mit dem, was abgehakt ist                                               |
| Notizen (die Notiz-Einträge von TickTick) | Notizen                                                                              |
| Termine, Uhrzeiten, Zeitzonen             | Termine und Uhrzeiten                                                                |
| Erinnerungen                              | Erinnerungen                                                                         |
| Wiederholungen                            | Wiederholungen: täglich, wöchentlich an gewählten Tagen, monatlich, jährlich, alle n |
| Prioritäten                               | Prioritäten (Niedrig, Mittel, Hoch)                                                  |
| Tags                                      | Tags                                                                                 |
| Angeheftete Aufgaben                      | Angeheftete Aufgaben                                                                 |
| Erledigte Aufgaben                        | Erledigte Aufgaben                                                                   |
| „Won't Do“                                | Verworfen, zählt nicht als erledigt                                                  |

**Was nicht mitkommt:** Anhänge, Kommentare, Routinen und Fokus-Aufzeichnungen stehen nicht in
der Backup-Datei von TickTick, deshalb fehlen sie. Wiederholungen, die TickTick so beschreibt, wie
Ensydo sie nicht kennt (z. B. „jeden zweiten Dienstag im Monat“), kommen als einfache Häufigkeit
herüber. Schau dir diese Aufgaben nach dem Import an.

## Wenn etwas schiefgeht

- **„Das sieht nicht nach einem TickTick-Backup aus“**: Die Datei ist nicht die CSV-Datei aus dem
  Backup in TickTick, oder sie wurde in einer Tabellen-App geöffnet und wieder gespeichert. Lade ein
  frisches Backup herunter.
- **Der Import hat mittendrin abgebrochen:** Was schon importiert ist, bleibt. Lösch die Listen, die
  er angelegt hat, und importiere noch einmal, damit nichts doppelt da ist.
