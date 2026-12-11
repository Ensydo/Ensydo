import { ESLint } from 'eslint';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';

// The repo's own ESLint config, so this also checks the rule is on for the app's files.
const eslint = new ESLint({ cwd: fileURLToPath(new URL('../../..', import.meta.url)) });

/** The lines `ensydo/frozen-today` reports in `code`, linted as a file at `path` */
async function frozen(code: string, path = 'apps/web/src/lib/components/app/X.svelte') {
  const [result] = await eslint.lintText(code, { filePath: path });
  return result!.messages.filter((m) => m.ruleId === 'ensydo/frozen-today').map((m) => m.line);
}

// (The first lint starts ESLint with the repo's config and Svelte's parser: 1.5-4.3 s on the
// runners, 5.6 s on a busy one, past vitest's 5 s.)
describe('ensydo/frozen-today (lMMd0Ihe)', { timeout: 20_000 }, () => {
  it("reports today's date read once in a $derived or the markup", async () => {
    const lines = await frozen(`<script lang="ts">
  import { localDate } from '#lib/dates.js';
  const a = $derived(localDate());
  const b = $derived.by(() => localDate());
  const c = $derived(addDays(localDate(), 3));
</script>
{a}{b}{c}
{#if true}
  {@const today = localDate()}
  <p class={x < localDate() ? 'late' : ''}>{today}</p>
{/if}
`);
    expect(lines).toEqual([3, 4, 5, 9, 10]);
  });

  it('leaves alone what runs when used, a fallback and dates of a given day', async () => {
    const lines = await frozen(`<script lang="ts">
  import { localDate } from '#lib/dates.js';
  const ws = getWorkspace();
  const start = localDate();
  const today = $derived(ws?.nav.today ?? localDate());
  const pick = () => localDate();
  const later = $derived(() => localDate());
  const day = $derived(localDate(new Date(at)));
</script>
<button onclick={() => set(localDate())}>{start}{today}{pick}{later}{day}</button>
`);
    expect(lines).toEqual([]);
  });

  it('applies to state in .svelte.ts modules', async () => {
    const code = `import { localDate } from '#lib/dates.js';
export class Clock {
  today = $derived(localDate());
}
`;
    expect(await frozen(code, 'apps/web/src/lib/workspace/clock.svelte.ts')).toEqual([3]);
  });
});
