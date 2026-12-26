package com.ensydo.nativeapp.ui

import androidx.activity.compose.BackHandler
import androidx.compose.foundation.background
import androidx.compose.foundation.focusable
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.safeDrawingPadding
import androidx.compose.foundation.layout.widthIn
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.verticalScroll
import androidx.compose.material3.AlertDialog
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.Immutable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.ExperimentalComposeUiApi
import androidx.compose.ui.Modifier
import androidx.compose.ui.input.pointer.PointerEventPass
import androidx.compose.ui.input.pointer.pointerInput
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.res.pluralStringResource
import androidx.compose.ui.res.stringResource
import androidx.compose.ui.semantics.heading
import androidx.compose.ui.semantics.paneTitle
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.semantics.testTagsAsResourceId
import androidx.compose.ui.text.input.ImeAction
import androidx.compose.ui.text.input.KeyboardCapitalization
import androidx.compose.ui.text.style.TextAlign
import androidx.compose.ui.tooling.preview.Preview
import androidx.compose.ui.unit.dp
import com.ensydo.nativeapp.R
import com.ensydo.nativeapp.core.LocalCounts
import com.ensydo.nativeapp.core.LocalTasksAsk
import com.ensydo.nativeapp.core.NOT_PULLED
import com.ensydo.nativeapp.core.offlineOnly
import com.ensydo.nativeapp.ui.lucide.Check

/** The question's taps; [onNotNow] also Back's, after an Add that failed only for the network. */
@Immutable
class LocalTasksActions(val onAdd: () -> Unit, val onKeep: () -> Unit, val onDelete: () -> Unit, val onNotNow: () -> Unit = {})

/**
 * Logged in while a profile's tasks wait on this phone (`sync.local-tasks-choice`, the web's
 * LocalTasksScreen): add them to the account, keep using this phone only, or delete them, which
 * waits for the word typed (as deleting the account does). Never decided silently. After an Add
 * that failed ([LocalTasksAsk.retry]) Try again first (some of it may be in the account already);
 * Keep and Delete stay too, unless it only waits for the network ([offlineOnly]): then Not now
 * (and Back) leaves the question, and the app adds them once it's online. Over the app, it takes
 * every tap and Back: nothing under it is used meanwhile.
 */
