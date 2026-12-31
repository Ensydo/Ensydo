---
title: Aus Google Keep importieren
description: Hol deine Notizen, Checklisten, Labels und Bilder mit einem Export aus Google Takeout von Google Keep herüber.
order: 12.5
---

Ensydo liest den Google-Keep-Export aus Google Takeout und legt daraus deine Notizen an. Die Datei
wird auf deinem Gerät gelesen und verschlüsselt; so wie sie ist, geht sie nie an einen Server. In
Google Keep ändert sich nichts, und an dem, was du schon in Ensydo hast, auch nicht.

Den Import gibt es in der Web-, Desktop- und Android-App, in der iPhone-App noch nicht. Mit einem
Konto wird, was du dort importierst, auch mit deinem iPhone synchronisiert.

1. **Exportiere deine Notizen.** Öffne [takeout.google.com](https://takeout.google.com), heb die
   Auswahl aller Produkte auf, setz nur bei **Google Notizen (Keep)** einen Haken und geh weiter zu
   **Export erstellen**, als ZIP. Wenn der Export fertig ist, schickt dir Google per E-Mail einen
   Link. Lade die Datei herunter und lass sie, wie sie ist: Entpacken ist nicht nötig. Hat Google
   einen großen Export auf mehrere ZIP-Dateien aufgeteilt, lade alle herunter.
2. **Öffne den Import in Ensydo.** **Einstellungen › Import › Google Keep**, dann **Auswählen…** und
   die ZIP-Datei wählen, oder alle zusammen. Ensydo zeigt, was es gefunden hat und was aus welchem
   Grund draußen bleibt.
3. **Übernehmen.** Die Notizen sind sofort da, ihre Bilder kommen im Hintergrund nach. Mit einem
   Konto wird danach alles mit deinen anderen Geräten synchronisiert, wie jede andere Änderung auch.
   **Liste öffnen** bringt dich zu deinen Notizen.

Deine Notizen liegen in einer neuen Liste namens **Google Keep**. Die, die du archiviert hattest,
liegen in einer eigenen Liste im Archiv: **Google Keep Archiv**.

> **Noch einmal importieren geht.** Ein späterer Export bringt nur die Notizen, die seitdem neu sind.
> Was schon hier ist, bleibt mit deinen Änderungen, wie es ist. Eine Notiz, die du hier gelöscht hast,
> bleibt gelöscht, solange sie im Papierkorb liegt; ist sie auch dort weg, bringt ein Import sie zurück.

## Was mitkommt

| In Google Keep                 | In Ensydo                           |
| ------------------------------ | ----------------------------------- |
| Notizen                        | Notizen                             |
| Checklisten, mit den Häkchen   | Aufgaben mit Checkliste             |
| Labels                         | Tags                                |
| Angeheftete Notizen            | Angeheftete Notizen                 |
| Archivierte Notizen            | Notizen in einer archivierten Liste |
| Bilder, Zeichnungen, Aufnahmen | Anhänge                             |
| Links an einer Notiz           | Links am Ende der Notiz             |
| Wann eine Notiz angelegt wurde | Der Anfang ihres Verlaufs           |

**Was nicht mitkommt:** Farben, Fett und Überschriften (der Text kommt ohne) und mit wem eine Notiz
geteilt war. Google Takeout lässt die Zeit von Erinnerungen weg, deshalb fehlen sie: Ensydo nennt dir
die Notizen, die eine hatten. Auch Notizen im Papierkorb von Keep bleiben draußen.

## Wenn etwas schiefgeht

- **„… enthält keine Notizen aus Google Keep“**: Die Datei ist nicht die ZIP-Datei aus Google
  Takeout, oder Keep war darin nicht ausgewählt. Mach einen neuen Export, bei dem nur Keep ausgewählt
  ist.
- **Einige Bilder sind nicht mitgekommen:** Sie fehlen im Export, sind zu groß für den Server, oder
  es ist kein Platz mehr. Hattest du nur eine von mehreren ZIP-Dateien gewählt, wähl alle und
  importiere noch einmal: Die fehlenden Bilder kommen zu ihren Notizen dazu.
- **Der Import hat mittendrin abgebrochen,** oder die App wurde dabei geschlossen: Was schon
  importiert ist, bleibt, und auf der Import-Seite steht, dass er nicht fertig wurde. Importiere
  dieselbe Datei noch einmal, dann kommt der Rest.
