import { describe, expect, it } from 'vitest';
import { displayName, formerMember, initials, unnamed, type WhoIsIn } from './people';

const ME = 'me';
const LIST = 'list';

/** Ann and this user in LIST, as the last sync and members fetch left it. */
const at = (members = 2, fetched: string[] | null = [ME, 'ann']): WhoIsIn => ({
  me: { id: ME },
  spaces: [{ id: LIST, members }],
  members: fetched ? { [LIST]: fetched.map((id) => ({ id })) } : {},
});

describe('people', () => {
  it('names someone by their email', () => {
    expect(displayName('christoph.schorn@example.org')).toBe('christoph.schorn');
    expect(displayName(null)).toBe('');
    expect(initials('christoph.schorn@example.org')).toBe('CS');
    expect(initials(undefined)).toBe('?');
  });

  it("calls someone who isn't in the list any more a former member (HS7FANsw)", () => {
    // Bob left, was taken out or deleted his account (the server forgot that after the new key).
    expect(formerMember(at(), LIST, 'bob')).toBe(true);
    expect(unnamed(at(), LIST, 'bob')).toBe('Former member');
    // Everyone else left: anyone but this user.
    expect(formerMember(at(1, null), LIST, 'ann')).toBe(true);
  });

  it('says "Someone" while that isn\'t known, and never for a member or this user', () => {
    expect(unnamed(at(), LIST, 'ann')).toBe('Someone');
    expect(formerMember(at(1, null), LIST, ME)).toBe(false);
    // Members not fetched yet, or fetched before someone joined (the count says so).
    expect(formerMember(at(2, null), LIST, 'bob')).toBe(false);
    expect(formerMember(at(3), LIST, 'bob')).toBe(false);
    // A list this device hasn't synced, or none.
    expect(formerMember(at(), 'other', 'bob')).toBe(false);
    expect(unnamed(at(), null, 'bob')).toBe('Someone');
  });
});
