import { createComment, linkCode } from '@ensydo/kernel';
import { expect, type Locator, type Page } from '@playwright/test';
import { setUp, tasks, test } from './helpers';

/**
 * A link to one comment (SK0cHicE): each comment's link button copies the task's link with
 * `#c-<code>`; opened, the task shows with its comments scrolled to that one, lit up for a moment.
 */

const long = Array.from({ length: 30 }, (_, i) => `Line ${i + 1}`).join('\n\n');

/** A task with a long description and 12 comments; the IDs of the task and the comments */
async function seed(a: Page, name: string, more: string[] = []) {
  let task = '';
  const comments: string[] = [];
  await setUp(
    a,
    `e2e-${name}-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`,
    async (s) => {
      await s.tasks(s.inbox, [{ title: 'Talked about', body: long }, ...more]);
      task = s.inbox.tasks['Talked about']!;
      for (let i = 1; i <= 12; i++)
        comments.push(
          await createComment(s.engine, task, {
            body: `Comment number ${i}\n\n${'More words. '.repeat(i % 3 ? 2 : 20)}`,
            author: s.userId,
            createdAt: new Date(Date.UTC(2026, 10, 1, 9, i)).toISOString(),
          }),
        );
    },
  );
  return { task, comments };
}

/** The comment is on screen in its details' scroller, and lit up */
async function shownAndLit(a: Page, detail: Locator, commentId: string) {
  const comment = detail.locator(`[data-comment-id="${commentId}"]`);
  await expect(comment.getByTestId('comment-flash')).toHaveCount(1);
  await expect
    .poll(() =>
      comment.evaluate((el) => {
        let box = el.parentElement;
        while (box && !/auto|scroll/.test(getComputedStyle(box).overflowY)) box = box.parentElement;
        const r = el.getBoundingClientRect();
        const b = (box ?? document.documentElement).getBoundingClientRect();
        const bottom = box ? b.bottom : innerHeight;
        return r.top >= b.top - 1 && r.top < bottom - 40;
      }),
    )
    .toBe(true);
  // Only that one.
  await expect(detail.getByTestId('comment-flash')).toHaveCount(1);
  // And only for a moment.
  await expect(detail.getByTestId('comment-flash')).toHaveCount(0, { timeout: 5000 });
}

// @feature:comments.links
test('a comment link: its button copies it; opened, the task scrolls to the comment and lights it', async ({
  browser,
}) => {
  const ctx = await browser.newContext({
    permissions: ['clipboard-read', 'clipboard-write'],
    viewport: { width: 1280, height: 800 },
  });
  const a = await ctx.newPage();
  const { task, comments } = await seed(a, 'clink');
  const origin = new URL(a.url()).origin;
  const detail = a.getByTestId('task-detail').filter({ visible: true });

  await tasks(a).filter({ hasText: 'Talked about' }).getByTestId('task-title').click();
  const target = comments[3]!;
  const comment = detail.locator(`[data-comment-id="${target}"]`);
  await comment.scrollIntoViewIfNeeded();
  await comment.hover();
  const button = comment.getByTestId('comment-link');
  await expect(button).toHaveAccessibleName('Copy link to this comment');
  await button.click();
  await expect(button).toHaveAccessibleName('Copied');
  const url = `${origin}/t/${linkCode(task)}#c-${linkCode(target)}`;
  await expect.poll(() => a.evaluate(() => navigator.clipboard.readText())).toBe(url);

  // Opened from outside (a fresh start at the link): that comment, on screen and lit.
  await a.goto('about:blank');
  await a.goto(url);
  await expect(detail.getByLabel('Title', { exact: true })).toHaveValue('Talked about');
  await shownAndLit(a, detail, target);
  await ctx.close();
});

