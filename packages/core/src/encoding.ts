import { sodium } from './sodium';

const encoder = new TextEncoder();
const decoder = new TextDecoder();

export const utf8 = (s: string): Uint8Array => encoder.encode(s);
export const fromUtf8 = (b: Uint8Array): string => decoder.decode(b);

export async function toBase64(b: Uint8Array): Promise<string> {
  const s = await sodium();
  return s.to_base64(b, s.base64_variants.ORIGINAL);
}

export async function fromBase64(str: string): Promise<Uint8Array> {
  const s = await sodium();
  return s.from_base64(str, s.base64_variants.ORIGINAL);
}

export function concat(...parts: Uint8Array[]): Uint8Array {
  const out = new Uint8Array(parts.reduce((n, p) => n + p.length, 0));
  let offset = 0;
  for (const p of parts) {
    out.set(p, offset);
    offset += p.length;
  }
  return out;
}
