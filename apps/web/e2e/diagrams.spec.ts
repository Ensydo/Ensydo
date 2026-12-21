import { expect, type Locator, type Page } from '@playwright/test';
import { createComment } from '@ensydo/kernel';
import { reload, saved, settled, setUp, tasks, test } from './helpers';

/**
 * ```mermaid blocks in descriptions and comments are drawn as diagrams (Wg6OcCgl): a small Edit button shows the code with the diagram under it,
 * Done goes back; a diagram wider than the card is shrunk to fit and a tap shows it full size.
 * Its place is kept before it draws (the size it had), so the text below doesn't move.
 * Security (hostile diagrams): diagram-security.spec.ts.
 */

const WIDE =
  'flowchart LR\n  A[Write the plan] --> B[Ask the team] --> C[Collect answers] --> D[Decide on it] --> E[Build it] --> F[Ship it] --> G[Tell everyone]';
const BODY = `Before the diagram\n\n\`\`\`mermaid\n${WIDE}\n\`\`\`\n\nAfter the diagram`;

const press = (phone: boolean, el: Locator) => (phone ? el.tap() : el.click());

/** The drawn diagram's box and its drawing's own width, and where the line after it is */
const measure = (detail: Locator) =>
  detail.evaluate((card) => {
    const view = card.querySelector<HTMLElement>('[data-testid=diagram]');
    const svg = view?.querySelector('svg');
    const after = [...card.querySelectorAll('.markdown-editor p')].find(
      (p) => p.textContent === 'After the diagram',
    );
    return {
      state: view?.dataset.state ?? null,
      box: view?.getBoundingClientRect().width ?? 0,
      shown: svg?.getBoundingClientRect().width ?? 0,
      natural: Number(svg?.getAttribute('viewBox')?.split(' ')[2] ?? 0),
      after: after?.getBoundingClientRect().top ?? null,
    };
  });

/** The details closed, then the page loaded again (the remembered size stays) */
async function closeAndReload(page: Page) {
  await page.keyboard.press('Escape');
  await expect(page.getByTestId('task-detail')).toHaveCount(0);
  await reload(page);
}

async function open(page: Page, phone: boolean, title: string) {
  await press(phone, tasks(page).filter({ hasText: title }).getByTestId('task-title'));
  const detail = page.getByTestId('task-detail');
  await expect(detail.getByTestId('diagram')).toHaveAttribute('data-state', 'drawn');
  return detail;
}

