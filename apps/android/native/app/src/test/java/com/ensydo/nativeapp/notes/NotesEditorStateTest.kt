package com.ensydo.nativeapp.notes

import kotlinx.coroutines.launch
import org.junit.Assert.assertEquals
import org.junit.Assert.assertNotNull
import org.junit.Assert.assertNull
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner

/** The state machine's order with a fake core and executors the test drives by hand. */
@RunWith(RobolectricTestRunner::class)
class NotesEditorStateTest {
    private val core = FakeNotesCore()
    private val worker = ManualExecutor()
    private val mainQueue = ArrayDeque<Runnable>()
    private val heard = mutableListOf<String>()
    private var clock = 1_000L

    private fun state(markdown: String = "hello", core: NotesCore = this.core) =
        NotesEditorState(core, markdown, { heard += it }, worker, { mainQueue.addLast(it) }, { clock })

    private fun settle() {
        while (worker.queue.isNotEmpty() || mainQueue.isNotEmpty()) {
            worker.runAll()
            while (mainQueue.isNotEmpty()) mainQueue.removeFirst().run()
        }
    }

    @Test
    fun theCoreOpensTheNoteOffTheCallersThreadAndNothingIsSaved() {
        val s = state()
        assertNull(s.model.value)
        assertEquals(1, worker.queue.size)
        settle()
        assertEquals("hello", s.model.value?.rows?.single()?.text)
        assertEquals(emptyList<String>(), heard)
    }

    /** BKr3qkJU: a move among a table's cells saved the note the core's way. */
    @Test
    fun aKeyThatOnlyMovesTheCaretSavesNothing() {
        val s = state("* a", FakeNotesCore(moves = { true }))
        settle()
        s.send(listOf(0), EditOp.Arrow(CellDir.Right, 1))
        settle()
        assertEquals(emptyList<String>(), heard)
        assertEquals("* a", s.model.value?.markdown)
    }

    @Test
    fun anEditIsAnsweredAndHeardOnce() {
        val s = state()
        settle()
        s.send(listOf(0), EditOp.Replace(5, 5, "!"))
        settle()
        assertEquals("edit1", s.model.value?.rows?.single()?.text)
        assertEquals(listOf("md1"), heard)
    }

    @Test
    fun editsRunInOrderEachOnItsPredecessorsDocumentAndOnlyTheLastAnswerShows() {
        val s = state()
        settle()
        s.send(listOf(0), EditOp.Replace(5, 5, "a"))
        s.send(listOf(0), EditOp.Replace(6, 6, "b"))
        s.send(listOf(0), EditOp.Enter(7))
        settle()
        assertEquals(listOf("""{"n":0}""", """{"n":1}""", """{"n":2}"""), core.calls.map { it.first })
        assertEquals(
            listOf("replace", "replace", "enter"),
            core.calls.map { org.json.JSONObject(it.third).getString("op") },
        )
        assertEquals(4, s.model.value?.seq) // 1 opened it, 2 to 4 are the edits
        assertEquals("edit3", s.model.value?.rows?.single()?.text)
        // The stale answers never showed and never reached the owner.
        assertEquals(listOf("md3"), heard)
    }

    // An answer a newer edit overtook isn't heard, so who waits for what's typed waits for that one too.
    // @feature:tasks.description
    @Test
    fun settledWaitsForTheEditsSentWhileItWaits() {
        val s = state()
        settle()
        s.send(listOf(0), EditOp.Replace(5, 5, "a"))
        var settled = false
        val wait = kotlinx.coroutines.CoroutineScope(kotlinx.coroutines.Dispatchers.Unconfined).launch { s.settled(); settled = true }
        s.send(listOf(0), EditOp.Replace(6, 6, "b"))
        // The first round: "a"'s answer, dropped, and the wait's own turn.
        repeat(2) { worker.queue.removeFirst().run() }
        while (mainQueue.isNotEmpty()) mainQueue.removeFirst().run()
        assertEquals(false, settled)
        assertEquals(emptyList<String>(), heard)
        settle()
        assertEquals(true, settled)
        assertEquals(listOf("md2"), heard)
        wait.cancel()
    }

