package com.ensydo.nativeapp.screens.share

import androidx.compose.ui.test.assertIsNotEnabled
import androidx.compose.ui.test.hasTestTag
import androidx.compose.ui.test.hasText
import androidx.compose.ui.test.onNodeWithTag
import androidx.compose.ui.test.performClick
import com.ensydo.nativeapp.core.ScreenSource
import com.ensydo.nativeapp.notes.NotesComposeTest
import com.ensydo.nativeapp.notes.inSight
import com.ensydo.nativeapp.ui.EnsydoTheme
import java.util.concurrent.CopyOnWriteArrayList
import kotlinx.coroutines.flow.Flow
import kotlinx.coroutines.flow.MutableSharedFlow
import org.json.JSONObject
import org.junit.Assert.assertEquals
import org.junit.Assert.assertTrue
import org.junit.Test

/**
 * Share requests over the core's invitations screen (share-requests.json, written by the core's
 * test): the sheet for the first one not answered, answered through the core's sharing events,
 * and "Joining …" for the accepted ones.
 */
class ShareRequestsComposeTest : NotesComposeTest() {
    /** The core: its screen is [screen]; records the events and answers each with [answer] (a done's `result`). */
    private class Fake(@Volatile var screen: String, val answer: (JSONObject) -> JSONObject?) : ScreenSource {
        val events = CopyOnWriteArrayList<JSONObject>()
        val ends = MutableSharedFlow<String>(extraBufferCapacity = 16)
        private val watchers = CopyOnWriteArrayList<() -> Unit>()

        override val checkins: Flow<String> = ends
        val groupEnds = MutableSharedFlow<String>(extraBufferCapacity = 16)

        override val groupsDone: Flow<String> = groupEnds

        override fun watch(key: String, onChange: () -> Unit): AutoCloseable {
            watchers += onChange
            onChange()
            return AutoCloseable { watchers -= onChange }
        }

        override fun read(key: String): String? = if (JSONObject(key).optString("screen") == "invitations") screen else null

        override fun send(event: () -> JSONObject) {
            val e = event()
            events += e
            val result = answer(e) ?: return
            // The core's screen follows (an accepted one waits, a declined one goes), then its end.
            if (result.optString("outcome") != "failed") follow(e)
            val group = e.optString("feature") == "groups"
            val call = JSONObject().put("call", e.getString("event")).put(if (group) "invite" else "requestId", id(e))
            (if (group) groupEnds else ends).tryEmit(JSONObject().put("effect", if (group) "groups" else "sharing").put("op", "done").put("call", call).put("result", result).toString())
        }

        /** The request answered: a group's is named `request`. */
        private fun id(e: JSONObject) = e.getString(if (e.optString("feature") == "groups") "request" else "requestId")

        private fun follow(e: JSONObject) {
            val j = JSONObject(screen)
            val rows = j.getJSONArray(if (e.optString("feature") == "groups") "groupRequests" else "requests")
            for (i in rows.length() - 1 downTo 0) {
                val r = rows.getJSONObject(i)
                if (r.getString("requestId") != id(e)) continue
                if (e.getString("event") == "acceptRequest") r.put("accepted", true) else rows.remove(i)
            }
            screen = j.toString()
            watchers.forEach { it() }
        }

        fun events(name: String) = events.filter { it.getString("event") == name }
    }

    private fun sample() = javaClass.getResource("/share-requests.json")!!.readText()

    private val answered = { e: JSONObject ->
        when (e.getString("event")) {
            "acceptRequest" -> JSONObject().put("outcome", "requestAccepted")
            "declineRequest" -> JSONObject().put("outcome", "requestDeclined")
            else -> null
        }
    }

    private fun open(screens: Fake): ShareRequestsViewModel {
        val vm = ShareRequestsViewModel(screens)
        rule.setContent { EnsydoTheme { JoiningBanners(vm); ShareRequestSheet(vm, active = true) } }
        return vm
    }

    @Test
    fun the_cores_sample_reads_as_bobs_request_and_carols_accepted_one() {
        val m = ShareRequestsModel.parse(JSONObject(sample()))
        assertEquals(listOf("r1", "r2"), m.requests.map { it.requestId })
        val (bob, carol) = m.requests
        assertEquals("Bob Builder", bob.name)
        assertEquals("bob@example.com", bob.email)
        assertEquals("9234 2a00 b7b7 38e5 542e f9c6 06eb 586d", bob.fingerprint)
        assertTrue(!bob.accepted && !bob.keyChanged)
        assertTrue(carol.accepted)
    }

