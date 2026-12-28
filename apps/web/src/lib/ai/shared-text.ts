import { m } from '../i18n';

/** Who else sees a shared list, as a row says it; just "Shared" while they aren't known by name */
export const sharedText = (people: string[]) =>
  people.length ? m.ask_shared_with({ people: people.join(', ') }) : m.list_shared();
