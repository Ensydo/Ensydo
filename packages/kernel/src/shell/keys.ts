import { utf8 } from './encoding';

import type { sodium } from './sodium';

export function reminderTokenWith(
  s: Awaited<ReturnType<typeof sodium>>,
  key: Uint8Array,
  itemId: string,
  fireAt: string | number,
): string {
  const at = typeof fireAt === 'number' ? fireAt : Date.parse(fireAt);
  return s.to_hex(s.crypto_generichash(16, utf8(`ensydo reminder\0${itemId}\0${at}`), key));
}
