//! The free trial's emails: `emailTrial` of `apps/server/src/mail.ts` (`TrialMail`, `TrialFacts`,
//! `TRIAL_TEXTS`, `trialDay`, `priceLine`), with their en and de texts.
//!
//! `trial_mail` builds what is sent, `(subject, text, html)`, without sending; `send_trial` sends
//! it. The output is byte for byte what the TS renders (`fixtures/trial-mails.json`).

use ensydo_kernel::money::format_money;
use url::Url;

use super::html::{MailButton, MailContent, mail_html};
use super::templates::{MailParts, de, host};
use super::{MailError, MailSender};
use crate::billing::civil_from_days;
use crate::config::{BillingPrice, PriceId};

/// mail.ts `TrialMail`: when the trial starts, three days before its end, on its end, the day
/// before the server copy goes.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum TrialMail {
    /// `welcome`
    Welcome,
    /// `ending`
    Ending,
    /// `ended`
    Ended,
    /// `deleting`
    Deleting,
}

impl TrialMail {
    /// The name in `TrialMail`: `welcome`, `ending`, `ended` or `deleting`.
    #[must_use]
    pub fn as_str(self) -> &'static str {
        match self {
            Self::Welcome => "welcome",
            Self::Ending => "ending",
            Self::Ended => "ended",
            Self::Deleting => "deleting",
        }
    }
}

/// mail.ts `TrialFacts`: what a trial mail says. `until` and `deletes` are JS epoch milliseconds.
#[derive(Debug, Clone, Copy)]
pub struct TrialFacts<'a> {
    /// The trial's last moment.
    pub until: i64,
    /// When the server copy goes, if no plan is chosen by then.
    pub deletes: i64,
    /// The plans' prices.
    pub prices: &'a [BillingPrice],
}

const MONTHS_EN: [&str; 12] = [
    "January",
    "February",
    "March",
    "April",
    "May",
    "June",
    "July",
    "August",
    "September",
    "October",
    "November",
    "December",
];

const MONTHS_DE: [&str; 12] = [
    "Januar",
    "Februar",
    "März",
    "April",
    "Mai",
    "Juni",
    "Juli",
    "August",
    "September",
    "Oktober",
    "November",
    "Dezember",
];

/// mail.ts `trialDay`: "1 December" (en-GB) or "1. Dezember" (de-DE), in UTC: the server doesn't
/// know the person's time zone.
fn trial_day(epoch_ms: i64, german: bool) -> String {
    let (_, month, day) = civil_from_days(epoch_ms.div_euclid(86_400_000));
    let months = if german { &MONTHS_DE } else { &MONTHS_EN };
    let name = usize::try_from(month - 1)
        .ok()
        .and_then(|i| months.get(i))
        .copied()
        .unwrap_or("");
    if german {
        format!("{day}. {name}")
    } else {
        format!("{day} {name}")
    }
}

/// mail.ts `money`: `formatMoney` in en-GB or de-DE.
fn money(p: &BillingPrice, german: bool) -> String {
    format_money(
        p.amount,
        &p.currency,
        if german { "de-DE" } else { "en-GB" },
    )
}

/// mail.ts `priceLine`: "4 € a month or 40 € a year" (empty without prices).
fn price_line(prices: &[BillingPrice], german: bool) -> String {
    let find = |id: PriceId| prices.iter().find(|p| p.id == id);
    let month = find(PriceId::Month).map(|p| {
        if german {
            format!("{} im Monat", money(p, german))
        } else {
            format!("{} a month", money(p, german))
        }
    });
    let year = find(PriceId::Year).map(|p| {
        if german {
            format!("{} im Jahr", money(p, german))
        } else {
            format!("{} a year", money(p, german))
        }
    });
    let parts: Vec<String> = month.into_iter().chain(year).collect();
    parts.join(if german { " oder " } else { " or " })
}

/// mail.ts `TrialText`.
struct TrialText {
    subject: String,
    preview: String,
    paragraphs: Vec<String>,
    notes: Vec<String>,
}

/// `${prefix}${prices}${suffix}` when there are prices, else nothing (`${prices ? … : ''}`).
fn with_prices(prices: &str, prefix: &str, suffix: &str) -> String {
    if prices.is_empty() {
        String::new()
    } else {
        format!("{prefix}{prices}{suffix}")
    }
}