// @feature:comments.links
test('phone: a comment link opened from outside shows that comment, lit', async ({ browser }) => {
  const ctx = await browser.newContext({ hasTouch: true, isMobile: true });
  const a = await ctx.newPage();
  await a.setViewportSize({ width: 390, height: 800 });
  const { task, comments } = await seed(a, 'clink-phone');
  const origin = new URL(a.url()).origin;
  const detail = a.getByTestId('task-detail').filter({ visible: true });
  const target = comments[7]!;

  await a.goto('about:blank');
  await a.goto(`${origin}/t/${linkCode(task)}#c-${linkCode(target)}`);
  await expect(detail.getByLabel('Title', { exact: true })).toHaveValue('Talked about');
  await shownAndLit(a, detail, target);
  // On a touch screen the link button shows without hovering.
  const button = detail.locator(`[data-comment-id="${target}"]`).getByTestId('comment-link');
  await expect(button).toHaveCSS('opacity', '1');
  await ctx.close();
});

// @feature:comments.links
test('a comment link in another task opens that task at the comment', async ({ browser }) => {
  const ctx = await browser.newContext({ viewport: { width: 1280, height: 800 } });
  const a = await ctx.newPage();
  let popups = 0;
  a.on('popup', () => popups++);
  const { task, comments } = await seed(a, 'clink-in', ['Points there']);
  const origin = new URL(a.url()).origin;
  const detail = a.getByTestId('task-detail').filter({ visible: true });
  const target = comments[9]!;

  await tasks(a).filter({ hasText: 'Points there' }).getByTestId('task-title').click();
  const description = detail.getByLabel('Description');
  await description.click();
  await a.keyboard.type(`See ${origin}/t/${linkCode(task)}#c-${linkCode(target)} `);
  await description.blur();
  // Still a link to the task: a chip with its title, opened here.
  const chip = description.locator('.task-link');
  await expect(chip).toHaveAttribute('data-title', 'Talked about');
  await chip.click();
  await expect(detail.getByLabel('Title', { exact: true })).toHaveValue('Talked about');
  await shownAndLit(a, detail, target);
  expect(popups).toBe(0);
  await ctx.close();
});

// daw3ajxG: links to tasks in a table's column show as chips, cut short at ~14 letters; the
// column was as wide as their whole titles (a chip's max-width: min(…, 100%) counts as none
// when a table works out its columns' widths).
test(
  'a table column of task links is as wide as its chips, not their whole titles',
  { tag: '@visual' },
  async ({ page: a, baseURL }) => {
    const titles = [
      'Find out which of the three venues still has a free weekend in the spring',
      'Ask the caterer whether they can also bring chairs and tables for everyone',
    ];
    const origin = new URL(baseURL!).origin;
    await setUp(a, `e2e-clink-table-${Date.now()}`, async (s) => {
      await s.tasks(s.inbox, [...titles, 'Has the table']);
      // As the CLI writes them: the task's code as the link's text.
      const rows = titles.map((t) => {
        const code = linkCode(s.inbox.tasks[t]!);
        return `| [${code}](${origin}/t/${code}) | Yes |`;
      });
      await createComment(s.engine, s.inbox.tasks['Has the table']!, {
        body: ['| Task | Now? |', '| --- | --- |', ...rows].join('\n'),
        author: s.userId,
      });
    });
    expect(new URL(a.url()).origin).toBe(origin);
    const detail = a.getByTestId('task-detail').filter({ visible: true });
    await tasks(a).filter({ hasText: 'Has the table' }).getByTestId('task-title').click();
    const cells = detail.getByTestId('comment-body').locator('td:first-child');
    await expect(cells).toHaveCount(2);
    await expect(cells.first().locator('.task-link')).toHaveText(titles[0]!);
    const sizes = await cells.evaluateAll((tds) =>
      tds.map((td) => {
        const chip = td.querySelector('.task-link')!;
        const style = getComputedStyle(td);
        const inner =
          td.getBoundingClientRect().width -
          parseFloat(style.paddingLeft) -
          parseFloat(style.paddingRight) -
          parseFloat(style.borderLeftWidth) -
          parseFloat(style.borderRightWidth);
        return {
          inner,
          chip: chip.getBoundingClientRect().width,
          cut: chip.scrollWidth > chip.clientWidth + 4,
        };
      }),
    );
    for (const s of sizes) {
      // Cut short, and the column no wider than the widest chip.
      expect(s.cut).toBe(true);
      expect(s.inner).toBeLessThanOrEqual(Math.max(...sizes.map((x) => x.chip)) + 1);
    }
  },
);
