package com.ensydo.nativeapp.ui

import com.ensydo.nativeapp.DateFact
import com.ensydo.nativeapp.Progress
import com.ensydo.nativeapp.RowArea
import com.ensydo.nativeapp.RowMark
import com.ensydo.nativeapp.RowWhen
import com.ensydo.nativeapp.TaskRow
import com.ensydo.nativeapp.screens.RowRefs
import com.ensydo.nativeapp.ui.lucide.Inbox
import com.ensydo.nativeapp.ui.lucide.List
import java.util.Locale
import org.json.JSONObject
import org.junit.Assert.assertEquals
import org.junit.Assert.assertNull
import org.junit.Assert.assertNotNull
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner

/** The row's model, words, and list icons, as the web has them. */
@RunWith(RobolectricTestRunner::class)
class TaskRowModelTest {
    private val words = RowWords("Today", "Tomorrow", "Yesterday", { if (it == 1) "1 day left" else "$it days left" }, Locale.UK, hours24 = true)

    @Test
    fun parsesTheCoresRow() {
        val json = JSONObject(
            """{"id":"t1","listId":"l1","listName":"Work","kind":"task","title":"Send it","done":false,"cancelled":false,
            "hasNotes":true,"priority":3,"pinned":false,"start":{"date":"2026-12-15","time":null,"days":-1,"word":"yesterday"},
            "deadline":{"date":"2026-12-18","time":"17:30","days":2,"word":"weekday"},"missed":false,"overdue":true,"evening":false,
            "someday":false,"repeats":true,"reminds":true,"progress":{"done":1,"total":3},"tags":["travel","family"],
            "tagColor":"orange","when":{"deadline":true,"date":{"date":"2026-12-18","time":"17:30","days":2,"word":"weekday"},"said":"date",
            "tone":"plain","repeat":false,"calendar":false,"bell":true,"left":2},"assignee":null,"section":null,"parent":null,"comments":2,"unread":1,"attachments":0}""",
        )
        assertEquals(
            TaskRow(
                id = "t1", title = "Send it", done = false, listId = "l1", listName = "Work", hasNotes = true, priority = 3,
                start = DateFact("2026-12-15", null, -1, "yesterday"), deadline = DateFact("2026-12-18", "17:30", 2, "weekday"), repeats = true,
                reminds = true, progress = Progress(1, 3), tags = listOf("travel", "family"), comments = 2, unread = 1,
                tagColor = "orange",
                `when` = RowWhen(true, DateFact("2026-12-18", "17:30", 2, "weekday"), "date", "plain", repeat = false, calendar = false, bell = true, left = 2),
            ),
            TaskRow.parse(json),
        )
    }

    /** Who it's assigned to comes once for the whole screen (the core's `rowPeople`); a row read again equals the one before, picture and all. */
    // @feature:share.assign
    @Test
    fun knowsWhoItsAssignedTo() {
        val screen = """{"rowPeople":{"u2":{"id":"u2","name":"Bob","you":false,"avatar":{"picture":"data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNkYPhfDwAChwGA60e6kgAAAABJRU5ErkJggg==","color":"teal","letters":"B"}}}}"""
        fun row(who: String) = TaskRow.parse(JSONObject("""{"id":"t1","title":"Dig","done":false,"assignee":$who}"""), RowRefs.of(JSONObject(screen)))
        val bob = row("\"u2\"")
        assertEquals("Bob", bob.who?.name)
        assertNotNull(bob.who?.picture)
        assertEquals(bob, row("\"u2\""))
        assertNull(row("null").who)
        // Someone the screen doesn't say: no face, still assigned.
        assertEquals("u3" to null, row("\"u3\"").let { it.assignee to it.who })
    }

    /** Someone who left a list isn't shown on its tasks (the core's `rowGone`), but is on another list's. */
    // @feature:share.assign
    @Test
    fun leavesOutWhoLeftTheList() {
        val screen = """{"rowPeople":{"u2":{"id":"u2","name":"Bob","you":false,"avatar":{"picture":null,"color":"teal","letters":"B"}}},"rowGone":{"u2":["l1"]}}"""
        fun row(list: String) = TaskRow.parse(JSONObject("""{"id":"t1","title":"Dig","done":false,"listId":"$list","assignee":"u2"}"""), RowRefs.of(JSONObject(screen)))
        assertEquals("u2" to null, row("l1").let { it.assignee to it.who })
        assertEquals("Bob", row("l2").who?.name)
    }

