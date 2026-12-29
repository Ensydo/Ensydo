package com.ensydo.nativeapp.screens.groups

import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.test.hasTestTag
import androidx.compose.ui.test.hasText
import androidx.compose.ui.test.isEnabled
import androidx.compose.ui.test.assertTextEquals
import androidx.compose.ui.test.onNodeWithTag
import androidx.compose.ui.test.onNodeWithText
import androidx.compose.ui.test.assertCountEquals
import androidx.compose.ui.test.assertIsDisplayed
import androidx.compose.ui.test.performTouchInput
import androidx.compose.ui.test.swipeUp
import androidx.compose.ui.test.performClick
import androidx.compose.ui.test.performScrollTo
import androidx.compose.ui.test.performScrollToNode
import androidx.compose.ui.test.performTextClearance
import androidx.compose.ui.test.performTextInput
import androidx.compose.ui.test.performTextReplacement
import com.ensydo.nativeapp.core.ScreenSource
import com.ensydo.nativeapp.notes.NotesComposeTest
import com.ensydo.nativeapp.notes.inSight
import com.ensydo.nativeapp.screens.ScreenState
import com.ensydo.nativeapp.ui.Chrome
import com.ensydo.nativeapp.ui.EnsydoTheme
import kotlinx.coroutines.flow.Flow
import kotlinx.coroutines.flow.MutableSharedFlow
import org.json.JSONArray
import org.json.JSONObject
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Test
import java.util.concurrent.CopyOnWriteArrayList

/**
 * Settings › Groups and a group's page send the core's groups events and draw how they end, over
 * the core's sample screen (groups-settings.json): a group made, opened; the owner invites (a
 * changed key trusted, an address without an account invited by email), removes after a
 * confirm, hands it over, ends it; a member leaves with what they shared handed over.
 */
// @feature:groups.manage
class GroupsComposeTest : NotesComposeTest() {
    /** The core: its sample groups, and each event answered at once, as its flows would. */
    private class Fake(val noRoom: Boolean = false) : ScreenSource {
        val sent = CopyOnWriteArrayList<JSONObject>()
        val done = MutableSharedFlow<String>(replay = 64)
        val sharing = MutableSharedFlow<String>(replay = 64)
        override val groupsDone: Flow<String> get() = done
        override val checkins: Flow<String> get() = sharing
        @Volatile private var model = javaClass.getResource("/groups-settings.json")!!.readText()
        private val watching = CopyOnWriteArrayList<() -> Unit>()

        /** Another device named the first group [name]. */
        fun namedElsewhere(name: String) {
            model = JSONObject(model).apply { getJSONArray("groups").getJSONObject(0).put("name", name) }.toString()
            watching.forEach { it() }
        }

        override fun watch(key: String, onChange: () -> Unit): AutoCloseable {
            watching += onChange
            onChange()
            return AutoCloseable { watching -= onChange }
        }

        override fun read(key: String): String? = model

        override fun send(event: () -> JSONObject) {
            val e = event()
            sent.add(e)
            if (e.getString("feature") == "sharing") {
                val contacts = JSONArray().put(JSONObject().put("userId", "u-dan").put("email", "dan@x.test"))
                sharing.tryEmit(
                    JSONObject().put("effect", "sharing").put("op", "done").put("call", JSONObject().put("call", "contacts"))
                        .put("result", JSONObject().put("outcome", "contacts").put("contacts", contacts)).toString(),
                )
                return
            }
            val call = e.getString("event")
            val result = when (call) {
                "create" -> JSONObject().put("outcome", "created").put("id", "g-new")
                "invite" -> when {
                    e.has("trustedFingerprint") -> JSONObject().put("outcome", "invited").put("userId", "u")
                    e.getString("email") == "new@x.test" -> JSONObject().put("outcome", "noAccount").put("email", "new@x.test").put("discovery", true).put("invites", "email")
                    e.getString("email") == "admin@x.test" -> JSONObject().put("outcome", "noAccount").put("email", "admin@x.test").put("discovery", true).put("invites", "admin")
                    e.getString("email") == "nomail@x.test" -> JSONObject().put("outcome", "noAccount").put("email", "nomail@x.test").put("discovery", true).put("invites", "noMail")
                    e.getString("email") == "changed@x.test" ->
                        JSONObject().put("outcome", "keyChanged").put("userId", "u").put("email", "changed@x.test").put("fingerprint", "1234 5678")
                    e.getString("email") == "bob@x.test" -> JSONObject().put("outcome", "failed").put("code", "already_member")
                    else -> JSONObject().put("outcome", "invited").put("userId", "u")
                }
                "inviteByEmail" -> JSONObject().put("outcome", "invitedByEmail").put("via", "email")
                "owned" -> JSONObject().put("outcome", "owned").put("lists", JSONArray().put(JSONObject().put("id", "l1").put("name", "Groceries")))
                "leave" ->
                    if (noRoom) JSONObject().put("outcome", "failed").put("code", "http_413").put("status", 413)
                    else JSONObject().put("outcome", "left").put("kept", JSONArray())
                else -> JSONObject().put("outcome", "done")
            }
            val c = JSONObject().put("call", call).also { if (e.has("group")) it.put("group", e.getString("group")) }
            done.tryEmit(JSONObject().put("effect", "groups").put("op", "done").put("call", c).put("result", result).toString())
        }

