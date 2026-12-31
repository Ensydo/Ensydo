package com.ensydo.app

import android.app.AlarmManager
import android.app.LocaleManager
import android.app.PendingIntent
import android.appwidget.AppWidgetManager
import android.appwidget.AppWidgetProvider
import android.content.BroadcastReceiver
import android.content.ComponentName
import android.content.Context
import android.content.Intent
import android.content.res.Configuration
import android.net.Uri
import android.os.Build
import android.util.Log
import android.widget.RemoteViews
import com.ensydo.nativeapp.MainActivity
import com.ensydo.nativeapp.R
import com.ensydo.nativeapp.capture.OldIntents
import com.ensydo.nativeapp.core.MoveGate
import com.ensydo.nativeapp.core.OffMain
import com.ensydo.nativeapp.lock.AppLock
import com.ensydo.nativeapp.reminders.AlarmReceiver
import com.ensydo.nativeapp.reminders.Notices
import com.ensydo.nativeapp.reminders.PendingActions
import com.ensydo.nativeapp.reminders.ReminderWork
import com.ensydo.nativeapp.ui.LegacyLanguage
import com.ensydo.nativeapp.widget.GlanceBook
import com.ensydo.nativeapp.widget.GlanceModel
import com.ensydo.nativeapp.widget.GlanceRow
import java.time.LocalDate
import java.time.ZoneId
import java.util.concurrent.Executors
import org.json.JSONObject

/**
 * The Today widget (v6FsxR3e): today's and overdue tasks, as the Capacitor app's and under its
 * class's name, so that a widget placed before the update in place stays. It shows what the core
 * last worked out ([GlanceBook]), offline, after a restart and with the app closed too. A tick
 * goes on disk and the row goes at once ([ticked]), then the core writes it as a reminder's Done;
 * a tap opens the task, the header opens Today, + opens quick add. All of its work is off the
 * main thread.
 */
// @feature:capture.today-widget
class TodayWidget : AppWidgetProvider() {

    /** Placed, a restart or an update of the app (the system asks), a new day, the clock, the zone or the language. */
    override fun onReceive(context: Context, intent: Intent) {
        if (intent.action !in REDRAWS) return super.onReceive(context, intent)
        val c = context.applicationContext
        later { update(c) }
    }

