package com.ensydo.nativeapp.screens.share

import org.json.JSONObject
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner

/**
 * The invite sheet's reading of the core's sharing notifications (crates/ensydo-core
 * `SharingOp::Done`, as tests/sharing.rs shapes it) and what each does to the sheet.
 */
// @feature:share.invite @feature:share.invite-by-email @feature:share.trust-new-key
@RunWith(RobolectricTestRunner::class)
class ListInviteModelTest {
    private fun done(call: String, result: String, list: String? = "l1", email: String? = "ada@example.com"): String =
        JSONObject().put("effect", "sharing").put("op", "done")
            .put("call", JSONObject().put("call", call).apply { list?.let { put("list", it) }; email?.let { put("email", it) } })
            .put("result", JSONObject(result)).toString()

    private fun parse(json: String) = SharingDone.parse(json)!!

    @Test
    fun readsEachOutcome() {
        assertEquals(SharingDone("invite", "l1", "ada@example.com", SharingDone.Outcome.Invited), parse(done("invite", """{"outcome":"invited","userId":"u2"}""")))
        assertEquals(SharingDone.Outcome.NoAccount("ada@example.com"), parse(done("invite", """{"outcome":"noAccount","email":"ada@example.com"}""")).outcome)
        assertEquals(
            SharingDone.Outcome.KeyChanged("12345 67890"),
            parse(done("invite", """{"outcome":"keyChanged","userId":"u2","publicKey":"k","kemPublicKey":null,"fingerprint":"12345 67890"}""")).outcome,
        )
        assertEquals(SharingDone.Outcome.InvitedByEmail("admin"), parse(done("inviteByEmail", """{"outcome":"invitedByEmail","via":"admin"}""")).outcome)
        assertEquals(SharingDone.Outcome.InvitedByEmail(null), parse(done("inviteByEmail", """{"outcome":"invitedByEmail","via":null}""")).outcome)
        assertEquals(SharingDone.Outcome.NoMail, parse(done("inviteByEmail", """{"outcome":"noMail"}""")).outcome)
        assertEquals(SharingDone.Outcome.Failed("too_many_attempts", 429), parse(done("invite", """{"outcome":"failed","code":"too_many_attempts","status":429}""")).outcome)
        assertEquals(SharingDone.Outcome.Failed("not_open", null), parse(done("invite", """{"outcome":"failed","code":"not_open"}""")).outcome)
        val contacts = parse(done("contacts", """{"outcome":"contacts","contacts":[{"userId":"u2","email":"bo@example.com","keyEpoch":1}]}""", list = null, email = null))
        assertEquals(SharingDone("contacts", null, null, SharingDone.Outcome.Contacts(listOf(Contact("u2", "bo@example.com")))), contacts)
        // The core's names, whether the server finds people and how it invites.
        val named = parse(
            done(
                "contacts",
                """{"outcome":"contacts","contacts":[{"userId":"u2","email":"bo@example.com","keyEpoch":1,"name":"Bo"}],"discovery":false,"invites":"admin"}""",
                list = null,
                email = null,
            ),
        ).outcome
        assertEquals(SharingDone.Outcome.Contacts(listOf(Contact("u2", "bo@example.com", "Bo")), discovery = false, invites = InviteMode.Admin), named)
        val noMail = parse(done("contacts", """{"outcome":"contacts","contacts":[],"discovery":true,"invites":"noMail"}""", list = null, email = null)).outcome
        assertEquals(SharingDone.Outcome.Contacts(emptyList(), invites = InviteMode.NoMail), noMail)
        assertEquals(SharingDone.Outcome.Other, parse(done("leave", """{"outcome":"left"}""")).outcome)
    }

    @Test
    fun ignoresWhatIsntASharingEnd() {
        assertNull(SharingDone.parse("""{"call":"routineShared","asks":[]}"""))
        assertNull(SharingDone.parse("""{"effect":"sharing","op":"warn","message":"x"}"""))
        assertNull(SharingDone.parse("not json"))
    }

