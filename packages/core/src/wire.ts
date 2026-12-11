import { decode, encode } from '@msgpack/msgpack';

/**
 * The body of /sync requests and answers: MessagePack instead of JSON, so ciphertexts travel as
 * bytes (base64 in JSON made every record a third larger and cost an encode and decode each).
 */
export const WIRE_TYPE = 'application/msgpack';

export const encodeWire = (value: unknown): Uint8Array<ArrayBuffer> =>
  encode(value, { ignoreUndefined: true }) as Uint8Array<ArrayBuffer>;

export const decodeWire = (data: Uint8Array): unknown => decode(data);
