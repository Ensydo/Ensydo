import { describe, expect, it, vi } from 'vitest';

const members = vi.hoisted(() => ({
  l1: [
    { id: 'me', email: 'me@x' },
    { id: 'kathi', email: 'kathi@x' },
    { id: 'bot', email: null, agentOf: 'me' },
  ],
  l2: [{ id: 'me', email: 'me@x' }],
}));
vi.mock('./app.svelte.js', () => ({
  app: {
    personalSpace: 'me',
    membersOf: (id: string) => members[id as keyof typeof members] ?? [],
  },
}));
import { sharedWith } from './shared-with';

describe('sharedWith', () => {
  it('is the people other than the user, agents left out', () => {
    expect(sharedWith('l1').map((p) => p.id)).toEqual(['kathi']);
    expect(sharedWith('l2')).toEqual([]);
  });
});
