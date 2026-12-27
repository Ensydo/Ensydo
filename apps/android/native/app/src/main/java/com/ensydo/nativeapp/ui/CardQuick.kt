package com.ensydo.nativeapp.ui

import com.ensydo.nativeapp.screens.settings.LocalSynced
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.size
import androidx.compose.runtime.Composable
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.res.stringResource
import androidx.compose.ui.unit.dp
import com.ensydo.nativeapp.CardChecklist
import com.ensydo.nativeapp.R
import com.ensydo.nativeapp.ui.dates.WhenModel
import com.ensydo.nativeapp.ui.dates.WhenPage
import com.ensydo.nativeapp.ui.lucide.CalendarDays
import com.ensydo.nativeapp.ui.lucide.Flag
import com.ensydo.nativeapp.ui.lucide.Hourglass
import com.ensydo.nativeapp.ui.lucide.ListChecks
import com.ensydo.nativeapp.ui.lucide.MessageSquarePlus
import com.ensydo.nativeapp.ui.lucide.Paperclip
import com.ensydo.nativeapp.ui.lucide.Tag
import com.ensydo.nativeapp.ui.lucide.User

/**
 * The detail actions chosen for the card's band (Settings › Appearance, the core's
 * `detailShown`) that are entries of the card's ⋯ here, by the web's id (TaskDetailFooter.svelte's
 * `quickAction`), split around the checklist toggle as the web's row has them: [before] it
 * (priority, assign, tags, subtask) and [after] it (comment, activity, follow, pin, copy link,
 * duplicate). When, deadline, checklist and attach are the band's own buttons; one ⋯ doesn't offer
 * here (or offers greyed out: a note's Subtask) isn't drawn.
 */
data class CardQuick(val before: List<Pair<String, CardMenuEntry>>, val after: List<Pair<String, CardMenuEntry>>) {
    companion object {
        /** The web's id → the card's ⋯ entry's. */
        private val ENTRY = mapOf(
            "priority" to "priority",
            "assign" to "assign",
            "tags" to "tags",
            "subtask" to "subtask",
            "comment" to "comment",
            "activity" to "activity",
            "follow" to "follow",
            "pin" to "pin",
            "link" to "copy-link",
            "duplicate" to "duplicate",
        )
        private val BEFORE = setOf("priority", "assign", "tags", "subtask")

        /**
         * The detail actions this card draws, as its band's own buttons (When, deadline, checklist,
         * attach) or as [CardQuick] buttons: all of the web's. Settings › Appearance offers only these.
         */
        val DRAWN = setOf("due", "deadline", "checklist", "attach") + ENTRY.keys

        /**
         * [shown] drawn from [entries] (the first of each id that can be done: one ⋯ greys out isn't);
         * a done task's Pin isn't (as on the web).
         */
        fun of(shown: List<String>, entries: List<CardMenuEntry>, done: Boolean): CardQuick {
            val picked = shown.mapNotNull { id ->
                if (id == "pin" && done) return@mapNotNull null
                val entry = ENTRY[id]?.let { e -> entries.firstOrNull { it.id == e && it.enabled } } ?: return@mapNotNull null
                id to entry
            }
            return CardQuick(picked.filter { it.first in BEFORE }, picked.filter { it.first !in BEFORE })
        }
    }
}

/** The chosen actions beside ⋯, Add and start another and ✓: five buttons in all, the most the band has room for with the list's name. */
private const val BESIDE_AGAIN = 2

/** Those of the chosen actions a new task's card has on its band. */
private val DRAFT_ACTIONS = setOf("due", "deadline", "priority", "assign", "tags", "checklist", "attach")

/**
 * The detail actions chosen for the band. Where Add and start another is on it too ([chains]),
 * the first [BESIDE_AGAIN]; the rest are in ⋯, as those not chosen.
 */
// @feature:tasks.detail-actions
@Composable
internal fun bandActions(chains: Boolean): List<String> {
    val chosen = LocalSynced.current.detailShown
    if (!chains) return chosen
    return chosen.filter { it in DRAFT_ACTIONS }.take(BESIDE_AGAIN)
}

