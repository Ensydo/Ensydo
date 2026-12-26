package com.ensydo.nativeapp.feedback

import android.content.Context
import androidx.test.core.app.ApplicationProvider
import com.ensydo.nativeapp.core.CoreDied
import java.io.File
import org.junit.After
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNull
import org.junit.Assert.assertSame
import org.junit.Assert.assertTrue
import org.junit.Before
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner
import uniffi.ensydo_core_uniffi.Fault
import uniffi.ensydo_core_uniffi.InternalException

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

    // A panic's message may quote a task: neither the note nor the system's crash report gets it.
    @Test
    fun aPanicsMessageGoesNowhere() {
        var handedOn: Throwable? = null
        Thread.setDefaultUncaughtExceptionHandler { _, e -> handedOn = e }
        Crashes.install(app)
        val panic = IllegalStateException("around it", InternalException("no entry for Call Dr. Weber"))
        Thread.getDefaultUncaughtExceptionHandler()!!.uncaughtException(Thread.currentThread(), panic)
        val note = File(app.filesDir, "last-crash.json").readText()
        assertTrue(note, "CoreDied" in note)
        // Where it was thrown is still told.
        assertTrue(note, "CrashesTest" in note)
        for (text in listOf(note, handedOn!!.stackTraceToString())) {
            assertFalse(text, "Weber" in text)
            assertFalse(text, "around it" in text)
        }
        // However deep it is.
        val deep = IllegalStateException("boom").apply { addSuppressed(RuntimeException(InternalException("Call Dr. Weber"))) }
        assertTrue(CoreDied.without(deep) is CoreDied)
        // Any other exception stays what it is.
        val other = IllegalStateException("boom")
        assertSame(other, CoreDied.without(other))
    }

    // A reminder, a job or a push starts the app without its screen.
    @Test
    fun everyStartOfTheAppNotesItsCrashes() {
        val provider = android.content.ComponentName(app, "androidx.startup.InitializationProvider")
        val meta = app.packageManager.getProviderInfo(provider, android.content.pm.PackageManager.GET_META_DATA).metaData
        assertEquals("androidx.startup", meta.getString(CrashStart::class.java.name))
        Thread.setDefaultUncaughtExceptionHandler { _, _ -> }
        CrashStart().create(app)
        Thread.getDefaultUncaughtExceptionHandler()!!.uncaughtException(Thread.currentThread(), IllegalStateException("boom"))
        assertTrue(File(app.filesDir, "last-crash").exists())
    }

    @Test
    fun aBugInTheBackgroundIsToldOfOnceForEachPlace() {
        val file = File(app.filesDir, "last-crash")
        val at = { line: Int -> CoreDied(at = Fault("ensydo-core/src/lists.rs", line.toUInt())) }
        Crashes.note(app, at(12))
        val time = file.readText().toLong()
        Crashes.check(app, now = time + 1000)
        assertEquals(time, Crashes.card.value)
        assertEquals("at rust.ensydo_core.src.lists.panic(lists.rs:12)", Crashes.crash.value!!.getJSONArray("frames").getString(0))
        Crashes.dismiss()
        // The job meets it again hours later: known. Another place isn't.
        Crashes.note(app, at(12))
        assertFalse(file.exists())
        Crashes.note(app, at(13))
        assertTrue(file.exists())
        // One that waits to be told of isn't written over.
        val before = (System.currentTimeMillis() - 1000).toString()
        file.writeText(before)
        Crashes.note(app, at(14))
        assertEquals(before, file.readText())
        // A real crash that can still be told of stays too.
        val yesterday = (System.currentTimeMillis() - 13 * 3_600_000L).toString()
        file.writeText(yesterday)
        File(app.filesDir, "last-crash.json").delete()
        Crashes.note(app, at(14))
        assertEquals(yesterday, file.readText())
        // One that nobody opened the app for in days isn't told of, so it's noted when it's met again.
        file.writeText("5000")
        Crashes.note(app, at(14))
        assertTrue(file.readText().toLong() > 5000)
        Crashes.check(app, now = System.currentTimeMillis() + 2 * Crashes.FRESH_MS)
        assertNull(Crashes.card.value)
        Crashes.note(app, at(14))
        assertTrue(file.exists())
    }
}