    @Test
    fun anAnswerThatARacingEditOvertookIsDropped() {
        val s = state()
        settle()
        s.send(listOf(0), EditOp.Replace(5, 5, "a"))
        worker.runAll() // the core answered, the answer waits to reach the main thread
        s.send(listOf(0), EditOp.Replace(6, 6, "b")) // typed meanwhile
        while (mainQueue.isNotEmpty()) mainQueue.removeFirst().run()
        // Still the opened note: the field keeps what was typed until the answer counting both.
        assertEquals("hello", s.model.value?.rows?.single()?.text)
        assertEquals(3, s.latest)
        settle()
        assertEquals("edit2", s.model.value?.rows?.single()?.text)
        assertEquals(listOf("md2"), heard)
    }

    @Test
    fun aKeystrokeTypedWhileEnterIsInFlightLandsInTheNewRow() {
        // Enter (edit 1) moves the caret to row [1] at 0; the "x" was typed in row [0] before the answer.
        val c = FakeNotesCore(caretAfter = { n -> if (n == 1) listOf(1) to 0 else listOf(1) to n }, rowsAfter = { listOf(Triple(listOf(0), "a", false), Triple(listOf(1), "b", false)) })
        val s = state(core = c)
        settle()
        s.send(listOf(0), EditOp.Enter(5), basis = 1)
        s.send(listOf(0), EditOp.Replace(5, 5, "x"), basis = 1)
        s.send(listOf(0), EditOp.Replace(6, 6, "y"), basis = 1)
        settle()
        val carets = c.calls.map { org.json.JSONObject(it.second) }
        val edits = c.calls.map { org.json.JSONObject(it.third) }
        assertEquals(listOf(listOf(0), listOf(1), listOf(1)), carets.map { listOf(it.getJSONArray("path").getInt(0)) })
        // "x" goes to the caret the Enter left (0 of the new row), "y" to where "x" left it.
        assertEquals(0, edits[1].getInt("from"))
        assertEquals("x", edits[1].getString("text"))
        assertEquals(2, edits[2].getInt("from"))
        assertEquals("y", edits[2].getString("text"))
    }

    @Test
    fun anEditFromAnotherRowIsLeftWhereItWasWhenNothingWasInFlight() {
        val c = FakeNotesCore(caretAfter = { listOf(1) to 0 })
        val s = state(core = c)
        settle()
        s.send(listOf(0), EditOp.Replace(0, 0, "a"), basis = 1)
        settle()
        s.send(listOf(2), EditOp.Replace(3, 3, "b"), basis = 1) // the user tapped into another row
        settle()
        assertEquals(2, org.json.JSONObject(c.calls.last().second).getJSONArray("path").getInt(0))
        assertEquals(3, org.json.JSONObject(c.calls.last().third).getInt("from"))
    }

    @Test
    fun editsBeforeTheCaretIsKnownAreMadeAtTheCaretOfTheAnswer() {
        assertEquals(EditOp.Replace(4, 4, "x"), EditOp.Replace(9, 9, "x").atCaret(4, "abcdef"))
        assertEquals(EditOp.Replace(2, 4, ""), EditOp.Replace(7, 9, "").atCaret(4, "abcdef"))
        assertEquals(EditOp.Replace(3, 4, ""), EditOp.Backspace.atCaret(4, "abcdef"))
        assertEquals(EditOp.Backspace, EditOp.Backspace.atCaret(0, "abcdef"))
        // A deletion at the row's start is Backspace there.
        assertEquals(EditOp.Backspace, EditOp.Replace(1, 2, "").atCaret(0, "abcdef"))
        // Back over a surrogate pair whole: 😀 is two units.
        assertEquals(EditOp.Replace(1, 3, ""), EditOp.Backspace.atCaret(3, "a\uD83D\uDE00"))
        assertEquals(EditOp.Enter(4), EditOp.Enter(9).atCaret(4, "abcdef"))
    }

    @Test
    fun theCaretOfTheStoredMarksGoesBackToTheCoreOnlyForItsRow() {
        val s = state()
        settle()
        s.send(listOf(0), EditOp.Replace(0, 0, "x"))
        settle()
        s.send(listOf(0), EditOp.Replace(1, 1, "y"))
        settle()
        val caret = org.json.JSONObject(core.calls.last().second)
        assertEquals(1, caret.getInt("offset"))
        assertEquals(0, caret.getJSONArray("path").getInt(0))
    }

    @Test
    fun aRefusedEditShowsTheNoteAsItWasAndSavesNothing() {
        val s = state(core = FakeNotesCore(fail = { true }))
        settle()
        s.send(listOf(0), EditOp.Backspace)
        settle()
        assertEquals("hello", s.model.value?.rows?.single()?.text)
        assertEquals(2, s.model.value?.seq)
        assertEquals(emptyList<String>(), heard)
    }

