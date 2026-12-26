package com.ensydo.nativeapp.ui

import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.material3.Text
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.setValue
import androidx.compose.ui.Modifier
import androidx.compose.ui.test.onNodeWithContentDescription
import androidx.compose.ui.test.onNodeWithTag
import androidx.compose.ui.test.onNodeWithText
import androidx.compose.ui.test.performClick
import androidx.compose.ui.unit.dp
import com.ensydo.nativeapp.core.UndoToast
import com.ensydo.nativeapp.notes.NotesComposeTest
import org.json.JSONObject
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test

/** The core's `Undoable` (features/batch.rs) read, worded as the web's toasts, and its Undo sent back. */
class UndoToastTest : NotesComposeTest() {
    private fun parse(toast: String) = UndoToast.parse(JSONObject("""{"undo":7,"toast":$toast}"""))!!

    // Only an Undo's own end answers it: another batch call ending meanwhile doesn't (YAFjltcK).
    // @feature:tasks.undo
    @Test
    fun anUndoIsAnsweredOnlyByItsOwnEnd() {
        val t = parse("""{"kind":"pinned","count":1,"unpinned":false}""")
        assertTrue(t.answeredBy("batch", 7))
        assertFalse(t.answeredBy("batch", null))
        assertFalse(t.answeredBy("batch", 6))
        assertFalse(t.answeredBy("lists", 7))
    }

    @Test
    fun readsTheCoresToast() {
        val t = parse("""{"kind":"done","count":1,"movedOn":true,"next":{"date":"2026-12-17","time":null,"days":1,"word":"tomorrow"}}""")
        assertEquals(7L, t.undo)
        assertEquals("done", t.kind)
        assertEquals("2026-12-17", t.next?.date)
        assertEquals(UndoToast(7, "moved", 2, list = "Work"), parse("""{"kind":"moved","count":2,"list":"Work","inbox":false}"""))
        assertNull(UndoToast.parse(null))
    }

    private fun words(t: UndoToast) {
        rule.setContent { EnsydoTheme { Text(undoText(t).orEmpty()) } }
    }

    @Test
    fun aRepeatingTasksDoneSaysItsNextDay() {
        words(parse("""{"kind":"done","count":1,"movedOn":true,"next":{"date":"2026-12-17","time":null,"days":1,"word":"tomorrow"}}"""))
        rule.onNodeWithText("Done. Next: Tomorrow").assertExists()
    }

    // A card dropped in a smart view's board's column: what changed, joined as the web's.
    // @feature:views.smart-board
    @Test
    fun aDropInABoardsColumnSaysWhatChanged() {
        words(parse("""{"kind":"droppedColumn","evening":false,"day":null,"noDate":true,"level":null,"tag":"home","untag":null}"""))
        rule.onNodeWithText("Out of This Evening · Date removed · Tagged #home").assertExists()
    }

    @Test
    fun developerSaysThatItCameAndWhere() {
        words(UndoToast(undo = 0, kind = "devShown", count = 0, call = "dev", note = true))
        rule.onNodeWithText("Developer is on: it's the last row in Settings").assertExists()
    }

    @Test
    fun aMoveNamesItsList() {
        words(parse("""{"kind":"moved","count":3,"list":"","inbox":false}"""))
        rule.onNodeWithText("3 tasks moved to another list").assertExists()
    }

    // The core sends it for a section's Delete; without words the host showed nothing, its Undo lost.
    // @feature:tasks.undo
    @Test
    fun aDeletedSectionOffersItsUndo() {
        val t = UndoToast.parse(JSONObject("""{"undo":7,"toast":{"kind":"sectionDeleted"}}"""), "lists")!!
        val undone = mutableListOf<UndoToast>()
        rule.setContent {
            EnsydoTheme { Box(Modifier.fillMaxSize()) { UndoHost(t, 0.dp, onUndo = { undone += it }, onGone = {}) } }
        }
        rule.onNodeWithText("Section deleted; its tasks stay in the list").assertExists()
        rule.onNodeWithTag("undo-toast-undo").performClick()
        rule.waitForIdle()
        assertEquals(listOf(t), undone)
    }

