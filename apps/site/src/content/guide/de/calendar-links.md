---
title: Kalender-Links (ICS)
description: Wo Google, Outlook, iCloud, Proton, Fastmail und Nextcloud den Abo-Link eines Kalenders zeigen und wie du ihn in Ensydo hinzufügst.
order: 4.5
---

Ensydo zeigt deine anderen Kalender neben deinen Aufgaben über ihren **Abo-Link**: eine Adresse,
die auf `.ics` endet oder mit `webcal://` beginnt. Ensydo liest den Kalender nur (Termine änderst du
nicht in Ensydo) und ruft ihn alle ein, zwei Stunden neu ab, solange Ensydo offen ist.

Die meisten Kalenderdienste erstellen diesen Link in ihren Freigabe-Einstellungen. Wer den Link hat,
kann den Kalender sehen. Behalt ihn also für dich und wähl so wenig Details, wie du brauchst, wo der
Dienst dich wählen lässt.

## Den Link in Ensydo hinzufügen

1. **Kopier den Link** bei deinem Kalenderdienst (siehe unten).
2. Öffne in Ensydo **Einstellungen › Kalender** und wähl **Kalender hinzufügen**.
3. Füg ihn unter **Kalender-Link (ICS)** ein. Ein `webcal://`-Link funktioniert so, wie er ist.
4. Füll bei Bedarf **Name** und **Farbe** aus, dann **Kalender hinzufügen**. Ensydo prüft
   den Link und zeigt den Kalender sofort.

Im Browser geht der Link über den Server von Ensydo, der den Kalender weiterreicht, ohne ihn zu
speichern; die Android- und die Desktop-App rufen ihn selbst ab (Details unter
[Kalender](/de/guide/calendar/)). Kalender brauchen ein Konto: Sie werden wie deine Listen mit deinen
anderen Geräten synchronisiert.

## Google Kalender

Google gibt jedem deiner Kalender einen privaten Link. Am Computer:

1. Öffne Google Kalender, dann **Einstellungen** (das Zahnrad oben rechts) › **Einstellungen**.
2. Klick links unter **Einstellungen für meine Kalender** auf den Kalender.
3. Klick auf **Kalender integrieren**.
4. Kopier den Link unter **Privatadresse im iCal-Format**.

Google rät, die Privatadresse niemandem weiterzugeben. Hat sie jemand anderes bekommen, setz sie dort
mit **Zurücksetzen** zurück und füg den neuen Link in Ensydo hinzu. Bei einem Arbeits- oder
Schulkonto kann die Adresse fehlen, wenn deine Administration das Teilen nicht erlaubt.

Ein Kalender, den du öffentlich freigegeben hast, hat auf derselben Seite auch eine **Öffentliche
Adresse im iCal-Format**; sie funktioniert nur, solange der Kalender öffentlich ist.

## Outlook und Microsoft 365

In Outlook.com, Outlook im Web und dem neuen Outlook veröffentlichst du einen Kalender so:

1. Öffne im Kalender **Einstellungen** › **Kalender** › **Freigegebene Kalender**.
2. Wähl unter **Kalender veröffentlichen** den Kalender und wie viel andere sehen dürfen.
3. Wähl **Veröffentlichen**. Es erscheinen zwei Links: HTML und ICS.
4. Kopier den **ICS**-Link. (Der HTML-Link öffnet den Kalender nur im Browser.)

Um den Link zurückzunehmen, wähl dort **Veröffentlichung aufheben**; veröffentlichst du den Kalender
erneut, bekommt er einen neuen Link. In manchen Arbeitskonten hat die Administration das
Veröffentlichen abgeschaltet.

## Apple iCloud

Ein Kalender bekommt einen Link, sobald er ein **öffentlicher Kalender** ist. Auf iCloud.com (am
Computer oder Tablet):

1. Öffne icloud.com/calendar und melde dich an.
2. Zeig in der Seitenleiste auf den Kalender und wähl daneben die Taste **Kalenderinformationen**.
3. Schalte **Öffentlicher Kalender** ein.
4. Wähl **Kopieren**.

