import { expect, type Page } from '@playwright/test';
import { test, haveAccount, mailedCode, ownAddress } from './helpers';

/**
 * Password managers save a sign-up's password, not the recovery key in its place (leKjd4TB: Proton
 * Pass offered to save only after the recovery key step). They can't be driven in a test, so this
 * checks what they go by: the fields' types and `autocomplete`, the form's submit holding them,
 * the Credential Management API's call (Chromium's own manager), and the screen after the
 * sign-up holding no login form (Proton Pass offers a submitted form only once none of its kind
 * is left on the page: it took the recovery key's save form for the sign-up failing).
 */

type Field = { type: string; autocomplete: string; value: string };

/** Records every form submit (its inputs) and every `navigator.credentials.store` call. */
async function watchSaves(page: Page) {
  await page.addInitScript(() => {
    const w = window as unknown as {
      __submits: Field[][];
      __stored: { id: string; password: string }[];
      PasswordCredential: unknown;
    };
    w.__submits = [];
    w.__stored = [];
    document.addEventListener(
      'submit',
      (e) => {
        const form = e.target as HTMLFormElement;
        w.__submits.push(
          Array.from(form.querySelectorAll('input')).map((el) => ({
            type: el.type,
            autocomplete: el.autocomplete,
            value: el.value,
          })),
        );
      },
      true,
    );
    // Stands in for Chromium's: headless has no password manager to answer.
    w.PasswordCredential = class {
      id: string;
      password: string;
      constructor(data: { id: string; password: string }) {
        this.id = data.id;
        this.password = data.password;
      }
    };
    Object.defineProperty(navigator.credentials, 'store', {
      value: async (c: { id: string; password: string }) => {
        w.__stored.push({ id: c.id, password: c.password });
        return c;
      },
    });
  });
  const read = <T>(key: '__submits' | '__stored') =>
    page.evaluate((k) => (window as unknown as Record<string, unknown>)[k], key) as Promise<T>;
  return {
    submits: () => read<Field[][]>('__submits'),
    stored: () => read<{ id: string; password: string }[]>('__stored'),
  };
}

/** A submitted form's login: its username and its password field (by autocomplete). */
function loginOf(fields: Field[] = []) {
  return {
    username: fields.find((f) => f.autocomplete === 'username')?.value,
    password: fields.find((f) => f.type === 'password')?.value,
    passwordKind: fields.find((f) => f.type === 'password')?.autocomplete,
  };
}

/** What a password manager would take for a login form on the page right now */
const loginFields = (page: Page) =>
  page.evaluate(
    () =>
      document.querySelectorAll(
        'input[type=password], input[autocomplete~=username], input[autocomplete$=-password]',
      ).length,
  );

/** The recovery key screen: no login form until "Password manager", then its submit. */
async function recoveryKeySaves(page: Page, saves: Awaited<ReturnType<typeof watchSaves>>) {
  const shown = page.getByTestId('recovery-key');
  await expect(shown).toBeVisible({ timeout: 15_000 });
  expect(await loginFields(page)).toBe(0);
  const key = (await shown.textContent())!.trim();
  const before = (await saves.submits()).length;
  await page.getByTestId('rk-pm').click();
  await expect.poll(async () => (await saves.submits()).length).toBe(before + 1);
  const sent = loginOf((await saves.submits())[before]);
  expect(sent.password).toBe(key);
  expect(sent.username).toMatch(/\(recovery key\)$/);
  expect((await saves.stored()).at(-1)).toEqual({ id: sent.username, password: key });
  // Proton Pass offers it once the submitted form is gone.
  await expect.poll(() => loginFields(page)).toBe(0);
  expect(await page.getByTestId('rk-save').evaluate((el) => el.tagName)).toBe('DIV');
}

// @feature:account.sign-up
test('password sign-up: the email and new password are what the form submits and saves', async ({
  browser,
}) => {
  const ctx = await browser.newContext(ownAddress());
  const page = await ctx.newPage();
  const saves = await watchSaves(page);
  const email = `e2e-pm-${Date.now()}@example.test`;
  const password = 'pm-password-123';
  await page.goto('/');
  await haveAccount(page);
  await page.getByTestId('tab-signup').click();
  // Email and password in one form (tszcu81w), then the code mailed to the address (nLGOWYoo).
  const emailField = page.locator('#email');
  const passwordField = page.getByLabel('Password', { exact: true });
  await emailField.fill(email);
  await expect(emailField).toHaveAttribute('type', 'email');
  await expect(emailField).toHaveAttribute('autocomplete', 'username');
  await expect(passwordField).toHaveAttribute('type', 'password');
  await expect(passwordField).toHaveAttribute('autocomplete', 'new-password');
  // One form: both fields and its submit button.
  const next = page.getByTestId('login-submit');
  await expect(next).toHaveAttribute('type', 'submit');
  const sameForm = await page.evaluate(() => {
    const form = document.querySelector('#email')?.closest('form');
    return (
      !!form &&
      form === document.querySelector('#password')?.closest('form') &&
      form.contains(document.querySelector('[data-testid="login-submit"]'))
    );
  });
  expect(sameForm).toBe(true);

  const before = (await saves.submits()).length;
  await passwordField.fill(password);
  await next.click();
  await expect.poll(async () => (await saves.submits()).length).toBe(before + 1);
  expect(loginOf((await saves.submits())[before])).toEqual({
    username: email,
    password,
    passwordKind: 'new-password',
  });
  // Offered to the password manager once the code made the account, not before.
  await expect(page.getByTestId('signup-code')).toBeVisible();
  expect(await saves.stored()).toEqual([]);
  await page.getByTestId('signup-code').fill(await mailedCode(email));
  await expect.poll(saves.stored).toEqual([{ id: email, password }]);

  await recoveryKeySaves(page, saves);
  await ctx.close();
});
