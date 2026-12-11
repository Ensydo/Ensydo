import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { randomUUID } from 'node:crypto';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { InMemoryTransport } from '@modelcontextprotocol/sdk/inMemory.js';
// The CLI package depends on the server's types (the typed client), so no package dependency back.
import { run } from '../../cli/src/cli';
import { createMcpServer } from '../../cli/src/mcp';
import { afterAll, describe, expect, it } from 'vitest';
import { TEST_APP_URL } from './env';
import { setupApp } from './helpers';

const { app } = setupApp();
const homes: string[] = [];
const clients: Client[] = [];
afterAll(async () => {
  await Promise.all(clients.map((c) => c.close()));
  homes.forEach((h) => rmSync(h, { recursive: true, force: true }));
});

const fetchApp: typeof fetch = (input, init) => Promise.resolve(app.request(String(input), init));

/** A CLI home: `ensydo` runs a command in it, `mcp` connects an MCP client to `ensydo mcp` there. */
async function account(email = `mcp-${randomUUID()}@example.com`) {
  const home = mkdtempSync(join(tmpdir(), 'ensydo-mcp-'));
  homes.push(home);
  const ensydo = async (...argv: string[]) => {
    const out: string[] = [];
    const err: string[] = [];
    const code = await run(argv, {
      home,
      fetch: fetchApp,
      out: (l) => out.push(l),
      err: (l) => err.push(l),
      password: async () => 'correct horse battery',
    });
    return { code, out: out.join('\n'), err: err.join('\n') };
  };
  const mcp = async () => {
    const [clientSide, serverSide] = InMemoryTransport.createLinkedPair();
    await createMcpServer({ home, fetch: fetchApp }).connect(serverSide);
    const client = new Client({ name: 'test', version: '0' });
    await client.connect(clientSide);
    clients.push(client);
    /** Calls a tool; its text, and whether it failed */
    const call = async (name: string, args: Record<string, unknown> = {}) => {
      const r = (await client.callTool({ name, arguments: args })) as {
        content: { type: string; text: string }[];
        isError?: boolean;
      };
      return { text: r.content.map((c) => c.text).join('\n'), isError: !!r.isError };
    };
    return { client, call };
  };
  return { home, email, ensydo, mcp };
}

/** A logged-in account with its MCP client */
async function loggedIn() {
  const a = await account();
  expect((await a.ensydo('signup', TEST_APP_URL, a.email)).code).toBe(0);
  return { ...a, ...(await a.mcp()) };
}

/** The task ID (link code) in an add_task answer: "Added <code> to <list>: <url>" */
const addedId = (text: string) => /^Added ([0-9A-Za-z]{8}) /.exec(text)![1]!;