// The phone's: the desktop's details run the same code, with clicks for taps.
for (const phone of [true])
  // @feature:tasks.description-diagrams
  test(`${phone ? 'phone' : 'desktop'}: a diagram in a description fits the card, opens full size, keeps its place, and edits with Edit and Done`, async ({
    browser,
  }) => {
    const ctx = await browser.newContext(
      phone ? { hasTouch: true, isMobile: true, viewport: { width: 390, height: 844 } } : {},
    );
    const page = await ctx.newPage();
    await setUp(page, `e2e-diagram-${phone ? 'p' : 'd'}-${Date.now()}`, (s) =>
      s.tasks(s.inbox, [{ title: 'Release plan', body: BODY }]),
    );
    let detail = await open(page, phone, 'Release plan');

    // Fit: a drawing wider than the card is shrunk to the card's width, not cut or scrolled.
    const first = await measure(detail);
    expect(first.natural).toBeGreaterThan(first.box);
    expect(first.shown).toBeLessThanOrEqual(first.box + 0.5);
    expect(first.shown).toBeGreaterThan(first.box - 2);
    await page.screenshot({ path: test.info().outputPath('fit.png') });

    // A tap shows it full size, in the pictures' viewer; Escape (or Back) closes only that.
    await press(phone, detail.getByRole('button', { name: 'Show the diagram full size' }));
    const viewer = page.locator('.pswp');
    await expect(viewer.locator('img.pswp__img')).toBeVisible();
    await page.screenshot({ path: test.info().outputPath('full.png') });
    await page.keyboard.press('Escape');
    await expect(viewer).toHaveCount(0);
    await expect(detail).toBeVisible();

    // Opened again after a reload: its place is kept from the first frame (the size it had), so
    // the line after it never moves while it draws.
    await closeAndReload(page);
    const lines: (number | null)[] = [];
    await page.exposeFunction('diagramLine', (top: number | null) => lines.push(top));
    await page.evaluate(() => {
      const report = () => {
        const p = [
          ...document.querySelectorAll('[data-testid=task-detail] .markdown-editor p'),
        ].find((p) => p.textContent === 'After the diagram');
        if (p)
          void (window as unknown as { diagramLine: (n: number) => void }).diagramLine(
            p.getBoundingClientRect().top,
          );
        requestAnimationFrame(report);
      };
      requestAnimationFrame(report);
    });
    detail = await open(page, phone, 'Release plan');
    await settled(page);
    const settledAt = (await measure(detail)).after!;
    expect(lines.length).toBeGreaterThan(0);
    // (Rounded to whole pixels: all of them where it settled)
    expect(lines.map((top) => Math.round(top! - settledAt))).toEqual(lines.map(() => 0));

    // Edit: the code, with the diagram under it following what's typed.
    const description = detail.getByLabel('Description');
    await press(phone, detail.getByRole('button', { name: 'Edit diagram' }));
    const code = description.locator('.diagram-block pre');
    await expect(code).toBeVisible();
    await expect(description).toBeFocused();
    await expect(detail.getByRole('button', { name: 'Edit diagram' })).toHaveCount(0);
    await page.keyboard.type('\n  G --> H[Celebrate]');
    await expect(detail.locator('.diagram-fit svg')).toContainText('Celebrate');
    await page.screenshot({ path: test.info().outputPath('editing.png') });

    // Done: the diagram again, the code hidden, and the Markdown saved as a plain code block.
    await press(phone, detail.getByRole('button', { name: 'Done' }));
    await expect(code).toBeHidden();
    await expect(detail.getByRole('button', { name: 'Edit diagram' })).toBeVisible();
    await expect(detail.locator('.diagram-fit svg')).toContainText('Celebrate');
    await saved(page);
    await closeAndReload(page);
    detail = await open(page, phone, 'Release plan');
    await expect(detail.locator('.diagram-fit svg')).toContainText('Celebrate');
    await expect(detail.getByText('After the diagram')).toBeVisible();
    await ctx.close();
  });

// @feature:tasks.description-diagrams
test('a diagram in a comment is drawn too, and drawn again in the dark theme', async ({
  browser,
}) => {
  const ctx = await browser.newContext({ colorScheme: 'light' });
  const page = await ctx.newPage();
  await setUp(page, `e2e-diagram-comment-${Date.now()}`, async (s) => {
    await s.tasks(s.inbox, [{ title: 'Discussed' }]);
    await createComment(s.engine, s.inbox.tasks.Discussed!, {
      body: 'Like this:\n\n```mermaid\nflowchart TD\n  Q[Question] --> A[Answer]\n```',
      author: s.userId,
    });
  });
  await tasks(page).filter({ hasText: 'Discussed' }).getByTestId('task-title').click();
  const comment = page.getByTestId('task-detail').locator('.markdown-editor', {
    hasText: 'Like this:',
  });
  const diagram = comment.getByTestId('diagram');
  await expect(diagram).toHaveAttribute('data-state', 'drawn');
  await expect(diagram.locator('.diagram-fit svg')).toContainText('Answer');
  // Read only: no Edit, and the code block itself isn't shown.
  await expect(comment.getByRole('button', { name: 'Edit diagram' })).toHaveCount(0);
  await expect(comment.locator('pre')).toBeHidden();
  const fill = () =>
    diagram.evaluate(
      (el) => getComputedStyle(el.querySelector('svg .node rect, svg .node path')!).fill,
    );
  const light = await fill();

  await page.emulateMedia({ colorScheme: 'dark' });
  await page.evaluate(() => document.documentElement.classList.add('dark'));
  await expect.poll(fill).not.toBe(light);
  await expect(diagram.locator('.diagram-fit svg')).toContainText('Answer');
  await ctx.close();
});
