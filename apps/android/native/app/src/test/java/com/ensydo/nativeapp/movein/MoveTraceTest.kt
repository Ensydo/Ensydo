package com.ensydo.nativeapp.movein

import android.app.Application
import android.content.Context
import android.os.Build
import androidx.test.core.app.ApplicationProvider
import com.ensydo.nativeapp.core.DeviceKeys
import com.ensydo.nativeapp.core.MoveGate
import com.ensydo.nativeapp.feedback.Crashes
import com.ensydo.nativeapp.screens.RealCore
import com.ensydo.shared.Vault
import java.io.File
import javax.crypto.spec.SecretKeySpec
import kotlinx.coroutines.runBlocking
import org.json.JSONObject
import org.junit.After
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Assume.assumeTrue
import org.junit.Before
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner
import uniffi.ensydo_core_uniffi.moveReport
import uniffi.ensydo_core_uniffi.newStorageKey

/** What "Send report" says of a move that failed, or worked only in part or later (SLPcqq4V). */
@RunWith(RobolectricTestRunner::class)
class MoveTraceTest {
    private val app: Application = ApplicationProvider.getApplicationContext()
    private val file = File(MoveGate.dir(app), "trace")

    @Before
    fun oldApp() {
        assumeTrue(RealCore.available)
        Vault.testKey = SecretKeySpec(ByteArray(32) { 7 }, "AES")
        MoveGate.forget()
        MoveGate.successor = { true }
        Crashes.dismiss()
        Crashes.answered()
        File(app.dataDir, "app_webview").mkdirs()
        app.getSharedPreferences("CapWebViewSettings", Context.MODE_PRIVATE).edit().putString("lastBinaryVersionName", "2026.12.18").commit()
    }

    @After
    fun forget() {
        Vault.testKey = null
        Crashes.dismiss()
        Crashes.answered()
        MoveGate.forget()
        MoveGate.successor = { false }
    }

    private fun move(old: OldData) = runBlocking { Mover(app, { use -> use(old) }, { Long.MAX_VALUE }).run() }

    /** Its words, as the person sees and sends them. */
    private fun said(ended: Moved): String {
        val body = JSONObject(moveReport(MoveTrace.of(app, ended).toString(), "2027.1.0"))
        assertEquals(1, body.getJSONArray("reports").length())
        return body.getJSONArray("reports").getJSONObject(0).getString("message")
    }

    private fun account() = FakeOldData().apply {
        local["ensydo:me"] = """{"id":"user-secret","local":false,"email":"ada@example.org"}"""
        local["ensydo:server"] = "https://ensydo.example.org"
        table("ensydo-user-secret", "records", listOf(row("a", "Call Dr Weber"), row("b", "Tax return")))
        // Of a Keystore this phone doesn't have.
        val own = Vault.testKey
        Vault.testKey = SecretKeySpec(ByteArray(32) { 8 }, "AES")
        meta("ensydo-user-secret", "localKey" to Vault.seal(newStorageKey(DeviceKeys.random32())), "payloadSchema" to "4")
        Vault.testKey = own
    }

    private fun row(id: String, title: String) = JSONObject()
        .put("id", id).put("spaceId", "L").put("keyId", "L:1").put("seq", 7).put("rev", 3).put("dirty", false)
        .put("payload", JSONObject().put("type", "item").put("schema", 4).put("ts", JSONObject()).put("fields", JSONObject().put("title", title)))
        .put("synced", JSONObject.NULL).put("pending", JSONObject.NULL)

    private val android: String = Build.VERSION.RELEASE

    // @feature:feedback.crash-report
    @Test
    fun aFailureSaysTheStepTheKindAndHowOften() {
        val old = account().apply { before = { op, _ -> if (op == "about") throw OldDataException("timeout") } }
        val first = move(old)
        assertEquals("move failed read-timeout, step open, failed tries 1, entries 0, not moved 0, from 2026.12.18, android $android", said(first))
        assertEquals("move failed read-timeout, step open, failed tries 2, entries 0, not moved 0, from 2026.12.18, android $android", said(move(old)))
    }

    // @feature:feedback.crash-report
    @Test
    fun oldDataThatDoesntOpenSaysSo() {
        // No key that opens anything: it's told how much there is, never whose or what.
        val locked = move(account())
        assertTrue("$locked", locked is Moved.Locked)
        val said = said(locked)
        assertTrue(said, said.startsWith("move locked "))
        assertTrue(said, "entries 2, not moved 2" in said)
    }

    /** Nothing of the person's is in the note but where the report goes, and that isn't in the report. */
    // @feature:feedback.crash-report
    @Test
    fun nothingOfTheirsIsInIt() {
        val ended = move(account())
        val note = file.readText()
        for (theirs in listOf("ada", "user-secret", "Weber", "Tax")) assertFalse(theirs, theirs in note)
        val sent = moveReport(MoveTrace.of(app, ended).toString(), "2027.1.0")
        assertFalse(sent, "example.org" in sent)
    }

