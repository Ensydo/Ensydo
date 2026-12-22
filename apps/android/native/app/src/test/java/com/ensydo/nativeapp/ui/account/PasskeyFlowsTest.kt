package com.ensydo.nativeapp.ui.account

import com.ensydo.nativeapp.core.AccountNote
import com.ensydo.nativeapp.core.accountResult
import com.ensydo.nativeapp.screens.search.Ago
import org.json.JSONObject
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner

/**
 * Passkeys: the core's outcomes read into Kotlin values, and Settings › Passkeys' flows (which
 * event each tap sends, what the core's answer shows).
 */
@RunWith(RobolectricTestRunner::class)
class PasskeyFlowsTest {
    /** The events sent, as the core gets them; each starts at once. */
    private val sent = mutableListOf<JSONObject>()
    private val flows = PasskeyFlows { _, started, event ->
        started()
        sent += event(42)
    }

    private fun end(json: String) = accountResult(JSONObject(json))

    private fun lastEvent() = sent.last().getString("event")

    private val row = PasskeyRow("cred-1", "Google Password Manager", false, Ago(2, Ago.Unit.Day), false, null)

    // @feature:account.passkeys
    @Test
    fun readsTheCoresOutcomes() {
        val listed = (end(
            """{"outcome":"passkeys","passkeys":[],"rows":[
              {"id":"cred-1","provider":"Google Password Manager","unlocks":false,"created":{"count":2,"unit":"day"},"used":false,"usedAgo":null},
              {"id":"cred-2","provider":null,"unlocks":true,"created":null,"used":true,"usedAgo":{"count":5,"unit":"minute"}}]}""",
        ) as AccountNote.Passkeys).end as PasskeyEnd.Listed
        assertEquals(
            listOf(row, PasskeyRow("cred-2", null, true, null, true, Ago(5, Ago.Unit.Minute))),
            listed.rows,
        )
        assertEquals(PasskeyEnd.Added(true), (end("""{"outcome":"passkeyAdded","passkey":{},"unlocks":true}""") as AccountNote.Passkeys).end)
        assertEquals(PasskeyEnd.Unlock(false), (end("""{"outcome":"passkeyUnlock","unlocks":false}""") as AccountNote.Passkeys).end)
        assertEquals(PasskeyEnd.Removed, (end("""{"outcome":"passkeyRemoved"}""") as AccountNote.Passkeys).end)
        assertEquals(PasskeyEnd.ResetOpened, (end("""{"outcome":"resetPasskeyOpened"}""") as AccountNote.Passkeys).end)
        // The reset check says how many passkeys could open the data.
        assertEquals(AccountNote.ResetCheck("key", false, 2), end("""{"outcome":"resetCheck","hasData":true,"passkeys":2,"twoStep":false,"step":"key"}"""))
    }

    // @feature:account.login-passkey
    @Test
    fun aPasskeysSignInNamesTheAccountAndKeepsTheTokenOutOfLogs() {
        val note = end("""{"outcome":"passkeySignedIn","userId":"u1","token":"secret-token","email":"a@example.com"}""") as AccountNote.SignedIn
        assertEquals(listOf("u1", "secret-token", "a@example.com"), listOf(note.userId, note.token, note.email))
        assertNull(note.device)
        assertFalse("$note".contains("secret-token"))
    }

    // @feature:account.passkeys
    @Test
    fun listsWhenShownAndAgainAfterAChange() {
        flows.shown()
        assertEquals("passkeys", lastEvent())
        flows.done(PasskeyAction.List, end("""{"outcome":"passkeys","passkeys":[],"rows":[]}"""))
        assertEquals(emptyList<PasskeyRow>(), flows.state.value.rows)

        flows.add()
        assertEquals("addPasskey", lastEvent())
        assertEquals(PasskeyAction.Add, flows.state.value.busy)
        // A second tap while the passkey sheet is up does nothing.
        flows.add()
        assertEquals(2, sent.size)
        flows.done(PasskeyAction.Add, AccountNote.Passkeys(PasskeyEnd.Added(false)))
        assertNull(flows.state.value.busy)
        assertEquals(PasskeyNotice.AddedSignInOnly, flows.state.value.notice)
        assertEquals("passkeys", lastEvent())
    }

    // @feature:account.passkeys
    @Test
    fun aListThatDidntLoadSaysSo() {
        flows.shown()
        flows.done(PasskeyAction.List, AccountNote.Failed("unreachable"))
        assertTrue(flows.state.value.loadFailed)
        assertNull(flows.state.value.rows)
    }

