package com.ensydo.nativeapp.core

import android.app.Activity
import android.os.Handler
import android.os.Looper
import com.ensydo.shared.Passkeys
import java.time.Duration
import org.json.JSONObject
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNull
import org.junit.Assert.assertSame
import org.junit.Assert.assertTrue
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.Robolectric
import org.robolectric.RobolectricTestRunner
import org.robolectric.Shadows.shadowOf

/** The `passkey` effect's answers, as the core reads them (`Answer::Passkey`, `Answer::PasskeyFailed`). */
@RunWith(RobolectricTestRunner::class)
class PasskeyHostTest {
    // @feature:account.login-passkey
    @Test
    fun theCredentialGoesBackAsItsJsonText() {
        val credential = """{"id":"abc","clientExtensionResults":{"prf":{"results":{"first":"AAAA"}}}}"""
        val answer = JSONObject(passkeyAnswer(Passkeys.Result.Done(credential)))
        assertEquals("passkey", answer.getString("answer"))
        // A string, not an object: the core parses it and takes the PRF output out itself.
        assertEquals(credential, answer.getString("response"))
    }

    // @feature:account.login-passkey
    @Test
    fun aFailureGoesBackAsItsCode() {
        val answer = JSONObject(passkeyAnswer(Passkeys.Result.Failed("cancelled", "TYPE_USER_CANCELED: closed")))
        assertEquals("passkeyFailed", answer.getString("answer"))
        assertEquals("cancelled", answer.getString("code"))
        // The platform's reason stays here: only the code is the core's.
        assertEquals(setOf("answer", "code"), answer.keys().asSequence().toSet())
    }

    private val looper get() = shadowOf(Looper.getMainLooper())

    // add()'s second tap comes after a provider's own UI stopped MainActivity: it waits for it to come back.
    // @feature:account.passkeys
    @Test
    fun aCeremonyWithNoActivityWaitsForTheNextOne() {
        val front = FrontActivity(Handler(Looper.getMainLooper()), 10_000)
        val activity = Robolectric.buildActivity(Activity::class.java).setup().get()
        front.attach(activity)
        looper.idle()
        front.detach(activity)
        var started: Activity? = null
        var gone = false
        front.withActivity({ started = it }, { gone = true })
        looper.idleFor(Duration.ofSeconds(5))
        assertNull(started)
        front.attach(activity)
        looper.idle()
        assertSame(activity, started)
        looper.idleFor(Duration.ofSeconds(10))
        assertFalse(gone)
    }

    // @feature:account.passkeys
    @Test
    fun aCeremonyNoActivityComesBackForFails() {
        val front = FrontActivity(Handler(Looper.getMainLooper()), 10_000)
        var started = false
        var gone = false
        front.withActivity({ started = true }, { gone = true })
        looper.idleFor(Duration.ofSeconds(9))
        assertFalse(gone)
        looper.idleFor(Duration.ofSeconds(2))
        assertTrue(gone)
        // An activity that comes later doesn't start it after all.
        front.attach(Robolectric.buildActivity(Activity::class.java).setup().get())
        looper.idle()
        assertFalse(started)
    }

    // A server that names no RP ID: its host, as the web's passkeyHost().
    // @feature:account.passkeys
    @Test
    fun aGetWithoutAnRpIdTakesTheServersHost() {
        val bare = JSONObject().put("op", "get").put("request", """{"challenge":"Y2g"}""")
        assertEquals("app.example.org", JSONObject(withRpId(bare, "app.example.org").getString("request")).getString("rpId"))
        val named = JSONObject().put("op", "get").put("request", """{"challenge":"Y2g","rpId":"example.org"}""")
        assertEquals("example.org", JSONObject(withRpId(named, "app.example.org").getString("request")).getString("rpId"))
        val create = JSONObject().put("op", "create").put("request", """{"rp":{"id":"example.org"}}""")
        assertSame(create, withRpId(create, "app.example.org"))
    }
}
