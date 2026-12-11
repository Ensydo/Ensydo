import { afterMotion } from './calm';
import { native } from './native/bridge';
import type { ReviewEnv } from './review-prompt';

/**
 * The app's side of the store review prompt (review-prompt.ts): the APK's facts and Play's card,
 * the tick's motion, being online, and whether the user is typing (never then).
 */
export const reviewEnv: ReviewEnv = {
  info: () => native.reviewInfo(),
  ask: () => native.askReview(),
  // The tick's wash and the row's move to Completed: up to ~1.5 s.
  afterMotion: () => afterMotion(2500),
  online: () => typeof navigator === 'undefined' || navigator.onLine,
  busy: () => {
    const el = typeof document === 'undefined' ? null : document.activeElement;
    return (
      !!el &&
      (el.tagName === 'INPUT' || el.tagName === 'TEXTAREA' || (el as HTMLElement).isContentEditable)
    );
  },
  now: () => Date.now(),
};
