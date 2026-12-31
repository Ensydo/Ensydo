import { describe, expect, it } from 'vitest';
import { draftChanges, draftFateText } from './drafts';

describe('drafts (History › Drafts)', () => {
  it('tells what was changed in a line, with the first line added to the description', () => {
    expect(
      draftChanges([
        { what: 'body', added: ['', '- [ ] Notes from the train', 'more'], removed: 0 },
        { what: 'checklist', count: 1 },
        { what: 'comments', count: 2 },
      ]),
    ).toBe('Description: + Notes from the train · 1 checklist line · 2 comments');
    expect(draftChanges([{ what: 'body', added: [], removed: 2 }, { what: 'dates' }])).toBe(
      'Description edited · Date changed',
    );
    expect(draftChanges([{ what: 'comment', body: '\n# ask about the shots\nand more' }])).toBe(
      'Comment: ask about the shots',
    );
  });

  it('says what happened to it, naming others but not the user', () => {
    const nameOf = (id: string) => (id === 'ben' ? 'Ben' : '?');
    const listName = (id: string) => (id === 'work' ? 'Work' : null);
    expect(draftFateText({ how: 'deleted', by: 'ben' }, 'me', nameOf, listName)).toBe(
      'Ben deleted it for good',
    );
    expect(draftFateText({ how: 'deleted', by: 'me' }, 'me', nameOf, listName)).toBe(
      'Deleted for good on another device',
    );
    expect(draftFateText({ how: 'deleted', by: null }, 'me', nameOf, listName)).toBe(
      'Deleted for good on another device',
    );
    expect(draftFateText({ how: 'moved', by: 'ben', to: 'work' }, 'me', nameOf, listName)).toBe(
      "Ben moved it to Work, which you can't edit",
    );
    expect(draftFateText({ how: 'moved', by: 'me', to: 'gone' }, 'me', nameOf, listName)).toBe(
      "Moved to a list you can't edit",
    );
    expect(draftFateText({ how: 'deleted', by: null }, 'me', nameOf, listName, 'list')).toBe(
      'You no longer have this list',
    );
    expect(draftFateText({ how: 'deleted', by: null }, 'me', nameOf, listName, 'routine')).toBe(
      'It’s gone',
    );
  });
});
