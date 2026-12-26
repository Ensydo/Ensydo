package com.ensydo.nativeapp.screens.calendar

import android.content.ActivityNotFoundException
import android.content.Context
import android.content.Intent
import android.provider.CalendarContract
import androidx.compose.foundation.background
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.FlowRow
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.text.BasicText
import androidx.compose.material3.HorizontalDivider
import androidx.compose.material3.LocalContentColor
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.draw.rotate
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.platform.LocalUriHandler
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.res.pluralStringResource
import androidx.compose.ui.res.stringResource
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.semantics.heading
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.semantics.stateDescription
import androidx.compose.ui.text.AnnotatedString
import androidx.compose.ui.text.LinkAnnotation
import androidx.compose.ui.text.SpanStyle
import androidx.compose.ui.text.TextLinkStyles
import androidx.compose.ui.text.buildAnnotatedString
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.text.withLink
import androidx.compose.ui.text.withStyle
import androidx.compose.ui.unit.dp
import com.ensydo.nativeapp.R
import com.ensydo.nativeapp.notes.linkStyle
import com.ensydo.nativeapp.screens.routines.dayLabel
import com.ensydo.nativeapp.ui.Ico
import com.ensydo.nativeapp.ui.FilledTonalButton
import com.ensydo.nativeapp.ui.Button
import com.ensydo.nativeapp.ui.LocalColors
import com.ensydo.nativeapp.ui.LucidePaths
import com.ensydo.nativeapp.ui.Txt
import com.ensydo.nativeapp.ui.Type
import com.ensydo.nativeapp.ui.atLarge
import com.ensydo.nativeapp.ui.lucide.CalendarPlus
import com.ensydo.nativeapp.ui.lucide.ChevronDown
import com.ensydo.nativeapp.ui.lucide.ExternalLink
import com.ensydo.nativeapp.ui.lucide.MapPin
import com.ensydo.nativeapp.ui.lucide.Paperclip
import com.ensydo.nativeapp.ui.lucide.SquareCheck
import com.ensydo.nativeapp.ui.lucide.Users
import com.ensydo.nativeapp.ui.lucide.Video

/** "09:00–09:30", "All day", "until Tuesday" (the web's `eventTime`), from what the core worked out. */
@Composable
private fun timeText(t: EventTime): String = when (t) {
    EventTime.AllDay -> stringResource(R.string.calendar_event_all_day)
    is EventTime.Until -> stringResource(R.string.calendar_event_until, dayLabel(t.day, t.days, t.thisYear))
    is EventTime.Between -> "${clock(t.start)}–${clock(t.end)}"
    is EventTime.At -> clock(t.start)
    is EventTime.From -> "${clock(t.start)}–"
    is EventTime.UntilTime -> stringResource(R.string.calendar_event_until, clock(t.end))
}

@Composable
private fun answerText(answer: String): String = stringResource(
    when (answer) {
        "yes" -> R.string.calendar_event_answer_yes
        "no" -> R.string.calendar_event_answer_no
        "maybe" -> R.string.calendar_event_answer_maybe
        else -> R.string.calendar_event_answer_pending
    },
)

/** "Ann (organizer) + 4 guests", "Ann (organizer)", "5 guests" (the web's `who`). */
@Composable
private fun whoText(e: CalendarEventModel): String {
    val organizer = e.organizer ?: return pluralStringResource(R.plurals.calendar_event_guests, e.guests.size, e.guests.size)
    val more = if (e.guests.isEmpty()) "" else " " + pluralStringResource(R.plurals.calendar_event_more_guests, e.guests.size, e.guests.size)
    return stringResource(R.string.calendar_event_organizer, organizer.name) + more
}

/** "2 yes · 1 maybe": the answers given, none left out but zeros. */
@Composable
private fun countsText(e: CalendarEventModel): String = listOfNotNull(
    e.yes.takeIf { it > 0 }?.let { stringResource(R.string.calendar_event_count_yes, it) },
    e.no.takeIf { it > 0 }?.let { stringResource(R.string.calendar_event_count_no, it) },
    e.maybe.takeIf { it > 0 }?.let { stringResource(R.string.calendar_event_count_maybe, it) },
).joinToString(" · ")

/** [text] as a link to [href] (opened by the platform's handler: the browser, the mail app, the map). */
private fun AnnotatedString.Builder.link(text: String, href: String, style: SpanStyle) {
    withLink(LinkAnnotation.Url(href, TextLinkStyles(style))) { append(text) }
}

