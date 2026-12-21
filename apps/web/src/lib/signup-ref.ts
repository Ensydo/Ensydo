import { SIGNUP_REF } from '@ensydo/kernel';

// api.ts reads it by this name when signing up.
const KEY = 'ensydo:signup-ref';

/** Keeps the campaign a link to the app came with (?ref=), for the signup; a newer one replaces it. */
export function keepSignupRef(href: string) {
  try {
    const ref = new URL(href).searchParams.get('ref');
    if (ref && SIGNUP_REF.test(ref)) localStorage.setItem(KEY, ref);
  } catch {
    // Nothing to keep.
  }
}

/** The signup went through: the campaign was told */
export function clearSignupRef() {
  try {
    localStorage.removeItem(KEY);
  } catch {
    // Nothing to clear.
  }
}
