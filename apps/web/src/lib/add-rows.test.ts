// @vitest-environment happy-dom
import { afterEach, describe, expect, it } from 'vitest';
import { hidesElsewhere } from './add-rows';

/** A list with a part of its own row, a part without one, and the list's own row */
function list() {
  document.body.innerHTML = `
    <div data-add-rows>
      <div data-add-group id="section"><p id="task"></p><p id="other"></p><i data-add-row></i></div>
      <div data-add-group id="loose"><p id="free"></p><i data-add-row data-fallback id="own"></i></div>
      <div data-add-group id="outer"><i data-add-row></i>
        <div data-add-part id="inner"><p id="deep"></p></div></div>
    </div>`;
  const row = document.getElementById('own')!;
  const over = (id: string) =>
    document.getElementById(id)!.dispatchEvent(new Event('pointerover', { bubbles: true }));
  return { row, over, stop: hidesElsewhere(row)! };
}

describe('hidesElsewhere', () => {
  afterEach(() => (document.body.innerHTML = ''));

  it('hides the list’s own row over a part that has one', () => {
    const { row, over } = list();
    expect(row.hasAttribute('data-elsewhere')).toBe(false);
    over('task');
    expect(row.hasAttribute('data-elsewhere')).toBe(true);
    over('other');
    expect(row.hasAttribute('data-elsewhere')).toBe(true);
    over('free');
    expect(row.hasAttribute('data-elsewhere')).toBe(false);
    over('deep');
    expect(row.hasAttribute('data-elsewhere')).toBe(true);
  });

  it('shows it again once the pointer leaves the list', () => {
    const { row, over } = list();
    over('task');
    document.querySelector('[data-add-rows]')!.dispatchEvent(new Event('pointerleave'));
    expect(row.hasAttribute('data-elsewhere')).toBe(false);
  });

  it('stops with its row', () => {
    const { row, over, stop } = list();
    stop();
    over('task');
    expect(row.hasAttribute('data-elsewhere')).toBe(false);
  });
});
