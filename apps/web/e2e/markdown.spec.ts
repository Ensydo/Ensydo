import { expect, type Locator, type Page } from '@playwright/test';
import { localRecords, saved, setUp, tasks, test } from './helpers';

/**
 * A description is Markdown (fgpL7LMM). What the editor didn't know it dropped: a table showed as
 * nothing and was gone from the text after the next edit, a picture became its caption. Markdown
 * pasted in stayed its signs (only bold and italic turned), saved with a backslash before each,
 * and so did a link or a `- [ ]` checkbox typed the way Markdown writes them.
 */

const TABLE = '| Fruit | Count |\n| --- | --: |\n| Apples | 2 |\n| Pears | 30 |';
const BODY = `Shopping:\n\n${TABLE}\n\n#### Notes\n\n![the stall](https://example.com/stall.png)`;

/** The task's description as it's stored */
const stored = async (page: Page, title: string) => {
  for (const r of await localRecords(page)) {
    const fields = r.payload?.type === 'item' ? (r.payload.fields as Record<string, unknown>) : {};
    if (fields.title === title) return (fields.body as string | undefined) ?? '';
  }
  return '';
};

/** Pasted as plain text; `html`: with the HTML copy many apps put on the clipboard beside it */
const paste = (field: Locator, text: string, html?: string) =>
  field.evaluate(
    (el, [text, html]) => {
      const data = new DataTransfer();
      data.setData('text/plain', text!);
      if (html) data.setData('text/html', html);
      el.dispatchEvent(new ClipboardEvent('paste', { clipboardData: data, bubbles: true }));
    },
    [text, html],
  );

