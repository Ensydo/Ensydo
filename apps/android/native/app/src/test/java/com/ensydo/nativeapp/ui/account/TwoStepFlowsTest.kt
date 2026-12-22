package com.ensydo.nativeapp.ui.account

import com.ensydo.nativeapp.core.AccountNote
import com.ensydo.nativeapp.core.accountResult
import org.json.JSONObject
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner

/**
 * Settings › Two-step sign-in: the core's outcomes read into Kotlin values, and the row's flows
 * (which event each tap sends, which sheet the core's answer opens).
 */
@RunWith(RobolectricTestRunner::class)
class TwoStepFlowsTest {
    /** The events sent, as the core gets them; each starts at once. */
    private val sent = mutableListOf<JSONObject>()
    private val flows = TwoStepFlows { _, started, event ->
        started()
        sent += event(42)
    }

    private fun end(json: String) = accountResult(JSONObject(json))

    private fun lastEvent() = sent.last().getString("event")

    // @feature:account.two-step
    @Test
    fun readsTheCoresOutcomes() {
        val info = (end("""{"outcome":"twoStepInfo","info":{"on":true,"since":1796292000000,"backupCodes":7}}""") as AccountNote.TwoStepSettings).end
        assertEquals(TwoStepEnd.Info(true, 1796292000000, 7), info)
        val off = (end("""{"outcome":"twoStepInfo","info":{"on":false,"backupCodes":0}}""") as AccountNote.TwoStepSettings).end
        assertEquals(TwoStepEnd.Info(false, null, 0), off)
        val setup = (end("""{"outcome":"twoStepSetup","setup":{"secret":"JBSWY3DP","grouped":"JBSW Y3DP","uri":"otpauth://totp/x"}}""") as AccountNote.TwoStepSettings).end as TwoStepEnd.Setup
        assertEquals(listOf("JBSWY3DP", "JBSW Y3DP", "otpauth://totp/x"), listOf(setup.secret, setup.grouped, setup.uri))
        val codes = (end("""{"outcome":"backupCodes","codes":["aaaa-bbbb","cccc-dddd"]}""") as AccountNote.TwoStepSettings).end as TwoStepEnd.Codes
        assertEquals(listOf("aaaa-bbbb", "cccc-dddd"), codes.codes)
        assertEquals(TwoStepEnd.Off, (end("""{"outcome":"twoStepOff"}""") as AccountNote.TwoStepSettings).end)
        assertEquals(TwoStepEnd.Reauthed, (end("""{"outcome":"reauthed"}""") as AccountNote.TwoStepSettings).end)
    }

    // @feature:account.two-step
    @Test
    fun secretsStayOutOfToString() {
        val setup = end("""{"outcome":"twoStepSetup","setup":{"secret":"JBSWY3DP","grouped":"JBSW Y3DP","uri":"otpauth://totp/x?secret=JBSWY3DP"}}""")
        val codes = end("""{"outcome":"backupCodes","codes":["aaaa-bbbb"]}""")
        assertFalse("$setup $codes", "$setup $codes".contains("JBSW") || "$setup $codes".contains("aaaa"))
    }

    // @feature:account.two-step
    // @feature:account.reauth
    @Test
    fun anOldSignInAsksForThePasswordThenSetsUp() {
        flows.setUp()
        assertEquals("startTwoStep", lastEvent())
        assertEquals(42L, sent.last().getLong("now"))
        assertTrue(flows.state.value.busy)
        flows.done(TwoStepAction.Start, AccountNote.Failed("reauth_required"))
        assertEquals(TwoStepSheet.Reauth, flows.state.value.sheet)
        assertFalse(flows.state.value.busy)

        flows.reauth("a@example.com", "wrong one")
        assertEquals("reauthPassword", lastEvent())
        assertEquals("a@example.com", sent.last().getString("email"))
        flows.done(TwoStepAction.Reauth, AccountNote.Failed("invalid_credentials"))
        assertEquals(TwoStepSheet.Reauth, flows.state.value.sheet)
        assertEquals("invalid_credentials", flows.state.value.error)

        flows.reauth("a@example.com", "right one")
        flows.done(TwoStepAction.Reauth, end("""{"outcome":"reauthed"}"""))
        // Confirmed: the set-up goes again.
        assertEquals("startTwoStep", lastEvent())
        flows.done(TwoStepAction.Start, end("""{"outcome":"twoStepSetup","setup":{"secret":"S","grouped":"S","uri":"otpauth://totp/x"}}"""))
        assertEquals(TwoStepSheet.Setup, flows.state.value.sheet)
        assertNull(flows.state.value.error)
    }

    // A passkey's re-check on the core: the sheet's password waits, and the passkey sheet closed frees it.
    // @feature:account.reauth
    @Test
    fun aPasskeysRecheckHoldsThePasswordBack() {
        flows.setUp()
        flows.done(TwoStepAction.Start, AccountNote.Failed("reauth_required"))
        flows.reauthStarted()
        assertTrue(flows.state.value.busy)
        val before = sent.size
        flows.reauth("a@example.com", "pw")
        assertEquals(before, sent.size)
        flows.reauthStopped()
        assertFalse(flows.state.value.busy)
        assertEquals(TwoStepSheet.Reauth, flows.state.value.sheet)
        flows.reauth("a@example.com", "pw")
        assertEquals("reauthPassword", lastEvent())
    }

