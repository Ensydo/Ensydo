package com.ensydo.nativeapp.ui

import android.content.ActivityNotFoundException
import android.content.Context
import android.content.Intent
import android.provider.CalendarContract
import androidx.core.content.FileProvider
import com.ensydo.nativeapp.TaskCalendarModel
import java.io.File
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.withContext

/**
 * Add to calendar (`tasks.add-to-calendar`, the web's `addToCalendar` on phones): the event goes
 * to the calendar app's new-event screen (`CalendarContract`'s insert); without such an app, its
 * .ics file goes to the share sheet, which calendar apps and Files take.
 */
object CardCalendar {
    /** The calendar app's new event, filled in. */
    fun insert(e: TaskCalendarModel): Intent =
        Intent(Intent.ACTION_INSERT, CalendarContract.Events.CONTENT_URI)
            .putExtra(CalendarContract.EXTRA_EVENT_BEGIN_TIME, e.begin)
            .putExtra(CalendarContract.EXTRA_EVENT_END_TIME, e.end)
            .putExtra(CalendarContract.EXTRA_EVENT_ALL_DAY, e.allDay)
            .putExtra(CalendarContract.Events.TITLE, e.title)
            .apply { e.description?.let { putExtra(CalendarContract.Events.DESCRIPTION, it) } }

    /** Hands [e] to a calendar app, else its .ics to the share sheet (the file written off the main thread). */
    suspend fun add(context: Context, e: TaskCalendarModel) {
        try {
            context.startActivity(insert(e).addFlags(Intent.FLAG_ACTIVITY_NEW_TASK))
            return
        } catch (_: ActivityNotFoundException) {
        }
        val file = withContext(Dispatchers.IO) {
            // The cache's transfers/ is what the FileProvider shares (res/xml).
            File(context.cacheDir, "transfers/calendar").apply { mkdirs() }.resolve(e.name).apply { writeText(e.ics) }
        }
        val uri = FileProvider.getUriForFile(context, "${context.packageName}.files", file, e.name)
        val send = Intent(Intent.ACTION_SEND)
            .setType("text/calendar")
            .putExtra(Intent.EXTRA_STREAM, uri)
            .addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION)
        context.startActivity(Intent.createChooser(send, e.title).addFlags(Intent.FLAG_ACTIVITY_NEW_TASK))
    }
}
