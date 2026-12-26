package com.ensydo.nativeapp.feedback

import android.content.Context
import androidx.test.core.app.ApplicationProvider
import java.io.File
import org.junit.After
import org.junit.Assert.assertEquals
import org.junit.Assert.assertNull
import org.junit.Before
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner

/** A crash is noted as the process ends and told of once, at the next start, while it's fresh. */
@RunWith(RobolectricTestRunner::class)
class CrashesTest {
    private val app = ApplicationProvider.getApplicationContext<Context>()
    private val before = Thread.getDefaultUncaughtExceptionHandler()

    @Before
    fun clear() {
        Crashes.dismiss()
        app.getSharedPreferences("crashes", Context.MODE_PRIVATE).edit().clear().commit()
        File(app.filesDir, "last-crash").delete()
    }

    @After
    fun restore() {
        Thread.setDefaultUncaughtExceptionHandler(before)
        Crashes.dismiss()
    }

    // @feature:updates.card-swipe-away
    @Test
    fun anUncaughtExceptionIsToldOfOnceAtTheNextStart() {
        var handedOn = 0
        Thread.setDefaultUncaughtExceptionHandler { _, _ -> handedOn++ }
        Crashes.install(app)
        Crashes.install(app)
        Thread.getDefaultUncaughtExceptionHandler()!!.uncaughtException(Thread.currentThread(), IllegalStateException("boom"))
        // The system's handler still ends the process, once.
        assertEquals(1, handedOn)
        val at = File(app.filesDir, "last-crash").readText().toLong()

        Crashes.check(app, now = at + 1000)
        assertEquals(at, Crashes.card.value)
        Crashes.dismiss()
        // The start after: not again.
        Crashes.check(app, now = at + 60_000)
        assertNull(Crashes.card.value)
    }

    @Test
    fun aCrashFromBeforeThisAppWasInstalledIsNotToldOf() {
        // The Capacitor app's, whose update this app is.
        val info = app.packageManager.getPackageInfo(app.packageName, 0).apply { lastUpdateTime = 5_000 }
        org.robolectric.Shadows.shadowOf(app.packageManager).installPackage(info)
        File(app.filesDir, "last-crash").writeText("4000")
        Crashes.check(app, now = 6_000)
        assertNull(Crashes.card.value)
        // Its own after that is.
        File(app.filesDir, "last-crash").writeText("7000")
        Crashes.check(app, now = 8_000)
        assertEquals(7_000L, Crashes.card.value)
    }

    // @feature:updates.card-swipe-away
    @Test
    fun aCrashFromAnotherDayIsNotToldOf() {
        File(app.filesDir, "last-crash").writeText("1000")
        Crashes.check(app, now = 1000 + Crashes.FRESH_MS + 1)
        assertNull(Crashes.card.value)
    }
}
