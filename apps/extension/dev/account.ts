/**
 * A password account on the e2e server (dev/e2e-server.sh) for the smoke scripts, made over its
 * API as apps/web/e2e/helpers.ts makes setUp's: the code the server mails for the sign-up (read
 * from the e2e server's Mailpit), the login keys of PASSWORD derived as the
 * app derives them (core's deriveLoginKeys, at LOGIN_KDF: quick here; the app moves the account to
 * stronger parameters at its first login), and a client address of its own (the server counts
 * sign-ups and code mails per address). Nothing is signed in: the scripts log in on the screens.
 */
import { randomInt } from 'node:crypto';

/** The password of every account `passwordAccount` makes */
export const PASSWORD = 'clipper-password-123';

interface Core {
  LOGIN_KDF: unknown;
  deriveLoginKeys(email: string, password: string, kdf: unknown): Promise<{ authKey: string }>;
}
// @ensydo/kernel's sources (its Node runtime, on the kernel's WASM build), run by tsx (the
// extension has no dependency on it; a computed specifier, so this package's type check doesn't
// take the kernel's sources in).
const coreUrl = new URL('../../../packages/kernel/src/index.ts', import.meta.url).href;

/**
 * The mails the e2e server on `server` sent to `to` so far, oldest first: from its Mailpit
 * (dev/e2e-server.sh: the web API on 8025 + 10·n, the app on 8790 + 10·n), or E2E_MAILPIT_URL.
 */
async function mailsTo(server: string, to: string): Promise<string[]> {
  const mailpit =
    process.env.E2E_MAILPIT_URL ?? `http://127.0.0.1:${Number(new URL(server).port) - 765}`;
  const query = encodeURIComponent(`to:"${to}"`);
  const list = (await (await fetch(`${mailpit}/api/v1/search?query=${query}`)).json()) as {
    messages: { ID: string }[];
  };
  const texts: string[] = [];
  // Newest first there.
  for (const { ID } of [...list.messages].reverse())
    texts.push(
      ((await (await fetch(`${mailpit}/api/v1/message/${ID}`)).json()) as { Text: string }).Text,
    );
  return texts;
}

/** POST as JSON, again while the server says it's busy hashing (429 busy). */
async function post(url: string, body: unknown, ip: string): Promise<Response> {
  for (let attempt = 1; ; attempt++) {
    const res = await fetch(url, {
      method: 'POST',
      headers: { 'content-type': 'application/json', 'x-forwarded-for': ip },
      body: JSON.stringify(body),
    });
    if (res.status !== 429 || attempt === 20) return res;
    const { error } = (await res
      .clone()
      .json()
      .catch(() => ({}))) as { error?: string };
    if (error !== 'busy') return res;
    await new Promise((resolve) => setTimeout(resolve, 100 * attempt + randomInt(100)));
  }
}

/** Makes the account `email` (PASSWORD) on the e2e server at `server`, nothing set up yet. */
export async function passwordAccount(server: string, email: string) {
  const { LOGIN_KDF, deriveLoginKeys } = (await import(coreUrl)) as Core;
  const ip = `198.${18 + randomInt(2)}.${randomInt(256)}.${1 + randomInt(254)}`;
  const before = (await mailsTo(server, email)).length;
  const asked = await post(`${server}/api/auth/signup/code`, { email }, ip);
  if (asked.status !== 204 && asked.status !== 404)
    throw new Error(`signup code: ${asked.status} ${await asked.text()}`);
  let code: string | undefined;
  if (asked.status === 204) {
    for (let i = 0; i < 100 && !code; i++) {
      const mail = (await mailsTo(server, email))[before];
      code = mail ? /^(\d{6})$/m.exec(mail)?.[1] : undefined;
      if (!code) await new Promise((resolve) => setTimeout(resolve, 100));
    }
    if (!code) throw new Error(`no code mailed to ${email}`);
  }
  const { authKey } = await deriveLoginKeys(email, PASSWORD, LOGIN_KDF);
  const res = await post(
    `${server}/api/auth/password/signup`,
    { email, password: authKey, kdf: LOGIN_KDF, ...(code ? { code } : {}) },
    ip,
  );
  if (!res.ok) throw new Error(`signup: ${res.status} ${await res.text()}`);
  // The sign-up's session goes again: it isn't one of the account's devices.
  const cookie = res.headers
    .getSetCookie()
    .map((c) => c.split(';')[0])
    .join('; ');
  if (cookie)
    await fetch(`${server}/api/auth/logout`, {
      method: 'POST',
      headers: { cookie, 'x-forwarded-for': ip },
    });
}
