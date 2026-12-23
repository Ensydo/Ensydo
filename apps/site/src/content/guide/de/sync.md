---
title: Sync und Verschlüsselung
description: Was synchronisiert wird, was der Server sehen kann und was nicht, dein Passwort und Wiederherstellungsschlüssel, neue Geräte, und Ensydo nur auf einem Gerät nutzen.
order: 8
---

Ensydo funktioniert auf einem Gerät ohne Konto. Schalte Sync ein, und deine Aufgaben sind auf allen
deinen Geräten, **Ende-zu-Ende-verschlüsselt**: Sie werden auf deinem Gerät verschlüsselt, bevor sie
es verlassen, und nur deine Geräte können sie entschlüsseln. Nicht einmal der Admin des Servers kann sie
lesen.

## Auf einem Gerät oder auf allen

Wenn du Ensydo zum ersten Mal öffnest, wählst du **Meine Geräte synchronisieren** oder **Nur dieses
Gerät**.

- **Nur dieses Gerät:** kein Konto, kein Server. Alles bleibt auf diesem Gerät, jede Funktion
  geht, und nichts wird irgendwohin gesendet. Mach eine [Sicherung](/de/guide/backup/), denn wenn
  das Gerät verloren geht, sind es deine Aufgaben auch.
- **Synchronisieren starten** (in den Einstellungen, oder **Synchronisieren (Konto erstellen)** im
  Menü) legt ein Konto an und nimmt alles mit, was du schon hast. Unterwegs geht nichts verloren:
  Das Gerät wechselt erst zum Konto, wenn alles sicher auf dem Server liegt.

Meldest du dich mit einem Konto an, das schon Aufgaben hat? Dann fragt Ensydo, was mit denen auf
diesem Gerät passieren soll: **Zu meinem Konto hinzufügen**, dieses Gerät allein weiternutzen oder
sie löschen.

Sync ist der kostenpflichtige Teil von Ensydos eigenem Dienst ([Preise](/de/#pricing)) und auf
einem eigenen Server kostenlos.

## Was synchronisiert wird, was auf dem Gerät bleibt

- **Wird synchronisiert:** Aufgaben, Listen, Abschnitte, Notizen, Checklisten, Termine,
  Erinnerungen, Tags, Kommentare, Verlauf, Routinen, Dateien und ihre Namen, Einstellungen,
  gespeicherte Filter, Vorlagen, Kalender-Links und dein Profilname und -bild.
- **Bleibt auf diesem Gerät:** wie die App hier aussieht (Design, Textgröße, Dichte, Breite von
  Seitenleiste und Liste; die Einstellungen markieren sie als auf diesem Gerät), Entwürfe und
  die Vorschauen deiner Dateien.
- **Dateien** liegen verschlüsselt auf dem Server, und ein Gerät lädt eine herunter, wenn du sie
  öffnest.

## Was der Server sehen kann und was nicht

**Er kann nichts lesen**, was du schreibst: Titel, Notizen, Kommentare, Listennamen, Tags,
Dateinamen oder die Dateien selbst, Routinen, wem was zugewiesen ist. Dein Passwort und deinen
Wiederherstellungsschlüssel bekommt er nie.

**Er weiß**, was er braucht, um dein Konto zu betreiben:

- deine E-Mail-Adresse, wie du dich anmeldest, deine Geräte und deine IP-Adresse;
- wer in welcher geteilten Liste und Gruppe ist, und mit welcher Rolle;
- wie viele verschlüsselte Einträge und Dateien jede Liste hat, wie groß sie sind und wann Dateien
  hinzukamen;
- welche Einträge seit wann im Papierkorb liegen, damit er sie nach 30 Tagen löschen kann;
- wann Erinnerungen fällig sind, aber nicht für welche Aufgabe;
- Diagnosedaten (wie lange etwas dauert, Fehler; nie, was du schreibst), außer du schaltest
  **Diagnosedaten senden** unter Einstellungen › Datenschutz & Sicherheit aus.

Zwei optionale Funktionen laufen unverschlüsselt über den Server, und die App sagt es dort, wo du
sie einschaltest: Kalender-Feeds, die du abonnierst, und **Titel für Links**.

Die [Verschlüsselungsseite](/docs/encryption/) (Englisch) der Dokumentation erklärt im technischen
Detail, wie es funktioniert.

## Dein Passwort entsperrt deine Aufgaben

Dein Passwort tut zwei Dinge: Es meldet dich an, und es entsperrt deine Aufgaben. Dein Gerät macht
daraus zwei Schlüssel und schickt nur den zum Anmelden, deshalb erfährt der Server nie den, der
entsperrt. Wähl ein starkes Passwort und bewahre es in einem Passwortmanager auf.

Ein neues Gerät entsperrt mit einem davon:

- deinem **Passwort**, beim Anmelden;
- einem **Passkey**, wenn er entsperren kann (**Mit Passkey entsperren**; sonst meldet er dich nur
  an);
- **Mit einem anderen Gerät entsperren**: siehe unten;
- deinem **Wiederherstellungsschlüssel**.

Einmal entsperrt, bleibt ein Gerät entsperrt, bis du dich abmeldest. Beim Abmelden werden deine
Aufgaben von diesem Gerät gelöscht (in deinem Konto bleiben sie).

## Der Wiederherstellungsschlüssel

Wenn du Sync einrichtest, zeigt Ensydo deinen **Wiederherstellungsschlüssel**: 32 Buchstaben und
Ziffern. Kopier ihn, lad ihn herunter, leg ihn in deinen Passwortmanager, oder wähl **Als PDF
speichern** für eine Seite zum Ausdrucken und Wegschließen. Das PDF entsteht auf deinem Gerät, es
wird nichts gesendet.

Wenn du dein Passwort vergisst, ist der Wiederherstellungsschlüssel der einzige Weg zurück. Ensydo
fragt ab und zu, ob du ihn noch hast, und du kannst ihn prüfen oder einen neuen machen unter
**Einstellungen › Datenschutz & Sicherheit**.

**Wenn du Passwort und Wiederherstellungsschlüssel verlierst** und auch kein Passkey oder anderes
Gerät mehr entsperren kann, lassen sich deine Aufgaben nicht wiederherstellen, von niemandem. Der
Server hält sie nur gesperrt, und nirgends gibt es einen Ersatzschlüssel. Was du tun kannst, ist
**Meine Daten löschen und neu anfangen**: Du behältst dein Konto, deine E-Mail-Adresse und deinen
Tarif, leer. Listen, die du teilst, bleiben bei den anderen Mitgliedern, die dich wieder einladen
können. Darum ist der Wiederherstellungsschlüssel wichtig: Bewahre ihn dort auf, wo du deinen
Reisepass aufbewahrst.

## Ein neues Handy oder ein neuer Computer

Melde dich auf dem neuen Gerät an. Wenn dein Passwort entsperrt, bist du fertig. Sonst wähl **Mit
einem anderen Gerät entsperren**: Das neue Gerät zeigt einen QR-Code und einen Link.

1. Halte auf einem Handy, auf dem Ensydo entsperrt ist, die Kamera auf den Code. Kopier auf einem
   Computer den Link und öffne ihn dort, wo Ensydo entsperrt ist.
2. Dieses Gerät fragt **Ein anderes Gerät entsperren?**. Wähl **Entsperren**.

Der Code gilt 10 Minuten. Das entsperrte Gerät gibt den Schlüssel über eine verschlüsselte
Verbindung weiter; der Server leitet ihn nur durch.
