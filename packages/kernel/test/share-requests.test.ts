import { describe, expect, it } from 'vitest';
import { joinList, mergePayloads, receiveShares } from '@ensydo/kernel';
import type { AccountApi } from '../src/types/account';
import { generateKey } from '@ensydo/kernel';
import type {
  IncomingShare,
  PushRequest,
  PushResponse,
  ShareRequest,
  UserInfo,
} from '../src/types/protocol';
import { createList } from '@ensydo/kernel';
import { acceptShareRequest, declineShareRequest, expectedInvite } from '@ensydo/kernel';
import { fingerprint, getContact, trustContact } from '@ensydo/kernel';
import type { ShareRequestApi } from '../src/types/share-requests';
import { checkKey, sealSpaceKey } from '@ensydo/kernel';
import { SyncEngine } from '@ensydo/kernel';
import { MemoryStorage } from '@ensydo/kernel';
import type { Transport } from '../src/types/sync/transport';

/*
 * Share requests (yHxA385P): on a server without user discovery, Bob accepts Ann's request to
 * share a list with him; the invitation that follows from Ann, for that list, sealed by the key
 * the request showed, is joined without asking again. Anything else is asked as always.
 */

const ANN = '00000000-0000-4000-8000-0000000000b1';
const BOB = '00000000-0000-4000-8000-0000000000b2';
const CAT = '00000000-0000-4000-8000-0000000000b3';

/** A server that takes every write and has nothing new: enough for one engine on its own. */
function lonelyTransport(userId: string): Transport {
  let seq = 0;
  return {
    pull: async () => ({
      spaces: [{ id: userId, kind: 'personal', role: 'owner', members: 1 }],
      records: [],
      purged: [],
      cursors: {},
      more: false,
    }),
    push: async (req: PushRequest): Promise<PushResponse> => ({
      accepted: req.records.map((r) => ({ space_id: r.space_id, id: r.id, seq: ++seq })),
      conflicts: [],
      purged: [],
      deleted_spaces: [],
      refused: [],
    }),
  };
}

const engineFor = async (userId: string) =>
  SyncEngine.create({
    storage: new MemoryStorage(),
    transport: lonelyTransport(userId),
    userId,
    masterKey: await generateKey(),
  });
const infoOf = async (engine: SyncEngine, id: string, email: string): Promise<UserInfo> => ({
  id,
  email,
  publicKey: (await engine.identity()).publicKey,
  kemPublicKey: (await engine.kemIdentity()).kemPublicKey,
});

async function setup() {
  const [ann, bob, cat] = [await engineFor(ANN), await engineFor(BOB), await engineFor(CAT)];
  const annInfo = await infoOf(ann, ANN, 'ann@example.com');
  const bobInfo = await infoOf(bob, BOB, 'bob@example.com');
  const catInfo = await infoOf(cat, CAT, 'cat@example.com');
  const trip = await createList(ann, { name: 'Trip', order: 'a0' });
  const other = await createList(ann, { name: 'Other', order: 'a1' });
  let n = 0;
  /** An invitation of `from`'s list for Bob, sealed by `by` (a made-up key: someone else's). */
  const invite = async (
    list: string,
    from: UserInfo,
    by: SyncEngine = ann,
  ): Promise<IncomingShare> => ({
    id: `s${++n}`,
    spaceId: list,
    kind: 'invite',
    sealed: await sealSpaceKey(by, list, bobInfo, { name: 'a list' }),
    from,
  });
  const request: ShareRequest = {
    id: 'r1',
    spaceId: trip,
    from: annInfo,
    expiresAt: new Date(Date.now() + 14 * 86_400_000).toISOString(),
  };
  const answers: string[] = [];
  const requestApi: ShareRequestApi = {
    answerShareRequest: async (id, answer) => answers.push(`${answer} ${id}`) > 0,
  };
  let shares: IncomingShare[] = [];
  const accepted: string[] = [];
  let failing = false;
  let afterAccept = () => {};
  const api = {
    getShares: async () => shares,
    acceptShare: async (id: string) => {
      if (failing) throw new Error('offline');
      afterAccept();
      return accepted.push(id) > 0;
    },
    declineShare: async () => {},
  } as unknown as AccountApi;
  const receive = async (s: IncomingShare[]) => {
    shares = s;
    return receiveShares(api, bob, { profiles: false });
  };
  return {
    ann,
    bob,
    cat,
    annInfo,
    catInfo,
    trip,
    other,
    invite,
    request,
    requestApi,
    api,
    answers,
    accepted,
    receive,
    fail: (on: boolean) => {
      failing = on;
    },
    /** The first write once the server has him in fails; says whether it did. */
    failWriteAfterAccept: () => {
      const { storage } = bob;
      const modify = storage.modify.bind(storage);
      let failed = false;
      afterAccept = () => {
        storage.modify = async () => {
          storage.modify = modify;
          failed = true;
          throw new Error('disk full');
        };
        afterAccept = () => {};
      };
      return () => failed;
    },
  };
}