    @Test
    fun anInvitationGoesOutAndIsTold() {
        val adding = ListInviteState().adding("Ada@Example.com")
        assertTrue(adding.busy)
        val (after, sent) = adding.after(parse(done("invite", """{"outcome":"invited","userId":"u2"}""", email = "Ada@Example.com")), "l1")
        assertEquals(Sent("Ada@Example.com", SentVia.Account), sent)
        assertFalse(after.busy)
        assertEquals(listOf(Sent("Ada@Example.com", SentVia.Account)), after.sent)
    }

    @Test
    fun anotherListsOrAddresssEndLeavesItAsItIs() {
        val adding = ListInviteState().adding("ada@example.com")
        assertEquals(adding to null, adding.after(parse(done("invite", """{"outcome":"invited","userId":"u2"}""", list = "l2")), "l1"))
        assertEquals(adding to null, adding.after(parse(done("invite", """{"outcome":"invited","userId":"u2"}""", email = "bo@example.com")), "l1"))
        // Nothing on its way: an end is somebody else's.
        val idle = ListInviteState()
        assertEquals(idle to null, idle.after(parse(done("invite", """{"outcome":"invited","userId":"u2"}""")), "l1"))
    }

    @Test
    fun noAccountAsksThenGoesByEmail() {
        val asked = ListInviteState().adding("Ada@Example.com")
            .after(parse(done("invite", """{"outcome":"noAccount","email":"ada@example.com"}""", email = "Ada@Example.com")), "l1").first
        // How the server invites isn't known yet (an older server's answer).
        assertEquals(InviteAsk.NoAccount("ada@example.com", InviteMode.Unknown), asked.ask)
        val yes = asked.answered(yes = true)
        assertNull(yes.ask)
        assertTrue(yes.busy)
        val (byAdmin, sent) = yes.after(parse(done("inviteByEmail", """{"outcome":"invitedByEmail","via":"admin"}""")), "l1")
        assertEquals(Sent("Ada@Example.com", SentVia.Admin), sent)
        assertEquals(listOf(SentVia.Admin), byAdmin.sent.map { it.via })
        // No: nothing more happens.
        assertFalse(asked.answered(yes = false).busy)
    }

    /** ShareInviteNew.svelte: the question by how the server invites; a server without mail asks nothing. */
    @Test
    fun noAccountAsksAsTheServerInvites() {
        // The answer's own modes, whatever the sheet's first ask got (it may have failed offline).
        val opened = ListInviteState()
        fun noAccount(s: ListInviteState, discovery: Boolean, mode: String) = s.adding("ada@example.com")
            .after(parse(done("invite", """{"outcome":"noAccount","email":"ada@example.com","discovery":$discovery,"invites":"$mode"}""")), "l1").first
        assertEquals(InviteAsk.NoAccount("ada@example.com", InviteMode.Admin, true), noAccount(opened, true, "admin").ask)
        val noDiscovery = noAccount(opened, false, "email")
        assertEquals(InviteAsk.NoAccount("ada@example.com", InviteMode.Email, false), noDiscovery.ask)
        assertFalse(noDiscovery.discovery)
        val noMail = noAccount(opened, true, "noMail")
        assertNull(noMail.ask)
        assertEquals("ada@example.com", noMail.noMail)
        assertFalse(noMail.busy)
    }

    @Test
    fun anUnconfirmedEmailIsConfirmedFirst() {
        val refused = ListInviteState().adding("ada@example.com")
            .after(parse(done("invite", """{"outcome":"failed","code":"email_unconfirmed","status":403}""")), "l1").first
        assertTrue(refused.mustConfirm)
        assertFalse(refused.confirmed().mustConfirm)
        assertNull(refused.confirmed().error)
    }

    @Test
    fun aChangedKeyAsksWithItsCode() {
        val asked = ListInviteState().adding("ada@example.com")
            .after(parse(done("invite", """{"outcome":"keyChanged","userId":"u2","publicKey":"k","fingerprint":"111 222"}""")), "l1").first
        assertEquals(InviteAsk.KeyChanged("ada@example.com", "111 222"), asked.ask)
    }

