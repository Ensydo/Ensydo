package com.ensydo.nativeapp.reminders

import android.app.Notification
import android.app.NotificationManager
import android.content.Context
import androidx.test.core.app.ApplicationProvider
import org.junit.After
import org.junit.Assert.assertEquals
import org.junit.Assert.assertTrue
import org.junit.Before
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner
import org.robolectric.Shadows.shadowOf
import org.robolectric.annotation.Config

/** An invitation told while the app is out of view (AbsnXt3G): once, without saying who or what. */
@RunWith(RobolectricTestRunner::class)
class InvitationNoticesTest {
    private val c: Context = ApplicationProvider.getApplicationContext()
    private val nm = c.getSystemService(NotificationManager::class.java)
    private val now = 1_800_000_000_000L
    private val hour = 3_600_000L

    private fun <T> offMain(work: () -> T): T {
        var out: Result<T>? = null
        Thread { out = runCatching(work) }.apply { start() }.join()
        return out!!.getOrThrow()
    }

    private fun tell(vararg waiting: String, inView: Boolean = false, at: Long = now) =
        offMain { InvitationNotices.tell(c, waiting.toSet(), inView, at) }

    private fun shown() = nm.activeNotifications.filter { it.tag == InvitationNotices.TAG }.map { it.notification }

    private fun swipe() = offMain { InvitationNotices.seen(c) }

    @Before
    @After
    fun clear() = offMain { Notices.clear(c) }

    // @feature:share.invitation-notices
    @Test
    fun aNewInvitationIsToldWithoutSayingWhoOrWhat() {
        tell("l1")
        val n = shown().single()
        assertEquals("New invitation", n.extras.getString(Notification.EXTRA_TITLE))
        assertEquals("Open Ensydo to see who it’s from.", n.extras.getString(Notification.EXTRA_TEXT))
        assertEquals("New invitation", n.publicVersion.extras.getString(Notification.EXTRA_TITLE))
        // Its own channel, to turn off in the phone's settings.
        assertEquals("Invitations", nm.getNotificationChannel(n.channelId).name)
        assertEquals("com.ensydo.nativeapp.MainActivity", shadowOf(n.contentIntent).savedIntent.component!!.className)
    }

    // @feature:share.invitation-notices
    @Test
    @Config(qualifiers = "de")
    fun inGerman() {
        tell("l1")
        val n = shown().single()
        assertEquals("Neue Einladung", n.extras.getString(Notification.EXTRA_TITLE))
        assertEquals("Öffne Ensydo, um zu sehen, von wem sie ist.", n.extras.getString(Notification.EXTRA_TEXT))
    }

    // @feature:share.invitation-notices
    @Test
    fun eachIsToldOnceAndSeveralAreOneNotification() {
        tell("l1")
        swipe()
        tell("l1", at = now + hour)
        assertEquals(0, shown().size)
        // Another one: again one, silent while the last is still there.
        tell("l1", "l2", at = now + hour)
        tell("l1", "l2", "g1", at = now + hour)
        assertEquals(1, shown().size)
        assertTrue(shown().single().flags and Notification.FLAG_ONLY_ALERT_ONCE != 0)
    }

    // @feature:share.invitation-notices
    @Test
    fun takenBackItGoesAndSentAgainTheSameDayIsntToldAgain() {
        tell("l1")
        tell()
        assertEquals(0, shown().size)
        tell("l1", at = now + 2 * hour)
        assertEquals(0, shown().size)
        // A day after it went it's a new one.
        tell(at = now + 27 * hour)
        tell("l1", at = now + 28 * hour)
        assertEquals(1, shown().size)
    }

    // @feature:share.invitation-notices
    @Test
    fun atMostFiveADay() {
        val lists = (1..7).map { "l$it" }
        for (n in 1..5) {
            tell(*lists.take(n).toTypedArray(), at = now + n)
            assertEquals(1, shown().size)
            swipe()
        }
        tell(*lists.take(6).toTypedArray(), at = now + hour)
        assertEquals(0, shown().size)
        tell(*lists.toTypedArray(), at = now + 25 * hour)
        assertEquals(1, shown().size)
    }

    // @feature:share.invitation-notices
    @Test
    fun inViewTheAppTellsItItself() {
        tell("l1", inView = true)
        tell("l1")
        assertEquals(0, shown().size)
        // One on screen goes once the app is in view.
        tell("l1", "l2")
        assertEquals(1, shown().size)
        tell("l1", "l2", inView = true)
        assertEquals(0, shown().size)
    }

    // @feature:share.invitation-notices
    @Test
    fun withNotificationsOffItIsNeitherShownNorMadeUpFor() {
        val prefs = c.getSharedPreferences("ensydo-notify", Context.MODE_PRIVATE)
        prefs.edit().putBoolean("off", true).commit()
        try {
            tell("l1")
        } finally {
            prefs.edit().remove("off").commit()
        }
        tell("l1")
        assertEquals(0, shown().size)
    }

    // @feature:share.invitation-notices
    @Test
    fun signedOutNothingStays() {
        tell("l1")
        offMain { Notices.clear(c) }
        assertEquals(0, nm.activeNotifications.size)
        assertTrue(c.getSharedPreferences("ensydo-invitations", Context.MODE_PRIVATE).all.isEmpty())
    }
}
