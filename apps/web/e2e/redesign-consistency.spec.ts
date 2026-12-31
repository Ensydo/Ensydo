import { expect, type Locator, type Page } from '@playwright/test';
import { createArea, createHabit, setPlacement } from '@ensydo/kernel';
import { localDay, setUp, tasks, test, viewChoice, viewOptions } from './helpers';

/**
 * The desktop look (redesign.css over islands.css) the same wherever it shows, from the
 * screenshot review after the redesign: the sidebar's colours with a menu open from it, the popover
 * margin in the task panel, the area headings in every tool's sidebar, the section headings.
 */
test.use({ viewport: { width: 1280, height: 800 } });

const sidebar = (page: Page) => page.locator('[data-slot=sidebar-container][data-probe=sidebar]');
/** The sidebar's colours: the views' icons, a list's icon and its area's tile (the same at rest
 * and over it), and a list's name (quieter at rest) */
const paint = (page: Page) =>
  sidebar(page).evaluate((sb) => {
    const garden = [...sb.querySelectorAll('[data-testid=list]')].find(
      (l) => l.querySelector('[data-testid=list-name]')?.textContent === 'Garden',
    )!;
    return {
      icons: [
        '[data-view-id=today]',
        '[data-view-id=upcoming]',
        '[data-view-id=notes]',
        'li[data-inbox]',
      ].map((v) => getComputedStyle(sb.querySelector(`${v} svg`)!).color),
      name: getComputedStyle(garden.querySelector('[data-testid=list-name]')!).color,
      listIcon: getComputedStyle(garden.querySelector('svg')!).color,
      area: getComputedStyle(
        sb.querySelector('[data-testid=area]:not([data-open-area]) [data-testid=area-icon]')!,
      ).backgroundColor,
    };
  });
/** The colours once their transitions (0.2 s) have ended */
const settledPaint = async (page: Page) => {
  await expect
    .poll(() => sidebar(page).evaluate((sb) => sb.getAnimations({ subtree: true }).length))
    .toBe(0);
  return paint(page);
};

test(
  'sidebar: a menu opened from it keeps its colours while the pointer is in the menu',
  { tag: '@visual' },
  async ({ page }) => {
    await setUp(page, `e2e-rd-menu-${Date.now()}`, async (s) => {
      const home = await createArea(s.engine, { name: 'Home', order: 'a0' });
      const open = await s.list('Errands', { tasks: ['Milk'] });
      // (Another area: with one place for lists, areas have no headings)
      await setPlacement(
        s.engine,
        open.id,
        await createArea(s.engine, { name: 'Work', order: 'b0' }),
      );
      // (Garden's name is measured: Chores', hovered, has the row's own hover colour)
      for (const name of ['Chores', 'Garden']) {
        const other = await s.list(name, { tasks: ['Vacuum'] });
        await s.set(other, { color: 'green' });
        await setPlacement(s.engine, other.id, home);
      }
      s.open(open);
    });
    const chores = sidebar(page).getByTestId('list').filter({ hasText: 'Chores' });
    await expect(chores).toBeVisible();

    // At rest (the pointer over the list) and over the sidebar: two different looks for the lists'
    // names, and every icon in its own colour in both (pZ51NLXn).
    await page.mouse.move(700, 500);
    const rest = await settledPaint(page);
    await chores.hover();
    const over = await settledPaint(page);
    expect(over.name).not.toEqual(rest.name);
    for (const part of ['icons', 'listIcon', 'area'] as const)
      expect(over[part], part).toEqual(rest[part]);
    expect(rest.listIcon).not.toBe(rest.name);
    expect(new Set(rest.icons).size).toBe(rest.icons.length);

    // Its ⋯ menu open, the pointer gone over to the menu's items (outside the sidebar): still the
    // look it had when the menu opened. The same with its right-click menu.
    const menu = page.getByRole('menu');
    for (const open of [
      () => chores.locator('[data-sidebar=menu-action]').last().click(),
      () => chores.getByTestId('list-name').click({ button: 'right' }),
    ]) {
      await chores.hover();
      await expect.poll(() => paint(page)).toEqual(over);
      await open();
      await expect(menu).toBeVisible();
      await menu.getByRole('menuitem').first().hover();
      expect(await sidebar(page).evaluate((sb) => sb.matches(':hover'))).toBe(false);
      await expect.poll(() => settledPaint(page)).toEqual(over);
      await page.keyboard.press('Escape');
      await expect(menu).toHaveCount(0);
    }

    // Closed, the pointer elsewhere: at rest again; and a menu of the list's (not the sidebar's)
    // leaves it at rest too.
    await page.mouse.move(700, 500);
    await expect.poll(() => settledPaint(page)).toEqual(rest);
    await viewOptions(page);
    await expect(page.getByTestId('view-options-menu')).toBeVisible();
    await expect.poll(() => settledPaint(page)).toEqual(rest);
  },
);

