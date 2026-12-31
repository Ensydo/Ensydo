package com.ensydo.nativeapp.screens.updates

import androidx.compose.foundation.background
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.offset
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.lazy.LazyListScope
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.text.BasicText
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.alpha
import androidx.compose.ui.platform.LocalConfiguration
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.res.pluralStringResource
import androidx.compose.ui.res.stringResource
import androidx.compose.ui.semantics.heading
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.semantics.stateDescription
import androidx.compose.ui.text.AnnotatedString
import androidx.compose.ui.text.SpanStyle
import androidx.compose.ui.text.buildAnnotatedString
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.withStyle
import androidx.compose.ui.unit.dp
import com.ensydo.nativeapp.CardAssignee
import com.ensydo.nativeapp.R
import com.ensydo.nativeapp.TaskRow as Task
import com.ensydo.nativeapp.ui.Chrome
import com.ensydo.nativeapp.ui.EnsydoTokens
import com.ensydo.nativeapp.ui.Ico
import com.ensydo.nativeapp.ui.ListMark
import com.ensydo.nativeapp.ui.LocalColors
import com.ensydo.nativeapp.ui.LucidePaths
import com.ensydo.nativeapp.ui.PersonAvatar
import com.ensydo.nativeapp.ui.PressBox
import com.ensydo.nativeapp.ui.TaskRow
import com.ensydo.nativeapp.ui.Txt
import com.ensydo.nativeapp.ui.Type
import com.ensydo.nativeapp.ui.currentRowWords
import com.ensydo.nativeapp.ui.lucide.ChevronDown
import com.ensydo.nativeapp.ui.lucide.ChevronRight
import com.ensydo.nativeapp.ui.lucide.User
import com.ensydo.nativeapp.ui.timeAgo
import com.ensydo.nativeapp.ui.tokens.Radii

/** What a feed's cards do: taps out. */
class FeedActions(
    /** A task's row: its card. */
    val onOpenTask: (Task) -> Unit = {},
    /** Its box. */
    val onCheck: (Task, Boolean) -> Unit = { _, _ -> },
    /** A list's card: the list (in the trash: the Trash). */
    val onOpenList: (FeedList) -> Unit = {},
)

/**
 * The feed's cards (ActivityCards.svelte) as items of a page: one card per task (or list) per day
 * under the day's heading, on top the task's row as its list shows it (its box ticks it), then
 * who did what, newest first, a comment with its first lines, the rest of a long card behind
 * "N more changes". With [fresh] (For you) what's new carries a dot, a card with nothing new is
 * dimmed, and "Seen up to here" goes above card [seenAt]. The core picks and words-as-facts every
 * line ([FeedCard]); this lays them out.
 */
// @feature:updates.for-you
fun LazyListScope.feedCards(cards: List<FeedCard>, seenAt: Int?, fresh: Boolean, ui: Chrome, actions: FeedActions) {
    cards.forEachIndexed { i, card ->
        if (i == seenAt) item(key = "seen-line", contentType = "seen-line") { SeenLine() }
        if (card.firstOfDay) {
            item(key = "day:" + card.key, contentType = "day") { DayHeading(card, top = i > 0) }
        }
        item(key = card.key, contentType = "feed-card") { FeedCardView(card, fresh, ui, actions) }
    }
}

/** "Seen up to here" (`feed-seen-line`): a dot and the words, where the seen cards start. */
@Composable
private fun SeenLine() {
    val c = LocalColors.current
    Row(
        Modifier.fillMaxWidth().padding(start = 16.dp, end = 16.dp, top = 16.dp, bottom = 4.dp).testTag("feed-seen-line"),
        horizontalArrangement = Arrangement.spacedBy(8.dp),
        verticalAlignment = Alignment.CenterVertically,
    ) {
        Box(Modifier.size(6.dp).background(c.subtleForeground, CircleShape))
        Txt(stringResource(R.string.updates_seen_line), Type.xs, c.mutedForeground)
    }
}

