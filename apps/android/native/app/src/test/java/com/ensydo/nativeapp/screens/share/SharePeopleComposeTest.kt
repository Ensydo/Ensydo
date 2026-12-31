package com.ensydo.nativeapp.screens.share

import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.test.assertTextContains
import androidx.compose.ui.test.hasTestTag
import androidx.compose.ui.test.isEnabled
import androidx.compose.ui.test.onAllNodesWithTag
import androidx.compose.ui.test.onNodeWithTag
import androidx.compose.ui.test.onNodeWithText
import androidx.compose.ui.test.performClick
import androidx.compose.ui.test.performScrollTo
import androidx.compose.ui.test.performTouchInput
import androidx.compose.ui.test.longClick
import com.ensydo.nativeapp.core.ScreenSource
import com.ensydo.nativeapp.notes.NotesComposeTest
import com.ensydo.nativeapp.ui.EnsydoTheme
import kotlinx.coroutines.flow.Flow
import kotlinx.coroutines.flow.MutableSharedFlow
import org.json.JSONArray
import org.json.JSONObject
import org.junit.Assert.assertEquals
import org.junit.Test
import java.util.concurrent.CopyOnWriteArrayList

/** The Share sheet's people part: it draws the core's members screen and sends the sharing flows the web's ShareDialog does. */
class SharePeopleComposeTest : NotesComposeTest() {
    /** The core: the members screen [members]; records the events and answers each with [answer] (a sharing `done`'s `result`). */
    private class Fake(val members: JSONObject, val answer: (JSONObject) -> JSONObject? = { null }) : ScreenSource {
        val events = CopyOnWriteArrayList<JSONObject>()
        val ends = MutableSharedFlow<String>(extraBufferCapacity = 16)

        override val checkins: Flow<String> = ends

        override fun watch(key: String, onChange: () -> Unit): AutoCloseable {
            onChange()
            return AutoCloseable { }
        }

        override fun read(key: String): String? = if (JSONObject(key).optString("screen") == "members") members.toString() else null

        override fun send(event: () -> JSONObject) {
            val e = event()
            events += e
            if (e.optString("feature") != "sharing") return
            val result = answer(e) ?: return
            val call = JSONObject().put("call", e.getString("event")).put("list", e.optString("list"))
            ends.tryEmit(JSONObject().put("effect", "sharing").put("op", "done").put("call", call).put("result", result).toString())
        }
    }

    private val told = CopyOnWriteArrayList<PeopleDone>()
    private var dismissed = false

    private fun open(screens: Fake) {
        rule.setContent {
            EnsydoTheme {
                var shown by remember { mutableStateOf<String?>("l1") }
                ListShareHost(shown, "Groceries", screens, null, onPeople = { told += it }) {
                    shown = null
                    dismissed = true
                }
            }
        }
    }

    private fun inside(tag: String) = rule.onAllNodes(hasTestTag(tag), useUnmergedTree = true).fetchSemanticsNodes().size

    private fun events(screens: Fake, name: String) = screens.events.filter { it.optString("event") == name }

    // @feature:share.members @feature:share.security-code
    @Test
    fun the_members_invitations_and_a_changed_key_show() {
        open(Fake(SharePeopleFixtures.owner()))
        await { count("share-member") == 3 }
        assertEquals(1, count("share-invited"))
        assertEquals(1, count("share-pending"))
        // Inside the rows, which merge what they hold.
        assertEquals(1, inside("share-agent-badge"))
        assertEquals(1, inside("share-key-changed"))
        // The user's own row has no menu, nor do they leave the list they own.
        // Dave, invited, has one too.
        assertEquals(3, count("share-member-role"))
        assertEquals(0, count("share-leave"))
        rule.onNodeWithText("(you)", useUnmergedTree = true).assertExists()
    }

    // @feature:share.members
    @Test
    fun the_owner_removes_a_member_after_saying_so() {
        val screens = Fake(SharePeopleFixtures.owner()) { JSONObject().put("outcome", "removed").put("wasMember", true) }
        open(screens)
        await { count("share-member-role") == 3 }
        rule.onAllNodesWithTag("share-member-role")[0].performClick()
        rule.onNodeWithTag("share-remove").performClick()
        await { count("share-people-ask") == 1 }
        assertEquals(0, events(screens, "remove").size)
        rule.onNodeWithTag("share-people-ask-yes").performClick()
        await { events(screens, "remove").isNotEmpty() }
        val e = events(screens, "remove").single()
        assertEquals("l1", e.getString("list"))
        assertEquals("u2", e.getString("user"))
    }