/** A line with a Lucide icon in front, as the web's details have them. */
@Composable
private fun IconLine(icon: List<String>, modifier: Modifier = Modifier, content: @Composable () -> Unit) {
    val c = LocalColors.current
    Row(modifier.fillMaxWidth(), horizontalArrangement = Arrangement.spacedBy(8.dp), verticalAlignment = Alignment.Top) {
        Ico(icon, c.mutedForeground, 16.dp, modifier = Modifier.padding(top = 2.dp))
        Box(Modifier.weight(1f)) { content() }
    }
}

/**
 * Hands the event to a calendar app (the web's phone "Add to calendar", which shares its .ics),
 * titled [untitled] without a title of its own.
 */
private fun addToCalendar(context: Context, a: AddToCalendar, untitled: String) {
    val description = listOfNotNull(a.description, a.url?.takeIf { a.description?.contains(it) != true }).joinToString("\n\n")
    val intent = Intent(Intent.ACTION_INSERT, CalendarContract.Events.CONTENT_URI)
        .putExtra(CalendarContract.Events.TITLE, a.title.ifEmpty { untitled })
        .putExtra(CalendarContract.EXTRA_EVENT_BEGIN_TIME, a.begin)
        .putExtra(CalendarContract.EXTRA_EVENT_END_TIME, a.end)
        .putExtra(CalendarContract.EXTRA_EVENT_ALL_DAY, a.allDay)
        .apply {
            a.location?.let { putExtra(CalendarContract.Events.EVENT_LOCATION, it) }
            if (description.isNotEmpty()) putExtra(CalendarContract.Events.DESCRIPTION, description)
        }
    try {
        context.startActivity(intent)
    } catch (_: ActivityNotFoundException) {
        // No calendar app: nothing to hand it to.
    }
}

/**
 * An event's details in a sheet (the web's `EventDetails`): its calendar's colour and title, when,
 * the calendar, read-only, tentative and the user's answer; the call to join, where (its map), who
 * (organizer, guests and their answers, folded), what it says (its links), its attachments, and
 * what can be done with it: Make a task ([onMakeTask]), Add to calendar, Open link.
 */
// @feature:calendar.events
@Composable
internal fun EventDetails(e: CalendarEventModel, modifier: Modifier = Modifier, onMakeTask: (() -> Unit)? = null) {
    val c = LocalColors.current
    val uri = LocalUriHandler.current
    val context = LocalContext.current
    val link = linkStyle(c)
    val untitled = stringResource(R.string.untitled)
    // No app for the link (no browser): nothing happens, as a link in a task's notes
    // (AndroidUriHandler throws IllegalArgumentException then).
    val open = { href: String -> runCatching { uri.openUri(href) } }
    Column(modifier.fillMaxWidth().testTag("event-details"), verticalArrangement = Arrangement.spacedBy(12.dp)) {
        Row(verticalAlignment = Alignment.Top) {
            val dot = eventLook(c, e.color, false).fill
            Column(Modifier.padding(top = 6.dp, end = 10.dp)) {
                Box(Modifier.size(10.dp).background(dot, RoundedCornerShape(2.dp)))
            }
            Column(verticalArrangement = Arrangement.spacedBy(2.dp)) {
                Txt(e.title.ifEmpty { untitled }, Type.sheetTitle, c.foreground, Modifier.semantics { heading() }, maxLines = 4)
                Txt("${dayLabel(e.date, e.days, e.thisYear)} · ${timeText(e.time)}", Type.body, c.mutedForeground, maxLines = atLarge())
                val facts = buildList {
                    add(e.calendar)
                    add(stringResource(R.string.calendar_event_read_only))
                    if (e.tentative) add(stringResource(R.string.calendar_event_tentative))
                    e.answer?.let { add(stringResource(R.string.calendar_event_you, answerText(it))) }
                }
                Txt(facts.joinToString(" · "), Type.xs, c.mutedForeground, Modifier.testTag("event-facts"), maxLines = 3)
            }
        }
        e.joinUrl?.let { join ->
            Button({ open(join) }, Modifier.fillMaxWidth().testTag("event-join")) {
                Ico(LucidePaths.Video, LocalContentColor.current, 16.dp, modifier = Modifier.padding(end = 8.dp))
                Text(e.joinService?.let { stringResource(R.string.calendar_event_join_service, it) } ?: stringResource(R.string.calendar_event_join))
            }
        }
        if (e.location != null || e.locationUrl != null) {
            IconLine(LucidePaths.MapPin, Modifier.testTag("event-location")) {
                val place = e.location ?: e.locationUrl.orEmpty()
                val text = e.locationUrl?.let { href -> buildAnnotatedString { link(place, href, link) } } ?: AnnotatedString(place)
                BasicText(text, style = Type.body.copy(color = c.foreground), maxLines = 4, overflow = TextOverflow.Ellipsis)
            }
        }
        if (e.organizer != null || e.guests.isNotEmpty()) Guests(e, link)
        if (e.description.isNotEmpty()) {
            val text = buildAnnotatedString {
                for (part in e.description) if (part.href != null) link(part.text, part.href, link) else append(part.text)
            }
            BasicText(text, Modifier.testTag("event-description"), style = Type.body.copy(color = c.foreground))
        }
        if (e.attachments.isNotEmpty()) {
            Column(verticalArrangement = Arrangement.spacedBy(6.dp)) {
                for (a in e.attachments) {
                    IconLine(LucidePaths.Paperclip, Modifier.testTag("event-attachment")) {
                        BasicText(
                            buildAnnotatedString { link(a.name, a.url, link) },
                            style = Type.body.copy(color = c.foreground),
                            maxLines = atLarge(),
                            overflow = TextOverflow.Ellipsis,
                        )
                    }
                }
            }
        }
        // What can be done with it: filled buttons, no outlines.
        HorizontalDivider(color = c.border)
        FlowRow(horizontalArrangement = Arrangement.spacedBy(8.dp), verticalArrangement = Arrangement.spacedBy(8.dp)) {
            if (onMakeTask != null) Action(LucidePaths.SquareCheck, stringResource(R.string.calendar_event_make_task), "event-make-task", onMakeTask)
            Action(LucidePaths.CalendarPlus, stringResource(R.string.calendar_event_add_to_calendar), "event-add-to-calendar") { addToCalendar(context, e.add, untitled) }
            e.url?.let { href -> Action(LucidePaths.ExternalLink, stringResource(R.string.calendar_event_open_link), "event-link") { open(href) } }
        }
    }
}

