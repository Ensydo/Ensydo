/**
 * The HTML part of emails (q5BTmAQ6, mNujgF2v): one card in the app's look (its greys and page
 * colours, the Ensydo accent's button, its corners and type, the app icon), sent next to the
 * plain-text part. Built for email clients: tables, inline styles, no SVG; Inter where it's
 * installed, the system's font elsewhere (a web font would be a remote load); the app's dark
 * colours where the client supports a dark scheme (Apple Mail, iOS Mail, Outlook.com). Every value is
 * escaped: names come from users. The icon is an inline attachment (MAIL_ICON_CID, mail-icon.ts),
 * not a link: it needs no "load images", and loading it can't tell a server the email was read.
 */

/** The Content-ID of the icon attachment the HTML part shows (smtpSender attaches it) */
export const MAIL_ICON_CID = 'icon@ensydo';

export interface MailContent {
  lang: string;
  /** The inbox's preview line */
  preview: string;
  heading: string;
  /** Paragraphs above the button */
  paragraphs: string[];
  /** A one-time code, shown big in a box under the paragraphs (emailCode) */
  code?: string;
  /** None for a notice that must carry no link (emailShareNotice) */
  button?: { label: string; href: string };
  /** Small print below the button */
  notes: string[];
  /** The last line: why this email came, the instance */
  footer: string;
}

