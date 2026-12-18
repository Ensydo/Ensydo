import { firstPerson } from './client';

/**
 * Before each file: one throwaway account on the main server. On a fresh database the first
 * person to sign up becomes the instance's admin, who syncs without a plan; this makes sure that
 * isn't a test's user, whichever file runs first (the billing servers share the database). It is
 * the same account in every file (client.ts firstPerson), so admin.test.ts can sign in as it.
 */
await firstPerson();
