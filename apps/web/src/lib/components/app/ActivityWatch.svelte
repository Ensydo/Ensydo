<script lang="ts">
  import { untrack } from 'svelte';
  import { foldOwnEdits, isSeen, type Activity, type OwnEdit, type View } from '@ensydo/kernel';
  import {
    AWAY_KEY,
    awaySummary,
    describe,
    describeNews,
    drain,
    dropPosted,
    joinTold,
    notePosted,
    splitLive,
    stillUnseen,
    summarize,
    toldOf,
    unseenNews,
    type MemberNews,
    type Told,
  } from '#lib/activity.js';
  import { activityCards } from '#lib/activity-card.svelte.js';
  import { app } from '#lib/app.svelte.js';
  import { notifyAway, retractSeen } from '#lib/native/background.js';
  import { native } from '#lib/native/bridge.js';
  import { isNative } from '#lib/native/platform.js';
  import { shownNotices, showNotice } from '#lib/activity-notices.js';
  import { notifyNow } from '#lib/native/reminders.js';
  import { newInvitations } from '#lib/invitation-notices.js';
  import { drainOwn, ownCard, ownTelemetry } from '#lib/own-edits.js';
  import { traceSpan } from '#lib/telemetry-span.js';
  import { m } from '#lib/i18n.js';
  import { reportDev } from '#lib/report.js';
  import { Presence } from '#lib/seen.js';
  import { getWorkspace } from '#lib/workspace/workspace.svelte.js';

  /**
   * Tells this user what others did that concerns them (lib/activity.ts), as syncs bring it in:
   * a card in the app while it's in view (ActivityCard), a system notification while the tab (or
   * the Android app) is in the background. What's seen on another device isn't told, and goes
   * away here once it's seen there (seen marks, lib/seen.ts).
   */
  const { data, sel, nav } = getWorkspace();

  /** The data on a web activity notification (the service worker marks it seen when it's closed) */
  interface NoticeData {
    type: 'activity';
    userId: string;
    itemId?: string;
    listId?: string;
    told: Told[];
  }

  const serviceWorker = () => navigator.serviceWorker?.getRegistration();
  /** Without a service worker (the desktop app) a tap on a notification opens its task or list. */
  const openNotice = (to: { listId?: string; taskId?: string }) => () => {
    const task = to.taskId ? data.view.tasks.get(to.taskId) : undefined;
    // The summary and an invitation's have no place of their own: the window just comes forward.
    if (!task && !to.listId) return;
    nav.fromOutside(() =>
      task ? nav.openFound(task) : nav.follow({ listId: to.listId!, taskId: to.taskId }),
    );
  };

  /** What the card on screen tells; `away`: shown while nobody was there, it waits for them */
  let card: { key: string; events: Activity[]; away: boolean } | null = null;

  const presence = new Presence(
    // Background marks: not queued behind edits (a flush runs as the page goes), no "not saved"
    // warning for them, so not data.edit.
    // eslint-disable-next-line no-restricted-properties
    () => app.engine,
    () => app.me?.id,
    () => data.view.seen,
    () => app.changed(),
    // Back: the card that waited for them goes the usual way now.
    () => activityCards.hold('away', false),
  );

  $effect(() => {
    presence.start();
    return () => presence.stop();
  });

  $effect(() => {
    const view = data.view;
    const me = app.me?.id;
    if (!me) return;
    const s = app.synced;
    const settings = {
      notifyAssigned: s.notifyAssigned.current,
      notifyComments: s.notifyComments.current,
      notifyCompleted: s.notifyCompleted.current,
      notifyAll: s.notifyAll.current,
    };
    void drain(view, me, settings).then((events) => tellAll(events, view, me));
  });

  /** The user's own edits on another device, while the app is in view (lib/own-edits.ts) */
  const OWN_KEY = 'own';
  let own: OwnEdit[] = [];
  $effect(() => {
    const view = data.view;
    const here = data.reader()?.hlc.device;
    if (!here) return;
    const edits = drainOwn(view, here);
    if (!edits.length) return;
    untrack(() => {
      if (!app.synced.notifyOwnDevices.current || document.visibilityState !== 'visible') return;
      tellOwn(edits, view);
    });
  });

  function tellOwn(edits: OwnEdit[], view: View) {
    // While its card shows, more edits fold into it (a few seconds apart), its time starts over.
    const folding = activityCards.shown?.key === OWN_KEY;
    const all = foldOwnEdits([...(folding ? own : []), ...edits]).filter((e) => e.changes.length);
    own = all;
    if (!all.length) {
      if (folding) activityCards.dismiss();
      return;
    }
    const card = { key: OWN_KEY, ...ownCard(all, view, describer(view)) };
    if (folding) activityCards.update(card, true);
    else activityCards.show(card);
    traceSpan('own edit card', Date.now(), { ...ownTelemetry(edits, view), folded: folding });
  }

  /** Names for the history's wording of a change (lib/history.ts) */
  function describer(view: View) {
    const lists = [...view.lists, ...view.archivedLists, ...view.trashedLists];
    const me = app.me?.id;
    return {
      me,
      listName: (id: string) => {
        const l = lists.find((x) => x.id === id);
        return l ? (l.inbox ? m.list_inbox() : l.name || m.untitled()) : null;
      },
      personName: (id: string) => app.nameOf(id, null) || null,
      sectionName: (id: string) =>
        lists.flatMap((l) => l.sections).find((x) => x.id === id)?.name ?? null,
    };
  }

  // Seen on another device: what's told about it here goes away.
  let lastSeen: ReadonlyMap<string, number> | null = null;
  $effect(() => {
    const seen = data.view.seen;
    const me = app.me?.id;
    if (!me || seen === lastSeen) return;
    lastSeen = seen;
    untrack(() => void retract(seen, me));
  });

  // Android: a task opened here (from its notice, or in the app) takes its notice away.
  $effect(() => {
    const id = sel.selectedId;
    const me = app.me?.id;
    if (!isNative || !id || !me) return;
    const key = `activity:${id}`;
    if (dropPosted(me, key)) void native.cancelActivity([key]);
  });

  // Someone joined or left a list this user owns (lib/app/sharing.svelte.ts finds it).
  $effect(() => {
    const me = app.me?.id;
    if (!me || !app.memberNews.length) return;
    const view = data.view;
    void unseenNews(me, app.takeMemberNews()).then((news) => {
      for (const n of news) void tellNews(n, view);
    });
  });

  // A new invitation to a shared list (vC9O7W9Q): in view the banner tells it (InvitationBanner);
  // in the background a notification, once per invitation and device.
  $effect(() => {
    const me = app.me?.id;
    const invitations = app.invitations;
    if (!me) return;
    untrack(() => {
      const fresh = newInvitations(
        me,
        invitations.map((i) => i.id),
      );
      if (document.visibilityState === 'visible') return;
      for (const inv of invitations.filter((i) => fresh.includes(i.id)))
        void notify(
          (inv.routine ? m.invite_banner_routine : m.invite_banner)({
            name: app.nameOf(inv.from.id, inv.from.email) || '?',
            list: inv.name ?? '…',
          }),
          inv.from.email ?? '',
          {},
          `invite:${inv.id}`,
          [],
        );
    });
  });

  async function tellNews(n: MemberNews, view: View) {
    if (view.notifyLevels.get(n.listId) === 'off') return;
    const name = app.nameOf(n.userId, n.email);
    const list = view.lists.find((l) => l.id === n.listId)?.name ?? '';
    const { title, body } = describeNews(n.kind, name, list);
    const by = n.kind === 'owner' ? null : { userId: n.userId, email: n.email };
    if (document.visibilityState === 'visible') {
      activityCards.show({ key: `member:${n.listId}`, by, title, body, to: { listId: n.listId } });
      return;
    }
    await notify(title, body, { listId: n.listId }, `member:${n.listId}`, []);
  }

  /** A system notification (on Android, ActivityNotice); tapping it opens the task or the list. */
  async function notify(
    title: string,
    body: string,
    to: { listId?: string; taskId?: string },
    tag: string,
    told: Told[],
    quiet = false,
  ) {
    const me = app.me?.id;
    if (!me) return;
    if (isNative) {
      const all = told.length && to.taskId ? notePosted(me, to.taskId, told) : [];
      return notifyNow(
        title,
        body,
        to.taskId ?? null,
        to.listId,
        all,
        // About neither (an invitation): its own key.
        to.taskId || to.listId ? {} : { key: tag },
      ).then(
        // The tag only: the title is task content.
        () => reportDev('activity notified', tag),
        (err: unknown) => reportDev('activity notify failed', `${tag}: ${String(err)}`),
      );
    }
    if (!('Notification' in window) || Notification.permission !== 'granted') return;
    const reg = await serviceWorker();
    // It takes the place of the one with its tag: that one's events are told by it too.
    const had = (await shownNotices(reg, tag)).flatMap(
      (n) => (n.data as NoticeData | null)?.told ?? [],
    );
    const data: NoticeData = {
      type: 'activity',
      userId: me,
      ...(to.taskId ? { itemId: to.taskId } : {}),
      ...(to.listId ? { listId: to.listId } : {}),
      told: joinTold(had, told),
    };
    await showNotice(
      reg,
      title,
      {
        body,
        tag,
        data,
        silent: quiet,
        icon: '/icons/icon-192.png',
        badge: '/icons/badge-96.png',
      },
      openNotice(to),
    );
  }

  const emailOf = (listId: string, id: string | null) =>
    app.membersOf(listId).find((u) => u.id === id)?.email ?? null;
  const nameOf = (e: Activity) => (e.by ? app.nameOf(e.by, emailOf(e.listId, e.by)) : '');
  const byOf = (listId: string, id: string | null) =>
    id ? { userId: id, email: emailOf(listId, id) } : null;

  /**
   * In view, several at once are one card (they'd replace each other); with nobody there, the
   * card keeps count until they're back. In the background, live news each its own
   * notification, on every device online; what a catch-up brought late, one quiet summary.
   */
  function tellAll(events: Activity[], view: View, me: string) {
    if (!events.length) return;
    const visible = document.visibilityState === 'visible';
    reportDev('activity', JSON.stringify({ visible, events: events.map((e) => e.key) }));
    if (visible) {
      // Open already: seen where it happened.
      const told = events.filter((e) => sel.selected?.id !== e.itemId);
      if (!told.length) return;
      const away = !presence.present();
      const before = away && card?.away && activityCards.shown?.key === card.key ? card.events : [];
      showCard([...before.filter((e) => !told.some((t) => t.key === e.key)), ...told], view, away);
      return;
    }
    const { live, late } = splitLive(events);
    for (const e of live) void tell(e, view);
    if (late.length) {
      const told = late.flatMap(
        (e) => toldOf(e, describe(e, view.tasks.get(e.itemId), nameOf(e)).title) ?? [],
      );
      if (isNative) void notifyAway(me, notePosted(me, AWAY_KEY, told));
      else void tellAway(told);
    }
  }

  /** The card for these events: one's own, or a summary. */
  function showCard(events: Activity[], view: View, away: boolean) {
    let shown;
    if (events.length === 1) {
      const e = events[0]!;
      shown = {
        key: `activity:${e.itemId}`,
        by: byOf(e.listId, e.by),
        ...describe(e, view.tasks.get(e.itemId), nameOf(e)),
        to: { listId: e.listId, taskId: e.itemId },
      };
    } else {
      const { title, body, by, to } = summarize(events, (id) => view.tasks.get(id), nameOf);
      // Several lists: the first one's.
      shown = {
        key: 'activity:many',
        by: byOf(events[0]!.listId, by),
        title,
        body,
        to: to ?? { listId: events[0]!.listId },
      };
    }
    card = { key: shown.key, events, away };
    if (away) {
      activityCards.update(shown);
      activityCards.hold('away', true);
    } else activityCards.show(shown);
  }

  async function tell(e: Activity, view: View) {
    const { title, body } = describe(e, view.tasks.get(e.itemId), nameOf(e));
    const told = toldOf(e);
    // One per task: a burst of comments shows as its latest.
    await notify(
      title,
      body,
      { listId: e.listId, taskId: e.itemId },
      `activity:${e.itemId}`,
      told ? [told] : [],
    );
  }

  /** The web's catch-up summary: one quiet notification, counting what it told before too. */
  async function tellAway(told: Told[]) {
    const had = (await shownNotices(await serviceWorker(), AWAY_KEY)).flatMap(
      (n) => (n.data as NoticeData | null)?.told ?? [],
    );
    const all = joinTold(had, told);
    const { title, body } = awaySummary(all);
    // Replaces the old one, with everything (`notify` adds the old one's to `told`).
    await notify(title, body, {}, AWAY_KEY, all, true);
  }

  /** Takes back what's been seen on another device: the card, notifications, the summary's count. */
  async function retract(seen: ReadonlyMap<string, number>, me: string) {
    // While the user is here, the card is seen here (and the mark may be this device's own).
    if (card && activityCards.shown?.key === card.key && !presence.present()) {
      const left = card.events.filter((e) => !isSeen(e, seen));
      if (!left.length) {
        activityCards.dismiss();
        card = null;
      } else if (left.length < card.events.length) showCard(left, data.view, card.away);
    }
    if (isNative) {
      await retractSeen(me, seen);
      return;
    }
    const reg = await serviceWorker();
    for (const n of await shownNotices(reg)) {
      const d = n.data as NoticeData | null;
      if (d?.type !== 'activity' || !d.told?.length) continue;
      const left = stillUnseen(d.told, seen);
      if (left.length === d.told.length) continue;
      if (!left.length) n.close();
      // A task's own shows its latest event: it stays while any is unseen.
      else if (n.tag === AWAY_KEY) {
        const { title, body } = awaySummary(left);
        await showNotice(
          reg,
          title,
          {
            body,
            tag: AWAY_KEY,
            data: { ...d, told: left },
            silent: true,
            icon: '/icons/icon-192.png',
            badge: '/icons/badge-96.png',
          },
          openNotice({}),
        );
      }
    }
  }
</script>
