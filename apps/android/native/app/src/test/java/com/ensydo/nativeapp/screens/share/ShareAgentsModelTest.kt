package com.ensydo.nativeapp.screens.share

import com.ensydo.nativeapp.screens.settings.AgentRow
import org.json.JSONObject
import org.junit.Assert.assertEquals
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner

/** Which agents the share sheet offers, and which flow's end it waits for. */
@RunWith(RobolectricTestRunner::class)
class ShareAgentsModelTest {
    private fun agent(id: String, name: String = "") = AgentRow(id, name, emptyList(), null)

    private val people = SharePeople.parse(SharePeopleFixtures.owner())

    @Test
    fun the_agents_offered_are_those_not_in_the_list_and_only_to_someone_who_may_invite() {
        val agents = listOf(agent("a1", "Helper"), agent("a2", "Claude"), agent("u4"))
        // a1 is in the list, u4 invited.
        assertEquals(listOf("a2"), ShareAgentsState.addable(agents, people, canInvite = true).map { it.id })
        assertEquals(emptyList<AgentRow>(), ShareAgentsState.addable(agents, people, canInvite = false))
        assertEquals(emptyList<AgentRow>(), ShareAgentsState.addable(null, people, canInvite = true))
        assertEquals(emptyList<AgentRow>(), ShareAgentsState.addable(agents, SharePeople(), canInvite = true))
    }

    @Test
    fun only_the_lists_own_invite_agent_ends_the_wait() {
        val busy = ShareAgentsState(busy = true)
        fun done(call: String, list: String, outcome: JSONObject) = SharingDone.parse(
            JSONObject().put("effect", "sharing").put("op", "done").put("call", JSONObject().put("call", call).put("list", list)).put("result", outcome).toString(),
        )!!
        val invited = JSONObject().put("outcome", "invited").put("userId", "a2")
        val failed = JSONObject().put("outcome", "failed").put("code", "no_key")
        assertEquals(busy, busy.after(done("invite", "l1", invited), "l1"))
        assertEquals(busy, busy.after(done("inviteAgent", "l2", invited), "l1"))
        assertEquals(ShareAgentsState(), busy.after(done("inviteAgent", "l1", invited), "l1"))
        assertEquals(ShareAgentsState(failed = true), busy.after(done("inviteAgent", "l1", failed), "l1"))
    }
}