        fun events(name: String) = sent.filter { it.optString("feature") == "groups" && it.getString("event") == name }
    }

    private val family get() = model().groups[0]

    private fun model() = GroupsModel.parse(JSONObject(javaClass.getResource("/groups-settings.json")!!.readText()))

    private fun tap(tag: String, i: Int = 0) = rule.onAllNodes(hasTestTag(tag) and inSight, useUnmergedTree = true)[i].performClick()

    private fun type(tag: String, text: String) = rule.onAllNodes(hasTestTag(tag) and inSight, useUnmergedTree = true)[0].performTextInput(text)

    /** Scrolls the page until [tag]'s row is composed. */
    private fun scrollTo(tag: String) = rule.onNodeWithTag("tasks").performScrollToNode(hasTestTag(tag))

    private fun shown(tag: String) = rule.onAllNodes(hasTestTag(tag), useUnmergedTree = true).fetchSemanticsNodes().isNotEmpty()

    private fun list(opened: MutableList<String> = mutableListOf()): Fake {
        val screens = Fake()
        val vm = GroupsViewModel(screens)
        rule.setContent { EnsydoTheme { GroupsScreen(vm, remember { Chrome() }, onBack = {}, onOpen = { opened += it }) } }
        await { count("group-row") == 2 }
        return screens
    }

    private fun page(id: String, backs: MutableList<Unit> = mutableListOf(), noRoom: Boolean = false): Fake {
        val screens = Fake(noRoom)
        val vm = GroupsViewModel(screens)
        rule.setContent { EnsydoTheme { GroupScreen(vm, id, remember { Chrome() }, "https://ensydo.example", onBack = { backs += Unit }) } }
        await { count("group-person") > 0 }
        return screens
    }

    @Test
    fun a_group_is_made_and_a_tap_opens_one() {
        val opened = mutableListOf<String>()
        val screens = list(opened)
        type("new-group-name", "  Neighbours ")
        tap("new-group-create")
        await { screens.events("create").isNotEmpty() }
        assertEquals("Neighbours", screens.events("create").single().getString("name"))
        tap("group-row", 1)
        await { opened.isNotEmpty() }
        assertEquals(model().groups[1].id, opened.single())
    }

    @Test
    fun the_owner_removes_someone_only_once_confirmed() {
        val screens = page(family.id)
        tap("group-role")
        tap("group-remove")
        await { shown("group-confirm") }
        assertTrue(screens.events("remove").isEmpty())
        tap("group-confirm")
        await { screens.events("remove").isNotEmpty() }
        assertEquals(family.people[1].id, screens.events("remove").single().getString("user"))
        assertEquals(family.id, screens.events("remove").single().getString("group"))
    }

    @Test
    fun the_owner_hands_the_group_over_once_confirmed() {
        val screens = page(family.id)
        tap("group-role")
        tap("group-make-owner")
        tap("group-confirm")
        await { screens.events("makeOwner").isNotEmpty() }
        assertEquals(family.people[1].id, screens.events("makeOwner").single().getString("user"))
    }

    @Test
    fun invitations_are_withdrawn() {
        val screens = page(family.id)
        tap("group-withdraw")
        await { screens.events("remove").isNotEmpty() }
        assertEquals(family.people[2].id, screens.events("remove").single().getString("user"))
        // The page is busy until the remove's end arrives (on another thread): a tap before that
        // lands on a disabled button. Wait for it enabled, and tap in the same match.
        val withdraw = hasTestTag("group-pending-withdraw") and isEnabled() and inSight
        await { rule.onAllNodes(withdraw, useUnmergedTree = true).fetchSemanticsNodes().isNotEmpty() }
        rule.onAllNodes(withdraw, useUnmergedTree = true)[0].performClick()
        await { screens.events("withdrawPending").isNotEmpty() }
        assertEquals(family.pending[0].id, screens.events("withdrawPending").single().getString("pending"))
    }

