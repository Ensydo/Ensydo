import { describe, expect, it } from 'vitest';
import { formatKeyInput, keyChars } from './recovery-key-input.js';

describe('formatKeyInput', () => {
  it('groups the key by 4 as it is typed, upper-case', () => {
    expect(formatKeyInput('m8w').value).toBe('M8W');
    expect(formatKeyInput('m8w3').value).toBe('M8W3');
    expect(formatKeyInput('m8w33').value).toBe('M8W3-3');
    expect(formatKeyInput('M8W3-3WYS-JC').value).toBe('M8W3-3WYS-JC');
  });

  it('takes a pasted key with spaces or other separators, and stops at 32 characters', () => {
    const key = 'M8W3 3WYS JCCP DJVS HDR2 AM5W FMHH YGDM extra';
    expect(formatKeyInput(key).value).toBe('M8W3-3WYS-JCCP-DJVS-HDR2-AM5W-FMHH-YGDM');
    expect(keyChars(key)).toHaveLength(32);
  });

  it('keeps the caret where it was when typing in the middle', () => {
    // "M8W3-3W|YS" with an X typed at the caret: the X stays before YS.
    const typed = 'M8W3-3WXYS';
    const { value, caret } = formatKeyInput(typed, 8);
    expect(value).toBe('M8W3-3WXY-S');
    expect(value.slice(0, caret)).toBe('M8W3-3WX');
  });

  it('puts the caret at the end when typing at the end', () => {
    for (const typed of ['M', 'M8W3', 'M8W3-3', 'M8W3-3WYS']) {
      const { value, caret } = formatKeyInput(typed);
      expect(caret).toBe(value.length);
    }
  });

  it('lets a dash be deleted (the character before it goes)', () => {
    // Backspace over the dash in "M8W3-": the browser leaves "M8W3".
    expect(formatKeyInput('M8W3').value).toBe('M8W3');
  });
});
