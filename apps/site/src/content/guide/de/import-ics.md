---
title: Kalenderaufgaben importieren (.ics)
description: Hol Aufgaben aus Nextcloud Tasks, Tasks.org, Thunderbird oder einer anderen CalDAV-App herüber.
order: 14
---

Apps, die Aufgaben in einem Kalender speichern (Nextcloud Tasks, Tasks.org, Thunderbird, alles, was
über CalDAV oder DAVx⁵ synchronisiert), können sie als iCalendar-Datei (`.ics`) exportieren. Ensydo
liest diese Dateien und macht aus jeder eine Liste. Die Dateien werden auf deinem Gerät gelesen und
verschlüsselt; so wie sie sind, gehen sie nie an einen Server.

1. **Exportiere die Aufgabenliste.**
   - **Nextcloud:** Öffne in der Kalender-App das **⋯**-Menü der Aufgabenliste und wähle
     **Exportieren** (oder **Herunterladen** im Listenmenü der Aufgaben-App).
   - **Thunderbird:** Klick mit der rechten Maustaste auf den Aufgabenkalender, wähle
     **Exportieren…** und speichere ihn als iCalendar-Datei.
   - **Andere Apps:** Such nach etwas wie „Kalender exportieren“ oder „Als .ics exportieren“. Ein
     Export über die Webseite deines CalDAV-Servers geht auch.
2. **Öffne den Import in Ensydo.** **Einstellungen › Import**, dann **.ics-Dateien wählen…** und
   eine oder mehrere Dateien auswählen. Ensydo zeigt, wie viele Listen und Aufgaben es gefunden hat.
   Eine Datei, die kein Kalender ist oder nur Termine enthält, wird in einer Meldung genannt; die
   anderen Dateien werden trotzdem gelesen.
3. **Entscheide bei Listen, die du schon hast.** Aus einer Datei wird eine Liste mit dem Namen des
   Kalenders (oder der Datei). Hast du schon eine Liste mit diesem Namen, wähl **Zu meiner hinzufügen** oder
   **Beide behalten**.
4. **Importieren.** Mit einem Konto wird danach alles mit deinen anderen Geräten synchronisiert,
   wie jede andere Änderung auch.

> **Nur einmal importieren.** Importierst du dieselbe Datei ein zweites Mal, kommt jede Aufgabe noch
> einmal dazu: Ensydo erkennt früher importierte Aufgaben nicht wieder. Willst du neu anfangen, lösch
> zuerst die importierten Listen.

## Was mitkommt

| In der .ics-Datei                | In Ensydo                                                                                                                     |
| -------------------------------- | ----------------------------------------------------------------------------------------------------------------------------- |
| Der Kalender (die Aufgabenliste) | Eine Liste                                                                                                                    |
| Aufgaben und Unteraufgaben       | Aufgaben und Unteraufgaben                                                                                                    |
| Titel und Beschreibung           | Titel und Beschreibung (mit dem Link und dem Ort der Aufgabe)                                                                 |
| Startdatum                       | Startdatum                                                                                                                    |
| Fälligkeitsdatum                 | Frist                                                                                                                         |
| Zeitzonen                        | Uhrzeiten in der Zeitzone deines Geräts                                                                                       |
| Erinnerungen                     | Erinnerungen vor dem Start oder vor der Frist                                                                                 |
| Wiederholungen                   | Wiederholungen: täglich, wöchentlich an gewählten Tagen, monatlich, jährlich, alle n, eine Anzahl Mal oder bis zu einem Datum |
| Priorität (1–9)                  | Hoch (1–4), Mittel (5), Niedrig (6–9)                                                                                         |
| Kategorien                       | Tags                                                                                                                          |
| Erledigt                         | Erledigt                                                                                                                      |
| Abgebrochen                      | Verworfen, zählt nicht als erledigt                                                                                           |
| Eigene Reihenfolge (Nextcloud)   | Dieselbe Reihenfolge                                                                                                          |

**Was nicht mitkommt:** Termine (gelesen werden nur Aufgaben), Anhänge und Farben einzelner
Aufgaben. Eine wiederkehrende Aufgabe, die nur ein Fälligkeitsdatum hat, beginnt an diesem Tag, denn
Wiederholungen verschieben in Ensydo das Startdatum. Wiederholungen, die Ensydo nicht kennt (z. B.
„jeden zweiten Donnerstag im Monat“), kommen als einfache Häufigkeit herüber, die ursprüngliche
Regel steht in der Beschreibung. Schau dir diese Aufgaben nach dem Import an.

## Wenn etwas schiefgeht

- **„… ist keine iCalendar-Datei (.ics)“**: Die Datei ist kein `.ics`-Export, oder sie ist
  unvollständig. Exportiere sie noch einmal.
- **„… enthält keine Aufgaben, nur Termine“**: Du hast einen Kalender mit Terminen exportiert.
  Exportiere stattdessen die Aufgabenliste (in Nextcloud können Aufgaben und Termine in
  verschiedenen Kalendern liegen).
- **Der Import hat mittendrin abgebrochen:** Was schon importiert ist, bleibt. Lösch die Listen, die
  er angelegt hat, und importiere noch einmal, damit nichts doppelt da ist.
