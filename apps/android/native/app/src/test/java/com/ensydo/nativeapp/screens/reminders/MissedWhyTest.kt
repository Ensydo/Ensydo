package com.ensydo.nativeapp.screens.reminders

import androidx.compose.ui.test.hasText
import com.ensydo.nativeapp.notes.NotesComposeTest
import com.ensydo.nativeapp.notes.inSight
import com.ensydo.nativeapp.ui.EnsydoTheme
import org.json.JSONArray
import org.junit.Assert.assertEquals
import org.junit.Test

/**
 * A missed one in For you says when it reminded and why it waits (ReminderRow.svelte's `why`):
 * "9:00 · Planned Today", "Missed Sun, Mon · Deadline Tomorrow", "Routine, open today"; the
 * Reminders tool keeps its own line ("9:00 · Inbox").
 */
class MissedWhyTest : NotesComposeTest() {
    private fun missed(id: String, kind: String, source: String, why: String, occs: String = """["2026-12-15"]""") = """
        {"last":{"id":"$id","at":0,"source":"$source","occ":"2026-12-15","date":"2026-12-15","time":"09:00","kind":"$kind",
          "subject":{"title":"Task $id","habit":${kind == "habit"},"inbox":true,"listName":""},"checkable":true,"snoozable":true,
          "note":{"said":"at","time":"09:00"}},
         "occs":$occs,"seen":false,"today":true,"why":$why}
    """.trimIndent()

    private val all = RemindersModel.missed(
        JSONArray(
            "[" + listOf(
                missed("a", "task", "start", """{"why":"starts","day":{"date":"2026-12-15","time":null,"days":0,"word":"today"}}"""),
                missed("b", "repeat", "deadline", """{"why":"deadline","day":{"date":"2026-12-16","time":null,"days":1,"word":"tomorrow"}}""", """["2026-12-13","2026-12-14"]"""),
                missed("c", "habit", "habit", """{"why":"routine"}"""),
            ).joinToString(",") + "]",
        ),
    )

    // @feature:updates.for-you
    @Test
    fun theCoresWhyIsRead() {
        assertEquals(MissedWhy.Routine, all[2].why)
        assertEquals("tomorrow", (all[1].why as MissedWhy.Deadline).day.word)
    }

    // @feature:updates.for-you
    @Test
    fun forYouSaysWhyEachWaits() {
        rule.setContent { EnsydoTheme { androidx.compose.foundation.layout.Column { all.forEach { MissedRow(it, ReminderActions(), explain = true) } } } }
        rule.onNode(hasText(" · Planned Today", ignoreCase = true) and inSight, useUnmergedTree = true).assertExists()
        rule.onNode(hasText(" · Deadline Tomorrow", ignoreCase = true) and inSight, useUnmergedTree = true).assertExists()
        rule.onNode(hasText(" · Routine, open today") and inSight, useUnmergedTree = true).assertExists()
        // (No list in For you.)
        assertEquals(0, rule.onAllNodes(hasText("Inbox", substring = true), useUnmergedTree = true).fetchSemanticsNodes().size)
    }

    // @feature:reminders.missed
    @Test
    fun theRemindersToolKeepsItsLine() {
        rule.setContent { EnsydoTheme { MissedRow(all[0], ReminderActions()) } }
        rule.onNode(hasText(" · ", substring = true) and hasText("Inbox", substring = true) and inSight, useUnmergedTree = true).assertExists()
    }
}