describe('share requests', () => {
  it("joins the accepted inviter's invitation for that list when it comes", async () => {
    const t = await setup();
    // Not accepted yet: asked like any other.
    let got = await t.receive([await t.invite(t.trip, t.annInfo)]);
    expect(got.joined).toBe(0);
    expect(got.invitations).toHaveLength(1);

    expect(await acceptShareRequest(t.requestApi, t.bob, t.request)).toBe(true);
    expect(t.answers).toEqual(['accept r1']);
    // Ann is a contact now, with the key the request showed.
    expect(await checkKey(t.bob, t.annInfo)).toEqual({ status: 'known', verified: false });

    const share = await t.invite(t.trip, t.annInfo);
    got = await t.receive([share]);
    expect(got.joined).toBe(1);
    expect(got.invitations).toEqual([]);
    expect(t.accepted).toEqual([share.id]);
    expect(await t.bob.spaceKey(t.trip, 1)).toBeDefined();
    // Used up: a replay of it isn't taken as expected again.
    expect(await expectedInvite(t.bob, share)).toBe(false);
  });

  it('a join that failed is tried again with that invitation only', async () => {
    const t = await setup();
    await acceptShareRequest(t.requestApi, t.bob, t.request);
    const share = await t.invite(t.trip, t.annInfo);
    // The server's answer is lost: whether he is in the list now, his app can't tell.
    t.fail(true);
    const got = await t.receive([share]);
    expect(got.joined).toBe(0);
    expect(got.invitations).toHaveLength(1);
    t.fail(false);
    expect(await expectedInvite(t.bob, share)).toBe(true);
    expect(await expectedInvite(t.bob, await t.invite(t.trip, t.annInfo))).toBe(false);
    expect((await t.receive([share])).joined).toBe(1);
    expect(await expectedInvite(t.bob, share)).toBe(false);
    // Asked anew and said yes to anew: that one's invitation joins again.
    await acceptShareRequest(t.requestApi, t.bob, t.request);
    expect(await expectedInvite(t.bob, await t.invite(t.trip, t.annInfo))).toBe(true);
  });

  it('a second yes holds against what another device still has of the first', async () => {
    const t = await setup();
    const note = async () =>
      (await t.bob.storage.all()).map((r) => r.payload).find((p) => p?.type === 'expected')!;
    await acceptShareRequest(t.requestApi, t.bob, t.request);
    expect((await t.receive([await t.invite(t.trip, t.annInfo)])).joined).toBe(1);
    const first = await note();
    await acceptShareRequest(t.requestApi, t.bob, t.request);
    const second = await note();
    for (const merged of [mergePayloads(first, second), mergePayloads(second, first)]) {
      expect(merged).toMatchObject({ fields: { share: '', done: false } });
    }
  });

  it('accepting the invitation by hand uses the yes up', async () => {
    const t = await setup();
    await acceptShareRequest(t.requestApi, t.bob, t.request);
    await joinList(t.api, t.bob, await t.invite(t.trip, t.annInfo), false);
    expect(await expectedInvite(t.bob, await t.invite(t.trip, t.annInfo))).toBe(false);
  });

  it('has joined also when the yes could not be marked as used up', async () => {
    for (const byHand of [false, true]) {
      const t = await setup();
      await acceptShareRequest(t.requestApi, t.bob, t.request);
      const share = await t.invite(t.trip, t.annInfo);
      const failed = t.failWriteAfterAccept();
      if (byHand) await joinList(t.api, t.bob, share, false);
      else expect(await t.receive([share])).toMatchObject({ joined: 1, invitations: [] });
      expect(failed()).toBe(true);
      expect(t.accepted).toEqual([share.id]);
      const anew = await t.receive([await t.invite(t.trip, t.annInfo)]);
      expect(anew.joined).toBe(0);
      expect(anew.invitations).toHaveLength(1);
    }
  });

  it('asks for anything else: another key, another list, another person, too late', async () => {
    const t = await setup();
    await acceptShareRequest(t.requestApi, t.bob, t.request);
    // The server says it's Ann's, but it's sealed by another key (Cat's).
    const catList = await createList(t.cat, { name: 'Cat', order: 'a0' });
    const forged = {
      ...(await t.invite(catList, { ...t.annInfo, publicKey: t.catInfo.publicKey }, t.cat)),
      spaceId: t.trip,
    };
    const otherList = await t.invite(t.other, t.annInfo);
    const fromCat = await t.invite(catList, t.catInfo, t.cat);
    const got = await t.receive([forged, otherList, fromCat]);
    expect(got.joined).toBe(0);
    expect(t.accepted).toEqual([]);
    expect(got.invitations.map((i) => [i.id, i.keyStatus])).toEqual([
      [forged.id, 'changed'],
      [otherList.id, 'known'],
      [fromCat.id, 'new'],
    ]);
    // A request lasts 14 days: after that, its invitation is asked again.
    const late = await t.invite(t.trip, t.annInfo);
    expect(await expectedInvite(t.bob, late)).toBe(true);
    expect(await expectedInvite(t.bob, late, Date.now() + 16 * 86_400_000)).toBe(false);
  });

  it('a request gone meanwhile leaves nothing to join without asking', async () => {
    const t = await setup();
    const gone: ShareRequestApi = { answerShareRequest: async () => false };
    expect(await acceptShareRequest(gone, t.bob, t.request)).toBe(false);
    expect(await expectedInvite(t.bob, await t.invite(t.trip, t.annInfo))).toBe(false);
  });

  it('a changed key is taken only with the code the user was warned with', async () => {
    const t = await setup();
    await trustContact(t.bob, { ...t.annInfo, publicKey: t.catInfo.publicKey }, true);
    const accept = (trusted?: string) =>
      acceptShareRequest(t.requestApi, t.bob, t.request, undefined, trusted);
    await expect(accept()).rejects.toThrow('key changed');
    await expect(accept(await fingerprint(t.catInfo))).rejects.toThrow('key changed');
    expect(t.answers).toEqual([]);
    expect(await getContact(t.bob, ANN)).toMatchObject({
      publicKey: t.catInfo.publicKey,
      verified: true,
    });
    expect(await accept(await fingerprint(t.annInfo))).toBe(true);
    expect(await checkKey(t.bob, t.annInfo)).toEqual({ status: 'known', verified: false });
  });

  it('declining notes nothing', async () => {
    const t = await setup();
    expect(await declineShareRequest(t.requestApi, t.request)).toBe(true);
    expect(t.answers).toEqual(['decline r1']);
    expect(await checkKey(t.bob, t.annInfo)).toEqual({ status: 'new', verified: false });
    const got = await t.receive([await t.invite(t.trip, t.annInfo)]);
    expect(got.joined).toBe(0);
    expect(got.invitations).toHaveLength(1);
  });

  it('passes the requests on from a server that has them', async () => {
    const t = await setup();
    const api = {
      getShares: async () => [],
      getSharesAndRequests: async () => ({ shares: [], requests: [t.request] }),
      acceptShare: async () => true,
      declineShare: async () => {},
    } as unknown as AccountApi;
    expect((await receiveShares(api, t.bob, { profiles: false })).requests).toEqual([t.request]);
  });
});
