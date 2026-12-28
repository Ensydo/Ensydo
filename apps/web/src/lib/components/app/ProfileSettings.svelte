<script lang="ts">
  import { Segment } from '#lib/components/ui/segment/index.js';
  import { segmentGlide } from '#lib/segment-glide.js';
  import { tip } from '#lib/tip.js';
  import Check from '@lucide/svelte/icons/check';
  import { ownAvatar, updateProfile, updateSettings, type ProfileValues } from '@ensydo/kernel';
  import { app } from '#lib/app.svelte.js';
  import { shrinkAvatar } from '#lib/avatar.js';
  import { Button } from '#lib/components/ui/button/index.js';
  import { Input } from '#lib/components/ui/input/index.js';
  import { m } from '#lib/i18n.js';
  import { colorName } from '#lib/color-names.js';
  import { colorBg, PALETTE } from '#lib/lists.js';
  import { initials } from '#lib/people.js';
  import { cn } from '#lib/utils.js';
  import { getWorkspace } from '#lib/workspace/workspace.svelte.js';
  import MemberAvatar from './MemberAvatar.svelte';
  import { SettingsGroup, SettingsRow } from './settings/index.js';

  /**
   * Settings → Profile: the name, and the picture or letters and colour others see. Encrypted in the
   * user's profile space, shared with the people they share lists with.
   */
  const { data } = getWorkspace();
  const profile = $derived(app.profileOf(app.me?.id));
  const email = $derived(app.me?.email ?? null);
  // What's saved, until it's being typed in.
  let name = $derived(profile?.name ?? '');
  let letters = $derived(profile?.initials ?? '');
  let error = $state<string | null>(null);
  let fileInput = $state<HTMLInputElement | null>(null);

  async function save(changes: Partial<ProfileValues>) {
    const space = app.profileSpace;
    if (!data.reader() || !space) return;
    error = null;
    await data.edit(() => updateProfile(data.engine(), space, changes));
  }

  type Shows = 'picture' | 'letters';
  /**
   * Picture or letters: one at a time. The profile's `avatar` is what everyone sees; the user's
   * own picture is kept in their settings (only theirs) while the letters show, so Picture brings
   * it back. Picture without one only shows the upload until one is picked.
   */
  let chosen = $state<Shows | null>(null);
  const shows = $derived<Shows>(profile?.avatar ? 'picture' : (chosen ?? 'letters'));
  const options: { value: Shows; label: string }[] = [
    { value: 'picture', label: m.profile_shows_picture() },
    { value: 'letters', label: m.profile_shows_letters() },
  ];

  /** Keeps the user's own picture in their settings, so it's there to come back to. */
  async function keep(avatar: string | null) {
    const engine = data.reader();
    if (!engine) return;
    if (avatar !== (await ownAvatar(engine)))
      await data.edit(() => updateSettings(data.engine(), { ownAvatar: avatar }));
  }

  /** A switch is under way: one at a time. */
  let switching = $state(false);
  /**
   * The switch under way, for a picked file to wait for: Picture then a file picked at once saved
   * the file first and then Picture's "none yet" over it (Cxov5pnJ).
   */
  let switched: Promise<void> = Promise.resolve();

  async function show(value: Shows) {
    const engine = data.reader();
    const space = app.profileSpace;
    if (switching || !engine || !space) return;
    switching = true;
    let done = () => {};
    switched = new Promise((resolve) => (done = resolve));
    chosen = value;
    error = null;
    try {
      // From the record, not the view: that catches up with a save only a moment later.
      const cur = (await engine.storage.get(space))?.payload;
      const f = cur?.type === 'profile' ? cur.fields : null;
      const now: Shows = f?.avatar ? 'picture' : 'letters';
      if (value === now) return;
      if (now === 'picture') await keep(f!.avatar!);
      const kept = value === 'picture' ? await ownAvatar(engine) : null;
      await save({ avatar: kept });
    } finally {
      switching = false;
      done();
    }
  }

  async function picked(e: Event) {
    const file = (e.currentTarget as HTMLInputElement).files?.[0];
    (e.currentTarget as HTMLInputElement).value = '';
    if (!file) return;
    try {
      const avatar = await shrinkAvatar(file);
      await switched;
      await save({ avatar });
      await keep(avatar);
    } catch {
      error = m.profile_picture_error();
    }
  }
