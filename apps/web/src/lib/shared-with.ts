import { app } from './app.svelte.js';
import type { Member } from './app/sharing.svelte';

/** The people other than the user in a list (agents left out): who it's shared with */
export const sharedWith = (listId: string): Member[] =>
  app.membersOf(listId).filter((p) => p.id !== app.personalSpace && !p.agentOf);

/** (6p0xZrPZ) Those of them who do a routine there: not who only watches */
export const doingWith = (listId: string): Member[] =>
  sharedWith(listId).filter((p) => p.role !== 'viewer');
