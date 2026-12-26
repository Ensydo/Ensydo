/*
 * Loaded by app.html only in a browser or WebView without CSS round() (Chromium 119 to 124, or an
 * older one with "open it anyway"; Android 7 has nothing newer than 119): takes the rounding out of
 * the app's stylesheets, whose spacings are lost there otherwise (src/lib/whole-pixels.ts;
 * ebt9X8Du). It lays out on fractions of a pixel then.
 *
 * Why not a plain value before each round() in the CSS: with a var() in it, such a browser keeps the
 * round() at parsing and finds out only when it's used, too late for the one before.
 */
(() => {
  /** `css` with `round([strategy,] value, step)` as `calc(value)`, and its addresses from `base` */
  const plain = (css, base) => {
    const name = /(?<![\w.\\-])round\(/g;
    let out = '';
    let at = 0;
    for (let m; (m = name.exec(css)); ) {
      const parts = [];
      let from = name.lastIndex;
      let i = from;
      for (let depth = 1; depth && i < css.length; i++) {
        const c = css[i];
        if (c === '(') depth++;
        else if (c === ')') depth--;
        if (depth === 0 || (depth === 1 && c === ',')) {
          parts.push(css.slice(from, i).trim());
          from = i + 1;
        }
      }
      const value = /^(up|down|nearest|to-zero)$/.test(parts[0]) ? parts[1] : parts[0];
      out += `${css.slice(at, m.index)}calc(${plain(value)})`;
      at = name.lastIndex = i;
    }
    out += css.slice(at);
    if (!base) return out;
    return out.replace(/url\((['"]?)(\.{1,2}\/[^'")]+)\1\)/g, (_, q, u) => `url("${new URL(u, base)}")`);
  };

  const seen = new WeakSet();
  /** A copy without rounding right after the link, which stays (its `load` is waited for), unused. */
  const swap = (link) => {
    if (link.localName !== 'link' || link.rel !== 'stylesheet' || seen.has(link)) return;
    seen.add(link);
    // Read at once, before it's drawn: the file is on the device, or on its way already.
    const req = new XMLHttpRequest();
    try {
      req.open('GET', link.href, false);
      req.send();
    } catch {
      return;
    }
    if (req.status !== 200 || !req.responseText.includes('round(')) return;
    const style = document.createElement('style');
    style.textContent = plain(req.responseText, link.href);
    link.after(style);
    link.media = 'not all';
  };
  new MutationObserver((changes) => {
    for (const c of changes) for (const node of c.addedNodes) if (node.nodeType === 1) swap(node);
  }).observe(document.documentElement, { childList: true, subtree: true });
})();
