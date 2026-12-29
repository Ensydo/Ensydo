package com.ensydo.nativeapp.screens.invitations

import androidx.compose.runtime.remember
import com.ensydo.nativeapp.ui.PagePin
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.lazy.rememberLazyListState
import androidx.compose.runtime.CompositionLocalProvider
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.setValue
import androidx.compose.ui.test.hasText
import androidx.compose.ui.test.assertIsNotEnabled
import androidx.compose.ui.test.assertTextContains
import androidx.compose.ui.test.onNodeWithTag
import androidx.compose.ui.test.onRoot
import androidx.compose.ui.test.performClick
import androidx.compose.ui.test.performImeAction
import androidx.compose.ui.test.performTextClearance
import androidx.compose.ui.test.performTextInput
import com.ensydo.nativeapp.core.BrowseArea
import com.ensydo.nativeapp.core.BrowseModel
import com.ensydo.nativeapp.core.BrowsePlace
import com.ensydo.nativeapp.core.ScreenSource
import com.ensydo.nativeapp.notes.NotesComposeTest
import com.ensydo.nativeapp.notes.inSight
import com.ensydo.nativeapp.screens.settings.OwnProfile
import com.ensydo.nativeapp.screens.settings.ProfileChange
import com.ensydo.nativeapp.screens.settings.ProfileSettings
import com.ensydo.nativeapp.ui.Chrome
import com.ensydo.nativeapp.ui.EnsydoTheme
import com.ensydo.nativeapp.ui.LocalColors
import com.ensydo.nativeapp.ui.LucidePaths
import com.ensydo.nativeapp.ui.Page
import com.ensydo.nativeapp.ui.PageHead
import com.ensydo.nativeapp.ui.lucide.List
import java.util.concurrent.CopyOnWriteArrayList
import kotlinx.coroutines.flow.Flow
import kotlinx.coroutines.flow.MutableSharedFlow
import org.json.JSONObject
import org.junit.Assert.assertEquals
import org.junit.Assert.assertTrue
import org.junit.Test

/**
 * The invitations' banner and name sheet over the core's invitations screen (invitations.json,
 * written by the core's test): they send the core's sharing events and follow how each ended.
 */
class InvitationsComposeTest : NotesComposeTest() {
    /** The core: its screen is [screen]; records the events and answers each with [answer] (a done's `result`). */
    private class Fake(var screen: String, val answer: (JSONObject) -> JSONObject?) : ScreenSource {
        val events = CopyOnWriteArrayList<JSONObject>()
        val ends = MutableSharedFlow<String>(extraBufferCapacity = 16)
        private val watchers = CopyOnWriteArrayList<() -> Unit>()

        override val checkins: Flow<String> = ends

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
            val call = JSONObject().put("call", e.getString("event"))
            if (e.has("shareId")) call.put("shareId", e.getString("shareId"))
            ends.tryEmit(JSONObject().put("effect", "sharing").put("op", "done").put("call", call).put("result", result).toString())
        }