const escape = (s: string) =>
  s.replace(
    /[&<>"']/g,
    (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]!,
  );

/** The app's font first (assets/fonts), then each system's own */
const FONT =
  "Inter, -apple-system, BlinkMacSystemFont, 'Segoe UI', Roboto, 'Helvetica Neue', Arial, sans-serif";

/**
 * The brand colour every email button wears, in light, dark and in clients that darken the email
 * themselves: the app's solid, its primary buttons' colour (apps/web/src/lib/brand.ts
 * `BRAND.solid`). White text reads on it (WCAG AA) and it stands out on the light and the dark
 * card (3:1; the brand text, darker, doesn't on the dark one). Change it with the brand.
 */
export const MAIL_BRAND = '#007ac0';

/**
 * The app's colours (routes/layout.css), as 8-bit hex: light is the default white theme (the
 * ground its `--muted`, the card its page, `--border`, `--foreground`, `--muted-foreground`), dark
 * the default Ash page as the card on the Charcoal page, its border (white 9 %) and text.
 */
export const MAIL_COLORS = {
  ground: '#f6f6f6',
  card: '#ffffff',
  border: '#e5e5e5',
  text: '#0a0a0a',
  muted: '#737373',
  button: MAIL_BRAND,
  buttonText: '#ffffff',
  darkGround: '#1e1e21',
  darkCard: '#252528',
  darkBorder: '#39393c',
  darkText: '#ebebed',
  darkMuted: '#9e9ea5',
  /** The code's box: the app's `--muted` on the card, light and dark */
  well: '#f6f6f6',
  darkWell: '#333337',
};
const C = MAIL_COLORS;

/**
 * Pads the inbox's preview line so clients don't fill it up with the email's first words (the
 * header's "Ensydo", the heading): invisible joiners and spaces after the preview text.
 */
const PREVIEW_PAD = '&#847;&zwnj;&nbsp;'.repeat(60);

export function mailHtml(m: MailContent): string {
  const p = (text: string) =>
    `<p class="t" style="margin:0 0 16px;font-size:16px;line-height:24px;color:${C.text}">${escape(text)}</p>`;
  const note = (text: string) =>
    `<p class="m" style="margin:0 0 8px;font-size:13px;line-height:20px;color:${C.muted}">${escape(text)}</p>`;
  const href = m.button && escape(m.button.href);
  return `<!doctype html>
<html lang="${escape(m.lang)}">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<meta name="color-scheme" content="light dark">
<meta name="supported-color-schemes" content="light dark">
<title>${escape(m.heading)}</title>
<style>
  :root { color-scheme: light dark; supported-color-schemes: light dark; }
  @media (prefers-color-scheme: dark) {
    .g { background:${C.darkGround} !important; }
    .c { background:${C.darkCard} !important; border-color:${C.darkBorder} !important; }
    .w { background:${C.darkWell} !important; }
    .t, .h { color:${C.darkText} !important; }
    .m, .m a { color:${C.darkMuted} !important; }
  }
  [data-ogsb] .g { background:${C.darkGround} !important; }
  [data-ogsb] .c { background:${C.darkCard} !important; border-color:${C.darkBorder} !important; }
  [data-ogsb] .w { background:${C.darkWell} !important; }
  [data-ogsc] .t, [data-ogsc] .h { color:${C.darkText} !important; }
  [data-ogsc] .m, [data-ogsc] .m a { color:${C.darkMuted} !important; }
  @media (max-width: 480px) { .c td.pad { padding:28px 22px !important; } }
</style>
<!--[if mso]><style>body, table, td, p, a, span, h1 { font-family:'Segoe UI', Arial, sans-serif !important; }</style><![endif]-->
</head>
<body class="g" style="margin:0;padding:0;background:${C.ground};-webkit-text-size-adjust:100%;text-size-adjust:100%">
<div style="display:none;max-height:0;overflow:hidden;opacity:0;mso-hide:all">${escape(m.preview)}${PREVIEW_PAD}</div>
<table role="presentation" class="g" width="100%" cellpadding="0" cellspacing="0" border="0" bgcolor="${C.ground}" style="background:${C.ground}">
<tr><td align="center" style="padding:32px 12px 40px">
<!--[if mso]><table role="presentation" width="520" align="center" cellpadding="0" cellspacing="0" border="0"><tr><td><![endif]-->
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" style="max-width:520px;font-family:${FONT}">
<tr><td style="padding:0 6px 16px">
<table role="presentation" cellpadding="0" cellspacing="0" border="0"><tr>
<td style="vertical-align:middle"><img src="cid:${MAIL_ICON_CID}" width="26" height="26" alt="" style="display:block;border:0"></td>
<td class="h" style="vertical-align:middle;padding-left:9px;font-size:17px;line-height:24px;font-weight:600;letter-spacing:-0.01em;color:${C.text}">Ensydo</td>
</tr></table>
</td></tr>
<tr><td class="c" bgcolor="${C.card}" style="background:${C.card};border:1px solid ${C.border};border-radius:18px">
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0"><tr><td class="pad" style="padding:32px 32px 28px">
<h1 class="h" style="margin:0 0 14px;font-size:22px;line-height:28px;font-weight:600;letter-spacing:-0.015em;color:${C.text}">${escape(m.heading)}</h1>
${m.paragraphs.map(p).join('\n')}
${
  m.code
    ? `<table role="presentation" cellpadding="0" cellspacing="0" border="0" style="margin:4px 0 24px"><tr>
<td class="w" bgcolor="${C.well}" style="background:${C.well};border-radius:10px;padding:12px 20px 12px 26px">
<span class="t" style="font-size:32px;line-height:40px;font-weight:600;letter-spacing:0.2em;font-variant-numeric:tabular-nums;color:${C.text}">${escape(m.code)}</span>
</td></tr></table>`
    : ''
}
${
  m.button
    ? `<table role="presentation" cellpadding="0" cellspacing="0" border="0" style="margin:8px 0 24px"><tr>
<td class="b" bgcolor="${C.button}" style="background:${C.button};border-radius:8px;mso-padding-alt:12px 20px">
<a href="${href}" style="display:inline-block;padding:12px 20px;font-size:15px;font-weight:600;line-height:20px;color:${C.buttonText};text-decoration:none;border-radius:8px">${escape(m.button.label)}</a>
</td></tr></table>`
    : ''
}
${m.notes.map(note).join('\n')}
${href ? `<p class="m" style="margin:16px 0 0;font-size:12px;line-height:18px;color:${C.muted};word-break:break-all"><a href="${href}" style="color:${C.muted}">${href}</a></p>` : ''}
</td></tr></table>
</td></tr>
<tr><td class="m" style="padding:16px 6px 0;font-size:12px;line-height:18px;color:${C.muted}">${escape(m.footer)}</td></tr>
</table>
<!--[if mso]></td></tr></table><![endif]-->
</td></tr>
</table>
</body>
</html>`;
}
