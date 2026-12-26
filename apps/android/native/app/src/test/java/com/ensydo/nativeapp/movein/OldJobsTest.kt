package com.ensydo.nativeapp.movein

import android.app.NotificationChannel
import android.app.NotificationManager
import android.app.PendingIntent
import android.content.Context
import androidx.test.core.app.ApplicationProvider
import androidx.work.ExistingWorkPolicy
import androidx.work.OneTimeWorkRequestBuilder
import androidx.work.WorkInfo
import androidx.work.WorkManager
import androidx.work.testing.WorkManagerTestInitHelper
import com.ensydo.nativeapp.AppId
import com.ensydo.nativeapp.capture.QuickAddNotice
import java.util.concurrent.TimeUnit
import org.junit.Assert.assertEquals
import org.junit.Assert.assertNotNull
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Before
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner

/** What Android still holds of the Capacitor app's after its update to this one. */
@RunWith(RobolectricTestRunner::class)
class OldJobsTest {
    private val c: Context = ApplicationProvider.getApplicationContext()
    private val nm get() = c.getSystemService(NotificationManager::class.java)
    private val wm get() = WorkManager.getInstance(c)

    @Before
    fun theOldApps() {
        WorkManagerTestInitHelper.initializeTestWorkManager(c)
        for (name in OldJobs.WORK + "ours") {
            wm.enqueueUniqueWork(name, ExistingWorkPolicy.REPLACE, OneTimeWorkRequestBuilder<MoveInWork>().setInitialDelay(1, TimeUnit.DAYS).build()).result.get()
        }
        for (id in OldJobs.CHANNELS + QuickAddNotice.CHANNEL) nm.createNotificationChannel(NotificationChannel(id, id, NotificationManager.IMPORTANCE_LOW))
        OldJobs.watchdog(c, PendingIntent.FLAG_UPDATE_CURRENT)
    }

    private fun waits(name: String) = wm.getWorkInfosForUniqueWork(name).get().single().state == WorkInfo.State.ENQUEUED

    // @feature:app.move-in
    @Test
    fun itsJobsAndChannelsGoAndOursStay() {
        OldJobs.stop(c, AppId.CAPACITOR)
        assertEquals(listOf(false, false, true), (OldJobs.WORK + "ours").map(::waits))
        assertNull(OldJobs.watchdog(c, PendingIntent.FLAG_NO_CREATE))
        for (id in OldJobs.CHANNELS) assertNull(id, nm.getNotificationChannel(id))
        // The person's settings of quick add's notification go on.
        assertEquals(NotificationManager.IMPORTANCE_LOW, nm.getNotificationChannel(QuickAddNotice.CHANNEL).importance)
        // The next try finds nothing, and that's fine.
        OldJobs.stop(c, AppId.CAPACITOR)
    }

    @Test
    fun besideTheOldAppNothingIsTouched() {
        OldJobs.stop(c, "com.ensydo.nativeapp")
        assertTrue(OldJobs.WORK.all(::waits))
        assertNotNull(OldJobs.watchdog(c, PendingIntent.FLAG_NO_CREATE))
        for (id in OldJobs.CHANNELS) assertNotNull(id, nm.getNotificationChannel(id))
    }
}
