import { expect, type Locator } from '@playwright/test';

/**
 * An email field for someone else (share, invite) must tell browsers and password managers not
 * to fill in the user's own login (D12RJKJc). These are the opt-outs each one documents; see
 * src/lib/not-credential.ts.
 */
export async function expectNotCredential(field: Locator) {
  await expect(field).toHaveAttribute('autocomplete', 'off'); // browser autofill
  await expect(field).toHaveAttribute('data-1p-ignore'); // 1Password
  await expect(field).toHaveAttribute('data-lpignore', 'true'); // LastPass
  await expect(field).toHaveAttribute('data-bwignore'); // Bitwarden
  await expect(field).toHaveAttribute('data-form-type', 'other'); // Dashlane
  await expect(field).toHaveAttribute('data-protonpass-ignore'); // Proton Pass
  // Managers also guess from name/id: nothing there may read as a login field.
  for (const attr of ['name', 'id']) {
    expect((await field.getAttribute(attr)) ?? '').not.toMatch(/mail|user|login/i);
  }
}
