package com.ensydo.nativeapp.ui

import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.BoxScope
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.geometry.Offset
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.semantics.LiveRegionMode
import androidx.compose.ui.semantics.SemanticsActions
import androidx.compose.ui.semantics.SemanticsProperties
import androidx.compose.ui.test.SemanticsMatcher
import androidx.compose.ui.test.getUnclippedBoundsInRoot
import androidx.compose.ui.test.onNodeWithContentDescription
import androidx.compose.ui.test.onNodeWithTag
import androidx.compose.ui.test.onNodeWithText
import androidx.compose.ui.test.performClick
import androidx.compose.ui.test.performSemanticsAction
import androidx.compose.ui.test.performTouchInput
import androidx.compose.ui.unit.dp
import com.ensydo.nativeapp.core.UndoToast
import com.ensydo.nativeapp.notes.NotesComposeTest
import org.json.JSONObject
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test
import org.robolectric.annotation.Config

/** The core's `Undoable` (features/batch.rs) read, worded as the web's toasts, and its Undo sent back. */
class UndoToastTest : NotesComposeTest() {
    private fun parse(toast: String) = UndoToast.parse(JSONObject("""{"undo":7,"toast":$toast}"""))!!

    // @feature:lists.shopping
    @Test
    fun aShoppingListsToastSaysOnOrOff() {
        var t by mutableStateOf(parse("""{"kind":"shopping","name":"Food","on":true}"""))
        rule.setContent { EnsydoTheme { Text(undoText(t)!!) } }
        rule.onNodeWithText("Shopping list on").assertExists()
        t = parse("""{"kind":"shopping","name":"Food","on":false}""")
        rule.waitForIdle()
        rule.onNodeWithText("Shopping list off").assertExists()
    }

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
            EnsydoTheme { Box(Modifier.fillMaxSize()) { UndoHost(t, onUndo = { undone += it }, onGone = {}) } }
        }
        rule.onNodeWithText("Section deleted; its tasks stay in the list").assertExists()
        rule.onNodeWithTag("undo-toast-undo").performClick()
        rule.waitForIdle()
        assertEquals(listOf(t), undone)
    }

    // @feature:tasks.unnest
    @Test
    fun aSubtaskMadeATaskSaysSo() {
        val t = parse("""{"kind":"unnested","count":1,"under":"Plan the trip"}""")
        assertEquals(UndoToast(7, "unnested", 1), t)
        words(t)
        rule.onNodeWithText("No longer a subtask").assertExists()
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
            EnsydoTheme { Box(Modifier.fillMaxSize()) { UndoHost(t, onUndo = {}, onGone = { gone += it.undo }) } }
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
            EnsydoTheme { Box(Modifier.fillMaxSize()) { UndoHost(t, onUndo = { undone += it.undo }, onGone = {}) } }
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
            EnsydoTheme { Box(Modifier.fillMaxSize()) { UndoHost(t, onUndo = { undone += it.undo }, onGone = {}, onShow = { shown += it.task }) } }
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
        rule.setContent { EnsydoTheme { Box(Modifier.fillMaxSize()) { UndoHost(t, onUndo = {}, onGone = {}) } } }
        rule.onNodeWithTag("undo-toast-undo").assertExists()
        rule.onNodeWithTag("undo-toast-show").assertDoesNotExist()
    }

    // Restored where its list is deleted, a task is in the Inbox: the toast says why, and Show opens it there (Y4PC6e3H).
    // @feature:history.trash
    @Test
    fun aTaskRestoredToTheInboxSaysWhyAndIsShownThere() {
        val t = parse("""{"kind":"restoredToInbox","count":1,"to":"in","task":"t9","from":"t1"}""")
        assertEquals(UndoToast(7, "restoredToInbox", 1, to = "in", task = "t9", from = "t1"), t)
        val shown = mutableListOf<String>()
        val undone = mutableListOf<Long>()
        rule.setContent {
            EnsydoTheme { Box(Modifier.fillMaxSize()) { UndoHost(t, onUndo = { undone += it.undo }, onGone = {}, onShow = { shown += it.task }) } }
        }
        rule.onNodeWithText("Restored to your Inbox, because its list is deleted").assertExists()
        rule.onNodeWithContentDescription("Show in Inbox").performClick()
        rule.waitForIdle()
        assertEquals(listOf("t9"), shown)
        rule.onNodeWithTag("undo-toast-undo").performClick()
        rule.waitForIdle()
        assertEquals(listOf(7L), undone)
    }

    // @feature:history.trash
    @Test
    @Config(qualifiers = "+de")
    fun severalRestoredToTheInboxAreCountedInGermanToo() {
        val t = parse("""{"kind":"restoredToInbox","count":2,"to":"in","task":"t9","from":"t1"}""")
        rule.setContent { EnsydoTheme { Text(undoText(t).orEmpty()) } }
        rule.onNodeWithText("2 Aufgaben in deinem Eingang wiederhergestellt, denn ihre Liste ist gelöscht").assertExists()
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
            EnsydoTheme { Box(Modifier.fillMaxSize()) { UndoHost(t, onUndo = {}, onGone = {}, onShow = { at = it.to }, elsewhere = { it.to != at }) } }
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
            EnsydoTheme { Box(Modifier.fillMaxSize()) { UndoHost(t, onUndo = {}, onGone = {}, onMakeTask = { made += it.task }) } }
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
            EnsydoTheme { Box(Modifier.fillMaxSize()) { UndoHost(t, onUndo = {}, onGone = { gone += it.undo }, covered = { covered }) } }
        }
        rule.mainClock.advanceTimeBy(3 * UNDO_MS)
        assertEquals(emptyList<Long>(), gone)
        covered = false
        rule.mainClock.advanceTimeBy(UNDO_MS - 500)
        assertEquals("still offered", emptyList<Long>(), gone)
        rule.mainClock.advanceTimeBy(1500)
        assertEquals(listOf(7L), gone)
    }

    // A checklist item's ✕ in an open task is tapped while the keyboard is open: its Undo was behind it (7LkRk0aN).
    // It's above the keyboard and the card's bottom row, tappable, and its time runs; on a page it still waits behind it.
    // @feature:tasks.undo tasks.checklist
    @Test
    fun overAnOpenTaskItsAboveTheKeyboard() {
        rule.mainClock.autoAdvance = false
        val gone = mutableListOf<Long>()
        val undone = mutableListOf<Long>()
        var inTask by mutableStateOf(false)
        val t = parse("""{"kind":"checklistDeleted","count":1}""")
        lateinit var view: android.view.View
        rule.setContent {
            view = androidx.compose.ui.platform.LocalView.current
            EnsydoTheme {
                Box(Modifier.fillMaxSize().testTag("page")) { UndoHost(t, onUndo = { undone += it.undo }, onGone = { gone += it.undo }, overKeyboard = { inTask }) }
            }
        }
        fun keyboard(px: Int) {
            rule.runOnUiThread {
                val ime = androidx.core.view.WindowInsetsCompat.Builder()
                    .setInsets(androidx.core.view.WindowInsetsCompat.Type.ime(), androidx.core.graphics.Insets.of(0, 0, 0, px)).build()
                androidx.core.view.ViewCompat.dispatchApplyWindowInsets(view, ime)
            }
            rule.mainClock.advanceTimeBy(1000)
        }
        rule.mainClock.advanceTimeBy(1000)
        val toast = { rule.onNodeWithTag("undo-toast").getUnclippedBoundsInRoot() }
        val page = rule.onNodeWithTag("page").getUnclippedBoundsInRoot()
        val rest = toast()
        val high = 300.dp
        keyboard(with(rule.density) { high.roundToPx() })
        assertEquals("on a page it stays", rest, toast())
        rule.mainClock.advanceTimeBy(3 * UNDO_MS)
        assertEquals(emptyList<Long>(), gone)
        inTask = true
        rule.mainClock.advanceTimeBy(500)
        val row = page.bottom - high - CARD_OVER_KEYBOARD - CARD_ROW
        assertTrue("${toast()} above the card's row at $row", toast().bottom < row && toast().bottom > row - 20.dp)
        keyboard(0)
        assertEquals("the keyboard closed", rest, toast())
        keyboard(with(rule.density) { high.roundToPx() })
        rule.onNodeWithTag("undo-toast-undo").performClick()
        rule.mainClock.advanceTimeBy(1000)
        assertEquals(listOf(7L), undone)
    }

    // @feature:tasks.undo
    @Test
    fun overAnOpenTaskItsTimeRunsWithTheKeyboard() {
        rule.mainClock.autoAdvance = false
        val gone = mutableListOf<Long>()
        lateinit var view: android.view.View
        rule.setContent {
            view = androidx.compose.ui.platform.LocalView.current
            EnsydoTheme { Box(Modifier.fillMaxSize()) { UndoHost(parse(trashed), onUndo = {}, onGone = { gone += it.undo }, overKeyboard = { true }) } }
        }
        rule.runOnUiThread {
            val ime = androidx.core.view.WindowInsetsCompat.Builder()
                .setInsets(androidx.core.view.WindowInsetsCompat.Type.ime(), androidx.core.graphics.Insets.of(0, 0, 0, 800)).build()
            androidx.core.view.ViewCompat.dispatchApplyWindowInsets(view, ime)
        }
        rule.mainClock.advanceTimeBy(UNDO_MS - 500)
        assertEquals("still offered", emptyList<Long>(), gone)
        rule.mainClock.advanceTimeBy(1500)
        assertEquals(listOf(7L), gone)
    }

    private val trashed = """{"kind":"trashed","count":1}"""

    /** The host as the app has it, over [content]. */
    private fun host(t: UndoToast?, ui: Chrome, gone: (UndoToast) -> Unit = {}, undone: (UndoToast) -> Unit = {}, content: @Composable BoxScope.() -> Unit = {}) = rule.setContent {
        EnsydoTheme {
            Box(Modifier.fillMaxSize().testTag("page")) {
                content()
                UndoHost(t, onUndo = undone, onGone = gone, ui = ui)
            }
        }
    }

    // It covered the +, and shouldn't just stand above it: in its row, before it (xCgmsmQJ).
    // @feature:tasks.undo
    @Test
    @Config(qualifiers = "w412dp-h800dp")
    fun itStandsBesideThePlusWhichStaysTappable() {
        var added = 0
        host(parse(trashed), Chrome()) {
            val shape = LocalBarShape.current
            Box(
                Modifier.align(Alignment.BottomEnd).padding(end = Bar.edge, bottom = Bar.bottom() + Bar.plusRise(shape))
                    .size(Bar.plus).testTag("plus").clickable { added++ },
            )
        }
        val page = rule.onNodeWithTag("page").getUnclippedBoundsInRoot()
        val plus = rule.onNodeWithTag("plus").getUnclippedBoundsInRoot()
        val pill = rule.onNodeWithTag("undo-toast").getUnclippedBoundsInRoot()
        assertEquals("the page's margin", (page.right - plus.right).value, pill.left.value, 0.6f)
        assertEquals("just before the +", 12f, (plus.left - pill.right).value, 0.6f)
        assertEquals("level with it", plus.bottom.value, pill.bottom.value, 0.6f)
        assertEquals("as tall", plus.top.value, pill.top.value, 0.6f)
        rule.onNodeWithTag("plus").performClick()
        assertEquals(1, added)
        rule.onNodeWithTag("undo-toast").assertExists()
    }

    // @feature:tasks.undo
    @Test
    @Config(qualifiers = "w412dp-h800dp")
    fun withoutAPlusItsAsWideAsThePage() {
        val ui = Chrome().apply { plusHere = false }
        host(parse(trashed), ui)
        val page = rule.onNodeWithTag("page").getUnclippedBoundsInRoot()
        val pill = rule.onNodeWithTag("undo-toast").getUnclippedBoundsInRoot()
        assertEquals(pill.left.value, (page.right - pill.right).value, 0.6f)
    }

    // @feature:tasks.undo
    @Test
    @Config(qualifiers = "w412dp-h800dp")
    fun twoButtonsGoBelowTheTextWhereTheyDontFit() {
        host(parse(moved.replace("Work", "Garden and balcony")), Chrome())
        val text = rule.onNodeWithText("Moved to Garden and balcony").getUnclippedBoundsInRoot()
        val show = rule.onNodeWithTag("undo-toast-show").getUnclippedBoundsInRoot()
        val undo = rule.onNodeWithTag("undo-toast-undo").getUnclippedBoundsInRoot()
        assertTrue("below", show.top >= text.bottom && undo.top == show.top)
        assertTrue("side by side", show.right <= undo.left)
    }

    // @feature:tasks.undo
    @Test
    @Config(qualifiers = "w800dp-h800dp")
    fun twoButtonsStandBesideAShortTextWithRoom() {
        host(parse(moved), Chrome())
        val text = rule.onNodeWithText("Moved to Work").getUnclippedBoundsInRoot()
        val show = rule.onNodeWithTag("undo-toast-show").getUnclippedBoundsInRoot()
        assertTrue(show.left >= text.right && show.top < text.bottom)
    }

    // @feature:tasks.undo
    @Test
    @Config(qualifiers = "w412dp-h800dp")
    fun swipedSidewaysItsGoneWithItsUndo() {
        val gone = mutableListOf<Long>()
        val undone = mutableListOf<Long>()
        val ui = Chrome()
        host(parse(trashed), ui, { gone += it.undo }, { undone += it.undo })
        rule.onNodeWithTag("undo-toast").assertExists()
        assertTrue("the jump button steps aside", ui.messageUp)
        // Not far: it comes back.
        rule.onNodeWithTag("undo-toast").performTouchInput {
            down(center)
            repeat(4) { moveBy(Offset(12f, 0f), 100) }
            advanceEventTime(500)
            up()
        }
        rule.waitForIdle()
        assertEquals(emptyList<Long>(), gone)
        rule.onNodeWithTag("undo-toast").performTouchInput {
            down(center)
            repeat(6) { moveBy(Offset(-width / 8f, 0f)) }
            up()
        }
        rule.waitForIdle()
        assertEquals(listOf(7L), gone)
        assertEquals(emptyList<Long>(), undone)
        rule.onNodeWithTag("undo-toast").assertDoesNotExist()
        assertFalse(ui.messageUp)
    }

    // TalkBack: said as it comes, and its text has Dismiss.
    // @feature:tasks.undo
    @Test
    fun aScreenReaderSaysItAndCanDismissIt() {
        val gone = mutableListOf<Long>()
        host(parse(trashed), Chrome(), { gone += it.undo })
        rule.onNode(SemanticsMatcher.expectValue(SemanticsProperties.LiveRegion, LiveRegionMode.Polite)).assertExists()
        rule.onNodeWithText("Task moved to the trash").performSemanticsAction(SemanticsActions.Dismiss)
        rule.waitForIdle()
        assertEquals(listOf(7L), gone)
    }
}
