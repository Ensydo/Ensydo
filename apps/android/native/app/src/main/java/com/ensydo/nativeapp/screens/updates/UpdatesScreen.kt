package com.ensydo.nativeapp.screens.updates

import android.content.res.Configuration
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.lazy.LazyListState
import androidx.compose.foundation.lazy.rememberLazyListState
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.runtime.Composable
import androidx.compose.runtime.DisposableEffect
import androidx.compose.runtime.collectAsState
import androidx.compose.runtime.getValue
import androidx.compose.runtime.key
import androidx.compose.runtime.remember
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.res.pluralStringResource
import androidx.compose.ui.res.stringResource
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.heading
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.tooling.preview.Preview
import androidx.compose.ui.unit.dp
import androidx.lifecycle.Lifecycle
import androidx.lifecycle.LifecycleEventObserver
import androidx.lifecycle.compose.LocalLifecycleOwner
import com.ensydo.nativeapp.CardAssignee
import com.ensydo.nativeapp.DateFact
import com.ensydo.nativeapp.R
import com.ensydo.nativeapp.RowMark
import com.ensydo.nativeapp.TaskRow
import com.ensydo.nativeapp.screens.reminders.sampleReminders
import com.ensydo.nativeapp.screens.search.Ago
import com.ensydo.nativeapp.screens.search.HitMark
import com.ensydo.nativeapp.ui.ListGlyph
import com.ensydo.nativeapp.ui.atLarge
import com.ensydo.nativeapp.ui.lucide.Sofa
import com.ensydo.nativeapp.ui.lucide.MapPin
import com.ensydo.nativeapp.nav.Route
import com.ensydo.nativeapp.screens.ScreenState
import com.ensydo.nativeapp.screens.reminders.MissedReminder
import com.ensydo.nativeapp.screens.reminders.MissedRow
import com.ensydo.nativeapp.screens.reminders.ReminderActions
import com.ensydo.nativeapp.ui.Chrome
import com.ensydo.nativeapp.ui.EmptyState
import com.ensydo.nativeapp.ui.EnsydoTheme
import com.ensydo.nativeapp.ui.Ico
import com.ensydo.nativeapp.ui.LocalColors
import com.ensydo.nativeapp.ui.LucidePaths
import com.ensydo.nativeapp.screens.list.EndsOnly
import com.ensydo.nativeapp.ui.Page
import com.ensydo.nativeapp.ui.PageHead
import com.ensydo.nativeapp.ui.PressBox
import com.ensydo.nativeapp.ui.Txt
import com.ensydo.nativeapp.ui.Type
import com.ensydo.nativeapp.ui.lucide.Bell
import com.ensydo.nativeapp.ui.lucide.CheckCheck
import com.ensydo.nativeapp.ui.lucide.ChevronRight
import com.ensydo.nativeapp.ui.tokens.Radii

/** What For you's taps do, besides the feed's ([FeedActions]) and the missed reminders' ([ReminderActions]). */
class UpdatesActions(
    val feed: FeedActions = FeedActions(),
    val reminders: ReminderActions = ReminderActions(),
    /** Another of the tool's tabs. */
    val onTab: (UpdatesTab) -> Unit = {},
    /** "Show more". */
    val onMore: () -> Unit = {},
    /** All activity: the Activity page. */
    val onActivity: () -> Unit = {},
)

/**
 * Updates › For you, from its view model: the screen's state in, taps out. While it's in view
 * (the app in front, the page not just drawn under a back gesture: [active]) its news counts as
 * seen after a moment, and when it leaves.
 */
@Composable
fun UpdatesScreen(vm: UpdatesViewModel, ui: Chrome, active: Boolean, actions: UpdatesActions) {
    val state by vm.state.collectAsState()
    val owner = LocalLifecycleOwner.current
    if (active) {
        DisposableEffect(vm, owner) {
            val watch = LifecycleEventObserver { _, e ->
                when (e) {
                    Lifecycle.Event.ON_START -> vm.show()
                    Lifecycle.Event.ON_STOP -> vm.hide()
                    else -> Unit
                }
            }
            owner.lifecycle.addObserver(watch)
            onDispose {
                owner.lifecycle.removeObserver(watch)
                vm.hide()
            }
        }
    }
    UpdatesContent(state, ui, rememberLazyListState(), actions)
}

