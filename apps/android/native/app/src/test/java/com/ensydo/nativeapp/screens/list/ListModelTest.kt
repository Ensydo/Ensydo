package com.ensydo.nativeapp.screens.list

import com.ensydo.nativeapp.core.ShareAsk
import org.json.JSONObject
import com.ensydo.nativeapp.screens.routines.sampleListRoutines
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner

@RunWith(RobolectricTestRunner::class)
class ListModelTest {
    private fun task(id: String, done: Boolean = false) =
        """{"id":"$id","listId":"l","listName":"L","kind":"task","title":"Task $id","done":$done,"cancelled":false,"hasNotes":false,"priority":0,"pinned":false}"""

    private fun row(id: String, section: String? = null, pinned: Boolean = false, depth: Int = 0, done: Boolean = false) =
        """{"section":${section?.let { "\"$it\"" }},"pinned":$pinned,"depth":$depth,"apart":null,"task":${task(id, done)}}"""

    private fun part(key: String, head: String?, rows: List<String>, open: Int) =
        """{"key":"$key","head":${head ?: "null"},"rows":[${rows.joinToString(",")}],"open":$open}"""

    private fun section(id: String, name: String) = """{"kind":"section","id":"$id","name":"$name"}"""

    /** A list as the core publishes it, with [parts] as it cut them. */
    private fun screen(group: String, vararg parts: String, done: String = "[]", mode: String = "off", doneSubtasks: Int = 0, archived: Boolean = false) =
        JSONObject(
            """{"screen":"list","id":"l","name":"Work","description":"","inbox":false,"canAddSection":true,"archived":$archived,"trashed":false,""" +
                """"options":{"group":"$group","sort":"manual","dir":"asc","doneMode":"$mode","groupings":["section","none","due","priority","tag"],""" +
                """"sortings":["manual","due","priority","title","changed"]},"sections":[{"id":"s1","name":"This week"},{"id":"s2","name":"Empty"}],""" +
                """"rows":[],"groups":[],"done":$done,"doneSubtasks":$doneSubtasks,"progress":0,"parts":[${parts.joinToString(",")}]}""",
        )

    // @feature:lists.shopping
    @Test
    fun readsAShoppingListsGroupsAndWhatsOftenBought() {
        val group = """{"kind":"section","id":"s1","name":"Milk and more","group":"dairy"}"""
        val json = screen("section", part("sec:s1", group, listOf(row("1", "s1")), 1), part("sec:s2", section("s2", "Mine"), listOf(row("2", "s2")), 1))
            .put("shopping", true).put("often", org.json.JSONArray(listOf("Butter", "Eggs")))
        val m = ListModel.parse(json)
        assertTrue(m.shopping)
        assertEquals(listOf("Butter", "Eggs"), m.often)
        assertEquals(listOf("dairy", null), m.parts.map { (it.head as PartHead.Section).group })
        val plain = ListModel.parse(screen("section"))
        assertFalse(plain.shopping)
        assertTrue(plain.often.isEmpty())
    }

    // @feature:areas.move-list
    // @feature:areas.share-confirm
    @Test
    fun readsWhatItsMoveToAreaOffers() {
        val json = screen("section", archived = true).put(
            "moveTargets",
            org.json.JSONArray(
                """[{"id":"h","name":"Home","here":true},{"id":"j","name":""},{"id":"f","name":"Family","ask":{"kind":"share"}},""" +
                    """{"id":"c","name":"Club","ask":{"kind":"unshare","area":"Chess"}}]""",
            ),
        )
        assertEquals(
            listOf(
                MoveTarget("h", "Home", here = true),
                MoveTarget("j", ""),
                MoveTarget("f", "Family", ask = ShareAsk.Share),
                MoveTarget("c", "Club", ask = ShareAsk.Unshare("Chess")),
            ),
            ListModel.parse(json).moveTargets,
        )
        assertTrue(ListModel.parse(screen("section")).moveTargets.isEmpty())
    }

