import { expect, it } from 'vitest';
import type { LocalRecord, Rescued } from '@ensydo/kernel';
import { lookOnlyText } from './look-only';

const LIST = '0190a1b2-c3d4-7e5f-8a9b-000000000001';
const TASK = '0190a1b2-c3d4-7e5f-8a9b-000000000002';
const t = '00000000100aa';

const list = {
  id: LIST,
  spaceId: LIST,
  keyId: `${LIST}:1`,
  payload: { type: 'list', schema: 4, t, fields: { name: 'Trip', order: 'a0', deletedAt: null } },
  seq: 1,
  dirty: false,
  rev: 0,
  synced: null,
} as unknown as LocalRecord;
const kept = {
  id: TASK,
  spaceId: LIST,
  keyId: `${LIST}:1`,
  payload: {
    type: 'item',
    schema: 4,
    t,
    fields: { kind: 'task', title: 'Pack', body: 'Warm socks', order: 'a0', deletedAt: null },
  },
  synced: null,
  at: 1,
  viewed: true,
} as unknown as Rescued;

it('shows what was not sent, to copy from', () => {
  expect(lookOnlyText({ spaceId: LIST, kept: [TASK], lost: {}, back: false }, [kept], [list])).toBe(
    [
      'You can only look at "Trip" now.',
      "One change wasn't sent. It's kept on this device; copy what you need:",
      '  "Pack"',
      '    Warm socks',
    ].join('\n'),
  );
});

it('names what is not kept, each kind once, and what is back', () => {
  const lost = { a: 'habitLog', b: 'habitLog', c: 'section', d: 'note' };
  expect(lookOnlyText({ spaceId: 'gone', kept: [], lost, back: true }, [], [])).toBe(
    [
      'You can only look at a list now.',
      'Not sent and not kept: check-ins, sections, other changes.',
      'What you moved or deleted there is back where it was.',
    ].join('\n'),
  );
});
