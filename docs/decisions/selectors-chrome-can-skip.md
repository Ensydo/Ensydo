# Selectors Chrome can skip

Numbers in [performance.md](../performance.md) ("Restyles, the first frame and Settings").

- **CSS is built for Tailwind 4's browsers** (`build.cssTarget`: Chrome/Edge 111, Safari 16.4,
  Firefox 128). **Why:** with Vite's older default, lightningcss wrapped any selector list holding
  a `:has()` in `:is()`, which Chrome tries on every element it restyles; Tailwind 4 doesn't work
  in older browsers anyway.
- **Rules of our own end in a plain class, attribute or tag, not in `:is()`/`:where()`, and keep
  `:has()` off the page's big ancestors** (`body`, `main`, the sidebar wrapper); state the page
  needs is an attribute set from code (`<html data-typing-card>`). **Why:** such rules were most of
  the restyle cost of opening a task on a phone.
- **Only rows near the screen dim around an open card.** **Why:** dimming every row restyled
  hundreds out of sight; a row gets `data-near` before it scrolls in, so it's dim by then (it may
  fade in on a fast fling).