    @Test
    fun a_changed_key_is_trusted_only_when_the_user_says_so() {
        val screens = page(family.id)
        type("group-invite-email", "changed@x.test")
        tap("group-invite")
        await { shown("group-invite-ask-yes") }
        assertEquals(1, screens.events("invite").size)
        tap("group-invite-ask-yes")
        await { screens.events("invite").size == 2 }
        assertEquals("1234 5678", screens.events("invite").last().getString("trustedFingerprint"))
    }

    @Test
    fun an_address_without_an_account_is_invited_by_email() {
        val screens = page(family.id)
        type("group-invite-email", "new@x.test")
        tap("group-invite")
        await { shown("group-invite-ask-yes") }
        tap("group-invite-ask-yes")
        await { screens.events("inviteByEmail").isNotEmpty() }
        val e = screens.events("inviteByEmail").single()
        assertEquals("new@x.test", e.getString("email"))
        assertTrue(e.getString("locale") in setOf("en", "de"))
    }

    // As the list's Share words it (ShareInviteNew.svelte): an invite-only server's admin is asked.
    // @feature:share.invite-by-email
    @Test
    fun an_invite_only_server_asks_its_admin() {
        val screens = page(family.id)
        type("group-invite-email", "admin@x.test")
        tap("group-invite")
        await { shown("group-invite-ask-yes") }
        rule.onNodeWithText("Ask the admin to invite admin@x.test", useUnmergedTree = true).assertExists()
        rule.onNodeWithText("This server is invite-only: its admin decides who joins. Once they're in, the group's invitation goes to them by itself.", useUnmergedTree = true).assertExists()
        tap("group-invite-ask-yes")
        await { screens.events("inviteByEmail").isNotEmpty() }
    }

    // A server that can't send email: its address to pass on, nothing asked or sent.
    // @feature:share.invite-by-email
    @Test
    fun a_server_without_email_gives_its_address_to_pass_on() {
        val screens = page(family.id)
        type("group-invite-email", "nomail@x.test")
        tap("group-invite")
        await { shown("group-invite-no-mail") }
        assertFalse(shown("group-invite-ask"))
        rule.onNodeWithText("No one with a confirmed email nomail@x.test uses Ensydo here yet.", useUnmergedTree = true).assertExists()
        rule.onNodeWithTag("group-invite-address", useUnmergedTree = true).assertTextEquals("https://ensydo.example")
        assertTrue(screens.events("inviteByEmail").isEmpty())
    }

    @Test
    fun someone_in_it_already_is_said_so_and_a_contact_is_invited_with_a_tap() {
        val screens = page(family.id)
        type("group-invite-email", "bob@x.test")
        tap("group-invite")
        await { shown("groups-error") }
        rule.onAllNodes(hasTestTag("group-invite-email") and inSight, useUnmergedTree = true)[0].performTextClearance()
        type("group-invite-email", "dan")
        await { shown("group-suggestion") }
        // (The error above took its place on this small a screen.)
        rule.onNodeWithTag("group-suggestion", useUnmergedTree = true).performScrollTo()
        tap("group-suggestion")
        await { screens.events("invite").any { it.getString("email") == "dan@x.test" } }
    }

    @Test
    fun the_owner_renames_and_ends_the_group() {
        val backs = mutableListOf<Unit>()
        val screens = page(family.id, backs)
        scrollTo("group-name")
        rule.onAllNodes(hasTestTag("group-name") and inSight, useUnmergedTree = true)[0].performTextReplacement(" Family and friends ")
        tap("group-rename")
        await { screens.events("rename").isNotEmpty() }
        assertEquals("Family and friends", screens.events("rename").single().getString("name"))
        scrollTo("group-end")
        // (Busy until the rename's end arrives, as in invitations_are_withdrawn.)
        val end = hasTestTag("group-end") and isEnabled() and inSight
        await { rule.onAllNodes(end, useUnmergedTree = true).fetchSemanticsNodes().isNotEmpty() }
        rule.onAllNodes(end, useUnmergedTree = true)[0].performClick()
        await { shown("group-confirm") }
        assertTrue(screens.events("end").isEmpty())
        tap("group-confirm")
        await { backs.isNotEmpty() }
        assertEquals(1, screens.events("end").size)
    }