</script>

<SettingsGroup>
  <SettingsRow class="flex-row items-center gap-4 py-4">
    <MemberAvatar
      userId={app.me?.id}
      {email}
      profile={profile && { ...profile, name: name || null, initials: letters || null }}
      class="size-16"
      fallbackClass="text-xl"
    />
    <div class="flex min-w-0 flex-1 flex-col gap-1.5">
      <span class="text-sm font-medium" id="profile-shows-label">{m.profile_shows()}</span>
      <div
        class="segmented grid max-w-64 grid-cols-2"
        role="radiogroup"
        {@attach segmentGlide}
        aria-labelledby="profile-shows-label"
      >
        {#each options as s (s.value)}
          <Segment
            role="radio"
            aria-checked={shows === s.value}
            disabled={!profile || switching}
            onclick={() => show(s.value)}
          >
            {s.label}
          </Segment>
        {/each}
      </div>
    </div>
  </SettingsRow>
  <SettingsRow label={m.profile_name()} for="profile-name">
    <Input
      id="profile-name"
      class="w-56 max-w-[60%]"
      bind:value={name}
      placeholder={email?.split('@')[0] ?? ''}
      maxlength={100}
      disabled={!profile}
      onblur={() => void save({ name: name.trim() || null })}
      onkeydown={(e) => {
        if (e.key === 'Enter') (e.currentTarget as HTMLInputElement).blur();
      }}
    />
  </SettingsRow>
  {#if shows === 'picture'}
    <SettingsRow class="items-start">
      <input
        bind:this={fileInput}
        type="file"
        accept="image/*"
        class="hidden"
        data-testid="avatar-file"
        onchange={picked}
      />
      <Button variant="outline" size="sm" onclick={() => fileInput?.click()} disabled={!profile}>
        {profile?.avatar ? m.profile_picture_change() : m.profile_picture_upload()}
      </Button>
    </SettingsRow>
  {:else if shows === 'letters'}
    <SettingsRow label={m.profile_letters()} desc={m.profile_letters_desc()} for="profile-letters">
      <Input
        id="profile-letters"
        class="w-16 shrink-0 text-center uppercase"
        bind:value={letters}
        placeholder={initials(name || email)}
        maxlength={2}
        disabled={!profile}
        onblur={() => void save({ initials: letters.trim().toUpperCase() || null })}
        onkeydown={(e) => {
          if (e.key === 'Enter') (e.currentTarget as HTMLInputElement).blur();
        }}
      />
    </SettingsRow>
    <SettingsRow class="gap-2.5">
      <span class="text-sm font-medium" id="profile-color-label">{m.profile_color()}</span>
      <div class="flex flex-wrap gap-2" role="radiogroup" aria-labelledby="profile-color-label">
        {#each [null, ...PALETTE.map((c) => c.name)] as color (color)}
          {@const on = (profile?.color ?? null) === color}
          <button
            type="button"
            role="radio"
            aria-checked={on}
            aria-label={color ? colorName(color) : m.profile_color_default()}
            {...tip(color ? colorName(color) : m.profile_color_default())}
            disabled={!profile}
            class={cn(
              'flex size-control-sm items-center justify-center rounded-full',
              color ? `${colorBg(color)} text-tint-on-text` : 'bg-primary/15 text-primary-text',
            )}
            onclick={() => void save({ color })}
          >
            {#if on}<Check class="size-4" />{/if}
          </button>
        {/each}
      </div>
    </SettingsRow>
  {/if}
</SettingsGroup>
{#if error}<p class="text-destructive px-4 text-sm" role="alert">{error}</p>{/if}
