//! The HTML part of emails: a port of `apps/server/src/mail-html.ts` (`mailHtml`, `MailContent`).
//!
//! One card in the app's look, built for email clients (tables, inline styles, no SVG), with the
//! inline icon the sender attaches ([`MAIL_ICON_CID`]). Every value is escaped: names come from
//! users. The output is byte for byte what the TS renders (`fixtures/mails.json`).

use std::fmt::Write as _;

/// The Content-ID of the icon attachment the HTML part shows: `MAIL_ICON_CID`.
pub const MAIL_ICON_CID: &str = "icon@ensydo";

/// What an email says, for [`mail_html`]: `MailContent`.
#[derive(Debug, Clone, PartialEq, Eq, Default)]
pub struct MailContent {
    /// `lang`
    pub lang: String,
    /// The inbox's preview line.
    pub preview: String,
    /// `heading`
    pub heading: String,
    /// Paragraphs above the button.
    pub paragraphs: Vec<String>,
    /// A one-time code, shown big in a box under the paragraphs.
    pub code: Option<String>,
    /// None for a notice that must carry no link.
    pub button: Option<MailButton>,
    /// Small print below the button.
    pub notes: Vec<String>,
    /// The last line: why this email came, the instance.
    pub footer: String,
}

/// The button of an email: `MailContent['button']`.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct MailButton {
    /// `label`
    pub label: String,
    /// `href`
    pub href: String,
}

/// `escape`: the five characters HTML needs escaped.
fn escape(s: &str) -> String {
    let mut out = String::with_capacity(s.len());
    for c in s.chars() {
        match c {
            '&' => out.push_str("&amp;"),
            '<' => out.push_str("&lt;"),
            '>' => out.push_str("&gt;"),
            '"' => out.push_str("&quot;"),
            '\'' => out.push_str("&#39;"),
            c => out.push(c),
        }
    }
    out
}

/// The app's font first, then each system's own: `FONT`.
const FONT: &str = "Inter, -apple-system, BlinkMacSystemFont, 'Segoe UI', Roboto, 'Helvetica Neue', Arial, sans-serif";

/// The brand colour every email button wears: `MAIL_BRAND`.
pub const MAIL_BRAND: &str = "#0275e2";

/// The app's colours as the emails wear them: `MAIL_COLORS`, by the name `{{name}}` has in the
/// templates below.
const COLORS: [(&str, &str); 14] = [
    ("ground", "#f6f6f6"),
    ("card", "#ffffff"),
    ("border", "#e5e5e5"),
    ("text", "#0a0a0a"),
    ("muted", "#737373"),
    ("button", MAIL_BRAND),
    ("buttonText", "#ffffff"),
    ("darkGround", "#1e1e21"),
    ("darkCard", "#252528"),
    ("darkBorder", "#39393c"),
    ("darkText", "#ebebed"),
    ("darkMuted", "#9e9ea5"),
    ("well", "#f6f6f6"),
    ("darkWell", "#333337"),
];

/// Pads the inbox's preview line so clients don't fill it up with the email's first words:
/// `PREVIEW_PAD`.
const PREVIEW_PAD_UNIT: &str = "&#847;&zwnj;&nbsp;";

/// Fills `{{name}}` in `template` in one pass: a colour by its name, else `values`. What a value
/// holds is never scanned again.
fn fill(template: &str, values: &[(&str, &str)]) -> String {
    let mut out = String::with_capacity(template.len() + 1024);
    let mut rest = template;
    while let Some(start) = rest.find("{{") {
        let (before, after) = rest.split_at(start);
        out.push_str(before);
        let Some(end) = after.find("}}") else {
            rest = after;
            break;
        };
        let name = after.get(2..end).unwrap_or("");
        let value = values
            .iter()
            .chain(COLORS.iter())
            .find(|(n, _)| *n == name)
            .map_or("", |(_, v)| *v);
        out.push_str(value);
        rest = after.get(end + 2..).unwrap_or("");
    }
    out.push_str(rest);
    out
}

const PAGE: &str = r#"<!doctype html>
<html lang="{{lang}}">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<meta name="color-scheme" content="light dark">
<meta name="supported-color-schemes" content="light dark">
<title>{{heading}}</title>
<style>
  :root { color-scheme: light dark; supported-color-schemes: light dark; }
  @media (prefers-color-scheme: dark) {
    .g { background:{{darkGround}} !important; }
    .c { background:{{darkCard}} !important; border-color:{{darkBorder}} !important; }
    .w { background:{{darkWell}} !important; }
    .t, .h { color:{{darkText}} !important; }
    .m, .m a { color:{{darkMuted}} !important; }
  }
  [data-ogsb] .g { background:{{darkGround}} !important; }
  [data-ogsb] .c { background:{{darkCard}} !important; border-color:{{darkBorder}} !important; }
  [data-ogsb] .w { background:{{darkWell}} !important; }
  [data-ogsc] .t, [data-ogsc] .h { color:{{darkText}} !important; }
  [data-ogsc] .m, [data-ogsc] .m a { color:{{darkMuted}} !important; }
  @media (max-width: 480px) { .c td.pad { padding:28px 22px !important; } }
