export interface HlcParts {
  wall: number;
  counter: number;
  device: string;
}
export declare function formatHlc({ wall, counter, device }: HlcParts): string;
export declare function parseHlc(ts: string): HlcParts;
/** Whether a received timestamp is one: well-formed and not too far ahead of `now`. */
export declare function isHlc(ts: unknown, now?: number): ts is string;
export declare function compareHlc(a: string, b: string): number;
export declare class Hlc {
  readonly device: string;
  private readonly clock;
  private wall;
  private counter;
  constructor(device: string, clock?: () => number);
  /** A new timestamp, greater than every timestamp this clock has issued or received. */
  now(): string;
  /**
   * A timestamp for overwriting a value stamped `previous`: now(), or just after `previous` if
   * that is ahead (a device with a far-future clock, which receive() ignores), so local edits
   * don't lose. Doesn't move the clock itself.
   */
  after(previous: string): string;
  /** The newest timestamp issued or received so far, or undefined for a fresh clock. */
  latest(): string | undefined;
  /** Advances the clock past a timestamp received from another device. */
  receive(remote: string): void;
  private tick;
}