/// mail.ts `TRIAL_TEXTS.en`.
fn texts_en(kind: TrialMail, until: &str, deletes: &str, prices: &str) -> TrialText {
    match kind {
        TrialMail::Welcome => TrialText {
            subject: "Welcome to Ensydo Sync".into(),
            preview: format!("Your tasks sync between your devices, free until {until}."),
            paragraphs: vec![
                format!("Your tasks now sync between your devices, free until {until}."),
                "To add your phone or another computer, open Ensydo there and log in with this email.".into(),
            ],
            notes: vec![format!(
                "Already sure? You can choose a plan now{}. It starts when your free days end, so you lose none of them.",
                with_prices(prices, ", ", "")
            )],
        },
        TrialMail::Ending => TrialText {
            subject: format!("Your free sync ends on {until}"),
            preview: "Choose a plan to keep your devices in sync.".into(),
            paragraphs: vec![format!(
                "Your free days of Ensydo Sync end on {until}. To keep your devices in sync, choose a plan{}.",
                with_prices(prices, ": ", "")
            )],
            notes: vec![format!(
                "If you don't, your tasks stay on your devices. Sync pauses, and the copy on our server is deleted on {deletes}."
            )],
        },
        TrialMail::Ended => TrialText {
            subject: "Sync is paused; your tasks are safe on your devices".into(),
            preview: format!("The copy on our server is deleted on {deletes} unless you choose a plan."),
            paragraphs: vec![
                "Your free days of Ensydo Sync are over, so your devices no longer sync. Your tasks stay on each of them, and changes stay on the device they were made on.".into(),
                format!(
                    "Choose a plan{} and they sync again, with everything changed meanwhile.",
                    with_prices(prices, " (", ")")
                ),
            ],
            notes: vec![format!("Without a plan, the copy on our server is deleted on {deletes}.")],
        },
        TrialMail::Deleting => TrialText {
            subject: "Your tasks leave our server tomorrow".into(),
            preview: "Choose a plan today to keep the copy on the server.".into(),
            paragraphs: vec![
                format!(
                    "Your free sync ended on {until}. Tomorrow, {deletes}, the copy of your lists on our server is deleted."
                ),
                format!(
                    "Your tasks stay on your devices either way. With a plan{} they sync again, and the server's copy comes back from them.",
                    with_prices(prices, " (", ")")
                ),
            ],
            notes: vec!["This is the last email about your free trial.".into()],
        },
    }
}

/// mail.ts `TRIAL_TEXTS.de`.
fn texts_de(kind: TrialMail, until: &str, deletes: &str, prices: &str) -> TrialText {
    match kind {
        TrialMail::Welcome => TrialText {
            subject: "Willkommen bei Ensydo Sync".into(),
            preview: format!(
                "Deine Aufgaben synchronisieren sich zwischen deinen Geräten, kostenlos bis {until}."
            ),
            paragraphs: vec![
                format!(
                    "Deine Aufgaben synchronisieren sich jetzt zwischen deinen Geräten, kostenlos bis {until}."
                ),
                "Um dein Handy oder einen anderen Computer hinzuzufügen, öffne Ensydo dort und melde dich mit dieser E-Mail-Adresse an.".into(),
            ],
            notes: vec![format!(
                "Schon überzeugt? Du kannst jetzt schon einen Tarif wählen{}. Er beginnt erst, wenn deine kostenlosen Tage enden, du verlierst also keinen.",
                with_prices(prices, ", ", "")
            )],
        },
        TrialMail::Ending => TrialText {
            subject: format!("Deine kostenlose Synchronisierung endet am {until}"),
            preview: "Wähle einen Tarif, damit deine Geräte synchron bleiben.".into(),
            paragraphs: vec![format!(
                "Deine kostenlosen Tage von Ensydo Sync enden am {until}. Damit deine Geräte synchron bleiben, wähle einen Tarif{}.",
                with_prices(prices, ": ", "")
            )],
            notes: vec![format!(
                "Wenn nicht, bleiben deine Aufgaben auf deinen Geräten. Die Synchronisierung pausiert, und die Kopie auf unserem Server wird am {deletes} gelöscht."
            )],
        },
        TrialMail::Ended => TrialText {
            subject: "Die Synchronisierung pausiert; deine Aufgaben sind auf deinen Geräten sicher".into(),
            preview: format!(
                "Die Kopie auf unserem Server wird am {deletes} gelöscht, wenn du keinen Tarif wählst."
            ),
            paragraphs: vec![
                "Deine kostenlosen Tage von Ensydo Sync sind vorbei, deine Geräte synchronisieren sich nicht mehr. Deine Aufgaben bleiben auf jedem von ihnen, und Änderungen bleiben auf dem Gerät, auf dem sie gemacht wurden.".into(),
                format!(
                    "Wähle einen Tarif{}, und sie synchronisieren sich wieder, mit allem, was sich inzwischen geändert hat.",
                    with_prices(prices, " (", ")")
                ),
            ],
            notes: vec![format!("Ohne Tarif wird die Kopie auf unserem Server am {deletes} gelöscht.")],
        },
        TrialMail::Deleting => TrialText {
            subject: "Deine Aufgaben verlassen morgen unseren Server".into(),
            preview: "Wähle heute einen Tarif, damit die Kopie auf dem Server bleibt.".into(),
            paragraphs: vec![
                format!(
                    "Deine kostenlose Synchronisierung endete am {until}. Morgen, am {deletes}, wird die Kopie deiner Listen auf unserem Server gelöscht."
                ),
                format!(
                    "Deine Aufgaben bleiben so oder so auf deinen Geräten. Mit einem Tarif{} synchronisieren sie sich wieder, und die Kopie auf dem Server kommt von ihnen zurück.",
                    with_prices(prices, " (", ")")
                ),
            ],
            notes: vec!["Das ist die letzte E-Mail zu deinem kostenlosen Test.".into()],
        },
    }
}