    @Test
    fun noMailAndFailuresSayWhy() {
        val adding = ListInviteState().adding("ada@example.com")
        val noMail = adding.after(parse(done("inviteByEmail", """{"outcome":"noMail"}""")), "l1").first
        assertEquals("ada@example.com", noMail.noMail)
        assertFalse(noMail.busy)
        fun failed(code: String, status: Int? = null) =
            adding.after(parse(done("invite", JSONObject().put("outcome", "failed").put("code", code).apply { status?.let { put("status", it) } }.toString())), "l1").first.error
        assertEquals(InviteError.AlreadyMember, failed("already_member", 409))
        assertEquals(InviteError.TooMany, failed("too_many_attempts", 429))
        assertEquals(InviteError.Unconfirmed, failed("email_unconfirmed", 403))
        assertEquals(InviteError.Offline, failed("not_open"))
        // The next Add clears it.
        assertNull(adding.after(parse(done("invite", """{"outcome":"failed","code":"x"}""")), "l1").first.adding("b@c").error)
    }

    @Test
    fun suggestsTheContactsThatMatchWhatsTyped() {
        val contacts = (1..7).map { Contact("u$it", "p$it@example.com") }
        val got = ListInviteState().after(SharingDone("contacts", null, null, SharingDone.Outcome.Contacts(contacts, discovery = false)), "l1").first
        assertEquals(emptyList<Contact>(), got.suggestions)
        // At most five, in the core's order; not the very address typed.
        assertEquals(contacts.take(5), got.typing("EXAMPLE").suggestions)
        assertEquals(emptyList<Contact>(), got.typing("p1@example.com").suggestions)
        assertEquals(listOf(contacts[2]), got.typing("p3").suggestions)
        // Not on a server that finds people by email (the web suggests only without).
        assertEquals(
            emptyList<Contact>(),
            ListInviteState().after(SharingDone("contacts", null, null, SharingDone.Outcome.Contacts(contacts)), "l1").first.typing("p3").suggestions,
        )
        // By name too.
        val named = listOf(Contact("u8", "zz@example.com", "Ada Lovelace"))
        val byName = ListInviteState().after(SharingDone("contacts", null, null, SharingDone.Outcome.Contacts(named, discovery = false)), "l1").first
        assertEquals(named, byName.typing("love").suggestions)
        // Not someone just invited.
        val invited = got.typing("p3").adding("p3@example.com")
            .after(SharingDone("invite", "l1", "p3@example.com", SharingDone.Outcome.Invited), "l1").first
        assertEquals(emptyList<Contact>(), invited.suggestions)
    }

    @Test
    fun leavesOutTheListsPeopleAndWaitsWhileAnInvitationIsOnItsWay() {
        val contacts = listOf(Contact("u1", "ann@example.com"), Contact("u2", "ben@example.com"), Contact("u3", "cat@example.com"))
        val people = ListPeople.parse(
            JSONObject(
                """{"screen":"members","list":"l1","canInvite":true,
                "people":[{"id":"u1","name":"Ann","email":null},{"id":"u9","name":"","email":"Bob@Example.com"}],
                "pending":[{"id":"p1","email":"Cat@example.com","via":"email","canWithdraw":true}]}""",
            ),
        )
        assertEquals(ListPeople(true, setOf("u1", "u9"), setOf("bob@example.com", "cat@example.com")), people)
        val got = ListInviteState().after(SharingDone("contacts", null, null, SharingDone.Outcome.Contacts(contacts, discovery = false)), "l1").first
            .with(people).typing("example")
        assertEquals(listOf(contacts[1]), got.suggestions)
        assertEquals(emptyList<Contact>(), got.adding("x@y.z").suggestions)
        assertFalse(ListPeople.parse(JSONObject("""{"screen":"members","canInvite":false}""")).canInvite)
    }
}
