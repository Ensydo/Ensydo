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

  it('names a server over https only, or this machine over http', () => {
    const link = (server: string) =>
      parseJoinLink(`com.ensydo.app://join?${new URLSearchParams({ server, token: 't' })}`);
    expect(link('http://ensydo.example.org')).toBeNull();
    expect(link('http://203.0.113.20:8080')).toBeNull();
    expect(link('ftp://ensydo.example.org')).toBeNull();
    expect(link('https://ensydo.example.org/x')).toEqual({
      server: 'https://ensydo.example.org',
      token: 't',
    });
    for (const local of ['http://localhost:5173', 'http://127.0.0.1:8790', 'http://[::1]:5173'])
      expect(link(local)).toEqual({ server: local, token: 't' });
  });
});
