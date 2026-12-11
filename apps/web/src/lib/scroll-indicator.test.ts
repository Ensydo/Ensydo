import { describe, expect, it } from 'vitest';
import { MIN_THUMB, scrollThumb } from './scroll-indicator';

describe('scrollThumb', () => {
  it('is the share of the content in sight, on the track between the bars', () => {
    expect(scrollThumb({ top: 100, bottom: 700, viewport: 800, content: 1600 })).toEqual({
      top: 100,
      track: 600,
      thumb: 300,
    });
  });
  it('keeps a long view’s thumb at least MIN_THUMB long', () => {
    expect(scrollThumb({ top: 0, bottom: 600, viewport: 800, content: 80_000 })?.thumb).toBe(
      MIN_THUMB,
    );
  });
  it('shows nothing when the view doesn’t scroll or there’s no room for a track', () => {
    expect(scrollThumb({ top: 0, bottom: 600, viewport: 800, content: 800 })).toBeNull();
    expect(scrollThumb({ top: 300, bottom: 320, viewport: 800, content: 2000 })).toBeNull();
  });
});
