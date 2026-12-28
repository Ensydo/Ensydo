package com.ensydo.nativeapp.ui

import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.relocation.BringIntoViewRequester
import androidx.compose.foundation.relocation.bringIntoViewRequester
import androidx.compose.foundation.text.BasicTextField
import androidx.compose.foundation.text.KeyboardActions
import androidx.compose.foundation.text.KeyboardOptions
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.MutableState
import androidx.compose.runtime.SideEffect
import androidx.compose.runtime.Stable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.runtime.setValue
import androidx.compose.runtime.snapshotFlow
import androidx.compose.runtime.staticCompositionLocalOf
import androidx.compose.runtime.withFrameNanos
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.focus.FocusRequester
import androidx.compose.ui.focus.focusRequester
import androidx.compose.ui.focus.onFocusChanged
import androidx.compose.ui.graphics.SolidColor
import androidx.compose.ui.platform.LocalSoftwareKeyboardController
import androidx.compose.ui.platform.LocalWindowInfo
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.res.stringResource
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.input.ImeAction
import androidx.compose.ui.unit.dp
import androidx.lifecycle.compose.LocalLifecycleOwner
import com.ensydo.nativeapp.CardLines
import com.ensydo.nativeapp.R
import com.ensydo.nativeapp.TaskRow
import com.ensydo.nativeapp.tips.Tips
import com.ensydo.nativeapp.tips.tipAnchor
import com.ensydo.nativeapp.ui.lucide.ListTree
import com.ensydo.nativeapp.ui.lucide.Plus
import kotlinx.coroutines.flow.first
import kotlinx.coroutines.withTimeoutOrNull
import org.json.JSONObject

/**
 * "Add a subtask" on task [taskId]'s card (the web's TaskDetailContent.svelte field and
 * `startSubtask`): the field under its subtasks, which the ⋯ sheet's Subtask also opens on a task
 * without any. What's typed goes to the core's `add` `subtask` event ([send]); the core reads it,
 * places it after the open subtasks and writes it.
 */
@Stable
class SubtaskAdd(val taskId: String, open: MutableState<Boolean> = mutableStateOf(false), private val send: (parent: String, text: String) -> Unit) {
    /** Shown though the task has no subtasks yet (the web's `addingSubtask`). */
    var open by open

    /** The field is to take the focus once it's on screen (the ⋯ sheet's Subtask). */
    var focus by mutableStateOf(false)

    /** The ⋯ sheet's Subtask: the field shows and takes the focus, so the keyboard opens on it. */
    fun start() {
        open = true
        focus = true
    }

    /** Sends what's typed, unless it's blank. */
    fun add(text: String) {
        if (text.isNotBlank()) send(taskId, text)
    }
}

/** Where a card's subtasks are sent (`AppViewModel.addSubtask`); none: no card offers adding one. */
val LocalAddSubtask = staticCompositionLocalOf<((parent: String, text: String) -> Unit)?> { null }

/** Where a suggested step that's kept is sent (`AppViewModel.keepStep`), as it was shown. */
val LocalKeepStep = staticCompositionLocalOf<((parent: String, step: String) -> Unit)?> { null }

/** The card's [SubtaskAdd] for [task], sending through [send]: none on a new task's card or a note's (the web's `!note`), so ⋯ offers no Subtask there. */
@Composable
fun rememberSubtaskAdd(task: TaskRow?, send: ((parent: String, text: String) -> Unit)?): SubtaskAdd? {
    val id = task?.takeIf { it.kind != "note" }?.id ?: return null
    if (send == null) return null
    // The card's: its task moved to another list has another id.
    val open = rememberSaveable { mutableStateOf(false) }
    // A line typed before the app was ended ([rememberAddLine]) shows again.
    val lines = LocalCardLines.current
    LaunchedEffect(lines, id) {
        lines?.value?.first { CardLines.key(CardLines.SUBTASK, id) in it } ?: return@LaunchedEffect
        open.value = true
    }
    return remember(id) { SubtaskAdd(id, open, send) }
}

/**
 * The core's `add` `subtask` event for [text] typed under task [parent] at [now] (ms); [asWritten]:
 * it's the title word for word, nothing is read from it.
 */