</style>
<!--[if mso]><style>body, table, td, p, a, span, h1 { font-family:'Segoe UI', Arial, sans-serif !important; }</style><![endif]-->
</head>
<body class="g" style="margin:0;padding:0;background:{{ground}};-webkit-text-size-adjust:100%;text-size-adjust:100%">
<div style="display:none;max-height:0;overflow:hidden;opacity:0;mso-hide:all">{{preview}}{{pad}}</div>
<table role="presentation" class="g" width="100%" cellpadding="0" cellspacing="0" border="0" bgcolor="{{ground}}" style="background:{{ground}}">
<tr><td align="center" style="padding:32px 12px 40px">
<!--[if mso]><table role="presentation" width="520" align="center" cellpadding="0" cellspacing="0" border="0"><tr><td><![endif]-->
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" style="max-width:520px;font-family:{{font}}">
<tr><td style="padding:0 6px 16px">
<table role="presentation" cellpadding="0" cellspacing="0" border="0"><tr>
<td style="vertical-align:middle"><img src="cid:{{cid}}" width="26" height="26" alt="" style="display:block;border:0"></td>
<td class="h" style="vertical-align:middle;padding-left:9px;font-size:17px;line-height:24px;font-weight:600;letter-spacing:-0.01em;color:{{text}}">Ensydo</td>
</tr></table>
</td></tr>
<tr><td class="c" bgcolor="{{card}}" style="background:{{card}};border:1px solid {{border}};border-radius:18px">
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0"><tr><td class="pad" style="padding:32px 32px 28px">
<h1 class="h" style="margin:0 0 14px;font-size:22px;line-height:28px;font-weight:600;letter-spacing:-0.015em;color:{{text}}">{{heading}}</h1>
{{paragraphs}}
{{code}}
{{button}}
{{notes}}
{{link}}
</td></tr></table>
</td></tr>
<tr><td class="m" style="padding:16px 6px 0;font-size:12px;line-height:18px;color:{{muted}}">{{footer}}</td></tr>
</table>
<!--[if mso]></td></tr></table><![endif]-->
</td></tr>
</table>
</body>
</html>"#;

const PARAGRAPH: &str = r#"<p class="t" style="margin:0 0 16px;font-size:16px;line-height:24px;color:{{text}}">{{content}}</p>"#;

const NOTE: &str = r#"<p class="m" style="margin:0 0 8px;font-size:13px;line-height:20px;color:{{muted}}">{{content}}</p>"#;

const CODE: &str = r#"<table role="presentation" cellpadding="0" cellspacing="0" border="0" style="margin:4px 0 24px"><tr>
<td class="w" bgcolor="{{well}}" style="background:{{well}};border-radius:10px;padding:12px 20px 12px 26px">
<span class="t" style="font-size:32px;line-height:40px;font-weight:600;letter-spacing:0.2em;font-variant-numeric:tabular-nums;color:{{text}}">{{content}}</span>
</td></tr></table>"#;

const BUTTON: &str = r#"<table role="presentation" cellpadding="0" cellspacing="0" border="0" style="margin:8px 0 24px"><tr>
<td class="b" bgcolor="{{button}}" style="background:{{button}};border-radius:8px;mso-padding-alt:12px 20px">
<a href="{{href}}" style="display:inline-block;padding:12px 20px;font-size:15px;font-weight:600;line-height:20px;color:{{buttonText}};text-decoration:none;border-radius:8px">{{content}}</a>
</td></tr></table>"#;

const LINK: &str = r#"<p class="m" style="margin:16px 0 0;font-size:12px;line-height:18px;color:{{muted}};word-break:break-all"><a href="{{href}}" style="color:{{muted}}">{{href}}</a></p>"#;

fn joined(template: &str, texts: &[String]) -> String {
    let mut out = String::new();
    for (i, text) in texts.iter().enumerate() {
        if i > 0 {
            out.push('\n');
        }
        out.push_str(&fill(template, &[("content", &escape(text))]));
    }
    out
}

/// The HTML part of an email: `mailHtml`.
#[must_use]
pub fn mail_html(m: &MailContent) -> String {
    let href = m.button.as_ref().map(|b| escape(&b.href));
    let code = m
        .code
        .as_deref()
        .filter(|c| !c.is_empty())
        .map(|c| fill(CODE, &[("content", &escape(c))]))
        .unwrap_or_default();
    let button = match (&m.button, &href) {
        (Some(b), Some(href)) => fill(BUTTON, &[("href", href), ("content", &escape(&b.label))]),
        _ => String::new(),
    };
    let link = href
        .as_deref()
        .filter(|h| !h.is_empty())
        .map(|href| fill(LINK, &[("href", href)]))
        .unwrap_or_default();
    let mut pad = String::new();
    for _ in 0..60 {
        let _ = write!(pad, "{PREVIEW_PAD_UNIT}");
    }
    fill(
        PAGE,
        &[
            ("lang", &escape(&m.lang)),
            ("heading", &escape(&m.heading)),
            ("preview", &escape(&m.preview)),
            ("pad", &pad),
            ("font", FONT),
            ("cid", MAIL_ICON_CID),
            ("paragraphs", &joined(PARAGRAPH, &m.paragraphs)),
            ("code", &code),
            ("button", &button),
            ("notes", &joined(NOTE, &m.notes)),
            ("link", &link),
            ("footer", &escape(&m.footer)),
        ],
    )
}
