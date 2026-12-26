package com.ensydo.app

import android.app.Activity
import android.os.Looper
import com.ensydo.shared.Installer
import com.google.android.play.core.appupdate.testing.FakeAppUpdateManager
import com.google.android.play.core.install.model.AppUpdateType
import org.json.JSONObject
import org.junit.After
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.Robolectric
import org.robolectric.RobolectricTestRunner
import org.robolectric.Shadows.shadowOf

@RunWith(RobolectricTestRunner::class)
class PlayUpdateTest : AppTest() {

    private val a: Activity = Robolectric.buildActivity(Activity::class.java).setup().get()
    private val fake = FakeAppUpdateManager(a).also { f -> PlayUpdate.manager = { f } }

    @After
    fun reset() {
        PlayUpdate.manager = { com.google.android.play.core.appupdate.AppUpdateManagerFactory.create(it) }
    }

    private fun fromPlay() =
        shadowOf(a.packageManager).setInstallSourceInfo(a.packageName, Installer.PLAY, Installer.PLAY)

    private fun info(): JSONObject {
        var r: JSONObject? = null
        PlayUpdate.info(a) { r = it }
        shadowOf(Looper.getMainLooper()).idle()
        return r!!
    }

    private fun start(): String {
        var r: String? = null
        PlayUpdate.start(a) { r = it }
        shadowOf(Looper.getMainLooper()).idle()
        return r!!
    }

    @Test
    fun thePlayBuildHasIt() = assertTrue(PlayUpdate.BUILD)

    @Test
    fun aSideloadedApkNeverAsksPlay() {
        shadowOf(a.packageManager).setInstallSourceInfo(a.packageName, null, null)
        fake.setUpdateAvailable(1000, AppUpdateType.IMMEDIATE)
        assertEquals("unavailable", info().getString("state"))
        assertEquals("unavailable", start())
        assertFalse(fake.isImmediateFlowVisible)
    }

    @Test
    fun nothingNewer() {
        fromPlay()
        fake.setUpdateNotAvailable()
        assertEquals("none", info().getString("state"))
        assertEquals("none", start())
        assertFalse(fake.isImmediateFlowVisible)
    }

    @Test
    fun aNewerVersionShowsPlaysImmediateScreen() {
        fromPlay()
        fake.setUpdateAvailable(1000, AppUpdateType.IMMEDIATE)
        val i = info()
        assertEquals("available", i.getString("state"))
        assertEquals(1000, i.getInt("versionCode"))
        assertTrue(i.getBoolean("immediate"))
        assertEquals("started", start())
        assertTrue(fake.isImmediateFlowVisible)
    }

    @Test
    fun playNotAllowingTheImmediateFlowStartsNothing() {
        fromPlay()
        fake.setUpdateAvailable(1000, AppUpdateType.FLEXIBLE)
        assertFalse(info().getBoolean("immediate"))
        assertEquals("none", start())
        assertFalse(fake.isImmediateFlowVisible)
    }

    @Test
    fun anUpdateLeftInProgressIsReported() {
        // The web code then asks for Play's screen again (play-update.ts playPlan). The fake can't
        // resume a flow (it starts only UPDATE_AVAILABLE ones), real Play does.
        fromPlay()
        fake.setUpdateAvailable(1000, AppUpdateType.IMMEDIATE)
        assertEquals("started", start())
        fake.userAcceptsUpdate()
        fake.downloadStarts()
        assertEquals("inProgress", info().getString("state"))
    }
}
