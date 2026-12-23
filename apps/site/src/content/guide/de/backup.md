---
title: Sicherung, Export und Wiederherstellung
description: Verschlüsselte Sicherungen in eine Datei oder einen Ordner, Exporte als JSON und CSV, und alles wieder auf einem neuen Gerät oder Server einrichten.
order: 9
---

Deine Aufgaben liegen auf deinen Geräten, und mit Sync auch auf dem Server. Eine **Sicherung** ist
eine Kopie, die du selbst aufbewahrst, für ein verlorenes Handy oder einen Neustart. Ein **Export**
sind deine Daten in einer Datei, die andere Programme lesen können. Beides findest du unter
**Einstellungen › Sicherung & Export**.

## Sicherungen

Eine Sicherung ist eine verschlüsselte Datei, `ensydo-backup-<date>.zip`. Nur dein
**Wiederherstellungsschlüssel** öffnet sie (siehe [Sync und Verschlüsselung](/de/guide/sync/)),
deshalb kannst du sie ruhig in einem Cloud-Ordner aufbewahren.

- **Auf dem Handy (Android):** Wähl einmal mit **Ordner wählen** einen Ordner. Einmal am Tag legt
  die App dort eine neue Sicherung ab und behält die letzten zwei. Nimm einen Ordner, der mit
  Drive, Nextcloud oder Syncthing synchronisiert, dann sind deine Sicherungen auch bei einem
  verlorenen Handy sicher. **Jetzt sichern** macht sofort eine.
- **In der Desktop-App:** Sicherungen landen einmal am Tag in `Documents/Ensydo backups` (oder
  einem Ordner deiner Wahl), und es bleibt je eine für jeden der letzten 7 Tage und der letzten 4
  Wochen.
- Beide löschen nur alte Sicherungen, die sie selbst für dasselbe Konto gemacht haben. Andere im
  Ordner bleiben, bis du sie löschst, zum Beispiel die von einem anderen Gerät, von einer älteren
  Version der App oder von vor einer Neuinstallation.
- **Im Browser:** **Herunterladen** neben **Verschlüsselte Sicherungsdatei** speichert eine,
  wann immer du willst. Der Browser macht sie nicht von allein.

**Anhänge mitsichern** entscheidet, ob deine Dateien mit in die Sicherung kommen. Ohne sie ist sie
kleiner, aber eine Wiederherstellung bringt Aufgaben ohne ihre Dateien zurück.

Nutzt du Ensydo ohne Konto? Dann liegen deine Aufgaben nur auf deinem Gerät, und eine Sicherung ist
dein Sicherheitsnetz: **Sicherung einschalten** richtet eine ein, mit dem Wiederherstellungsschlüssel,
den sie braucht. Bis du das tust, erinnert dich die App ab und zu.

## Exporte

Exporte sind nicht verschlüsselt: Sie sind dazu da, deine Daten woanders zu lesen oder eine
einfache Kopie aufzuheben.

- **Alles:** **Export** unter Einstellungen › Sicherung & Export speichert alle deine Daten als eine
  JSON-Datei: Listen und Bereiche, Abschnitte, Aufgaben mit Unteraufgaben, Notizen, Termine,
  Wiederholungen, Erinnerungen, Tags, Checklisten, Kommentare, erledigte und gelöschte Aufgaben und
  Routinen mit ihren Check-ins. Anhänge sind aufgelistet, aber die Dateien selbst sind nicht
  enthalten. Die Datei entsteht auf deinem Gerät; es wird nichts irgendwohin gesendet.
- **Eine Liste:** Im Menü der Liste hat **Kopieren & exportieren** die Punkte **Als JSON
  exportieren** und **Als CSV exportieren**. Die CSV hat eine Zeile pro Aufgabe und öffnet sich in
  Excel, Numbers oder LibreOffice.

Einstellungen sind nicht Teil eines Exports, und ein Export lässt sich nicht wieder in Ensydo
einlesen: Zum Wiederherstellen nimm eine Sicherung.

## Wiederherstellen

- **Auf einem neuen Gerät oder mit einem neuen Konto:** Wähl beim Einrichten **Aus Sicherung
  wiederherstellen**, statt leer anzufangen, such die Datei aus und tipp ihren
  Wiederherstellungsschlüssel ein.
- **Ohne Konto:** **Aus Sicherung wiederherstellen** auf dem Startbildschirm richtet die Aufgaben
  der Sicherung auf diesem Gerät ein.
- **In das Konto, das du nutzt:** **Aus Sicherung wiederherstellen** unter Einstellungen › Sicherung
  & Export fügt hinzu, was in der Sicherung steht. Nichts wird ersetzt: Wo sich seit der Sicherung
  etwas geändert hat, gewinnt die neuere Änderung.

Eine Sicherung öffnet sich nur mit dem Wiederherstellungsschlüssel, mit dem sie gemacht wurde. Hast
du einen neuen Wiederherstellungsschlüssel erzeugt? Ältere Sicherungen brauchen weiter den alten,
bewahre ihn also bei ihnen auf.

## Was der Dienst aufbewahrt

Der Server hält deine Daten immer nur verschlüsselt. Auf Ensydos eigenem Dienst werden sie täglich
gesichert, und diese Sicherungen bleiben 30 Tage. Sie sind für den Fall da, dass der Server
ausfällt, nicht um eine gelöschte Aufgabe zurückzuholen; dafür bewahr deine eigene Sicherung auf.

Wenn du dein Konto löschst, löscht der Server deine Daten, und deine Aufgaben sind innerhalb von
etwa 30 Tagen auch aus seinen Sicherungen weg ([Konto löschen](/de/delete-account/)).

## Auf einen eigenen Server umziehen, oder zurück

Deine Daten sind nicht an einen Server gebunden. Um zwischen Ensydos Dienst und einem eigenen
Server zu wechseln, in beide Richtungen:

1. Mach eine Sicherung auf einem Gerät, das alles hat (**Herunterladen** im Browser, oder **Jetzt
   sichern**).
2. Melde dich auf dem anderen Server an (**Selbst gehostet? Anderen Server nutzen** auf dem
   Anmeldebildschirm), mit einem neuen Konto.
3. Wähl beim Einrichten **Aus Sicherung wiederherstellen**.

Betreibst du einen eigenen Server? Sichere seine Datenbank und bewahre seinen Datenschlüssel gut
auf, wie es die Seiten [Schnellstart](/docs/self-hosting/quick-start/) (Englisch) und
[Aktualisieren](/docs/self-hosting/upgrading/) (Englisch) der Dokumentation beschreiben.
