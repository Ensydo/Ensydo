package com.ensydo.app

import android.content.Context
import android.content.Intent
import android.view.View
import android.widget.RemoteViews
import android.widget.RemoteViewsService
import org.json.JSONObject

/** The widget's rows (TodayWidget). */
class TodayWidgetService : RemoteViewsService() {

    override fun onGetViewFactory(intent: Intent): RemoteViewsFactory = Rows(applicationContext)

    class Rows(private val c: Context) : RemoteViewsFactory {

        private var rows: List<JSONObject> = emptyList()

        override fun onCreate() {}

        override fun onDataSetChanged() {
            rows = TodayWidget.rows(c)
        }

        override fun onDestroy() {}

        override fun getCount(): Int = rows.size

        override fun getViewAt(position: Int): RemoteViews {
            val v = RemoteViews(c.packageName, R.layout.widget_row)
            val r = rows.getOrNull(position) ?: return v
            val id = r.optString("id")
            val l = Lang.of(c)
            v.setTextViewText(R.id.row_title, r.optString("title").ifEmpty { l.getString(R.string.untitled) })
            val due = r.optString("due")
            v.setTextViewText(R.id.row_due, due)
            v.setViewVisibility(R.id.row_due, if (due.isEmpty()) View.GONE else View.VISIBLE)
            v.setTextColor(R.id.row_due, c.getColor(if (r.optBoolean("late")) R.color.widget_late else R.color.widget_muted))
            val check = when (r.optInt("priority", 0)) {
                3 -> R.drawable.widget_check_high
                2 -> R.drawable.widget_check_medium
                1 -> R.drawable.widget_check_low
                else -> R.drawable.widget_check
            }
            v.setImageViewResource(R.id.row_check, check)
            v.setContentDescription(R.id.row_check, l.getString(R.string.done))
            v.setOnClickFillInIntent(
                R.id.row_check,
                Intent().setAction(TodayWidget.TICK).putExtra(Reminders.EXTRA_ITEM, id).putExtra(Reminders.EXTRA_OCC, r.optString("occ", ""))
            )
            v.setOnClickFillInIntent(R.id.row_text, Intent().setAction(TodayWidget.OPEN).putExtra(Reminders.EXTRA_ITEM, id))
            return v
        }

        override fun getLoadingView(): RemoteViews? = null

        override fun getViewTypeCount(): Int = 1

        override fun getItemId(position: Int): Long = rows.getOrNull(position)?.optString("id")?.hashCode()?.toLong() ?: position.toLong()

        override fun hasStableIds(): Boolean = true
    }
}
