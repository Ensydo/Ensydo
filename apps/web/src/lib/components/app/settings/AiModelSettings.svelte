<script lang="ts">
  import { aiStore } from '#lib/ai/ask.svelte.js';
  import { AiError, findLocal, listModels } from '#lib/ai/client.js';
  import { lanAllowed, lanApp, scanWifi } from '#lib/ai/lan.js';
  import { hostOf, offered, provider, reachable, type ProviderId } from '#lib/ai/providers.js';
  import { aiConsent, consentKey, modelChoice } from '#lib/ai/setting.js';
  import { Button } from '#lib/components/ui/button/index.js';
  import { Input } from '#lib/components/ui/input/index.js';
  import { Label } from '#lib/components/ui/label/index.js';
  import { m } from '#lib/i18n.js';
  import { isDesktop, isNative } from '#lib/native/platform.js';
  import { notCredential } from '#lib/not-credential.js';
  import { SettingsGroup, SettingsRow, SettingsSelect } from './index.js';

  /**
   * Settings › Assist › Model for Ask (cNWkU9Bm): where Ask's model runs, on this device. A provider,
   * its key (sealed in the AI database, never synced), its address for a home computer or
   * "Other", the model (from the server's list once it answers). "Find on this computer" looks
   * for Ollama and LM Studio here, only when tapped; in the Android app "Find on your Wi-Fi" looks
   * for them on the other computers of the Wi-Fi (t0eCIQXR, lib/ai/lan.ts).
   */
  const app = isNative || isDesktop;
  const providers = offered(app);
  const NONE = 'none';

  let pick = $state<ProviderId | typeof NONE>(modelChoice.current?.provider ?? NONE);
  let base = $state(modelChoice.current?.base ?? '');
  let model = $state(modelChoice.current?.model ?? '');
  let key = $state('');
  /** A key is stored for the picked provider at this address (shown as dots, replaced by typing) */
  let stored = $state(false);
  let models = $state<string[]>([]);
  let status = $state('');
  let busy = $state(false);

  const p = $derived(pick === NONE ? null : provider(pick));
  const choiceLabel = (id: ProviderId) =>
    id === 'other' ? m.ai_provider_other() : provider(id).name;

  $effect(() => {
    const id = p?.id;
    const at = base;
    if (!id) return;
    let gone = false;
    void aiStore()
      .then((s) => s?.key(id, at))
      .then((k) => {
        if (!gone) stored = !!k;
      });
    return () => {
      gone = true;
    };
  });

  function choose(v: string) {
    pick = v as ProviderId | typeof NONE;
    key = '';
    models = [];
    status = '';
    if (pick === NONE) return;
    const np = provider(pick);
    base = modelChoice.current?.provider === pick ? modelChoice.current.base : np.base;
    model = modelChoice.current?.provider === pick ? modelChoice.current.model : np.model;
  }

  /** The key typed, else the one stored for exactly this address */
  async function keyNow(): Promise<string | null> {
    if (key.trim()) return key.trim();
    return p ? ((await (await aiStore())?.key(p.id, base)) ?? null) : null;
  }

  function problem(e: unknown): string {
    if (!(e instanceof AiError)) return String(e);
    const name = p?.name ?? '';
    if (e.kind === 'key') return m.ask_error_key({ name });
    if (e.kind === 'unreachable') return m.ask_error_unreachable({ host: hostOf(base) });
    return m.ask_error_server({ name, message: e.message });
  }

  async function load() {
    if (!p) return;
    busy = true;
    status = '';
    try {
      models = await listModels({ provider: p, base, model, key: await keyNow() });
      if (!models.length) status = m.ai_models_none();
      else if (!models.includes(model)) model = models[0]!;
    } catch (e) {
      status = problem(e);
    } finally {
      busy = false;
    }
  }

  /** The Android app: Ollama and LM Studio on the Wi-Fi's computers, each asked for its models */
  async function findOnWifi() {
    busy = true;
    status = '';
    try {
      const scan = await scanWifi();
      if (scan.network === 'denied') return void (status = m.ai_find_wifi_denied());
      if (scan.network !== 'local') return void (status = m.ai_find_wifi_off());
      const found = (
        await Promise.all(
          scan.found.map(async (f) => {
            try {
              const signal = AbortSignal.timeout(4000);
              // Never a key: any computer on the Wi-Fi may have the port open
              const ms = await listModels(
                { provider: f.provider, base: f.base, model: '', key: null },
                signal,
              );
              return [{ ...f, models: ms }];
            } catch (e) {
              // Asks for a token: it's there, the token goes in below
              return e instanceof AiError && e.kind === 'key' ? [{ ...f, models: [] }] : [];
            }
          }),
        )
      ).flat();
      if (!found.length) return void (status = m.ai_find_wifi_none());
      status = m.ai_find_found({
        names: found.map((f) => `${f.provider.name} (${hostOf(f.base)})`).join(', '),
      });
      const first = found[0]!;
      pick = first.provider.id;
      key = '';
      base = first.base;
      models = first.models;
      model = first.models[0] ?? '';
    } catch {
      // An app from before the plugin (the web part updates on its own)
      status = m.ai_find_wifi_none();
    } finally {
      busy = false;
    }
  }

  async function find() {
    busy = true;
    status = '';
    try {
      const found = await findLocal(providers.filter((x) => !x.cloud && x.id !== 'other'));
      if (!found.length) return void (status = m.ai_find_none());
      status = m.ai_find_found({ names: found.map((f) => f.provider.name).join(', ') });
      const first = found[0]!;
      pick = first.provider.id;
      key = '';
      base = first.provider.base;
      models = first.models;
      model = first.models[0] ?? '';
    } finally {
      busy = false;
    }
  }

  async function save() {
    if (!p) {
      modelChoice.current = null;
      return;
    }
    const store = await aiStore();
    if (key.trim()) await store?.setKey(p.id, base, key.trim());
    modelChoice.current = { provider: p.id, base: base.trim(), model: model.trim() };
    key = '';
    stored = !!(await store?.key(p.id, base));
    status = m.ai_saved({ name: p.name });
  }

  async function remove() {
    const was = modelChoice.current;
    if (was) {
      // Set up again later, it asks again before sending
      const { [consentKey(was.provider, was.base)]: _gone, ...rest } = aiConsent.current;
      aiConsent.current = rest;
      // (The saved model's key, whatever is picked above by now)
      await (await aiStore())?.setKey(was.provider, was.base, null);
    }
    modelChoice.current = null;
    pick = NONE;
    key = '';
    stored = false;
    models = [];
    status = '';
  }

  const canSave = $derived(
    !!p &&
      !!model.trim() &&
      reachable(base.trim(), app) &&
      lanAllowed(base.trim()) &&
      (p.key !== 'required' || !!key.trim() || stored),
  );
