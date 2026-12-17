package com.ensydo.nativeapp.screens.routines

import androidx.compose.ui.test.assertCountEquals
import androidx.compose.ui.test.onAllNodesWithTag
import androidx.compose.ui.test.onNodeWithTag
import androidx.compose.ui.test.performClick
import androidx.compose.ui.test.performScrollTo
import com.ensydo.nativeapp.notes.NotesComposeTest
import com.ensydo.nativeapp.screens.ScreenState
import com.ensydo.nativeapp.ui.EnsydoTheme
import org.json.JSONObject
import org.junit.Assert.assertEquals
import org.junit.Assert.assertNull
import org.junit.Test

/** A routine's people in its details, from the core's sample (src/test/resources/routine-people.json). */
class RoutinePeopleTest : NotesComposeTest() {
    private val joins = mutableListOf<Boolean>()

    private fun open(key: String, edit: (RoutineDetailsModel) -> RoutineDetailsModel = { it }) {
        val model = edit(peopleSample(key))
        rule.setContent { EnsydoTheme { RoutineDetails(ScreenState.Ready(model), onShare = {}, onJoin = { joins += it }) } }
        // The core's model is in before anything is asserted.
        rule.waitUntil { rule.onAllNodesWithTag("routine-details").fetchSemanticsNodes().isNotEmpty() }
    }

    @Test
    fun the_core_says_whom_its_shared_with_and_who_did_what() {
        val t = peopleSample("together")
        assertEquals(listOf("alex"), t.sharedWith.map { it.id })
        assertNull(t.owner)
        val p = t.people!!
        assertEquals("together" to "Home", p.mode to p.list)
        assertEquals(7, p.days.size)
        assertEquals(listOf("me" to 1.0), p.days[0].people.map { it.person.id to it.count })
        assertEquals(listOf("me", "alex"), p.byPerson.map { it.person.id })
        val e = peopleSample("each").people!!
        assertEquals(listOf("me"), e.joined.map { it.person.id })
        assertEquals(7, e.joined[0].week.size)
        assertEquals(listOf("alex"), e.notIn.map { it.id })
        assertEquals(true, e.canLeave)
    }

    // @feature:habits.details
    @Test
    fun together_shows_the_last_days_and_who_checked_in() {
        open("together")
        rule.onAllNodesWithTag("routine-people-day").assertCountEquals(7)
        rule.onAllNodesWithTag("routine-day-person").assertCountEquals(1)
    }

    // @feature:habits.details
    @Test
    fun leave_goes_to_the_core() {
        open("each")
        rule.onAllNodesWithTag("routine-person").assertCountEquals(1)
        rule.onNodeWithTag("routine-leave").performScrollTo().performClick()
        assertEquals(listOf(false), joins)
    }

    // @feature:habits.details
    @Test
    fun join_goes_to_the_core() {
        // Left: the user is not in, with Join at the top and in their row.
        open("each") { it.copy(routine = it.routine.copy(takesPart = false), people = it.people!!.copy(joined = emptyList(), notIn = listOf(it.people!!.joined[0].person) + it.people!!.notIn, canLeave = false)) }
        rule.onNodeWithTag("routine-join-top").performClick()
        rule.onNodeWithTag("routine-join").performScrollTo().performClick()
        assertEquals(listOf(true, true), joins)
    }

    // @feature:habits.details
    @Test
    fun a_watched_routine_says_whose_it_is_and_offers_no_join() {
        open("together") { it.copy(routine = it.routine.copy(watching = true), owner = "Sam", people = null, sharedWith = emptyList()) }
        rule.onNodeWithTag("routine-watch-note").assertExists()
        rule.onAllNodesWithTag("routine-join-top").assertCountEquals(0)
        rule.onAllNodesWithTag("routine-share-open").assertCountEquals(0)
    }
}

/** The core's details from src/test/resources/routine-people.json: `together` or `each`. */
internal fun peopleSample(key: String): RoutineDetailsModel =
    RoutineDetailsModel.parse(JSONObject(RoutinePeopleTest::class.java.getResource("/routine-people.json")!!.readText()).getJSONObject(key))
