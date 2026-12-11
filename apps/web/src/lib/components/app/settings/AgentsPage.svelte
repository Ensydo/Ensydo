<script lang="ts">
  import { app } from '#lib/app.svelte.js';
  import AgentList from '../AgentList.svelte';
  import ApiKeyList from '../ApiKeyList.svelte';
  import { m } from '#lib/i18n.js';
  import SyncNeededPanel from './SyncNeededPanel.svelte';
  import { SettingsSeeAlso } from './index.js';
</script>

<SettingsSeeAlso text={m.agents_see_assist()} to="ai" label={m.settings_ai()} />

{#if app.local}
  <SyncNeededPanel kind="agents" />
{:else}
  <AgentList />
  <ApiKeyList />
{/if}
