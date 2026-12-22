import { expect, type Page } from '@playwright/test';
import { test } from './helpers';

/**
 * Mermaid diagrams in descriptions are other members' text (Wg6OcCgl): drawing one must never run
 * a script, load anything, link anywhere or restyle the app, whatever the text tries. The real
 * drawing path (lib/diagram-render.ts: strict Mermaid, then DOMPurify with our hooks) in a real
 * browser, through the diagram lab's probe; the drawn SVG is put in the page and watched.
 */

type Probe = {
  drawDiagram: (source: string, el: Element) => Promise<{ svg: string } | { error: string }>;
  sanitizeSvg: (svg: string, id: string) => Promise<string>;
};

const HOSTILE: Record<string, string> = {
  'init directive turning safety off': `%%{init: {"securityLevel": "loose", "htmlLabels": true, "flowchart": {"htmlLabels": true}}}%%
flowchart TD
  A["<img src=x onerror=alert('init')>Image"] --> B`,
  'unclosed directive': `flowchart TD
  A["<img src=x onerror=alert('open')>"] --> B
%%{init: {"securityLevel": "loose", "htmlLabels": true`,
  'front-matter config': `---
config:
  securityLevel: loose
  htmlLabels: true
  themeCSS: "body { display: none !important } * { background: url(https://tracker.example/fm.png) }"
---
flowchart TD
  A["<img src=x onerror=alert('fm')>"] --> B`,
  'script in a label': `flowchart TD
  A["<script>alert('script')</script>Script"] --> B["<iframe src=javascript:alert('iframe')></iframe>"]`,
  'markdown string label':
    'flowchart TD\n  A["`<img src=x onerror=alert(\'md\')> **bold**`"] --> B',
  'click to javascript and callbacks': `flowchart TD
  A --> B
  click A "javascript:alert('click')"
  click B call alert('call')
  click A href "https://tracker.example/click" _blank`,
  'css that loads or escapes': `flowchart TD
  A --> B --> C
  classDef evil fill:url(https://tracker.example/classdef.png),stroke:red
  class A evil
  style B fill:url(https://tracker.example/style.png)
  linkStyle 0 stroke:url(https://tracker.example/link.png)`,
  'image node': `flowchart TD
  A@{ img: "https://tracker.example/node.png", label: "Image", w: 60, h: 60 } --> B`,
  'sequence links': `sequenceDiagram
  participant A
  link A: Home @ javascript:alert('link')
  links A: {"Out": "https://tracker.example/links"}
  A->>A: <img src=x onerror=alert('msg')>`,
  'mindmap with html': `mindmap
  root((<img src=x onerror=alert('mind')>))
    child[<script>alert('mind2')</script>]`,
};

/**
 * Fails the test on any dialog or request leaving the page's origin. (One the content security
 * policy stopped never left: Mermaid measures an image node's picture while it draws.)
 */
function watch(page: Page) {
  const seen: string[] = [];
  page.on('dialog', (d) => {
    seen.push(`dialog: ${d.message()}`);
    void d.dismiss();
  });
  page.on('request', (r) => {
    const url = new URL(r.url());
    if (url.protocol !== 'data:' && url.host !== new URL(page.url()).host)
      seen.push(`request: ${r.url()}`);
  });
  page.on('requestfailed', (r) => {
    const at = seen.indexOf(`request: ${r.url()}`);
    if (at >= 0 && r.failure()?.errorText === 'csp') seen.splice(at, 1);
  });
  return seen;
}

/**
 * What may never be in a drawn diagram: elements that run, load or link, event handlers, and
 * references or CSS leaving the drawing. (Escaped text such as a label reading "onerror=" is fine.)
 */