/** The [CardQuick] buttons: icon-only, as ⋯ beside them (40 wide, a 22 icon), `quick-<id>` each. */
// @feature:tasks.detail-actions
@Composable
fun CardQuickButtons(entries: List<Pair<String, CardMenuEntry>>, onPick: (CardMenuEntry) -> Unit) {
    val c = LocalColors.current
    for ((id, e) in entries) {
        Box(
            Modifier
                .size(width = 40.dp, height = 44.dp)
                .tap { onPick(e) }
                .testTag("quick-$id")
                .semantics { contentDescription = e.label },
            contentAlignment = Alignment.Center,
        ) { Ico(e.icon, e.tint ?: c.mutedForeground, 22.dp, fillAlpha = if (e.tint != null) 1f else 0f) }
    }
}

/**
 * The card's [CardQuick] buttons (Settings › Appearance's chosen ones): priority, who and tags as
 * the band shows them (a set priority's flag in its colour) and Add a comment (⋯ offers it only in
 * its developer order), the rest picked from its ⋯ [menu]: Subtask, Activity, Follow, ….
 */
// @feature:tasks.detail-actions
@Composable
fun cardQuick(
    shown: List<String>,
    menu: List<CardMenuEntry>,
    done: Boolean,
    /** The task's priority; null: it can't be set here. */
    priority: Int?,
    onPriority: () -> Unit,
    onAssignee: (() -> Unit)?,
    onTags: (() -> Unit)?,
    /** Starts a comment (⋯'s Comment); null: the task has no comments here (a new task). */
    onComment: (() -> Unit)? = null,
): CardQuick {
    val c = LocalColors.current
    val own = listOfNotNull(
        priority?.let { p -> CardMenuEntry("priority", stringResource(R.string.priority), LucidePaths.Flag, tint = c.priority(p).takeIf { p > 0 }, onClick = onPriority) },
        onAssignee?.let { CardMenuEntry("assign", stringResource(R.string.assign), LucidePaths.User, onClick = it) },
        onTags?.let { CardMenuEntry("tags", stringResource(R.string.add_tag), LucidePaths.Tag, onClick = it) },
        onComment?.let { CardMenuEntry("comment", stringResource(R.string.comment_add), LucidePaths.MessageSquarePlus, onClick = it) },
    )
    return CardQuick.of(shown, own + menu, done)
}

/**
 * The card's ⋯ entries for its band's own buttons not chosen for the band (Settings ›
 * Appearance): When and Deadline open the date picker on their page (the web's ⋯ When and
 * Deadline, `openFooterDate`), then the checklist's switch and Attach.
 */
// @feature:tasks.detail-actions
@Composable
fun cardMoreDetail(
    shown: List<String>,
    /** The task's dates; null: none to set here. */
    dates: WhenModel?,
    onWhen: (WhenPage) -> Unit,
    /** The dates' pages, for the ⋯ that shows them in its own sheet ([CardPages.dates]). */
    pages: ((WhenPage) -> SheetPageBody)?,
    checklist: CardChecklist,
    onChecklist: (on: Boolean) -> Unit,
    /** Attaching; null: not here. */
    attach: CardAttachOpen?,
): List<CardMenuEntry> = buildList {
    if (dates != null && "due" !in shown) add(CardMenuEntry("when", stringResource(R.string.`when`), LucidePaths.CalendarDays, page = pages?.invoke(WhenPage.Main)) { onWhen(WhenPage.Main) })
    // @feature:tasks.deadline
    if (dates != null && "deadline" !in shown) add(CardMenuEntry("deadline", stringResource(R.string.deadline), LucidePaths.Hourglass, page = pages?.invoke(WhenPage.Deadline)) { onWhen(WhenPage.Deadline) })
    if (checklist.allowed && "checklist" !in shown) {
        add(CardMenuEntry("checklist", stringResource(if (checklist.on) R.string.checklist_off else R.string.checklist_on), LucidePaths.ListChecks) { onChecklist(!checklist.on) })
    }
    if (attach != null && "attach" !in shown) add(CardMenuEntry("attach", stringResource(R.string.attach_file), LucidePaths.Paperclip) { attach.open.value = true })
}
