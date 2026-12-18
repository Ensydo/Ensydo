import { expect, type Page } from '@playwright/test';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
// The agent's side is the real CLI, in-process (like crates/ensydo-server/ts-tests/cli.test.ts).
import { run } from '../../cli/src/cli';
import {
  emailOf,
  NOT_WARM,
  test,
  account,
  memberAction,
  setUp,
  settingsTab,
  syncNow,
  tasks,
} from './helpers';

/** The CLI on its own home directory, against the e2e server. */
function agentMachine() {
  const home = mkdtempSync(join(tmpdir(), 'ensydo-e2e-agent-'));
  let out: string[] = [];
  const ensydo = async (...argv: string[]) => {
    out = [];
    const err: string[] = [];
    const code = await run(argv, {
      home,
      fetch,
      out: (l) => out.push(l),
      err: (l) => err.push(l),
      password: async () => '',
    });
    return { code, out: out.join('\n'), err: err.join('\n') };
  };
  return { ensydo, done: () => rmSync(home, { recursive: true, force: true }) };
}

const openShare = async (page: Page) => {
  await page.getByRole('main').getByRole('button', { name: 'List menu' }).click();
  await page.getByRole('menuitem', { name: 'Share…' }).click();
};

// @feature:settings.agents @feature:share.agents
test('an agent: added in Settings, paired with its code, added to a list like a member', async ({
  browser,
  baseURL,
}) => {
  const ctx = await browser.newContext();
  const page = await ctx.newPage();
  const name = `e2e-agents-${Date.now()}`;
  await setUp(page, name, async (s) => s.open(await s.list('Work', { tasks: ['From the owner'] })));
  await syncNow(page);

  // No agents yet: the share dialog doesn't speak of them (YodAdst8).
  await openShare(page);
  await expect(page.getByTestId('share-dialog')).toBeVisible();
  await expect(page.getByTestId('share-agents')).toHaveCount(0);
  await page.keyboard.press('Escape');
  await account(page, 'Settings');
  await settingsTab(page, 'API keys & agents');
  await expect(page.getByRole('heading', { name: 'API keys & agents', exact: true })).toBeVisible();
  // It and Assist (AI inside Ensydo) lead to each other (K3ehW9jX).
  await page.getByTestId('settings-see-also-ai').click();
  await expect(page.getByRole('tab', { name: 'Assist' })).toHaveAttribute('aria-selected', 'true');
  await page.getByTestId('settings-see-also-agents').click();
  await expect(page.getByRole('heading', { name: 'API keys & agents', exact: true })).toBeVisible();

  // Settings → Agents: add one; its code shows as the command to run.
  await expect(page.getByText('No agents yet.')).toBeVisible();
  await page.getByRole('button', { name: 'Add an agent', exact: true }).click();
  await page.getByLabel('Agent name').fill('Claude');
  await page.getByLabel('Agent name').press('Enter');
  const command = (await page.getByTestId('agent-command').textContent())!.trim();
  expect(command).toMatch(new RegExp(`^ensydo login ${baseURL} --agent [\\w-]{43}$`));
  await expect(page.getByTestId('agent')).toContainText('Not connected');

  // The agent's machine pairs with it; Settings notices.
  const box = agentMachine();
  try {
    const paired = await box.ensydo('login', baseURL!, '--agent', command.split(' ').at(-1)!);
    expect(paired.err).toBe('');
    expect(paired.out).toMatch(`Paired as Claude, an agent of ${emailOf(name)}`);
    expect(paired.out).toMatch(/No lists yet/);
    await expect(page.getByText('Claude is connected.')).toBeVisible({ timeout: 10_000 });
    await expect(page.getByTestId('agent-code')).toHaveCount(0);
    await expect(page.getByTestId('agent')).toContainText('last active');
    await page.keyboard.press('Escape');

    // Added to Work from the share dialog, like a member, with a badge; no email needed.
    await openShare(page);
    await page.getByTestId('share-agents').getByRole('button', { name: 'Add Claude' }).click();
    const invited = page.getByTestId('invited');
    await expect(invited).toContainText('Claude');
    await expect(invited.getByTestId('agent-badge')).toBeVisible();
    await expect(page.getByTestId('share-agents')).toHaveCount(0);
    await page.keyboard.press('Escape');

    // The agent joins by itself on its next command, sees only Work, and writes there.
    const lists = await box.ensydo('lists');
    expect(lists.out).toMatch(/Work {2}1 open {2}shared \(2\), editor/);
    expect(lists.out).not.toMatch(/Inbox/);
    expect((await box.ensydo('add', 'Written by Claude', '--list', 'work')).code).toBe(0);
    await syncNow(page);
    await expect(tasks(page).filter({ hasText: 'Written by Claude' })).toBeVisible();

    // A title written with line breaks reads the same with its links and in its field: one
    // paragraph (it showed the breaks once clicked).
    const broken = 'Seen on main\n\nCheck https://example.com/a first';
    expect((await box.ensydo('add', broken, '--list', 'work')).code).toBe(0);
    await syncNow(page);
    const oneParagraph = 'Seen on main Check https://example.com/a first';
    await tasks(page).filter({ hasText: 'Seen on main' }).getByTestId('task-title').click();
    // Edited as shown, its link a link (FasfJFiE).
    await expect(page.getByRole('textbox', { name: 'Title' })).toHaveText(oneParagraph);
    await expect(
      page.locator(`[data-testid=detail-title]${NOT_WARM}`).getByTestId('title-link'),
    ).toHaveText('https://example.com/a');
    // Out of the field: the same.
    await page.getByTestId('task-detail').getByRole('textbox', { name: 'Description' }).click();
    await expect(page.locator(`[data-testid=detail-title]${NOT_WARM}`)).toHaveText(oneParagraph);
    await page.keyboard.press('Escape');

    // Now a member, still with its badge.
    await openShare(page);
    const member = page.getByTestId('member').filter({ hasText: 'Claude' });
    await expect(member.getByTestId('agent-badge')).toBeVisible();
    await page.keyboard.press('Escape');

    // Removed in Settings: out of Work, and its session ends.
    await account(page, 'Settings');
    await settingsTab(page, 'API keys & agents');
    // Renamed first (only in the owner's data; it's still paired).
    await page.getByTestId('agent').getByRole('button', { name: 'Rename' }).click();
    await page.getByTestId('agent').getByLabel('Agent name').fill('Claude Code');
    await page.getByTestId('agent').getByLabel('Agent name').press('Enter');
    await expect(page.getByTestId('agent')).toContainText('Claude Code');
    await expect(page.getByTestId('agent')).toContainText('last active');
    await page.getByTestId('agent').getByRole('button', { name: 'Remove' }).click();
    await page.getByRole('alertdialog').getByRole('button', { name: 'Remove' }).click();
    await expect(page.getByText('No agents yet.')).toBeVisible();
    expect((await box.ensydo('lists')).err).toMatch(/Logged out/);
  } finally {
    box.done();
    await ctx.close();
  }
});

