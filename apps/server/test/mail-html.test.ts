import { readFile } from 'node:fs/promises';
import { describe, expect, it } from 'vitest';
import {
  emailCode,
  emailInvitation,
  emailJoinInvitation,
  emailPasswordReset,
  type MailSender,
} from '../src/mail';
import { MAIL_BRAND, MAIL_COLORS as C, mailHtml } from '../src/mail-html';
import { MAIL_ICON_PNG } from '../src/mail-icon';

const appUrl = new URL('https://ensydo.example');

function capture() {
  const sent: { to: string; subject: string; text: string; html?: string }[] = [];
  const send: MailSender = async (to, subject, text, html) =>
    void sent.push({ to, subject, text, html });
  return { sent, send };
}

describe('invitation emails', () => {
  it('send an HTML part next to the text, with names escaped', async () => {
    const { sent, send } = capture();
    const from = 'Eve <script>alert(1)</script> & "co"';
    const link = 'https://ensydo.example/join#token=abc&x=1';
    await emailJoinInvitation(send, appUrl, { to: 'a@b.test', from, link, locale: 'de' });
    const [mail] = sent;
    expect(mail!.text).toContain(link);
    expect(mail!.html).toContain('lang="de"');
    expect(mail!.html).toContain('href="https://ensydo.example/join#token=abc&amp;x=1"');
    expect(mail!.html).toContain('Konto erstellen');
    expect(mail!.html).not.toContain('<script>');
    expect(mail!.html).toContain('Eve &lt;script&gt;alert(1)&lt;/script&gt; &amp; &quot;co&quot;');
    // The icon is an inline attachment, not a link to the server.
    expect(mail!.html).toContain('src="cid:icon@ensydo"');
    expect(mail!.html).not.toContain('/icons/');
  });

  it('say where to get the Android app when the server offers it', async () => {
    const { sent, send } = capture();
    const invite = {
      to: 'a@b.test',
      from: 'Ann',
      link: 'https://ensydo.example/join',
      locale: 'en',
    };
    await emailJoinInvitation(send, appUrl, { ...invite, android: true });
    await emailJoinInvitation(send, appUrl, invite);
    expect(sent[0]!.text).toContain('get the app: https://ensydo.example/android');
    expect(sent[0]!.html).toContain('https://ensydo.example/android');
    expect(sent[1]!.text).not.toContain('/android');
  });

  it('list invitations too, in English by default', async () => {
    const { sent, send } = capture();
    await emailInvitation(send, appUrl, { to: 'a@b.test', from: 'ann@x.test', locale: 'fr' });
    expect(sent[0]!.html).toContain('lang="en"');
    expect(sent[0]!.html).toContain('Open Ensydo to accept');
    expect(sent[0]!.html).toContain('href="https://ensydo.example/"');
  });
});

describe('every email', () => {
  it('has the HTML part: password reset and codes, in both languages', async () => {
    const { sent, send } = capture();
    await emailPasswordReset(send, appUrl, 'a@b.test', 'tok', 'de');
    await emailCode(send, appUrl, 'a@b.test', '123456', 'confirm', 'en');
    expect(sent[0]!.html).toContain('lang="de"');
    expect(sent[0]!.html).toContain('Neues Passwort festlegen');
    expect(sent[0]!.html).toContain(
      'href="https://ensydo.example/reset-password#token=tok&amp;email=a%40b.test"',
    );
    expect(sent[1]!.subject).toBe('123456 is your Ensydo code');
    expect(sent[1]!.html).toContain('to confirm this address for your Ensydo account');
    // The code stands in its own box under a heading in words; it has nothing to click: a mail
    // scanner can't use it up.
    expect(sent[1]!.html).toMatch(/<title>Your Ensydo code<\/title>/);
    expect(sent[1]!.html).toMatch(/class="w"[^>]*>\s*<span[^>]*>123456<\/span>/);
    expect(sent[1]!.html).not.toContain('href=');
    expect(sent[0]!.text).toContain('https://ensydo.example/');
    for (const m of sent) expect(m.html).toContain('src="cid:icon@ensydo"');
  });

  it('is written in the recipient’s language: English unless German', async () => {
    const { sent, send } = capture();
    await emailCode(send, appUrl, 'a@b.test', '123456', 'confirm', 'de');
    await emailPasswordReset(send, appUrl, 'a@b.test', 'tok', 'fr');
    expect(sent[0]!.subject).toBe('123456 ist dein Ensydo-Code');
    expect(sent[0]!.text).toContain('zum Bestätigen dieser Adresse für dein Ensydo-Konto');
    expect(sent[0]!.html).toContain('lang="de"');
    expect(sent[0]!.html).toMatch(/<h1[^>]*>Dein Ensydo-Code<\/h1>/);
    expect(sent[0]!.html).not.toMatch(/<h1[^>]*>123456/);
    expect(sent[0]!.html).toContain('Von Ensydo auf ensydo.example');
    expect(sent[1]!.html).toContain('lang="en"');
    expect(sent[1]!.text).toContain('https://ensydo.example/reset-password#token=tok');
  });

  it("attaches the app's own icon", async () => {
    const icon = await readFile(new URL('../../web/static/icons/icon-192.png', import.meta.url));
    expect(Buffer.from(MAIL_ICON_PNG, 'base64').equals(icon), 'regenerate mail-icon.ts').toBe(true);
  });
});

/** WCAG relative luminance of a #rrggbb colour */
function luminance(hex: string): number {
  const [r, g, b] = [1, 3, 5].map((i) => {
    const c = parseInt(hex.slice(i, i + 2), 16) / 255;
    return c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
  });
  return 0.2126 * r! + 0.7152 * g! + 0.0722 * b!;
}

/** WCAG contrast ratio of two colours, given as luminances */
const ratio = (a: number, b: number) => (Math.max(a, b) + 0.05) / (Math.min(a, b) + 0.05);
const contrast = (a: string, b: string) => ratio(luminance(a), luminance(b));

/**
 * A colour after a client's own dark mode (Chromium's, as in Android WebView: CIELAB lightness
 * inverted), given as a luminance. It inverts light backgrounds and dark text and borders and
 * keeps the rest, so the dark light-mode button stays dark (fzVs4OyE).
 */
function inverted(hex: string): number {
  const y = luminance(hex);
  const l = y > 216 / 24389 ? 116 * Math.cbrt(y) - 16 : (24389 / 27) * y;
  const li = 100 - l;
  return li > 8 ? ((li + 16) / 116) ** 3 : (li * 27) / 24389;
}

describe('the email button', () => {
  const html = mailHtml({
    lang: 'en',
    preview: 'p',
    heading: 'h',
    paragraphs: [],
    button: { label: 'Go', href: 'https://ensydo.example/' },
    notes: [],
    footer: 'f',
  });

  it('is the brand colour, readable and standing out in light and in the dark scheme (WCAG AA)', () => {
    expect(C.button).toBe(MAIL_BRAND);
    expect(contrast(C.buttonText, C.button)).toBeGreaterThanOrEqual(4.5);
    expect(contrast(C.button, C.card)).toBeGreaterThanOrEqual(3);
    expect(contrast(C.button, C.darkCard)).toBeGreaterThanOrEqual(3);
    // The dark scheme keeps the button as it is.
    expect(html).not.toMatch(/\.b \{/);
  });

  it('stands out when the client darkens the light email itself', () => {
    // A client's own dark mode inverts the white card and keeps the coloured button (fzVs4OyE).
    expect(ratio(luminance(C.button), inverted(C.card))).toBeGreaterThanOrEqual(3);
  });
});
