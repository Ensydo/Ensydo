package com.ensydo.nativeapp.screens.search

import com.ensydo.nativeapp.ui.ListGlyph
import com.ensydo.nativeapp.ui.LucidePaths
import com.ensydo.nativeapp.ui.lucide.Inbox
import org.json.JSONObject
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner

/** The core's search model (crates/ensydo-core `screens/search.rs`) read into Kotlin values. */
@RunWith(RobolectricTestRunner::class)
class SearchModelTest {
    private fun row(id: String, title: String, done: Boolean = false) =
        """{"id":"$id","listId":"inbox","listName":"Inbox","kind":"task","title":"$title","done":$done,"cancelled":false,"hasNotes":false,"priority":0,"pinned":false,"start":null,"deadline":null,"missed":false,"overdue":false,"evening":false,"someday":false,"repeats":false,"reminds":false,"progress":null}"""

    // @feature:search.search
    @Test
    fun readsWhatATypedSearchFound() {
        val json = """{"screen":"search","query":"milk",
            "tasks":[
              {"row":${row("a", "Buy milk")},"title":[{"start":4,"end":8}],"context":null,"more":0},
              {"row":${row("b", "Shop", true)},"title":[],"context":{"source":{"kind":"checklist","done":true},"text":"oat milk","ranges":[{"start":4,"end":8}]},"more":2},
              {"row":${row("c", "Call")},"title":[],"context":{"source":{"kind":"comment","author":"u2","at":"2026-12-01T10:00:00.000Z","name":"Bob","you":false,"ago":{"count":2,"unit":"day"}},"text":"milk?","ranges":[{"start":0,"end":4}]},"more":0},
              {"row":${row("d", "Scan")},"title":[],"context":{"source":{"kind":"file","name":"milk.pdf"},"text":"milk.pdf","ranges":[{"start":0,"end":4}]},"more":0}
            ],
            "hiddenTasks":0,
            "lists":[{"id":"l1","name":"Groceries","section":"Milk","icon":{"kind":"emoji","emoji":"🥛"},"color":"green","inbox":false}],
            "tags":["milk"],"hiddenTags":0,"recent":false}"""
        val m = SearchModel.parse(JSONObject(json))
        assertEquals("milk", m.query)
        assertFalse(m.recent)
        assertFalse(m.none)
        assertEquals(listOf("a", "b", "c", "d"), m.tasks.map { it.task.id })
        assertEquals(listOf(Mark(4, 8)), m.tasks[0].marks)
        assertEquals(null, m.tasks[0].context)
        assertTrue(m.tasks[1].task.done)
        assertEquals(Context(Source.Checklist(true), "oat milk", listOf(Mark(4, 8))), m.tasks[1].context)
        assertEquals(2, m.tasks[1].more)
        assertEquals(Source.Comment("u2", "2026-12-01T10:00:00.000Z", "Bob", false, Ago(2, Ago.Unit.Day)), m.tasks[2].context?.source)
        assertEquals(Source.File("milk.pdf"), m.tasks[3].context?.source)
        assertEquals(listOf(ListHit("l1", "Groceries", "Milk", HitMark(ListGlyph.Emoji("🥛"), "green", inbox = false))), m.lists)
        assertEquals(listOf("milk"), m.tags)
    }

    // @feature:search.by-meaning
    @Test
    fun readsTheTasksRelatedByMeaningAfterTheFoundOnes() {
        val json = """{"screen":"search","query":"groceries","tasks":[],"hiddenTasks":0,"lists":[],"tags":[],"hiddenTags":0,"recent":false,
            "related":[{"row":${row("m", "Buy milk")}},{"row":${row("e", "Eggs")}}]}"""
        val m = SearchModel.parse(JSONObject(json))
        assertEquals(listOf("m", "e"), m.related.map { it.task.id })
        // No words marked and no reason given (RDDu4kBq).
        assertTrue(m.related.all { it.marks.isEmpty() && it.context == null })
        assertFalse(m.none)
        assertTrue(SearchModel.parse(JSONObject(json).apply { remove("related") }).none)
    }

    /** Who wrote a found comment and the people to filter by come once for the results (the core's `rowPeople`). */
    @Test
    fun hasTheFacesOfTheirPeople() {
        val json = """{"screen":"search","query":"@b","rowPeople":{"u2":{"id":"u2","name":"Bob","you":false,"avatar":{"picture":null,"color":"teal","letters":"B"}}},
            "tasks":[{"row":${row("c", "Call")},"title":[],"context":{"source":{"kind":"comment","author":"u2","at":"","name":"Bob"},"text":"milk","ranges":[]},"more":0}],
            "lists":[],"tags":[],"recent":false,"typing":"person",
            "options":[{"kind":"person","token":"@u2","name":"Bob"},{"kind":"person","token":"@u3","name":"Eve"}]}"""
        val m = SearchModel.parse(JSONObject(json))
        assertEquals("B", (m.tasks.single().context?.source as Source.Comment).face?.letters)
        assertEquals(listOf("teal", null), m.options.map { it.face?.color })
    }

