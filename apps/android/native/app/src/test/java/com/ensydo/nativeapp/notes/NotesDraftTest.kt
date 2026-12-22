package com.ensydo.nativeapp.notes

import org.junit.Assert.assertEquals
import org.junit.Test

/** Which text the editor gets while a note is written here and elsewhere ([NotesDraft]). */
class NotesDraftTest {
    private val draft = NotesDraft().apply { take("one") }

    // @feature:tasks.description
    @Test
    fun aChangeFromElsewhereIsShownWhenNothingIsWritten() {
        draft.take("two")
        assertEquals("two", draft.shown)
        assertEquals("two", draft.latest)
    }

    // @feature:tasks.description
    @Test
    fun itWaitsForWhatIsTypedToBeSavedAndIsThenReplacedByIt() {
        draft.typed("one!")
        draft.take("two")
        assertEquals("one", draft.shown)
        draft.typed("one!!")
        assertEquals("one!!", draft.flush())
        // Saved, and the core hasn't answered yet: the other text must not come back.
        draft.take("two")
        assertEquals("one", draft.shown)
        draft.take("one!!")
        assertEquals("one", draft.shown)
        assertEquals("one!!", draft.latest)
        // A later change is news again.
        draft.take("three")
        assertEquals("three", draft.shown)
    }

    // @feature:tasks.description
    @Test
    fun aSavedTextComesBackOverALaterChange() {
        draft.typed("mine")
        draft.flush()
        draft.take("theirs")
        assertEquals("theirs", draft.shown)
        // The core settled on what was written here.
        draft.take("mine")
        assertEquals("mine", draft.shown)
    }

    // Its own save goes over a change that waited, which must not show up in between.
    // @feature:tasks.description
    @Test
    fun aChangeThatWaitedForASaveIsNotShownAfterIt() {
        draft.typed("one!")
        draft.take("two")
        assertEquals("one!", draft.flush())
        draft.take("two")
        assertEquals("one!", draft.latest)
        assertEquals(1, draft.revision)
    }

    // The other device puts back the text from before what was written here.
    // @feature:tasks.description
    @Test
    fun theTextFromBeforeComesBackFromElsewhere() {
        draft.typed("mine")
        draft.flush()
        draft.take("mine")
        draft.take("one")
        assertEquals("one", draft.latest)
        assertEquals(2, draft.revision)
    }

    // @feature:tasks.description
    @Test
    fun whatTheEditorAnswersAfterItsPageHasGoneIsSaved() {
        val saved = mutableListOf<String>()
        draft.typed("a")
        draft.leave { saved += it }
        draft.typed("ab")
        assertEquals(listOf("a", "ab"), saved)
    }

    // Turned into a checklist, the note may be what it was before the lines were typed.
    // @feature:tasks.checklist-mode
    @Test
    fun theChecklistsToggleShowsItsAnswerEvenWhenItIsTheTextFromBefore() {
        val note = NotesDraft().apply { take("", false) }
        val opened = note.revision
        note.typed("- [ ] milk")
        assertEquals("- [ ] milk", note.handOver())
        note.take("", false)
        assertEquals("- [ ] milk", note.latest)
        note.take("", true)
        assertEquals("", note.latest)
        assertEquals(opened + 1, note.revision)
    }

    // @feature:tasks.checklist-mode
    @Test
    fun theChecklistsToggleStartsFromAChangeThatWaits() {
        draft.writing = true
        draft.take("two")
        assertEquals("one", draft.latest)
        assertEquals("two", draft.handOver())
    }

    // Nothing to answer (no lines in the note): a later change still waits while it's written in.
    // @feature:tasks.checklist-mode
    @Test
    fun afterAToggleThatChangedNothingAChangeStillWaits() {
        draft.handOver()
        draft.take("one", true)
        draft.writing = true
        draft.take("two", true)
        assertEquals("one", draft.latest)
    }
}