@Composable
internal fun DayHeading(card: FeedCard, top: Boolean) {
    val c = LocalColors.current
    Txt(
        currentRowWords().day(card.day),
        Type.label,
        c.mutedForeground,
        Modifier.padding(start = 16.dp, end = 16.dp, top = if (top) 16.dp else 0.dp, bottom = 8.dp).semantics { heading() }.testTag("feed-day"),
    )
}

@Composable
private fun FeedCardView(card: FeedCard, fresh: Boolean, ui: Chrome, actions: FeedActions) {
    val c = LocalColors.current
    var open by rememberSaveable(card.key) { mutableStateOf(false) }
    val lines = if (open || card.folded == 0) card.lines else card.lines.take(card.lines.size - card.folded)
    Column(
        Modifier.fillMaxWidth().padding(start = 8.dp, end = 8.dp, bottom = 8.dp)
            .then(if (fresh && card.fresh == 0) Modifier.alpha(SEEN_ALPHA) else Modifier)
            .background(if (c.dark) c.fillQuiet else c.fillQuiet.copy(alpha = c.fillQuiet.alpha / 2), RoundedCornerShape(EnsydoTokens.radius.card))
            .padding(start = 4.dp, end = 4.dp, top = 4.dp, bottom = 8.dp)
            .testTag("feed-card"),
    ) {
        val task = card.task
        val list = card.list
        when {
            task != null -> Box(Modifier.testTag("feed-card-task")) {
                TaskRow(task, ui, onOpen = { actions.onOpenTask(task) }, onCheck = actions.onCheck, showList = true)
            }
            card.onList && list != null -> ListHead(list) { actions.onOpenList(list) }
            else -> Txt(
                card.title ?: stringResource(if (card.onList) R.string.history_gone_list else R.string.history_gone_task),
                Type.rowMedium,
                c.mutedForeground,
                Modifier.padding(horizontal = 8.dp, vertical = 6.dp),
            )
        }
        // Under the task's title, right of its box (the row's 8 dp side, 19 dp box and 11 dp gap).
        Column(Modifier.padding(start = 38.dp, end = 8.dp, top = 4.dp), verticalArrangement = Arrangement.spacedBy(6.dp)) {
            for (line in lines) LineView(line, fresh)
        }
        if (!open && card.folded > 0) {
            PressBox(
                onClick = { open = true },
                shape = RoundedCornerShape(Radii.radiusSm),
                modifier = Modifier.padding(start = 60.dp, top = 4.dp).testTag("feed-card-more"),
            ) {
                Row(Modifier.heightIn(min = 32.dp).padding(horizontal = 4.dp), verticalAlignment = Alignment.CenterVertically) {
                    Txt(pluralStringResource(R.plurals.history_more_changes, card.folded, card.folded), Type.xs, c.mutedForeground)
                    Ico(LucidePaths.ChevronDown, c.mutedForeground, 14.dp)
                }
            }
        }
    }
}

/** A list's card's head: its mark and name (struck through in the trash), opening it. */
@Composable
private fun ListHead(list: FeedList, onOpen: () -> Unit) {
    val c = LocalColors.current
    PressBox(
        onClick = onOpen,
        shape = RoundedCornerShape(Radii.radiusMd),
        modifier = Modifier.fillMaxWidth().testTag("history-list-name"),
        contentAlignment = Alignment.CenterStart,
    ) {
        Row(
            Modifier.heightIn(min = 40.dp).padding(horizontal = 8.dp),
            horizontalArrangement = Arrangement.spacedBy(10.dp),
            verticalAlignment = Alignment.CenterVertically,
        ) {
            val m = list.mark
            ListMark(m?.inbox ?: false, m?.color, m?.glyph, size = 16.dp)
            val name = when {
                m?.inbox == true -> stringResource(R.string.list_inbox)
                else -> list.name.ifEmpty { stringResource(R.string.untitled) }
            }
            val style = if (list.trashed) Type.rowMedium.copy(textDecoration = androidx.compose.ui.text.style.TextDecoration.LineThrough) else Type.rowMedium
            Txt(name, style, if (list.trashed) c.mutedForeground else c.foreground, Modifier.weight(1f))
            Ico(LucidePaths.ChevronRight, c.subtleForeground, 16.dp)
        }
    }
}

