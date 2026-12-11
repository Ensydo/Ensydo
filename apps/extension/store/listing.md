# Store listings: texts and pictures

What to paste into the Chrome Web Store and addons.mozilla.org (AMO, listed). The privacy and
permission answers are in [privacy.md](privacy.md). Task:
[RffHZVnv](https://app.ensydo.com/t/RffHZVnv). Decided in [docs/decisions.md](../../../docs/decisions.md)
(onboarding: "The extension goes into the stores").

The texts describe what [the README](../README.md) and `src/sw.ts` do today. When a feature
changes, update them here too.

## Name

`Ensydo` (the manifest's `name`; Chrome takes the store name from it, AMO lets the listing edit it).
A store listing makes the name public and its address permanent (AMO's slug).

## Category

- **Chrome Web Store:** Productivity › Workflow & Planning.
- **AMO:** Bookmarks, Other. (AMO has no productivity or task category; Bookmarks is where
  read-later and save-page add-ons are.)

## Summary

Chrome takes it from the manifest's `description` (132 characters at most); AMO's Summary (250 at
most) can be longer.

- Chrome (manifest, en): `Saves the page you're on as a task, and shows what's due today.`
- AMO, en: `Save the page you're on as a task in one click, with the selected text or the article,
and tick off what's due today. End-to-end encrypted: the server can't read your tasks.`
- AMO, de: `Speichert die Seite, auf der du bist, mit einem Klick als Aufgabe, mit dem markierten Text
oder dem Artikel, und zeigt, was heute fällig ist. Ende-zu-Ende-verschlüsselt: der Server kann
deine Aufgaben nicht lesen.`

## Description

Plain text with `•` bullets: Chrome shows no formatting, and AMO shows this the same way.

### English

```text
Save the page you're on as a task without leaving it, and see what's due today.

• Click the icon (or press Alt+Shift+S) and Save: the page's title becomes the task, linked to the page. Selected text goes into the task as a quote; without a selection, the page's article goes in as text.
• Then pick another day (Today, Tomorrow, Next week, No date), open the task, or undo.
• One-click mode (off by default): opening the popup saves the page at once.
• Right-click a page, a link or selected text: "Save to Ensydo" saves it without the popup.
• Below that, Today: your tasks for today and overdue ones. Tick them off, open them, or add a task with quick add (#tag, ~list, dates like "tomorrow 9am").
• Settings: the day saved pages go to, the list new tasks go to, and whether the article goes in.

Ensydo is a task manager with end-to-end encryption. Your tasks are encrypted in your browser before they're uploaded, so the server and whoever runs it can't read them. The extension needs an Ensydo account: on https://app.ensydo.com, or on your own server (Ensydo is self-hosted, its source is public).

The extension reads a page only when you save it, and sends it nowhere but your own Ensydo account. No ads, no tracking.

Source code: https://gitea.schorn.me/chrschorn/ensydo
Privacy: https://ensydo.com/privacy
```

### Deutsch

```text
Speichere die Seite, auf der du bist, als Aufgabe, ohne sie zu verlassen, und sieh, was heute fällig ist.

• Klick auf das Symbol (oder Alt+Umschalt+S) und Speichern: der Titel der Seite wird die Aufgabe, mit Link zur Seite. Markierter Text kommt als Zitat in die Aufgabe, ohne Markierung der Artikel der Seite als Text.
• Danach einen anderen Tag wählen (Heute, Morgen, Nächste Woche, Kein Datum), die Aufgabe öffnen oder rückgängig machen.
• Ein-Klick-Modus (aus, bis du ihn einschaltest): schon das Öffnen des Popups speichert die Seite.
• Rechtsklick auf eine Seite, einen Link oder markierten Text: „In Ensydo speichern“ speichert ohne Popup.
• Darunter Heute: deine Aufgaben für heute und überfällige. Abhaken, öffnen oder eine Aufgabe schnell hinzufügen (#Tag, ~Liste, Daten wie „morgen 9 Uhr“).
• Einstellungen: an welchem Tag gespeicherte Seiten landen, in welcher Liste neue Aufgaben landen und ob der Artikel mitkommt.

Ensydo ist eine Aufgabenverwaltung mit Ende-zu-Ende-Verschlüsselung. Deine Aufgaben werden in deinem Browser verschlüsselt, bevor sie hochgeladen werden: der Server und wer ihn betreibt können sie nicht lesen. Die Erweiterung braucht ein Ensydo-Konto, auf https://app.ensydo.com oder deinem eigenen Server (Ensydo ist selbst gehostet, der Quellcode ist öffentlich).

Die Erweiterung liest eine Seite nur, wenn du sie speicherst, und schickt sie nirgendwohin außer in dein eigenes Ensydo-Konto. Keine Werbung, kein Tracking.

Quellcode: https://gitea.schorn.me/chrschorn/ensydo
Datenschutz: https://ensydo.com/privacy
```

Both quick add examples parse (`apps/web/src/lib/quickadd.test.ts` has "morgen 15 Uhr").

## Other fields

| Field              | Chrome Web Store                                | AMO                                                                                               |
| ------------------ | ----------------------------------------------- | ------------------------------------------------------------------------------------------------- |
| Language           | English (default), German added                 | English (default), German added                                                                   |
| Homepage / website | https://app.ensydo.com                          | https://app.ensydo.com                                                                            |
| Support            | https://gitea.schorn.me/chrschorn/ensydo/issues | same, or the operator's email                                                                     |
| Privacy policy     | https://ensydo.com/privacy                      | https://ensydo.com/privacy                                                                        |
| License            | –                                               | the repo has no `LICENSE` yet: AMO asks for one (a choice for the user, or "All Rights Reserved") |
| Visibility         | Public                                          | Listed                                                                                            |
| Price              | Free, no in-app purchases                       | –                                                                                                 |

## Pictures

Sizes the stores want (Chrome: https://developer.chrome.com/docs/webstore/images):

| Picture          | Chrome Web Store                                                                                                     | AMO                                                       |
| ---------------- | -------------------------------------------------------------------------------------------------------------------- | --------------------------------------------------------- |
| Icon             | **128×128 PNG, required**: the artwork 96×96 with 16 px transparent padding on each side, readable on light and dark | taken from the manifest's icons (64 and 128 used)         |
| Screenshots      | **1–5, 1280×800** (or 640×400), full bleed, square corners                                                           | 1280×800 recommended (any 1.6:1 works), as many as useful |
| Small promo tile | 440×280, optional (listings without it rank after those with one)                                                    | –                                                         |
| Marquee          | 1400×560, optional (only for featuring)                                                                              | –                                                         |

The store icon is `icons/icon-128.png` (96×96 artwork, 16 px transparent padding); the manifest
has 16, 32 and 48 px ones too. `pnpm assets` writes them from the mark, `assets/icon/mark.svg`
(the PNGs are committed).

### Screenshots: the plan

Five pictures at 1280×800, the same for both stores, light theme (one dark), English, from a
seeded account (made-up tasks, no real data). Each is a believable web page (an article page like
`dev/article.ts`'s) with the popup open over its top right corner, as the browser shows it,
drawn at 2× and scaled to 1280×800 so text stays sharp. A one-line caption on the page's left
side, large enough to read at 640×400.

1. **Save this page**: the popup just opened on an article, the Save button focused, Today
   below with 3–4 tasks. Caption: "Save any page as a task".
2. **Saved**: "Saved to Inbox" with the dates row (Today, Tomorrow, Next week, No date), Open and
   Undo. Caption: "Pick a day, or undo".
3. **Selection**: text selected on the page, the context menu open on "Save selection to Ensydo".
   Caption: "Right-click to save a link or a quote". (The browser's own context menu doesn't
   appear in Playwright screenshots: draw it into the page, or take this one by hand.)
4. **Today**: the popup's Today with a task being ticked off and the quick add field holding
   `Call Anna tomorrow 9am #home`. Caption: "Tick off what's due today".
5. **The task in the app**: the saved task opened in the web app (app.html), its description
   showing the article as Markdown. Caption: "End-to-end encrypted, in your Ensydo account".
   Dark theme for this one.

Small promo tile (440×280): the icon and "Save pages as tasks" on the brand colour.

`dev/store-shots.ts` makes them (`1.png` … `5.png` and `promo-440x280.png` in `store/shots/`, not
committed), with a build for a test server like `dev/smoke.ts` (its comment has the commands). The
browser around the page is drawn (headless Chromium has none, nor a context menu), and its address
bar shows a made-up site; the account and its tasks are made up too.