    /** A shared list's Notifications level and whether it's someone else's (the core's `notify`, `member`). */
    // @feature:lists.notifications
    @Test
    fun readsItsNotificationsAndWhoseItIs() {
        val shared = ListModel.parse(screen("section").put("notify", "mine").put("member", true))
        assertEquals("mine" to true, shared.notify to shared.member)
        val own = ListModel.parse(screen("section"))
        assertEquals(null to false, own.notify to own.member)
    }

    @Test
    fun readsWhetherItsTheInboxOrArchived() {
        val m = ListModel.parse(screen("section", archived = true))
        assertTrue(m.archived)
        assertTrue(!m.inbox)
        // (the core's `canAddSection`: the board's Add section items follow it)
        assertTrue(m.canAddSection)
    }

    @Test
    fun readsTheCoresPartsAsTheyAre() {
        val m = ListModel.parse(
            screen(
                "section",
                part("pinned", """{"kind":"pinned"}""", listOf(row("p", pinned = true)), 1),
                part("none", null, listOf(row("n")), 1),
                part("sec:s1", section("s1", "This week"), listOf(row("a", "s1"), row("a2", "s1", depth = 1), row("b", "s1")), 2),
                part("sec:s2", """{"kind":"section","id":"s2","name":"Empty","plus":true}""", emptyList(), 0),
            ),
        )
        assertEquals(listOf("pinned", "none", "sec:s1", "sec:s2"), m.parts.map { it.key })
        assertEquals(listOf("a", "a2", "b"), m.parts[2].rows.map { it.task.id })
        assertEquals(listOf(0, 1, 0), m.parts[2].rows.map { it.depth })
        assertEquals(listOf(1, 1, 2, 0), m.parts.map { it.open })
        // (the core's `plus`: an empty section's heading takes + dragged in)
        assertEquals(PartHead.Section("s2", "Empty", plus = true), m.parts[3].head)
        assertEquals(PartHead.Section("s1", "This week"), m.parts[2].head)
        assertNull(m.parts[1].head)
        assertEquals(PartHead.Pinned, m.parts[0].head)
        assertTrue(!m.windowed)
    }

    @Test
    fun theCompletedSectionAndTheCompletedCount() {
        val m = ListModel.parse(
            screen(
                "section",
                part("sec:s1", section("s1", "This week"), listOf(row("a", "s1")), 1),
                part("done", """{"kind":"completed"}""", listOf(row("d1", done = true), row("d2", done = true)), 2),
                done = "[${task("d1", true)},${task("d2", true)}]",
                mode = "section",
                doneSubtasks = 1,
            ),
        )
        assertEquals(PartHead.Completed, m.parts.last().head)
        assertEquals(2, m.parts.last().rows.size)
        assertEquals(2, m.parts.last().open)
        assertEquals(3, m.doneCount)
        assertEquals(DoneMode.Section, m.options.doneMode)
    }

    @Test
    fun otherGroupingsDrawTheCoresGroups() {
        fun group(key: String) = """{"kind":"group","key":$key}"""
        val m = ListModel.parse(
            screen(
                "due",
                part("grp:0", group("""{"kind":"overdue"}"""), listOf(row("o")), 1),
                part("grp:1", group("""{"kind":"day","date":"2026-12-17","days":1}"""), listOf(row("t")), 1),
                part("grp:2", group("""{"kind":"priority","priority":3}"""), emptyList(), 0),
                part("grp:3", null, listOf(row("x")), 1),
            ),
        )
        assertEquals(listOf("grp:0", "grp:1", "grp:2", "grp:3"), m.parts.map { it.key })
        assertEquals(PartHead.Group("overdue", null, 0, 0, null, null), m.parts[0].head)
        assertEquals(1L, (m.parts[1].head as PartHead.Group).days)
        assertEquals(3, (m.parts[2].head as PartHead.Group).priority)
        assertNull(m.parts[3].head)
    }

    @Test
    fun optionsKeepTheCoresOrder() {
        val m = ListModel.parse(screen("section"))
        assertEquals(listOf("manual", "due", "priority", "title", "changed"), m.options.sortings)
        assertEquals(listOf("section", "none", "due", "priority", "tag"), m.options.groupings)
    }