    /** Where a task lives, as the core's row says it (the shapes of `row.rs` `ListMark`, `RowArea`). */
    @Test
    fun parsesWhereATaskLives() {
        fun row(more: String) = TaskRow.parse(JSONObject("""{"id":"t1","title":"Dig","done":false,"listId":"l1","listName":"Beds"$more}"""))
        assertEquals(TaskRow("t1", "Dig", false, "l1", "Beds"), row(""))
        val mark = row(""","listMark":{"icon":{"kind":"emoji","emoji":"🌱"},"color":"green","inbox":false}""").listMark
        assertEquals(RowMark(ListGlyph.Emoji("🌱"), "green", false), mark)
        assertEquals(RowMark(ListGlyph.Lucide(LucidePaths.Inbox), null, true), row(""","listMark":{"icon":{"kind":"lucide","name":"inbox"},"color":null,"inbox":true}""").listMark)
        assertEquals(RowArea("Garden", listName = "Beds > Roses"), row(""","area":{"kind":"named","name":"Garden","listName":"Beds > Roses"}""").area)
        assertEquals(RowArea(null, shared = true), row(""","area":{"kind":"sharedWithYou"}""").area)
        assertEquals(RowArea(null), row(""","area":{"kind":"default"}""").area)
        assertEquals("Spring", row(""","sectionName":"Spring"""").sectionName)
        // The list's colour on its tasks (the core's `tint`, where the list asks for it).
        assertEquals("teal", row(""","tint":"teal"""").tint)
        assertEquals(null, row("").tint)
        assertEquals("", row(""","sectionName":""""").sectionName)
        assertEquals(null, row("").sectionName)
    }

    @Test
    fun wordsDaysAsTheCoreSays() {
        assertEquals("Today", words.day(DateFact("2026-12-16", null, 0, "today")))
        assertEquals("Tomorrow", words.day(DateFact("2026-12-17", null, 1, "tomorrow")))
        assertEquals("Yesterday", words.day(DateFact("2026-12-15", null, -1, "yesterday")))
        assertEquals("Monday", words.day(DateFact("2026-12-21", null, 5, "weekday")))
        assertEquals("26 Dec", words.day(DateFact("2026-12-26", null, 10, "date")))
        assertEquals("3 Jan 2027", words.day(DateFact("2027-01-03", null, 18, "dateWithYear")))
        assertEquals("Today, 09:00", words.due(DateFact("2026-12-16", "09:00", 0, "today")))
    }

    @Test
    fun deadlinesCountDownWhenTheCoreSays() {
        assertEquals("1 day left", words.deadline(DateFact("2026-12-17", null, 1, "tomorrow"), 1))
        assertEquals("2 days left, 17:30", words.deadline(DateFact("2026-12-18", "17:30", 2, "weekday"), 2))
        assertEquals("Today", words.deadline(DateFact("2026-12-16", null, 0, "today"), null))
        assertEquals("24 Dec", words.deadline(DateFact("2026-12-24", null, 8, "date"), null))
    }

    @Test
    fun twelveHourClock() {
        val w = RowWords("", "", "", { "" }, Locale.US, hours24 = false)
        assertEquals("9:05 AM", w.time("09:05"))
        assertEquals("12:00 PM", w.time("12:00"))
        assertEquals("12:30 AM", w.time("00:30"))
    }

    @Test
    fun listIconsAsTheCorePicksThem() {
        fun glyph(json: String) = listGlyph(JSONObject(json))
        assertEquals(ListGlyph.Lucide(LucidePaths.Inbox), glyph("""{"kind":"lucide","name":"inbox"}"""))
        assertEquals(ListGlyph.Lucide(ListIcons.byName.getValue("house")), glyph("""{"kind":"lucide","name":"house"}"""))
        assertEquals(ListGlyph.Emoji("🏕️"), glyph("""{"kind":"emoji","emoji":"🏕️"}"""))
        assertEquals(ListGlyph.Lucide(ListIcons.byName.getValue("eighth-notes")), glyph("""{"kind":"lucide","name":"music"}"""))
        // Not bundled: drawn from the whole set by name (`list` for a name Lucide doesn't know).
        assertEquals(ListGlyph.Named("rocket"), glyph("""{"kind":"lucide","name":"rocket"}"""))
        assertEquals(ListGlyph.Lucide(LucidePaths.List), glyph("""{"kind":"lucide","name":"list"}"""))
    }
}
