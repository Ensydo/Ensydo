<script lang="ts">
  import { app } from '#lib/app.svelte.js';
  import * as AlertDialog from '#lib/components/ui/alert-dialog/index.js';
  import { m } from '#lib/i18n.js';
  import { sameServer } from '#lib/join-link.js';

  /**
   * Asks before an invitation (or a Play install's link) takes the app to another server, or moves
   * the local tasks into an account (app.askJoin): any page can make such a link, and a password
   * typed on the login screen after it goes to that server. The host is the URL's own (punycode),
   * shown whole.
   */
  // (Kept while it closes: its words don't change as it fades.)
  let ask = $state.raw(app.pendingJoin);
  $effect.pre(() => {
    if (app.pendingJoin) ask = app.pendingJoin;
  });
  // (No URL.canParse: Android 7's WebView, 119, doesn't have it.)
  const hostOf = (url: string) => {
    try {
      return new URL(url).host;
    } catch {
      return '';
    }
  };
  const host = $derived(hostOf(ask?.server ?? ''));
  const current = $derived(hostOf(app.currentServer));
  const other = $derived(!!ask && !!current && !sameServer(ask.server, app.currentServer));
</script>

<AlertDialog.Root
  open={!!app.pendingJoin && app.screen !== 'loading'}
  onOpenChange={(next) => {
    if (!next && app.pendingJoin) app.answerJoin(false);
  }}
>
  <AlertDialog.Content data-testid="join-ask">
    <AlertDialog.Header>
      <AlertDialog.Title class="wrap-anywhere">
        {(ask?.login ? m.join_ask_login_title : m.join_ask_title)({ host })}
      </AlertDialog.Title>
      <AlertDialog.Description class="wrap-anywhere">
        {#if other}{(ask?.login ? m.join_ask_login_other : m.join_ask_other)({ current })}{/if}
        {(app.local ? m.join_ask_local_desc : m.join_ask_desc)({ host })}
      </AlertDialog.Description>
    </AlertDialog.Header>
    <AlertDialog.Footer>
      <AlertDialog.Cancel>{m.action_cancel()}</AlertDialog.Cancel>
      <AlertDialog.Action onclick={() => app.answerJoin(true)} data-testid="join-ask-ok">
        {m.join_ask_ok()}
      </AlertDialog.Action>
    </AlertDialog.Footer>
  </AlertDialog.Content>
</AlertDialog.Root>
