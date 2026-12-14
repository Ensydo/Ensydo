//! The emails of sharing: `emailInvitation`, `emailShareJoin` and `emailShareNotice` of
//! `apps/server/src/mail.ts` (`INVITE_TEXTS`,
//! `GROUP_INVITE_TEXTS`, `WATCH_INVITE_TEXTS`, `SHARE_JOIN_TEXTS`, `GROUP_JOIN_TEXTS`,
//! `SHARE_NOTICE_TEXTS`, `GROUP_NOTICE_TEXTS`), with their en and de texts.
//!
//! `*_mail` builds what is sent, without sending; `send_*` sends it. Fixtures:
//! `fixtures/mails.json` (`email_invitation …`, `email_share_join …`, `email_share_notice …`).

use url::Url;

use super::html::{MailButton, MailContent, mail_html};
use super::templates::{MailParts, de, host, root_link};
use super::{MailError, MailSender};

/// What an invitation is to: `what` of `emailInvitation` (`'list'` is the default).
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum InviteWhat {
    /// A shared list: `INVITE_TEXTS`.
    List,
    /// A group: `GROUP_INVITE_TEXTS`.
    Group,
    /// Watching someone's routine: `WATCH_INVITE_TEXTS`.
    Watch,
}

/// What a share's email is about: `what` of `emailShareJoin` and `emailShareNotice` (`'list'` is
/// the default).
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum JoinWhat {
    /// A shared list: `SHARE_JOIN_TEXTS`, `SHARE_NOTICE_TEXTS`.
    List,
    /// A group: `GROUP_JOIN_TEXTS`, `GROUP_NOTICE_TEXTS`.
    Group,
}

fn button(label: &str, href: &str) -> Option<MailButton> {
    Some(MailButton {
        label: label.into(),
        href: href.into(),
    })
}