    // @feature:share.admin-invite
    @Test
    fun accepting_sends_the_cores_accept_with_the_code_shown_and_then_it_waits_for_the_invitation() {
        val screens = Fake(sample(), answered)
        open(screens)
        await { count("share-request") == 1 }
        assertEquals("Carol's accepted one waits", 1, count("share-request-joining"))
        rule.onNode(hasTestTag("share-request-code") and inSight).assertExists()
        rule.onNode(hasTestTag("share-request-accept") and inSight).performClick()
        await { count("share-request-joining") == 2 }
        val accept = screens.events("acceptRequest").single()
        assertEquals("r1", accept.getString("requestId"))
        assertEquals("the code shown", "9234 2a00 b7b7 38e5 542e f9c6 06eb 586d", accept.getString("expectedFingerprint"))
        // And who, their address, the list and the warning as shown: the core refuses anything else.
        assertEquals("u2", accept.getString("from"))
        assertEquals("bob@example.com", accept.getString("email"))
        assertEquals("l1", accept.getString("spaceId"))
        assertEquals(false, accept.getBoolean("keyChanged"))
        await { count("share-request") == 0 }
    }

    // @feature:share.admin-invite
    @Test
    fun declining_sends_the_cores_decline_and_the_request_goes() {
        val screens = Fake(sample(), answered)
        open(screens)
        await { count("share-request") == 1 }
        rule.onNode(hasTestTag("share-request-decline") and inSight).performClick()
        await { count("share-request") == 0 }
        assertEquals("r1", screens.events("declineRequest").single().getString("requestId"))
        assertTrue(screens.events("acceptRequest").isEmpty())
        assertEquals(1, count("share-request-joining"))
    }

    // @feature:share.admin-invite
    @Test
    fun without_a_security_code_there_is_no_accept() {
        val j = JSONObject(sample())
        j.getJSONArray("requests").getJSONObject(0).put("fingerprint", "")
        val screens = Fake(j.toString(), answered)
        open(screens)
        await { count("share-request") == 1 }
        rule.onNodeWithTag("share-request-accept").assertIsNotEnabled()
    }

    // @feature:share.admin-invite
    @Test
    fun closed_without_an_answer_it_waits_for_the_next_start() {
        val screens = Fake(sample(), answered)
        val vm = ShareRequestsViewModel(screens)
        vm.active(true)
        await { vm.state.value.asking != null }
        vm.later(vm.state.value.asking!!)
        assertEquals(null, vm.state.value.asking)
        assertTrue("nothing answered", screens.events.isEmpty())
        // The next start (a new view model) asks again.
        val next = ShareRequestsViewModel(screens)
        next.active(true)
        await { next.state.value.asking?.requestId == "r1" }
    }

    // @feature:share.admin-invite
    @Test
    fun a_refused_accept_says_who_or_their_key_changed() {
        val screens = Fake(sample()) { JSONObject().put("outcome", "failed").put("code", "key_changed") }
        open(screens)
        await { count("share-request") == 1 }
        rule.onNode(hasTestTag("share-request-accept") and inSight).performClick()
        await { count("share-request-refused") == 1 }
        assertEquals("not the offline words", 0, count("share-request-failed"))
    }

    private fun groupSample() = javaClass.getResource("/invitations-groups.json")!!.readText()

    // @feature:share.groups
    @Test
    fun a_request_to_a_group_is_accepted_as_shown_and_then_waits() {
        val screens = Fake(groupSample(), answered)
        open(screens)
        await { count("share-request") == 1 }
        rule.onNode(hasText("carol.miller wants to add you to a group") and inSight).assertExists()
        rule.onNode(hasTestTag("share-request-accept") and inSight).performClick()
        await { count("share-request-joining") == 1 && count("share-request") == 0 }
        val accept = screens.events("acceptRequest").single()
        assertEquals("groups", accept.getString("feature"))
        assertEquals("q1", accept.getString("request"))
        assertEquals("g2", accept.getString("group"))
        assertEquals("u3", accept.getString("from"))
        assertEquals("carol.miller@example.com", accept.getString("email"))
        assertEquals("9234 2a00 b7b7 38e5 542e f9c6 06eb 586d", accept.getString("expectedFingerprint"))
        assertEquals(false, accept.getBoolean("keyChanged"))
    }

    // @feature:share.groups
    @Test
    fun a_request_to_a_group_is_declined() {
        val screens = Fake(groupSample(), answered)
        open(screens)
        await { count("share-request") == 1 }
        rule.onNode(hasTestTag("share-request-decline") and inSight).performClick()
        await { count("share-request") == 0 }
        val decline = screens.events("declineRequest").single()
        assertEquals(listOf("groups", "q1"), listOf(decline.getString("feature"), decline.getString("request")))
    }

    // @feature:share.admin-invite
    @Test
    fun a_failed_answer_says_so_and_the_request_stays() {
        val screens = Fake(sample()) { JSONObject().put("outcome", "failed").put("code", "failed") }
        open(screens)
        await { count("share-request") == 1 }
        rule.onNode(hasTestTag("share-request-accept") and inSight).performClick()
        await { count("share-request-failed") == 1 }
    }
}
