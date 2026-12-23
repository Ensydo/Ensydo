package com.ensydo.nativeapp.ui

import androidx.compose.foundation.layout.BoxScope
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.navigationBarsPadding
import androidx.compose.foundation.layout.padding
import androidx.compose.material3.Snackbar
import androidx.compose.material3.SnackbarDuration
import androidx.compose.material3.SnackbarHost
import androidx.compose.material3.SnackbarHostState
import androidx.compose.material3.SnackbarResult
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberUpdatedState
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.LocalConfiguration
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.res.pluralStringResource
import androidx.compose.ui.res.stringResource
import androidx.compose.ui.unit.Dp
import androidx.compose.ui.unit.dp
import com.ensydo.nativeapp.R
import com.ensydo.nativeapp.core.UndoToast
import kotlinx.coroutines.withTimeoutOrNull

/** What [t] says, as the web's toasts word it (`actions.svelte.ts`, `batch.svelte.ts`). */
@Composable
fun undoText(t: UndoToast): String? {
    val one = t.count == 1
    return when (t.kind) {
        "done" -> when {
            !t.movedOn && one -> stringResource(R.string.toast_done)
            !t.movedOn -> pluralStringResource(R.plurals.toast_batch_done, t.count, t.count)
            else -> stringResource(R.string.toast_done_next, t.next?.let { currentRowWords().due(it) } ?: stringResource(R.string.toast_soon))
        }
        "wontDo" -> when {
            !t.movedOn && one -> stringResource(R.string.toast_wontdo)
            !t.movedOn -> pluralStringResource(R.plurals.toast_batch_wontdo, t.count, t.count)
            else -> stringResource(R.string.toast_wontdo_next, t.next?.let { currentRowWords().due(it) } ?: stringResource(R.string.toast_soon))
        }
        "trashed" -> if (one) stringResource(R.string.toast_task_trashed) else pluralStringResource(R.plurals.toast_batch_trashed, t.count, t.count)
        "moved" -> {
            val list = when {
                t.inbox -> stringResource(R.string.list_inbox)
                t.list.isEmpty() -> stringResource(R.string.toast_another_list)
                else -> t.list
            }
            if (one) stringResource(R.string.toast_moved_to, list) else pluralStringResource(R.plurals.toast_batch_moved, t.count, t.count, list)
        }
        "pinned" -> stringResource(if (t.unpinned) R.string.batch_unpin else R.string.batch_pin)
        "prioritized" -> stringResource(R.string.batch_priority)
        "taskMade" -> stringResource(R.string.calendar_event_task_made)
        // Files left behind: one toast on a phone, so the web's separate warning takes the
        // place of its "Task duplicated" (the Undo stays).
        "duplicated" -> when {
            t.filesLeft -> stringResource(R.string.duplicate_files_left)
            one -> stringResource(R.string.toast_task_duplicated)
            else -> pluralStringResource(R.plurals.toast_batch_duplicated, t.count, t.count)
        }
        "kinded" -> pluralStringResource(
            if (t.into == "note") R.plurals.toast_batch_to_notes else R.plurals.toast_batch_to_tasks,
            t.count,
            t.count,
        )
        "listArchived" -> stringResource(
            if (t.archived) R.string.toast_list_archived else R.string.toast_list_unarchived,
            t.name.ifEmpty { stringResource(R.string.untitled) },
        )
        // @feature:tasks.reschedule
        "rescheduled" -> pluralStringResource(R.plurals.toast_rescheduled, t.count, t.count, t.day?.let { currentRowWords().due(it) }.orEmpty())
        "unnested" -> if (one) {
            stringResource(R.string.toast_unnested, t.under.ifEmpty { stringResource(R.string.untitled) })
        } else {
            pluralStringResource(R.plurals.toast_batch_unnested, t.count, t.count)
        }
        "commentDeleted" -> stringResource(R.string.toast_comment_deleted)
        "checklistDeleted" -> stringResource(R.string.toast_checklist_deleted)
        "tagRenamed" -> pluralStringResource(R.plurals.toast_tag_renamed, t.count, t.count, t.name)
        "tagRemoved" -> pluralStringResource(R.plurals.toast_tag_removed, t.count, t.count)
        // A list's Export that failed (the core's or the file's), the web's warning.
        "exportFailed" -> stringResource(R.string.export_failed)
        "startHidden" -> stringResource(R.string.start_hidden)
        // English only, as Developer is.
        "devShown" -> "Developer is on: it's the last row in Settings"
        "devHidden" -> "Developer is hidden"
        "startDone" -> stringResource(R.string.start_all_done)
        "calendarRemoved" -> stringResource(R.string.calendars_removed)
        // @feature:views.url-links
        "linkCopied" -> stringResource(R.string.link_copied)
        "linkUnknown" -> stringResource(R.string.link_no_access)
        // @feature:areas.page
        "dragDisabled" -> stringResource(R.string.drag_disabled, stringResource(R.string.drag_reason_sublist, t.name.ifEmpty { stringResource(R.string.untitled) }))
        // @feature:views.saved-filters
        "filterDeleted" -> stringResource(R.string.toast_filter_deleted, t.name.ifEmpty { stringResource(R.string.untitled) })
        "listTrashed" -> stringResource(
            if (t.inside) R.string.toast_list_trashed_inside else R.string.toast_list_trashed,
            t.name.ifEmpty { stringResource(R.string.untitled) },
        )
        // How many open tasks came along; a second line for what stayed in the original (`list_duplicated_left`).
        "listDuplicated" -> {
            val copied = pluralStringResource(R.plurals.toast_list_duplicated, t.count, t.count)
            val left = t.left.mapNotNull {
                when (it) {
                    "done" -> stringResource(R.string.list_left_done)
                    "comments" -> stringResource(R.string.list_left_comments)
                    "files" -> stringResource(R.string.list_left_files)
                    "assignees" -> stringResource(R.string.list_left_assignees)
                    else -> null
                }
            }
            if (left.isEmpty()) {
                copied
            } else {
                val locale = LocalConfiguration.current.locales[0]
                val items = android.icu.text.ListFormatter.getInstance(locale).format(left).replaceFirstChar { it.titlecase(locale) }
                copied + "\n" + stringResource(R.string.list_duplicated_left, items)
            }
        }
        // @feature:settings.templates
        "templateSaved" -> stringResource(R.string.toast_template_saved, t.name.ifEmpty { stringResource(R.string.untitled) })
        "templateDeleted" -> stringResource(R.string.toast_template_deleted, t.name.ifEmpty { stringResource(R.string.untitled) })
        "dated" -> stringResource(R.string.batch_date)
        // A drop in a sorted list that took its neighbour's date or priority.
        "droppedDay" -> t.day?.let { stringResource(R.string.drop_day, currentRowWords().due(it)) } ?: stringResource(R.string.drop_no_date)
        "droppedPriority" -> stringResource(R.string.drop_priority, priorityName(t.level))
        // @feature:attachments.remove
        "attachmentRemoved" -> stringResource(R.string.attachment_removed)
        // A drop on Today: into or out of This Evening, and on today (the web's labels, joined).
        "droppedToday" -> listOfNotNull(
            when (t.evening) {
                true -> stringResource(R.string.drop_evening)
                false -> stringResource(R.string.drop_not_evening)
                null -> null
            },
            t.day?.let { stringResource(R.string.drop_day, currentRowWords().due(it)) },
        ).joinToString(" · ")
        // A drop in a smart view's board's column: what changed (the web's labels, joined).
        // @feature:views.smart-board
        "droppedColumn" -> listOfNotNull(
            when (t.evening) {
                true -> stringResource(R.string.drop_evening)
                false -> stringResource(R.string.drop_not_evening)
                null -> null
            },
            t.day?.let { stringResource(R.string.drop_day, currentRowWords().due(it)) },
            if (t.noDate) stringResource(R.string.drop_no_date) else null,
            if (t.leveled) stringResource(R.string.drop_priority, priorityName(t.level)) else null,
            t.tag.takeIf { it.isNotEmpty() }?.let { stringResource(R.string.drop_tag, it) },
            t.untag.takeIf { it.isNotEmpty() }?.let { stringResource(R.string.drop_untag, it) },
        ).joinToString(" · ")
        // A toast this version doesn't know (a newer core's): none, rather than wrong words.
        else -> null
    }
}