    @Test
    fun reloadingTheSameMarkdownDoesNothingButAnotherReopens() {
        val s = state()
        settle()
        s.reload("hello")
        assertEquals(0, worker.queue.size)
        s.reload("other")
        settle()
        assertEquals("other", s.model.value?.rows?.single()?.text)
        assertEquals(emptyList<String>(), heard)
    }

    @Test
    fun theMarkdownTheOwnerHasIsNotHeardAgain() {
        val s = state("md1")
        settle()
        s.send(listOf(0), EditOp.Replace(0, 0, "x")) // the fake answers md1: what the owner has
        settle()
        assertNotNull(s.model.value)
        assertEquals(emptyList<String>(), heard)
        s.send(listOf(0), EditOp.Replace(0, 0, "x"))
        settle()
        assertEquals(listOf("md2"), heard)
    }

    // The user typed "x" in A, tapped C and typed "y", before the answer to "x": "y" is C's.
    @Test
    fun aKeystrokeInAnotherRowTheUserWentToIsNotRedirected() {
        val c = FakeNotesCore(caretAfter = { listOf(1) to 4 })
        val s = state(core = c)
        settle()
        s.send(listOf(0), EditOp.Replace(2, 2, "x"), basis = 1)
        s.send(listOf(2), EditOp.Replace(5, 5, "y"), basis = 1)
        settle()
        assertEquals(2, org.json.JSONObject(c.calls.last().second).getJSONArray("path").getInt(0))
        assertEquals(5, org.json.JSONObject(c.calls.last().third).getInt("from"))
    }

    @Test
    fun aTickIsNeverRedirected() {
        val c = FakeNotesCore(caretAfter = { listOf(1) to 0 })
        val s = state(core = c)
        settle()
        s.send(listOf(0), EditOp.Enter(1), basis = 1)
        s.send(listOf(0), EditOp.ToggleCheck, basis = 1)
        settle()
        assertEquals(0, org.json.JSONObject(c.calls.last().second).getJSONArray("path").getInt(0))
    }

    // The answer to Enter is published, but the field of the old row hasn't taken it (basis 1 of 2).
    @Test
    fun aKeystrokeInAFieldThatHasNotTakenTheNewestAnswerLandsInTheCaretsRow() {
        val c = FakeNotesCore(caretAfter = { listOf(1) to 0 }, rowsAfter = { listOf(Triple(listOf(0), "a", false), Triple(listOf(1), "b", false)) })
        val s = state(core = c)
        settle()
        s.send(listOf(0), EditOp.Enter(3), basis = 1)
        settle()
        s.send(listOf(0), EditOp.Replace(3, 3, "x"), basis = 1)
        settle()
        assertEquals(1, org.json.JSONObject(c.calls.last().second).getJSONArray("path").getInt(0))
        assertEquals(0, org.json.JSONObject(c.calls.last().third).getInt("from"))
        // The same field after it took the answer (basis 2) is where the user put the caret.
        s.send(listOf(0), EditOp.Replace(3, 3, "y"), basis = s.model.value!!.seq)
        settle()
        assertEquals(0, org.json.JSONObject(c.calls.last().second).getJSONArray("path").getInt(0))
    }

    @Test
    fun aKeystrokeLandsInACodeRowTheCaretMovedInto() {
        val c = FakeNotesCore(
            caretAfter = { listOf(1) to 0 },
            rowsAfter = { listOf(Triple(listOf(0), "p", false), Triple(listOf(1), "code", true)) },
        )
        val s = state(core = c)
        settle()
        s.send(listOf(0), EditOp.Backspace, basis = 1) // the core moved the caret into the code
        settle()
        s.send(listOf(0), EditOp.Replace(1, 1, "x"), basis = 1)
        settle()
        assertEquals(2, c.calls.size)
        assertEquals(1, org.json.JSONObject(c.calls.last().second).getJSONArray("path").getInt(0))
    }

    // Tab into a cell selects its text; what is typed before the core's answer reaches the field replaces it.
    // @feature:tasks.description
    @Test
    fun aKeystrokeAfterTabReplacesTheSelectedTextOfTheNextCell() {
        val c = FakeNotesCore(
            caretAfter = { listOf(1) to 2 },
            anchorAfter = { 0 },
            rowsAfter = { listOf(Triple(listOf(0), "a", false), Triple(listOf(1), "b2", false)) },
        )
        val s = state(core = c)
        settle()
        s.send(listOf(0), EditOp.Tab(1), basis = 1)
        settle()
        s.send(listOf(0), EditOp.Replace(1, 1, "x"), basis = 1)
        settle()
        val last = org.json.JSONObject(c.calls.last().third)
        assertEquals(0, last.getInt("from"))
        assertEquals(2, last.getInt("to"))
        assertEquals(listOf(1), org.json.JSONObject(c.calls.last().second).getJSONArray("path").let { listOf(it.getInt(0)) })
    }

