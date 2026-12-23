package com.ensydo.nativeapp.ui

import androidx.compose.ui.geometry.Offset
import androidx.compose.ui.geometry.Rect
import androidx.compose.ui.test.onNodeWithTag
import androidx.compose.ui.test.performClick
import androidx.compose.ui.test.performTextInput
import com.ensydo.nativeapp.notes.FakeNotesCore
import com.ensydo.nativeapp.notes.NotesCore
import com.ensydo.nativeapp.notes.NotesComposeTest
import com.ensydo.nativeapp.AddEnds
import org.junit.Assert.assertEquals
import org.junit.Test
import java.util.concurrent.CountDownLatch

/**
 * A new task's card, confirmed with ✓, closes into the task's row in its list, as an open task's
 * card does (Xy5okTUc), not back into the +: the ride ends with the row's flash
 * ([TaskCardOverlay]'s `onDone(id)`). Without its row on screen it still goes back into the +.
 */
class NewTaskClosesIntoRowTest : NotesComposeTest() {
    private val done = mutableListOf<String?>()
    private val saved = mutableListOf<String>()

    private val ends = AddEnds()

    /** [late]: an earlier add, still running, ends just before this one (its row on screen too). */
    private fun show(row: Rect?, there: () -> Boolean = { true }, late: Boolean = false, origin: CardOrigin = CardOrigin.Plus(Offset(360f, 800f)), core: NotesCore = FakeNotesCore(), beforeAdd: suspend () -> Unit = {}) = rule.setContent {
        EnsydoTheme {
            TaskCardOverlay(
                req = CardRequest(null, origin),
                listName = "Inbox",
                inInbox = true,
                rowRect = { id -> if ((id == "n1" || id == "a") && there()) row else null },
                onSave = {},
                onSaveNew = { title, _, _ ->
                    beforeAdd()
                    saved += title
                    ends.sent()
                    // The core's adds end in order, each with its new task's id.
                    if (late) ends.ended("a")
                    ends.ended("n1")
                    true
                },
                awaitAdded = { ends.next() },
                onRename = { _, _ -> },
                notesCore = core,
                onDone = { done += it },
                onCheckOff = {},
                onUncheck = {},
            )
        }
    }

    private fun addIt() {
        rule.waitForIdle()
        rule.onNodeWithTag("new-task-input").performTextInput("Buy milk")
        rule.onNodeWithTag("new-task-save").performClick()
        // The add waits for the notes' thread, in real time: the clock moves on only once it's sent,
        // or the card's wait for its row could be over before (seen on a busy machine).
        await { saved.isNotEmpty() }
        await {
            // Past the wait for its row, when there's none.
            rule.mainClock.advanceTimeBy(100)
            org.robolectric.Shadows.shadowOf(android.os.Looper.getMainLooper()).idleFor(java.time.Duration.ofMillis(100))
            done.isNotEmpty()
        }
    }

    // @feature:tasks.add
    @Test
    fun confirmedItClosesIntoItsRow() {
        show(Rect(0f, 300f, 400f, 344f))
        addIt()
        assertEquals(listOf("Buy milk"), saved)
        assertEquals(listOf<String?>("n1"), done)
    }

    // The add waits for the notes, however long they take: the wait for its row starts after it.
    // @feature:tasks.add
    @Test
    fun slowNotesDoNotSendItBackIntoThePlus() {
        val ready = CountDownLatch(1)
        val fake = FakeNotesCore()
        show(
            Rect(0f, 300f, 400f, 344f),
            core = object : NotesCore by fake {
                override fun open(markdown: String): String {
                    ready.await()
                    return fake.open(markdown)
                }
            },
        )
        rule.waitForIdle()
        rule.onNodeWithTag("new-task-input").performTextInput("Buy milk")
        rule.onNodeWithTag("new-task-save").performClick()
        repeat(10) {
            rule.mainClock.advanceTimeBy(100)
            org.robolectric.Shadows.shadowOf(android.os.Looper.getMainLooper()).idleFor(java.time.Duration.ofMillis(100))
        }
        assertEquals(emptyList<String>(), saved)
        ready.countDown()
        await { saved.isNotEmpty() }
        await { rule.mainClock.advanceTimeBy(100); done.isNotEmpty() }
        assertEquals(listOf<String?>("n1"), done)
    }

    // What was picked on the card is settled before the add is sent (App.kt): that isn't the wait for its row either.
    // @feature:tasks.add
    @Test
    fun slowPicksDoNotSendItBackIntoThePlus() {
        val picked = kotlinx.coroutines.CompletableDeferred<Unit>()
        show(Rect(0f, 300f, 400f, 344f), beforeAdd = { picked.await() })
        rule.waitForIdle()
        rule.onNodeWithTag("new-task-input").performTextInput("Buy milk")
        rule.onNodeWithTag("new-task-save").performClick()
        repeat(10) {
            rule.mainClock.advanceTimeBy(100)
            org.robolectric.Shadows.shadowOf(android.os.Looper.getMainLooper()).idleFor(java.time.Duration.ofMillis(100))
        }
        assertEquals(emptyList<String?>(), done)
        picked.complete(Unit)
        await { rule.mainClock.advanceTimeBy(100); done.isNotEmpty() }
        assertEquals(listOf<String?>("n1"), done)
    }

    // An earlier add that ends late isn't taken for this one: the card rides into its own task's row.
    // @feature:tasks.add
    @Test
    fun anEarlierAddEndingLateIsNotItsRow() {
        ends.sent()
        show(Rect(0f, 300f, 400f, 344f), late = true)
        addIt()
        assertEquals(listOf<String?>("n1"), done)
    }

    // @feature:tasks.add
    @Test
    fun withoutItsRowOnScreenItGoesBackIntoThePlus() {
        show(null)
        addIt()
        assertEquals(listOf<String?>(null), done)
    }

    // A card dropped into the list (+ dragged in) has no + to go back into: it waits for its row, which may be slow.
    // @feature:tasks.add-drag-plus
    @Test
    fun droppedItWaitsForItsRow() {
        var at = Long.MAX_VALUE
        show(Rect(0f, 300f, 400f, 344f), there = { rule.mainClock.currentTime >= at }, beforeAdd = { at = rule.mainClock.currentTime + 600 }, origin = CardOrigin.None)
        addIt()
        assertEquals(listOf<String?>("n1"), done)
    }

    /** Its row never comes (a filter leaves it out): the card still goes. */
    // @feature:tasks.add-drag-plus
    @Test
    fun droppedItGoesWithoutItsRowToo() {
        show(null, origin = CardOrigin.None)
        addIt()
        assertEquals(listOf<String?>(null), done)
    }
}
