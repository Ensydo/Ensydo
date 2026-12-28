import { describe, expect, it } from 'vitest';
import { scriptTime, type TraceSpan } from './script-time';

/** An event at `at` ms for `ms` on the clock, of which the thread worked `worked` from `tat` */
const span = (name: string, at: number, ms: number, tat = at, worked = ms): TraceSpan => ({
  name,
  ph: 'X',
  ts: at * 1000,
  dur: ms * 1000,
  tts: tat * 1000,
  tdur: worked * 1000,
});

describe('scriptTime', () => {
  const click = span('EventDispatch', 10, 100);
  const paint = span('Paint', 120, 5);

  it('counts nested script once, less the style and layout it forced', () => {
    const on = [
      click,
      span('FunctionCall', 20, 50),
      span('Layout', 30, 10),
      span('Layout', 112, 5),
      paint,
    ];
    expect(scriptTime(on, click, paint)).toEqual({ script: 90, forced: 10, gc: 0 });
  });

  it("leaves out the thread's waits (ehDjr46L)", () => {
    const waited = span('EventDispatch', 10, 300, 10, 100);
    const after = span('Paint', 320, 5, 120, 5);
    expect(scriptTime([waited, after], waited, after).script).toBe(100);
  });

  it('gives the collections apart, one in a forced layout only as layout', () => {
    const on = [
      click,
      span('Layout', 20, 20),
      span('MinorGC', 25, 10),
      span('MajorGC', 60, 8),
      span('V8.GC_MC_INCREMENTAL', 62, 2),
      paint,
    ];
    expect(scriptTime(on, click, paint)).toEqual({ script: 72, forced: 20, gc: 8 });
  });

  it('counts from the input when it is a stamp inside a dispatch already begun', () => {
    const stamp = { ...span('TimeStamp', 12, 0), ph: 'I', dur: undefined, tdur: undefined };
    const on = [click, stamp, span('FunctionCall', 20, 50), paint];
    expect(scriptTime(on, stamp, paint).script).toBe(98);
  });

  it('counts nothing before the input or after the last event', () => {
    const on = [span('TimerFire', 0, 5), click, paint, span('TimerFire', 130, 50)];
    expect(scriptTime(on, click, paint).script).toBe(100);
  });

  it('lets an event pass that took none of the thread’s time, however long it waited', () => {
    const none = { ...span('EventDispatch', 111, 5), tts: undefined, tdur: undefined };
    expect(scriptTime([click, none, paint], click, paint).script).toBe(100);
  });

  it('fails on a trace without thread time', () => {
    const bare = [click, paint].map((e) => ({ ...e, tts: undefined, tdur: undefined }));
    expect(() => scriptTime(bare, bare[0]!, bare[1]!)).toThrow('no thread time');
  });
});