/// The subject, text and HTML of an invitation to a list, a group or to watch: `INVITE_TEXTS`,
/// `GROUP_INVITE_TEXTS` and `WATCH_INVITE_TEXTS` of `emailInvitation`.
#[must_use]
pub fn invitation_mail(app_url: &Url, from: &str, locale: &str, what: InviteWhat) -> MailParts {
    let link = root_link(app_url);
    let host = host(app_url);
    let german = de(locale);
    let (lang, subject, text, content) = match (what, german) {
        (InviteWhat::List, false) => (
            "en",
            format!("{from} invited you to a list"),
            format!(
                "{from} invited you to a shared list in your Ensydo app.\n\nOpen it to accept: {link}\n\n\
                 Lists are end-to-end encrypted, so this email can't say which one."
            ),
            (
                "Open Ensydo to accept the invitation.".to_string(),
                format!("{from} invited you to a list"),
                vec![format!(
                    "{from} wants to share a list with you in your Ensydo app."
                )],
                "Open Ensydo to accept",
                "Lists are end-to-end encrypted, so this email can't say which one.".to_string(),
                format!("Sent by Ensydo on {host} because someone shared a list with you."),
            ),
        ),
        (InviteWhat::List, true) => (
            "de",
            format!("{from} hat dich zu einer Liste eingeladen"),
            format!(
                "{from} hat dich zu einer geteilten Liste in deiner Ensydo-App eingeladen.\n\n\
                 Öffne sie, um anzunehmen: {link}\n\n\
                 Listen sind Ende-zu-Ende-verschlüsselt, deshalb kann diese E-Mail nicht sagen, welche."
            ),
            (
                "Öffne Ensydo, um die Einladung anzunehmen.".to_string(),
                format!("{from} hat dich zu einer Liste eingeladen"),
                vec![format!(
                    "{from} möchte eine Liste in deiner Ensydo-App mit dir teilen."
                )],
                "Ensydo öffnen und annehmen",
                "Listen sind Ende-zu-Ende-verschlüsselt, deshalb kann diese E-Mail nicht sagen, welche.".to_string(),
                format!("Von Ensydo auf {host}, weil jemand eine Liste mit dir geteilt hat."),
            ),
        ),
        (InviteWhat::Watch, false) => (
            "en",
            format!("{from} invited you to watch"),
            format!(
                "{from} wants you to watch how they're doing, in your Ensydo app. \
                 You see it and its check-ins; you can't check in or change it.\n\nOpen it to accept: {link}\n\n\
                 It's end-to-end encrypted, so this email can't say what it is."
            ),
            (
                "Open Ensydo to accept the invitation.".to_string(),
                format!("{from} invited you to watch"),
                vec![
                    format!("{from} wants you to watch how they're doing, in your Ensydo app."),
                    "You see it and its check-ins; you can't check in or change it.".to_string(),
                ],
                "Open Ensydo to accept",
                "It's end-to-end encrypted, so this email can't say what it is.".to_string(),
                format!("Sent by Ensydo on {host} because someone shared something with you."),
            ),
        ),
        (InviteWhat::Watch, true) => (
            "de",
            format!("{from} lädt dich zum Zuschauen ein"),
            format!(
                "{from} möchte, dass du in deiner Ensydo-App siehst, wie es läuft. \
                 Du siehst es und die Check-ins, kannst aber nicht einchecken oder es ändern.\n\n\
                 Öffne Ensydo, um anzunehmen: {link}\n\n\
                 Es ist Ende-zu-Ende-verschlüsselt, deshalb kann diese E-Mail nicht sagen, was es ist."
            ),
            (
                "Öffne Ensydo, um die Einladung anzunehmen.".to_string(),
                format!("{from} lädt dich zum Zuschauen ein"),
                vec![
                    format!("{from} möchte, dass du in deiner Ensydo-App siehst, wie es läuft."),
                    "Du siehst es und die Check-ins, kannst aber nicht einchecken oder es ändern."
                        .to_string(),
                ],
                "Ensydo öffnen und annehmen",
                "Es ist Ende-zu-Ende-verschlüsselt, deshalb kann diese E-Mail nicht sagen, was es ist.".to_string(),
                format!("Von Ensydo auf {host}, weil jemand etwas mit dir geteilt hat."),
            ),
        ),
        (InviteWhat::Group, false) => (
            "en",
            format!("{from} invited you to a group"),
            format!(
                "{from} wants to add you to a group in your Ensydo app, to share lists with.\n\nOpen it to accept: {link}\n\n\
                 Groups are end-to-end encrypted, so this email can't say which one."
            ),
            (
                "Open Ensydo to accept the invitation.".to_string(),
                format!("{from} invited you to a group"),
                vec![format!(
                    "{from} wants to add you to a group in your Ensydo app, to share lists with."
                )],
                "Open Ensydo to accept",
                "Groups are end-to-end encrypted, so this email can't say which one.".to_string(),
                format!("Sent by Ensydo on {host} because someone invited you to a group."),
            ),
        ),
        (InviteWhat::Group, true) => (
            "de",
            format!("{from} hat dich zu einer Gruppe eingeladen"),
            format!(
                "{from} möchte dich in deiner Ensydo-App zu einer Gruppe hinzufügen, um Listen mit dir zu teilen.\n\n\
                 Öffne Ensydo, um anzunehmen: {link}\n\n\
                 Gruppen sind Ende-zu-Ende-verschlüsselt, deshalb kann diese E-Mail nicht sagen, welche."
            ),
            (
                "Öffne Ensydo, um die Einladung anzunehmen.".to_string(),
                format!("{from} hat dich zu einer Gruppe eingeladen"),
                vec![format!(
                    "{from} möchte dich in deiner Ensydo-App zu einer Gruppe hinzufügen, um Listen mit dir zu teilen."
                )],
                "Ensydo öffnen und annehmen",
                "Gruppen sind Ende-zu-Ende-verschlüsselt, deshalb kann diese E-Mail nicht sagen, welche.".to_string(),
                format!("Von Ensydo auf {host}, weil jemand dich zu einer Gruppe eingeladen hat."),
            ),
        ),
    };
    let (preview, heading, paragraphs, label, note, footer) = content;
    let content = MailContent {
        lang: lang.into(),
        preview,
        heading,
        paragraphs,
        code: None,
        button: button(label, &link),
        notes: vec![note],
        footer,
    };
    MailParts {
        subject,
        text,
        html: mail_html(&content),
    }
}

