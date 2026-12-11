/**
 * The scale budget's verdict (e2e-motion/first-frame.spec.ts, qG079enN): one interaction's rounds
 * on a small and a big account, each with our script's ms before its first frame and every
 * function's ms there (with what it called). The fastest script at each size, and the functions
 * that took more at the big size in every round than `fnFactor` × their most at the small size +
 * `fnSlack` ms: a walk over every task (tap-first rule 2).
 */
export interface ScaleRound {
  script: number;
  fns?: Record<string, number>;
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
