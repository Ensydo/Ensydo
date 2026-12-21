import { DEVICE_ID_LENGTH } from '../data/ids';
export { DEVICE_ID_LENGTH };
export { formatUuid, randomUuid } from './uuid';
/** Random UUIDv4 (not crypto.randomUUID, which needs HTTPS; not v7, which shows creation times). */
export declare function newId(): Promise<string>;
/**
 * `newId` now, for an ID wanted in the same frame (an edit shown before it's stored): null while
 * libsodium isn't loaded yet (it is once there's an engine).
 */
export declare function newIdNow(): string | null;
/**
 * Random device ID used in HLC timestamps. It only breaks ties between timestamps of the same
 * millisecond and counter, but must not repeat among the devices of everyone sharing a list.
 */
export declare function newDeviceId(): Promise<string>;
/**
 * A secret for the Android app's login and the hash it sends first (base64url, like PKCE's
 * S256): the server hands the session only to whoever shows the secret later.
 */
export declare function appLoginSecret(): Promise<{
  verifier: string;
  challenge: string;
}>;
/** A UUID in Base62, always 22 characters (how IDs show in URLs and the CLI); other input stays. */
export declare function shortId(id: string): string;
/** The UUID a Base62 ID stands for, or null if it isn't one. */
export declare function fromShortId(s: string): string | null;