    // @feature:tasks.unnest
    @Test
    fun aSubtaskMadeATaskNamesItsParent() {
        val t = parse("""{"kind":"unnested","count":1,"under":"Plan the trip"}""")
        assertEquals(UndoToast(7, "unnested", 1, under = "Plan the trip"), t)
        words(t)
        rule.onNodeWithText("No longer a subtask of \"Plan the trip\"").assertExists()
    }

    // @feature:onboarding.guide
    @Test
    fun aTaskMadeARoutineSaysWhereItWent() {
        words(parse("""{"kind":"routineMade","count":1}"""))
        rule.onNodeWithText("Now a routine, in Routines").assertExists()
    }

    // @feature:tasks.reschedule
    @Test
    fun aRescheduleSaysHowManyAndTheDay() {
        words(parse("""{"kind":"rescheduled","count":3,"day":{"date":"2026-12-17","time":null,"days":1,"word":"tomorrow"}}"""))
        rule.onNodeWithText("3 tasks moved to Tomorrow").assertExists()
    }

    // @feature:tasks.unnest
    @Test
    fun severalMadeTasksAreCounted() {
        words(parse("""{"kind":"unnested","count":3,"under":null}"""))
        rule.onNodeWithText("3 tasks no longer subtasks").assertExists()
    }

    @Test
    fun anUnpinSaysUnpin() {
        val t = parse("""{"kind":"pinned","count":2,"unpinned":true}""")
        assertEquals(UndoToast(7, "pinned", 2, unpinned = true), t)
        words(t)
        rule.onNodeWithText("Unpin").assertExists()
    }

    // @feature:views.saved-filters
    @Test
    fun aDeletedFilterSaysItsNameAndWhichPageItsUndoShows() {
        val t = UndoToast.parse(JSONObject("""{"undo":3,"toast":{"kind":"filterDeleted","name":"This week","filter":"f1"}}"""), "lists")!!
        assertEquals("lists", t.call)
        assertEquals("f1", t.filter)
        words(t)
        rule.onNodeWithText("This week", substring = true).assertExists()
    }

    // @feature:lists.archive
    @Test
    fun aListsArchiveSaysItsNameAndItsUndoGoesToLists() {
        val t = UndoToast.parse(JSONObject("""{"undo":3,"toast":{"kind":"listArchived","name":"Garden","archived":true}}"""), "lists")!!
        assertEquals(UndoToast(3, "listArchived", 0, call = "lists", name = "Garden", archived = true), t)
        words(t)
        rule.onNodeWithText("\"Garden\" archived").assertExists()
    }

    @Test
    fun aListTakenOutOfTheArchiveSaysSo() {
        words(parse("""{"kind":"listArchived","name":"Garden","archived":false}"""))
        rule.onNodeWithText("\"Garden\" is back from the archive").assertExists()
    }

    // The core's toast as it serializes it (crates/ensydo-core/tests/lists.rs), worded as the web's.
    // @feature:lists.duplicate
    @Test
    fun aDuplicateSaysHowManyCameAlongAndWhatStayed() {
        val json = """{"kind":"listDuplicated","of":"l1","count":2,"left":["done","assignees"]}"""
        val t = UndoToast.parse(JSONObject("""{"undo":4,"toast":$json}"""), "lists")!!
        assertEquals(UndoToast(4, "listDuplicated", 2, call = "lists", left = listOf("done", "assignees"), show = "l1"), t)
        words(t)
        rule.onNodeWithText("Copied 2 open tasks\nDone tasks and assignees stay in the original.").assertExists()
    }

    // @feature:lists.duplicate
    @Test
    fun aDuplicateThatLeftNothingSaysOnlyTheCount() {
        words(parse("""{"kind":"listDuplicated","count":1,"left":[]}"""))
        rule.onNodeWithText("Copied 1 open task").assertExists()
    }

    // @feature:lists.delete
    @Test
    fun aDeletedListWithoutANameIsUntitled() {
        words(parse("""{"kind":"listTrashed","name":""}"""))
        rule.onNodeWithText("\"Untitled\" moved to the trash").assertExists()
    }

