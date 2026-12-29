package com.ensydo.nativeapp.ui

import androidx.compose.foundation.background
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.ui.Modifier
import androidx.compose.ui.test.assertIsDisplayed
import androidx.compose.ui.test.onNodeWithTag
import androidx.compose.ui.test.onNodeWithText
import androidx.compose.ui.test.performClick
import com.ensydo.nativeapp.CardFacts
import com.ensydo.nativeapp.TaskRow
import com.ensydo.nativeapp.testing.composeRule
import org.junit.Assert.assertEquals
import org.junit.Assert.assertTrue
import org.junit.Rule
import org.junit.Test
import org.junit.rules.ExternalResource
import org.junit.rules.RuleChain
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner
import org.robolectric.annotation.Config
import org.robolectric.annotation.GraphicsMode

/** The card of a task in the trash (its link or the activity opened it): a note over its title says so, with Restore (`trashed-task.spec.ts`). */
@RunWith(RobolectricTestRunner::class)
@GraphicsMode(GraphicsMode.Mode.NATIVE)
@Config(qualifiers = "w412dp-h915dp-xxhdpi")
class CardTrashNoteTest {
    private val compose = composeRule()

    // Robolectric needs the activity the compose rule starts known to the package manager.
    private val activity = object : ExternalResource() {
        override fun before() {
            val app = androidx.test.core.app.ApplicationProvider.getApplicationContext<android.app.Application>()
            org.robolectric.Shadows.shadowOf(app.packageManager)
                .addActivityIfNotPresent(android.content.ComponentName(app, androidx.activity.ComponentActivity::class.java))
        }
    }

    @get:Rule
    val chain: RuleChain = RuleChain.outerRule(activity).around(compose)

    private val restored = mutableListOf<String>()

    private fun show(trashed: Boolean, kind: String = "task", mayRestore: Boolean = true, room: CardRoom? = null) {
        compose.setContent {
            EnsydoTheme {
                Box(Modifier.fillMaxSize().background(LocalColors.current.background)) {
                    TaskCardOverlay(
                        req = CardRequest(TaskRow("t1", "Old idea", done = false, listId = "inbox", kind = kind), CardOrigin.None),
                        room = room,
                        listName = "Inbox",
                        inInbox = true,
                        rowRect = { null },
                        onSave = {},
                        onRename = { _, _ -> },
                        facts = CardFacts(trashed = trashed),
                        onRestore = { t: TaskRow -> restored += t.id; Unit }.takeIf { mayRestore },
                        onDone = {},
                        onCheckOff = {},
                        onUncheck = {},
                    )
                }
            }
        }
        compose.waitForIdle()
    }

    // @feature:history.trash-note
    @Test
    fun saysItIsInTheTrashAboveItsTitleAndRestoresIt() {
        show(trashed = true)
        compose.onNodeWithText("This task is in the trash").assertIsDisplayed()
        val note = compose.onNodeWithTag("trash-note", useUnmergedTree = true).fetchSemanticsNode().boundsInRoot
        val title = compose.onNodeWithText("Old idea").fetchSemanticsNode().boundsInRoot
        assertTrue("$note over $title", note.bottom <= title.top + 1f)
        compose.onNodeWithTag("trash-restore").performClick()
        compose.waitForIdle()
        assertEquals(listOf("t1"), restored)
    }

    /** Open beside its list, Restore is clear of the ×. */
    // @feature:history.trash-note
    @Test
    @Config(qualifiers = "w840dp-h900dp-xhdpi")
    fun besideTheListRestoreIsClearOfTheClose() {
        show(trashed = true, room = CardRoom(beside = true, left = 810f, right = 1656f, column = 790f))
        val restore = compose.onNodeWithTag("trash-restore").fetchSemanticsNode().boundsInRoot
        val close = compose.onNodeWithTag("card-close").fetchSemanticsNode().boundsInRoot
        assertTrue("$restore clear of $close", !restore.overlaps(close))
    }

    // @feature:history.trash-note
    @Test
    fun aNoteIsCalledOne() {
        show(trashed = true, kind = "note")
        compose.onNodeWithText("This note is in the trash").assertIsDisplayed()
    }

    // @feature:history.trash-note
    @Test
    @Config(qualifiers = "+de")
    fun inGermanToo() {
        show(trashed = true)
        compose.onNodeWithText("Diese Aufgabe ist im Papierkorb").assertIsDisplayed()
        compose.onNodeWithText("Wiederherstellen").assertIsDisplayed()
    }

    /** In a list the user may only look at. */
    // @feature:history.trash-note
    @Test
    fun withoutRestoreWhereItsOnlyToLookAt() {
        show(trashed = true, mayRestore = false)
        compose.onNodeWithText("This task is in the trash").assertIsDisplayed()
        compose.onNodeWithTag("trash-restore").assertDoesNotExist()
    }

    @Test
    fun anyOtherTaskHasNone() {
        show(trashed = false)
        compose.onNodeWithTag("trash-note", useUnmergedTree = true).assertDoesNotExist()
    }
}
