import {
  deriveIdentity,
  deviceLinkKeyHash,
  newDeviceLinkKey,
  openFromDevice,
  sealForDevice,
  WrongDeviceLinkError,
  type DeviceLinkKey,
  type DeviceLinkState,
} from '@ensydo/core';
import { call, createClient } from '@ensydo/client';
import { apiFetch, isBundled, serverUrl } from './native/platform';

/**
 * Adding a device from an unlocked one (docs/architecture.md "Adding a device"; device link v2):
 * the new device posts a one-time X-Wing key with its link and shows a QR code with
 * `<server>/link#<id>.<key hash>`; opening it on the unlocked device (its camera, or the code's
 * link) asks there, fetches the key, checks it against the hash and seals the master key to it.
 */

const client = createClient('/', (input, init) =>
  apiFetch(input, { ...init, signal: init?.signal ?? AbortSignal.timeout(15_000) }),
);

/**
 * What the QR code carries, parsed: the link's ID and the hash of the new device's key
 * (deviceLinkKeyHash); or, from the app's sign-in (app-handoff.ts), the key itself.
 */
export type LinkRequest = { id: string } & ({ keyHash: string } | { publicKey: string });

const PENDING = 'ensydo:device-link';

/** A link from a QR code (`/link#<id>.<key>`), or null. */
export function parseLink(url: string): LinkRequest | null {
  try {
    const u = new URL(url, location.href);
    if (u.pathname !== '/link') return null;
    const m = /^#([\w-]{22})\.([\w-]{43})$/.exec(u.hash);
    return m ? { id: m[1]!, keyHash: m[2]! } : null;
  } catch {
    return null;
  }
}

/**
 * Keeps a link this device was opened with until it's unlocked (it may have to sign in first,
 * which leaves the page): in sessionStorage, so it ends with the tab.
 */
export function keepLink(link: LinkRequest) {
  sessionStorage.setItem(PENDING, JSON.stringify(link));
}

/** The kept link, until forgetLink (approved, declined or failed). */
export function keptLink(): LinkRequest | null {
  const raw = sessionStorage.getItem(PENDING);
  try {
    const link = raw ? (JSON.parse(raw) as LinkRequest) : null;
    // Kept by a build from before device link v2 (the key itself, 43 characters): no use now.
    return link && 'keyHash' in link ? link : null;
  } catch {
    return null;
  }
}

export const forgetLink = () => sessionStorage.removeItem(PENDING);

/**
 * The unlocked device agreed: the master key goes to the new device, sealed to its key (fetched
 * and checked against the QR code's hash). False when the link is gone, or the server's key isn't
 * the one in the QR code.
 */
export async function approveLink(masterKey: Uint8Array, link: LinkRequest): Promise<boolean> {
  let sealed: string;
  if ('publicKey' in link) sealed = await sealForDevice(masterKey, link.id, link.publicKey);
  else {
    const got = await call(client.api.links[':id'].key.$get({ param: { id: link.id } }));
    if (!got.ok) return false;
    const { publicKey } = (await got.json()) as DeviceLinkKey;
    try {
      sealed = await sealForDevice(masterKey, link.id, publicKey, link.keyHash);
    } catch (err) {
      // Not the key in the QR code: the master key goes nowhere.
      if (err instanceof WrongDeviceLinkError) return false;
      throw err;
    }
  }
  const res = await call(
    client.api.links[':id'].$put({ param: { id: link.id }, json: { sealed } }),
  );
  return res.ok;
}

/** A link the new device waits on: its URL for the QR code, and how to wait for the answer. */
export interface OpenLink {
  url: string;
  /** Resolves with the master key once the other device answered; null when it expired. */
  wait(signal: AbortSignal): Promise<Uint8Array | null>;
}

export async function openLink(): Promise<OpenLink> {
  const key = await newDeviceLinkKey();
  const res = await call(client.api.links.$post({ json: { publicKey: key.publicKey } }));
  if (!res.ok) throw new Error(`link: ${res.status}`);
  const { id } = (await res.json()) as { id: string };
  const base = isBundled ? serverUrl() : location.origin;
  return {
    url: `${base}/link#${id}.${await deviceLinkKeyHash(key.publicKey)}`,
    async wait(signal) {
      signal.addEventListener('abort', () => {
        void call(client.api.links[':id'].$delete({ param: { id } })).catch(() => {});
      });
      while (!signal.aborted) {
        await new Promise((r) => setTimeout(r, 2000));
        if (signal.aborted) break;
        let got: Response;
        try {
          got = await call(client.api.links[':id'].$get({ param: { id } }));
        } catch {
          continue; // offline for a moment: ask again
        }
        if (got.status === 404) return null;
        if (!got.ok) continue;
        const state = (await got.json()) as DeviceLinkState;
        if (!state.sealed) continue;
        const masterKey = await openFromDevice(state.sealed, id, key);
        // The sharing key derived from it must be the account's: else it isn't this account's key.
        if (state.identity && (await deriveIdentity(masterKey)).publicKey !== state.identity)
          throw new WrongDeviceLinkError();
        return masterKey;
      }
      return null;
    },
  };
}