// @feature:share.agents
test("an editor adds their agent to someone else's list, and takes it out", async ({
  browser,
  baseURL,
}) => {
  // As with an agents' account: Ann owns the list, Carol edits it.
  const stamp = Date.now();
  const [annName, chrisName] = [`e2e-ann-agents-${stamp}`, `e2e-carol-agents-${stamp}`];
  const device = async (name: string, seed?: Parameters<typeof setUp>[2]) => {
    const ctx = await browser.newContext();
    const page = await ctx.newPage();
    await setUp(page, name, seed);
    return { ctx, page };
  };
  const { ctx: ctxC, page: carol } = await device(chrisName);
  // Ann's list, shared with Carol, who accepted (seed.ts; the first test shares in the app).
  const { ctx: ctxA } = await device(annName, async (s) => {
    const list = await s.list('Agents', { tasks: ['Old task'] });
    await s.share(list, carol);
    s.open(list);
  });
  const box = agentMachine();
  try {
    await syncNow(carol);
    await carol.getByTestId('list').filter({ hasText: 'Agents' }).click();
    await expect(tasks(carol).filter({ hasText: 'Old task' })).toBeVisible();

    // Carol makes an agent and pairs it.
    await account(carol, 'Settings');
    await settingsTab(carol, 'API keys & agents');
    await carol.getByRole('button', { name: 'Add an agent', exact: true }).click();
    await carol.getByLabel('Agent name').fill('Claude');
    await carol.getByLabel('Agent name').press('Enter');
    const command = (await carol.getByTestId('agent-command').textContent())!.trim();
    expect((await box.ensydo('login', baseURL!, '--agent', command.split(' ').at(-1)!)).code).toBe(
      0,
    );
    await carol.keyboard.press('Escape');

    // An editor's share dialog: invite by email and the editor's agents; they remove nobody else.
    await openShare(carol);
    await expect(carol.getByLabel('Email of the person to share with')).toBeVisible();
    await carol.getByTestId('share-agents').getByRole('button', { name: 'Add Claude' }).click();
    await expect(carol.getByTestId('invited')).toContainText('Claude');
    const owner = carol.getByTestId('member').filter({ hasText: annName });
    await expect(owner.getByTestId('member-role')).toHaveCount(0);
    await carol.keyboard.press('Escape');

    // The agent joins by itself and reads what was there.
    expect((await box.ensydo('lists')).out).toMatch(/Agents {2}1 open {2}shared \(3\), editor/);
    expect((await box.ensydo('ls', 'Agents')).out).toContain('Old task');

    // Carol takes it out again.
    await openShare(carol);
    const agentRow = carol.getByTestId('member').filter({ hasText: 'Claude' });
    await memberAction(carol, 'Claude', /^Remove/);
    await carol.getByTestId('remove-member-confirm').click();
    await expect(agentRow).toHaveCount(0);
    await carol.keyboard.press('Escape');
    expect((await box.ensydo('lists')).out).not.toMatch(/Agents/);
  } finally {
    box.done();
    await ctxA.close();
    await ctxC.close();
  }
});

