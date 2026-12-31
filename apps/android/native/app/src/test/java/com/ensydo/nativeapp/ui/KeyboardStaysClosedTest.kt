package com.ensydo.nativeapp.ui

import android.content.res.Configuration
import android.view.View
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.size
import androidx.compose.runtime.CompositionLocalProvider
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.setValue
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.LocalConfiguration
import androidx.compose.ui.platform.LocalView
import androidx.compose.ui.platform.LocalWindowInfo
import androidx.compose.ui.platform.WindowInfo
import androidx.compose.ui.test.assertIsFocused
import androidx.compose.ui.test.assertIsNotFocused
import androidx.compose.ui.test.onNodeWithTag
import androidx.compose.ui.test.performClick
import androidx.compose.ui.test.performTextInput
import androidx.compose.ui.unit.IntOffset
import androidx.compose.ui.unit.IntSize
import androidx.compose.ui.unit.dp
import androidx.core.graphics.Insets
import androidx.core.view.ViewCompat
import androidx.core.view.WindowInsetsCompat
import com.ensydo.nativeapp.Progress
import com.ensydo.nativeapp.TaskRow
import com.ensydo.nativeapp.notes.FakeNotesCore
import com.ensydo.nativeapp.notes.LinkTap
import com.ensydo.nativeapp.notes.NoteLink
import com.ensydo.nativeapp.notes.NoteLinkMenu
import com.ensydo.nativeapp.notes.NotesComposeTest
import org.junit.Assert.assertEquals
import org.junit.Test
import org.robolectric.annotation.Config

/**
 * A card's keyboard the person closed: its field gives up the focus as a menu opens, with which Android
 * would bring the keyboard back after it, over the message and its Undo (OUMnxrsm).
 */
@Config(qualifiers = "w412dp-h915dp-xxhdpi")
class KeyboardStaysClosedTest : NotesComposeTest() {
    private val task = TaskRow("t1", "Write the report", done = false, listId = "list")
    private val subtask = TaskRow("s1", "Ask for the numbers", done = false, listId = "list")
    private val written = mutableListOf<String>()
    private val added = mutableListOf<String>()
    private var keys by mutableStateOf(false)

    private var menuUp by mutableStateOf(false)
    private val core = FakeNotesCore()
    private var newOver by mutableStateOf(false)

    /** The window as Android would have it: a menu's window doesn't take its focus by itself here. */
    private val window = object : WindowInfo {
        override var isWindowFocused by mutableStateOf(true)
        override var containerSize by mutableStateOf(IntSize(1236, 2745))
    }
    private lateinit var view: View

    private fun show(task: TaskRow? = this.task) {
        rule.setContent {
            val config = Configuration(LocalConfiguration.current)
            config.hardKeyboardHidden = if (keys) Configuration.HARDKEYBOARDHIDDEN_NO else Configuration.HARDKEYBOARDHIDDEN_YES
            CompositionLocalProvider(
                LocalConfiguration provides config,
                LocalWindowInfo provides window,
                LocalAddSubtask provides { _, text -> added += text },
            ) { EnsydoTheme {
                view = LocalView.current
                TaskCardOverlay(
                    req = CardRequest(task, CardOrigin.None),
                    listName = "Travel", inInbox = false, rowRect = { null }, onSave = {}, onRename = { _, _ -> },
                    body = "hello", onBody = { _, md, _ -> written += md }, notesCore = core,
                    onDone = {}, onCheckOff = {}, onUncheck = {},
                    subtasks = if (task == null) emptyList() else listOf(subtask),
                    subtaskProgress = Progress(0, 1).takeIf { task != null },
                )
                if (newOver) TaskCardOverlay(
                    req = CardRequest(null, CardOrigin.None),
                    listName = "Travel", inInbox = false, rowRect = { null }, onSave = {}, onRename = { _, _ -> },
                    body = null, onBody = { _, _, _ -> }, notesCore = core,
                    onDone = {}, onCheckOff = {}, onUncheck = {},
                )
                EnsydoSheet(menuUp, { menuUp = false }) { Spacer(Modifier.size(50.dp)) }
            } }
        }
        await { count("notes-row-0") > 0 || task == null }
        rest()
    }

    private fun rest() {
        rule.mainClock.advanceTimeBy(2_000)
        rule.waitForIdle()
    }

    private fun keyboard(px: Int) {
        rule.runOnUiThread {
            val ime = WindowInsetsCompat.Builder().setInsets(WindowInsetsCompat.Type.ime(), Insets.of(0, 0, 0, px)).setVisible(WindowInsetsCompat.Type.ime(), px > 0).build()
            ViewCompat.dispatchApplyWindowInsets(view, ime)
        }
        rest()
    }

    private fun menu(open: Boolean) {
        menuUp = open
        rule.waitForIdle()
        window.isWindowFocused = !open
        rest()
    }

    /** The notification shade, another app beside it: no window of the app's. */
    private fun shade(down: Boolean) {
        window.isWindowFocused = !down
        rest()
    }

