import { ESLint } from 'eslint';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { check } from './control-sizes.js';

// The repo's own ESLint config, so this also checks the rule is on for the app's files.
const eslint = new ESLint({ cwd: fileURLToPath(new URL('../../..', import.meta.url)) });

/** The classes `ensydo-style/control-sizes` reports in `code`, linted as a component */
async function hits(code: string, path = 'apps/web/src/lib/components/app/X.svelte') {
  const [result] = await eslint.lintText(code, { filePath: path });
  return result!.messages
    .filter((m) => m.ruleId === 'ensydo-style/control-sizes')
    .map((m) => m.message.split('`')[1]);
}

describe('ensydo-style/control-sizes check (YizmQ0qO)', () => {
  it('refuses heights under a pointer variant anywhere', () => {
    expect(check('h-8 pointer-coarse:h-11 pointer-fine:size-7 pointer-coarse:text-row')).toEqual([
      ['pointer-coarse:h-11', 'pointer'],
      ['pointer-fine:size-7', 'pointer'],
    ]);
  });

  it('refuses width breakpoints on controls only', () => {
    expect(check('max-sm:h-11 md:min-h-8')).toEqual([]);
    expect(
      check('max-sm:h-11 md:min-h-8 md:w-40 max-[380px]:size-9 @sm:h-8 [&_svg]:size-4', 'control'),
    ).toEqual([
      ['max-sm:h-11', 'width'],
      ['md:min-h-8', 'width'],
      ['max-[380px]:size-9', 'width'],
      ['@sm:h-8', 'width'],
    ]);
  });

  it("refuses a picked height on <Button>, <Input>…, not one that follows its box or an icon's", () => {
    expect(
      check(
        "h-9 size-11 h-auto h-full h-control-lg size-control-sm min-h-16 [&_svg:not([class*='size-'])]:size-5",
        'sized',
      ),
    ).toEqual([
      ['h-9', 'button'],
      ['size-11', 'button'],
    ]);
    expect(check('h-9', 'control')).toEqual([]);
  });
});

// (The first lint starts ESLint with the repo's config and Svelte's parser: seconds on a runner.)
describe('ensydo-style/control-sizes in components (YizmQ0qO)', { timeout: 20_000 }, () => {
  it("checks a control's whole class attribute, cn() and ternaries included", async () => {
    expect(
      await hits(`<Button class={cn('px-2', phone ? 'h-11' : 'max-sm:size-9')}>a</Button>
<button class="h-control md:h-8">b</button>
<Select.Trigger class="sm:h-9">c</Select.Trigger>
<Input class="h-9" />
<div class="h-14 md:h-10 pointer-coarse:min-h-11">d</div>
<script lang="ts">const x = 'max-sm:h-11 pointer-fine:h-7';</script>
`),
    ).toEqual([
      'h-11',
      'max-sm:size-9',
      'md:h-8',
      'sm:h-9',
      'h-9',
      'pointer-coarse:min-h-11',
      'pointer-fine:h-7',
    ]);
  });

  it('leaves labs alone', async () => {
    const code = `<button class="h-8 pointer-coarse:h-11">a</button>`;
    expect(await hits(code, 'apps/web/src/routes/dev/x/+page.svelte')).toEqual([]);
  });
});
