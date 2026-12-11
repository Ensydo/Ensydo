/** Parts e2e made fail for good (CrashProbe `sticky`): a rebuilt part fails again. */
export const crashTest = { sticky: new Map<string, 'effect' | 'render'>() };
