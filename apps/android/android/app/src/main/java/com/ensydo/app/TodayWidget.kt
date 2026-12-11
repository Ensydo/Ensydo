package com.ensydo.app

import android.app.PendingIntent
import android.appwidget.AppWidgetManager
import android.appwidget.AppWidgetProvider
import android.content.ComponentName
import android.content.Context
import android.content.Intent
import android.net.Uri
import android.widget.RemoteViews
import org.json.JSONObject

/**
 * The home-screen widget: Today's and overdue tasks from the snapshot (so it shows them offline
 * and after a restart). A tick goes into the queue and the row goes at once; a tap opens the
 * task, the header opens Today, + opens quick add.
 */
class TodayWidget : AppWidgetProvider() {

    override fun onUpdate(c: Context, m: AppWidgetManager, ids: IntArray) {
        for (id in ids) m.updateAppWidget(id, views(c, id))
        @Suppress("DEPRECATION")
        m.notifyAppWidgetViewDataChanged(ids, R.id.widget_list)
    }

    companion object {
        const val TICK = "com.ensydo.app.WIDGET_TICK"
        const val OPEN = "com.ensydo.app.WIDGET_OPEN"

        /** Today's rows from the snapshot, without the ones ticked off here and not applied yet. */
        fun rows(c: Context): List<JSONObject> {
            val today = Store.snapshot(c).optJSONArray("today") ?: return emptyList()
            return (0 until today.length())
                .mapNotNull { today.optJSONObject(it) }
                .filter { !Reminders.isDone(c, it.optString("id"), it.optString("occ", "")) }
        }

        /** Draws every widget again (after the snapshot or the queue changed). */
        fun update(c: Context) {
            val m = AppWidgetManager.getInstance(c)
            val ids = m.getAppWidgetIds(ComponentName(c, TodayWidget::class.java))
            if (ids.isEmpty()) return
            for (id in ids) m.updateAppWidget(id, views(c, id))
            @Suppress("DEPRECATION")
            m.notifyAppWidgetViewDataChanged(ids, R.id.widget_list)
        }

        private fun views(c: Context, widgetId: Int): RemoteViews {
            val l = Lang.of(c)
            val v = RemoteViews(c.packageName, R.layout.widget_today)
            val loggedIn = Store.snapshot(c).has("today")
            val count = rows(c).size
            v.setTextViewText(R.id.widget_title, l.getString(R.string.today))
            v.setTextViewText(R.id.widget_count, if (count == 0) "" else count.toString())
            v.setTextViewText(R.id.widget_empty, l.getString(if (loggedIn) R.string.today_none else R.string.widget_logged_out))
            v.setContentDescription(R.id.widget_add, l.getString(R.string.new_task))

            val svc = Intent(c, TodayWidgetService::class.java).putExtra(AppWidgetManager.EXTRA_APPWIDGET_ID, widgetId)
            svc.data = Uri.parse(svc.toUri(Intent.URI_INTENT_SCHEME))
            @Suppress("DEPRECATION")
            v.setRemoteAdapter(R.id.widget_list, svc)
            v.setEmptyView(R.id.widget_list, R.id.widget_empty)

            v.setOnClickPendingIntent(
                R.id.widget_header,
                PendingIntent.getActivity(c, 10, MainActivity.viewIntent(c, "today"), PendingIntent.FLAG_IMMUTABLE or PendingIntent.FLAG_UPDATE_CURRENT)
            )
            val add = Intent(c, QuickAddActivity::class.java).addFlags(Intent.FLAG_ACTIVITY_NEW_TASK or Intent.FLAG_ACTIVITY_CLEAR_TASK)
            v.setOnClickPendingIntent(R.id.widget_add, PendingIntent.getActivity(c, 11, add, PendingIntent.FLAG_IMMUTABLE or PendingIntent.FLAG_UPDATE_CURRENT))
            // Rows fill in the item and the action (TodayWidgetService); mutable for that. An activity,
            // not a broadcast: only an activity started from the click may open the app.
            val row = Intent(c, WidgetAction::class.java).addFlags(Intent.FLAG_ACTIVITY_NEW_TASK or Intent.FLAG_ACTIVITY_NO_ANIMATION)
            v.setPendingIntentTemplate(R.id.widget_list, PendingIntent.getActivity(c, 12, row, PendingIntent.FLAG_MUTABLE or PendingIntent.FLAG_UPDATE_CURRENT))
            return v
        }
    }
}
