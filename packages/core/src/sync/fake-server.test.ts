import { describe, expect, it } from 'vitest';
import type { PushRecord } from '../protocol';
import { FAKE_USER_ID, FakeServer } from './fake-server';

const LIST = '00000000-0000-4000-8000-0000000000aa';
const ID = '00000000-0000-4000-8000-0000000000bb';

const write = (space: string, base_seq: number, byte: number, create_only?: true): PushRecord => ({
  space_id: space,
  id: ID,
  key_id: space === FAKE_USER_ID ? 'master' : `${LIST}:1`,
  ciphertext: new Uint8Array([byte]),
  base_seq,
  ...(create_only ? { create_only } : {}),
});

describe('FakeServer create_only, as the server (crypto review V-B)', () => {
  it('keeps a record pushed create_only in the personal space for good', async () => {
    const t = new FakeServer().transport();
    const first = await t.push({ records: [write(FAKE_USER_ID, 0, 1, true)] });
    const seq = first.accepted[0]!.seq;
    expect((await t.push({ records: [write(FAKE_USER_ID, seq, 2)] })).conflicts).toHaveLength(1);
    expect((await t.push({ records: [write(FAKE_USER_ID, seq, 3, true)] })).accepted).toEqual([]);
  });

  it('takes create_only in a list as a plain write: later writes go through', async () => {
    const t = new FakeServer().transport();
    const first = await t.push({ records: [write(LIST, 0, 1, true)] });
    const seq = first.accepted[0]!.seq;
    const second = await t.push({ records: [write(LIST, seq, 2)] });
    expect(second.conflicts).toEqual([]);
    expect(second.accepted).toHaveLength(1);
    // Over an existing record, with the right base: a plain write too.
    const third = await t.push({ records: [write(LIST, second.accepted[0]!.seq, 3, true)] });
    expect(third.accepted).toHaveLength(1);
  });
});