// @feature:settings.agents @feature:settings.api-keys
test('an agent on two machines signs out on one; an API key logs in as you until revoked', async ({
  browser,
  baseURL,
}) => {
  const ctx = await browser.newContext();
  const page = await ctx.newPage();
  const name = `e2e-api-keys-${Date.now()}`;
  await setUp(page, name, async (s) => s.open(await s.list('Private', { tasks: ['Only mine'] })));
  await syncNow(page);
  await account(page, 'Settings');
  await settingsTab(page, 'API keys & agents');

  const one = agentMachine();
  const two = agentMachine();
  const script = agentMachine();
  try {
    // One agent, paired on two machines: each connection has its own Sign out.
    await page.getByRole('button', { name: 'Add an agent', exact: true }).click();
    await page.getByLabel('Agent name').fill('Claude');
    await page.getByLabel('Agent name').press('Enter');
    const code = async () =>
      (await page.getByTestId('agent-command').textContent())!.trim().split(' ').at(-1)!;
    expect((await one.ensydo('login', baseURL!, '--agent', await code())).code).toBe(0);
    await expect(page.getByText('Claude is connected.')).toBeVisible({ timeout: 10_000 });
    await page.getByTestId('agent').getByRole('button', { name: 'Connect' }).click();
    expect((await two.ensydo('login', baseURL!, '--agent', await code())).code).toBe(0);
    const connections = page.getByTestId('agent-connection');
    await expect(connections).toHaveCount(2, { timeout: 10_000 });
    await expect(page.getByRole('button', { name: 'Sign out everywhere' })).toBeVisible();
    await connections.first().getByRole('button', { name: 'Sign out' }).click();
    await expect(connections).toHaveCount(1);
    await expect(page.getByRole('button', { name: 'Sign out everywhere' })).toHaveCount(0);
    const errs = [(await one.ensydo('lists')).err, (await two.ensydo('lists')).err];
    expect(errs.filter((e) => /Logged out/.test(e))).toHaveLength(1);
    expect(errs.filter((e) => e === '')).toHaveLength(1);

    // An API key: the warning, shown once, then it signs in as this user and sees every list.
    const keys = page.getByTestId('api-keys');
    await expect(keys).toContainText('opens all your lists');
    await expect(keys).toContainText('No API keys.');
    await keys.getByRole('button', { name: 'New API key' }).click();
    await keys.getByLabel('Key name').fill('Backup script');
    await keys.getByRole('button', { name: 'Create' }).click();
    const command = (await page.getByTestId('api-key-command').textContent())!.trim();
    expect(command).toMatch(new RegExp(`^ensydo login ${baseURL} --key ensydo_key_[\\w-]{43}$`));
    await expect(page.getByTestId('api-key')).toContainText('Backup script');
    await expect(page.getByTestId('api-key')).toContainText('never used');
    await keys.getByRole('button', { name: 'Done' }).click();
    await expect(page.getByTestId('api-key-command')).toHaveCount(0);

    const login = await script.ensydo('login', baseURL!, '--key', command.split(' ').at(-1)!);
    expect(login.err).toBe('');
    expect(login.out).toMatch(`Logged in as ${emailOf(name)} with an API key`);
    expect((await script.ensydo('ls', 'Private')).out).toContain('Only mine');

    // Revoking signs the script out. (Another section and back loads the keys again.)
    await settingsTab(page, 'Privacy');
    await settingsTab(page, 'API keys & agents');
    await expect(page.getByTestId('api-key')).toContainText('last used');
    await page.getByTestId('api-key').getByRole('button', { name: 'Revoke' }).click();
    await page.getByRole('alertdialog').getByRole('button', { name: 'Revoke' }).click();
    await expect(keys).toContainText('No API keys.');
    expect((await script.ensydo('lists')).err).toMatch(/Logged out/);
  } finally {
    one.done();
    two.done();
    script.done();
    await ctx.close();
  }
});