// @feature:sync.local-tasks-choice
@Composable
fun LocalTasksScreen(ask: LocalTasksAsk, email: String, actions: LocalTasksActions) {
    val c = LocalColors.current
    var deleting by rememberSaveable { mutableStateOf(false) }
    val title = stringResource(R.string.local_tasks_title_phone)
    val offline = ask.retry && ask.error?.let(::offlineOnly) == true
    // Back never reaches the app under it: Not now where it's offered, else nothing.
    BackHandler { if (ask.offline) actions.onNotNow() }
    Box(
        Modifier
            .fillMaxSize()
            .background(c.background)
            // Nothing under it is tapped (its own buttons first: consumed after them).
            .pointerInput(Unit) { awaitPointerEventScope { while (true) awaitPointerEvent(PointerEventPass.Main).changes.forEach { it.consume() } } }
            .safeDrawingPadding()
            .semantics { paneTitle = title }
            .keyFocus()
            .testTag("local-tasks"),
        contentAlignment = Alignment.Center,
    ) {
        Column(
            Modifier.widthIn(max = 420.dp).fillMaxWidth().verticalScroll(rememberScrollState()).padding(horizontal = 16.dp, vertical = 24.dp),
            horizontalAlignment = Alignment.CenterHorizontally,
        ) {
            Txt(title, Type.title, c.foreground, Modifier.fillMaxWidth().semantics { heading() }, maxLines = 3, align = TextAlign.Center)
            Spacer(Modifier.height(8.dp))
            Txt(madeText(ask.counts, email), Type.body, c.mutedForeground, Modifier.fillMaxWidth().testTag("local-tasks-made"), maxLines = 6, align = TextAlign.Center)
            if (ask.partly) {
                Spacer(Modifier.height(8.dp))
                Txt(stringResource(R.string.local_tasks_partly), Type.body, c.mutedForeground, Modifier.fillMaxWidth().testTag("local-tasks-partly"), maxLines = 6, align = TextAlign.Center)
            }
            Spacer(Modifier.height(20.dp))
            Column(Modifier.fillMaxWidth().padding(horizontal = 8.dp).testTag("local-tasks-ticks"), verticalArrangement = Arrangement.spacedBy(8.dp)) {
                for (line in listOf(R.string.local_tasks_inbox, R.string.local_tasks_lists, R.string.local_tasks_unchanged)) {
                    Row(horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                        Ico(LucidePaths.Check, c.mutedForeground, size = 16.dp)
                        Txt(stringResource(line), Type.body, c.foreground, maxLines = 3)
                    }
                }
            }
            ask.error?.let { code ->
                // Offline, or the account still on its way: not an error, so not in red.
                val waits = offlineOnly(code) || code == NOT_PULLED
                Spacer(Modifier.height(12.dp))
                Txt(
                    stringResource(
                        when {
                            offlineOnly(code) -> R.string.local_tasks_offline
                            code == NOT_PULLED -> R.string.local_tasks_not_pulled
                            code == "skipped" -> R.string.local_tasks_skipped
                            else -> R.string.local_tasks_failed
                        },
                    ),
                    Type.xs,
                    if (waits) c.mutedForeground else c.destructive,
                    Modifier.announced().testTag("local-tasks-error"),
                    maxLines = 3,
                )
            }
            Spacer(Modifier.height(24.dp))
            val add = when {
                ask.busy -> R.string.local_tasks_adding
                ask.retry -> R.string.action_try_again
                else -> R.string.local_tasks_add
            }
            PrimaryButton(stringResource(add), "local-tasks-add", enabled = !ask.busy, onClick = actions.onAdd)
            if (offline) {
                // Only the network: the question goes, the tasks go in on their own once online.
                Spacer(Modifier.height(8.dp))
                SecondaryButton(stringResource(R.string.local_tasks_not_now), "local-tasks-not-now", enabled = !ask.busy, lines = 2, onClick = actions.onNotNow)
            } else {
                // An Add that can't go on as it is (not just offline): Keep or Delete, not only Try again.
                Spacer(Modifier.height(8.dp))
                SecondaryButton(stringResource(R.string.local_tasks_keep_phone), "local-tasks-keep", enabled = !ask.busy, lines = 2, onClick = actions.onKeep)
                Spacer(Modifier.height(4.dp))
                TextAction(stringResource(R.string.local_tasks_delete_phone), "local-tasks-delete", enabled = !ask.busy) { deleting = true }
            }
        }
    }
    if (deleting) {
        LocalTasksDeleteDialog(
            onDelete = {
                deleting = false
                actions.onDelete()
            },
            onCancel = { deleting = false },
        )
    }
}

/**
 * Start syncing packs the profile and clears its store (`sync.start`, the web's Preparing…): over
 * everything, taking every tap and Back, until the tasks are kept aside (or the profile stays).
 */
// @feature:sync.start
@Composable
fun LocalMovingScreen() {
    val c = LocalColors.current
    val title = stringResource(R.string.local_moving_title)
    BackHandler {}
    Box(
        Modifier
            .fillMaxSize()
            .background(c.background)
            // Nothing under it is tapped: a change now would be lost with the store.
            .pointerInput(Unit) { awaitPointerEventScope { while (true) awaitPointerEvent(PointerEventPass.Initial).changes.forEach { it.consume() } } }
            .safeDrawingPadding()
            .semantics { paneTitle = title }
            // Nor with a keyboard: it has the focus itself, and Tab doesn't leave it.
            .keyFocus()
            .focusable()
            .testTag("local-moving"),
        contentAlignment = Alignment.Center,
    ) {
        Column(Modifier.widthIn(max = 420.dp).fillMaxWidth().padding(horizontal = 16.dp), horizontalAlignment = Alignment.CenterHorizontally) {
            Txt(title, Type.title, c.foreground, Modifier.fillMaxWidth().semantics { heading() }, maxLines = 3, align = TextAlign.Center)
            Spacer(Modifier.height(8.dp))
            Txt(stringResource(R.string.local_moving_text), Type.body, c.mutedForeground, Modifier.fillMaxWidth(), maxLines = 3, align = TextAlign.Center)
            PageLoading()
        }
    }
}