        fun events(name: String) = events.filter { it.getString("event") == name }
    }

    /** The core's sample, [rows] of its invitations, openable, asking for a name or not. */
    private fun sample(rows: Int, askName: Boolean): String {
        val j = JSONObject(javaClass.getResource("/invitations.json")!!.readText())
        val all = j.getJSONArray("invitations")
        while (all.length() > rows) all.remove(all.length() - 1)
        for (i in 0 until all.length()) all.getJSONObject(i).put("canAccept", true).put("list", "Groceries")
        return j.put("askName", askName).toString()
    }

    private val synced = CopyOnWriteArrayList<Unit>()

    private fun open(screens: Fake): InvitationsViewModel {
        val vm = InvitationsViewModel(screens) { synced += Unit }
        vm.active(true)
        rule.setContent { EnsydoTheme { Column { InvitationBanner(vm) }; InvitationSheets(vm) } }
        return vm
    }

    private val joined = { e: JSONObject ->
        when (e.getString("event")) {
            "accept" -> JSONObject().put("outcome", "joined").put("spaceId", "l1")
            "decline" -> JSONObject().put("outcome", "declined")
            "updateProfile" -> JSONObject().put("outcome", "profileUpdated").put("spaceId", "p-me")
            else -> null
        }
    }

    // @feature:share.invitations
    @Test
    fun under_a_pages_title_the_banner_stands_in_the_middle() {
        val vm = InvitationsViewModel(Fake(sample(1, askName = false), joined)) {}
        vm.active(true)
        rule.setContent {
            EnsydoTheme {
                CompositionLocalProvider(LocalInvitations provides vm) {
                    Page(PageHead("Inbox", LucidePaths.List, LocalColors.current.foreground), Chrome(), rememberLazyListState()) {}
                }
            }
        }
        await { count("invitation-banner") > 0 }
        val card = rule.onNodeWithTag("invitation-banner", useUnmergedTree = true).fetchSemanticsNode().boundsInRoot
        val page = rule.onRoot().fetchSemanticsNode().boundsInRoot
        assertEquals(card.left, page.right - card.right, 1f)
    }

    /** Under every header, the ones behind a developer switch and Upcoming's pinned one too. */
    // @feature:share.invitations
    @Test
    fun every_header_shows_the_banner_once() {
        val vm = InvitationsViewModel(Fake(sample(1, askName = false), joined)) {}
        vm.active(true)
        var look by mutableStateOf<String?>(null)
        var pinned by mutableStateOf(false)
        rule.setContent {
            EnsydoTheme {
                CompositionLocalProvider(LocalInvitations provides vm) {
                    Page(PageHead("Inbox", LucidePaths.List, LocalColors.current.foreground), remember { Chrome() }, rememberLazyListState(), flat = look, pin = if (pinned) PagePin {} else null) {}
                }
            }
        }
        await { count("invitation-banner") > 0 }
        for (l in listOf(null, "A", "D", "E", "F")) for (p in listOf(false, true)) {
            rule.runOnIdle { look = l; pinned = p }
            rule.waitForIdle()
            assertEquals("header $l, pinned $p", 1, count("invitation-banner"))
        }
    }

    @Test
    fun the_cores_sample_reads_as_two_invitations_asking_a_name() {
        val m = InvitationsModel.parse(JSONObject(javaClass.getResource("/invitations.json")!!.readText()))
        assertEquals(listOf("s1", "s2"), m.invitations.map { it.shareId })
        val (bob, carol) = m.invitations
        assertEquals("Bob Builder", bob.name)
        assertEquals("bob@example.com", bob.shownEmail)
        assertEquals(InviteKind.List, bob.kind)
        assertEquals(false, bob.canAccept)
        assertEquals(InviteKind.Watch, carol.kind)
        assertTrue(carol.opensRoutines)
        assertTrue(m.askName)
        assertEquals("Alice", m.nameGuess)
    }

    // @feature:share.invitations
    @Test
    fun accepting_sends_the_cores_accept_with_the_keys_shown_then_syncs() {
        val screens = Fake(sample(1, askName = false), joined)
        val vm = open(screens)
        await { count("invitation-banner") == 1 }
        rule.onNodeWithTag("invitation-banner-accept").performClick()
        await { synced.size == 1 }
        val accept = screens.events("accept").single()
        assertEquals("s1", accept.getString("shareId"))
        assertEquals("the fingerprint shown", "9234 2a00 b7b7 38e5 542e f9c6 06eb 586d", accept.getString("expectedFingerprint"))
        assertTrue("no fingerprint vouched for", !accept.has("verified"))
        assertEquals("the list shown", "l1", accept.getString("spaceId"))
        // Waits to be opened (OpenAccepted), not told once and lost.
        assertEquals(Opened("l1", false), vm.opened.value)
    }

    // @feature:share.invitations
    @Test
    fun an_accepted_list_opens_once_browse_has_it() {
        val screens = Fake(sample(1, askName = false), joined)
        val vm = InvitationsViewModel(screens) {}
        vm.active(true)
        val opened = CopyOnWriteArrayList<Opened>()
        var browse by mutableStateOf<BrowseModel?>(BrowseModel(null, emptyList(), false))
        rule.setContent { EnsydoTheme { OpenAccepted(vm, browse, syncing = false) { opened += it } } }
        await { vm.state.value.model.invitations.size == 1 }
        vm.accept(vm.state.value.model.invitations.single())
        await { vm.opened.value != null }
        rule.waitForIdle()
        assertTrue("not here yet", opened.isEmpty())
        browse = BrowseModel(null, listOf(BrowseArea(null, null, false, listOf(BrowsePlace("l1", "Groceries", 0, 0)))), false)
        await { opened.isNotEmpty() }
        assertEquals(listOf(Opened("l1", false)), opened.toList())
        assertEquals(null, vm.opened.value)
    }

    // @feature:share.invitations
    @Test
    fun an_accepted_routine_opens_once_the_sync_after_it_ran() {
        val screens = Fake(sample(1, askName = false), joined)
        val vm = InvitationsViewModel(screens) {}
        vm.active(true)
        val opened = CopyOnWriteArrayList<Opened>()
        var syncing by mutableStateOf(false)
        rule.setContent { EnsydoTheme { OpenAccepted(vm, null, syncing) { opened += it } } }
        await { vm.state.value.model.invitations.size == 1 }
        vm.accept(vm.state.value.model.invitations.single().copy(opensRoutines = true))
        await { vm.opened.value != null }
        rule.waitForIdle()
        assertTrue("no sync ran yet", opened.isEmpty())
        syncing = true
        rule.waitForIdle()
        assertTrue("still syncing", opened.isEmpty())
        syncing = false
        await { opened.isNotEmpty() }
        assertEquals(listOf(Opened("l1", true)), opened.toList())
    }

    // @feature:share.invitations
    @Test
    fun an_accepted_list_that_doesnt_come_isnt_opened_later() {
        val screens = Fake(sample(1, askName = false), joined)
        val vm = InvitationsViewModel(screens) {}
        vm.active(true)
        val opened = CopyOnWriteArrayList<Opened>()
        var browse by mutableStateOf<BrowseModel?>(BrowseModel(null, emptyList(), false))
        rule.mainClock.autoAdvance = false
        rule.setContent { EnsydoTheme { OpenAccepted(vm, browse, syncing = false) { opened += it } } }
        await { vm.state.value.model.invitations.size == 1 }
        vm.accept(vm.state.value.model.invitations.single())
        await { vm.opened.value != null }
        // Its wait starts with the next frame.
        rule.mainClock.advanceTimeByFrame()
        rule.mainClock.advanceTimeByFrame()
        rule.waitForIdle()
        rule.mainClock.advanceTimeBy(OPEN_WAIT_MS - 1_000)
        assertTrue("still waiting", vm.opened.value != null)
        rule.mainClock.advanceTimeBy(2_000)
        await { vm.opened.value == null }
        browse = BrowseModel(null, listOf(BrowseArea(null, null, false, listOf(BrowsePlace("l1", "Groceries", 0, 0)))), false)
        rule.mainClock.advanceTimeBy(1_000)
        assertTrue("given up", opened.isEmpty())
    }

    // @feature:share.invitations
    @Test
    fun signing_out_leaves_nothing_of_the_last_accounts_invitations() {
        // The core answers nothing here: the test tells each end itself.
        val screens = Fake(sample(1, askName = true)) { null }
        val vm = open(screens)
        await { count("invitation-banner") == 1 }
        rule.onNodeWithTag("invitation-banner-accept").performClick()
        await { count("name-prompt") == 1 }
        rule.onNodeWithTag("name-prompt-skip").performClick()
        await { screens.events("accept").size == 1 }
        assertEquals("s1", vm.state.value.answering)
        vm.active(false)
        await { count("invitation-banner") == 0 && count("name-prompt") == 0 }
        assertEquals(InvitationsState(), vm.state.value)
        // The last account's accept ends after: nothing opens, nothing fails.
        val call = JSONObject().put("call", "accept").put("shareId", "s1")
        val result = JSONObject().put("outcome", "joined").put("spaceId", "l1")
        assertTrue(screens.ends.tryEmit(JSONObject().put("effect", "sharing").put("op", "done").put("call", call).put("result", result).toString()))
        Thread.sleep(300)
        rule.waitForIdle()
        assertEquals(null, vm.opened.value)
        assertEquals(InvitationsState(), vm.state.value)
        assertTrue("no sync for it", synced.isEmpty())
    }

    // @feature:share.invitations
    @Test
    fun signing_out_drops_the_list_waiting_to_open() {
        val screens = Fake(sample(1, askName = false), joined)
        val vm = open(screens)
        await { count("invitation-banner") == 1 }
        rule.onNodeWithTag("invitation-banner-accept").performClick()
        await { vm.opened.value != null }
        vm.active(false)
        assertEquals(null, vm.opened.value)
    }

    // @feature:share.invitations
    @Test
    fun declining_sends_the_cores_decline() {
        val screens = Fake(sample(1, askName = false), joined)
        open(screens)
        await { count("invitation-banner") == 1 }
        rule.onNodeWithTag("invitation-banner-decline").performClick()
        await { screens.events("decline").size == 1 }
        assertEquals("s1", screens.events("decline").single().getString("shareId"))
        assertTrue(screens.events("accept").isEmpty())
    }

    // @feature:share.invitations
    @Test
    fun several_show_as_one_line_whose_show_lists_them() {
        val screens = Fake(sample(2, askName = false), joined)
        open(screens)
        await { count("invitation-banner-show") == 1 }
        rule.onNodeWithTag("invitation-banner-show").performClick()
        await { count("invitation") == 2 }
    }

    // @feature:share.invitations
    @Test
    fun one_that_cant_be_opened_cant_be_accepted() {
        val j = JSONObject(sample(1, askName = false))
        j.getJSONArray("invitations").getJSONObject(0).put("canAccept", false)
        open(Fake(j.toString(), joined))
        await { count("invitation-banner") == 1 }
        rule.onNodeWithTag("invitation-banner-accept").assertIsNotEnabled()
    }

    // @feature:share.name-prompt
    @Test
    fun without_a_name_accept_asks_for_one_saves_it_then_accepts() {
        val screens = Fake(sample(1, askName = true), joined)
        open(screens)
        await { count("invitation-banner") == 1 }
        rule.onNodeWithTag("invitation-banner-accept").performClick()
        await { count("name-prompt") == 1 }
        assertTrue("nothing accepted yet", screens.events("accept").isEmpty())
        rule.onNodeWithTag("name-prompt-field").performTextClearance()
        rule.onNodeWithTag("name-prompt-field").performTextInput("Alice Liddell")
        rule.onNodeWithTag("name-prompt-save").performClick()
        await { screens.events("accept").size == 1 }
        val named = screens.events("updateProfile").single()
        assertEquals("Alice Liddell", named.getJSONObject("changes").getString("name"))
        assertEquals("s1", screens.events("accept").single().getString("shareId"))
    }

    // @feature:share.name-prompt
    @Test
    fun the_name_can_be_left_out() {
        val screens = Fake(sample(1, askName = true), joined)
        open(screens)
        await { count("invitation-banner") == 1 }
        rule.onNodeWithTag("invitation-banner-accept").performClick()
        await { count("name-prompt") == 1 }
        rule.onNodeWithTag("name-prompt-skip").performClick()
        await { screens.events("accept").size == 1 }
        assertTrue(screens.events("updateProfile").isEmpty())
    }

    // @feature:account.profile
    @Test
    fun settings_profile_waits_for_the_profile() {
        rule.setContent { EnsydoTheme { ProfileSettings(null, { error("saved") }) } }
        rule.onNodeWithTag("profile-name").assertIsNotEnabled()
    }

    // @feature:settings.profile
    @Test
    fun settings_profile_suggests_the_emails_name() {
        rule.setContent { EnsydoTheme { ProfileSettings(OwnProfile(), {}, hint = "alice") } }
        rule.onNode(hasText("alice") and inSight, useUnmergedTree = true).assertExists()
    }

    // @feature:account.profile
    @Test
    fun settings_profile_saves_the_name_on_done() {
        val saved = CopyOnWriteArrayList<ProfileChange>()
        rule.setContent { EnsydoTheme { ProfileSettings(OwnProfile(name = "Alice"), { saved += it }) } }
        rule.onNodeWithTag("profile-name").performTextClearance()
        rule.onNodeWithTag("profile-name").performTextInput("Alice Liddell")
        rule.onNodeWithTag("profile-name").performImeAction()
        await { saved.isNotEmpty() }
        assertEquals(listOf(ProfileChange("name", "Alice Liddell")), saved.toList())
    }

    /** Another device's change comes in while it's typed: that isn't wiped; untouched, it shows. */
    // @feature:account.profile
    @Test
    fun settings_profile_keeps_what_is_being_typed() {
        val saved = CopyOnWriteArrayList<ProfileChange>()
        var profile by mutableStateOf(OwnProfile(name = "Alice"))
        rule.setContent { EnsydoTheme { ProfileSettings(profile, { saved += it }) } }
        profile = OwnProfile(name = "Ada")
        rule.onNodeWithTag("profile-name").assertTextContains("Ada")
        rule.onNodeWithTag("profile-name").performTextClearance()
        rule.onNodeWithTag("profile-name").performTextInput("Alice Liddell")
        profile = OwnProfile(name = "Bob")
        rule.waitForIdle()
        rule.onNodeWithTag("profile-name").performImeAction()
        await { saved.isNotEmpty() }
        assertEquals(listOf(ProfileChange("name", "Alice Liddell")), saved.toList())
    }
}
