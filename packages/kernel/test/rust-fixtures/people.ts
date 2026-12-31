import { hlc, id, Fixture } from './fixture';
import { payload } from './payloads';

const iso = '2026-12-01T10:00:00.000Z';
const base = (type: string, n: number) => ({ type, schema: 4, t: hlc(n) });

/** People and sharing payloads. */
export const peopleFixtures: Fixture[] = [
  payload('contact-minimal', {
    ...base('contact', 20),
    fields: { userId: id(50), publicKey: 'cHVibGljLWtleQ==' },
  }),
  payload('contact-full', {
    ...base('contact', 21),
    ts: { verified: hlc(22) },
    fields: {
      later: 'kept',
      userId: id(50),
      email: null,
      publicKey: 'cHVibGljLWtleQ==',
      kemPublicKey: 'a2Vt',
      verified: true,
      profile: id(51),
      keyEpoch: 2,
      profileApart: null,
    },
  }),
  payload('contact-email', {
    ...base('contact', 23),
    fields: {
      userId: id(50),
      email: 'a@example.com',
      publicKey: 'k',
      profile: null,
      profileApart: id(52),
    },
  }),
  payload('profile-minimal', { ...base('profile', 24), fields: {} }),
  payload('profile-full', {
    ...base('profile', 25),
    fields: {
      later: 1,
      name: 'Ada',
      initials: 'AL',
      color: 'blue',
      avatar: 'data:image/png;base64,AAAA',
      nameFromOidc: false,
      avatarFromOidc: true,
      avatarHash: 'removed',
    },
  }),
  payload('profile-nulls', {
    ...base('profile', 26),
    fields: { name: null, initials: null, color: null, avatar: null, avatarHash: null },
  }),
  payload('agent-minimal', {
    ...base('agent', 27),
    fields: { agentId: id(60), name: 'Bot', key: 'a2V5a2V5' },
  }),
  payload('agent-full', {
    ...base('agent', 28),
    fields: { later: [1], agentId: id(60), name: 'Bot', key: 'a2V5a2V5', deletedAt: iso },
  }),
  payload('agent-null', {
    ...base('agent', 29),
    fields: { agentId: id(60), name: 'Bot', key: 'a2V5a2V5', deletedAt: null },
  }),
  payload('placement-minimal', { ...base('placement', 30), fields: { list: id(1) } }),
  payload('placement-full', {
    ...base('placement', 31),
    fields: { later: 'x', list: id(1), parent: id(2) },
  }),
  payload('placement-null', { ...base('placement', 32), fields: { list: id(1), parent: null } }),
  payload('owner-minimal', { ...base('owner', 33), fields: { list: id(1), user: id(50) } }),
  payload('owner-full', {
    ...base('owner', 34),
    fields: {
      later: 1,
      list: id(1),
      user: id(50),
      next: id(51),
      prior: id(52),
      giver: id(53),
      seen: 3,
    },
  }),
  payload('owner-null', {
    ...base('owner', 35),
    fields: { list: id(1), user: id(50), next: null, prior: null },
  }),
  payload('invited-minimal', {
    ...base('invited', 36),
    fields: { list: id(1), email: 'a@example.com', at: iso },
  }),
  payload('invited-full', {
    ...base('invited', 37),
    fields: { later: 1, list: id(1), email: 'a@example.com', at: iso, done: true },
  }),
  payload('expected-minimal', {
    ...base('expected', 38),
    fields: { list: id(1), from: id(50), publicKey: 'k', at: iso },
  }),
  payload('expected-full', {
    ...base('expected', 39),
    fields: {
      later: 1,
      list: id(1),
      from: id(50),
      publicKey: 'k',
      at: iso,
      share: id(9),
      done: false,
    },
  }),
  payload('inviteTimes-minimal', {
    ...base('inviteTimes', 38),
    fields: { list: id(1), user: id(50), publicKey: 'k', keyEpoch: 1 },
  }),
  payload('inviteTimes-full', {
    ...base('inviteTimes', 39),
    fields: {
      later: 1,
      list: id(1),
      user: id(50),
      publicKey: 'k',
      invitedAt: 1790000000000,
      goneAt: 1790000000001,
      keyEpoch: 2,
    },
  }),
  payload('viewLink-minimal', {
    ...base('viewLink', 40),
    fields: { list: id(1), link: 'l', token: 't', secret: 's' },
  }),
  payload('viewLink-full', {
    ...base('viewLink', 41),
    fields: {
      later: 1,
      list: id(1),
      link: 'l',
      token: 't',
      secret: 's',
      expiresAt: iso,
      off: true,
      rekeyed: false,
      layout: 'board',
    },
  }),
  payload('viewLink-null', {
    ...base('viewLink', 42),
    fields: { list: id(1), link: 'l', token: 't', secret: 's', expiresAt: null, layout: 'list' },
  }),
  payload('member-minimal', {
    ...base('member', 43),
    fields: { user: id(50), publicKey: 'k' },
  }),
  payload('member-full', {
    ...base('member', 44),
    fields: {
      later: 1,
      user: id(50),
      publicKey: 'k',
      removed: true,
      keyVersion: 3,
      rewrite: 3,
      keyEpoch: 2,
    },
  }),
  payload('comment-minimal', {
    ...base('comment', 45),
    fields: { item: id(100), body: 'Hi', author: id(50), createdAt: iso },
  }),
  payload('comment-full', {
    ...base('comment', 46),
    fields: {
      later: 1,
      item: id(100),
      body: 'Hi "there"   \u{1F600}',
      author: id(50),
      createdAt: iso,
      editedAt: '2026-12-02T10:00:00.000Z',
      deletedAt: null,
      attachments: {
        [id(40)]: {
          t: hlc(47),
          fields: {
            name: 'a.txt',
            type: 'text/plain',
            size: 12,
            key: 'ZmlsZWtleQ==',
            addedAt: iso,
            later: 'kept',
          },
        },
      },
      broughtAt: { body: { t: hlc(47), fields: { at: hlc(46) } } },
      via: 'mcp',
    },
  }),
  payload('comment-null', {
    ...base('comment', 48),
    fields: {
      item: id(100),
      body: '',
      author: id(50),
      createdAt: iso,
      editedAt: null,
      deletedAt: iso,
    },
  }),
  payload('read-full', {
    ...base('read', 49),
    fields: { later: 1, item: id(100), at: iso },
  }),
  payload('follow-full', {
    ...base('follow', 50),
    fields: { later: 1, item: id(100), on: false },
  }),
  payload('notify-full', {
    ...base('notify', 51),
    fields: { later: 1, list: id(1), level: 'mine' },
  }),
  payload('notify-default', { ...base('notify', 52), fields: { list: id(1), level: 'default' } }),
  payload('listLayout-full', {
    ...base('listLayout', 57),
    fields: { later: 1, list: id(1), layout: 'notebook' },
  }),
  payload('listLayout-board', {
    ...base('listLayout', 58),
    fields: { list: id(1), layout: 'board' },
  }),
  payload('seen-full', {
    ...base('seen', 53),
    fields: { later: 1, space: id(1), seq: 1234 },
  }),
  payload('looked-full', {
    ...base('looked', 54),
    fields: { later: 1, space: id(1), seq: 99 },
  }),
  payload('reminderSeen-full', {
    ...base('reminderSeen', 55),
    fields: { later: 1, item: id(100), at: 1765000000000 },
  }),
  payload('device-full', {
    ...base('device', 56),
    fields: { later: 1, device: 'dev1', ua: 'Android app' },
  }),
];
