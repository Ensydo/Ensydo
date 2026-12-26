package com.ensydo.nativeapp.watch

import android.content.ComponentName
import android.content.Context
import android.content.Intent
import android.net.Uri
import androidx.test.core.app.ApplicationProvider
import com.ensydo.nativeapp.R
import com.google.android.gms.wearable.MessageEvent
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.Robolectric
import org.robolectric.RobolectricTestRunner

/** The Data Layer's own part of the watch app's phone side. */
@RunWith(RobolectricTestRunner::class)
class WearServiceTest {
    private val c: Context = ApplicationProvider.getApplicationContext()

    // @feature:capture.watch
    @Test
    fun theWatchFindsThePhoneAndItsMessagesArrive() {
        // As the watch's Phone.kt names it.
        assertEquals(listOf("ensydo_phone"), c.resources.getStringArray(R.array.android_wear_capabilities).toList())
        for (path in listOf(WatchLink.ADD, WatchLink.DONE, WatchLink.HELLO)) {
            val i = Intent("com.google.android.gms.wearable.MESSAGE_RECEIVED", Uri.parse("wear://watch$path")).setPackage(c.packageName)
            assertEquals(ComponentName(c, WearService::class.java), i.resolveService(c))
        }
        val s = Robolectric.setupService(WearService::class.java)
        val hello = object : MessageEvent {
            override fun getRequestId() = 1
            override fun getPath() = WatchLink.HELLO
            override fun getData() = ByteArray(0)
            override fun getSourceNodeId() = "watch"
        }
        Thread { s.onMessageReceived(hello) }.apply { start() }.join()
        assertTrue(WatchLink.inUse(c))
    }

    // @feature:capture.watch
    @Test
    fun withoutPlayServicesThereIsNoWatchAndNothingBreaks() {
        var there = false
        Wear.put(c, "{}", 1) { there = true }
        assertFalse(there)
        assertFalse(Wear.watchHere(c))
    }

    private fun Intent.resolveService(c: Context): ComponentName? =
        c.packageManager.resolveService(this, 0)?.serviceInfo?.let { ComponentName(it.packageName, it.name) }
}
