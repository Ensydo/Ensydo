import { loggedIn } from './client';

/**
 * Before each file: one throwaway account on the main server. On a fresh database the first
 * person to sign up becomes the instance's admin, who syncs without a plan; this makes sure that
 * isn't a test's user, whichever file runs first (the billing servers share the database).
 */
await loggedIn('first-person');
