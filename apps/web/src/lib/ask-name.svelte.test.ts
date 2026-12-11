import { describe, expect, it } from 'vitest';
import { guessName } from './ask-name.svelte';

describe('guessName', () => {
  it('takes the first name-like part of the email', () => {
    expect(guessName('bob.smith@example.com')).toBe('Bob');
    expect(guessName('ux-bob-1101@example.com')).toBe('Bob');
    expect(guessName('ANNA_lena@example.com')).toBe('Anna');
    expect(guessName('jo@example.com')).toBe('Jo');
    expect(guessName('élodie+ensydo@example.com')).toBe('Élodie');
  });

  it('gives nothing when there is nothing to go on', () => {
    expect(guessName('1234@example.com')).toBe('');
    expect(guessName(null)).toBe('');
    expect(guessName('')).toBe('');
  });
});
