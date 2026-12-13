/**
 * The app's motion, split by mechanism under `motion/` (step 2 of kv31FKBr's plan): `tokens`
 * (durations, curves), `layers` (compositor layers), `rows`, `folds`, `panes`, `measure`, and the
 * new task's card: `card-state` (its marks), `card` (the rows'
 * transitions that start it). This module re-exports what the app imports.
 */
export { MOTION, EASE, reducedMotion, UNFOLD_MS, CLOSE_MS } from './motion/tokens';
export {
  checking,
  closingFirst,
  checkPauseMs,
  setViewKey,
  markMoving,
  markRegrouping,
  regrouped,
  QUICK_MARK_MS,
  isLeaving,
  markLeaving,
  markViewLeaving,
  markGroupFold,
  setBeforeFold,
  revealRow,
  flushLifts,
  rowMayCome,
  foldHidden,
  markDataChange,
  ticked,
  viewShown,
  editStarted,
  flashing,
  flashLit,
  flashTask,
} from './motion/rows.svelte';
export {
  markLine,
  LINE_PAUSE_MS,
  lineMotion,
  noticeMotion,
  foldBlock,
  foldingEdge,
  foldTogether,
} from './motion/folds.svelte';
export {
  barIn,
  barOut,
  paneIn,
  cardIn,
  cardOut,
  emptyHint,
  historyNudge,
} from './motion/panes.svelte';
export { cardBusy, rowHeld, markFolding } from './motion/card-state.svelte';
export { taskMotion, rowLineMotion } from './motion/card.svelte';
