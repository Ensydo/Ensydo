import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { InMemoryTransport } from '@modelcontextprotocol/sdk/inMemory.js';
import { beforeEach, expect, test, vi } from 'vitest';

// The MCP tools only turn their arguments into CLI argv: record what they ask for.
const calls: string[][] = [];
const envs: { via?: string }[] = [];
vi.mock('./cli', () => ({
  run: (argv: string[], env: { via?: string }) => {
    calls.push(argv);
    envs.push(env);
    return Promise.resolve(0);
  },
}));

beforeEach(() => {
  calls.length = 0;
  envs.length = 0;
});

async function client() {
  const { createMcpServer } = await import('./mcp');
  const server = createMcpServer({ home: '/nowhere', fetch });
  const [a, b] = InMemoryTransport.createLinkedPair();
  await server.connect(a);
  const c = new Client({ name: 'test', version: '1.0.0' });
  await c.connect(b);
  return c;
}

/** The flags of the last call, before the `--` that starts the title. */
function flags() {
  const argv = calls.at(-1)!;
  return argv.slice(0, argv.indexOf('--'));
}

test('add_task with position "top" asks the CLI for the top', async () => {
  const c = await client();
  await c.callTool({ name: 'add_task', arguments: { title: 'First', position: 'top' } });
  expect(flags()[0]).toBe('add');
  // The CLI's add goes to the bottom unless --top is given.
  expect(flags()).toContain('--top');
});

test('add_task with no position leaves the CLI default (bottom)', async () => {
  const c = await client();
  await c.callTool({ name: 'add_task', arguments: { title: 'Last' } });
  expect(flags()).not.toContain('--top');
});

test("every tool's command runs marked as coming through an AI app (via: 'mcp')", async () => {
  const c = await client();
  await c.callTool({ name: 'add_task', arguments: { title: 'Milk' } });
  await c.callTool({ name: 'edit_task', arguments: { id: 'abcd1234', priority: 'high' } });
  await c.callTool({ name: 'comment_task', arguments: { id: 'abcd1234', body: 'Done' } });
  // edit_task runs edit, then show.
  expect(calls.map((a) => a[0])).toEqual(['add', 'edit', 'show', 'comment']);
  expect(envs.map((e) => e.via)).toEqual(['mcp', 'mcp', 'mcp', 'mcp']);
});

test('edit_task passes the tags to add and remove', async () => {
  const c = await client();
  await c.callTool({
    name: 'edit_task',
    arguments: { id: 'abcd1234', add_tags: ['a', 'b'], remove_tags: ['c'] },
  });
  const argv = calls.at(-2)!;
  expect(argv).toEqual(['edit', '--add-tag=a', '--add-tag=b', '--remove-tag=c', '--', 'abcd1234']);
});

test('move_task asks the CLI for a move into a shared list only with shared: true', async () => {
  const c = await client();
  await c.callTool({ name: 'move_task', arguments: { id: 'abcd1234', list: 'Team' } });
  expect(calls.at(-2)).not.toContain('--shared');
  await c.callTool({
    name: 'move_task',
    arguments: { id: 'abcd1234', list: 'Team', shared: true },
  });
  expect(calls.at(-2)!.slice(0, calls.at(-2)!.indexOf('--'))).toContain('--shared');
});