    // @feature:tasks.duplicate
    @Test
    fun aDuplicateSaysSo() {
        words(parse("""{"kind":"duplicated","count":1,"filesLeft":false}"""))
        rule.onNodeWithText("Task duplicated").assertExists()
    }

    // @feature:tasks.duplicate
    @Test
    fun aDuplicateWhoseFilesStayedBehindSaysWhy() {
        words(parse("""{"kind":"duplicated","count":1,"filesLeft":true}"""))
        rule.onNodeWithText("The copy has no files: they can only be copied while online.").assertExists()
    }

    // @feature:areas.archive-delete
    @Test
    fun aDeletedAreaWithItsListsSaysSo() {
        val t = parse("""{"kind":"listTrashed","name":"Home","inside":true}""")
        assertEquals(true, t.inside)
        words(t)
        rule.onNodeWithText("\"Home\" and its lists moved to the trash").assertExists()
    }

    @Test
    fun aWontDoSaysSoAndItsCount() {
        words(parse("""{"kind":"wontDo","count":2,"movedOn":false}"""))
        rule.onNodeWithText("2 tasks closed as won’t do").assertExists()
    }

    @Test
    fun aSkipSaysTheNextDay() {
        words(parse("""{"kind":"skipped","count":1,"next":{"date":"2026-12-17","time":null,"days":1,"word":"tomorrow"}}"""))
        rule.onNodeWithText("Skipped. Next: Tomorrow").assertExists()
    }

    // A newer core's toast this version can't word: none shown, and it's let go at once.
    @Test
    fun aToastOfAnUnknownKindIsNotShown() {
        val gone = mutableListOf<Long>()
        val t = parse("""{"kind":"somethingNew","count":1}""")
        rule.setContent {
            EnsydoTheme { Box(Modifier.fillMaxSize()) { UndoHost(t, 0.dp, onUndo = {}, onGone = { gone += it.undo }) } }
        }
        rule.waitForIdle()
        rule.onNodeWithTag("undo-toast-undo").assertDoesNotExist()
        assertEquals(listOf(7L), gone)
    }

    @Test
    fun aTurnIntoSaysWhatTheyBecame() {
        val t = parse("""{"kind":"kinded","count":3,"into":"note"}""")
        assertEquals(UndoToast(7, "kinded", 3, into = "note"), t)
        words(t)
        rule.onNodeWithText("3 items turned into notes").assertExists()
    }

    @Test
    fun oneTurnedIntoATaskSaysSo() {
        words(parse("""{"kind":"kinded","count":1,"into":"task"}"""))
        rule.onNodeWithText("Turned into a task").assertExists()
    }

    // @feature:tasks.undo
    @Test
    fun theUndoIsSentBackWithTheToastsNumber() {
        val undone = mutableListOf<Long>()
        val t = parse("""{"kind":"trashed","count":1}""")
        rule.setContent {
            EnsydoTheme { Box(Modifier.fillMaxSize()) { UndoHost(t, 0.dp, onUndo = { undone += it.undo }, onGone = {}) } }
        }
        rule.onNodeWithText("Task moved to the trash").assertExists()
        rule.onNodeWithTag("undo-toast-undo").performClick()
        rule.waitForIdle()
        assertEquals(listOf(7L), undone)
    }

    /** A task an event made: Show opens it (the web's toast goes to it), Undo still takes it out. */
    // @feature:calendar.events
    @Test
    fun aTaskMadeFromAnEventIsShownByItsShow() {
        val shown = mutableListOf<String>()
        val undone = mutableListOf<Long>()
        val t = parse("""{"kind":"taskMade","task":"t1"}""")
        assertEquals("t1", t.task)
        rule.setContent {
            EnsydoTheme { Box(Modifier.fillMaxSize()) { UndoHost(t, 0.dp, onUndo = { undone += it.undo }, onGone = {}, onShow = { shown += it.task }) } }
        }
        rule.onNodeWithText("Task added to the Inbox").assertExists()
        rule.onNodeWithTag("undo-toast-undo").assertExists()
        rule.onNodeWithTag("undo-toast-show").performClick()
        rule.waitForIdle()
        assertEquals(listOf("t1"), shown)
        assertEquals(emptyList<Long>(), undone)
        rule.onNodeWithTag("undo-toast-show").assertDoesNotExist()
    }

