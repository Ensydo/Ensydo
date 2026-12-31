---
title: Teilen und zusammenarbeiten
description: Teile eine Liste oder einen Bereich, weise Aufgaben zu, kommentiere und sieh, was andere geändert haben, Ende-zu-Ende-verschlüsselt.
order: 6
shot: share-desktop
device: browser
alt: Der Teilen-Dialog einer Umzugsliste am Desktop, bereit, jemanden per E-Mail hinzuzufügen
---

Teile eine Liste mit den Leuten, mit denen du planst: deinem Haushalt, einer Freundin, die dir beim
Umzug hilft, einem kleinen Team. Alle sehen dieselben Aufgaben, und sie sind weiterhin
Ende-zu-Ende-verschlüsselt: Nur die Mitglieder der Liste können sie lesen.

Zum Teilen brauchst du ein Ensydo-Konto, das synchronisiert. Ohne eins bietet **Teilen…** dir
zuerst **Synchronisieren und teilen** an (siehe [Sync und Verschlüsselung](/de/guide/sync/)). Die
Leute, die du einlädst, machen kostenlos mit: Sie brauchen ein Konto, aber keinen eigenen Tarif
([Preise](/de/#pricing)).

## Eine Liste teilen

Öffne das **⋯**-Menü der Liste und wähl **Teilen…** (auf dem Handy **Teilen** im Menü der Liste).
Tipp die E-Mail-Adresse ein und tipp auf **Hinzufügen**. Der Eingang lässt sich nicht teilen.

- **Die Person hat ein Konto:** Sie bekommt eine Einladung in der App, einen Hinweis ganz oben und
  **Einladungen** in der Seitenleiste, und wählt **Annehmen** oder **Ablehnen**.
- **Die Person hat noch keins:** Wähl **Per E-Mail einladen**. Sie bekommt einen Link zum
  Registrieren, und die Einladung zur Liste erreicht sie, sobald sie ein Konto hat. Auf einem
  Server, auf den man nur per Einladung kommt, bittet der Button stattdessen den Admin des Servers,
  die Person einzuladen. Der Link gilt 14 Tage.
- Bis die Person annimmt, steht sie im Dialog als eingeladen, und du kannst die Einladung
  **Zurückziehen**.

Die Einladungs-E-Mail sagt, wer eingeladen hat, aber nie, wie die Liste heißt.

**Teile einen Bereich** auf dieselbe Weise, um alle seine Listen auf einmal zu teilen. Eine Liste,
die du in einen geteilten Bereich verschiebst, ist mit allen darin geteilt. Ensydo fragt, bevor es
sie verschiebt.

## Wer was darf

Eine geteilte Liste hat einen **Besitzer** und beliebig viele Mitglieder. Für jedes wählst du im
Teilen-Dialog eins von beiden, vor dem Hinzufügen oder später:

- **Kann ändern:** legt Aufgaben an, ändert, erledigt und löscht sie, kommentiert und lädt weitere
  Leute ein.
- **Kann ansehen:** sieht alles in der Liste, auch Kommentare und Dateien, und kann nichts ändern.
  Ihre Aufgaben stehen bei der Person nicht in Heute und erinnern sie nicht.

Darf jemand nur noch ansehen, der offline gerade etwas geändert hat, bleibt das nicht Gesendete unter
**Verlauf › Entwürfe** erhalten; die Liste ist dann wieder so, wie alle anderen sie haben.

- Nur der Besitzer legt fest, wer ändern und wer ansehen kann, entfernt Mitglieder, schaltet den Ansichtslink an oder aus, löscht die Liste und
  gibt sie mit **Zum Besitzer machen** an jemand anderen ab (der bisherige Besitzer bleibt als
  Mitglied dabei).

## Aufgaben zuweisen

Öffne eine Aufgabe und wähl **Zuweisen**, um sie einem Mitglied der Liste zu geben. Die Person
erfährt es, sobald ihre App das nächste Mal synchronisiert, und **Mir zugewiesen** in ihrer
Seitenleiste sammelt alles, was ihr gehört. Die Seitenleiste zeigt es, sobald du in einer geteilten
Liste bist.

## Kommentare und was sich geändert hat

- **Kommentare** stehen in der Aufgabe, für alle in der Liste. Antworte auf einen, bearbeite oder
  lösche deine eigenen.
- **Neuigkeiten** zeigt, was für dich neu ist, **Verlauf › Aktivität** alles, was in deinen
  geteilten Listen passiert ist, und eine geöffnete Aufgabe ihre eigene Aktivität.
- Wähl unter **Einstellungen › Benachrichtigungen › Aktivität in geteilten Listen**, wovon du
  hören willst: eine Aufgabe, die dir zugewiesen wird, Kommentare zu Aufgaben, denen du folgst,
  eine Aufgabe, der du folgst, ist erledigt, oder alle Aktivität. Das Menü jeder Liste kann das für
  die Liste ändern, und mit **Folgen** an einer Aufgabe bleibst du über sie auf dem Laufenden.
  Diese Hinweise erscheinen auf deinen Geräten, solange die App offen ist, auf Android auch im
  Hintergrund.

## Ein Link zum Ansehen

**Alle mit dem Link** im Teilen-Dialog erzeugt einen Link nur zum Ansehen: kein Konto nötig, keine
Änderungen möglich. Wähl, wie lange er gilt (einen Tag, eine Woche, 30 Tage oder bis du ihn
ausschaltest). Der Teil des Links, der die Liste aufschließt, bleibt im Link und erreicht nie den
Server, deshalb kann jeder, dem du ihn schickst, die Liste lesen: Gib ihn weiter wie einen
Schlüssel.

## Verlassen und entfernen

- Ein Mitglied nimmt **Liste verlassen** im Menü der Liste. Ihre Aufgaben verschwinden von seinen
  Geräten, und der Besitzer kann es später wieder einladen.
- Der Besitzer entfernt jemanden im Teilen-Dialog. Die Person verliert die Aufgaben der Liste.
- Wenn jemand gegangen ist, erzeugt das Gerät des Besitzers einen neuen Schlüssel für die Liste und
  gibt ihn allen, die noch dabei sind. Neue Änderungen sind damit außer Reichweite des früheren
  Mitglieds.
- Der Besitzer verlässt die Liste, indem er sie vorher an jemand anderen abgibt.

## Teilen und Verschlüsselung

- Wer nur ansehen kann, hat trotzdem den Schlüssel der Liste, sonst könnte die Person sie nicht
  lesen. Ihre Änderungen weist der Server ab; die Verschlüsselung allein täte es nicht.
- Dein Gerät sperrt den Schlüssel der Liste für jedes Mitglied mit dessen eigenem Schlüssel, und
  der Server reicht ihn nur weiter. Er kann weder die Liste noch ihren Namen lesen, noch wer was
  zugewiesen hat.
- Was der Server dagegen weiß: die E-Mail-Adressen der Mitglieder, wer in welcher Liste ist und
  wie viel wann gespeichert wird.
- Um sicher zu sein, dass eine Einladung an die richtige Person ging, vergleich den
  **Sicherheitscode** neben ihr im Teilen-Dialog mit dem auf ihrem Handy (**Einstellungen ›
  Profil**). Wenn sich ihr Schlüssel jemals ändert, warnt Ensydo dich.
