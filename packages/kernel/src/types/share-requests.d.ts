import type { IncomingShare, ShareRequest } from './protocol';
import type { SyncEngine } from './sync/engine';
/** The server calls for answering share requests. */
export interface ShareRequestApi {
  /** False when the request is gone (404): answered on another device, withdrawn or expired */
  answerShareRequest(id: string, answer: 'accept' | 'decline'): Promise<boolean>;
}
/**
 * Accepts a share request: notes the inviter's key (first seen, or a changed one with `trusted`,
 * the security code of these keys the user was shown with the warning; without it, throws with
 * nothing noted or answered) and the list to join once their invitation comes, then
 * tells the server, which tells the inviter's devices. Before the server, so an invitation that
 * comes at once finds the note. False when the request was gone.
 */
export declare function acceptShareRequest(
  api: ShareRequestApi,
  engine: SyncEngine,
  request: ShareRequest,
  now?: number,
  trusted?: string,
): Promise<boolean>;
/** Declines a share request: the inviter sees no difference to nobody having the address. */
export declare function declineShareRequest(
  api: ShareRequestApi,
  request: ShareRequest,
): Promise<boolean>;
/**
 * Whether the user said yes to this invitation already: it comes from whom they accepted a
 * request of, for that list, sealed by the key that request showed, lately, and not taken yet.
 */
export declare function expectedInvite(
  engine: SyncEngine,
  share: IncomingShare,
  now?: number,
): Promise<boolean>;
/** The expected invitation came and was joined: the note is used up. */
export declare function expectedDone(
  engine: SyncEngine,
  listId: string,
  from: string,
): Promise<void>;
