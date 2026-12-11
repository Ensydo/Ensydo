import { ESLint } from 'eslint';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';

// The repo's own ESLint config, so this also checks the rule is on for the app's files.
const eslint = new ESLint({ cwd: fileURLToPath(new URL('../../..', import.meta.url)) });

/** The lines `ensydo-edit/late-props` reports in `code`, linted as a component */
async function late(code: string, path = 'apps/web/src/lib/components/app/X.svelte') {
  const [result] = await eslint.lintText(code, { filePath: path });
  return result!.messages.filter((m) => m.ruleId === 'ensydo-edit/late-props').map((m) => m.line);
}

// (The first lint starts ESLint with the repo's config and Svelte's parser: seconds on a runner.)
describe('ensydo-edit/late-props (n9VRKRnK)', { timeout: 20_000 }, () => {
  it("reports props and $derived values read inside a queued edit's function", async () => {
    const lines = await late(`<script lang="ts">
  let { task, list: l }: { task: Task; list: List } = $props();
  const props = $props();
  const today = $derived(ws.nav.today);
  const save = () => updateItem(data.engine(), task.id, {});
  const a = () => data.edit(() => updateItem(data.engine(), task.id, { day: today }));
  const b = () => ws.data.edit(async () => setLevel(ws.data.engine(), l.id));
  const c = () => data.edit(() => props.x);
  const d = () => data.edit(() => save());
</script>
`);
    expect(lines).toEqual([6, 6, 7, 8, 9]);
  });

  it('leaves alone values taken before, parameters, $state and other calls', async () => {
    const lines = await late(`<script lang="ts">
  let { task }: { task: Task } = $props();
  let open = $state(false);
  const a = () => {
    const id = task.id;
    void data.edit(() => updateItem(data.engine(), id, { open, task: 1 }));
  };
  const b = (t: Task) => data.edit(() => updateItem(data.engine(), t.id, {}));
  const c = () => other.edit(() => task.id);
  const d = () => data.edit(() => [1].map((task) => task));
  const e = () => data.edit(() => ({ task: 1 }).task);
</script>
`);
    expect(lines).toEqual([]);
  });
});