/** A line (`history-event`): the person's circle (a dot while new), who and what, a comment's quote, when. */
@Composable
internal fun LineView(line: FeedLine, fresh: Boolean) {
    val c = LocalColors.current
    val newLabel = stringResource(R.string.history_new)
    val text = lineText(line, dim = fresh && !line.fresh)
    Row(
        Modifier.fillMaxWidth().testTag("history-event").semantics(mergeDescendants = true) { if (line.fresh) stateDescription = newLabel },
        horizontalArrangement = Arrangement.spacedBy(10.dp),
    ) {
        Box(Modifier.padding(top = 1.dp).size(20.dp)) {
            Avatar(line.by)
            if (line.fresh) {
                Box(
                    Modifier.align(Alignment.TopEnd).offset(x = 3.dp, y = (-3).dp).size(10.dp)
                        .background(c.background, CircleShape).padding(2.dp).background(c.primary, CircleShape)
                        .testTag("history-new-dot"),
                )
            }
        }
        Column(Modifier.weight(1f)) {
            BasicText(text, style = Type.body.copy(color = c.foreground))
            line.quote?.let { q ->
                Txt(
                    q,
                    Type.meta,
                    c.foreground,
                    Modifier.padding(top = 4.dp).fillMaxWidth()
                        .background(c.background.copy(alpha = 0.6f), RoundedCornerShape(Radii.radiusMd))
                        .padding(horizontal = 8.dp, vertical = 4.dp).testTag("history-quote"),
                    maxLines = 3,
                )
            }
        }
        Txt(whenText(line.`when`), Type.xs.copy(fontFeatureSettings = "tnum"), c.mutedForeground, Modifier.padding(top = 1.dp))
    }
}

@Composable
private fun Avatar(by: CardAssignee?) {
    val c = LocalColors.current
    if (by != null) {
        PersonAvatar(by, 20.dp)
    } else {
        Box(Modifier.size(20.dp).background(c.muted, CircleShape), contentAlignment = Alignment.Center) {
            Ico(LucidePaths.User, c.mutedForeground, 12.dp)
        }
    }
}

/** Who (medium), what (muted once seen, in For you), the detail and "via AI app" muted. */
@Composable
private fun lineText(line: FeedLine, dim: Boolean): AnnotatedString {
    val c = LocalColors.current
    val by = line.by
    val who = when {
        by == null -> stringResource(R.string.comment_someone)
        by.you -> stringResource(R.string.comment_you)
        else -> by.name.ifEmpty { stringResource(R.string.comment_someone) }
    }
    val action = says(line.says)
    val detail = line.detail?.let { detailText(it) }
    val via = if (line.viaAi) stringResource(R.string.history_via_mcp) else null
    return buildAnnotatedString {
        withStyle(SpanStyle(fontWeight = FontWeight.Medium)) { append(who) }
        append(' ')
        if (dim) withStyle(SpanStyle(color = c.mutedForeground)) { append(action) } else append(action)
        withStyle(SpanStyle(color = c.mutedForeground)) {
            if (detail != null) append(" · $detail")
            if (via != null) append(" · $via")
        }
    }
}

/** A line's changes in one (`runSummary`): "Moved, commented ×2"; English lowercases all but the first. */
@Composable
private fun says(says: List<Said>): String {
    val lower = (LocalConfiguration.current.locales[0]?.language ?: "en") == "en"
    return says.mapIndexed { i, s ->
        val words = saidText(s)
        val w = if (i > 0 && lower) words.replaceFirstChar { it.lowercaseChar() } else words
        if (s.count > 1) "$w ×${s.count}" else w
    }.joinToString(", ")
}

