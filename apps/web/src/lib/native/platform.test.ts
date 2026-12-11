import { describe, expect, it } from 'vitest';
import { appPlatform } from './platform';

describe('appPlatform', () => {
  it('names the desktop app apart from the web app (CZp8PIh8)', () => {
    const off = { native: false, desktop: false, extension: false };
    expect(appPlatform({ ...off, native: true })).toBe('android');
    expect(appPlatform({ ...off, desktop: true })).toBe('desktop');
    expect(appPlatform({ ...off, extension: true })).toBe('extension');
    expect(appPlatform(off)).toBe('web');
    expect(appPlatform()).toBe('web');
  });
});