fun subtaskEvent(parent: String, text: String, now: Long, asWritten: Boolean = false): JSONObject =
    JSONObject().put("feature", "add").put("event", "subtask").put("now", now).put("parent", parent).put("text", text)
        .apply { if (asWritten) put("asWritten", true) }

/** The ⋯ sheet's Subtask (the web's TaskMenuBody `menu-subtask` tile): the card stays open on the field. */
@Composable
fun subtaskMenuEntry(add: SubtaskAdd): CardMenuEntry =
    CardMenuEntry("subtask", stringResource(R.string.tile_subtask), LucidePaths.ListTree) { add.start() }

/**
 * The field at the end of the subtasks' surface: a + and "Add a subtask". Enter adds what's typed
 * and keeps the field, empty, for the next one, so several go in a row; leaving the field adds it
 * too (the web's blur), and closes it when nothing's left and the task still has no subtasks.
 * While it's written in it stays in sight as the rows above it ([subtasks] of them) grow.
 */
// @feature:tasks.subtasks
@Composable
internal fun SubtaskAddField(add: SubtaskAdd, subtasks: Int) {
    val c = LocalColors.current
    val label = stringResource(R.string.add_subtask)
    /** Sends what's typed and empties the field; what it sent. */
    fun addTyped(line: AddLine): String {
        val text = line.take()
        add.add(text)
        return text
    }
    val line = rememberAddLine(CardLines.SUBTASK) { addTyped(it) }
    val owner = LocalLifecycleOwner.current
    SideEffect { line.drawn() }
    var focused by remember { mutableStateOf(false) }
    val requester = remember { FocusRequester() }
    val keyboard = LocalSoftwareKeyboardController.current
    val window = LocalWindowInfo.current
    LaunchedEffect(add.focus) {
        if (!add.focus) return@LaunchedEffect
        // Once the ⋯ sheet's window has given the focus back, so the keyboard opens on the field.
        withTimeoutOrNull(1_000) { snapshotFlow { window.isWindowFocused }.first { it } }
        runCatching { requester.requestFocus() }
        keyboard?.show()
        add.focus = false
        // The first one ever: what a subtask is, once.
        // @feature:onboarding.tips
        Tips.explain(Tips.EXPLAIN_SUBTASK, add.taskId)
    }
    // The added row pushes the field down, in a tall card with the keyboard up under its chips.
    val sight = remember { BringIntoViewRequester() }
    LaunchedEffect(subtasks) {
        if (!focused) return@LaunchedEffect
        // Once the new row has its place.
        withFrameNanos {}
        sight.bringIntoView()
    }
    AfterWindowChange { if (focused) sight.bringIntoView() }
    // As far in as the rows' titles: the + in the boxes' place (SubtaskRow's 26), 36 high as the checklist's add field.
    Row(Modifier.bringIntoViewRequester(sight).fillMaxWidth().tipAnchor(Tips.SUBTASK).heightIn(min = 36.dp).padding(horizontal = 4.dp), verticalAlignment = Alignment.CenterVertically) {
        Box(Modifier.size(width = 26.dp, height = 36.dp), contentAlignment = Alignment.CenterStart) {
            Ico(LucidePaths.Plus, c.primaryText, 16.dp)
        }
        BasicTextField(
            value = line.text,
            onValueChange = line::typed,
            textStyle = Type.body.copy(color = c.foreground),
            cursorBrush = SolidColor(c.primary),
            // Enter adds it and the field stays, empty, for the next one.
            keyboardOptions = KeyboardOptions(imeAction = ImeAction.Next),
            keyboardActions = KeyboardActions(onNext = { addTyped(line) }),
            modifier = Modifier
                .weight(1f)
                .padding(vertical = 8.dp)
                .focusRequester(requester)
                .onFocusChanged {
                    // Left: what's typed is added; left empty on a task without subtasks, the field
                    // closes (with something sent it stays, as the new subtask's section comes).
                    if (focused && !it.isFocused && owner.blurAdds() && addTyped(line).isBlank() && subtasks == 0) add.open = false
                    focused = it.isFocused
                }
                .onEnterKey { addTyped(line) }
                .tabLeaves()
                .testTag("subtask-add")
                .semantics { contentDescription = label },
            decorationBox = { inner ->
                Box {
                    if (line.text.isEmpty()) Txt(label, Type.body, c.mutedForeground)
                    inner()
                }
            },
        )
    }
}