    @Test
    fun aLateReloadOfAnEarlierMarkdownIsIgnored() {
        val s = state("md0")
        settle()
        s.send(listOf(0), EditOp.Replace(0, 0, "x"))
        settle() // heard md1
        s.reload("md0") // the owner's echo of the first value
        s.reload("md1")
        assertEquals(0, worker.queue.size)
        s.reload("elsewhere")
        assertEquals(1, worker.queue.size)
    }

    @Test
    fun editsWithinHalfASecondInTheCaretsRowAreOneStepToUndo() {
        val s = state()
        settle()
        s.send(listOf(0), EditOp.Replace(5, 5, "a"))
        clock += 300
        s.send(listOf(0), EditOp.Replace(6, 6, "b"))
        clock += 600 // a pause: a new step
        s.send(listOf(0), EditOp.Replace(7, 7, "c"))
        settle()
        assertEquals("edit3", s.model.value?.rows?.single()?.text)

        s.undo()
        settle()
        assertEquals("edit2", s.model.value?.rows?.single()?.text)
        assertEquals(s.latest, s.model.value?.seq) // the fields take it
        s.undo()
        settle()
        assertEquals("hello", s.model.value?.rows?.single()?.text)
        assertEquals(listOf("md3", "md2", "hello"), heard) // the answers overtaken never reached the owner
        // Nothing left to undo: the note stays.
        s.undo()
        settle()
        assertEquals("hello", s.model.value?.rows?.single()?.text)
        assertEquals(3, heard.size)

        s.redo()
        settle()
        assertEquals("edit2", s.model.value?.rows?.single()?.text)
        s.redo()
        settle()
        assertEquals("edit3", s.model.value?.rows?.single()?.text)
        assertEquals("md3", heard.last())
    }

    @Test
    fun anEditInAnotherRowStartsAStepAndANewEditDropsTheRedo() {
        val s = state()
        settle()
        s.send(listOf(0), EditOp.Replace(5, 5, "a")) // leaves the caret in row 0
        clock += 100
        s.send(listOf(1), EditOp.Replace(0, 0, "b")) // another row: a step of its own
        settle()
        s.undo()
        settle()
        assertEquals("edit1", s.model.value?.rows?.single()?.text)
        // Typed after the undo: built on what the undo put back, and nothing is left to redo.
        s.send(listOf(0), EditOp.Replace(5, 5, "c"))
        settle()
        assertEquals("{\"n\":1}", core.calls.last().first)
        s.redo()
        settle()
        assertEquals("edit2", s.model.value?.rows?.single()?.text)
        s.undo()
        settle()
        assertEquals("edit1", s.model.value?.rows?.single()?.text)
    }

    @Test
    fun aRefusedEditIsNoStepAndANoteFromOutsideForgetsThem() {
        val s = state(core = FakeNotesCore(fail = { it == 2 }))
        settle()
        s.send(listOf(0), EditOp.Replace(5, 5, "a"))
        clock += 1_000
        s.send(listOf(0), EditOp.Replace(6, 6, "b")) // refused
        settle()
        s.undo()
        settle()
        assertEquals("hello", s.model.value?.rows?.single()?.text)

        s.reload("other")
        settle()
        s.redo()
        settle()
        assertEquals("other", s.model.value?.rows?.single()?.text)
    }