    private fun field(tag: String) = rule.onNodeWithTag(tag)

    // @feature:tasks.description
    @Test
    fun closedItStaysClosedAfterAMenuAndWhatWasTypedIsWritten() {
        show()
        field("notes-row-0").performClick()
        keyboard(900)
        field("notes-row-0").performTextInput("!")
        keyboard(0)
        // Only closed: the caret stays where it was.
        field("notes-row-0").assertIsFocused()
        menu(open = true)
        field("notes-row-0").assertIsNotFocused()
        menu(open = false)
        field("notes-row-0").assertIsNotFocused()
        await { rule.mainClock.advanceTimeBy(100); written.isNotEmpty() }
        assertEquals(listOf("md1"), written)
        // Written in again, and closed again.
        field("card-title").performClick()
        keyboard(900)
        field("card-title").assertIsFocused()
        keyboard(0)
        menu(open = true)
        field("card-title").assertIsNotFocused()
    }

    // @feature:tasks.description
    @Test
    fun upWhenTheMenuOpensItComesBack() {
        show()
        field("notes-row-0").performClick()
        keyboard(900)
        // (Closed once before, and opened again by a tap.)
        keyboard(0)
        keyboard(900)
        menu(open = true)
        keyboard(0)
        menu(open = false)
        field("notes-row-0").assertIsFocused()
    }

    // @feature:tasks.description
    @Test
    fun aKeyboardOfItsOwnKeepsTheField() {
        show()
        keys = true
        field("notes-row-0").performClick()
        keyboard(900)
        keyboard(0)
        menu(open = true)
        menu(open = false)
        field("notes-row-0").assertIsFocused()
    }

    // @feature:tasks.add
    @Test
    fun aNewTasksCardIsStillWrittenIn() {
        show(null)
        field("new-task-input").performClick()
        keyboard(900)
        keyboard(0)
        menu(open = true)
        menu(open = false)
        field("new-task-input").assertIsFocused()
    }

    // A subtask half written waits while the keyboard is only closed, and is added as its field is left.
    // @feature:tasks.subtasks
    @Test
    fun aHalfWrittenSubtaskIsAddedOnce() {
        show()
        field("subtask-add").performClick()
        keyboard(900)
        field("subtask-add").performTextInput("Book a room")
        keyboard(0)
        assertEquals(emptyList<String>(), added)
        menu(open = true)
        menu(open = false)
        assertEquals(listOf("Book a room"), added)
    }

    // Leaving the field would add the line: only a window of the app's does.
    // @feature:tasks.subtasks
    @Test
    fun theNotificationShadeLeavesAHalfWrittenLineAlone() {
        show()
        field("subtask-add").performClick()
        keyboard(900)
        field("subtask-add").performTextInput("Book a r")
        keyboard(0)
        shade(down = true)
        shade(down = false)
        field("subtask-add").assertIsFocused()
        assertEquals(emptyList<String>(), added)
    }

    // @feature:tasks.description
    @Test
    fun aKeyboardConnectedAfterClosingKeepsTheField() {
        show()
        field("notes-row-0").performClick()
        keyboard(900)
        keyboard(0)
        keys = true
        rest()
        menu(open = true)
        menu(open = false)
        field("notes-row-0").assertIsFocused()
    }

    // Beside the list the task's card stays under a new one's, whose field it leaves alone.
    // @feature:tasks.add
    @Test
    fun theCardUnderANewOneLeavesTheNewOnesField() {
        show()
        newOver = true
        rest()
        field("new-task-input").performClick()
        keyboard(900)
        keyboard(0)
        menu(open = true)
        menu(open = false)
        field("new-task-input").assertIsFocused()
    }

    // Each is a window that would give the keyboard back as it goes.
    // @feature:tasks.description
    @Test
    fun sheetsAndMenusCountAsTheAppsWindows() {
        var sheet by mutableStateOf(false)
        var menu by mutableStateOf(false)
        var link by mutableStateOf(false)
        rule.setContent {
            EnsydoTheme {
                EnsydoSheet(sheet, { sheet = false }) { Spacer(Modifier.size(50.dp)) }
                EnsydoMenu(menu, { menu = false }) { Spacer(Modifier.size(50.dp)) }
                if (link) NoteLinkMenu(LinkTap(NoteLink(0, 4, "https://example.com", "https://example.com", null, false), "here", IntOffset.Zero), {}, null, null, {})
            }
        }
        rest()
        val before = ownWindows.intValue
        sheet = true
        rest()
        assertEquals(before + 1, ownWindows.intValue)
        menu = true
        rest()
        assertEquals(before + 2, ownWindows.intValue)
        menu = false
        sheet = false
        rest()
        assertEquals(before, ownWindows.intValue)
        // A link's hangs on words of the field, which keeps the focus.
        link = true
        rest()
        rule.onNodeWithTag("link-menu").assertExists()
        assertEquals(before, ownWindows.intValue)
    }
}
