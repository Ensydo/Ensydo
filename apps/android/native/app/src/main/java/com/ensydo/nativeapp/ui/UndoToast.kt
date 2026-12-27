package com.ensydo.nativeapp.ui

import androidx.compose.foundation.gestures.awaitEachGesture
import androidx.compose.foundation.gestures.awaitFirstDown
import androidx.compose.foundation.layout.BoxScope
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.WindowInsets
import androidx.compose.foundation.layout.ime
import androidx.compose.foundation.layout.navigationBarsPadding
import androidx.compose.foundation.layout.padding
import androidx.compose.material3.Snackbar
import androidx.compose.material3.SnackbarDuration
import androidx.compose.material3.SnackbarHost
import androidx.compose.material3.SnackbarHostState
import androidx.compose.material3.SnackbarResult
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.DisposableEffect
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberUpdatedState
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.input.pointer.PointerEventPass
import androidx.compose.ui.input.pointer.pointerInput
import androidx.compose.ui.layout.boundsInRoot
import androidx.compose.ui.layout.onGloballyPositioned
import androidx.compose.ui.platform.LocalAccessibilityManager
import androidx.compose.ui.platform.LocalConfiguration
import androidx.compose.ui.platform.LocalDensity
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.res.pluralStringResource
import androidx.compose.ui.res.stringResource
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.unit.Dp
import androidx.compose.ui.unit.dp
import com.ensydo.nativeapp.R
import com.ensydo.nativeapp.core.UndoToast
import com.ensydo.nativeapp.guide.Guide
import com.ensydo.nativeapp.screens.history.DRAFT_KEPT_CALL
import kotlinx.coroutines.delay
import kotlinx.coroutines.launch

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
        "skipped" -> stringResource(R.string.toast_skipped_next, t.next?.let { currentRowWords().due(it) } ?: stringResource(R.string.toast_soon))
        "trashed" -> if (one) stringResource(R.string.toast_task_trashed) else pluralStringResource(R.plurals.toast_batch_trashed, t.count, t.count)
        "moved" -> {
            val list = placeName(t)
            if (one) stringResource(R.string.toast_moved_to, list) else pluralStringResource(R.plurals.toast_batch_moved, t.count, t.count, list)
        }
        "pinned" -> stringResource(if (t.unpinned) R.string.batch_unpin else R.string.batch_pin)
        "prioritized" -> stringResource(R.string.batch_priority)
        // @feature:onboarding.guide
        "routineMade" -> stringResource(R.string.offer_routine_done)
        "taskMade" -> stringResource(R.string.calendar_event_task_made)
        // @feature:tasks.unsaved-drafts
        "draftMoved" -> stringResource(R.string.drafts_kept_moved, t.name.ifEmpty { stringResource(R.string.untitled) })
        "draftDeleted" -> stringResource(R.string.drafts_kept_deleted, t.name.ifEmpty { stringResource(R.string.untitled) })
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
        // @feature:history.trash
        "taskPurged" -> stringResource(R.string.toast_task_purged)
        "listPurged" -> stringResource(R.string.toast_list_purged)
        "trashEmptied" -> stringResource(R.string.toast_trash_emptied)
        "listLeft" -> stringResource(R.string.share_left)
        "checklistDeleted" -> stringResource(R.string.toast_checklist_deleted)
        "tagRenamed" -> pluralStringResource(R.plurals.toast_tag_renamed, t.count, t.count, t.name)
        "tagRemoved" -> pluralStringResource(R.plurals.toast_tag_removed, t.count, t.count)
        // A list's Export that failed (the core's or the file's), the web's warning.
        "exportFailed" -> stringResource(R.string.export_failed)
        // A task added before the first sync brought (or made) the Inbox.
        "noInboxYet" -> stringResource(R.string.add_no_inbox_yet)
        // A new task whose add failed: what was written is kept ([com.ensydo.nativeapp.NotAdded]).
        "notAdded" -> stringResource(R.string.task_not_saved, t.name) + " " + stringResource(R.string.task_not_saved_detail)
        "attachFailed" -> attachFailedWord(t.code)?.let { stringResource(it) }
        "startHidden" -> stringResource(R.string.start_hidden)
        // English only, as Developer is.
        "devShown" -> "Developer is on: it's the last row in Settings"
        "devHidden" -> "Developer is hidden"
        "startDone" -> stringResource(R.string.start_all_done)
        "startLater" -> stringResource(R.string.start_backup_later_toast)
        // @feature:onboarding.guide
        "guideDone" -> stringResource(R.string.guide_done)
        GUIDE_DONE_AWAY -> stringResource(R.string.guide_done_away)
        "guideSkipped" -> stringResource(R.string.guide_skipped)
        "calendarRemoved" -> stringResource(R.string.calendars_removed)
        // @feature:views.url-links
        "linkCopied" -> stringResource(R.string.link_copied)
        "linkUnknown" -> stringResource(R.string.link_no_access)
        // @feature:account.app-handoff
        "signedInAs" -> stringResource(R.string.login_browser_signed_in, t.name)
        // @feature:account.login-two-step
        "backupLeft" -> pluralStringResource(R.plurals.two_step_backup_left, t.count, t.count)
        "handoffExpired" -> stringResource(R.string.login_browser_expired)
        // @feature:onboarding.usage-stats-offer
        "usageThanks" -> stringResource(R.string.usage_offer_thanks)
        "usageClosed" -> stringResource(R.string.usage_offer_closed)
        // @feature:areas.page
        "dragDisabled" -> stringResource(R.string.drag_disabled, stringResource(R.string.drag_reason_sublist, t.name.ifEmpty { stringResource(R.string.untitled) }))
        // @feature:onboarding.tour
        "tourEnded" -> stringResource(R.string.toast_showcase_removed)
        // @feature:views.saved-filters
        "filterDeleted" -> stringResource(R.string.toast_filter_deleted, t.name.ifEmpty { stringResource(R.string.untitled) })
        "listTrashed" -> stringResource(
            if (t.inside) R.string.toast_list_trashed_inside else R.string.toast_list_trashed,
            t.name.ifEmpty { stringResource(R.string.untitled) },
        )
        "sectionDeleted" -> stringResource(R.string.toast_section_deleted)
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
        "pictureEdited" -> stringResource(R.string.picture_edited)
        // @feature:attachments.drawing
        "drawingSaved" -> stringResource(R.string.drawing_saved)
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