/**
 * Updates › For you for a state (ForYouView.svelte): stateless, so previews and the screenshot
 * test draw it from a fixed model. The tabs; one line on what's new; the missed reminders that
 * still wait; the feed of what others did in shared lists this week, with "Seen up to here" where
 * the seen cards start (its order never changes with what's been seen); "Show more".
 */
// @feature:updates.for-you
@Composable
fun UpdatesContent(state: ScreenState<UpdatesModel>, ui: Chrome, listState: LazyListState, actions: UpdatesActions) {
    val c = LocalColors.current
    val head = PageHead(stringResource(R.string.tool_updates), LucidePaths.Bell, c.mutedForeground)
    // @feature:views.jump-menu
    Page(head, ui, listState, Modifier.testTag(Route.Updates.tag), more = false, jump = EndsOnly) {
        item(key = "tabs", contentType = "tabs") { UpdatesTabs(UpdatesTab.ForYou, actions.onTab) }
        val model = (state as? ScreenState.Ready)?.model ?: return@Page
        when {
            model.fresh > 0 -> item(key = "summary", contentType = "summary") {
                Txt(
                    pluralStringResource(R.plurals.updates_summary, model.fresh, model.fresh),
                    Type.body,
                    c.foreground,
                    Modifier.padding(horizontal = 16.dp, vertical = 8.dp).testTag("for-you-summary"),
                    maxLines = 3,
                )
            }
            model.nothingNew -> item(key = "summary", contentType = "summary") {
                Txt(
                    stringResource(R.string.updates_nothing_new),
                    Type.body,
                    c.mutedForeground,
                    Modifier.padding(horizontal = 16.dp, vertical = 8.dp).testTag("for-you-nothing-new"),
                    maxLines = 3,
                )
            }
        }
        if (model.missed.isNotEmpty()) {
            item(key = "missed", contentType = "missed") { Missed(model.missed, actions.reminders) }
        }
        feedCards(model.cards, model.seenAt, fresh = true, ui = ui, actions = actions.feed)
        if (model.more) {
            item(key = "more", contentType = "more") {
                PressBox(
                    onClick = actions.onMore,
                    shape = RoundedCornerShape(Radii.radiusMd),
                    modifier = Modifier.padding(horizontal = 8.dp).testTag("history-more"),
                ) {
                    Txt(stringResource(R.string.history_show_more), Type.bodyMedium, c.primaryText, Modifier.padding(horizontal = 8.dp, vertical = 8.dp))
                }
            }
        }
        // (Under others' news, as the web's: the whole of it on the Activity page.)
        if (model.cards.isNotEmpty()) {
            item(key = "all-activity", contentType = "all-activity") {
                PressBox(
                    onClick = actions.onActivity,
                    shape = RoundedCornerShape(Radii.radiusMd),
                    modifier = Modifier.padding(horizontal = 8.dp).testTag("for-you-all-activity"),
                ) {
                    Row(
                        Modifier.padding(horizontal = 8.dp, vertical = 8.dp),
                        horizontalArrangement = Arrangement.spacedBy(4.dp),
                        verticalAlignment = Alignment.CenterVertically,
                    ) {
                        Txt(stringResource(R.string.updates_all_activity), Type.bodyMedium, c.mutedForeground)
                        Ico(LucidePaths.ChevronRight, c.mutedForeground, 16.dp)
                    }
                }
            }
        }
        if (model.empty) {
            item(key = "empty") { EmptyState(stringResource(R.string.updates_empty)) }
        }
    }
}

