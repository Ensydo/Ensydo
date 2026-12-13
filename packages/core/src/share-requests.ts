import { setFields } from './merge';
import { expectedRecordId } from './keys';
import type { IncomingShare, ShareRequest } from './protocol';
import { PAYLOAD_SCHEMA, type ExpectedPayload } from './schema';
import { checkKey, trustContact } from './sharing';
import type { SyncEngine } from './sync/engine';
import { currentTime } from './host';

/**
 * Share requests (docs/architecture/sharing.md, "Share requests"; yHxA385P): on a server without
 * user discovery, someone who invites the user's address by email learns nothing of the account
 * until the user says yes. Saying yes (one click, option 3A) also says yes to the invitation that
 * follows: the inviter becomes a trusted contact with the key the request showed, and an
 * `expected` record lets that person's invitation to that list, sealed by that key, in without a
 * second question (account.ts receiveShares). An invitation from any other key is asked as usual.
 */

/** A request lasts as long as its pending share on the server (14 days), and a day's slack. */
const EXPECTED_MS = 15 * 24 * 60 * 60 * 1000;

/** The server calls for answering share requests. */
export interface ShareRequestApi {
  /** False when the request is gone (404): answered on another device, withdrawn or expired */
  answerShareRequest(id: string, answer: 'accept' | 'decline'): Promise<boolean>;
}

/**
 * Accepts a share request: notes the inviter's key (first seen, or the user's explicit trust in a
 * changed one, as inviting by hand does) and the list to join once their invitation comes, then
 * tells the server, which tells the inviter's devices. Before the server, so an invitation that
 * comes at once finds the note. False when the request was gone.
 */
export async function acceptShareRequest(
  api: ShareRequestApi,
  engine: SyncEngine,
  request: ShareRequest,
  now = currentTime(),
): Promise<boolean> {
  // A known key keeps its mark: security codes compared stay compared.
  const { status } = await checkKey(engine, request.from);
  if (status !== 'known') await trustContact(engine, request.from, false);
  const id = await expectedRecordId(engine, request.spaceId, request.from.id);
  const clock = engine.editClock();
  const values = {
    list: request.spaceId,
    from: request.from.id,
    publicKey: request.from.publicKey,
    at: new Date(now).toISOString(),
    done: false,
  };
  await engine.write({ spaceId: engine.personalSpace, id, keyId: 'master' }, (c) =>
    c?.type === 'expected'
      ? setFields(c, values, clock)
      : ({
          type: 'expected',
          schema: PAYLOAD_SCHEMA,
          t: clock(''),
          fields: {
            list: values.list,
            from: values.from,
            publicKey: values.publicKey,
            at: values.at,
          },
        } as ExpectedPayload),
  );
  // On the server before the answer: the user's other devices may see the invitation first.
  await engine.sync();
  if (await api.answerShareRequest(request.id, 'accept')) return true;
  // Gone (withdrawn, expired, answered elsewhere): nothing to join without asking.
  await expectedDone(engine, request.spaceId, request.from.id);
  return false;
}

/** Declines a share request: the inviter sees no difference to nobody having the address. */
export function declineShareRequest(api: ShareRequestApi, request: ShareRequest) {
  return api.answerShareRequest(request.id, 'decline');
}

/**
 * Whether the user said yes to this invitation already: it comes from whom they accepted a
 * request of, for that list, sealed by the key that request showed, lately, and not taken yet.
 */
export async function expectedInvite(
  engine: SyncEngine,
  share: IncomingShare,
  now = currentTime(),
): Promise<boolean> {
  if (share.kind !== 'invite') return false;
  const r = await engine.personalRecord(
    await expectedRecordId(engine, share.spaceId, share.from.id),
  );
  if (r?.payload?.type !== 'expected') return false;
  const f = r.payload.fields;
  return (
    f.list === share.spaceId &&
    f.from === share.from.id &&
    f.publicKey === share.from.publicKey &&
    !f.done &&
    now - Date.parse(f.at) < EXPECTED_MS
  );
}

/** The expected invitation came and was joined: the note is used up. */
export async function expectedDone(engine: SyncEngine, listId: string, from: string) {
  const id = await expectedRecordId(engine, listId, from);
  const cur = (await engine.personalRecord(id))?.payload;
  if (cur?.type !== 'expected' || cur.fields.done) return;
  const clock = engine.editClock();
  await engine.write({ spaceId: engine.personalSpace, id, keyId: 'master' }, (c) =>
    c?.type === 'expected' ? setFields(c, { done: true }, clock) : c!,
  );
}
