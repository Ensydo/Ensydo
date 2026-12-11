/**
 * The MCP server's tools as an assistant sees them (`tools/list`: name, title, description, input
 * schema, hints), for the docs site's MCP page (apps/site/src/data/mcp-tools.json, McpTools.astro).
 * The site's build has none of the CLI's packages, so the list is written here and committed;
 * src/mcp-tools.test.ts fails when it differs from the server's. Write it again with
 * `pnpm --filter @ensydo/cli docs:mcp`.
 */
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { InMemoryTransport } from '@modelcontextprotocol/sdk/inMemory.js';
import { writeFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { createMcpServer } from '../src/mcp';

export const TOOLS_FILE = new URL('../../site/src/data/mcp-tools.json', import.meta.url);

/** What the server answers to tools/list, as the file holds it */
export async function mcpToolsJson(): Promise<string> {
  const server = createMcpServer({ home: '/nowhere', fetch });
  const [a, b] = InMemoryTransport.createLinkedPair();
  await server.connect(a);
  const client = new Client({ name: 'docs', version: '1.0.0' });
  await client.connect(b);
  const { tools } = await client.listTools();
  await client.close();
  return JSON.stringify(tools, null, 2) + '\n';
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  writeFileSync(TOOLS_FILE, await mcpToolsJson());
  console.log(`wrote ${fileURLToPath(TOOLS_FILE)}`);
}