/** Missed reminders (`reminders-missed`): "Missed reminders · N", All seen while some aren't, the rows. */
// @feature:updates.for-you
@Composable
private fun Missed(missed: List<MissedReminder>, actions: ReminderActions) {
    val c = LocalColors.current
    val unseen = missed.filter { !it.seen }
    Column(Modifier.fillMaxWidth().padding(start = 8.dp, end = 8.dp, top = 8.dp, bottom = 16.dp).testTag("reminders-missed")) {
        Row(Modifier.fillMaxWidth().heightIn(min = 32.dp).padding(start = 8.dp), verticalAlignment = Alignment.CenterVertically) {
            Txt(
                stringResource(R.string.updates_missed_reminders) + " · " + missed.size,
                Type.label,
                c.primaryText,
                Modifier.weight(1f).semantics { heading() },
                maxLines = atLarge(),
            )
            if (unseen.isNotEmpty()) {
                val long = stringResource(R.string.reminders_all_seen_long)
                PressBox(
                    onClick = { actions.onSeen(unseen) },
                    shape = RoundedCornerShape(Radii.radiusMd),
                    modifier = Modifier.semantics { contentDescription = long }.testTag("reminders-all-seen"),
                ) {
                    Row(
                        Modifier.heightIn(min = 32.dp).padding(horizontal = 8.dp),
                        horizontalArrangement = Arrangement.spacedBy(6.dp),
                        verticalAlignment = Alignment.CenterVertically,
                    ) {
                        Ico(LucidePaths.CheckCheck, c.primaryText, 16.dp)
                        Txt(stringResource(R.string.reminders_all_seen), Type.bodyMedium, c.primaryText)
                    }
                }
            }
        }
        for (m in missed) key(m.last.id) { MissedRow(m, actions, explain = true) }
    }
}

@Preview(widthDp = 412, heightDp = 900)
@Preview(widthDp = 412, heightDp = 900, uiMode = Configuration.UI_MODE_NIGHT_YES)
@Composable
private fun UpdatesPreview() {
    EnsydoTheme {
        UpdatesContent(ScreenState.Ready(sampleUpdates), remember { Chrome() }, rememberLazyListState(), UpdatesActions())
    }
}

/** For you with a summary, a missed reminder and a week of others' changes, for previews and the screenshot test. */
internal val sampleUpdates: UpdatesModel by lazy {
    val ana = CardAssignee("u2", "Ana Lima", false, "violet", "AL")
    val ben = CardAssignee("u3", "Ben", false, "teal", "B")
    val today = DateFact("2026-12-15", null, 0, "today")
    val yesterday = DateFact("2026-12-14", null, -1, "yesterday")
    val home = RowMark(ListGlyph.Lucide(LucidePaths.Sofa), "teal", false)
    fun task(id: String, title: String, done: Boolean = false) =
        TaskRow(id, title, done, listId = "l1", listName = "Home", listMark = home)
    fun line(key: String, by: CardAssignee?, fresh: Boolean, says: List<Said>, ago: Ago?, time: String, today: Boolean = true, detail: Detail? = null, quote: String? = null) =
        FeedLine(key, says.first().said, by, fresh, says, detail, false, quote, LineWhen(ago, today, time), says.sumOf { it.count })
    UpdatesModel(
        fresh = 3,
        nothingNew = false,
        missed = sampleReminders.missed.take(1),
        cards = listOf(
            FeedCard(
                "c1", "t1", today, true, task("t1", "Paint the garden fence"), null, null, false,
                listOf(
                    line("e1", ana, true, listOf(Said("commented")), Ago(5, Ago.Unit.Minute), "10:55", quote = "Got the paint, white as we said. Saturday morning?"),
                    line("e2", ana, true, listOf(Said("setDue")), Ago(1, Ago.Unit.Hour), "10:00", detail = Detail.Dates(null, DateFact("2026-12-19", null, 4, "weekday"))),
                ),
                0, 2,
            ),
            FeedCard(
                "c2", "t2", today, false, task("t2", "Book the plumber", done = true), null, null, false,
                listOf(line("e3", ben, true, listOf(Said("completed")), Ago(2, Ago.Unit.Hour), "09:00")),
                0, 1,
            ),
            FeedCard(
                "c3", "t3", yesterday, true, task("t3", "Sort out the attic"), null, null, false,
                listOf(
                    line("e4", ben, false, listOf(Said("renamed"), Said("setTags", count = 2)), null, "18:20", today = false),
                    line("e5", ana, false, listOf(Said("movedTo", list = "", inbox = true)), null, "17:02", today = false),
                    line("e6", ana, false, listOf(Said("created")), null, "16:40", today = false),
                ),
                0, 0,
            ),
            FeedCard(
                "c4", "l2", yesterday, false, null, FeedList("l2", "Trip to Lisbon", HitMark(ListGlyph.Lucide(LucidePaths.MapPin), "sky", false), false), null, true,
                listOf(line("e7", ben, false, listOf(Said("listCreated")), null, "12:30", today = false)),
                0, 0,
            ),
        ),
        seenAt = 2,
        more = false,
        look = listOf("l1"),
        empty = false,
    )
}
