import { describe, expect, it } from 'vitest';
import { playLink, PLAY_LISTING } from './play-invite';

const SERVER = 'https://app.ensydo.com';
const HANDLE = 'h'.repeat(43);

/** What Play hands the app: the `referrer` parameter of the link it was installed from, decoded */
const referrerOf = (link: string) => new URL(link).searchParams.get('referrer');

// The app reads them in apps/android/native: these are what it knows (its own tests parse them).
describe('Play links', () => {
  it('carry an invitation as its handle', () => {
    const link = playLink({ kind: 'invite', server: SERVER, handle: HANDLE });
    expect(link.startsWith(`${PLAY_LISTING}&referrer=`)).toBe(true);
    expect(referrerOf(link)).toBe(`ensydo_invite=${HANDLE}&server=${encodeURIComponent(SERVER)}`);
  });

  it('say a signed-in browser sent the app, and nothing more', () => {
    const link = playLink({ kind: 'browser', server: SERVER });
    expect(referrerOf(link)).toBe(`ensydo_from=web&server=${encodeURIComponent(SERVER)}`);
  });

  it('are the plain listing without one', () => {
    expect(playLink()).toBe('https://play.google.com/store/apps/details?id=com.ensydo.app');
    expect(playLink(null)).toBe(PLAY_LISTING);
  });
});
