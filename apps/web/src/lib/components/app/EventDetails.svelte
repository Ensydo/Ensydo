<script lang="ts">
  import CalendarPlus from '@lucide/svelte/icons/calendar-plus';
  import Download from '@lucide/svelte/icons/download';
  import ChevronDown from '@lucide/svelte/icons/chevron-down';
  import ExternalLink from '@lucide/svelte/icons/external-link';
  import MapPin from '@lucide/svelte/icons/map-pin';
  import Paperclip from '@lucide/svelte/icons/paperclip';
  import SquareCheck from '@lucide/svelte/icons/square-check';
  import Users from '@lucide/svelte/icons/users';
  import Video from '@lucide/svelte/icons/video';
  import type { EventAttendee } from '@ensydo/kernel/calendar';
  import { Button } from '#lib/components/ui/button/index.js';
  import { calendarDot, eventTime } from '#lib/calendars.js';
  import { dayLabel, localDate } from '#lib/dates.js';
  import {
    answerCounts,
    descriptionParts,
    descriptionText,
    eventHref,
    joinService,
    locationHref,
    myAnswer,
  } from '#lib/event-text.js';
  import { m } from '#lib/i18n.js';
  import { cn } from '#lib/utils.js';
  import type { CalendarEvent } from '#lib/workspace/calendars.svelte.js';
  import { getWorkspace } from '#lib/workspace/workspace.svelte.js';

  /**
   * What an external calendar's event says, read-only (Rv6Ratd8): when, the user's own answer,
   * the call's button, where, the guests (folded) and the description with its links; then make a
   * task of it, its attachments, add it to the user's calendar, its link. Loaded apart from the
   * start (LazyEventDetails).
   */
  let { event, day, onmaketask }: { event: CalendarEvent; day: string; onmaketask: () => void } =
    $props();

  const { shell, calendars } = getWorkspace();

  /** Only web links open; anything else stays text. */
  const webLink = (s: string | null | undefined) => (s && /^https?:\/\//i.test(s) ? s : null);
  const join = $derived(webLink(event.joinUrl));
  const service = $derived(joinService(join));
  const link = $derived(webLink(event.url) !== event.joinUrl ? webLink(event.url) : null);
  const startDay = $derived(
    event.allDay ? (event.start as string) : localDate(new Date(event.start as number)),
  );
  const location = $derived(event.location?.trim() || null);
  const where = $derived(locationHref(location, event.geo));
  const description = $derived(descriptionParts(event.description, event.joinUrl));

  const answerText: Record<EventAttendee['status'], () => string> = {
    yes: m.event_answer_yes,
    no: m.event_answer_no,
    maybe: m.event_answer_maybe,
    pending: m.event_answer_pending,
  };
  /** The user's own answer, when they're a guest (Calendars.own: their addresses) */
  const mine = $derived(myAnswer(event, calendars.own(event.calendar)));

  const attendees = $derived(event.attendees ?? []);
  /** Who organizes it: their attendee entry (with an answer) or the ORGANIZER alone */
  const organizer = $derived(
    attendees.find((a) => a.organizer) ??
      (event.organizer ? { ...event.organizer, status: null, organizer: true } : null),
  );
  const guests = $derived(attendees.filter((a) => !a.organizer));
  const counts = $derived(answerCounts(attendees));
  const countsText = $derived(
    [
      counts.yes && m.event_count_yes({ answers: counts.yes }),
      counts.no && m.event_count_no({ answers: counts.no }),
      counts.maybe && m.event_count_maybe({ answers: counts.maybe }),
    ]
      .filter(Boolean)
      .join(' · '),
  );
  const nameOf = (p: { name: string | null; email: string }) => p.name?.trim() || p.email;
  /** "Anna (organizer) + 4 guests", "Anna (organizer)", "5 guests" */
  const who = $derived(
    organizer
      ? [
          m.event_organizer({ name: nameOf(organizer) }),
          guests.length ? m.event_more_guests({ count: guests.length }) : '',
        ]
          .filter(Boolean)
          .join(' ')
      : m.event_guests({ count: guests.length }),
  );
  let guestsOpen = $state(false);

  const attachments = $derived(
    (event.attachments ?? [])
      .filter((a) => webLink(a.url))
      .map((a) => ({
        url: a.url,
        name: a.name.trim() || a.url,
      })),
  );

  async function addToCalendar() {
    const { addToCalendar } = await import('#lib/add-to-calendar.js');
    await addToCalendar(
      {
        uid: event.uid,
        title: event.title || m.untitled(),
        allDay: event.allDay,
        start: event.start,
        end: event.end,
        location: event.location,
        description: descriptionText(event.description, event.joinUrl) || null,
        url: event.joinUrl ?? event.url,
      },
      shell.phone,
    );
  }
</script>

<!-- eslint-disable svelte/no-navigation-without-resolve -- a calendar's addresses (checked by eventHref), not routes -->
<div class="flex flex-col gap-3" data-testid="event-details">
  <div class="flex items-start gap-2.5">
    <span class={cn('mt-1.5 size-2.5 shrink-0 rounded-sm', calendarDot(event.calendar.color))}
    ></span>
    <div class="flex min-w-0 flex-col gap-0.5">
      <h2 class="text-base leading-snug font-semibold break-words">
        {event.title || m.untitled()}
      </h2>
      <p class="text-muted-foreground text-sm">
        {dayLabel(startDay, day)} · {eventTime(event, startDay)}
      </p>
      <p class="text-muted-foreground text-xs">
        {event.calendar.name} · {m.event_read_only()}{#if event.status === 'tentative'}
          · {m.event_tentative()}{/if}{#if mine}
          · <span data-testid="event-answer">{m.event_you({ answer: answerText[mine]() })}</span
          >{/if}
      </p>
    </div>
  </div>
  {#if join}
    <Button
      href={join}
      target="_blank"
      rel="noopener noreferrer"
      class="w-full"
      data-testid="event-join"
    >
      <Video class="size-4" />{service ? m.event_join_service({ service }) : m.event_join()}
    </Button>
  {/if}
  {#if location || where}
    <p class="flex items-start gap-2 text-sm">
      <MapPin class="text-muted-foreground mt-0.5 size-4 shrink-0" />
      {#if where}
        <!-- A link as the description's are: it opens the map (it looked like plain text) -->
        <a
          class="text-link underline decoration-current/40 underline-offset-2 hover:decoration-current break-words"
          href={where}
          target="_blank"
          rel="noopener noreferrer">{location ?? where}</a
        >
      {:else}
        <span class="break-words">{location}</span>
      {/if}
    </p>
  {/if}
  {#if organizer || guests.length}
    <div class="flex flex-col gap-1.5 text-sm">
      <button
        type="button"
        class="hover:bg-accent focus-ring -mx-1.5 flex items-start gap-2 rounded-control px-1.5 py-0.5 text-left"
        aria-expanded={guestsOpen}
        onclick={() => (guestsOpen = !guestsOpen)}
        data-testid="event-guests"
      >
        <Users class="text-muted-foreground mt-0.5 size-4 shrink-0" />
        <span class="min-w-0 flex-1 break-words"
          >{who}{#if countsText}<span class="text-muted-foreground ml-2 inline-block"
              >{countsText}</span
            >{/if}</span
        >
        <ChevronDown
          class={cn('text-muted-foreground mt-0.5 size-4 shrink-0', guestsOpen && 'rotate-180')}
        />
      </button>
      {#if guestsOpen}
        <ul
          class="flex max-h-48 flex-col gap-1 overflow-y-auto pl-6"
          aria-label={m.event_guest_list()}
        >
          {#each organizer ? [organizer, ...guests] : guests as g, i (i)}
            {@const mail = g.email ? eventHref(`mailto:${g.email}`) : null}
            <li class="flex min-w-0 items-baseline gap-2" data-testid="event-guest">
              {#if mail}
                <a
                  class="text-link underline decoration-current/40 underline-offset-2 hover:decoration-current min-w-0 truncate"
                  href={mail}>{nameOf(g)}</a
                >
              {:else}
                <span class="min-w-0 truncate">{nameOf(g)}</span>
              {/if}
              <span class="text-muted-foreground shrink-0 text-xs">
                {[g.organizer && m.event_answer_organizer(), g.status && answerText[g.status]()]
                  .filter(Boolean)
                  .join(' · ')}
              </span>
            </li>
          {/each}
        </ul>
      {/if}
    </div>
  {/if}
  {#if description}
    <p class="text-foreground max-h-48 overflow-y-auto text-sm break-words whitespace-pre-line">
      {#each description as part, i (i)}{#if part.href}<a
            class="text-link underline decoration-current/40 underline-offset-2 hover:decoration-current"
            href={part.href}
            target={part.href.startsWith('http') ? '_blank' : undefined}
            rel={part.href.startsWith('http') ? 'noopener noreferrer' : undefined}>{part.text}</a
          >{:else}{part.text}{/if}{/each}
    </p>
  {/if}
  {#if attachments.length}
    <!-- Attachments: a line each, apart from what can be done with the event -->
    <ul class="flex flex-col gap-1.5 text-sm" aria-label={m.event_attachments()}>
      {#each attachments as a, i (i)}
        <li class="flex min-w-0 items-start gap-2">
          <Paperclip class="text-muted-foreground mt-0.5 size-4 shrink-0" />
          <a
            class="text-link underline decoration-current/40 underline-offset-2 hover:decoration-current min-w-0 truncate"
            href={a.url}
            target="_blank"
            rel="noopener noreferrer"
            data-testid="event-attachment">{a.name}</a
          >
        </li>
      {/each}
    </ul>
  {/if}
  <!-- What can be done with it: filled buttons, no outlines -->
  <div class="flex flex-wrap gap-2 border-t pt-3">
    <Button variant="secondary" size="sm" onclick={onmaketask} data-testid="event-make-task">
      <SquareCheck class="size-4" />{m.event_make_task()}
    </Button>
    <Button
      variant="secondary"
      size="sm"
      onclick={() => void addToCalendar()}
      data-testid="event-add-to-calendar"
    >
      <!-- Named for what it does: phones hand it to a calendar app, desktops download the file -->
      {#if shell.phone}<CalendarPlus class="size-4" />{m.event_add_to_calendar()}{:else}<Download
          class="size-4"
        />{m.calendar_download_ics()}{/if}
    </Button>
    {#if link}
      <Button variant="secondary" size="sm" href={link} target="_blank" rel="noopener noreferrer">
        <ExternalLink class="size-4" />{m.event_open_link()}
      </Button>
    {/if}
  </div>
</div>