/** Where a move ([t]) went, as its toast names it: the section within its list, else the list. */
@Composable
private fun placeName(t: UndoToast): String = when {
    t.within != null -> t.within.name?.ifEmpty { stringResource(R.string.untitled) } ?: stringResource(R.string.no_section)
    t.inbox -> stringResource(R.string.list_inbox)
    t.list.isEmpty() -> stringResource(R.string.toast_another_list)
    else -> t.list
}

/**
 * The toast of the last bulk action, with its Undo, for the web's undo time ([UNDO_MS], longer when
 * the accessibility settings ask for it): stock Material 3 (`SnackbarHost`, styled by
 * [EnsydoMaterial]), [bottom] above the box's bottom. A new toast takes the place of the one
 * before; [onGone] when it times out. Its time waits while it can't be seen ([covered]: a sheet
 * over it, or the keyboard) and while a finger is on it, as the web's. A task moved somewhere
 * else than the page on screen ([elsewhere]) has Show too, which opens it there ([onShow], the
 * web's `follow`), as has one an event made; a subtask that's in another section than its parent
 * now has Make it a task ([onMakeTask]) in its place. A new draft's note has only Show
 * ([DRAFT_KEPT_CALL]), which opens it in History › Drafts.
 */
// @feature:tasks.undo
@Composable
fun BoxScope.UndoHost(
    toast: UndoToast?,
    bottom: Dp,
    onUndo: (UndoToast) -> Unit,
    onGone: (UndoToast) -> Unit,
    onShow: (UndoToast) -> Unit = {},
    elsewhere: (UndoToast) -> Boolean = { true },
    covered: () -> Boolean = { false },
    onMakeTask: (UndoToast) -> Unit = {},
    /** Shown over the toast, or in its place while there is none. */
    above: @Composable () -> Unit = {},
) {
    val host = remember { SnackbarHostState() }
    val text = toast?.let { undoText(it) }
    val action = stringResource(R.string.action_undo)
    val showLabel = stringResource(R.string.calendar_event_task_show)
    val openLabel = stringResource(R.string.guide_done_go)
    val undo by rememberUpdatedState(onUndo)
    val show by rememberUpdatedState(onShow)
    val gone by rememberUpdatedState(onGone)
    val hidden by rememberUpdatedState(covered)
    val touched = remember { mutableStateOf(false) }
    val keyboard = WindowInsets.ime
    val density = LocalDensity.current
    val patience = LocalAccessibilityManager.current
    LaunchedEffect(toast) {
        val t = toast ?: return@LaunchedEffect
        if (text == null) return@LaunchedEffect gone(t)
        touched.value = false
        // A note offers no Undo and stays for less.
        val ms = if (t.note) NOTE_MS else UNDO_MS
        val time = patience?.calculateRecommendedTimeoutMillis(ms, containsIcons = false, containsText = true, containsControls = !t.note) ?: ms
        val timer = launch {
            passed(time) { touched.value || hidden() || keyboard.getBottom(density) > 0 }
            host.currentSnackbarData?.dismiss()
        }
        val shows = t.call == DRAFT_KEPT_CALL || t.kind == GUIDE_DONE_AWAY
        val result = host.showSnackbar(text, if (t.kind == GUIDE_DONE_AWAY) openLabel else if (shows) showLabel else action.takeUnless { t.note }, duration = SnackbarDuration.Indefinite)
        timer.cancel()
        when {
            result != SnackbarResult.ActionPerformed -> gone(t)
            shows -> {
                gone(t)
                show(t)
            }
            else -> undo(t)
        }
    }
    Column(
        Modifier
            .align(Alignment.BottomCenter)
            .navigationBarsPadding()
            .padding(start = 16.dp, end = 16.dp, bottom = bottom),
        horizontalAlignment = Alignment.CenterHorizontally,
    ) { above(); SnackbarHost(
        host,
        Modifier
            .pointerInput(Unit) {
                awaitEachGesture {
                    awaitFirstDown(requireUnconsumed = false, pass = PointerEventPass.Initial)
                    touched.value = true
                    try {
                        do { val e = awaitPointerEvent(PointerEventPass.Final) } while (e.changes.any { it.pressed })
                    } finally {
                        touched.value = false
                    }
                }
            }
            .testTag("undo-toast"),
    ) { data ->
        // (Its own: the toast is gone while it still fades.)
        val t = remember(data) { toast }
        val apart = t?.within?.apart == true
        // The guide's bubble keeps clear of it.
        DisposableEffect(Unit) { onDispose { Guide.toast = null } }
        // @feature:calendar.events
        val shows = t != null && !apart && t.task.isNotEmpty() && (t.kind == "taskMade" || t.to.isNotEmpty()) && elsewhere(t)
        Snackbar(
            modifier = if (Guide.running) Modifier.onGloballyPositioned { Guide.toast = it.boundsInRoot() } else Modifier,
            // Two buttons beside the words leave them no room when one is this long.
            actionOnNewLine = apart,
            action = data.visuals.actionLabel?.let { label ->
                {
                    Row {
                        if (shows) {
                            val into = stringResource(R.string.undo_show_in, placeName(t))
                            ToastButton(
                                {
                                    onShow(t)
                                    // (A move's Undo stays offered there.)
                                    if (t.kind == "taskMade") data.dismiss()
                                },
                                Modifier.testTag("undo-toast-show").then(if (t.kind == "moved") Modifier.semantics { contentDescription = into } else Modifier),
                            ) { Text(stringResource(R.string.calendar_event_task_show)) }
                        }
                        if (apart) {
                            // Its own toast takes this one's place.
                            ToastButton({ onMakeTask(t) }, Modifier.testTag("undo-toast-make-task")) { Text(stringResource(R.string.undo_make_task)) }
                        }
                        ToastButton(data::performAction, Modifier.testTag(if (t?.call == DRAFT_KEPT_CALL || t?.kind == GUIDE_DONE_AWAY) "undo-toast-show" else "undo-toast-undo")) { Text(label) }
                    }
                }
            },
        ) { Text(data.visuals.message) }
    } }
}

/** Returns once [ms] have gone by, not counting the time while [held]. */
private suspend fun passed(ms: Long, held: () -> Boolean) {
    var left = ms
    while (left > 0) {
        val step = minOf(left, 100L)
        delay(step)
        if (!held()) left -= step
    }
}

/** The guide's toasts ([UndoToast.call]): a skipped one's Undo goes on with it. */
const val GUIDE_CALL = "guide"

/** The guide done away from the Inbox and Today: Open goes to the Inbox, where Get started is. */
const val GUIDE_DONE_AWAY = "guideDoneAway"

/** How long a toast with an Undo stays (feedback.svelte.ts `UNDO_MS`). */
const val UNDO_MS = 6000L

/** How long a note stays, a toast without an Undo (feedback.svelte.ts `NOTE_MS`). */
const val NOTE_MS = 2500L
