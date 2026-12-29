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
    fun itWaitsForWhatIsTypedToBeSaved() {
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

    // Its own save is merged with a change that waited, which must not show up by itself in between.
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

    // Typed and taken back: nothing is saved, and the change that waited comes after all.
    // @feature:tasks.description
    @Test
    fun aChangeThatWaitedIsShownWhenWhatWasTypedIsTakenBack() {
        draft.writing = true
        draft.typed("one!")
        draft.take("one\n\ntwo")
        draft.typed("one")
        assertEquals(null, draft.flush())
        draft.writing = false
        draft.take("one\n\ntwo")
        assertEquals("one\n\ntwo", draft.shown)
        // But not the text from before a save that hasn't come back yet.
        draft.typed("mine")
        assertEquals("mine", draft.flush())
        draft.typed("mine!")
        draft.typed("mine")
        assertEquals(null, draft.flush())
        draft.take("one\n\ntwo")
        assertEquals("mine", draft.latest)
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

    // Another device goes back to a text this one saved a while ago.
    // @feature:tasks.description
    @Test
    fun aTextSavedHereEarlierIsNewsOnceItsEchoesAreThrough() {
        draft.typed("ticked")
        draft.flush()
        draft.typed("one")
        draft.flush()
        draft.take("ticked")
        assertEquals("a late echo", "one", draft.latest)
        draft.take("one")
        draft.take("ticked")
        assertEquals("ticked", draft.latest)
        assertEquals("ticked", draft.shown)
    }

    // The core may only tell the last of several saves.
    // @feature:tasks.description
    @Test
    fun aSkippedEchoIsNotWaitedFor() {
        for (md in listOf("a", "ab", "abc")) {
            draft.typed(md)
            draft.flush()
        }
        draft.take("abc")
        draft.take("a")
        assertEquals("a", draft.latest)
    }

    // Turned off, the checklist's lines are only in the core's answer: what's typed before it comes must not be saved over it.
    // @feature:tasks.checklist-mode
    @Test
    fun whatIsTypedAfterTheChecklistsToggleIsNotSavedOverItsAnswer() {
        val note = NotesDraft().apply { take("shop", true); writing = true }
        assertEquals("shop", note.handOver())
        note.typed("shop!")
        assertEquals(null, note.flush())
        note.take("shop\n- [ ] milk", false)
        assertEquals("shop\n- [ ] milk", note.latest)
        assertEquals("shop\n- [ ] milk", note.shown)
        assertEquals(null, note.pending)
        // The note is written in as before.
        note.typed("shop\n- [ ] milk!")
        assertEquals("shop\n- [ ] milk!", note.flush())
    }

    // @feature:tasks.checklist-mode
    @Test
    fun aToggleThatIsNeverAnsweredDoesNotKeepWhatIsTyped() {
        draft.handOver()
        draft.typed("one!")
        draft.unanswered()
        assertEquals("one!", draft.flush())
    }

    // Saved after an action took the note over: typed over what that got, a change that waited included.
    // @feature:tasks.checklist-mode
    @Test
    fun whatIsTypedAfterTheHandOverIsOverWhatWasHandedOver() {
        draft.writing = true
        draft.take("two")
        draft.handOver()
        draft.typed("two!")
        draft.unanswered()
        assertEquals("two!", draft.flush())
        assertEquals("two", draft.from)
    }

    // @feature:tasks.checklist-mode
    @Test
    fun aPageLeftRightAfterTheToggleSavesNothingOverItsAnswer() {
        val saved = mutableListOf<String>()
        draft.handOver()
        draft.typed("one!")
        draft.leave { saved += it }
        draft.typed("one!!")
        assertEquals(emptyList<String>(), saved)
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
        assertEquals("two", draft.from)
    }

    // The core merges the two, so the line that waits isn't deleted (xPVCgqqw).
    // @feature:tasks.checklist-mode
    @Test
    fun theChecklistsToggleSaysWhatTheNoteWasTypedOver() {
        draft.typed("one, typed")
        draft.take("one\ntwo")
        assertEquals("one, typed", draft.handOver())
        assertEquals("one", draft.from)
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
