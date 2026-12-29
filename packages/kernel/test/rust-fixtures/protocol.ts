import * as v from 'valibot';
import {
  ForgetRequestSchema,
  KeyBlobSchema,
  LoginParamsSchema,
  PullRequestSchema,
  PushRequestSchema,
  PutKeysSchema,
} from '@ensydo/kernel';
import type {
  ForgetResponse,
  PullResponse,
  PushResponse,
  ServerRecord,
} from '../../src/types/protocol';
import { id, Fixture } from './fixture';

const bytes = (...b: number[]) => new Uint8Array(b);

/** As the server's toServerRecord builds it. */
const record = (n: number, trashed = false): ServerRecord => ({
  space_id: id(1),
  id: id(100 + n),
  key_id: `${id(1)}:1`,
  seq: 40 + n,
  ciphertext: bytes(3, n, 255, 0, 128),
  ...(trashed ? { trashed: true } : {}),
});

const kdf = { alg: 'argon2id13', opslimit: 3, memlimit: 268435456 } as const;
const recovery = { nonce: 'bm9uY2U=', ciphertext: 'Y2lwaGVy', labels: 2 } as const;

/**
 * The /sync bodies (MessagePack) and the key blob (JSON, as PUT /api/keys sends it; GET answers
 * with Postgres' jsonb key order).
 */
export const protocolFixtures: Fixture[] = [
  {
    name: 'PullRequest.first',
    kind: 'msgpack',
    value: () => v.parse(PullRequestSchema, { protocol: 5, cursors: {} }),
  },
  {
    name: 'PullRequest.cursors',
    kind: 'msgpack',
    // Not sorted: the order the client wrote them stays.
    value: () =>
      v.parse(PullRequestSchema, {
        protocol: 5,
        cursors: { [id(9)]: 70000, [id(1)]: 0, [id(5)]: 4294967296 },
        epoch: id(77),
      }),
  },
  {
    name: 'PullResponse.page',
    kind: 'msgpack',
    // As `pull` (server sync.ts) and its route build it.
    value: (): PullResponse => ({
      spaces: [
        { id: id(1), kind: 'personal', role: 'owner', members: 1 },
        {
          id: id(2),
          kind: 'list',
          role: 'editor',
          members: 3,
          membersTag: 'a1b2c3d4e5f6',
          owner: id(50),
          deleted: [id(51)],
          pendingReady: true,
          resend: true,
          link: true,
        },
        {
          id: id(3),
          kind: 'profile',
          role: 'viewer',
          members: 2,
          rekey: '2026-12-01T10:00:00.000Z',
          oldKey: 2,
          oldKeyReady: true,
        },
      ],
      records: [record(1), record(2, true)],
      purged: [{ space_id: id(2), id: id(200), seq: 43 }],
      cursors: { [id(1)]: 42, [id(2)]: 43, [id(3)]: 0 },
      more: true,
      epoch: id(77),
      shares: '',
      identity: 2,
      trash: true,
    }),
  },
  {
    name: 'PullResponse.restart',
    kind: 'msgpack',
    value: (): PullResponse => ({
      spaces: [],
      records: [],
      purged: [],
      cursors: {},
      more: false,
      epoch: id(77),
      restart: true,
      shares: 'f00d',
      identity: 2,
      trash: true,
    }),
  },
  {
    name: 'PushRequest.full',
    kind: 'msgpack',
    value: () =>
      v.parse(PushRequestSchema, {
        protocol: 5,
        records: [
          {
            space_id: id(1),
            id: id(101),
            key_id: 'master',
            ciphertext: bytes(3, 9, 9),
            base_seq: 0,
            create_only: true,
          },
          {
            space_id: id(2),
            id: id(102),
            key_id: `${id(2)}:3`,
            ciphertext: bytes(3, ...Array.from({ length: 300 }, (_, i) => i % 256)),
            base_seq: 12,
            trashed: true,
            trashed_anew: true,
          },
        ],
        purges: [
          { space_id: id(2), id: id(103) },
          { space_id: id(2), id: id(104), base_seq: 7 },
        ],
        delete_spaces: [id(4)],
      }),
  },
  {
    name: 'PushRequest.defaults',
    kind: 'msgpack',
    // Without purges and delete_spaces: the schema fills in [] (what the server reads).
    value: () => v.parse(PushRequestSchema, { records: [] }),
  },
  {
    name: 'PushResponse.full',
    kind: 'msgpack',
    // As `push` (server sync.ts) builds it.
    value: (): PushResponse => ({
      accepted: [{ space_id: id(1), id: id(101), seq: 300 }],
      conflicts: [record(3)],
      purged: [{ space_id: id(2), id: id(103), seq: 301 }],
      deleted_spaces: [id(4)],
      refused: [id(5)],
      full: [id(6)],
    }),
  },
  {
    name: 'PushResponse.paused-full',
    kind: 'msgpack',
    // `push` builds it up to `full`; the route adds `paused` (server routes/sync.ts).
    value: (): PushResponse => ({
      ...{
        accepted: [],
        conflicts: [],
        purged: [],
        deleted_spaces: [],
        refused: [],
        full: [id(6)],
      },
      paused: [id(7)],
    }),
  },
  {
    name: 'ForgetRequest.tombstones',
    kind: 'msgpack',
    value: () =>
      v.parse(ForgetRequestSchema, {
        protocol: 5,
        records: [{ space_id: id(1), id: id(105), seq: 9 }],
        tombstones: 120,
      }),
  },
  {
    name: 'ForgetResponse.conflict',
    kind: 'msgpack',
    value: (): ForgetResponse => ({
      forgotten: [{ space_id: id(1), id: id(105) }],
      conflicts: [record(4, true)],
    }),
  },
  {
    name: 'PutKeys.passphrase',
    kind: 'json',
    value: () =>
      v.parse(PutKeysSchema, {
        blob: v.parse(KeyBlobSchema, {
          v: 2,
          passphrase: { kdf, salt: 'c2FsdA==', nonce: 'bm9uY2U=', ciphertext: 'Y2lwaGVy' },
          recovery,
        }),
        rev: 4,
      }),
  },
  {
    name: 'PutKeys.login',
    kind: 'json',
    value: () =>
      v.parse(PutKeysSchema, {
        blob: {
          v: 2,
          passphrase: { login: true, nonce: 'bm9uY2U=', ciphertext: 'Y2lwaGVy', labels: 2 },
          recovery: { nonce: 'bm9uY2U=', ciphertext: 'Y2lwaGVy' },
        },
        rev: 0,
      }),
  },
  {
    name: 'PutKeys.login-kdf',
    kind: 'json',
    value: () =>
      v.parse(PutKeysSchema, {
        blob: {
          v: 2,
          passphrase: { login: true, kdf, nonce: 'bm9uY2U=', ciphertext: 'Y2lwaGVy', labels: 2 },
          recovery,
        },
        rev: 1,
      }),
  },
  {
    name: 'LoginParams.legacy',
    kind: 'json',
    value: () => v.parse(LoginParamsSchema, { kdf, labels: 1 }),
  },
];
