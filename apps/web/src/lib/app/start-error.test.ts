import { describe, expect, it } from 'vitest';
import { m } from '../i18n';
import { startError } from './start-error';

describe('startError', () => {
  it('says that the device is full, not what the browser calls it (zrVb0iBW)', () => {
    const inner = new DOMException('Encountered full disk while opening', 'QuotaExceededError');
    expect(startError(Object.assign(new Error('closed'), { inner }))).toBe(
      m.change_not_saved_full(),
    );
    expect(startError(new Error('Other'))).toBe('Other');
  });
});
