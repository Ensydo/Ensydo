import { updateProfile, type SyncEngine } from '@ensydo/kernel';

/**
 * Asking for the name others see (ddtwhtV0): inline, when the user first shares a list or answers
 * an invitation without one (NamePrompt), no longer as a step after sign-up (sign-in lab). The name lives in the encrypted profile space.
 */

/** A first name from an email, to start from: "bob.smith@…" → "Bob", "ux-bob-1101@…" → "Bob". */
export function guessName(email: string | null | undefined): string {
  const local = (email ?? '').split('@')[0] ?? '';
  const parts = local.split(/[._\-+\s\d]+/).filter((p) => /^\p{L}+$/u.test(p));
  // The first part that looks like a name; two letters only when there's nothing else.
  const part = parts.find((p) => p.length >= 3) ?? parts[0] ?? '';
  return part ? part[0]!.toLocaleUpperCase() + part.slice(1).toLocaleLowerCase() : '';
}

/** Saves the name into the user's (encrypted) profile; an empty one is no name. */
export async function saveName(engine: SyncEngine, space: string, name: string) {
  await updateProfile(engine, space, { name: name.trim() || null });
}