    // @feature:share.members
    @Test
    fun lists_the_person_is_still_in_are_named_with_their_owner() {
        val still = JSONArray().put(JSONObject().put("id", "l9").put("name", "Trip").put("ownerId", "u9").put("owner", "Cy"))
            .put(JSONObject().put("id", "l8").put("name", "Home").put("ownerId", "u8").put("owner", "Dee"))
        open(Fake(SharePeopleFixtures.owner()) { JSONObject().put("outcome", "removed").put("wasMember", true).put("stillIn", still) })
        await { count("share-member-role") == 3 }
        rule.onAllNodesWithTag("share-member-role")[0].performClick()
        rule.onNodeWithTag("share-remove").performClick()
        rule.onNodeWithTag("share-people-ask-yes").performClick()
        await { count("share-still-in") == 1 }
        rule.onNodeWithTag("share-still-in").assertTextContains("“Trip” (owner: Cy) and “Home” (owner: Dee). Only", substring = true)
        assertEquals(0, count("share-people-error"))
    }

    // @feature:share.members
    @Test
    fun a_long_press_opens_the_menu_and_hands_the_list_over() {
        val screens = Fake(SharePeopleFixtures.owner()) { JSONObject().put("outcome", "ownerMade").put("along", 0) }
        open(screens)
        await { count("share-member") == 3 }
        rule.onAllNodesWithTag("share-member")[1].performTouchInput { longClick() }
        rule.onNodeWithTag("share-make-owner").performClick()
        rule.onNodeWithTag("share-people-ask-yes").performClick()
        await { told.isNotEmpty() }
        assertEquals("u2", events(screens, "makeOwner").single().getString("user"))
        assertEquals(listOf(PeopleDone.OwnerMade), told.toList())
        assertEquals(false, dismissed)
    }

    // @feature:share.members
    @Test
    fun a_list_the_next_owner_has_no_room_for_stays_and_says_why() {
        val screens = Fake(SharePeopleFixtures.owner()) { JSONObject().put("outcome", "failed").put("code", "no_room").put("status", 413) }
        open(screens)
        await { count("share-member") == 3 }
        rule.onAllNodesWithTag("share-member")[1].performTouchInput { longClick() }
        rule.onNodeWithTag("share-make-owner").performClick()
        rule.onNodeWithTag("share-people-ask-yes").performClick()
        await { count("share-people-error") == 1 }
        rule.onNodeWithTag("share-people-error").assertTextContains("enough room", substring = true)
        assertEquals(0, told.size)
    }

    // @feature:share.withdraw
    @Test
    fun invitations_are_withdrawn() {
        val screens = Fake(SharePeopleFixtures.inviter()) { e ->
            if (e.getString("event") == "withdrawInvite") JSONObject().put("outcome", "withdrawn") else JSONObject().put("outcome", "removed").put("wasMember", false)
        }
        open(screens)
        await { count("share-withdraw") == 1 }
        rule.onNodeWithTag("share-withdraw").performScrollTo().performClick()
        await { events(screens, "remove").isNotEmpty() }
        assertEquals("u4", events(screens, "remove").single().getString("user"))
        // Its button is off until the core's answer to the first one is in.
        await { rule.onAllNodes(hasTestTag("share-pending-withdraw") and isEnabled()).fetchSemanticsNodes().size == 1 }
        rule.onNodeWithTag("share-pending-withdraw").performScrollTo().performClick()
        await { events(screens, "withdrawInvite").isNotEmpty() }
        assertEquals("p1", events(screens, "withdrawInvite").single().getString("pending"))
    }

    // @feature:share.look-only
    @Test
    fun the_owner_says_who_can_only_look() {
        val screens = Fake(SharePeopleFixtures.owner()) { JSONObject().put("outcome", "roleSet") }
        open(screens)
        await { count("share-member-role") == 3 }
        rule.onAllNodesWithTag("share-member-role")[0].assertTextContains("Can change").performClick()
        await { count("role-viewer") == 1 }
        // The one they have now changes nothing.
        rule.onNodeWithTag("role-editor").performClick()
        await { count("role-viewer") == 0 }
        assertEquals(0, events(screens, "setRole").size)
        rule.onAllNodesWithTag("share-member-role")[0].performClick()
        rule.onNodeWithTag("role-viewer").performClick()
        await { events(screens, "setRole").isNotEmpty() }
        val e = events(screens, "setRole").single()
        assertEquals("l1 u2 viewer", listOf("list", "user", "role").joinToString(" ") { e.getString(it) })
    }