// @feature:tasks.description
test('a description is Markdown: kept when edited, pasted or typed, a ticked checkbox ticked', async ({
  browser,
}) => {
  const a = await (await browser.newContext()).newPage();
  await setUp(a, `e2e-md-${Date.now()}`, (s) =>
    s.tasks(s.inbox, [{ title: 'Market', body: BODY }, { title: 'Plan' }, { title: 'Pack' }]),
  );
  const description = a.getByTestId('task-detail').getByRole('textbox', { name: 'Description' });
  /** Opens the task (the one open before closed first) */
  const open = async (title: string) => {
    await a.keyboard.press('Escape');
    await expect(description).toHaveCount(0);
    await tasks(a).filter({ hasText: title }).getByTestId('task-title').click();
    await expect(
      a.getByTestId('task-detail').getByRole('textbox', { name: 'Title', exact: true }),
    ).toHaveValue(title);
  };

  await test.step('a description keeps its table, picture and small heading when it’s edited', async () => {
    await open('Market');

    // Shown: the table as one, the picture as a link to it (nothing is loaded from it).
    await expect(description.locator('th')).toHaveText(['Fruit', 'Count']);
    await expect(description.locator('td')).toHaveText(['Apples', '2', 'Pears', '30']);
    await expect(description.locator('h4')).toHaveText('Notes');
    await expect(description.getByRole('link', { name: 'the stall' })).toHaveAttribute(
      'href',
      'https://example.com/stall.png',
    );
    await expect(description.locator('img:not(.ProseMirror-separator)')).toHaveCount(0);

    // Edited, in a cell and in the text: all of it is still in what's stored.
    await description.locator('td', { hasText: 'Pears' }).click();
    await a.keyboard.press('End');
    await a.keyboard.type(' (ripe)');
    await description.getByText('Shopping:').click();
    await a.keyboard.press('End');
    await a.keyboard.type(' today');
    await description.blur();
    await saved(a);
    const body = await stored(a, 'Market');
    expect(body).toContain('Shopping: today');
    expect(body).toMatch(/\| Fruit +\| Count +\|/);
    expect(body).toMatch(/\| Pears \(ripe\) +\| 30 +\|/);
    expect(body).toContain('#### Notes');
    expect(body).toContain('![the stall](https://example.com/stall.png)');
  });

  await test.step('Markdown pasted or typed into a description becomes what it says', async () => {
    await open('Plan');
    await description.click();

    await paste(
      description,
      `## Steps\n\n- one\n- two\n\n- [ ] open\n- [x] done\n\nSee [the docs](https://example.com/docs).\n\n${TABLE}`,
    );
    await expect(description.locator('h2')).toHaveText('Steps');
    await expect(description.locator('ul:not([data-type]) > li')).toHaveText(['one', 'two']);
    await expect(description.locator('ul[data-type=taskList] > li > div')).toHaveText([
      'open',
      'done',
    ]);
    await expect(description.getByRole('checkbox')).toHaveCount(2);
    await expect(description.getByRole('checkbox').nth(1)).toBeChecked();
    await expect(description.getByRole('link', { name: 'the docs' })).toHaveAttribute(
      'href',
      'https://example.com/docs',
    );
    await expect(description.locator('td')).toHaveText(['Apples', '2', 'Pears', '30']);
    await description.blur();
    await saved(a);
    // Stored as the Markdown it was, no sign escaped.
    const body = await stored(a, 'Plan');
    expect(body).not.toContain('\\');
    expect(body).toContain('## Steps');
    expect(body).toContain('- [x] done');
    expect(body).toContain('[the docs](https://example.com/docs)');

    // Plain lines stay the lines they were.
    await description.click();
    await a.keyboard.press('ControlOrMeta+a');
    await a.keyboard.press('Delete');
    await paste(description, 'Anna Example\nMain Street 1');
    await expect(description.locator('p')).toHaveText(['Anna Example', 'Main Street 1']);

    // Typed the way Markdown writes them: a link, and a checkbox after its dash.
    await a.keyboard.press('ControlOrMeta+a');
    await a.keyboard.press('Delete');
    await a.keyboard.type('Read [the guide](https://example.com/guide) first');
    await expect(description.getByRole('link', { name: 'the guide' })).toHaveAttribute(
      'href',
      'https://example.com/guide',
    );
    await expect(description.locator('p').first()).toHaveText('Read the guide first');
    await a.keyboard.press('Enter');
    await a.keyboard.type('- [ ] call');
    await a.keyboard.press('Enter');
    await a.keyboard.type('write');
    await expect(description.locator('ul[data-type=taskList] > li > div')).toHaveText([
      'call',
      'write',
    ]);
    await description.blur();
    await saved(a);
    expect((await stored(a, 'Plan')).trim()).toBe(
      'Read [the guide](https://example.com/guide) first\n\n- [ ] call\n- [ ] write',
    );
  });

  await test.step('a ticked checkbox pasted on its own line comes in ticked (6qjSrLSf)', async () => {
    await open('Pack');
    const boxes = description.getByRole('checkbox');
    const clear = async () => {
      await a.keyboard.press('ControlOrMeta+a');
      await a.keyboard.press('Delete');
      await expect(boxes).toHaveCount(0);
    };
    await description.click();

    // Into an empty description, plain or with a text editor's HTML copy beside it.
    for (const html of [undefined, '<meta charset="utf-8"><span>- [x] Thermobecher</span>']) {
      await paste(description, '- [x] Thermobecher', html);
      await expect(boxes).toHaveCount(1);
      await expect(boxes).toBeChecked();
      await clear();
    }
    // Below a line of text, and below an open checkbox.
    await a.keyboard.type('Trip');
    await a.keyboard.press('Enter');
    await paste(description, '- [x] Thermobecher');
    await expect(boxes).toHaveCount(1);
    await expect(boxes).toBeChecked();
    await clear();
    await paste(description, '- [ ] Zelt');
    await a.keyboard.press('Enter');
    await paste(description, '- [x] Thermobecher');
    await expect(description.locator('ul[data-type=taskList] > li > div')).toHaveText([
      'Zelt',
      'Thermobecher',
    ]);
    await expect(boxes.nth(0)).not.toBeChecked();
    await expect(boxes.nth(1)).toBeChecked();
    await description.blur();
    await saved(a);
    expect((await stored(a, 'Pack')).trim()).toBe('- [ ] Zelt\n- [x] Thermobecher');

    // Its signs kept: pasted without formatting (Ctrl+Shift+V) beside an HTML copy, into code, and
    // the app's own copy of a paragraph (its slice comes back as it was).
    const copy = '<meta charset="utf-8"><span>- [x] Thermobecher</span>';
    await description.click();
    await clear();
    await a.keyboard.down('Shift');
    await paste(description, '- [x] Thermobecher', copy);
    await a.keyboard.up('Shift');
    await expect(description.locator('p').first()).toHaveText('- [x] Thermobecher');
    await expect(boxes).toHaveCount(0);
    await clear();
    await a.keyboard.type('``` ');
    await expect(description.locator('pre')).toHaveCount(1);
    await paste(description, '# heading\n- [x] Thermobecher', copy);
    await expect(description.locator('pre')).toContainText('- [x] Thermobecher');
    await expect(description.locator('h1')).toHaveCount(0);
    await expect(boxes).toHaveCount(0);
    await clear();
    await paste(
      description,
      '- [x] Thermobecher',
      '<p data-pm-slice="1 1 []">- [x] Thermobecher</p>',
    );
    await expect(description.locator('p').first()).toHaveText('- [x] Thermobecher');
    await expect(boxes).toHaveCount(0);
  });
});

test(
  'lists right after each other are spaced as one: checklist lines among bullets, - and * (IBFfyGAR)',
  { tag: '@visual' },
  async ({ browser }) => {
    const a = await (await browser.newContext()).newPage();
    await setUp(a, `e2e-md-lists-${Date.now()}`, (s) =>
      s.tasks(s.inbox, [
        { title: 'Groceries', body: '- [ ] Pick up\n- Bread\n- Milk\n- [x] Rice\n* Eggs\n- Jam' },
      ]),
    );
    await tasks(a).filter({ hasText: 'Groceries' }).getByTestId('task-title').click();
    const description = a.getByTestId('task-detail').getByRole('textbox', { name: 'Description' });
    await expect(description.locator('li')).toHaveCount(6);
    // Markdown's own: a checklist line starts a list of its own, and so does a changed bullet.
    expect(await description.locator(':scope > ul').count()).toBeGreaterThan(2);
    const gaps = await description.locator('li').evaluateAll((items) =>
      items.slice(1).map((li, i) => {
        const above = items[i]!.getBoundingClientRect();
        return Math.round((li.getBoundingClientRect().top - above.bottom) * 10) / 10;
      }),
    );
    expect(new Set(gaps).size, `gaps ${gaps.join(', ')}`).toBe(1);
  },
);
