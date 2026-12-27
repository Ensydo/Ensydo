package com.ensydo.nativeapp.ui

import androidx.compose.runtime.CompositionLocalProvider
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.setValue
import androidx.compose.runtime.snapshots.Snapshot
import kotlinx.coroutines.flow.MutableSharedFlow
import androidx.compose.ui.test.hasTestTag
import androidx.compose.ui.test.onNodeWithTag
import androidx.compose.ui.test.performClick
import androidx.compose.ui.test.performTextReplacement
import com.ensydo.nativeapp.TaskRow
import com.ensydo.nativeapp.core.BrowseArea
import com.ensydo.nativeapp.core.BrowseModel
import com.ensydo.nativeapp.core.BrowsePlace
import com.ensydo.nativeapp.core.BrowseSection
import com.ensydo.nativeapp.notes.FakeNotesCore
import com.ensydo.nativeapp.notes.NotesComposeTest
import com.ensydo.nativeapp.notes.inSight
import org.junit.Assert.assertEquals
import org.junit.Test

/** The card's place opens Move to (the web's `detail-place`): a list picked moves the task, and the card stays with it. */
class TaskCardMoveTest : NotesComposeTest() {
    private val task = TaskRow("t1", "Write the report", done = false, listId = "inbox")
    private val lists = BrowseModel(
        BrowsePlace("inbox", "Inbox", 0, 0, sections = listOf(BrowseSection("s0", "Later"))),
        listOf(
            BrowseArea(
                null,
                null,
                false,
                listOf(
                    BrowsePlace("work", "Work", 0, 0),
                    BrowsePlace("garden", "Garden", 0, 0, sections = listOf(BrowseSection("s1", "Beds"), BrowseSection("s2", "Pond"))),
                ),
            ),
        ),
        headings = false,
    )
    private val moved = mutableListOf<Triple<String, String, String?>>()
    private val renamed = mutableListOf<String>()
    private var closed = 0
    private var signedIn by mutableStateOf(true)

    private val moveKey = MutableSharedFlow<Unit>(extraBufferCapacity = 1)

    private fun show() = rule.setContent {
        EnsydoTheme {
            if (signedIn) CompositionLocalProvider(LocalMoveKey provides moveKey) { TaskCardOverlay(
                req = CardRequest(task, CardOrigin.None),
                listName = "Inbox",
                inInbox = true,
                rowRect = { null },
                onSave = {},
                onRename = { _, title ->
                    renamed += title
                    if (moved.isNotEmpty()) error("moved before its title was saved")
                },
                notesCore = FakeNotesCore(),
                onDone = { closed++ },
                onCheckOff = {},
                onUncheck = {},
                pages = CardPages(
                    move = { save ->
                        movePage(lists, task.listId, null, pinned = false) { id, section ->
                            save()
                            moved += Triple(task.id, id, section)
                        }
                    },
                ),
            ) }
        }
    }

    // M on a hardware keyboard (the web's shortcut) opens Move to.
    // @feature:tasks.move
    @Test
    fun theMKeyOpensMoveTo() {
        show()
        rule.onNodeWithTag("move-page").assertDoesNotExist()
        moveKey.tryEmit(Unit)
        rule.waitForIdle()
        rule.onNodeWithTag("move-page").assertExists()
    }

    // ⋯ has Move after Pin, as the web's Task group: its page of the menu, which is back after the pick.
    // @feature:tasks.context-menu
    @Test
    fun theMoreMenusMoveOpensMoveTo() {
        show()
        rule.onAllNodes(hasTestTag("detail-more") and inSight, useUnmergedTree = true)[0].performClick()
        rule.onAllNodes(hasTestTag("menu-move") and inSight, useUnmergedTree = true)[0].performClick()
        rule.waitForIdle()
        rule.onNodeWithTag("move-page").assertExists()
        rule.onAllNodes(hasTestTag("move-to-work") and inSight, useUnmergedTree = true)[0].performClick()
        rule.mainClock.advanceTimeBy(2_000)
        rule.waitForIdle()
        assertEquals(listOf(Triple("t1", "work", null)), moved)
        rule.onNodeWithTag("move-page").assertDoesNotExist()
        rule.onNodeWithTag("more-menu").assertExists()
    }

