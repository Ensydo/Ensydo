package com.ensydo.nativeapp.ui

import android.content.ActivityNotFoundException
import android.content.Context
import android.content.Intent
import android.provider.CalendarContract
import androidx.core.content.FileProvider
import com.ensydo.nativeapp.TaskCalendarModel
import com.ensydo.nativeapp.core.Transfers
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
        val file = withContext(Dispatchers.IO) { write(dirOf(context), e) }
        val uri = FileProvider.getUriForFile(context, "${context.packageName}.files", file, e.name)
        val send = Intent(Intent.ACTION_SEND)
            .setType("text/calendar")
            .putExtra(Intent.EXTRA_STREAM, uri)
            .addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION)
        context.startActivity(Intent.createChooser(send, e.title).addFlags(Intent.FLAG_ACTIVITY_NEW_TASK))
    }

    /**
     * Where the shared .ics files go: in the cache's transfers/, what the FileProvider shares
     * (res/xml/file_paths.xml). They hold a task's title and notes in plain text, so they're kept
     * only until the next share ([write]) or the app's next start ([sweep]).
     */
    fun dirOf(context: Context): File = File(Transfers.dirOf(context), "calendar")

    /** Writes [e]'s .ics into [dir] in place of the ones shared before; blocking, off the main thread. */
    internal fun write(dir: File, e: TaskCalendarModel): File {
        dir.mkdirs()
        dir.listFiles { f -> f.isFile && f.name != e.name }?.forEach { it.delete() }
        return dir.resolve(e.name).apply { writeText(e.ics) }
    }

    /** Deletes every .ics left in [dir] from before [olderThan] (handed to another app); how many. One shared since stays. Blocking. */
    fun sweep(dir: File, olderThan: Long): Int = dir.listFiles { f -> f.isFile && f.lastModified() < olderThan }?.count { it.delete() } ?: 0
}
