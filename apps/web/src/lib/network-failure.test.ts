import { describe, expect, it } from 'vitest';
import { HttpError } from '@ensydo/kernel';
import { NetworkError } from '@ensydo/client';
import { isNetworkFailure } from './network-failure';

describe('isNetworkFailure', () => {
  it('knows offline, timeouts and a restarting server', () => {
    expect(isNetworkFailure(new TypeError('Failed to fetch'))).toBe(true);
    expect(isNetworkFailure(new TypeError('Load failed'))).toBe(true);
    expect(isNetworkFailure(new DOMException('signal timed out', 'TimeoutError'))).toBe(true);
    expect(isNetworkFailure(new Error('Unable to resolve host "git.example.com"'))).toBe(true);
    expect(isNetworkFailure(new NetworkError('offline'))).toBe(true);
    expect(isNetworkFailure(new HttpError(502))).toBe(true);
  });

  it('leaves real failures errors', () => {
    expect(isNetworkFailure(new HttpError(400))).toBe(false);
    expect(isNetworkFailure(new HttpError(500))).toBe(false);
    expect(
      isNetworkFailure(new TypeError("Cannot read properties of undefined (reading 'x')")),
    ).toBe(false);
    expect(isNetworkFailure('Failed to fetch')).toBe(false);
  });
});