test(
  'task panel: the date popover and its pages keep the popover margin from the panel and the window',
  { tag: '@visual' },
  async ({ page }) => {
    await setUp(page, `e2e-rd-date-${Date.now()}`, async (s) => {
      const list = await s.list('Work', {
        tasks: [
          {
            title: 'Prepare the quarterly roadmap review',
            start: { date: localDay(0), time: null },
            deadline: { date: localDay(2), time: null },
          },
        ],
      });
      s.open(list);
    });
    await page.evaluate(() => localStorage.setItem('ensydo:task-details', '"panel"'));
    await page.reload();
    await tasks(page).first().getByTestId('task-title').click();
    const detail = page.getByTestId('task-detail');
    await expect(detail).toBeVisible();
    // The panel: the island the details are in (the outermost box around them short of the
    // window's edges), standing apart at the window's right edge (the shot's case).
    const panel = await detail.evaluate((el) => {
      let box = el.getBoundingClientRect();
      for (let e = el.parentElement; e && e !== document.body; e = e.parentElement) {
        const r = e.getBoundingClientRect();
        if (r.right >= innerWidth - 0.5 || r.top <= 0.5) break;
        box = r;
      }
      return { x: box.x, width: box.width };
    });
    expect(page.viewportSize()!.width - (panel.x + panel.width)).toBeLessThan(16);

    /** The margin the app's popovers keep: 8 px (popover-content's) from what they lie over */
    const MARGIN = 8;
    const inside = async (el: Locator) => {
      await expect(async () => {
        const a = (await el.boundingBox())!;
        const b = (await el.boundingBox())!;
        expect(a).toEqual(b);
      }).toPass();
      const box = (await el.boundingBox())!;
      expect(box.x).toBeGreaterThanOrEqual(MARGIN);
      // Over the panel: inside its edge by the margin, not on it.
      if (box.x + box.width > panel.x)
        expect(box.x + box.width).toBeLessThanOrEqual(panel.x + panel.width - MARGIN + 0.5);
    };

    // The date's own button in the panel, as the screenshots open it.
    await detail
      .getByRole('button', { name: /^When\b/ })
      .first()
      .click();
    const editor = page.locator('[data-testid=due-editor]:not([data-due-panel])');
    await expect(editor).toBeVisible();
    await inside(editor);
    // A chip's page beside it.
    await editor.getByRole('button', { name: /^Deadline/ }).click();
    const deadline = page.locator('[data-testid=due-editor][data-due-panel]');
    await expect(deadline).toBeVisible();
    await inside(deadline);
  },
);