describe('ensydo mcp', () => {
  it('offers the tools with descriptions, read-only ones marked', async () => {
    const { client } = await loggedIn();
    const { tools } = await client.listTools();
    expect(tools.map((t) => t.name).sort()).toEqual([
      'add_task',
      'comment_task',
      'complete_task',
      'edit_task',
      'list_lists',
      'list_tasks',
      'move_task',
      'recent_activity',
      'reopen_task',
      'search_tasks',
      'show_task',
    ]);
    for (const t of tools) expect(t.description!.length).toBeGreaterThan(30);
    const readOnly = tools.filter((t) => t.annotations?.readOnlyHint).map((t) => t.name);
    expect(readOnly.sort()).toEqual([
      'list_lists',
      'list_tasks',
      'recent_activity',
      'search_tasks',
      'show_task',
    ]);
    // Nothing that deletes; changes to several tasks take their IDs.
    expect(tools.some((t) => t.annotations?.destructiveHint)).toBe(false);
    const complete = tools.find((t) => t.name === 'complete_task')!;
    expect(complete.inputSchema.required).toContain('ids');
  });

  it('adds, lists, shows, edits, moves, comments, finds and completes tasks', async () => {
    const { call, ensydo } = await loggedIn();
    expect((await ensydo('list', 'add', 'Work')).code).toBe(0);
    let id: string;

    const lists = await call('list_lists');
    expect(lists.isError).toBe(false);
    expect(lists.text).toMatch(/ Inbox {2}0 open/);
    expect(lists.text).toMatch(/ Work {2}0 open/);

    const added = await call('add_task', {
      title: 'Write the report',
      list: 'work',
      section: 'Todo',
      tags: ['writing'],
      priority: 'high',
      start: '2030-01-15 09:30',
      body: 'For the **board**.',
    });
    expect(added.isError).toBe(false);
    expect(added.text).toMatch(/^Added [0-9A-Za-z]{8} to Work: http/);
    id = addedId(added.text);
    await call('add_task', { title: 'Into the Inbox' });

    const work = await call('list_tasks', { list: 'Work' });
    expect(work.text).toContain('## Todo');
    expect(work.text).toContain(
      `[ ] ${id}  Write the report  !high  #writing  start 2030-01-15 09:30  …`,
    );
    const everything = (await call('list_tasks')).text;
    expect(everything).toContain('Into the Inbox');
    expect(everything).toContain('Write the report');
    expect((await call('list_tasks', { tags: ['writing'] })).text).not.toContain('Into the Inbox');

    const shown = await call('show_task', { id });
    expect(shown.text).toContain('list:     Work › Todo');
    expect(shown.text).toContain('For the **board**.');
    const json = JSON.parse((await call('show_task', { id, json: true })).text) as {
      code: string;
      tags: string[];
    };
    expect(json.code).toBe(id);

    // Edit: only what's given changes; the answer is the task as it is then.
    const edited = await call('edit_task', {
      id,
      title: 'Write the annual report',
      append: 'Due before the meeting.',
      tags: [],
      priority: 'none',
    });
    expect(edited.isError).toBe(false);
    expect(edited.text).toMatch(/^Updated /);
    expect(edited.text).toContain('[ ] Write the annual report');
    expect(edited.text).toContain('For the **board**.\n\nDue before the meeting.');
    expect(edited.text).not.toContain('tags:');
    expect(edited.text).not.toContain('priority:');
    expect(edited.text).toContain('start:    2030-01-15 09:30');

    // Move to another section (made on the way), then to the bottom of another list.
    const moved = await call('move_task', { id, section: 'Doing' });
    expect(moved.text).toContain('list:     Work › Doing');
    expect((await call('move_task', { id })).isError).toBe(true);
    const inbox = await call('move_task', { id, list: 'Inbox', position: 'bottom' });
    expect(inbox.text).toContain('list:     Inbox\n');
    // In another list it has a new ID; the old one still finds it.
    const newId = /^id: +(\S+)$/m.exec(inbox.text)![1]!;
    expect(newId).not.toBe(id);
    expect((await call('show_task', { id })).text).toContain(`id:       ${newId}`);
    id = newId;
    expect((await call('list_tasks', { list: 'Inbox' })).text).toMatch(
      /Into the Inbox[\s\S]*Write the annual report/,
    );

    // Comments are found by search, and show with the task.
    const commented = await call('comment_task', { id, body: 'Draft is in the *shared* folder' });
    expect(commented.text).toBe('Commented on "Write the annual report".');
    const found = await call('search_tasks', { query: 'DRAFT IS' });
    expect(found.text).toContain('Write the annual report');
    expect(found.text).not.toContain('Into the Inbox');
    expect((await call('show_task', { id })).text).toContain('Draft is in the *shared* folder');
    const { comments } = JSON.parse((await call('show_task', { id, json: true })).text) as {
      comments: { id: string }[];
    };
    const reworded = await call('comment_task', {
      id,
      body: 'Draft is in the team folder',
      comment_id: comments[0]!.id,
    });
    expect(reworded.isError).toBe(false);
    expect((await call('show_task', { id })).text).toContain('Draft is in the team folder');

    // Complete, find among the done, reopen.
    const done = await call('complete_task', { ids: [id] });
    expect(done.text).toBe(`Done: ${id}  Write the annual report`);
    expect((await call('list_tasks', { list: 'Work' })).text).toBe('Work\n  (nothing)');
    expect((await call('list_tasks')).text).not.toContain('Write the annual report');
    expect((await call('list_tasks', { status: 'done' })).text).toContain(
      `[x] ${id}  Write the annual report`,
    );
    expect((await call('search_tasks', { query: 'annual', status: 'open' })).text).toBe(
      'No tasks found.',
    );
    expect((await call('search_tasks', { query: 'annual' })).text).toContain('[x]');
    expect((await call('reopen_task', { ids: [id] })).text).toBe(
      `Reopened: ${id}  Write the annual report`,
    );
    const wontdo = await call('complete_task', { ids: [id], wontdo: true });
    expect(wontdo.text).toBe(`Won't do: ${id}  Write the annual report`);
    expect((await call('list_tasks', { status: 'wontdo' })).text).toContain(`[-] ${id}`);

    // What the CLI sees is the same data.
    expect((await ensydo('ls', 'Inbox', '--all')).out).toContain(
      `[-] ${id}  Write the annual report`,
    );
  });

  it('knows areas: lists grouped by them, tasks only ever in lists', async () => {
    const { call, ensydo } = await loggedIn();
    expect((await ensydo('area', 'add', 'Work')).code).toBe(0);
    expect((await ensydo('list', 'add', 'Home', '--area', 'Work')).code).toBe(0);
    expect((await ensydo('area', 'add', 'Home')).code).toBe(0);

    const lists = (await call('list_lists')).text;
    expect(lists).toMatch(
      /^[0-9A-Za-z]{8} {2}Work {2}\(area\)\n {2}[0-9A-Za-z]{8} {2}Home {2}0 open$/m,
    );
    expect((await call('list_lists', { area: 'home' })).text).toMatch(
      /\(area\)\n {2}\(no lists\)$/,
    );

    // "Home" is the list, not the area of that name; an area is no place for a task.
    expect((await call('add_task', { title: 'Roof', list: 'Home' })).text).toMatch(/ to Home: /);
    expect(await call('add_task', { title: 'Desk', list: 'Work' })).toEqual({
      isError: true,
      text: 'Work is an area; its lists: Home',
    });
    expect((await call('add_task', { title: 'Desk', area: 'Work' })).text).toMatch(/ to Home: /);
    const tasks = (await call('list_tasks', { area: 'Work' })).text;
    expect(tasks).toContain('  Roof');
    expect(tasks).toContain('  Desk');
    expect((await call('search_tasks', { query: 'roof', area: 'Home' })).text).toBe(
      'No tasks found.',
    );
  });

  it('takes titles and text as they are, never as options', async () => {
    const { call, ensydo } = await loggedIn();
    expect((await ensydo('list', 'add', 'Work')).code).toBe(0);
    const added = await call('add_task', { title: '--list=Work --help', body: '-x' });
    expect(added.isError).toBe(false);
    expect(added.text).toMatch(/ to Inbox: /);
    const id = addedId(added.text);
    const shown = (await call('show_task', { id })).text;
    expect(shown).toMatch(/^\[ \] --list=Work --help$/m);
    expect(shown).toMatch(/^-x$/m);
    expect((await call('comment_task', { id, body: '--edit=zzzz' })).isError).toBe(false);
    expect((await call('show_task', { id })).text).toMatch(/^--edit=zzzz$/m);
    expect((await call('search_tasks', { query: '--help' })).text).toContain('--list=Work --help');
  });

  it('says what went wrong and changes nothing then', async () => {
    const { call } = await loggedIn();
    const id = addedId((await call('add_task', { title: 'Keep me open' })).text);

    const missing = await call('show_task', { id: 'zzzzzzzz' });
    expect(missing).toEqual({ isError: true, text: 'No task "zzzzzzzz"' });
    // One unknown ID: none of them completed.
    const some = await call('complete_task', { ids: [id, 'zzzzzzzz'] });
    expect(some.isError).toBe(true);
    expect((await call('list_tasks')).text).toContain(`[ ] ${id}  Keep me open`);
    // A bad date after a move: not moved, not changed.
    const bad = await call('edit_task', { id, title: 'Changed', start: 'soon' });
    expect(bad.isError).toBe(true);
    expect(bad.text).toMatch(/--start is YYYY-MM-DD/);
    expect((await call('show_task', { id })).text).toMatch(/^\[ \] Keep me open$/m);
    expect((await call('list_tasks', { list: 'Nope' })).text).toBe('No list "Nope"');
    // The schema checks the arguments before the CLI sees them.
    const invalid = await call('complete_task', { ids: [] });
    expect(invalid.isError).toBe(true);
  });

  it('runs calls that come at once one after another', async () => {
    const { call } = await loggedIn();
    const results = await Promise.all(
      ['One', 'Two', 'Three', 'Four'].map((title) => call('add_task', { title })),
    );
    expect(results.every((r) => !r.isError)).toBe(true);
    const listed = (await call('list_tasks')).text;
    for (const t of ['One', 'Two', 'Three', 'Four']) expect(listed).toContain(`  ${t}`);
  });

  it('works with the login Ensydo made: not logged in, an agent, logged out', async () => {
    const box = await account();
    const { call } = await box.mcp();
    expect(await call('list_lists')).toEqual({
      isError: true,
      text: 'Not logged in. Run: ensydo login <server> <email>',
    });

    // Paired as an agent after the server started: the next call uses it.
    const carol = await account();
    expect((await carol.ensydo('signup', TEST_APP_URL, carol.email)).code).toBe(0);
    const pairing = await carol.ensydo('agent', 'add', 'Claude', '--json');
    const { code } = JSON.parse(pairing.out) as { code: string };
    expect((await carol.ensydo('list', 'add', 'Shared work')).code).toBe(0);
    expect((await carol.ensydo('share', 'Shared work', 'claude')).code).toBe(0);
    expect((await box.ensydo('login', TEST_APP_URL, '--agent', code)).code).toBe(0);

    const lists = await call('list_lists');
    expect(lists.isError).toBe(false);
    expect(lists.text).toMatch(/ Shared work {2}0 open {2}shared \(2\)/);
    // An agent has no Inbox.
    expect((await call('add_task', { title: 'Nowhere' })).text).toBe(
      'Agents have no Inbox; give --list',
    );
    const id = addedId(
      (await call('add_task', { title: 'From Claude', list: 'Shared work', assign: carol.email }))
        .text,
    );
    // The owner sees it, assigned to them, and their comment reaches the agent's activity.
    expect((await carol.ensydo('ls', '--mine')).out).toContain(`${id}  From Claude`);
    expect((await carol.ensydo('comment', id, 'Thanks!')).code).toBe(0);
    expect((await carol.ensydo('done', id)).code).toBe(0);
    const activity = await call('recent_activity', { days: 1 });
    expect(activity.isError).toBe(false);
    expect(activity.text).toMatch(/completed "From Claude"/);

    // Logged out: told so, no crash.
    expect((await box.ensydo('logout')).code).toBe(0);
    expect((await call('list_tasks')).isError).toBe(true);
  });
});