    // @feature:share.look-only @feature:share.withdraw
    @Test
    fun the_owner_changes_and_withdraws_open_invitations_from_their_menu() {
        val screens = Fake(SharePeopleFixtures.owner()) { JSONObject().put("outcome", "roleSet") }
        open(screens)
        await { count("share-pending-role") == 1 }
        val free = { tag: String -> rule.onAllNodes(hasTestTag(tag) and isEnabled()).fetchSemanticsNodes().size == 1 }
        rule.onNodeWithTag("share-pending-role").performScrollTo().performClick()
        await { count("role-viewer") == 1 }
        rule.onNodeWithTag("role-viewer").performClick()
        await { events(screens, "setInviteRole").isNotEmpty() }
        val e = events(screens, "setInviteRole").single()
        assertEquals("l1 p1 viewer", listOf("list", "pending", "role").joinToString(" ") { e.getString(it) })
        await { free("share-pending-role") }
        rule.onNodeWithTag("share-pending-role").performScrollTo().performClick()
        await { count("share-pending-withdraw") == 1 }
        rule.onNodeWithTag("share-pending-withdraw").performClick()
        await { events(screens, "withdrawInvite").isNotEmpty() }
        await { free("share-pending-role") }
        // Dave is invited to look, which his menu says.
        rule.onAllNodesWithTag("share-member-role")[2].assertTextContains("Can look").performScrollTo().performClick()
        await { count("share-withdraw") == 1 }
        rule.onNodeWithTag("share-withdraw").performClick()
        await { events(screens, "remove").isNotEmpty() }
        assertEquals("u4", events(screens, "remove").single().getString("user"))
    }

    // @feature:share.look-only
    @Test
    fun an_agent_cant_be_given_more_than_its_person_has() {
        val screens = Fake(SharePeopleFixtures.owner()) { JSONObject().put("outcome", "failed").put("code", "agent_role").put("status", 409) }
        open(screens)
        await { count("share-member-role") == 3 }
        rule.onAllNodesWithTag("share-member-role")[1].performClick()
        rule.onNodeWithTag("role-viewer").performClick()
        await { count("share-people-error") == 1 }
        rule.onNodeWithTag("share-people-error").assertTextContains("the person it works for", substring = true)
    }

    // @feature:share.leave
    @Test
    fun a_member_leaves_and_the_sheet_closes() {
        val screens = Fake(SharePeopleFixtures.member()) { JSONObject().put("outcome", "left") }
        open(screens)
        await { count("share-leave") == 1 }
        assertEquals(0, count("share-member-role"))
        rule.onNodeWithTag("share-leave").performClick()
        await { count("share-people-ask") == 1 }
        rule.onNodeWithText("Its tasks disappear from your devices. Bob Builder can invite you again.").assertExists()
        rule.onNodeWithTag("share-people-ask-yes").performClick()
        await { told.isNotEmpty() }
        assertEquals("l1", events(screens, "leave").single().getString("list"))
        assertEquals(listOf(PeopleDone.Left), told.toList())
        await { dismissed }
    }

    // @feature:share.leave
    @Test
    fun a_failed_leave_says_so_and_keeps_the_sheet() {
        val screens = Fake(SharePeopleFixtures.member()) { JSONObject().put("outcome", "failed").put("code", "offline") }
        open(screens)
        await { count("share-leave") == 1 }
        rule.onNodeWithTag("share-leave").performClick()
        rule.onNodeWithTag("share-people-ask-yes").performClick()
        await { count("share-people-error") == 1 }
        assertEquals(0, told.size)
        assertEquals(false, dismissed)
    }

    // @feature:share.security-code
    @Test
    fun a_tap_shows_the_persons_security_code_and_back_returns() {
        open(Fake(SharePeopleFixtures.owner()))
        await { count("share-member") == 3 }
        rule.onAllNodesWithTag("share-member")[1].performClick()
        await { count("share-person-details") == 1 }
        rule.onNodeWithTag("share-security-code").assertExists()
        rule.onNodeWithTag("share-details-key-changed").assertExists()
        assertEquals(0, count("list-invite"))
        rule.onNodeWithTag("page-back").performClick()
        await { count("list-invite") == 1 && count("share-person-details") == 0 }
    }

    /** Two "Withdraw" on one sheet: each says whose invitation (eTJgNVCf). */
    // @feature:share.members
    @Test
    fun a_withdraw_says_whose_invitation() {
        open(Fake(SharePeopleFixtures.inviter()))
        await { count("share-member") == 2 }
        fun said(tag: String) = rule.onAllNodes(hasTestTag(tag), useUnmergedTree = true).fetchSemanticsNodes().mapNotNull { it.config.getOrElse(androidx.compose.ui.semantics.SemanticsProperties.ContentDescription) { emptyList() }.firstOrNull() }
        assertEquals(listOf("Withdraw the invitation to dave@example.com"), said("share-withdraw"))
        assertEquals(listOf("Withdraw the invitation to erin@example.com"), said("share-pending-withdraw"))
    }
}