// @feature:settings.agent-keys
test("an agent's key logs each machine in as the agent until revoked (oWEeDNxJ)", async ({
  browser,
  baseURL,
}) => {
  const ctx = await browser.newContext();
  const page = await ctx.newPage();
  const name = `e2e-agent-keys-${Date.now()}`;
  await setUp(page, name, async (s) => s.open(await s.list('Private', { tasks: ['Only mine'] })));
  await syncNow(page);
  await account(page, 'Settings');
  await settingsTab(page, 'API keys & agents');

  const machines = [agentMachine(), agentMachine()];
  try {
    await page.getByRole('button', { name: 'Add an agent', exact: true }).click();
    await page.getByLabel('Agent name').fill('Claude');
    await page.getByLabel('Agent name').press('Enter');
    await expect(page.getByTestId('agent-command')).toBeVisible();
    await page.getByRole('button', { name: 'Cancel' }).click();

    // Its keys open below the list: made once, shown once.
    await page.getByTestId('agent').getByRole('button', { name: 'Keys' }).click();
    const keys = page.getByTestId('agent-keys');
    await expect(keys).toContainText('Keys for Claude');
    await expect(keys).toContainText('No keys.');
    await keys.getByRole('button', { name: 'Make a key' }).click();
    await keys.getByLabel('Key name').fill('Cloud sessions');
    await keys.getByRole('button', { name: 'Create' }).click();
    const key = (await keys.getByTestId('api-key-command').textContent())!.trim();
    expect(key).toMatch(/^ensydo_agent_[\w-]{43}$/);
    await expect(keys.getByTestId('agent-key-login')).toHaveText(`ensydo login ${baseURL} --key -`);
    await expect(keys.getByTestId('api-key')).toContainText('Cloud sessions');
    // Not one of the account's own keys.
    await expect(page.getByTestId('api-keys')).toContainText('No API keys.');
    await keys.getByRole('button', { name: 'Done' }).click();

    // Each machine gets a login of its own as the agent.
    for (const box of machines) {
      const login = await box.ensydo('login', baseURL!, '--key', key);
      expect(login.err).toBe('');
      expect(login.out).toMatch(`Logged in as Claude, an agent of ${emailOf(name)}`);
    }
    for (const box of machines) expect((await box.ensydo('lists')).err).toBe('');
    // (Another section and back loads the agents and keys again.)
    await settingsTab(page, 'Privacy');
    await settingsTab(page, 'API keys & agents');
    await expect(page.getByTestId('agent-connection')).toHaveCount(2);
    await page.getByTestId('agent').getByRole('button', { name: 'Keys' }).click();
    await expect(keys.getByTestId('api-key')).toContainText('last used');

    // Revoking it signs both out.
    await keys.getByTestId('api-key').getByRole('button', { name: 'Revoke' }).click();
    await page.getByRole('alertdialog').getByRole('button', { name: 'Revoke' }).click();
    await expect(keys).toContainText('No keys.');
    for (const box of machines) expect((await box.ensydo('lists')).err).toMatch(/Logged out/);
  } finally {
    for (const box of machines) box.done();
    await ctx.close();
  }
});