    // @feature:tasks.move
    @Test
    fun aListPickedFromThePlaceMovesTheTaskAndTheCardStays() {
        show()
        rule.onNodeWithTag("card-place").performClick()
        rule.onNodeWithTag("move-page").assertExists()
        rule.onNodeWithTag("move-to-work").performClick()
        rule.mainClock.advanceTimeBy(2_000)
        rule.waitForIdle()
        assertEquals(listOf(Triple("t1", "work", null)), moved)
        assertEquals(0, closed)
        rule.onNodeWithTag("move-page").assertDoesNotExist()
        rule.onNodeWithTag("card-title").assertExists()
    }

    // @feature:tasks.move
    @Test
    fun aListWithSectionsOpensThemAndASectionPickedMovesTheTaskThere() {
        show()
        rule.onNodeWithTag("card-place").performClick()
        rule.onNodeWithTag("move-to-garden").performClick()
        rule.onNodeWithTag("move-section-s1").assertExists()
        rule.onNodeWithTag("move-section-s2").performClick()
        rule.mainClock.advanceTimeBy(2_000)
        rule.waitForIdle()
        assertEquals(listOf(Triple("t1", "garden", "s2")), moved)
    }

    // Its own list's "No section" takes it out of its section (the core skips it when it has none).
    @Test
    fun itsOwnListPickedSendsNoSection() {
        show()
        rule.onNodeWithTag("card-place").performClick()
        rule.onNodeWithTag("move-to-inbox").performClick()
        rule.waitForIdle()
        rule.onAllNodes(hasTestTag("move-to-inbox") and inSight)[0].performClick()
        rule.mainClock.advanceTimeBy(2_000)
        rule.waitForIdle()
        assertEquals(listOf(Triple("t1", "inbox", null)), moved)
    }

    @Test
    fun aListsSectionsAreAPageAndItsArrowGoesBackToTheLists() {
        show()
        rule.onNodeWithTag("card-place").performClick()
        rule.onNodeWithTag("page-back").assertDoesNotExist()
        rule.onNodeWithTag("move-to-garden").performClick()
        rule.onNodeWithTag("move-section-s1").assertExists()
        rule.onNodeWithTag("page-back").performClick()
        rule.onNodeWithTag("move-to-work").assertExists()
        rule.onNodeWithTag("move-section-s1").assertDoesNotExist()
    }

    // A title changed and not saved yet is written before the move (which gives the task a new id).
    @Test
    fun aChangedTitleIsSavedBeforeTheMove() {
        show()
        rule.onNodeWithTag("card-title").performTextReplacement("Write the final report")
        rule.onNodeWithTag("card-place").performClick()
        rule.onNodeWithTag("move-to-work").performClick()
        assertEquals(listOf("Write the final report"), renamed)
        rule.mainClock.advanceTimeBy(2_000)
        rule.waitForIdle()
        assertEquals(listOf(Triple("t1", "work", null)), moved)
    }

    // The server ended the session while a title was being typed: the log-in takes the screen's place at once.
    // @feature:account.login
    @Test
    fun aTitleBeingTypedIsSavedWhenTheScreenGoesUnderTheCard() {
        show()
        rule.mainClock.autoAdvance = false
        rule.onNodeWithTag("card-title").performTextReplacement("Write the final report")
        rule.mainClock.advanceTimeByFrame()
        assertEquals("not saved by the pause in typing yet", emptyList<String>(), renamed)
        rule.runOnUiThread {
            signedIn = false
            Snapshot.sendApplyNotifications()
        }
        rule.mainClock.advanceTimeByFrame()
        rule.mainClock.advanceTimeByFrame()
        rule.onNodeWithTag("card-title").assertDoesNotExist()
        assertEquals(listOf("Write the final report"), renamed)
    }
}
