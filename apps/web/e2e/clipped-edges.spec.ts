import { expect } from '@playwright/test';
import { clippedEdges, test } from './helpers';

/** What clippedEdges (helpers) finds, on small pages of its own: no server needed. */

const css = `body{margin:0;font:14px sans-serif} .chip{display:inline-block;padding:4px 8px;border-radius:99px;box-shadow:0 0 0 1px #000} .row{display:flex;gap:4px;overflow-x:auto;width:200px}`;
const cases: [string, string, number][] = [
  [
    'ring in a sideways row',
    `<div class="row" id="r">${'<span class="chip">chip</span>'.repeat(8)}</div>`,
    8,
  ],
  [
    'row with room',
    `<div class="row" style="padding:4px" id="r">${'<span class="chip">chip</span>'.repeat(8)}</div>`,
    0,
  ],
  [
    'focus ring at top of a scroller',
    `<div id="r" style="height:100px;overflow:auto"><input style="outline:2px solid blue;width:100px"><div style="height:400px"></div></div>`,
    1,
  ],
  [
    'same, scrolled',
    `<div id="r" style="height:100px;overflow:auto"><input style="outline:2px solid blue;width:100px"><div style="height:400px"></div></div><script>document.getElementById('r').scrollTop=50</script>`,
    1,
  ],
  [
    'soft shadow',
    `<div id="r" style="overflow:hidden;width:200px;height:100px"><div style="box-shadow:0 2px 8px #000;height:100px"></div></div>`,
    0,
  ],
  [
    'bordered box 1px past',
    `<div id="r" style="overflow:hidden;width:200px;height:100px"><div style="border:1px solid red;height:40px;margin-top:-1px"></div></div>`,
    1,
  ],
  [
    'off-canvas',
    `<div id="r" style="overflow:hidden;width:200px;height:100px"><div style="border:1px solid red;height:40px;transform:translateX(-150px)"></div></div>`,
    0,
  ],
  [
    'cropped on purpose',
    `<div id="r" style="overflow:hidden;width:200px;height:100px"><div data-clips style="border:1px solid red;height:40px;margin-top:-1px"></div></div>`,
    0,
  ],
  [
    'transparent border',
    `<div id="r" style="overflow:hidden;width:200px;height:100px"><div style="border:1px solid transparent;height:40px;margin-top:-1px"></div></div>`,
    0,
  ],
  [
    'inside a scroller of its own',
    `<div id="r" style="overflow:hidden;width:200px;height:100px"><div style="overflow:auto;height:100px"><div style="height:90px"></div><div style="border:1px solid red;height:40px"></div></div></div>`,
    0,
  ],
  [
    'a border on one side only',
    `<div id="r" style="overflow:hidden;width:200px;height:100px"><div style="border-left:1px solid red;height:110px;margin-top:-2px"></div></div>`,
    0,
  ],
  [
    'a fill in its own background colour',
    `<div id="r" style="overflow:hidden;width:200px;height:100px"><div style="background:rgb(255,255,255);box-shadow:-16px 0 rgb(255,255,255),16px 0 rgb(255,255,255);height:40px"></div></div>`,
    0,
  ],
  [
    'hidden',
    `<div id="r" style="overflow:hidden;width:200px;height:100px"><div style="visibility:hidden;border:1px solid red;height:40px;margin-top:-1px"></div></div>`,
    0,
  ],
];
for (const [name, html, n] of cases)
  test(name, async ({ page }) => {
    await page.setContent(`<style>${css}</style>${html}`);
    const found = await clippedEdges(page, '#r');
    expect(found, found.join('\n')).toHaveLength(n);
  });
