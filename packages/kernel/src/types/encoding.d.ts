import { concat, fromUtf8, utf8 } from '../shell/encoding';
export { concat, fromUtf8, utf8 };
export declare function toBase64(b: Uint8Array): Promise<string>;
export declare function fromBase64(str: string): Promise<Uint8Array>;