    @Test
    fun aFoldedSectionHidesItsRowsAndMovesTheHeadingIndices() {
        val m = ListModel.parse(
            screen(
                "section",
                part("sec:s1", section("s1", "This week"), listOf(row("a", "s1"), row("b", "s1")), 2),
                part("sec:s2", section("s2", "Empty"), emptyList(), 0),
            ),
        )
        // The page's header, the description and the filter bar, a gap and s1's heading, its two rows, then a gap and s2's heading.
        assertEquals(listOf(4 to "sec:s1", 8 to "sec:s2"), partStarts(m, emptySet()))
        assertEquals(listOf(4 to "sec:s1", 6 to "sec:s2"), partStarts(m, setOf("s1")))
    }

    /** The picked kind of Completed has no tasks: the list isn't empty, its other kind is there. */
    // @feature:tasks.wont-do
    @Test
    fun aListWhoseCompletedShowsNoneOfAKindIsntEmpty() {
        fun starts(split: DoneSplit?) = partStarts(sampleList.copy(parts = listOf(ListPart("done", PartHead.Completed, emptyList(), 0, completed = split))), emptySet()).single().first
        // (An empty list says so in an item of its own above it.)
        assertEquals(starts(null) - 1, starts(DoneSplit(0, 2, DoneKind.Done)))
    }

    // @feature:habits.in-list
    @Test
    fun tasksWithoutAHeadingHaveRoomAfterTheRoutines() {
        val loose = part("none", "null", listOf(row("a")), 1)
        val headed = part("sec:s1", section("s1", "This week"), listOf(row("b", "s1")), 1)
        fun list(vararg parts: String) = ListModel.parse(screen("section", *parts)).copy(routines = sampleListRoutines)
        val n = sampleListRoutines.size
        // Three items above, the routines' heading and rows, the room, then the loose task.
        assertEquals(listOf(3 + 1 + n + 1 to null, 3 + 1 + n + 3 to "sec:s1"), partStarts(list(loose, headed), emptySet()))
        // A heading has its own room, and a list without routines needs none.
        assertFalse(gapAfterRoutines(list(headed)))
        assertFalse(gapAfterRoutines(list()))
        assertFalse(gapAfterRoutines(ListModel.parse(screen("section", loose))))
    }

    /** A long list read by windows: 1 pinned row, 2 loose, This week's 3, Empty; items 3 to 7 read. */
    private val windowed = JSONObject(
        """{"screen":"list","id":"l","name":"Work","description":"","inbox":false,"archived":false,"trashed":false,""" +
            """"options":{"group":"section","sort":"manual","dir":"asc","doneMode":"off","groupings":["section"],"sortings":["manual"]},""" +
            """"sections":[{"id":"s1","name":"This week"},{"id":"s2","name":"Empty"}],"doneSubtasks":1,"progress":0,""" +
            """"count":9,"doneCount":4,"from":3,"parts":[""" +
            """{"key":"pinned","head":{"head":{"kind":"pinned"}},"at":1,"rows":1,"open":1},{"key":"none","head":null,"at":2,"rows":2,"open":2},""" +
            """{"key":"sec:s1","head":{"head":${section("s1", "This week")}},"at":5,"rows":3,"open":2},""" +
            """{"key":"sec:s2","head":{"head":${section("s2", "Empty")}},"at":9,"rows":0,"open":0}],""" +
            """"items":[{"row":${row("n1")}},{"head":${section("s1", "This week")}},{"row":${row("a", "s1")}},{"row":${row("a2", "s1", depth = 1)}}]}""",
    )

