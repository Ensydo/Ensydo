import { ESLint } from 'eslint';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { arbitrary, looks } from './ui-primitives.js';

// The repo's own ESLint config, so this also checks the rules are on for the app's files.
const eslint = new ESLint({
  cwd: fileURLToPath(new URL('../../..', import.meta.url)),
  // Not the baseline: these files are new
  suppressionsLocation: '/nonexistent/eslint-suppressions.json',
});

async function hits(code: string, path = 'apps/web/src/lib/components/app/X.svelte') {
  const [result] = await eslint.lintText(code, { filePath: path });
  return result!.messages.filter((m) => m.ruleId).map((m) => [m.ruleId, m.line]);
}

describe('ui component rules (CRP634ZP)', () => {
  it('tells looks from layout', () => {
    expect(
      looks(
        'flex-1 w-40 ms-2 gap-2 text-center text-sm text-muted-foreground rounded-full bg-accent hover:bg-muted h-9 h-control-lg size-control font-medium border',
      ),
    ).toEqual([
      'text-sm',
      'text-muted-foreground',
      'rounded-full',
      'bg-accent',
      'hover:bg-muted',
      'h-9',
      'font-medium',
      'border',
    ]);
  });

  it('lets a box fill or clip without calling it a look', () => {
    expect(looks('h-full size-full min-h-0 max-h-60 h-auto max-h-(--x) h-9 min-h-11')).toEqual([
      'h-9',
      'min-h-11',
    ]);
  });

  it('lets a custom property be set in brackets', () => {
    expect(arbitrary('[--glide:3px] [mask:linear-gradient(red,blue)]')).toEqual([
      '[mask:linear-gradient(red,blue)]',
    ]);
  });

  it('refuses arbitrary looks, not arbitrary layout', () => {
    expect(
      arbitrary(
        'w-[120px] top-[3px] grid-cols-[1fr_auto] h-[50px] p-[7px] bg-[#fff] [mask:none] [&_svg]:size-4',
      ),
    ).toEqual(['h-[50px]', 'p-[7px]', 'bg-[#fff]', '[mask:none]']);
  });
});

// (The first lint starts ESLint with the repo's config and Svelte's parser: seconds on a runner.)
describe('ui component rules in components (CRP634ZP)', { timeout: 20_000 }, () => {
  it('refuses raw controls and looks on ui components, not on plain elements', async () => {
    expect(
      await hits(`<script lang="ts">
  import { Button } from '#lib/components/ui/button/index.js';
  import Row from './Row.svelte';
</script>
<button>a</button>
<Button class="text-sm ms-2">b</Button>
<Row class="text-sm" />
<div class="text-sm bg-accent">c</div>
`),
    ).toEqual([
      ['svelte/no-restricted-html-elements', 5],
      ['ensydo-style/primitive-looks', 6],
    ]);
  });

  it('leaves the ui components and labs alone', async () => {
    const code = `<button class="h-[50px]">a</button>`;
    expect(await hits(code, 'apps/web/src/lib/components/ui/x/x.svelte')).toEqual([]);
    expect(await hits(code, 'apps/web/src/routes/dev/x/+page.svelte')).toEqual([]);
  });
});