    // A range of table cells is the core's: its keys are made at its head (where the core's caret is),
    // with the range's anchor, whatever field sent them; a copy reads it, a cut then empties it.
    // @feature:tasks.description
    @Test
    fun aRangeOfCellsKeysGoToItsHeadAndACopyAndCutReadIt() {
        val head = listOf(0, 1, 1, 0)
        val core = FakeNotesCore(caretAfter = { head to 0 }, cellsAfter = { n -> if (n <= 2) listOf(0, 0) else null })
        val s = state(core = core)
        settle()
        s.send(listOf(0, 0, 0, 0), EditOp.SelectCells(CellDir.Right, 1))
        settle()
        assertEquals(NoteCellRange(listOf(0), 0, 0, 1, 1), s.model.value?.cells)
        assertEquals(listOf(0, 0), s.model.value?.caret?.cells)
        // Sent from the cell the range started in: made at its head, with its anchor.
        s.send(listOf(0, 0, 0, 0), EditOp.ToggleMark("bold"))
        settle()
        val caret = org.json.JSONObject(core.calls.last().second)
        assertEquals("[0,1,1,0]", caret.getJSONArray("path").toString())
        assertEquals("[0,0]", caret.getJSONArray("cells").toString())
        assertEquals("""{"op":"toggleMark","mark":"bold"}""", core.calls.last().third)
        val copied = mutableListOf<Pair<String, String?>>()
        s.copyCells(cut = true) { text, html -> copied += text to html }
        settle()
        // The cells' text, and their HTML table beside it.
        assertEquals(listOf("copied" to "<table>copied</table>"), copied)
        assertEquals("""{"op":"cut"}""", core.calls.last().third)
        assertEquals("[0,0]", org.json.JSONObject(core.calls.last().second).getJSONArray("cells").toString())
        assertNull(s.model.value?.cells)
    }

    // HTML longer than the core reads is left out of a paste: its text goes alone.
    // @feature:tasks.description
    @Test
    fun aPastesHtmlOverTheCoresLimitIsLeftOut() {
        val most = "a".repeat(MAX_PASTE_HTML)
        assertEquals(most, pastableHtml(most))
        assertNull(pastableHtml(most + "a"))
        assertNull(pastableHtml(null))
    }

    // A paste sends the clipboard's HTML beside its text when it has some (the core decides what it is).
    // @feature:tasks.description
    @Test
    fun aPasteSendsTheClipboardsHtmlBesideItsText() {
        val core = FakeNotesCore()
        val s = state(core = core)
        settle()
        s.send(listOf(0), EditOp.Paste("a\tb", 0, "<table><tr><td>a</td><td>b</td></tr></table>"))
        settle()
        assertEquals(
            """{"op":"paste","text":"a\tb","html":"<table><tr><td>a<\/td><td>b<\/td><\/tr><\/table>"}""",
            core.calls.last().third,
        )
        s.send(listOf(0), EditOp.Paste("x", 0))
        settle()
        assertEquals("""{"op":"paste","text":"x"}""", core.calls.last().third)
    }

    // Putting the caret elsewhere drops the range: it isn't drawn, and Backspace is the text's again.
    // @feature:tasks.description
    @Test
    fun aRangeOfCellsGoesWhenTheCaretIsPutElsewhere() {
        val head = listOf(0, 1, 1, 0)
        val core = FakeNotesCore(caretAfter = { head to 0 }, cellsAfter = { n -> if (n == 1) listOf(0, 0) else null })
        val s = state(core = core)
        settle()
        s.send(listOf(0, 0, 0, 0), EditOp.SelectCells(CellDir.Right, 1))
        settle()
        assertNotNull(s.model.value?.cells)
        s.dropCells()
        settle()
        assertNull(s.model.value?.cells)
        assertNull(s.model.value?.caret?.cells)
        s.send(head, EditOp.Backspace)
        settle()
        assertEquals(false, org.json.JSONObject(core.calls.last().second).has("cells"))
        s.copyCells(cut = false) { _, _ -> }
        settle()
        assertEquals(emptyList<String>(), core.copies)
    }

    // An arrow onto a picture: the core selects it as a node, and the next keys (typing over it, an
    // arrow, a copy and a cut) go back with it; putting the caret elsewhere drops it.
    // @feature:tasks.description
    @Test
    fun aPictureSelectedAsANodeGoesBackWithTheNextEdit() {
        val core = FakeNotesCore(caretAfter = { listOf(0) to 4 }, anchorAfter = { n -> if (n == 1 || n == 2) 3 else null }, nodeAfter = { it == 1 || it == 2 })
        val s = state(core = core)
        settle()
        s.send(listOf(0), EditOp.Arrow(CellDir.Right, 3))
        settle()
        assertEquals("""{"op":"arrow","dir":"right"}""", core.calls.last().third)
        assertEquals(3, s.model.value?.caret?.nodeAnchor)
        // An arrow on it is made at the core's caret, whatever offset the field said.
        s.send(listOf(0), EditOp.Arrow(CellDir.Left, 0))
        settle()
        val arrow = org.json.JSONObject(core.calls.last().second)
        assertEquals(4, arrow.getInt("offset"))
        assertEquals(3, arrow.getInt("anchor"))
        assertEquals(true, arrow.getBoolean("node"))
        val copied = mutableListOf<Pair<String, String?>>()
        s.copyCells(cut = true) { text, html -> copied += text to html }
        settle()
        // A picture is copied as its words only.
        assertEquals(listOf<Pair<String, String?>>("copied" to null), copied)
        assertEquals(true, org.json.JSONObject(core.copies.last()).getBoolean("node"))
        assertEquals("""{"op":"cut"}""", core.calls.last().third)
        val cut = org.json.JSONObject(core.calls.last().second)
        assertEquals(true, cut.getBoolean("node"))
        // Made at the core's caret (anchor + 1), not at the cut's own offset 0, or the core would drop it.
        assertEquals(4, cut.getInt("offset"))
        assertEquals(3, cut.getInt("anchor"))
        assertEquals(false, s.model.value?.caret?.node)
    }