Auf dem iPhone oder iPad: Kalender-App › **Kalender** › die Taste **Info** neben dem iCloud-Kalender
› **Öffentlicher Kalender** einschalten › **Link teilen**, und schick dir den Link oder kopier ihn.

Laut Apple kann einen öffentlichen Kalender jeder sehen, der den Link hat, nicht nur die Personen,
mit denen du ihn teilst. Zum Beenden schaltest du **Öffentlicher Kalender** wieder aus.

## Proton Calendar

Proton teilt einen Kalender per Link in der Web-App (calendar.proton.me) mit einem bezahlten Tarif:

1. Öffne **Einstellungen** › **Alle Einstellungen** › **Kalender** und wähl den Kalender.
2. Wähl unter **Mit anderen teilen** **Link erstellen**.
3. Wähl **Eingeschränkte Ansicht** (nur wann du beschäftigt bist) oder **Vollständige Ansicht**
   (Titel, Beschreibungen, Teilnehmende, Orte).
4. Wähl **Link kopieren**.

Proton weist darauf hin, dass ein Link weniger privat ist als das Teilen mit Proton-Nutzern: Bei der
vollständigen Ansicht kommt der Schlüssel zum Lesen des Kalenders mit dem Link. Änderungen können bis
zu 8 Stunden brauchen, bis andere Apps sie zeigen. Um einen Link zurückzunehmen, wähl daneben
**Aktionen** › **Link löschen**. Aktualisiert sich ein Proton-Kalender nicht mehr, empfiehlt Proton,
einen neuen Link zu erstellen, diesen hinzuzufügen und den alten zu löschen.

## Fastmail

Fastmail beschreibt die Schritte nur auf Englisch; die Bezeichnungen unten sind die englischen.

1. Öffne **Settings** › **Calendars** und klick auf den Kalender.
2. Schalte unter **Publish** **Full event details** (alle Details) oder **Free/busy information**
   (nur wann du beschäftigt bist) ein.
3. Kopier den Link, der erscheint, dann **Save**: Ab dann funktioniert der Link.

**Reset URL** auf derselben Seite gibt dem Kalender einen neuen Link; schaltest du das
Veröffentlichen aus, hört er auf zu funktionieren.

## Nextcloud

1. Öffne in der Kalender-App in der Seitenleiste das **⋯**-Menü des Kalenders und wähl **Kalender
   bearbeiten und teilen**.
2. Klick auf **+** neben **Link teilen**.
3. Wähl im **⋯**-Menü neben dem Link **Abonnement-Link kopieren**.

Nimm den **Abonnement-Link**, nicht die anderen: **Öffentlichen Link kopieren** öffnet eine Webseite,
der **interne Link** braucht deine Nextcloud-Anmeldung, und **Exportieren** lädt eine einmalige Kopie
herunter, die sich nie aktualisiert. **Freigabe-Link löschen** im selben Menü nimmt den Link zurück.

## Andere Kalender

Such in den Einstellungen des Kalenders nach „Abonnieren“, „Veröffentlichen“, „Per Link teilen“,
„iCal“ oder „ICS“. Feiertags-, Sport- und Schulkalender haben so einen Link oft auch auf ihrer
Website. Ein Link, für den du dich anmelden musst, funktioniert nicht: Ensydo kann nur Links lesen,
die sich ohne Anmeldung öffnen.

## Wenn etwas schiefgeht

- **„Unter diesem Link ist kein Kalender.“** Wahrscheinlich hast du den Link einer Webseite kopiert
  (Outlooks HTML-Link, Nextclouds öffentlichen Link). Kopier stattdessen den ICS- oder Abo-Link.
- **„Der Server des Kalenders hat abgelehnt (HTTP 401).“** (oder 403) Der Link braucht eine Anmeldung
  oder wurde zurückgesetzt oder wird nicht mehr veröffentlicht. Erstell einen neuen Link und füg den hinzu.
- **Termine ändern sich nicht:** Ensydo ruft alle ein, zwei Stunden ab, solange es offen ist; öffne
  den Kalender unter **Einstellungen › Kalender** und wähl **Jetzt aktualisieren**, um sofort
  abzurufen. Manche Dienste aktualisieren ihre Links außerdem langsamer (Proton bis zu 8 Stunden).
