package com.ensydo.nativeapp.ui

import android.content.Context
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.setValue
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.res.stringResource
import com.ensydo.nativeapp.AppViewModel
import com.ensydo.nativeapp.R
import com.ensydo.nativeapp.TaskCalendarModel
import com.ensydo.nativeapp.TaskRow
import com.ensydo.nativeapp.core.ScreenSource
import com.ensydo.nativeapp.screens.CardModel
import com.ensydo.nativeapp.screens.history.ActivityModel
import com.ensydo.nativeapp.screens.history.taskActivityKey
import com.ensydo.nativeapp.screens.rememberCoreScreen
import com.ensydo.nativeapp.ui.lucide.Bell
import com.ensydo.nativeapp.ui.lucide.BellOff
import com.ensydo.nativeapp.ui.lucide.CalendarPlus
import com.ensydo.nativeapp.ui.lucide.History
import com.ensydo.nativeapp.ui.lucide.Quote
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.launch
import kotlinx.coroutines.withContext
import org.json.JSONObject

/** What the entries of [cardActionEntries] do: the app's writes and notes ([of] the app's view model). */
class CardActionCalls(
    /** The core's `task_calendar` for a reader's input (off the main thread); null without a date or a core. */
    val calendar: (input: String) -> String? = { null },
    /** Hands the event to a calendar app ([CardCalendar.add]). */
    val addToCalendar: suspend (Context, TaskCalendarModel) -> Unit = CardCalendar::add,
    /** Follows task `id` (`on`) or stops: the core's `comments` `follow`. */
    val follow: (id: String, on: Boolean) -> Unit = { _, _ -> },
    /** The core's screens, for a task's own Activity and what links to it; null: no entry for either. */
    val screens: ScreenSource? = null,
) {
    companion object {
        fun of(vm: AppViewModel) = CardActionCalls(
            calendar = vm.screens::taskCalendar,
            screens = vm.screens,
            follow = { id, on ->
                val at = System.currentTimeMillis()
                vm.screens.send { JSONObject().put("feature", "comments").put("event", "follow").put("now", at).put("taskId", id).put("on", on) }
            },
        )
    }
}

/** [cardActionEntries] with the app's own calls. */
@Composable
fun cardActionEntries(vm: AppViewModel, task: TaskRow?, card: CardModel?, canFollow: Boolean, counting: Boolean = false): List<CardMenuEntry> =
    cardActionEntries(task, card, remember(vm) { CardActionCalls.of(vm) }, canFollow, counting)

/**
 * The task card's ⋯ entries for what a task does beyond its own fields (the web's TaskMenuBody's
 * More: Add to calendar, Follow, Activity, Mentioned in), given to the card as its `moreEntries` after Copy
 * link (links/CopyLink.kt). None for a new task, or before the core's task card is there.
 */
@Composable
fun cardActionEntries(
    task: TaskRow?,
    card: CardModel?,
    calls: CardActionCalls,
    /** Its list is shared: Follow is offered (the core's members screen's `canFollow`). */
    canFollow: Boolean = false,
    /**
     * The card's ⋯ shows: Activity says how many events the task has, as the web's "Activity (n)".
     * Counted only then: the core walks every event for it.
     */
    counting: Boolean = false,
): List<CardMenuEntry> {
    val context = LocalContext.current
    val scope = rememberCoroutineScope()
    // @feature:tasks.activity
    // A page of the card's ⋯, or a sheet of its own from the band's button.
    var activity by remember(task?.id) { mutableStateOf(false) }
    val activityPage = remember(calls, task?.id) { calls.screens?.let { s -> task?.let { activityPage(s, it.id) } } }
    if (activityPage != null) PageSheet(activity, { activity = false }, half = true, body = activityPage)
    val counted = calls.screens?.let { s ->
        rememberCoreScreen(s, task?.id?.takeIf { counting }?.let { taskActivityKey(it, 0) }, "activity", ActivityModel::parse).value?.total
    }
    // @feature:tasks.mentioned-in
    val mentionsPage = remember(calls, task?.id) { calls.screens?.let { s -> task?.let { mentionsPage(s, it.id) } } }
    val mentions = calls.screens?.let { s ->
        rememberCoreScreen(s, task?.id?.takeIf { counting }?.let(MentionsModel::key), "mentions", MentionsModel::parse).value?.tasks?.size
    } ?: 0
    if (task == null || card == null) return emptyList()
    val addToCalendar = stringResource(R.string.task_add_to_calendar)
    val follow = stringResource(if (card?.following == true) R.string.unfollow_task else R.string.follow_task)
    val mentioned = stringResource(R.string.mentioned_in_count, mentions)
    val history = if (counted != null && counted > 0) stringResource(R.string.history_task_toggle, counted) else stringResource(R.string.history_tab)
    return buildList {
        // @feature:tasks.add-to-calendar
        if (card.dates?.start != null) {
            add(
                CardMenuEntry("add-to-calendar", addToCalendar, LucidePaths.CalendarPlus) {
                    // The tap only takes the time: the reader's input is built off the main thread.
                    val now = System.currentTimeMillis()
                    val id = task.id
                    scope.launch {
                        val event = withContext(Dispatchers.Default) {
                            calls.calendar(TaskCalendarModel.input(id, now))?.let(TaskCalendarModel::parse)
                        }
                        if (event != null) calls.addToCalendar(context, event)
                    }
                },
            )
        }
        // @feature:tasks.follow
        if (canFollow) {
            val on = card.following
            add(CardMenuEntry("follow", follow, if (on) LucidePaths.BellOff else LucidePaths.Bell, stays = true) { calls.follow(task.id, !on) })
        }
        // (Unlike the web it stays at 0: the count comes a frame after ⋯ opens, and a row leaving
        // the open sheet would move the ones under the finger.)
        if (activityPage != null) add(CardMenuEntry("activity", history, LucidePaths.History, page = activityPage) { activity = true })
        // @feature:tasks.mentioned-in
        // (Only when something links to it, and last: coming a frame late it moves no other row.)
        if (mentionsPage != null && mentions > 0) add(CardMenuEntry("mentions", mentioned, LucidePaths.Quote, page = mentionsPage, late = true) {})
    }
}
