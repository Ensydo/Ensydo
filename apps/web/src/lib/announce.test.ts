// @vitest-environment happy-dom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { announce } from './announce';

describe('announce', () => {
  beforeEach(() => void vi.useFakeTimers());
  afterEach(() => {
    vi.useRealTimers();
    document.body.replaceChildren();
  });
  const regions = () => [...document.querySelectorAll('[data-testid=announcer]')];

  it('fills a status region that was there before the words, one for all', () => {
    announce('Moved to place 2 of 3');
    expect(regions()).toHaveLength(1);
    expect(regions()[0]!.getAttribute('role')).toBe('status');
    expect(regions()[0]!.textContent).toBe('');
    vi.runAllTimers();
    expect(regions()[0]!.textContent).toBe('Moved to place 2 of 3');
    announce('Moved to place 3 of 3');
    vi.runAllTimers();
    expect(regions()).toHaveLength(1);
    expect(regions()[0]!.textContent).toBe('Moved to place 3 of 3');
  });

  it('goes into the open modal: outside it nothing is read out', () => {
    document.body.innerHTML = '<div aria-modal="true"><button>x</button></div>';
    document.querySelector('button')!.focus();
    announce('Moved');
    expect(regions()[0]!.parentElement!.getAttribute('aria-modal')).toBe('true');
  });
});
