import { describe, expect, it } from 'vitest';
import { appJoinIntent, parseJoinLink } from './join-link';

describe('invitation links for the app', () => {
  it("the join page's intent carries server and token, and falls back to the download page", () => {
    const intent = appJoinIntent('https://ensydo.example.org', 'tok-123_x');
    expect(intent).toMatch(/^intent:\/\/join\?/);
    expect(intent).toContain('scheme=com.ensydo.app;package=com.ensydo.app;');
    expect(intent).toContain(
      `S.browser_fallback_url=${encodeURIComponent('https://ensydo.example.org/android')};end`,
    );
    // What Android hands the app for it: the intent's data with its own scheme.
    const data = `com.ensydo.app://${intent.slice('intent://'.length, intent.indexOf('#Intent'))}`;
    expect(parseJoinLink(data)).toEqual({
      server: 'https://ensydo.example.org',
      token: 'tok-123_x',
    });
  });

  it('falls back to Google Play instead where the app is there', () => {
    const play = 'https://play.google.com/store/apps/details?id=com.ensydo.app&referrer=x%3Dy';
    expect(appJoinIntent('https://ensydo.example.org', 'tok', play)).toContain(
      `S.browser_fallback_url=${encodeURIComponent(play)};end`,
    );
  });

  it("opens the invitation email's link, and nothing else", () => {
    expect(parseJoinLink('https://app.ensydo.com/join#token=abc')).toEqual({
      server: 'https://app.ensydo.com',
      token: 'abc',
    });
    expect(parseJoinLink('https://app.ensydo.com/join')).toBeNull();
    expect(parseJoinLink('https://app.ensydo.com/link#abc')).toBeNull();
    expect(parseJoinLink('com.ensydo.app://auth?code=x')).toBeNull();
    expect(parseJoinLink('com.ensydo.app://join?token=x')).toBeNull();
    expect(parseJoinLink('com.ensydo.app://join?server=javascript:alert(1)&token=x')).toBeNull();
    expect(parseJoinLink('not a url')).toBeNull();
  });
});