    // @feature:account.unlock-passkey
    @Test
    fun unlockWithItTooNamesThePasskeyAndSaysWhenItCant() {
        flows.enableUnlock(row)
        assertEquals("enablePasskeyUnlock", lastEvent())
        assertEquals("cred-1", sent.last().getString("id"))
        flows.done(PasskeyAction.EnableUnlock, AccountNote.Passkeys(PasskeyEnd.Unlock(false)))
        assertEquals(PasskeyNotice.NoPrf, flows.state.value.notice)
    }

    // @feature:account.passkeys
    @Test
    fun removeAsksFirst() {
        flows.askRemove(row)
        assertEquals(row, flows.state.value.removing)
        assertTrue(sent.isEmpty())
        flows.remove()
        assertNull(flows.state.value.removing)
        assertEquals("removePasskey", lastEvent())
        assertEquals("cred-1", sent.last().getString("id"))
        flows.done(PasskeyAction.Remove, AccountNote.Passkeys(PasskeyEnd.Removed))
        assertEquals("passkeys", lastEvent())
    }

    // @feature:account.passkeys
    @Test
    fun closingThePasskeySheetSaysNothingAndOtherFailuresSayWhy() {
        flows.add()
        flows.done(PasskeyAction.Add, AccountNote.Failed("cancelled"))
        assertNull(flows.state.value.error)
        flows.add()
        flows.done(PasskeyAction.Add, AccountNote.Failed("exists"))
        assertEquals("exists", flows.state.value.error)
    }

    // add()'s second ask can fail after the passkey was registered: the list says what's there.
    // @feature:account.passkeys
    @Test
    fun aFailedAddListsAgain() {
        flows.add()
        flows.done(PasskeyAction.Add, AccountNote.Failed("failed"))
        assertEquals("failed", flows.state.value.error)
        assertEquals("passkeys", lastEvent())
    }

    // @feature:account.reauth
    @Test
    fun anOldSignInConfirmsItsYouThenAdds() {
        flows.add()
        flows.done(PasskeyAction.Add, AccountNote.Failed("reauth_required"))
        assertTrue(flows.state.value.reauth)
        flows.reauthPassword("a@example.com", "pw")
        assertEquals("reauthPassword", lastEvent())
        assertEquals("a@example.com", sent.last().getString("email"))
        flows.done(PasskeyAction.ReauthPassword, AccountNote.Failed("invalid_credentials"))
        assertTrue(flows.state.value.reauth)
        assertEquals("invalid_credentials", flows.state.value.error)
        // A passkey instead: its own failure is the web's words for it.
        flows.reauthPasskey()
        assertEquals("reauthPasskey", lastEvent())
        flows.done(PasskeyAction.ReauthPasskey, AccountNote.Failed("unknown_passkey"))
        assertEquals("reauth_passkey_failed", flows.state.value.error)
        flows.reauthPasskey()
        flows.done(PasskeyAction.ReauthPasskey, end("""{"outcome":"reauthed"}"""))
        assertFalse(flows.state.value.reauth)
        // The add that asked goes again.
        assertEquals("addPasskey", lastEvent())
    }

    // @feature:account.reauth
    @Test
    fun closingConfirmItsYouDropsTheChange() {
        flows.add()
        flows.done(PasskeyAction.Add, AccountNote.Failed("reauth_required"))
        flows.closeReauth()
        assertFalse(flows.state.value.reauth)
        assertEquals("reauth_cancelled", flows.state.value.error)
        val count = sent.size
        flows.reauthPasskey()
        flows.done(PasskeyAction.ReauthPasskey, end("""{"outcome":"reauthed"}"""))
        assertEquals(count + 1, sent.size)
    }

    // @feature:account.passkeys
    @Test
    fun signingOutForgetsIt() {
        flows.shown()
        flows.done(PasskeyAction.List, end("""{"outcome":"passkeys","passkeys":[],"rows":[]}"""))
        flows.reset()
        assertEquals(PasskeysState(), flows.state.value)
    }

    // @feature:account.passkeys
    @Test
    fun theCeremoniesNameTheirServer() {
        // These ask for the passkey sheet, so the app adds `serverHost` (the core checks the RP ID against it).
        val ceremonies = PasskeyAction.entries.filter { it.ceremony }.map { it.event }
        assertEquals(listOf("addPasskey", "enablePasskeyUnlock", "reauthPasskey"), ceremonies)
    }
}