/** A change's words (`describe`'s action). */
@Composable
internal fun saidText(s: Said): String = when (s.said) {
    "created" -> stringResource(R.string.history_created)
    "completed" -> stringResource(R.string.history_completed)
    "cancelled" -> stringResource(R.string.history_cancelled)
    "reopened" -> stringResource(R.string.history_reopened)
    "deleted" -> stringResource(R.string.history_deleted)
    "restored" -> stringResource(R.string.history_restored)
    "movedTo" -> stringResource(R.string.history_moved_to, listName(s))
    "movedFrom" -> stringResource(R.string.history_moved_from, listName(s))
    "commented" -> stringResource(R.string.history_commented)
    "unassigned" -> stringResource(R.string.history_unassigned)
    "assignedYou" -> stringResource(R.string.history_assigned_you)
    "assigned" -> stringResource(R.string.history_assigned, s.name?.ifEmpty { null } ?: stringResource(R.string.comment_someone))
    "renamed" -> stringResource(R.string.history_renamed)
    "setBody" -> stringResource(R.string.history_set_body)
    "setDue" -> stringResource(R.string.history_set_due)
    "setDeadline" -> stringResource(R.string.history_set_deadline)
    "setPriority" -> stringResource(R.string.history_set_priority)
    "setTags" -> stringResource(R.string.history_set_tags)
    "setRepeat" -> stringResource(R.string.history_set_repeat)
    "setSection" -> stringResource(R.string.history_set_section)
    "sectionMoved" -> stringResource(R.string.history_section_moved, sectionName(s.from), sectionName(s.to))
    "setParent" -> stringResource(R.string.history_set_parent)
    "toNote" -> stringResource(R.string.history_to_note)
    "toTask" -> stringResource(R.string.history_to_task)
    "toSomeday" -> stringResource(R.string.history_to_someday)
    "fromSomeday" -> stringResource(R.string.history_from_someday)
    "setChecklist" -> stringResource(R.string.history_set_checklist)
    "setAttachments" -> stringResource(R.string.history_set_attachments)
    "listCreated" -> stringResource(if (s.area) R.string.history_area_created else R.string.history_list_created)
    "listDeleted" -> stringResource(if (s.area) R.string.history_area_deleted else R.string.history_list_deleted)
    "listRestored" -> stringResource(if (s.area) R.string.history_area_restored else R.string.history_list_restored)
    "listArchived" -> stringResource(if (s.area) R.string.history_area_archived else R.string.history_list_archived)
    "listUnarchived" -> stringResource(if (s.area) R.string.history_area_unarchived else R.string.history_list_unarchived)
    "listRenamed" -> stringResource(if (s.area) R.string.history_area_renamed else R.string.history_list_renamed)
    else -> stringResource(R.string.history_changed)
}

@Composable
private fun listName(s: Said): String = when {
    s.list == null -> stringResource(R.string.history_another_list)
    s.inbox || s.list.isEmpty() -> stringResource(R.string.list_inbox)
    else -> s.list
}

@Composable
private fun sectionName(s: SectionSaid?): String = when (s) {
    is SectionSaid.Named -> s.name.ifEmpty { stringResource(R.string.untitled) }
    SectionSaid.Gone -> stringResource(R.string.history_section_gone)
    else -> stringResource(R.string.no_section)
}

/** The values changed: old → new. */
@Composable
internal fun detailText(d: Detail): String {
    val words = currentRowWords()
    val none = stringResource(R.string.history_none)
    val untitled = stringResource(R.string.untitled)
    return when (d) {
        is Detail.Names -> stringResource(R.string.updates_renamed, d.old.ifEmpty { untitled }, d.new.ifEmpty { untitled })
        is Detail.Dates -> "${d.old?.let { words.due(it) } ?: none} → ${d.new?.let { words.due(it) } ?: none}"
        is Detail.Priorities -> "${priority(d.old)} → ${priority(d.new)}"
        is Detail.Tags -> d.text
        Detail.NoRepeat -> none
    }
}

@Composable
private fun priority(p: Int): String = stringResource(
    when (p) {
        1 -> R.string.priority_low
        2 -> R.string.priority_medium
        3 -> R.string.priority_high
        else -> R.string.priority_none
    },
)

/** Today's how long ago, older ones their clock time. */
@Composable
private fun whenText(w: LineWhen): String = if (w.today) timeAgo(w.ago) else currentRowWords().time(w.time)

/** A card with nothing new, in For you (`opacity-80`). */
private const val SEEN_ALPHA = 0.8f