@Composable
private fun Action(icon: List<String>, label: String, tag: String, onClick: () -> Unit) {
    FilledTonalButton(onClick, Modifier.testTag(tag)) {
        Ico(icon, LocalContentColor.current, 16.dp, modifier = Modifier.padding(end = 8.dp))
        Text(label)
    }
}

/** Who's invited: the organizer and the guests with the answers counted, folded until tapped. */
@Composable
private fun Guests(e: CalendarEventModel, link: SpanStyle) {
    val c = LocalColors.current
    var open by rememberSaveable(e.key) { mutableStateOf(false) }
    val folded = stringResource(if (open) R.string.detail_actions_expanded else R.string.detail_actions_collapsed)
    Column(verticalArrangement = Arrangement.spacedBy(6.dp)) {
        Row(
            Modifier
                .fillMaxWidth()
                .clip(RoundedCornerShape(6.dp))
                .clickable(role = Role.Button) { open = !open }
                .semantics { stateDescription = folded }
                .padding(vertical = 2.dp)
                .testTag("event-guests"),
            horizontalArrangement = Arrangement.spacedBy(8.dp),
            verticalAlignment = Alignment.Top,
        ) {
            Ico(LucidePaths.Users, c.mutedForeground, 16.dp, modifier = Modifier.padding(top = 2.dp))
            val counts = countsText(e)
            val who = buildAnnotatedString {
                append(whoText(e))
                if (counts.isNotEmpty()) withStyle(SpanStyle(color = c.mutedForeground)) { append("  $counts") }
            }
            BasicText(who, Modifier.weight(1f), style = Type.body.copy(color = c.foreground))
            Ico(LucidePaths.ChevronDown, c.mutedForeground, 16.dp, modifier = Modifier.padding(top = 2.dp).rotate(if (open) 180f else 0f))
        }
        if (open) {
            Column(Modifier.padding(start = 24.dp).testTag("event-guest-list"), verticalArrangement = Arrangement.spacedBy(4.dp)) {
                for (g in listOfNotNull(e.organizer) + e.guests) {
                    Row(horizontalArrangement = Arrangement.spacedBy(8.dp), verticalAlignment = Alignment.CenterVertically) {
                        val name = g.mail?.let { href -> buildAnnotatedString { link(g.name, href, link) } } ?: AnnotatedString(g.name)
                        BasicText(name, Modifier.weight(1f, fill = false).testTag("event-guest"), style = Type.body.copy(color = c.foreground), maxLines = atLarge(), overflow = TextOverflow.Ellipsis)
                        val about = listOfNotNull(
                            if (g.organizer) stringResource(R.string.calendar_event_answer_organizer) else null,
                            g.status?.let { answerText(it) },
                        ).joinToString(" · ")
                        if (about.isNotEmpty()) Txt(about, Type.xs, c.mutedForeground)
                    }
                }
            }
        }
    }
}
