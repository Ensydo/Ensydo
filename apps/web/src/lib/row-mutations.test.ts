// @vitest-environment happy-dom
import { beforeEach, describe, expect, it } from 'vitest';
import { onlyRows } from './row-mutations';

/** What an observer on the page says about `change` */
async function changed(change: () => void): Promise<MutationRecord[]> {
  const seen: MutationRecord[] = [];
  const mo = new MutationObserver((rs) => seen.push(...rs));
  mo.observe(document.body, {
    childList: true,
    subtree: true,
    characterData: true,
    attributes: true,
  });
  change();
  await new Promise((r) => setTimeout(r, 0));
  seen.push(...mo.takeRecords());
  mo.disconnect();
  expect(seen.length).toBeGreaterThan(0);
  return seen;
}
const el = (html: string) => {
  const t = document.createElement('div');
  t.innerHTML = html;
  return t.firstElementChild!;
};
const at = (selector: string) => document.querySelector(selector)!;

describe('onlyRows: changes that are only about a list’s rows', () => {
  beforeEach(() => {
    document.body.innerHTML = `<main><header><h1>List</h1></header><ul id="rows">
      <li data-rows-chunk="0"><ul><li data-testid="task"><p>One</p></li></ul></li>
      <li data-rows-hidden></li></ul></main>
      <aside><div data-testid="task"></div></aside>`;
  });
  it('a chunk built in the place of its box', async () => {
    const rs = await changed(() =>
      at('[data-rows-hidden]').replaceWith(el('<li data-rows-chunk="1"><ul></ul></li>')),
    );
    expect(rs.every(onlyRows)).toBe(true);
  });
  it('a row added in a chunk, and what changes in a row', async () => {
    const rs = await changed(() => {
      at('[data-rows-chunk] ul').append(el('<li data-testid="task"></li>'));
      at('main p').textContent = 'Two';
    });
    expect(rs.every(onlyRows)).toBe(true);
  });
  it('not the header, a panel, or a row’s card outside the list', async () => {
    for (const change of [
      () => at('h1').append(el('<b>!</b>')),
      () => document.body.append(el('<div data-testid="detail-panel"></div>')),
      () => at('main').append(el('<div data-testid="board"></div>')),
      () => at('aside [data-testid=task]').append(el('<p></p>')),
      () => at('#rows').remove(),
    ])
      expect((await changed(change)).some((r) => !onlyRows(r))).toBe(true);
  });
  it('not an attribute, in a row either (a panel made inert as it leaves)', async () => {
    const rs = await changed(() => at('main [data-testid=task]').toggleAttribute('inert', true));
    expect(rs.some(onlyRows)).toBe(false);
  });
});