    @Test
    fun otherToastsHaveNoShow() {
        val t = parse("""{"kind":"trashed","count":1}""")
        rule.setContent { EnsydoTheme { Box(Modifier.fillMaxSize()) { UndoHost(t, 0.dp, onUndo = {}, onGone = {}) } } }
        rule.onNodeWithTag("undo-toast-undo").assertExists()
        rule.onNodeWithTag("undo-toast-show").assertDoesNotExist()
    }

    private val moved = """{"kind":"moved","count":1,"list":"Work","inbox":false,"to":"l2","task":"t9"}"""

    // The web's Follow: a move's Show opens the list it went to at the task; there it's gone, the Undo isn't.
    // @feature:tasks.undo
    @Test
    fun aMoveIsShownWhereItWentUnlessThatsThePageOnScreen() {
        val t = parse(moved)
        assertEquals(UndoToast(7, "moved", 1, list = "Work", to = "l2", task = "t9"), t)
        var at by mutableStateOf("l1")
        rule.setContent {
            EnsydoTheme { Box(Modifier.fillMaxSize()) { UndoHost(t, 0.dp, onUndo = {}, onGone = {}, onShow = { at = it.to }, elsewhere = { it.to != at }) } }
        }
        rule.onNodeWithText("Moved to Work").assertExists()
        rule.onNodeWithContentDescription("Show in Work").performClick()
        rule.waitForIdle()
        assertEquals("l2", at)
        rule.onNodeWithTag("undo-toast-show").assertDoesNotExist()
        rule.onNodeWithTag("undo-toast-undo").assertExists()
    }

    // @feature:tasks.undo
    @Test
    fun aMoveWithinItsListNamesTheSection() {
        val t = parse("""{"kind":"moved","count":2,"list":"Work","inbox":false,"to":"l1","task":"t1","within":{"name":"Later"}}""")
        assertEquals(UndoToast.Within("Later"), t.within)
        words(t)
        rule.onNodeWithText("2 tasks moved to Later").assertExists()
    }

    // The web's `movedApart`: a subtask that went to another section than its parent's can be made a task from its toast.
    // @feature:tasks.unnest
    @Test
    fun aSubtaskMovedApartOffersToMakeItATask() {
        val made = mutableListOf<String>()
        val t = parse("""{"kind":"moved","count":1,"list":"Work","inbox":false,"to":"l1","task":"s1","within":{"name":null,"apart":true}}""")
        rule.setContent {
            EnsydoTheme { Box(Modifier.fillMaxSize()) { UndoHost(t, 0.dp, onUndo = {}, onGone = {}, onMakeTask = { made += it.task }) } }
        }
        rule.onNodeWithText("Moved to No section").assertExists()
        rule.onNodeWithTag("undo-toast-undo").assertExists()
        rule.onNodeWithText("Make it a task").performClick()
        rule.waitForIdle()
        assertEquals(listOf("s1"), made)
    }

    // Its time waits while a sheet covers it, as the web's Undo card does while a task sheet is open.
    // @feature:tasks.undo
    @Test
    fun theTimeWaitsWhileItsCovered() {
        rule.mainClock.autoAdvance = false
        val gone = mutableListOf<Long>()
        var covered by mutableStateOf(true)
        val t = parse(moved)
        rule.setContent {
            EnsydoTheme { Box(Modifier.fillMaxSize()) { UndoHost(t, 0.dp, onUndo = {}, onGone = { gone += it.undo }, covered = { covered }) } }
        }
        rule.mainClock.advanceTimeBy(3 * UNDO_MS)
        assertEquals(emptyList<Long>(), gone)
        covered = false
        rule.mainClock.advanceTimeBy(UNDO_MS - 500)
        assertEquals("still offered", emptyList<Long>(), gone)
        rule.mainClock.advanceTimeBy(1500)
        assertEquals(listOf(7L), gone)
    }
}