    // @feature:tasks.description
    @Test
    fun aPictureSelectedAsANodeGoesWhenTheCaretIsPutElsewhere() {
        val core = FakeNotesCore(caretAfter = { listOf(0) to 4 }, anchorAfter = { 3 }, nodeAfter = { it == 1 })
        val s = state(core = core)
        settle()
        s.send(listOf(0), EditOp.Arrow(CellDir.Right, 3))
        settle()
        assertEquals(true, s.model.value?.caret?.node)
        s.dropCells()
        settle()
        assertEquals(false, s.model.value?.caret?.node)
        s.send(listOf(0), EditOp.Replace(1, 1, "x"))
        settle()
        assertEquals(false, org.json.JSONObject(core.calls.last().second).has("node"))
        s.copyCells(cut = false) { _, _ -> }
        settle()
        assertEquals(emptyList<String>(), core.copies)
    }

    // An input rule the core ran (`**a**`): its undo goes back with the next edit in the caret's row,
    // and a Backspace typed in the text from before the rule's answer is made before the core's caret.
    // @feature:tasks.description
    @Test
    fun anInputRulesUndoGoesBackWithTheNextBackspace() {
        val undo = """{"at":[0],"index":0,"count":1,"nodes":[],"path":[0],"from":4,"to":4,"text":"*","after":1}"""
        val core = FakeNotesCore(
            caretAfter = { listOf(0) to 1 },
            rowsAfter = { listOf(Triple(listOf(0), "a", false)) },
            undoAfter = { n -> undo.takeIf { n == 1 } },
        )
        val s = state(core = core)
        settle()
        s.send(listOf(0), EditOp.Replace(4, 4, "*"), basis = 1)
        settle()
        assertEquals(org.json.JSONObject(undo).toString(), s.model.value?.caret?.undo)
        // Typed in the field that still showed `**a*`: made before the core's caret, with the undo.
        s.send(listOf(0), EditOp.Replace(4, 5, ""), basis = 1)
        settle()
        val sent = org.json.JSONObject(core.calls.last().second)
        assertEquals(1, sent.getJSONObject("undo").getInt("after"))
        val edit = org.json.JSONObject(core.calls.last().third)
        assertEquals(0, edit.getInt("from"))
        assertEquals(1, edit.getInt("to"))
        // The answer ran no rule: the next edit has none to undo.
        assertNull(s.model.value?.caret?.undo)
    }

    // A moved caret, an undo or a redo: Backspace no longer undoes the rule.
    // @feature:tasks.description
    @Test
    fun anInputRulesUndoGoesWhenTheCaretMovesOrHistoryStepsBack() {
        val undo = """{"at":[],"index":0,"count":1,"nodes":[],"path":[0],"from":1,"to":1,"text":" ","after":0}"""
        val core = FakeNotesCore(caretAfter = { listOf(0) to 0 }, undoAfter = { undo })
        val s = state(core = core)
        settle()
        s.send(listOf(0), EditOp.Replace(1, 1, " "))
        settle()
        assertNotNull(s.model.value?.caret?.undo)
        s.dropCells()
        settle()
        assertNull(s.model.value?.caret?.undo)
        s.send(listOf(0), EditOp.Replace(1, 1, " "))
        settle()
        clock += 1_000
        s.send(listOf(0), EditOp.Replace(1, 1, " "))
        settle()
        assertNotNull(s.model.value?.caret?.undo)
        s.undo()
        settle()
        assertNull(s.model.value?.caret?.undo)
        s.send(listOf(0), EditOp.Backspace)
        settle()
        assertEquals(false, org.json.JSONObject(core.calls.last().second).has("undo"))
    }
}
