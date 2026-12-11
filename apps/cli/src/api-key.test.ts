import { describe, expect, it } from 'vitest';
import { newApiKeyLines } from './cli';

describe('ensydo key add', () => {
  it('prints the login command with --key -, the key on its own line', () => {
    const key = 'ek_0123456789abcdefghijklmnopqrstuv';
    const lines = newApiKeyLines('https://app.ensydo.com', key);
    // A key in the command would be pasted into ps and the shell's history with it.
    const login = lines.filter((l) => l.includes('ensydo login'));
    expect(login).toEqual(['  ensydo login https://app.ensydo.com --key -']);
    expect(lines.filter((l) => l.includes(key))).toEqual([`  ${key}`]);
  });
});
