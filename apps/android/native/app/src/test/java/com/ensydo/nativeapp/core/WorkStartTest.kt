package com.ensydo.nativeapp.core

import android.app.Application
import android.content.ComponentName
import android.content.pm.PackageManager
import androidx.test.core.app.ApplicationProvider
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNotNull
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner

/** On a full phone WorkManager's database doesn't open: the app starts all the same (the emulator's `full` case opens it so). */
@RunWith(RobolectricTestRunner::class)
class WorkStartTest {
    private val app: Application = ApplicationProvider.getApplicationContext()

    @Test
    fun theAppStartsWorkManagerItself() {
        val provider = ComponentName(app, "androidx.startup.InitializationProvider")
        val meta = app.packageManager.getProviderInfo(provider, PackageManager.GET_META_DATA).metaData
        assertEquals("androidx.startup", meta.getString(WorkStart::class.java.name))
        // Its own would throw on a thread of its own, and end the app.
        assertFalse(meta.containsKey("androidx.work.WorkManagerInitializer"))
    }

    @Test
    fun aDatabaseThatDoesNotOpenIsOnlyNoted() {
        val said = WorkStart.configuration().initializationExceptionHandler
        assertNotNull(said)
        said!!.accept(IllegalStateException("the file system is in a bad state", java.io.IOException()))
    }
}