/// The subject, text and HTML of a trial mail: `emailTrial` (its texts are `TRIAL_TEXTS`). The
/// link goes to Settings › Plan on the web; `locale` is `users.locale`.
///
/// Fixtures: `fixtures/trial-mails.json`.
#[must_use]
pub fn trial_mail(
    app_url: &Url,
    locale: &str,
    kind: TrialMail,
    facts: &TrialFacts<'_>,
) -> MailParts {
    let german = de(locale);
    let until = trial_day(facts.until, german);
    let deletes = trial_day(facts.deletes, german);
    let prices = price_line(facts.prices, german);
    let t = if german {
        texts_de(kind, &until, &deletes, &prices)
    } else {
        texts_en(kind, &until, &deletes, &prices)
    };
    let link = app_url
        .join("/settings/plan")
        .map_or_else(|_| app_url.to_string(), |u| u.to_string());
    let button = if german {
        "Tarif wählen"
    } else {
        "Choose a plan"
    };
    let host = host(app_url);
    let footer = if german {
        format!("Von Ensydo auf {host}, zu deinem kostenlosen Test von Ensydo Sync.")
    } else {
        format!("Sent by Ensydo on {host} about your free trial of Ensydo Sync.")
    };
    let text = t
        .paragraphs
        .iter()
        .chain(&t.notes)
        .cloned()
        .chain([format!("{button}: {link}")])
        .collect::<Vec<_>>()
        .join("\n\n");
    let content = MailContent {
        lang: if german { "de" } else { "en" }.into(),
        preview: t.preview,
        heading: t.subject.clone(),
        paragraphs: t.paragraphs,
        code: None,
        button: Some(MailButton {
            label: button.into(),
            href: link,
        }),
        notes: t.notes,
        footer,
    };
    MailParts {
        subject: t.subject,
        text,
        html: mail_html(&content),
    }
}

/// Mails a trial mail: `emailTrial`.
///
/// # Errors
/// [`MailError`] when the message can't be built or sent.
pub async fn send_trial(
    sender: &MailSender,
    app_url: &Url,
    email: &str,
    locale: &str,
    kind: TrialMail,
    facts: &TrialFacts<'_>,
) -> Result<(), MailError> {
    let m = trial_mail(app_url, locale, kind, facts);
    sender.send(email, &m.subject, &m.text, Some(m.html)).await
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde::Deserialize;

    #[derive(Deserialize)]
    struct Fixture {
        #[serde(rename = "appUrl")]
        app_url: String,
        mails: Vec<FixtureMail>,
    }

    #[derive(Deserialize)]
    struct FixturePrice {
        id: String,
        amount: f64,
        currency: String,
    }

    #[derive(Deserialize)]
    struct FixtureMail {
        name: String,
        kind: String,
        locale: String,
        prices: Vec<FixturePrice>,
        until: i64,
        deletes: i64,
        subject: String,
        text: String,
        html: String,
    }

    fn kind_of(name: &str) -> TrialMail {
        [
            TrialMail::Welcome,
            TrialMail::Ending,
            TrialMail::Ended,
            TrialMail::Deleting,
        ]
        .into_iter()
        .find(|k| k.as_str() == name)
        .unwrap()
    }

    /// What TS renders for each case (`fixtures/trial-mails.json`), byte for byte.
    #[test]
    fn trial_mails_render_what_ts_renders() {
        let f: Fixture =
            serde_json::from_str(include_str!("../../fixtures/trial-mails.json")).unwrap();
        let url = Url::parse(&f.app_url).unwrap();
        assert!(f.mails.len() >= 20);
        for m in &f.mails {
            let prices: Vec<BillingPrice> = m
                .prices
                .iter()
                .map(|p| BillingPrice {
                    id: if p.id == "month" {
                        PriceId::Month
                    } else {
                        PriceId::Year
                    },
                    amount: p.amount,
                    currency: p.currency.clone(),
                })
                .collect();
            let facts = TrialFacts {
                until: m.until,
                deletes: m.deletes,
                prices: &prices,
            };
            let got = trial_mail(&url, &m.locale, kind_of(&m.kind), &facts);
            assert_eq!(got.subject, m.subject, "{} subject", m.name);
            assert_eq!(got.text, m.text, "{} text", m.name);
            assert_eq!(got.html, m.html, "{} html", m.name);
        }
    }

    #[test]
    fn names_and_days() {
        assert_eq!(TrialMail::Deleting.as_str(), "deleting");
        assert_eq!(trial_day(0, false), "1 January");
        assert_eq!(trial_day(-1, true), "31. Dezember");
    }
}