/**
 * The toast of the last bulk action, with its Undo, for the web's undo time ([UNDO_MS]): stock
 * Material 3 (`SnackbarHost`, styled by [EnsydoMaterial]), [bottom] above the box's bottom. A new
 * toast takes the place of the one before; [onGone] when it times out. A task an event made has
 * Show too, which opens it ([onShow], the web's `to`).
 */
// @feature:tasks.undo
@Composable
fun BoxScope.UndoHost(
    toast: UndoToast?,
    bottom: Dp,
    onUndo: (UndoToast) -> Unit,
    onGone: (UndoToast) -> Unit,
    onShow: (UndoToast) -> Unit = {},
) {
    val host = remember { SnackbarHostState() }
    val text = toast?.let { undoText(it) }
    val action = stringResource(R.string.action_undo)
    val undo by rememberUpdatedState(onUndo)
    val gone by rememberUpdatedState(onGone)
    val show by rememberUpdatedState(onShow)
    val showLabel = stringResource(R.string.calendar_event_task_show)
    LaunchedEffect(toast) {
        val t = toast ?: return@LaunchedEffect
        if (text == null) return@LaunchedEffect gone(t)
        // A note offers no Undo and stays for less.
        val result = withTimeoutOrNull(if (t.note) NOTE_MS else UNDO_MS) {
            host.showSnackbar(text, action.takeUnless { t.note }, duration = SnackbarDuration.Indefinite)
        }
        if (result == SnackbarResult.ActionPerformed) undo(t) else gone(t)
    }
    SnackbarHost(
        host,
        Modifier
            .align(Alignment.BottomCenter)
            .navigationBarsPadding()
            .padding(start = 16.dp, end = 16.dp, bottom = bottom)
            .testTag("undo-toast"),
    ) { data ->
        // @feature:calendar.events
        val made = toast?.takeIf { it.kind == "taskMade" && it.task.isNotEmpty() }
        Snackbar(
            action = data.visuals.actionLabel?.let { label ->
                {
                    Row {
                        if (made != null) {
                            ToastButton(
                                {
                                    show(made)
                                    data.dismiss()
                                },
                                Modifier.testTag("undo-toast-show"),
                            ) { Text(showLabel) }
                        }
                        ToastButton(data::performAction, Modifier.testTag("undo-toast-undo")) { Text(label) }
                    }
                }
            },
        ) { Text(data.visuals.message) }
    }
}

/** How long a toast with an Undo stays (feedback.svelte.ts `UNDO_MS`). */
const val UNDO_MS = 6000L

/** How long a note stays, a toast without an Undo (feedback.svelte.ts `NOTE_MS`). */
const val NOTE_MS = 2500L