    /** Without its note (a full disk) it's still about how it ended. */
    // @feature:feedback.crash-report
    @Test
    fun withoutTheNoteItSaysHowItEnded() {
        assertTrue(said(Moved.NoSpace).startsWith("move no space, step -, "))
        // The try before was noted, this one couldn't be.
        MoveTrace.note(app, Moved.Failed("store"), "written", 5, "")
        assertTrue(said(Moved.Failed("store")).startsWith("move failed store, step written, "))
        assertTrue(said(Moved.NoSpace).startsWith("move no space, step -, "))
    }

    /** A failure, then a log-in the old data waits for: it's told of once that went well. */
    // @feature:feedback.crash-report
    @Test
    fun aFailureBeforeALogInIsntForgotten() {
        MoveTrace.note(app, Moved.Failed("store"), "written", 5, "")
        MoveTrace.note(app, Moved.Locked(Moved.Way.SignIn, Moved.Rest("u1")), "read", 5, "")
        MoveGate.waitFor(app, "u1", "https://ensydo.example.org")
        assertNull(MoveTrace.take(app))
        MoveGate.settle(app, 0, "u1")
        MoveTrace.note(app, Moved.Done(0), "session", 5, "")
        assertEquals(1, MoveTrace.take(app)!!.getJSONObject("moved").getInt("failed"))
    }

    // @feature:feedback.crash-report
    @Test
    fun aMoveThatWentWellAtOnceLeavesNothing() {
        assertEquals(Moved.Done(0), move(FakeOldData()))
        assertFalse(file.exists())
        assertNull(MoveTrace.take(app))
    }

    /** Two copies joined with nothing left behind went well: no card, but for a try that failed before. */
    // @feature:feedback.crash-report
    @Test
    fun aJoinThatWentWellIsNoFailure() {
        MoveTrace.note(app, Moved.Done(0, joined = true), "session", 5, "")
        assertFalse(file.exists())
        MoveTrace.note(app, Moved.Failed("store"), "written", 5, "")
        MoveGate.settle(app, 0, null)
        MoveTrace.note(app, Moved.Done(0, joined = true), "session", 5, "")
        assertEquals(1, MoveTrace.take(app)!!.getJSONObject("moved").getInt("failed"))
    }

    /** It worked at a later try, perhaps with the app closed: the app's card asks, once, about the failure before. */
    // @feature:feedback.crash-report
    @Test
    fun aMoveThatWorkedLaterIsAskedAboutOnce() {
        val old = FakeOldData().apply { before = { _, _ -> throw OldDataException("renderer") } }
        move(old)
        Crashes.check(app)
        assertNull(Crashes.crash.value)
        old.before = { _, _ -> }
        assertEquals(Moved.Done(0), move(old))
        Crashes.check(app)
        val crash = Crashes.crash.value!!
        // The card waits until there's a report to offer.
        assertNull(Crashes.card.value)
        val said = JSONObject(moveReport(crash.toString(), "2027.1.0")).getJSONArray("reports").getJSONObject(0)
        assertEquals("move done after a failure read-renderer", said.getString("kind"))
        Crashes.offer(crash)
        assertEquals(crash.getLong("at"), Crashes.card.value)
        // Shown, so it's done with; until then (the app closed before) the next start asks.
        assertTrue(file.exists())
        MoveTrace.drop(app)
        Crashes.dismiss()
        Crashes.answered()
        Crashes.check(app)
        assertNull(Crashes.crash.value)
    }

    // @feature:feedback.crash-report
    @Test
    fun whoWasAskedOnTheMovesPageIsntAskedAgain() {
        val old = FakeOldData().apply { before = { _, _ -> throw OldDataException("renderer") } }
        move(old)
        MoveTrace.asked(app)
        old.before = { _, _ -> }
        assertEquals(Moved.Done(0), move(old))
        assertFalse(file.exists())
    }

    /** What stays behind is asked about on the page that says so, not once more in the app. */
    // @feature:feedback.crash-report
    @Test
    fun aMoveInPartIsAskedAboutOnItsOwnPage() {
        MoveTrace.note(app, Moved.Done(3), "session", 10, "https://ensydo.example.org")
        assertEquals("move partly, step session, failed tries 0, entries 10, not moved 3, from 2026.12.18, android $android", said(Moved.Done(3)))
        MoveGate.settle(app, 3, "u1")
        assertNull(MoveTrace.take(app))
        assertTrue(file.exists())
        MoveGate.hear(app)
        assertNull(MoveTrace.take(app))
        assertFalse(file.exists())
    }

    // @feature:feedback.crash-report
    @Test
    fun goingOnWithoutLeavesNoNote() {
        val old = account().apply { before = { _, _ -> throw OldDataException("renderer") } }
        val ended = move(old) as Moved.Failed
        assertTrue(file.exists())
        runBlocking { Mover(app, { use -> use(old) }).goOnWithout(ended.rest) }
        assertFalse(file.exists())
    }
}