/// Tells a user that someone invited them to a list, a group or to watch: `emailInvitation`.
/// Without the name: the server can't read it.
///
/// # Errors
/// [`MailError`] when the message can't be built or sent.
pub async fn send_invitation(
    sender: &MailSender,
    app_url: &Url,
    to: &str,
    from: &str,
    locale: &str,
    what: InviteWhat,
) -> Result<(), MailError> {
    let m = invitation_mail(app_url, from, locale, what);
    sender.send(to, &m.subject, &m.text, Some(m.html)).await
}

/// The subject, text and HTML of a pending share's email to an address without an account (a
/// sign-up link): `SHARE_JOIN_TEXTS` and `GROUP_JOIN_TEXTS` of `emailShareJoin`.
#[must_use]
pub fn share_join_mail(
    app_url: &Url,
    from: &str,
    link: &str,
    locale: &str,
    what: JoinWhat,
) -> MailParts {
    let host = host(app_url);
    let (lang, subject, text, content) = match (what, de(locale)) {
        (JoinWhat::List, false) => (
            "en",
            format!("{from} wants to share a list with you"),
            format!(
                "{from} wants to share a list with you in Ensydo on {host}: end-to-end encrypted tasks \
                 you can share.\n\nCreate your account with this email address, and the list is \
                 there for you to accept: {link}\n\n\
                 The link works for 14 days. Lists are end-to-end encrypted, so this email can't say \
                 which one. If you didn't expect this, ignore this email: nothing happens without the link."
            ),
            (
                "Create your account and the list is there for you to accept.".to_string(),
                format!("{from} wants to share a list with you"),
                format!(
                    "Create your account on {host} with this email address, and the list is there for you \
                     to accept."
                ),
                "Create your account",
                "Lists are end-to-end encrypted, so this email can't say which one.",
            ),
        ),
        (JoinWhat::List, true) => (
            "de",
            format!("{from} möchte eine Liste mit dir teilen"),
            format!(
                "{from} möchte in Ensydo auf {host} eine Liste mit dir teilen: Ende-zu-Ende-\
                 verschlüsselte Aufgaben, die du teilen kannst.\n\nErstelle dein Konto mit dieser \
                 E-Mail-Adresse, dann wartet die Liste darauf, dass du sie annimmst: {link}\n\n\
                 Der Link funktioniert 14 Tage lang. Listen sind Ende-zu-Ende-verschlüsselt, deshalb kann \
                 diese E-Mail nicht sagen, welche. Wenn du damit nicht gerechnet hast, ignoriere diese \
                 E-Mail: Ohne den Link passiert nichts."
            ),
            (
                "Erstelle dein Konto, dann wartet die Liste darauf, dass du sie annimmst."
                    .to_string(),
                format!("{from} möchte eine Liste mit dir teilen"),
                format!(
                    "Erstelle dein Konto auf {host} mit dieser E-Mail-Adresse, dann wartet die Liste \
                     darauf, dass du sie annimmst."
                ),
                "Konto erstellen",
                "Listen sind Ende-zu-Ende-verschlüsselt, deshalb kann diese E-Mail nicht sagen, welche.",
            ),
        ),
        (JoinWhat::Group, false) => (
            "en",
            format!("{from} wants to add you to a group"),
            format!(
                "{from} wants to add you to a group in Ensydo on {host}: end-to-end encrypted tasks \
                 you can share.\n\nCreate your account with this email address, and then the group waits \
                 for you to accept: {link}\n\n\
                 The link works for 14 days. Groups are end-to-end encrypted, so this email can't say \
                 which one. If you didn't expect this, ignore this email: nothing happens without the link."
            ),
            (
                "Create your account and then the group waits for you to accept.".to_string(),
                format!("{from} wants to add you to a group"),
                format!(
                    "Create your account on {host} with this email address, and then the group waits for \
                     you to accept."
                ),
                "Create your account",
                "Groups are end-to-end encrypted, so this email can't say which one.",
            ),
        ),
        (JoinWhat::Group, true) => (
            "de",
            format!("{from} möchte dich zu einer Gruppe hinzufügen"),
            format!(
                "{from} möchte dich in Ensydo auf {host} zu einer Gruppe hinzufügen: Ende-zu-Ende-\
                 verschlüsselte Aufgaben, die du teilen kannst.\n\nErstelle dein Konto mit dieser \
                 E-Mail-Adresse, dann wartet die Gruppe darauf, dass du sie annimmst: {link}\n\n\
                 Der Link funktioniert 14 Tage lang. Gruppen sind Ende-zu-Ende-verschlüsselt, deshalb kann \
                 diese E-Mail nicht sagen, welche. Wenn du damit nicht gerechnet hast, ignoriere diese \
                 E-Mail: Ohne den Link passiert nichts."
            ),
            (
                "Erstelle dein Konto, dann wartet die Gruppe darauf, dass du sie annimmst."
                    .to_string(),
                format!("{from} möchte dich zu einer Gruppe hinzufügen"),
                format!(
                    "Erstelle dein Konto auf {host} mit dieser E-Mail-Adresse, dann wartet die Gruppe \
                     darauf, dass du sie annimmst."
                ),
                "Konto erstellen",
                "Gruppen sind Ende-zu-Ende-verschlüsselt, deshalb kann diese E-Mail nicht sagen, welche.",
            ),
        ),
    };
    let (preview, heading, second, label, kind_note) = content;
    let german = lang == "de";
    let (intro, days, ignore, footer) = if german {
        (
            "Ensydo ist eine Aufgaben-App für dich und die Menschen, mit denen du Listen teilst. \
             Alles ist Ende-zu-Ende-verschlüsselt: Nicht einmal der Admin des Servers kann deine \
             Aufgaben lesen.",
            "Der Link funktioniert 14 Tage lang.",
            "Wenn du damit nicht gerechnet hast, ignoriere diese E-Mail: Ohne den Link passiert nichts.",
            format!("Von Ensydo auf {host}, im Auftrag von {from}."),
        )
    } else {
        (
            "Ensydo is a task app for you and the people you share lists with. \
             Everything is end-to-end encrypted: not even the server's admin can read your tasks.",
            "The link works for 14 days.",
            "If you didn't expect this, ignore this email: nothing happens without the link.",
            format!("Sent by Ensydo on {host} on behalf of {from}."),
        )
    };
    let content = MailContent {
        lang: lang.into(),
        preview,
        heading,
        paragraphs: vec![intro.to_string(), second],
        code: None,
        button: button(label, link),
        notes: vec![days.to_string(), kind_note.to_string(), ignore.to_string()],
        footer,
    };
    MailParts {
        subject,
        text,
        html: mail_html(&content),
    }
}

