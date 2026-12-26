package com.ensydo.nativeapp.store

import android.app.Application
import android.content.Context
import androidx.test.core.app.ApplicationProvider
import java.io.IOException
import kotlinx.coroutines.runBlocking
import org.junit.Assert.assertEquals
import org.junit.Assert.assertNull
import org.junit.Assert.assertThrows
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner

/** What the install referrer of our Play links makes of the first start (the web's play-first-start.test.ts). */
@RunWith(RobolectricTestRunner::class)
class FirstStartTest {
    private val app: Application = ApplicationProvider.getApplicationContext()
    private val prefs = app.getSharedPreferences("first-start-test", Context.MODE_PRIVATE)
    private val handle = "Ab3_-".repeat(8) + "xyz"
    private val invite = "ensydo_invite=$handle&server=https%3A%2F%2Fapp.ensydo.com"

    private fun start(referrer: String?, claim: (String, String) -> String? = { _, _ -> error("not asked") }) =
        FirstStart({ prefs }, { referrer }, { s, h -> claim(s, h) })

    // @feature:account.sign-up-invite-only @feature:account.app-handoff
    @Test
    fun onlyOurReferrersAreRead() {
        assertEquals(PlayReferrer.Invite("https://app.ensydo.com", handle), FirstStart.parse(invite))
        assertEquals(PlayReferrer.Browser("https://tasks.example:8443"), FirstStart.parse("ensydo_from=web&server=https%3A%2F%2Ftasks.example%3A8443%2Fx"))
        for (other in listOf(
            null, "", "utm_source=google-play&utm_medium=organic", "ensydo_from=mail&server=https%3A%2F%2Fapp.ensydo.com",
            "ensydo_invite=short&server=https%3A%2F%2Fapp.ensydo.com", "ensydo_invite=$handle", "ensydo_from=web&server=%",
            // A bad invitation isn't read as a browser's link.
            "ensydo_invite=short&ensydo_from=web&server=https%3A%2F%2Fapp.ensydo.com",
        )) assertNull(other, FirstStart.parse(other))
    }

    // @feature:account.sign-up-invite-only
    @Test
    fun noServerInTheClear() {
        assertEquals("https://a.example", FirstStart.origin("https://A.example:443/x?y#z"))
        assertEquals("http://localhost:5173", FirstStart.origin("http://localhost:5173/"))
        assertEquals("https://a.example", FirstStart.origin("https://user:pw@a.example"))
        for (bad in listOf("http://a.example", "http://localhost.a.example", "ftp://a.example", "javascript:x", "a.example", "")) assertNull(bad, FirstStart.origin(bad))
    }

    // @feature:account.sign-up-invite-only
    @Test
    fun anInvitationIsClaimedOnce() = runBlocking {
        var asked = 0
        val first = start(invite) { server, h -> asked++; "token of $h on $server" }
        val ref = first.look() as PlayReferrer.Invite
        assertEquals("token of $handle on https://app.ensydo.com", first.token(ref))
        assertNull("the next start", start(invite).look())
        assertEquals(1, asked)
    }

    // @feature:account.sign-up-invite-only
    @Test
    fun withoutAnAnswerTheNextStartAsksAgain() = runBlocking {
        val first = start(invite) { _, _ -> throw IOException("offline") }
        val ref = first.look() as PlayReferrer.Invite
        assertThrows(IOException::class.java) { runBlocking { first.token(ref) } }
        assertEquals(ref, start(invite).look())
        // Used up or expired there: not again.
        assertNull(start(invite) { _, _ -> null }.token(ref))
        assertNull(start(invite).look())
    }

    // @feature:account.app-handoff
    @Test
    fun aBrowsersLinkHoldsUntilAnAccountIsHere() = runBlocking {
        val web = "ensydo_from=web&server=https%3A%2F%2Fapp.ensydo.com"
        assertEquals(PlayReferrer.Browser("https://app.ensydo.com"), start(web).look())
        assertEquals(PlayReferrer.Browser("https://app.ensydo.com"), start(web).look())
        start(web).over()
        assertNull(start(web).look())
        assertNull("nor anything else", start(invite).look())
    }
}