    @Test
    fun aLongListReadByWindowsHasEveryPartAndTheWindowsRows() {
        val m = ListModel.parse(windowed)
        assertTrue(m.windowed)
        assertEquals(9, m.count)
        assertEquals(5, m.doneCount)
        assertEquals(listOf("pinned", "none", "sec:s1", "sec:s2"), m.parts.map { it.key })
        assertEquals(listOf(PartHead.Pinned, null, PartHead.Section("s1", "This week"), PartHead.Section("s2", "Empty")), m.parts.map { it.head })
        assertEquals(listOf(1, 2, 5, 9), m.parts.map { it.at })
        assertEquals(listOf(1, 2, 2, 0), m.parts.map { it.open })
        fun ids(p: ListPart) = p.rows.map { if (it.placeholder) "-" else it.task.id + "/" + it.depth }
        assertEquals(listOf("-"), ids(m.parts[0]))
        assertEquals(listOf("-", "n1/0"), ids(m.parts[1]))
        assertEquals(listOf("a/0", "a2/1", "-"), ids(m.parts[2]))
        // Two reads of the same window are equal; another window isn't.
        assertEquals(m, ListModel.parse(JSONObject(windowed.toString())))
        val moved = JSONObject(windowed.toString()).put("from", 4).also { it.getJSONArray("items").remove(0) }
        assertTrue(m != ListModel.parse(moved))
    }

    // @feature:notes.list-description
    @Test
    fun aListsDescriptionComesWithItsScreenReadWholeOrByWindows() {
        assertEquals("", ListModel.parse(windowed).description)
        val described = JSONObject(windowed.toString()).put("description", "Plan for **the week**")
        assertEquals("Plan for **the week**", ListModel.parse(described).description)
        val whole = screen("section", part("none", null, listOf(row("a")), 1)).put("description", "Notes")
        assertEquals("Notes", ListModel.parse(whole).description)
    }

    @Test
    fun theRowsOnScreenAreTheCoresItems() {
        val m = ListModel.parse(windowed)
        // The page: header, description, filters, then Pinned (gap, heading, row, gap), the loose rows, This week (gap, heading, 3 rows), Empty.
        assertEquals(1..3, coreRange(m, emptySet(), 0, 8))
        assertEquals(5..6, coreRange(m, emptySet(), 10, 12))
        // Folded, This week's rows aren't on the page.
        assertNull(coreRange(m, setOf("s1"), 9, 15))
        // Read whole: no items to read around.
        assertNull(coreRange(ListModel.parse(screen("section", part("none", null, listOf(row("a")), 1))), emptySet(), 0, 10))
    }

    // @feature:views.options
    @Test
    fun readsTheViewOptionsAsTheyApplyAndHowTheyStandAgainstTheDefaults() {
        val json = screen("section", part("none", null, listOf(row("n")), 1))
        json.getJSONObject("options").put("lines", 0).put("notes", true)
            .put("view", JSONObject("""{"group":"section","sort":"due","dir":"desc","lines":0,"notes":true}"""))
            .put("reset", JSONObject("""{"group":"none","sort":"manual","dir":"asc"}"""))
            .put("changed", org.json.JSONArray(listOf("sort", "titleLines", "description")))
            .put("lineChoices", org.json.JSONArray(listOf(1, 2, 3, 4, 6, 0)))
            .put("dirApplies", true)
        val o = ListModel.parse(json).options
        assertEquals(listOf(1, 2, 3, 4, 6, 0), o.lineChoices)
        assertTrue(o.dirApplies)
        assertEquals(0, o.lines)
        assertTrue(o.notes)
        assertEquals(ViewConfig("section", "due", "desc", lines = 0, notes = true), o.view)
        assertEquals(ViewConfig("none", "manual", "asc"), o.reset)
        assertEquals(listOf("sort", "titleLines", "description"), o.changed)
    }

    // @feature:views.options
    @Test
    fun withoutTheNewFieldsTheOptionsAreTheCoresDefaults() {
        val o = ListModel.parse(screen("section")).options
        assertEquals(2, o.lines)
        assertTrue(!o.notes)
        assertEquals(ViewConfig("section", "manual", "asc"), o.view)
        assertNull(o.reset)
        assertEquals(emptyList<String>(), o.changed)
    }

    // @feature:views.options
    @Test
    fun aRowCarriesItsDescriptionLineWhenTheCoreGivesOne() {
        val described = row("d").dropLast(1) + ""","description":"Call first · then write"}"""
        val m = ListModel.parse(screen("section", part("none", null, listOf(described, row("n")), 2)))
        assertEquals("Call first · then write", m.parts[0].rows[0].description)
        assertNull(m.parts[0].rows[1].description)
    }
}
