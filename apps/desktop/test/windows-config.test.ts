import { describe, expect, it } from 'vitest';
import { config } from '../scripts/windows';

// The installer's update settings (EXTiEQ5f): a build with an update URL the app would refuse
// stops, instead of shipping an app that never updates or one that trusts its update host.
describe('the Windows installer config', () => {
  it('has no updates without a URL', () => {
    expect(config('').publish).toBeNull();
    expect(config('').win?.signtoolOptions).toBeUndefined();
  });

  it('refuses an update URL without https or without a signing publisher', () => {
    expect(() => config('http://updates.example.com/w', 'Ensydo Example')).toThrow(/not https/);
    expect(() => config('https://updates.example.com/w')).toThrow(/no signed installers/);
  });

  it('puts the publisher into the app, which then installs only updates signed by it', () => {
    const c = config('https://updates.example.com/w', 'Ensydo Example');
    expect(c.publish).toEqual([{ provider: 'generic', url: 'https://updates.example.com/w' }]);
    expect(c.win?.signtoolOptions?.publisherName).toEqual(['Ensydo Example']);
  });

  it('takes a feed on this machine as it is (windows/test/test.sh)', () => {
    expect(config('http://127.0.0.1:8765/').publish).toEqual([
      { provider: 'generic', url: 'http://127.0.0.1:8765/' },
    ]);
  });
});
