/**
 * Attributes for an input that asks for someone *else's* email (sharing, invitations), so
 * browsers and password managers don't offer the user's own login there (D12RJKJc).
 * Each one is what that manager documents for "don't fill this field":
 * - `autocomplete="off"`: the browser's own form/address autofill (Chromium, Firefox, Safari).
 * - `data-1p-ignore`: 1Password.
 * - `data-lpignore`: LastPass.
 * - `data-bwignore`: Bitwarden.
 * - `data-form-type="other"`: Dashlane.
 * - `data-protonpass-ignore`: Proton Pass.
 * Keep the input's `name`/`id` free of "email"/"user" too: managers match on those.
 */
export const notCredential = {
  autocomplete: 'off',
  'data-1p-ignore': 'true',
  'data-lpignore': 'true',
  'data-bwignore': 'true',
  'data-form-type': 'other',
  'data-protonpass-ignore': 'true',
} as const;