test(
  'sidebar: an area heading looks the same in Lists, Calendar and Habits',
  { tag: '@visual' },
  async ({ page }) => {
    await setUp(page, `e2e-rd-areas-${Date.now()}`, async (s) => {
      const home = await createArea(s.engine, { name: 'Home', order: 'a0' });
      const work = await createArea(s.engine, { name: 'Work', order: 'b0' });
      for (const [name, area] of [
        ['Chores', home],
        ['Q4', work],
      ] as const) {
        const list = await s.list(name, { tasks: ['Something'] });
        await setPlacement(s.engine, list.id, area);
        await createHabit(
          s.engine,
          { name: `Habit in ${name}`, order: 'a0', startDate: localDay(-3) },
          list.id,
        );
      }
    });
    const sb = sidebar(page);
    await expect(sb.getByTestId('area-name').first()).toBeVisible();
    await page.mouse.move(700, 500);

    /** The heading's name as drawn, and its fold chevron at rest (the pointer elsewhere) */
    const look = async (name: Locator, fold: Locator) => {
      await expect(name).toBeVisible();
      await page.mouse.move(700, 500);
      await expect(fold).toHaveCSS('opacity', '0');
      // (Its colour fades: read it once that has ended)
      await expect.poll(() => name.evaluate((el) => el.getAnimations().length)).toBe(0);
      return name.evaluate((el) => {
        const s = getComputedStyle(el);
        return {
          transform: s.textTransform,
          size: s.fontSize,
          weight: s.fontWeight,
          spacing: s.letterSpacing,
          colour: s.color,
        };
      });
    };
    const lists = await look(
      sb.getByTestId('area-name').filter({ hasText: 'Home' }).locator('span.truncate'),
      sb.getByTestId('area').filter({ hasText: 'Home' }).getByTestId('fold-area'),
    );
    // As typed, in the lists' size and the text's colour, as in the Android app (pZ51NLXn).
    expect(lists.transform).toBe('none');
    expect(lists.spacing).toBe('normal');
    expect(lists.colour).toBe(await sb.evaluate((el) => getComputedStyle(el).color));
    const listName = await sb
      .getByTestId('list-name')
      .filter({ hasText: 'Chores' })
      .evaluate((el) => getComputedStyle(el).fontSize);
    expect(lists.size).toBe(listName);

    for (const tool of ['calendar', 'habits'] as const) {
      await page.getByTestId(`tool-${tool}`).click();
      // (Their headings are show/hide switches, ShowRow: the name in the switch, the fold after it.)
      const heading = sb
        .getByTestId(tool === 'calendar' ? 'calendar-area' : 'habit-area')
        .filter({ hasText: 'Home' });
      const fold = heading.locator('button[aria-expanded]');
      expect(await look(heading.locator('button[role=switch] > span').nth(1), fold), tool).toEqual(
        lists,
      );
      // Its chevron comes on hover, as Tasks' does.
      await heading.hover();
      await expect(fold).toHaveCSS('opacity', '1');
    }
  },
);

test(
  "section headings: no line after the name (UDPRrLfh), and the button ends at the same place in a list's sections, a grouping's groups and Upcoming's days",
  { tag: '@visual' },
  async ({ page }) => {
    await setUp(page, `e2e-rd-rule-${Date.now()}`, async (s) => {
      const list = await s.list('Errands', {
        sections: ['Shop'],
        tasks: [
          { title: 'Milk', section: 'Shop', priority: 3 },
          { title: 'Bread', section: 'Shop' },
          { title: 'Soon one', start: { date: localDay(2), time: null } },
          { title: 'Much later', start: { date: localDay(40), time: null } },
        ],
      });
      s.open(list);
    });
    await page.mouse.move(1278, 400);
    /** Where each heading's button ends; none draws a line after its name */
    const ends = async () => {
      const found = await page
        .locator('main [data-section-heading] [data-section-toggle]')
        .evaluateAll((els) =>
          els.map((el) => ({
            end: Math.round(el.getBoundingClientRect().right * 4) / 4,
            line: [el, el.parentElement!].some(
              (e) => getComputedStyle(e, '::after').content !== 'none',
            ),
          })),
        );
      expect(found.some((f) => f.line)).toBe(false);
      return found.map((f) => f.end);
    };
    const heading = page.getByRole('main').getByRole('heading', { level: 1 });

    await expect(page.getByTestId('section').filter({ hasText: 'Shop' })).toBeVisible();
    const plain = await ends();
    expect(plain).toHaveLength(1);
    const at = plain[0]!;

    await viewOptions(page);
    await viewChoice(page, 'Group', 'Priority');
    await page.keyboard.press('Escape');
    await expect(page.locator('main [data-section-heading] [data-section-toggle]')).toHaveCount(2);
    for (const end of await ends()) expect(end, 'grouped by priority').toBeCloseTo(at, 0);
    await viewOptions(page);
    await viewChoice(page, 'Group', 'None');
    await page.keyboard.press('Escape');

    await page.locator('[data-view-id=upcoming]').click();
    await expect(heading).toHaveText('Upcoming');
    await expect(page.locator('main [data-section-heading] [data-section-toggle]')).toHaveCount(2);
    for (const end of await ends()) expect(end, 'Upcoming').toBeCloseTo(at, 0);
  },
);