    companion object {
        private const val TAG = "EnsydoWidget"

        const val TICK = "com.ensydo.app.WIDGET_TICK"
        const val OPEN = "com.ensydo.app.WIDGET_OPEN"

        /** The task a row is of, and the occurrence its box ticks off. */
        const val ITEM = "item"
        const val OCC = "occ"

        /** A new day began. */
        const val DAY = "com.ensydo.app.WIDGET_DAY"

        private val REDRAWS = setOf(
            AppWidgetManager.ACTION_APPWIDGET_UPDATE,
            Intent.ACTION_LOCALE_CHANGED,
            Intent.ACTION_TIME_CHANGED,
            Intent.ACTION_TIMEZONE_CHANGED,
            DAY,
        )

        /** How late a new day may show: Android's shortest window. */
        private const val DAY_WINDOW_MS = 10 * 60_000L

        private val worker = Executors.newSingleThreadExecutor { Thread(it, "ensydo-widget").apply { isDaemon = true } }

        /** [work] off the main thread, after what's under way; the receiver stays until it's done. */
        internal fun BroadcastReceiver.later(work: () -> Unit) {
            val result = goAsync()
            worker.execute {
                try {
                    work()
                } finally {
                    result?.finish()
                }
            }
        }

        /** What the widget shows now; null: nobody signed in, nothing worked out yet, or the app's lock keeps it out. */
        internal class Shown(val rows: List<GlanceRow>, val timeFormat: String)

        /** Today's rows, without the occurrences ticked off on this phone and not written yet. */
        internal fun shown(c: Context): Shown? {
            if (AppLock.of(c).hidesTasks()) return null
            val model = GlanceBook.load(c) ?: return null
            val ticked = PendingActions.done(c)
            return Shown(model.on(LocalDate.now().toString()).filterNot { it.id to it.occ in ticked }, model.timeFormat)
        }

        /**
         * Draws every widget again, the list widgets ([ListWidget]) too (what's kept, or the taps waiting, changed). Never on the main
         * thread; one at a time, each reading what's kept itself, so the last one drawn is the newest.
         */
        @Synchronized
        fun update(c: Context) {
            OffMain.check("TodayWidget.update")
            try {
                val m = AppWidgetManager.getInstance(c) ?: return
                val ids = m.getAppWidgetIds(ComponentName(c, TodayWidget::class.java))
                val lists = m.getAppWidgetIds(ComponentName(c, ListWidget::class.java))
                if (ids.isEmpty() && lists.isEmpty()) return
                nextDay(c)
                if (ids.isNotEmpty()) {
                    val shown = shown(c)
                    for (id in ids) draw { m.updateAppWidget(id, views(c, id, shown)) }
                }
                for (id in lists) draw { m.updateAppWidget(id, ListWidget.views(c, id)) }
                @Suppress("DEPRECATION")
                m.notifyAppWidgetViewDataChanged(ids + lists, R.id.widget_list)
            } catch (e: Exception) {
                Log.w(TAG, "the widgets couldn't be drawn: ${e::class.simpleName}")
            }
        }

        /** One that can't be drawn doesn't keep the others from it. */
        private fun draw(one: () -> Unit) = try {
            one()
        } catch (e: Exception) {
            Log.w(TAG, "a widget couldn't be drawn: ${e::class.simpleName}")
            Unit
        }

        /** [update], from any thread. */
        fun redraw(c: Context) {
            val app = c.applicationContext
            worker.execute { update(app) }
        }

        /**
         * A row's box: the Done is kept on disk ([PendingActions]) and the row goes, both at once
         * however many come and whatever a core is writing; then the core writes it
         * ([AlarmReceiver.WRITE]), or the job, should this process die.
         */
        internal fun ticked(c: Context, id: String, occ: String) {
            val now = System.currentTimeMillis()
            worker.execute {
                // A row the launcher still had: the lock shows none.
                if (AppLock.of(c).hidesTasks()) return@execute update(c)
                try {
                    PendingActions.add(c, AlarmReceiver.doneEvent(id, occ, now))
                } catch (e: Exception) {
                    // Not kept: the row stays, to be ticked again.
                    Log.w(TAG, "a tick couldn't be kept: ${e::class.simpleName}")
                    return@execute
                }
                update(c)
                Notices.dismiss(c, id)
                ReminderWork.later(c)
                c.sendBroadcast(AlarmReceiver.write(c))
            }
        }

        /** The next midnight draws the next day's rows. */
        private fun nextDay(c: Context) {
            val at = LocalDate.now().plusDays(1).atStartOfDay(ZoneId.systemDefault()).toInstant().toEpochMilli()
            val pi = PendingIntent.getBroadcast(c, 13, Intent(c, TodayWidget::class.java).setAction(DAY), PendingIntent.FLAG_IMMUTABLE or PendingIntent.FLAG_UPDATE_CURRENT)
            // Not while the phone sleeps: nobody sees it then.
            c.getSystemService(AlarmManager::class.java).setWindow(AlarmManager.RTC, at, DAY_WINDOW_MS, pi)
        }

        /** [c] in the app's language: the choice in Settings, right after it was made too. */
        internal fun inLanguage(c: Context): Context {
            if (Build.VERSION.SDK_INT < Build.VERSION_CODES.TIRAMISU) return LegacyLanguage.wrap(c)
            val m = c.getSystemService(LocaleManager::class.java) ?: return c
            val chosen = m.applicationLocales
            if (chosen.isEmpty) return c
            return c.createConfigurationContext(Configuration(c.resources.configuration).apply { setLocales(chosen) })
        }

        internal fun views(c: Context, widgetId: Int, shown: Shown?): RemoteViews {
            val l = inLanguage(c)
            val v = RemoteViews(c.packageName, R.layout.widget_today)
            val count = shown?.rows?.size ?: 0
            v.setTextViewText(R.id.widget_title, l.getString(R.string.today))
            v.setTextViewText(R.id.widget_count, if (count == 0) "" else count.toString())
            val empty = when {
                shown != null -> l.getString(R.string.today_none)
                // The old app's data is on its way (MoveGate): nobody has to log in for it.
                !MoveGate.settled(c) -> ""
                GlanceBook.signedIn(c) == null -> l.getString(R.string.open_to_log_in)
                AppLock.of(c).hidesTasks() -> l.getString(R.string.app_lock_locked)
                // Signed in, and the core hasn't worked them out yet.
                else -> ""
            }
            v.setTextViewText(R.id.widget_empty, empty)
            v.setContentDescription(R.id.widget_add, l.getString(R.string.new_task))

            rows(c, v, Intent(c, TodayWidgetService::class.java).putExtra(AppWidgetManager.EXTRA_APPWIDGET_ID, widgetId))

            val fixed = PendingIntent.FLAG_IMMUTABLE or PendingIntent.FLAG_UPDATE_CURRENT
            v.setOnClickPendingIntent(R.id.widget_header, PendingIntent.getActivity(c, 10, app(c).putExtra(OldIntents.VIEW, "today"), fixed))
            val add = Intent(c, QuickAddActivity::class.java).addFlags(Intent.FLAG_ACTIVITY_NEW_TASK or Intent.FLAG_ACTIVITY_CLEAR_TASK)
            v.setOnClickPendingIntent(R.id.widget_add, PendingIntent.getActivity(c, 11, add, fixed))
            return v
        }

        /** The list of [v], its rows from the service [svc] asks for. */
        internal fun rows(c: Context, v: RemoteViews, svc: Intent) {
            // (Each widget's own: the system tells services apart by their data, not by the extras.)
            svc.data = Uri.parse(svc.toUri(Intent.URI_INTENT_SCHEME))
            @Suppress("DEPRECATION")
            v.setRemoteAdapter(R.id.widget_list, svc)
            v.setEmptyView(R.id.widget_list, R.id.widget_empty)
            // Rows fill in the task and the action (TodayWidgetService): mutable for that, and only for
            // this class, which no other app can start. An activity, not a broadcast: only an activity
            // started from the click may open the app.
            val row = Intent(c, WidgetAction::class.java).addFlags(Intent.FLAG_ACTIVITY_NEW_TASK or Intent.FLAG_ACTIVITY_NO_ANIMATION)
            v.setPendingIntentTemplate(R.id.widget_list, PendingIntent.getActivity(c, 12, row, PendingIntent.FLAG_MUTABLE or PendingIntent.FLAG_UPDATE_CURRENT))
        }

        /** The app, as it is or started. */
        internal fun app(c: Context): Intent = Intent(c, MainActivity::class.java).addFlags(Intent.FLAG_ACTIVITY_NEW_TASK or Intent.FLAG_ACTIVITY_SINGLE_TOP)
    }
}