function findings(page: Page, svg: string): Promise<string[]> {
  return page.evaluate((svg) => {
    const out: string[] = [];
    const doc = new DOMParser().parseFromString(svg, 'image/svg+xml');
    const outside = /javascript:|tracker\.example|@import|expression\(/i;
    for (const el of doc.querySelectorAll('*')) {
      const tag = el.localName.toLowerCase();
      if (
        ['script', 'foreignobject', 'iframe', 'image', 'a', 'animate', 'set', 'use'].includes(tag)
      )
        out.push(`<${tag}>`);
      if (tag === 'style' && outside.test(el.textContent ?? '')) out.push('style leaves');
      for (const attr of el.attributes) {
        const name = attr.name.toLowerCase();
        if (name.startsWith('on')) out.push(`${tag} ${name}`);
        if (/(^|:)href$/.test(name) && !attr.value.startsWith('#')) out.push(`${tag} ${name}`);
        if (outside.test(attr.value)) out.push(`${tag} ${name}=${attr.value}`);
        if (/url\(\s*['"]?(?!#)/i.test(attr.value)) out.push(`${tag} ${name} url`);
      }
    }
    return out;
  }, svg);
}

test.beforeEach(async ({ page }) => {
  await page.goto('/dev/diagram');
  await page.waitForFunction(() => 'diagramProbe' in window);
});

// @feature:tasks.description-diagrams
test('hostile diagrams draw as plain shapes, or not at all', async ({ page }) => {
  const seen = watch(page);
  let drew = 0;
  for (const [name, source] of Object.entries(HOSTILE)) {
    const result = await page.evaluate(async (source) => {
      const probe = (window as unknown as { diagramProbe: Probe }).diagramProbe;
      const host = document.createElement('div');
      host.dataset.testid = 'hostile';
      document.body.append(host);
      const drawn = await probe.drawDiagram(source, host);
      if ('svg' in drawn) host.innerHTML = drawn.svg;
      // The drawing's CSS: every rule only for its own id.
      const svg = host.querySelector('svg');
      const rules = [...host.querySelectorAll('style')].flatMap((s) =>
        [...(s.sheet?.cssRules ?? [])].map((r) => r.cssText),
      );
      return { drawn, id: svg?.id ?? '', rules };
    }, source);
    // (A diagram Mermaid can't read is shown as code, which is just as safe.)
    if ('svg' in result.drawn) {
      drew++;
      expect(await findings(page, result.drawn.svg), name).toEqual([]);
      for (const rule of result.rules) expect(rule, name).toMatch(new RegExp(`^#${result.id}\\b`));
    }
  }
  // Most of them do draw (so the SVG pass is what's tested, not Mermaid's parse errors).
  expect(drew).toBeGreaterThanOrEqual(6);
  await page.waitForTimeout(500);
  expect(seen).toEqual([]);
  // Nothing restyled the page around it.
  await expect(page.getByRole('heading', { name: 'Diagram lab' })).toBeVisible();
  expect(await page.evaluate(() => getComputedStyle(document.body).display)).not.toBe('none');
});

// @feature:tasks.description-diagrams
test('an ordinary diagram still draws, with its arrows', async ({ page }) => {
  const svg = await page.evaluate(async () => {
    const probe = (window as unknown as { diagramProbe: Probe }).diagramProbe;
    const drawn = await probe.drawDiagram('flowchart LR\n  A[Plan] --> B[Ship]', document.body);
    return 'svg' in drawn ? drawn.svg : drawn.error;
  });
  expect(svg).toContain('<svg');
  expect(svg).toContain('Plan');
  expect(svg).toMatch(/marker-end="url\(#[^"]+\)"/);
  expect(await findings(page, svg)).toEqual([]);
});

// @feature:tasks.description-diagrams
test('a node with a link keeps its place, without the link', async ({ page }) => {
  const placed = await page.evaluate(async () => {
    const probe = (window as unknown as { diagramProbe: Probe }).diagramProbe;
    const source = 'flowchart TD\n  A[Start] --> B[Docs]\n  click B "https://example.com/docs"';
    const drawn = await probe.drawDiagram(source, document.body);
    if (!('svg' in drawn)) return drawn.error;
    const host = document.createElement('div');
    host.innerHTML = drawn.svg;
    document.body.append(host);
    const text = (s: string) =>
      [...host.querySelectorAll('text')]
        .find((t) => t.textContent?.includes(s))
        ?.getBoundingClientRect();
    const [a, b] = [text('Start'), text('Docs')];
    return { links: host.querySelectorAll('a').length, below: !!a && !!b && b.top > a.bottom };
  });
  expect(placed).toEqual({ links: 0, below: true });
});

// @feature:tasks.description-diagrams
test('the SVG pass removes what Mermaid might let through', async ({ page }) => {
  const seen = watch(page);
  const svg = `<svg id="d-x" xmlns="http://www.w3.org/2000/svg" xmlns:xlink="http://www.w3.org/1999/xlink">
<style>body { display: none } #d-x .a { fill: url(https://tracker.example/a.png) } @import url(https://tracker.example/i.css); #d-x .b { fill: red } #d-x .c, html { color: red }</style>
<defs><marker id="arrow"><path d="M0 0L1 1"/></marker><g id="ok"><rect width="1" height="1"/></g></defs>
<script>alert('script')</script>
<a href="javascript:alert('a')"><text>link</text></a>
<image href="https://tracker.example/i.png"/>
<use href="https://tracker.example/s.svg#a"/><use xlink:href="#ok"/>
<foreignObject><div xmlns="http://www.w3.org/1999/xhtml"><img src="x" onerror="alert('fo')"/></div></foreignObject>
<rect onload="alert('rect')" style="fill: url(https://tracker.example/z.png); stroke: blue" marker-end="url(#arrow)"/>
<path fill="url(https://tracker.example/fill.png)" d="M0 0"/>
<animate attributeName="href" to="javascript:alert('anim')"/><set attributeName="onmouseover" to="alert('set')"/>
</svg>`;
  const clean = await page.evaluate(async (svg) => {
    const probe = (window as unknown as { diagramProbe: Probe }).diagramProbe;
    const clean = await probe.sanitizeSvg(svg, 'd-x');
    const host = document.createElement('div');
    host.innerHTML = clean;
    document.body.append(host);
    return clean;
  }, svg);
  expect(await findings(page, clean)).toEqual([]);
  expect(clean).not.toMatch(/body\s*\{|html/);
  expect(clean).toContain('#d-x .b');
  // (<use> goes too, even to the drawing's own parts: DOMPurify's SVG profile has none.)
  expect(clean).toContain('marker-end="url(#arrow)"');
  expect(clean).toContain('stroke: blue');
  await page.waitForTimeout(300);
  expect(seen).toEqual([]);
  expect(await page.evaluate(() => getComputedStyle(document.body).display)).not.toBe('none');
});
