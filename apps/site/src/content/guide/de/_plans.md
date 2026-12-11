---
title: Tarife und Abrechnung
description: Was kostenlos ist, was Sync kostet, die kostenlose Testphase, Kündigen, und deine Daten mitnehmen.
order: 10
---

<!--
DRAFT, not published: the guide only builds files without a leading "_" (content.config.ts).
Publish by renaming to plans.md (and de/_plans.md to de/plans.md) once the open points
(marked OPEN below) are decided and billing is on for Ensydo's own service. Task 2Q2hkWUr.
-->

Ensydo ist auf allen deinen Geräten kostenlos. Auf Ensydos eigenem Dienst ist **Sync der
kostenpflichtige Teil**: deine Geräte auf dem gleichen Stand halten, Listen teilen und die
verschlüsselte Kopie auf dem Server. Auf einem eigenen Server ist alles kostenlos.

## Was kostenlos ist

- **Auf einem Gerät:** jede Funktion, kein Konto, nichts wird irgendwohin gesendet. Sichere in eine
  Datei oder einen Ordner und zieh mit einer Sicherung auf ein neues Handy um
  ([Sicherung, Export und Wiederherstellung](/de/guide/backup/)).
- **Auf deinem eigenen Server:** Ensydo ist Open Source (AGPL), und ein Server, den du betreibst,
  hat alles freigeschaltet, Sync und Teilen inklusive, für so viele Leute, wie du hineinlässt.
- **Bei der Liste von jemand anderem mitmachen:** Leute, mit denen du teilst, machen kostenlos mit.
  Sie brauchen ein Konto, keinen Tarif.

## Sync auf Ensydos Dienst

<!-- OPEN 1: are 4 € / 40 € final? The home page still says "Prices are not final". -->

Sync kostet **4 € im Monat oder 40 € im Jahr**, überall derselbe Pauschalpreis. Darin enthalten:

- alle deine Geräte im Sync, Ende-zu-Ende-verschlüsselt ([Sync und Verschlüsselung](/de/guide/sync/));
- Listen teilen, Aufgaben zuweisen und kommentieren ([Teilen und zusammenarbeiten](/de/guide/sharing/));
- eine verschlüsselte Kopie deiner Daten außerhalb deiner Geräte;
- Erinnerungen per Push, auch bei geschlossener App;
- deine Daten gespeichert in der EU.

## Die kostenlose Testphase

Mit **Synchronisieren starten** beginnt eine **14-tägige kostenlose Testphase**. Keine Karte nötig,
und nichts zu kündigen.

- Wir schreiben dir eine E-Mail, bevor sie endet.
- Dateien, die du während der Testphase anhängst, dürfen zusammen 250 MB groß sein.
- Wenn du während der Testphase einen Tarif wählst, beginnt die bezahlte Zeit, wenn die Testphase
  endet.
- Wenn nicht, hört Sync auf, und deine Aufgaben bleiben auf deinen Geräten. Die verschlüsselte
  Kopie auf dem Server bleibt 7 Tage, damit ein Tarif dort weitermacht, wo du aufgehört hast;
  danach wird sie gelöscht. Listen, die du mit anderen teilst, bleiben für sie erhalten.

Es gibt eine Testphase pro E-Mail-Adresse.

## Abonnieren und bezahlen

- **Im Web:** Einstellungen › Tarif öffnet die Zahlungsseite in deinem Browser. Zahlungen laufen
  über unseren Merchant of Record, ein EU-Unternehmen, das nach EU-Verbraucherrecht Mehrwertsteuer
  berechnet.
  <!-- OPEN 2: name Creem here, or keep it generic? -->
- **In der Android-App aus Google Play:** Abonniere über Google Play. Google zieht die Zahlung ein,
  und du kündigst in Google Play.
  <!-- OPEN 3: Play Billing is behind the play-billing flag; the home page FAQ still says plans are
  sold on the web only. Publish this line only once the flag is gone, and fix that FAQ then. -->
- Ein Konto hat einen Tarif: Ensydo lässt dich nicht doppelt zahlen und erstattet einen zweiten
  Kauf sofort, falls einer durchrutscht.

## Ändern und kündigen

- **Jederzeit kündigen.** Dein Tarif läuft bis zum Ende des bezahlten Zeitraums, danach hört Sync
  auf.
- **Von monatlich auf jährlich** gilt sofort, und du zahlst nur die Differenz. **Von jährlich auf
  monatlich** beginnt, wenn das Jahr endet.
- Wenn eine Zahlung nicht durchgeht, läuft Sync 14 Tage weiter, während du es in Ordnung bringst.
- Ändere deinen Tarif oder die Zahlungsart, sieh Rechnungen an oder kündige unter **Einstellungen ›
  Tarif** (oder in Google Play, wenn du dort abonniert hast).

<!-- OPEN 4: refunds. Nothing is decided beyond the double-purchase refund. Proposal: no refunds
for a started period (you keep sync until its end), EU 14-day withdrawal as the law requires. -->

## Nach dem Ende deines Tarifs

Wenn dein Tarif endet, hört Sync auf, und deine Aufgaben bleiben auf deinen Geräten, es geht also
nichts verloren; deine Änderungen synchronisieren wieder, sobald du einen Tarif wählst.

<!-- OPEN 5: the server copy of a lapsed paid account: decided "deleted 30 days after the plan
ends", but not built. Publish the sentence only once it is:
"The encrypted copy on the server is kept for 30 days after your plan ends, then it's deleted." -->

## Deine Daten mitnehmen

Deine Daten sind nie eingesperrt:

- **Exportiere** jederzeit alles als JSON oder eine Liste als CSV, mit oder ohne Tarif.
- **Zieh mit einer Sicherung auf deinen eigenen Server um:** Mach eine, melde dich auf deinem
  Server an und stell sie wieder her ([Sicherung, Export und Wiederherstellung](/de/guide/backup/)).
- **Wenn du dein Konto löschst**, endet zuerst dein Abo ([Konto löschen](/de/delete-account/)).

## Familien und Teams

Leute, mit denen du Listen teilst, brauchen keinen eigenen Tarif, ein Tarif deckt also einen
Haushalt ab, der in geteilten Listen plant. Der Admin eines Servers kann Konten auch kostenlosen
Sync geben.

<!-- OPEN 6: family/team plans (a billing account with seats) are in the schema, not built.
Leave them out until they are? -->
