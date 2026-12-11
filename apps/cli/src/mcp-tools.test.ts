// The docs site's MCP page lists the tools from apps/site/src/data/mcp-tools.json (the site's build
// can't start the server): it must be what the server itself lists.
import { readFileSync } from 'node:fs';
import { expect, test } from 'vitest';
import { mcpToolsJson, TOOLS_FILE } from '../dev/mcp-tools';

test("the docs' MCP tool list is the server's (pnpm --filter @ensydo/cli docs:mcp writes it)", async () => {
  expect(readFileSync(TOOLS_FILE, 'utf8')).toBe(await mcpToolsJson());
});
