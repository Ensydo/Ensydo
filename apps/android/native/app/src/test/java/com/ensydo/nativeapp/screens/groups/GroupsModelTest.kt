package com.ensydo.nativeapp.screens.groups

import com.ensydo.nativeapp.screens.share.Contact
import com.ensydo.nativeapp.screens.share.InviteMode
import org.json.JSONObject
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner

/** The core's groups screen and the ends of its events, as the shell reads them. */
@RunWith(RobolectricTestRunner::class)
class GroupsModelTest {
    /** The core's sample (groups-settings.json, written by the core's test). */
    private val model = GroupsModel.parse(JSONObject(javaClass.getResource("/groups-settings.json")!!.readText()))

    @Test
    fun the_cores_groups_are_read_in_its_order() {
        assertFalse(model.loading || model.failed || model.offline)
        assertEquals(listOf("Family", "Book club"), model.groups.map { it.name })
        val family = model.groups[0]
        assertTrue(family.mine)
        assertEquals(2, family.count)
        // The owner first, then Bob, then Carol's invitation.
        assertTrue(family.people[0].me && family.people[0].owner)
        assertTrue(family.people[1].canManage && !family.people[1].invited)
        assertTrue(family.people[2].invited && family.people[2].canWithdraw)
        assertEquals("carol@x.test", family.people[2].email)
        assertEquals(listOf("dora@x.test"), family.pending.map { it.email })
        assertTrue(family.pending[0].canWithdraw)
        assertEquals(listOf("Home" to true, "Groceries" to false), family.shared.map { it.name to it.area })
        val club = model.groups[1]
        assertFalse(club.mine)
        assertEquals("bob", club.ownerName)
        assertTrue(club.people.none { it.canManage || it.canWithdraw })
    }

    @Test
    fun the_ends_of_groups_events_are_read() {
        fun done(call: String, result: String) =
            GroupsDone.parse("""{"effect":"groups","op":"done","call":{"call":"$call","group":"g1"},"result":$result}""")!!
        assertEquals(GroupsDone.Outcome.Created("g2"), done("create", """{"outcome":"created","id":"g2"}""").outcome)
        assertEquals("g1", done("invite", """{"outcome":"invited","userId":"u"}""").group)
        assertEquals(
            GroupsDone.Outcome.KeyChanged("bob@x.test", "1234 5678"),
            done("invite", """{"outcome":"keyChanged","userId":"u","email":"bob@x.test","fingerprint":"1234 5678"}""").outcome,
        )
        assertEquals(GroupsDone.Outcome.NoAccount("dora@x.test"), done("invite", """{"outcome":"noAccount","email":"dora@x.test"}""").outcome)
        // How the server invites, as the core says it (ShareInviteNew.svelte's `mode`).
        assertEquals(
            GroupsDone.Outcome.NoAccount("dora@x.test", false, InviteMode.Admin),
            done("invite", """{"outcome":"noAccount","email":"dora@x.test","discovery":false,"invites":"admin"}""").outcome,
        )
        assertEquals(GroupsDone.Outcome.NoMail, done("inviteByEmail", """{"outcome":"noMail"}""").outcome)
        assertEquals(
            GroupsDone.Outcome.Owned(listOf(OwnedList("l1", "Groceries"))),
            done("owned", """{"outcome":"owned","lists":[{"id":"l1","name":"Groceries"}]}""").outcome,
        )
        assertEquals(GroupsDone.Outcome.Done, done("leave", """{"outcome":"left","kept":[]}""").outcome)
        assertEquals(GroupsDone.Outcome.Failed("group_full", 409), done("inviteByEmail", """{"outcome":"failed","code":"group_full","status":409}""").outcome)
        assertNull(GroupsDone.parse("""{"effect":"sharing","op":"done","call":{},"result":{}}"""))
        assertNull(GroupsDone.parse("not json"))
    }

    @Test
    fun failures_are_worded_as_on_the_web() {
        fun f(code: String, status: Int? = null) = GroupsViewModel.errorOf(GroupsDone.Outcome.Failed(code, status))
        assertEquals(GroupsError.AlreadyMember, f("already_member"))
        assertEquals(GroupsError.Full, f("group_full"))
        assertEquals(GroupsError.Unconfirmed, f("email_unconfirmed"))
        assertEquals(GroupsError.TooMany, f("http_429", 429))
        assertEquals(GroupsError.NoRoom, f("http_413", 413))
        assertEquals(GroupsError.Offline, f("network"))
    }

    @Test
    fun contacts_are_suggested_unless_in_the_group_already() {
        val family = model.groups[0]
        val bob = family.people[1]
        val contacts = listOf(
            Contact(bob.id, "bob@x.test"),
            Contact("u-dora", "dora@x.test"),
            Contact("u-dan", "dan@x.test"),
            Contact("u-eve", "eve@y.test"),
        )
        // Bob's in it, Dora's invited by email: only Dan.
        assertEquals(listOf("dan@x.test"), GroupsViewModel.suggest(contacts, "x.test", family, busy = false).map { it.email })
        assertEquals(emptyList<Contact>(), GroupsViewModel.suggest(contacts, "x.test", family, busy = true))
        assertEquals(emptyList<Contact>(), GroupsViewModel.suggest(contacts, " ", family, busy = false))
        // What's typed exactly is invited as it is.
        assertEquals(emptyList<Contact>(), GroupsViewModel.suggest(contacts, "eve@y.test", family, busy = false))
    }
}
