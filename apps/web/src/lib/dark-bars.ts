let held = 0;

/**
 * Something black full screen (the viewers) is shown: the Android app's status and navigation
 * bars draw light icons over it until the returned function is called, whatever the theme
 * (native/index.ts watches `data-dark-bars`). Nested holds count.
 */
export function holdDarkBars(): () => void {
  if (held++ === 0) document.documentElement.dataset.darkBars = '';
  let done = false;
  return () => {
    if (done) return;
    done = true;
    if (--held === 0) delete document.documentElement.dataset.darkBars;
  };
}
