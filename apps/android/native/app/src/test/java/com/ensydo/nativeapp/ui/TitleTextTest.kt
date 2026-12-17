package com.ensydo.nativeapp.ui

import com.ensydo.nativeapp.notes.LinkedTask
import com.ensydo.nativeapp.screens.TitleLink
import com.ensydo.nativeapp.screens.list.ListModel
import com.ensydo.nativeapp.screens.today.TodayModel
import org.json.JSONObject
import org.junit.Assert.assertEquals
import org.junit.Assert.assertTrue
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner

/** A title's links as a row draws them (the web's `TitleText.svelte`), from the core's JSON. */
@RunWith(RobolectricTestRunner::class)
class TitleTextTest {
    private val c = EnsydoColors(false)
    private val title = "See https://app.ensydo.com/t/Tr1pPl4n and [docs](https://x.org)"
    private val links =
        """[{"from":4,"to":37,"text":"https://app.ensydo.com/t/Tr1pPl4n","url":"https://app.ensydo.com/t/Tr1pPl4n","bare":true,"task":"Tr1pPl4n"},""" +
            """{"from":42,"to":63,"text":"docs","url":"https://x.org/"}]"""
    private val linked = """[{"code":"Tr1pPl4n","id":"taskTr1pPl4n","title":"Plan the route","done":false,"listId":"list1"}]"""

    private fun task(id: String, title: String, links: String?) =
        """{"id":"$id","listId":"l","listName":"L","kind":"task","title":${JSONObject.quote(title)},"done":false""" +
            (links?.let { ""","titleLinks":$it""" } ?: "") + "}"

    private fun list(linkedTasks: String?) = JSONObject(
        """{"screen":"list","id":"l","name":"Work","options":{"group":"none","sort":"manual","dir":"asc","doneMode":"off"},""" +
            """"parts":[{"key":"none","head":null,"open":2,"rows":[""" +
            """{"depth":0,"task":${task("a", title, links)}},{"depth":0,"task":${task("b", "Plain", null)}}]}]""" +
            (linkedTasks?.let { ""","linkedTasks":$it""" } ?: "") + "}",
    )

    // @feature:tasks.task-links
    @Test
    fun aListsRowsCarryTheirTitlesLinksWithTheTasksTheyLinkTo() {
        val rows = ListModel.parse(list(linked)).parts.single().rows.map { it.task }
        val (chip, docs) = rows[0].links
        assertEquals(TitleLink(4, 37, "https://app.ensydo.com/t/Tr1pPl4n", "Tr1pPl4n", true, LinkedTask("Tr1pPl4n", "taskTr1pPl4n", "Plan the route", false, "list1")), chip)
        assertEquals(TitleLink(42, 63, "docs"), docs)
        assertTrue(rows[1].links.isEmpty())
    }

    // @feature:tasks.task-links
    @Test
    fun todaysRowsToo() {
        val today = JSONObject(
            """{"today":"2026-12-15","pinned":[${task("a", title, links)}],"nextDayAt":null,"linkedTasks":$linked}""",
        )
        val row = TodayModel.parse(today).groups.flatMap { it.rows }.single { it.id == "a" }
        assertEquals("Plan the route", row.links[0].linked?.title)
    }

    // @feature:tasks.task-links
    @Test
    fun aChipShowsTheTasksTitleWhenItsTextIsItsAddressAndLinksTheirText() {
        val rows = ListModel.parse(list(linked)).parts.single().rows.map { it.task }
        assertEquals("See  ▢ Plan the route  and docs", titleText(title, rows[0].links, c, "Untitled").text)
        // A link to a task this device doesn't have: its code.
        val unknown = ListModel.parse(list(null)).parts.single().rows[0].task
        assertEquals("See  ▢ Tr1pPl4n  and docs", titleText(title, unknown.links, c, "Untitled").text)
        // A link with its own text keeps it, as a chip; an untitled task is Untitled; a done one ticked.
        val named = listOf(TitleLink(0, 5, "plan", "Tr1pPl4n", false, LinkedTask("Tr1pPl4n", "t", "", true)))
        assertEquals(" ☑ plan  x", titleText("[x]() x", named, c, "Untitled").text)
        val untitled = listOf(TitleLink(0, 5, "u", "Tr1pPl4n", true, LinkedTask("Tr1pPl4n", "t", " ", false)))
        assertEquals(" ▢ Untitled  x", titleText("[x]() x", untitled, c, "Untitled").text)
    }
}
