<script lang="ts">
  import { m } from '#lib/i18n.js';
  import { Input } from '#lib/components/ui/input/index.js';
  import AuthField from './AuthField.svelte';
  import { FIELD } from './look.js';
  import { formatKeyInput, KEY_CHARS, keyChars } from './recovery-key-input.js';

  /**
   * A recovery key typed or pasted: in plain sight, the dashes put in as it's typed, and how many
   * of its 32 characters are there.
   */
  let {
    value = $bindable(''),
    ref = $bindable(null),
    id = 'recovery-key',
    label = m.recovery_key(),
    error,
    count = true,
    name,
    disabled = false,
    required = false,
  }: {
    value?: string;
    ref?: HTMLInputElement | null;
    id?: string;
    label?: string;
    error?: string | null;
    /** "14 of 32 characters" under the field */
    count?: boolean;
    name?: string;
    disabled?: boolean;
    required?: boolean;
  } = $props();

  const typed = $derived(keyChars(value).length);

  function oninput(e: Event & { currentTarget: HTMLInputElement }) {
    const el = e.currentTarget;
    const got = formatKeyInput(el.value, el.selectionStart ?? el.value.length);
    value = got.value;
    el.value = got.value;
    el.setSelectionRange(got.caret, got.caret);
  }
</script>

<AuthField
  {label}
  for={id}
  {error}
  hint={count && typed ? m.rk_count({ n: typed, total: KEY_CHARS }) : null}
  hintTestid="rk-count"
>
  <Input
    {id}
    {name}
    {disabled}
    {required}
    bind:ref
    {value}
    {oninput}
    class={[FIELD, 'font-mono tracking-wider uppercase placeholder:normal-case']}
    autocomplete="off"
    autocapitalize="characters"
    spellcheck="false"
    placeholder="XXXX-XXXX-XXXX-…"
    aria-invalid={error ? true : undefined}
  />
</AuthField>