</script>

<SettingsGroup title={m.ai_model()} desc={m.ai_model_desc()} testid="ai-model">
  <SettingsRow label={m.ai_provider()} for="ai-provider">
    <SettingsSelect
      id="ai-provider"
      testid="ai-provider"
      value={pick}
      options={[
        { value: NONE, label: m.ai_provider_none() },
        ...providers.map((x) => ({
          value: x.id,
          label: choiceLabel(x.id),
          testid: `ai-provider-${x.id}`,
        })),
      ]}
      onchange={choose}
    />
  </SettingsRow>
  {#if p}
    {#if p.key !== 'none'}
      <SettingsRow>
        <div class="flex w-full flex-col gap-1.5">
          <Label for="ai-key">{p.key === 'required' ? m.ai_key() : m.ai_token()}</Label>
          <Input
            id="ai-key"
            type="password"
            bind:value={key}
            placeholder={stored ? '••••••••' : ''}
            spellcheck="false"
            data-testid="ai-key"
            {...notCredential}
          />
          <p class="text-muted-foreground text-meta">
            {p.key === 'required' ? m.ai_key_desc({ name: p.name }) : m.ai_token_desc()}
            {#if p.keysUrl}
              <!-- eslint-disable-next-line svelte/no-navigation-without-resolve -- another site -->
              <a
                class="text-primary-text underline"
                {...{ href: p.keysUrl, target: '_blank', rel: 'noreferrer' }}>{m.ai_key_get()}</a
              >
            {/if}
          </p>
        </div>
      </SettingsRow>
    {/if}
    {#if p.editableBase}
      <SettingsRow>
        <div class="flex w-full flex-col gap-1.5">
          <Label for="ai-address">{m.ai_address()}</Label>
          <Input
            id="ai-address"
            type="url"
            bind:value={base}
            spellcheck="false"
            autocapitalize="none"
            data-testid="ai-address"
          />
          <p class="text-muted-foreground text-meta">
            {m.ai_address_desc()}{app ? '' : ` ${m.ai_address_web()}`}{lanApp
              ? ` ${m.ai_address_lan()}`
              : ''}
          </p>
        </div>
      </SettingsRow>
    {/if}
    <SettingsRow>
      <div class="flex w-full flex-col gap-1.5">
        <Label for="ai-model-name">{m.ai_model_name()}</Label>
        {#if models.length}
          <SettingsSelect
            id="ai-model-name"
            testid="ai-model-pick"
            value={model}
            options={models.map((x) => ({ value: x, label: x }))}
            onchange={(v) => (model = v)}
          />
        {:else}
          <Input
            id="ai-model-name"
            bind:value={model}
            spellcheck="false"
            autocapitalize="none"
            data-testid="ai-model-name"
          />
        {/if}
      </div>
    </SettingsRow>
  {/if}
  <SettingsRow>
    <div class="flex w-full flex-wrap items-center gap-2">
      {#if p}
        <Button
          size="sm"
          disabled={!canSave || busy}
          data-testid="ai-save"
          onclick={() => void save()}>{m.ai_save()}</Button
        >
        <Button
          variant="outline"
          size="sm"
          disabled={busy}
          data-testid="ai-load"
          onclick={() => void load()}>{m.ai_models_load()}</Button
        >
      {/if}
      <Button
        variant="outline"
        size="sm"
        disabled={busy}
        data-testid="ai-find"
        onclick={() => void (lanApp ? findOnWifi() : find())}
        >{lanApp ? m.ai_find_wifi() : m.ai_find()}</Button
      >
      {#if modelChoice.current}
        <Button
          variant="ghost"
          size="sm"
          class="text-muted-foreground ms-auto"
          data-testid="ai-remove"
          onclick={() => void remove()}>{m.ai_remove()}</Button
        >
      {/if}
    </div>
  </SettingsRow>
  {#if status}
    <SettingsRow>
      <p class="text-muted-foreground text-sm" role="status" data-testid="ai-status">{status}</p>
    </SettingsRow>
  {/if}
</SettingsGroup>
