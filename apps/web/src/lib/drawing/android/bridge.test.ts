import { describe, expect, it } from 'vitest';
import { toPage } from './bridge';

describe('toPage', () => {
  const open = { t: 'open', json: '{}', theme: 'dark', lang: 'de', readOnly: false };

  it('takes the messages it knows', () => {
    expect(toPage(JSON.stringify(open))).toEqual(open);
    expect(toPage('{"t":"theme","theme":"dark"}')).toEqual({ t: 'theme', theme: 'dark' });
    expect(toPage('{"t":"ask","id":3}')).toEqual({ t: 'ask', id: 3 });
  });

  it('opens read-only unless told otherwise, light and in English by default', () => {
    expect(toPage('{"t":"open","json":null,"theme":"x","lang":"fr"}')).toEqual({
      t: 'open',
      json: null,
      theme: 'light',
      lang: 'en',
      readOnly: true,
    });
  });

  it('takes nothing else', () => {
    for (const m of [
      'no JSON',
      'null',
      '[]',
      '7',
      '{"t":"eval","code":"1"}',
      '{"t":"ask"}',
      '{"t":"ask","id":"1"}',
      '{"t":"open"}',
      '{"t":"open","json":{}}',
    ])
      expect(toPage(m), m).toBeNull();
    expect(toPage({ t: 'ask', id: 1 })).toBeNull();
    expect(toPage(undefined)).toBeNull();
  });
});