    /** A name left as it was follows another device's, so Rename can't put the old one back (zrVb0iBW). */
    @Test
    fun the_name_field_follows_a_name_from_elsewhere_until_its_typed_in() {
        val screens = page(family.id)
        scrollTo("group-name")
        val field = rule.onAllNodes(hasTestTag("group-name") and inSight, useUnmergedTree = true)[0]
        fun text() = field.fetchSemanticsNode().config[androidx.compose.ui.semantics.SemanticsProperties.EditableText].text
        screens.namedElsewhere("Home crew")
        await { text() == "Home crew" }
        field.performTextReplacement("Ours")
        screens.namedElsewhere("Household")
        rule.waitForIdle()
        assertEquals("Ours", text())
    }

    @Test
    fun a_member_leaves_and_hands_over_what_they_shared() {
        val backs = mutableListOf<Unit>()
        val club = model().groups[1]
        val screens = page(club.id, backs)
        scrollTo("group-leave")
        assertFalse(shown("group-end"))
        tap("group-leave")
        await { shown("group-hand-over") }
        tap("group-hand-over")
        tap("group-leave-confirm")
        await { backs.isNotEmpty() }
        val leave = screens.events("leave").single()
        assertEquals(listOf("l1"), List(leave.getJSONArray("handOver").length()) { leave.getJSONArray("handOver").getString(it) })
    }

    @Test
    fun a_member_whose_owner_has_no_room_stays_in_the_group() {
        val backs = mutableListOf<Unit>()
        val club = model().groups[1]
        val screens = page(club.id, backs, noRoom = true)
        scrollTo("group-leave")
        tap("group-leave")
        await { shown("group-hand-over") }
        tap("group-hand-over")
        tap("group-leave-confirm")
        await { screens.events("leave").isNotEmpty() }
        await {
            rule.onAllNodes(hasTestTag("groups-error") and hasText("bob", substring = true), useUnmergedTree = true)
                .fetchSemanticsNodes().isNotEmpty()
        }
        assertTrue(backs.isEmpty())
    }

    /** Someone who can't be managed is words, no button that does nothing (eTJgNVCf). */
    @Test
    fun a_member_without_a_menu_is_no_button() {
        page(family.id)
        val rows = rule.onAllNodes(hasTestTag("group-person")).fetchSemanticsNodes()
        val managed = family.people.count { it.canManage }
        fun presses(n: androidx.compose.ui.semantics.SemanticsNode): Boolean =
            n.config.contains(androidx.compose.ui.semantics.SemanticsActions.OnLongClick) || n.children.any(::presses)
        assertTrue(managed in 1 until rows.size)
        assertEquals(managed, rows.count(::presses))
    }

    // Far down the page it came above what's in sight: nobody saw it, and TalkBack said nothing.
    @Test
    @org.robolectric.annotation.Config(qualifiers = "w360dp-h480dp-xhdpi")
    fun everyFailureOnAGroupsPageComesIntoSight() {
        val model = model()
        var ui by mutableStateOf(GroupsUi())
        val actions = GroupsViewModel(Fake())
        rule.setContent { EnsydoTheme { GroupContent(ScreenState.Ready(model), model.groups[0].id, ui, actions, remember { Chrome() }, null) {} } }
        comesIntoSight("tasks", "group-end", { ui }) { ui = it }
    }

    @Test
    @org.robolectric.annotation.Config(qualifiers = "w360dp-h480dp-xhdpi")
    fun everyFailureOnTheListOfGroupsComesIntoSight() {
        val model = model().let { m -> m.copy(groups = List(12) { m.groups[0].copy(id = "g$it") }) }
        var ui by mutableStateOf(GroupsUi())
        val actions = GroupsViewModel(Fake())
        rule.setContent { EnsydoTheme { GroupsContent(ScreenState.Ready(model), ui, actions, remember { Chrome() }, {}) {} } }
        comesIntoSight("tasks", "new-group-name", { ui }) { ui = it }
    }

    /** Each error twice in a row, the second without the page ever being told the first is over. */
    private fun comesIntoSight(page: String, last: String, ui: () -> GroupsUi, set: (GroupsUi) -> Unit) {
        val error = hasTestTag("groups-error") and inSight
        for (e in GroupsError.entries.flatMap { listOf(it, it) }) {
            rule.onNodeWithTag(page).performTouchInput { repeat(4) { swipeUp() } }
            rule.waitForIdle()
            rule.onNodeWithTag(last, useUnmergedTree = true).assertIsDisplayed()
            rule.onAllNodes(error).assertCountEquals(0)
            rule.runOnIdle { set(ui().copy(error = e, failures = ui().failures + 1)) }
            rule.waitForIdle()
            rule.onNode(error).assertExists("$e")
        }
    }
}
