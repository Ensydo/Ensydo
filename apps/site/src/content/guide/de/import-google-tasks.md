---
title: Aus Google Tasks importieren
description: Hol deine Aufgabenlisten mit einem Export aus Google Takeout von Google Tasks herüber.
order: 12
---

Ensydo liest den Google-Tasks-Export aus Google Takeout und legt daraus deine Listen und Aufgaben
neu an. Die Datei wird auf deinem Gerät gelesen und verschlüsselt; so wie sie ist, geht sie nie an
einen Server.

1. **Exportiere deine Aufgaben.** Öffne [takeout.google.com](https://takeout.google.com), heb die
   Auswahl aller Produkte auf, setz nur bei **Tasks** einen Haken und geh weiter zu **Export
   erstellen**. Wenn der Export fertig ist (meist nach ein paar Minuten), schickt dir Google per
   E-Mail einen Link zu einer ZIP-Datei. Lade sie herunter. Auf dem Handy lässt du sie, wie sie ist:
   Entpacken ist nicht nötig.
2. **Öffne den Import in Ensydo.** **Einstellungen › Import**, dann unter Google Tasks **Google
   Takeout wählen…** und die ZIP-Datei auswählen. Ensydo zeigt, wie viele Listen und Aufgaben es
   gefunden hat.
3. **Entscheide bei Listen, die du schon hast.** Heißt eine Liste im Export so wie eine deiner
   Listen, wählst du für jede: **Zu meiner hinzufügen** legt ihre Aufgaben in deine Liste, **Beide behalten**
   macht eine zweite Liste. Listen ohne Namensgleichheit werden immer neu angelegt.
4. **Importieren.** Mit einem Konto wird danach alles mit deinen anderen Geräten synchronisiert,
   wie jede andere Änderung auch.

> **Nur einmal importieren.** Importierst du denselben Export ein zweites Mal, kommt jede Aufgabe
> noch einmal dazu, auch mit **Zu meiner hinzufügen**: Ensydo erkennt früher importierte Aufgaben nicht wieder.
> Willst du neu anfangen, lösch zuerst die importierten Listen.

## Was mitkommt

| In Google Tasks                                  | In Ensydo                                                       |
| ------------------------------------------------ | --------------------------------------------------------------- |
| Listen                                           | Listen                                                          |
| Aufgaben und Unteraufgaben, in ihrer Reihenfolge | Aufgaben und Unteraufgaben, in derselben Reihenfolge            |
| Details                                          | Die Beschreibung der Aufgabe                                    |
| Links (z. B. bei einer Aufgabe aus Gmail)        | Links in der Beschreibung                                       |
| Termine                                          | Termine                                                         |
| Erledigte Aufgaben                               | Erledigte Aufgaben, mit dem Zeitpunkt, wann sie erledigt wurden |

**Was nicht mitkommt:** Google Takeout enthält keine Uhrzeiten, keine Wiederholungen und keine
markierten Aufgaben (mit Stern), deshalb fehlen sie. Schau dir wiederkehrende Aufgaben nach dem
Import an. Gelöschte Aufgaben und erledigte Aufgaben, die du in Google Tasks entfernt hast, bleiben
draußen.

## Wenn etwas schiefgeht

- **„Das sieht nicht nach einem Google-Tasks-Export aus“**: Die Datei ist nicht die ZIP-Datei aus
  Google Takeout, oder Tasks war darin nicht ausgewählt. Mach einen neuen Export, bei dem nur Tasks
  ausgewählt ist.
- **Der Import hat mittendrin abgebrochen:** Was schon importiert ist, bleibt. Lösch die Listen, die
  er angelegt hat, und importiere noch einmal, damit nichts doppelt da ist.
