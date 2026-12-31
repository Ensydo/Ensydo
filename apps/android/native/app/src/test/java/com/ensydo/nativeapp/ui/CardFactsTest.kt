package com.ensydo.nativeapp.ui

import com.ensydo.nativeapp.CardFacts
import com.ensydo.nativeapp.CardParent
import com.ensydo.nativeapp.DateFact
import com.ensydo.nativeapp.TaskRow
import com.ensydo.nativeapp.notes.LinkedTask
import com.ensydo.nativeapp.screens.CardModel
import java.util.Locale
import org.json.JSONObject
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner

@RunWith(RobolectricTestRunner::class)
class CardFactsTest {
    private val words = RowWords("Today", "Tomorrow", "Yesterday", { if (it == 1) "1 day left" else "$it days left" }, Locale.UK, hours24 = true)

    private fun card(row: String, `when`: String, more: String = "") = JSONObject(
        """{"row":{"id":"t","title":"T","done":false,"listId":"l","priority":0,"pinned":false,"tags":[],"comments":0,"unread":0,$row},"when":$`when`$more}""",
    )

    @Test
    fun parsesTheCoresCard() {
        val f = CardFacts.parse(
            card(
                """"x":0,"priority":3,"pinned":true,"tags":["home","q3"],"comments":2,"unread":1""",
                """{"day":null,"tone":"late","chip":{"start":{"date":"2026-12-16","time":"16:30","days":1,"word":"tomorrow"},"ends":"17:30","lastDay":null,"someday":false,"deadline":{"date":"2026-12-18","time":null,"days":3,"word":"weekday"},"left":3,"dueBy":false,"repeat":true,"bell":false}}""",
            ),
        )
        assertEquals(3, f.priority)
        assertTrue(f.pinned && f.unread)
        assertEquals(listOf("home", "q3"), f.tags)
        assertEquals(2, f.comments)
        assertEquals("late", f.tone)
        val w = f.whenChip!!
        assertEquals("17:30", w.ends)
        assertEquals(3, w.left)
        assertTrue(w.repeat && !w.bell && !w.dueBy)
        assertFalse(f.isEmpty)
    }

    // @feature:history.trash-note
    @Test
    fun oneInTheTrashSaysSo() {
        val nothing = """{"day":null,"tone":null,"chip":null}"""
        assertTrue(CardFacts.parse(card(""""x":0""", nothing, ""","trashed":true""")).trashed)
        // Left out by the core for any other.
        assertFalse(CardFacts.parse(card(""""x":0""", nothing)).trashed)
    }

    // @feature:tasks.subtasks
    @Test
    fun aSubtaskKnowsItsParent() {
        val nothing = """{"day":null,"tone":null,"chip":null}"""
        val f = CardFacts.parse(card(""""x":0""", nothing, ""","parent":"p","parentTitle":"Plan the trip""""))
        assertEquals(CardParent("p", "Plan the trip"), f.parent)
        // (A line above the title, not a chip.)
        assertTrue(f.isEmpty)
        // Without a title it's one all the same, and a done one's card opens ticked.
        assertEquals(CardParent("p", "", done = true, listId = "l1"), CardFacts.parse(card(""""x":0""", nothing, ""","parent":"p","parentTitle":"","parentDone":true,"parentList":"l1"""")).parent)
        // One that isn't here has no title.
        assertNull(CardFacts.parse(card(""""x":0""", nothing, ""","parent":"p","parentTitle":null""")).parent)
        assertNull(CardFacts.parse(card(""""x":0""", nothing)).parent)
    }

    // @feature:tasks.subtasks
    @Test
    fun aCardOpensItsParentAndItsLinksAsCards() {
        val card = CardModel("Book", "", listOf(LinkedTask("c", "t2", "Pack", false, "l2")), CardFacts(parent = CardParent("p", "Trip", done = true, listId = "l1")))
        assertEquals(TaskRow("p", "Trip", true, "l1"), card.known("p"))
        assertEquals(TaskRow("t2", "Pack", false, "l2"), card.known("t2"))
        assertNull(card.known("t9"))
    }

    @Test
    fun nothingSetIsNoChips() {
        val f = CardFacts.parse(card(""""x":0""", """{"day":null,"tone":null,"chip":null}"""))
        assertNull(f.whenChip)
        assertNull(f.tone)
        assertTrue(f.isEmpty)
    }

    @Test
    fun aStartIsSaidWithItsLength() {
        val start = DateFact("2026-12-16", "16:30", 1, "tomorrow")
        assertEquals("Tomorrow, 16:30–17:30", words.span(start, "17:30", null))
        val allDay = DateFact("2026-12-16", null, 1, "tomorrow")
        assertEquals("Tomorrow – Friday", words.span(allDay, null, DateFact("2026-12-18", null, 3, "weekday")))
        assertEquals("Tomorrow, 16:30", words.span(start, null, null))
    }

    @Test
    fun germanWritesADaySmallInsideASentence() {
        val german = RowWords("Heute", "Morgen", "Gestern", { "" }, Locale.GERMAN, hours24 = true)
        val tomorrow = DateFact("2026-12-16", "09:00", 1, "tomorrow")
        assertEquals("morgen, 09:00", german.dueInText(tomorrow))
        assertEquals("Morgen, 09:00", german.due(tomorrow))
        assertEquals("Freitag", german.dueInText(DateFact("2026-12-18", null, 3, "weekday")))
        assertEquals("Tomorrow, 09:00", words.dueInText(tomorrow))
    }

    // @feature:tasks.assign
    @Test
    fun parsesWhoItsAssignedTo() {
        val none = """{"day":null,"tone":null,"chip":null}"""
        assertNull(CardFacts.parse(card(""""x":0""", none, ""","assignee":null""")).assignee)
        val f = CardFacts.parse(
            card(
                """"x":0""",
                none,
                ""","assignee":{"id":"u2","name":"Sam Lee","you":false,"avatar":{"picture":null,"color":"teal","letters":"SL"}}""",
            ),
        )
        val a = f.assignee!!
        assertEquals(listOf("u2", "Sam Lee", "teal", "SL"), listOf(a.id, a.name, a.color, a.letters))
        assertFalse(a.you)
        assertNull(a.picture)
        assertFalse(f.isEmpty)
    }
}
