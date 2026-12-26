package com.ensydo.nativeapp.store

import android.app.Activity
import com.ensydo.shared.Installer
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.Robolectric
import org.robolectric.RobolectricTestRunner
import org.robolectric.Shadows.shadowOf

@RunWith(RobolectricTestRunner::class)
class PlayUpdateTest {

    @Test
    fun theFDroidBuildHasNone() = assertFalse(PlayUpdate.BUILD)

    @Test
    fun evenWhenPlayInstalledIt() {
        val a = Robolectric.buildActivity(Activity::class.java).setup().get()
        shadowOf(a.packageManager).setInstallSourceInfo(a.packageName, Installer.PLAY, Installer.PLAY)
        var info: String? = null
        PlayUpdate.info(a) { info = it.getString("state") }
        var started: String? = null
        PlayUpdate.start(a) { started = it }
        assertEquals("unavailable", info)
        assertEquals("unavailable", started)
    }
}
