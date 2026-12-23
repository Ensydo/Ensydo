package com.ensydo.nativeapp

import android.app.Application
import androidx.test.core.app.ApplicationProvider
import com.ensydo.nativeapp.ui.CardCalendar
import java.io.File
import org.junit.Assert.assertEquals
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner

/** A log-out leaves none of the account's plaintext copies in the cache (m6z6i52m). */
@RunWith(RobolectricTestRunner::class)
class ForgetFilesTest {
    private val app: Application = ApplicationProvider.getApplicationContext()

    // The shared .ics files (a task's title and notes) go, the one just shared too.
    // @feature:account.logout
    @Test
    fun logOutDeletesTheSharedCalendarFiles() {
        val dir = CardCalendar.dirOf(app).apply { mkdirs() }
        File(dir, "Pay rent.ics").writeText("BEGIN:VCALENDAR Pay rent")
        File(dir, "Just now.ics").apply { writeText("BEGIN:VCALENDAR Just now") }.setLastModified(System.currentTimeMillis() + 60_000)
        AppViewModel.forgetFiles(app)
        assertEquals(0, dir.list()?.size ?: 0)
    }
}
