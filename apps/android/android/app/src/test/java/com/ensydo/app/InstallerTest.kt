package com.ensydo.app

import android.content.Intent
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner
import org.robolectric.Shadows.shadowOf
import org.robolectric.annotation.Config

@RunWith(RobolectricTestRunner::class)
class InstallerTest : AppTest() {

    private fun installedBy(pkg: String?) =
        shadowOf(c.packageManager).setInstallSourceInfo(c.packageName, pkg, pkg)

    @Test
    fun playInstallsComeFromTheVending() {
        installedBy(Installer.PLAY)
        assertEquals(Installer.PLAY, Installer.source(c))
        assertTrue(Installer.fromPlay(c))
    }

    @Test
    fun sideloadedOrOtherStoresAreNotPlay() {
        installedBy("org.fdroid.fdroid")
        assertFalse(Installer.fromPlay(c))
        installedBy(null)
        assertNull(Installer.source(c))
        assertFalse(Installer.fromPlay(c))
    }

    @Test
    @Config(sdk = [29])
    fun beforeAndroid11TheOldCallTells() {
        @Suppress("DEPRECATION")
        c.packageManager.setInstallerPackageName(c.packageName, Installer.PLAY)
        assertTrue(Installer.fromPlay(c))
    }

    @Test
    fun theStorePageOpensInPlayThenTheBrowser() {
        val (store, web) = Installer.storePage("com.ensydo.app")
        assertEquals("market://details?id=com.ensydo.app", store.dataString)
        assertEquals(Installer.PLAY, store.`package`)
        assertEquals("https://play.google.com/store/apps/details?id=com.ensydo.app", web.dataString)
        assertNull(web.`package`)
        assertTrue(store.flags and Intent.FLAG_ACTIVITY_NEW_TASK != 0)
    }
}
