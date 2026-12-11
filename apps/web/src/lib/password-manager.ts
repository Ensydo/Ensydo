/**
 * Asks the browser's own password manager to save a login: the Credential Management API, which
 * only Chromium has (Chrome, Edge, Brave). Extensions (Proton Pass, Bitwarden) don't hear it: they
 * watch submitted forms (leKjd4TB). It never says whether the user saved it, and never throws.
 */
export async function offerToSave(id: string, password: string, name = id): Promise<void> {
  const Store = (globalThis as { PasswordCredential?: PasswordCredentialConstructor })
    .PasswordCredential;
  if (!Store || !id || !password) return;
  try {
    await navigator.credentials.store(new Store({ id, password, name }));
  } catch {
    // Not offered (saving passwords is off, or not a secure context).
  }
}

type PasswordCredentialConstructor = new (data: {
  id: string;
  password: string;
  name?: string;
}) => Credential;
