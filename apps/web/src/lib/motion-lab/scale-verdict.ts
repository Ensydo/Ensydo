/**
 * The scale budget's verdict (e2e-motion/first-frame.spec.ts, qG079enN): one interaction's rounds
 * on a small and a big account, each with our script's ms before its first frame (V8's collections
 * in it included) and every function's ms there (with what it called). The fastest script at each size, and the functions
 * that took more at the big size in every round than `fnFactor` × their most at the small size +
 * `fnSlack` ms: a walk over every task (tap-first rule 2).
 */
export interface ScaleRound {
  script: number;
  fns?: Record<string, number>;
}

/**
 * V8's wrapper around a call from JS into WASM (or back), as one function whatever V8 named it:
 * the name carries a signature and the place an offset that change with when V8 compiled it (a
 * generic `js-to-wasm::` until the call is hot, then one per signature). A big account makes more
 * calls before the tap, so the same call had one name at the small size and another at the big
 * one, and read as grown from nothing (`js-to-wasm:nn:iiii 0 → 9.3 ms`, eZLsZ4zG). Under one
 * name its time is still compared; what it calls keeps its own.
 */
export function wasmWrapper(functionName: string): string | undefined {
  return /^(js-to-wasm|wasm-to-js)(:|$)/.exec(functionName)?.[1];
}

/** Not a function of ours: the engine's own, grows with the heap */
const NOT_A_FUNCTION = /^\((garbage collector|program|idle|root)\)/;

export function scaleVerdict(
  small: ScaleRound[],
  big: ScaleRound[],
  { fnFactor, fnSlack }: { fnFactor: number; fnSlack: number },
) {
  const most = new Map<string, number>();
  for (const r of small)
    for (const [k, ms] of Object.entries(r.fns ?? {})) most.set(k, Math.max(most.get(k) ?? 0, ms));
  const names = new Set(big.flatMap((r) => Object.keys(r.fns ?? {})));
  const grown: string[] = [];
  for (const k of names) {
    if (NOT_A_FUNCTION.test(k)) continue;
    const least = Math.min(...big.map((r) => r.fns?.[k] ?? 0));
    const was = most.get(k) ?? 0;
    if (least > fnFactor * was + fnSlack) grown.push(`${k} ${was} → ${least} ms`);
  }
  return {
    small: Math.min(...small.map((r) => r.script)),
    big: Math.min(...big.map((r) => r.script)),
    grown,
  };
}
