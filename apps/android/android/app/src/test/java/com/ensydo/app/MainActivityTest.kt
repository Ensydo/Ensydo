package com.ensydo.app

import android.content.Intent
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNull
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner
import org.robolectric.Shadows.shadowOf

@RunWith(RobolectricTestRunner::class)
class MainActivityTest : AppTest() {

    @Test
    fun openRequestIsNullWithoutExtras() {
        assertNull(MainActivity.openRequest(Intent()))
    }

    @Test
    fun openRequestTakesTheTaskFirstAndOnlyOnce() {
        val i = Intent()
            .putExtra(MainActivity.EXTRA_TASK, "t1")
            .putExtra(MainActivity.EXTRA_VIEW, "today")
            .putExtra(MainActivity.EXTRA_DRAFT, "draft")
            .putExtra(MainActivity.EXTRA_ADD, "inbox")
        val r = MainActivity.openRequest(i)!!
        assertEquals("t1", r.getString("task"))
        assertFalse(r.has("view"))
        // Taken: a recreated activity doesn't open it again.
        assertNull(MainActivity.openRequest(i))
    }

    /** From a reminder: when it was due goes along, so it's seen up to then (8O5Exzuz). */
    @Test
    fun aRemindersTapSaysWhenItWasDue() {
        val i = shadowOf(MainActivity.openIntent(c, "t1", 7, 900_000L)).savedIntent
        assertEquals(900_000L, MainActivity.openRequest(i)!!.getLong("reminderAt"))
        assertFalse(i.hasExtra(MainActivity.EXTRA_REMINDER_AT))
        // A widget's row has none.
        assertFalse(MainActivity.openRequest(shadowOf(MainActivity.openIntent(c, "t1", 8)).savedIntent)!!.has("reminderAt"))
    }

    @Test
    fun openRequestOrder() {
        assertEquals("today", MainActivity.openRequest(Intent().putExtra(MainActivity.EXTRA_VIEW, "today").putExtra(MainActivity.EXTRA_ADD, "inbox"))!!.getString("view"))
        assertEquals("inbox", MainActivity.openRequest(Intent().putExtra(MainActivity.EXTRA_ADD, "inbox").putExtra(MainActivity.EXTRA_DRAFT, "x"))!!.getString("add"))
        assertEquals("x", MainActivity.openRequest(Intent().putExtra(MainActivity.EXTRA_DRAFT, "x"))!!.getString("draft"))
        val settings = MainActivity.settingsIntent(c, "notifications")
        assertEquals("notifications", MainActivity.openRequest(settings)!!.getString("settings"))
        assertNull(MainActivity.openRequest(settings))
    }

    @Test
    fun openIntentCarriesTheTask() {
        val saved = shadowOf(MainActivity.openIntent(c, "t1", 5)).savedIntent
        assertEquals(MainActivity::class.java.name, saved.component!!.className)
        assertEquals("t1", saved.getStringExtra(MainActivity.EXTRA_TASK))
        assertNull(shadowOf(MainActivity.openIntent(c, null, 6)).savedIntent.getStringExtra(MainActivity.EXTRA_TASK))
    }

    @Test
    fun viewIntentOpensAView() {
        val i = MainActivity.viewIntent(c, "today")
        assertEquals("today", i.getStringExtra(MainActivity.EXTRA_VIEW))
        assertEquals(Intent.FLAG_ACTIVITY_NEW_TASK, i.flags and Intent.FLAG_ACTIVITY_NEW_TASK)
    }
}