    // @feature:search.recent
    @Test
    fun readsTheRecentTasksWithNothingTyped() {
        val json = """{"screen":"search","query":"","tasks":[{"row":${row("a", "Buy milk")},"title":[],"context":null,"more":0}],
            "hiddenTasks":14,"lists":[],"tags":["home","work"],"hiddenTags":3,"recent":true}"""
        val m = SearchModel.parse(JSONObject(json))
        assertTrue(m.recent)
        assertFalse(m.none)
        assertEquals(14, m.hiddenTasks)
        assertEquals(listOf("home", "work"), m.tags)
    }

    @Test
    fun foundNothingIsNone() {
        val m = SearchModel.parse(JSONObject("""{"screen":"search","query":"zz","tasks":[],"hiddenTasks":0,"lists":[{"id":"l","name":"L","section":null}],"tags":[],"hiddenTags":0,"recent":false}"""))
        assertEquals(null, m.lists[0].section)
        assertFalse(m.none)
        assertTrue(m.copy(lists = emptyList()).none)
    }

    // @feature:search.filters
    @Test
    fun readsTheFiltersAndWhatCanFollowTheOneBeingTyped() {
        val json = """{"screen":"search","query":"#travel @me is:","tasks":[],"hiddenTasks":0,"lists":[],"tags":[],"hiddenTags":0,
            "recent":false,
            "filters":[{"kind":"tag","token":"#travel","name":"travel","you":false},{"kind":"person","token":"@u1","name":"","you":true}],
            "typing":"status",
            "options":[{"kind":"status","token":"is:open","name":"open","you":false},{"kind":"status","token":"is:done","name":"done","you":false}]}"""
        val m = SearchModel.parse(JSONObject(json))
        assertEquals(
            listOf(FilterOption(FilterKind.Tag, "#travel", "travel"), FilterOption(FilterKind.Person, "@u1", "", you = true)),
            m.filters,
        )
        assertEquals(FilterKind.Status, m.typing)
        assertTrue(m.picking)
        assertEquals(listOf("is:open", "is:done"), m.options.map { it.token })
        // A list on offer has its icon and colour.
        val list = JSONObject("""{"kind":"list","token":"in:l1","name":"","you":false,"mark":{"icon":{"kind":"lucide","name":"inbox"},"color":null,"inbox":true}}""")
        val offered = SearchModel.parse(JSONObject(json).put("options", org.json.JSONArray().put(list))).options.single()
        assertEquals(HitMark(ListGlyph.Lucide(LucidePaths.Inbox), null, inbox = true), offered.mark)
        // The tags' colours, on their filters and on what a task was found by.
        val hit = JSONObject("""{"row":{"id":"a","listId":"l","title":"Pack","done":false,"priority":0,"tags":["Trip"]},"title":[],"more":0,"context":{"source":{"kind":"tag"},"text":"#Trip","ranges":[]}}""")
        val colored = SearchModel.parse(JSONObject(json).put("tagColors", JSONObject("""{"travel":"orange","Trip":"hue:200"}""")).put("tasks", org.json.JSONArray().put(hit)))
        assertEquals("orange", colored.filters.first().color)
        assertEquals(Source.Tag("hue:200"), colored.tasks.single().context?.source)
        assertEquals("hue:200", colored.tagColors["Trip"])
        // A tag being typed still shows what it finds.
        assertFalse(m.copy(typing = FilterKind.Tag).picking)
        // Nothing being typed.
        val none = SearchModel.parse(JSONObject(json).put("typing", JSONObject.NULL).put("options", org.json.JSONArray()))
        assertEquals(null, none.typing)
        assertFalse(none.picking)
    }

    // @feature:search.filters
    @Test
    fun readsTheFiltersTheWordsCouldMean() {
        val json = """{"screen":"search","query":"pack trip to","tasks":[],"hiddenTasks":0,"lists":[],"tags":[],"hiddenTags":0,"recent":false,
            "suggested":[{"kind":"list","token":"in:l1","name":"Trip to Lisbon","you":false,"replaces":2}]}"""
        assertEquals(listOf(Suggestion(FilterOption(FilterKind.List, "in:l1", "Trip to Lisbon"), listOf("trip", "to"))), SearchModel.parse(JSONObject(json)).suggested)
    }

    // @feature:search.filters
    @Test
    fun knowsAPageOfFiltersFromAPrefixTyped() {
        val page = SearchModel.parse(JSONObject("""{"screen":"search","query":"milk #","tasks":[],"hiddenTasks":0,"lists":[],"tags":[],"hiddenTags":0,"recent":false,"typing":"tag"}"""))
        assertEquals(FilterKind.Tag, page.browsed)
        assertTrue(page.browsedBesides("milk"))
        assertFalse(page.browsedBesides("milk #"))
        assertEquals(null, page.copy(query = "milk #tr").browsed)
    }
}
