/**
 * Hybrid logical clock. A timestamp is "<wall ms><counter><device id>", the first two in base 36
 * with a fixed width (9 and 3 digits), so plain string comparison orders timestamps: by wall
 * time, then counter, then device. Base 36 keeps them short: every field of every record has one.
 */
import { currentTime } from './host';
const WALL_DIGITS = 9;
const COUNTER_DIGITS = 3;
const MAX_COUNTER = 36 ** COUNTER_DIGITS - 1;
const PREFIX = WALL_DIGITS + COUNTER_DIGITS;
const MAX_WALL = 36 ** WALL_DIGITS - 1;
/** Device IDs are 10 digits (ids.ts); longer ones are refused, so a timestamp stays small. */
const MAX_DEVICE_DIGITS = 32;
const PATTERN = new RegExp(`^[0-9a-z]{${PREFIX + 1},${PREFIX + MAX_DEVICE_DIGITS}}$`);
/** Remote timestamps further ahead of the local clock than this are rejected. */
const MAX_DRIFT_MS = 24 * 60 * 60 * 1000;
/**
 * Records stamped further ahead than this are invalid (schema.ts keeps them pending until then):
 * a value stamped at the end of time would win against every later edit, forever.
 */
const MAX_AHEAD_MS = 366 * 24 * 60 * 60 * 1000;

export interface HlcParts {
  wall: number;
  counter: number;
  device: string;
}

export function formatHlc({ wall, counter, device }: HlcParts): string {
  return `${wall.toString(36).padStart(WALL_DIGITS, '0')}${counter.toString(36).padStart(COUNTER_DIGITS, '0')}${device}`;
}

export function parseHlc(ts: string): HlcParts {
  if (!PATTERN.test(ts)) throw new Error(`Invalid HLC timestamp: ${ts.slice(0, 64)}`);
  return {
    wall: parseInt(ts.slice(0, WALL_DIGITS), 36),
    counter: parseInt(ts.slice(WALL_DIGITS, PREFIX), 36),
    device: ts.slice(PREFIX),
  };
}

/** Whether a received timestamp is one: well-formed and not too far ahead of `now`. */
export function isHlc(ts: unknown, now = currentTime()): ts is string {
  return (
    typeof ts === 'string' &&
    PATTERN.test(ts) &&
    parseInt(ts.slice(0, WALL_DIGITS), 36) <= now + MAX_AHEAD_MS
  );
}

export function compareHlc(a: string, b: string): number {
  return a < b ? -1 : a > b ? 1 : 0;
}

export class Hlc {
  private wall = 0;
  private counter = 0;

  constructor(
    readonly device: string,
    private readonly clock: () => number = currentTime,
  ) {
    if (!/^[0-9a-z]+$/.test(device)) throw new Error('Device IDs are base 36 (0-9, a-z)');
  }

  /** A new timestamp, greater than every timestamp this clock has issued or received. */
  now(): string {
    const physical = this.clock();
    if (physical > this.wall) {
      this.wall = physical;
      this.counter = 0;
    } else {
      this.tick();
    }
    return formatHlc({ wall: this.wall, counter: this.counter, device: this.device });
  }

  /**
   * A timestamp for overwriting a value stamped `previous`: now(), or just after `previous` if
   * that is ahead (a device with a far-future clock, which receive() ignores), so local edits
   * don't lose. Doesn't move the clock itself.
   */
  after(previous: string): string {
    const ts = this.now();
    if (ts > previous) return ts;
    const p = parseHlc(previous);
    // At the format's end a 10th wall digit would sort before everything: stay at the end.
    if (p.wall >= MAX_WALL && p.counter >= MAX_COUNTER)
      return formatHlc({ wall: MAX_WALL, counter: MAX_COUNTER, device: this.device });
    return p.counter >= MAX_COUNTER
      ? formatHlc({ wall: p.wall + 1, counter: 0, device: this.device })
      : formatHlc({ wall: p.wall, counter: p.counter + 1, device: this.device });
  }

  /** The newest timestamp issued or received so far, or undefined for a fresh clock. */
  latest(): string | undefined {
    return this.wall
      ? formatHlc({ wall: this.wall, counter: this.counter, device: this.device })
      : undefined;
  }

  /** Advances the clock past a timestamp received from another device. */
  receive(remote: string): void {
    const r = parseHlc(remote);
    const physical = this.clock();
    if (r.wall - physical > MAX_DRIFT_MS) return; // ignore timestamps from a broken clock
    if (r.wall > this.wall) {
      this.wall = r.wall;
      this.counter = r.counter;
    } else if (r.wall === this.wall && r.counter > this.counter) {
      this.counter = r.counter;
    }
  }

  private tick() {
    if (this.counter >= MAX_COUNTER) {
      this.wall += 1;
      this.counter = 0;
    } else {
      this.counter += 1;
    }
  }
}