    // @feature:account.two-step
    @Test
    fun theFirstCodeTurnsItOnAndShowsTheCodesOnce() {
        flows.setUp()
        flows.done(TwoStepAction.Start, end("""{"outcome":"twoStepSetup","setup":{"secret":"S","grouped":"S","uri":"otpauth://totp/x"}}"""))
        flows.confirm("000000")
        assertEquals("000000", sent.last().getString("code"))
        flows.done(TwoStepAction.Confirm, AccountNote.Failed("wrong_code"))
        assertEquals(TwoStepSheet.Setup, flows.state.value.sheet)
        assertEquals("wrong_code", flows.state.value.error)

        flows.confirm("123456")
        // The re-check can come between the code and turning it on: the code goes again after it.
        flows.done(TwoStepAction.Confirm, AccountNote.Failed("reauth_required"))
        flows.reauth("a@example.com", "pw")
        flows.done(TwoStepAction.Reauth, end("""{"outcome":"reauthed"}"""))
        assertEquals("confirmTwoStep", lastEvent())
        assertEquals("123456", sent.last().getString("code"))
        flows.done(TwoStepAction.Confirm, end("""{"outcome":"backupCodes","codes":["a","b"]}"""))
        assertEquals(TwoStepSheet.Codes, flows.state.value.sheet)
        assertEquals(listOf("a", "b"), flows.state.value.codes?.codes)
        assertNull(flows.state.value.setup)
        // And it asks whether it's on now.
        assertEquals("twoStepInfo", lastEvent())
        flows.close()
        assertNull(flows.state.value.sheet)
        assertNull(flows.state.value.codes)
    }

    // @feature:account.two-step
    @Test
    fun manageGivesNewCodesOrTurnsItOff() {
        flows.manage()
        assertEquals(TwoStepSheet.Manage, flows.state.value.sheet)
        flows.newCodes()
        assertEquals("newBackupCodes", lastEvent())
        flows.done(TwoStepAction.NewCodes, end("""{"outcome":"backupCodes","codes":["x"]}"""))
        assertEquals(TwoStepSheet.Codes, flows.state.value.sheet)
        flows.close()
        flows.manage()
        flows.askTurnOff()
        assertEquals(TwoStepSheet.ConfirmOff, flows.state.value.sheet)
        flows.turnOff()
        assertEquals("turnOffTwoStep", lastEvent())
        flows.done(TwoStepAction.TurnOff, end("""{"outcome":"twoStepOff"}"""))
        assertNull(flows.state.value.sheet)
        assertEquals("twoStepInfo", lastEvent())
        flows.done(TwoStepAction.Info, end("""{"outcome":"twoStepInfo","info":{"on":false,"backupCodes":0}}"""))
        assertEquals(TwoStepEnd.Info(false, null, 0), flows.state.value.info)
    }

    // @feature:account.reauth
    @Test
    fun closingConfirmItsYouSaysNothingChanged() {
        flows.turnOff()
        flows.done(TwoStepAction.TurnOff, AccountNote.Failed("reauth_required"))
        flows.close()
        assertNull(flows.state.value.sheet)
        assertEquals("reauth_cancelled", flows.state.value.error)
    }

    // @feature:account.reauth
    @Test
    fun aPasskeysReCheckGoesOnLikeThePasswords() {
        flows.newCodes()
        flows.done(TwoStepAction.NewCodes, AccountNote.Failed("reauth_required"))
        flows.reauthed()
        assertEquals("newBackupCodes", lastEvent())
        assertEquals(2, sent.size)
    }

    // @feature:account.reauth
    @Test
    fun aFailedChangeLeavesNothingWaiting() {
        flows.turnOff()
        flows.done(TwoStepAction.TurnOff, AccountNote.Failed("reauth_required"))
        flows.reauth("a@example.com", "pw")
        flows.done(TwoStepAction.Reauth, end("""{"outcome":"reauthed"}"""))
        flows.done(TwoStepAction.TurnOff, AccountNote.Failed("unreachable"))
        assertNull(flows.state.value.then)
        assertNull(flows.state.value.sheet)
        // A re-check from elsewhere later sends nothing.
        val before = sent.size
        flows.reauthed()
        assertEquals(before, sent.size)
    }

    // @feature:account.two-step
    @Test
    fun leavingSettingsWhileBusyForgetsTheSecretAndOpensNothing() {
        flows.shown()
        flows.setUp()
        flows.leave()
        assertNull(flows.state.value.sheet)
        flows.done(TwoStepAction.Start, end("""{"outcome":"twoStepSetup","setup":{"secret":"S","grouped":"S","uri":"otpauth://totp/x"}}"""))
        assertNull(flows.state.value.sheet)
        assertNull(flows.state.value.setup)
        assertFalse(flows.state.value.busy)
        // The next visit asks again whether it's on; within one visit, only once.
        val before = sent.size
        flows.shown()
        flows.shown()
        assertEquals(before + 1, sent.size)
    }

    // @feature:account.two-step
    @Test
    fun theCodesStillShowWhenTheirSheetWasClosedMeanwhile() {
        flows.newCodes()
        flows.close()
        flows.done(TwoStepAction.NewCodes, end("""{"outcome":"backupCodes","codes":["x"]}"""))
        assertEquals(TwoStepSheet.Codes, flows.state.value.sheet)
        assertEquals(listOf("x"), flows.state.value.codes?.codes)
    }

    // @feature:account.two-step
    @Test
    fun offlineSaysSoInTheRow() {
        flows.shown()
        assertFalse("asking isn't busy", flows.state.value.busy)
        flows.done(TwoStepAction.Info, AccountNote.Failed("unreachable"))
        assertTrue(flows.state.value.loadFailed)
        flows.reset()
        assertEquals(TwoStepState(), flows.state.value)
    }
}