/// A pending share's email to an address without an account: `emailShareJoin`. `link` is the
/// sign-up link (`/join#token=`).
///
/// # Errors
/// [`MailError`] when the message can't be built or sent.
pub async fn send_share_join(
    sender: &MailSender,
    app_url: &Url,
    to: &str,
    from: &str,
    link: &str,
    locale: &str,
    what: JoinWhat,
) -> Result<(), MailError> {
    let m = share_join_mail(app_url, from, link, locale, what);
    sender.send(to, &m.subject, &m.text, Some(m.html)).await
}

/// The subject, text and HTML of a pending share's notice to an account whose address isn't
/// confirmed (no link): `SHARE_NOTICE_TEXTS` and `GROUP_NOTICE_TEXTS` of `emailShareNotice`.
#[must_use]
pub fn share_notice_mail(app_url: &Url, from: &str, locale: &str, what: JoinWhat) -> MailParts {
    let host = host(app_url);
    let (lang, subject, text, preview, paragraph, note, footer) = match (what, de(locale)) {
        (JoinWhat::List, false) => (
            "en",
            format!("{from} wants to share a list with you: confirm your email"),
            format!(
                "{from} wants to share a list with you in your Ensydo app. People can share lists with \
                 you once your email is confirmed: open Ensydo and confirm your email in Settings.\n\n\
                 If you don't have an Ensydo account, ignore this email."
            ),
            "Confirm your email so people can share lists with you.",
            "People can share lists with you once your email is confirmed: open Ensydo and confirm your email in Settings.",
            "If you don't have an Ensydo account, ignore this email.",
            format!("Sent by Ensydo on {host} because someone wants to share a list with you."),
        ),
        (JoinWhat::List, true) => (
            "de",
            format!("{from} möchte eine Liste mit dir teilen: Bestätige deine E-Mail-Adresse"),
            format!(
                "{from} möchte eine Liste in deiner Ensydo-App mit dir teilen. Andere können Listen mit \
                 dir teilen, sobald deine E-Mail-Adresse bestätigt ist: Öffne Ensydo und bestätige deine \
                 E-Mail-Adresse in den Einstellungen.\n\nWenn du kein Ensydo-Konto hast, ignoriere diese E-Mail."
            ),
            "Bestätige deine E-Mail-Adresse, damit andere Listen mit dir teilen können.",
            "Andere können Listen mit dir teilen, sobald deine E-Mail-Adresse bestätigt ist: Öffne Ensydo und bestätige deine E-Mail-Adresse in den Einstellungen.",
            "Wenn du kein Ensydo-Konto hast, ignoriere diese E-Mail.",
            format!("Von Ensydo auf {host}, weil jemand eine Liste mit dir teilen möchte."),
        ),
        (JoinWhat::Group, false) => (
            "en",
            format!("{from} wants to add you to a group: confirm your email"),
            format!(
                "{from} wants to add you to a group in your Ensydo app. People can add you to groups once \
                 your email is confirmed: open Ensydo and confirm your email in Settings.\n\n\
                 If you don't have an Ensydo account, ignore this email."
            ),
            "Confirm your email so people can add you to groups.",
            "People can add you to groups once your email is confirmed: open Ensydo and confirm your email in Settings.",
            "If you don't have an Ensydo account, ignore this email.",
            format!("Sent by Ensydo on {host} because someone wants to add you to a group."),
        ),
        (JoinWhat::Group, true) => (
            "de",
            format!(
                "{from} möchte dich zu einer Gruppe hinzufügen: Bestätige deine E-Mail-Adresse"
            ),
            format!(
                "{from} möchte dich in deiner Ensydo-App zu einer Gruppe hinzufügen. Andere können dich zu \
                 Gruppen hinzufügen, sobald deine E-Mail-Adresse bestätigt ist: Öffne Ensydo und bestätige \
                 deine E-Mail-Adresse in den Einstellungen.\n\nWenn du kein Ensydo-Konto hast, ignoriere diese E-Mail."
            ),
            "Bestätige deine E-Mail-Adresse, damit andere dich zu Gruppen hinzufügen können.",
            "Andere können dich zu Gruppen hinzufügen, sobald deine E-Mail-Adresse bestätigt ist: Öffne Ensydo und bestätige deine E-Mail-Adresse in den Einstellungen.",
            "Wenn du kein Ensydo-Konto hast, ignoriere diese E-Mail.",
            format!("Von Ensydo auf {host}, weil jemand dich zu einer Gruppe hinzufügen möchte."),
        ),
    };
    let heading = if lang == "de" {
        match what {
            JoinWhat::List => format!("{from} möchte eine Liste mit dir teilen"),
            JoinWhat::Group => format!("{from} möchte dich zu einer Gruppe hinzufügen"),
        }
    } else {
        match what {
            JoinWhat::List => format!("{from} wants to share a list with you"),
            JoinWhat::Group => format!("{from} wants to add you to a group"),
        }
    };
    let content = MailContent {
        lang: lang.into(),
        preview: preview.into(),
        heading,
        paragraphs: vec![paragraph.into()],
        code: None,
        button: None,
        notes: vec![note.into()],
        footer,
    };
    MailParts {
        subject,
        text,
        html: mail_html(&content),
    }
}

/// A pending share's email to an account whose address isn't confirmed: who wants to share, no
/// link: `emailShareNotice`.
///
/// # Errors
/// [`MailError`] when the message can't be built or sent.
pub async fn send_share_notice(
    sender: &MailSender,
    app_url: &Url,
    to: &str,
    from: &str,
    locale: &str,
    what: JoinWhat,
) -> Result<(), MailError> {
    let m = share_notice_mail(app_url, from, locale, what);
    sender.send(to, &m.subject, &m.text, Some(m.html)).await
}