/** "Delete the tasks made here?", with the word to type (the web's delete dialog, as Delete account's). */
@OptIn(ExperimentalComposeUiApi::class)
@Composable
internal fun LocalTasksDeleteDialog(onDelete: () -> Unit, onCancel: () -> Unit) {
    val c = LocalColors.current
    val word = stringResource(R.string.delete_account_word)
    var typed by rememberSaveable { mutableStateOf("") }
    val typedIt = wordTyped(typed, word)
    AlertDialog(
        onDismissRequest = onCancel,
        // A window of its own: the root's testTagsAsResourceId doesn't reach it.
        modifier = Modifier.semantics { testTagsAsResourceId = true }.testTag("local-tasks-delete-dialog"),
        shape = RoundedCornerShape(EnsydoTokens.radius.card),
        containerColor = c.popover,
        titleContentColor = c.foreground,
        textContentColor = c.mutedForeground,
        title = { Text(stringResource(R.string.local_tasks_delete_title)) },
        text = {
            Column(Modifier.verticalScroll(rememberScrollState()), verticalArrangement = Arrangement.spacedBy(12.dp)) {
                Text(stringResource(R.string.local_tasks_delete_text))
                SheetField(
                    stringResource(R.string.delete_account_type, word),
                    typed,
                    { typed = it },
                    "local-tasks-delete-word",
                    ime = ImeAction.Done,
                    capitals = KeyboardCapitalization.Characters,
                    inset = 0.dp,
                )
            }
        },
        dismissButton = {
            TextButton(onClick = onCancel, modifier = Modifier.testTag("local-tasks-delete-cancel")) {
                Text(stringResource(R.string.action_cancel), color = c.foreground)
            }
        },
        confirmButton = {
            TextButton(onClick = onDelete, enabled = typedIt, modifier = Modifier.testTag("local-tasks-delete-confirm")) {
                Text(stringResource(R.string.local_tasks_delete_action), color = if (typedIt) c.destructive else c.mutedForeground)
            }
        },
    )
}

/**
 * Start syncing with comments typed and not sent (`sync.start`): the bundle doesn't carry them, so
 * it asks first, "N unsent comments will be lost", with Continue and Cancel (as the log-out asks).
 */
// @feature:sync.start
@Composable
internal fun UnsentCommentsDialog(count: Int, onContinue: () -> Unit, onCancel: () -> Unit) {
    val c = LocalColors.current
    AlertDialog(
        onDismissRequest = onCancel,
        // A window of its own: the root's testTagsAsResourceId doesn't reach it.
        modifier = Modifier.semantics { testTagsAsResourceId = true }.testTag("unsent-comments-dialog"),
        shape = RoundedCornerShape(EnsydoTokens.radius.card),
        containerColor = c.popover,
        textContentColor = c.mutedForeground,
        text = { DialogText(pluralStringResource(R.plurals.sync_start_drafts, count, count)) },
        dismissButton = {
            TextButton(onClick = onCancel, modifier = Modifier.testTag("unsent-comments-cancel")) {
                Text(stringResource(R.string.action_cancel), color = c.foreground)
            }
        },
        confirmButton = {
            TextButton(onClick = onContinue, modifier = Modifier.testTag("unsent-comments-continue")) {
                Text(stringResource(R.string.sync_start_drafts_continue), color = c.destructive)
            }
        },
    )
}

/** The word typed, any case, around spaces (the web's `wordTyped`). */
internal fun wordTyped(typed: String, word: String) = typed.trim().uppercase() == word.uppercase()

/** "12 tasks and 2 lists (Groceries, Garden) were made here before you logged in to …" (the web's `madeText`). */
@Composable
private fun madeText(counts: LocalCounts, email: String): String {
    val tasks = if (counts.tasks > 0) pluralStringResource(R.plurals.local_n_tasks, counts.tasks.toInt(), counts.tasks.toInt()) else null
    val n = counts.lists.size
    val lists = if (n > 0) pluralStringResource(R.plurals.local_n_lists, n, n) + " (${counts.lists.joinToString(", ")})" else null
    val what = if (tasks != null && lists != null) stringResource(R.string.local_and, tasks, lists) else tasks ?: lists
    val count = (counts.tasks + n).toInt()
    return if (what == null) stringResource(R.string.local_tasks_made_unknown, email) else pluralStringResource(R.plurals.local_tasks_made, count, what, email)
}

@Preview(widthDp = 412, heightDp = 800)
@Composable
private fun LocalTasksPreview() {
    EnsydoTheme {
        LocalTasksScreen(LocalTasksAsk(LocalCounts(12, listOf("Groceries", "Garden"), 0, 0)), "ada@example.com", LocalTasksActions({}, {}, {}))
    }
}

/** What [com.ensydo.nativeapp.UiState.localMoveError]'s dialog says: the profile stays as it was. */
internal fun localMoveErrorText(code: String): Int = when (code) {
    "moving" -> R.string.local_delete_moving
    "photos" -> R.string.sync_start_photos
    "restoring" -> R.string.sync_start_restoring
    "kept" -> R.string.sync_start_kept
    "broken" -> R.string.local_move_broken
    "back" -> R.string.local_move_back
    else -> R.string.sync_start_failed
}
