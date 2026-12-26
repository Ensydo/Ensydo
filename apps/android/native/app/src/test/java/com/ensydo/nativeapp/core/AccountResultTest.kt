package com.ensydo.nativeapp.core

import org.json.JSONObject
import org.junit.Assert.assertEquals
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner

/** An account flow's end (the core's `Outcome`, features/account) as the app reads it; org.json is Robolectric's. */
@RunWith(RobolectricTestRunner::class)
class AccountResultTest {
    private fun read(json: String) = accountResult(JSONObject(json))

    // @feature:account.forgot-password
    @Test
    fun theResetLinkWentOut() {
        assertEquals(AccountNote.ResetMailed, read("""{"outcome":"resetMailed"}"""))
    }

    // @feature:account.forgot-password
    @Test
    fun whatTheResetLinkNeeds() {
        assertEquals(AccountNote.ResetCheck("key", twoStep = false, passkeys = 2), read("""{"outcome":"resetCheck","hasData":true,"passkeys":2,"twoStep":false,"step":"key"}"""))
        assertEquals(AccountNote.ResetCheck("code", twoStep = true, passkeys = 0), read("""{"outcome":"resetCheck","hasData":false,"passkeys":0,"twoStep":true,"step":"code"}"""))
    }

    // @feature:account.forgot-password
    @Test
    fun whetherTheServerResetsByEmail() {
        assertEquals(AccountNote.Methods(signup = true, inviteOnly = false, reset = true), read("""{"outcome":"methods","signup":true,"inviteOnly":false,"reset":true}"""))
        assertEquals(false, (read("""{"outcome":"methods","signup":true,"inviteOnly":false,"reset":false}""") as AccountNote.Methods).reset)
    }

    // @feature:account.forgot-password
    @Test
    fun aResetSignsInWithTheNewRecoveryKeyWhenItStartedOver() {
        val note = read("""{"outcome":"signedIn","userId":"u2","token":"t","recoveryKey":"K7QM","revoked":{"apiKeys":1}}""")
        assertTrue(note is AccountNote.SignedIn)
        note as AccountNote.SignedIn
        assertEquals("u2", note.userId)
        assertEquals("K7QM", note.recoveryKey)
        assertNull(note.device)
        assertEquals(Revoked(apiKeys = 1, agents = 0, passkeys = 0), note.revoked)
        // The token stays out of logs.
        assertEquals("SignedIn", note.toString())
    }

    // @feature:account.forgot-password
    @Test
    fun aResetsFailureKeepsItsCodeAndTheStepItGoesBackTo() {
        assertEquals(AccountNote.Failed("invalid_token", step = "forgot", status = 400), read("""{"outcome":"failed","code":"invalid_token","status":400,"step":"forgot"}"""))
        assertEquals(AccountNote.Failed("wrong_recovery_key", step = "key"), read("""{"outcome":"failed","code":"wrong_recovery_key","step":"key"}"""))
        assertEquals(AccountNote.Failed("code_required", step = "code"), read("""{"outcome":"failed","code":"code_required","step":"code"}"""))
        // No step: the reset stays where it is.
        assertEquals(AccountNote.Failed("wrong_code"), read("""{"outcome":"failed","code":"wrong_code"}"""))
        assertEquals(AccountNote.Failed("password_too_short"), read("""{"outcome":"failed","code":"password_too_short"}"""))
    }

    // @feature:account.delete
    @Test
    fun theAccountIsDeleted() {
        assertEquals(AccountNote.Deleted, read("""{"outcome":"deleted"}"""))
        assertEquals(AccountNote.Failed("shared_lists", status = 409), read("""{"outcome":"failed","code":"shared_lists","status":409}"""))
    }

    // @feature:account.safety-code
    @Test
    fun theSafetyCodeAsTheCoreGroupedIt() {
        assertEquals(
            AccountNote.SafetyCode("d1db 3b5d 5fda 7e21 285e 6501 646b 00e8"),
            read("""{"outcome":"safetyCode","code":"d1db 3b5d 5fda 7e21 285e 6501 646b 00e8"}"""),
        )
        assertEquals(AccountNote.Failed("locked"), read("""{"outcome":"failed","code":"locked"}"""))
    }

    // @feature:backup.recovery-key-new
    @Test
    fun aNewRecoveryKeyAndItsSave() {
        val note = read("""{"outcome":"recoveryKey","recoveryKey":"K7QM-2P4D"}""")
        assertTrue(note is AccountNote.NewRecoveryKey)
        assertEquals("K7QM-2P4D", (note as AccountNote.NewRecoveryKey).key)
        // The key stays out of logs.
        assertEquals("NewRecoveryKey", note.toString())
        assertEquals(AccountNote.RecoveryKeySaved, read("""{"outcome":"recoveryKeySaved"}"""))
    }

    // @feature:backup.recovery-key-check
    @Test
    fun theRecoveryKeyCheckAndItsSchedule() {
        assertEquals(AccountNote.RecoveryKeyChecked(right = true), read("""{"outcome":"recoveryKeyChecked","right":true}"""))
        assertEquals(AccountNote.RecoveryKeyChecked(right = false), read("""{"outcome":"recoveryKeyChecked","right":false}"""))
        assertEquals(AccountNote.RecoveryCheck(due = true), read("""{"outcome":"recoveryCheck","due":true}"""))
    }

    // @feature:backup.local-setup
    // @feature:backup.download
    // @feature:backup.restore
    @Test
    fun theBackupsOutcomes() {
        assertEquals(AccountNote.BackupState(recoveryKnown = false), read("""{"outcome":"backupState","recoveryKnown":false}"""))
        assertEquals(AccountNote.BackupWritten(records = 12, skipped = 1), read("""{"outcome":"backupWritten","records":12,"skipped":1}"""))
        assertEquals(AccountNote.BackupOpened, read("""{"outcome":"backupOpened"}"""))
        assertEquals(AccountNote.Restored(restored = 3, unchanged = 2, skipped = 0), read("""{"outcome":"restored","restored":3,"unchanged":2,"skipped":0}"""))
        assertEquals(
            AccountNote.Restored(restored = 1, unchanged = 0, skipped = 0, spaces = mapOf("a" to "b"), items = mapOf("c" to "d")),
            read("""{"outcome":"restored","restored":1,"unchanged":0,"skipped":0,"spaces":{"a":"b"},"items":{"c":"d"}}"""),
        )
        assertEquals(
            AccountNote.Restored(restored = 0, unchanged = 2, skipped = 0, inDrafts = 1),
            read("""{"outcome":"restored","restored":0,"inDrafts":1,"unchanged":2,"skipped":0}"""),
        )
    }
}
