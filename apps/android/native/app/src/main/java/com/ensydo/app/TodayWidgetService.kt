package com.ensydo.app

import android.content.Context
import android.content.Intent
import android.text.format.DateFormat
import android.view.View
import android.widget.RemoteViews
import android.widget.RemoteViewsService
import com.ensydo.nativeapp.R
import com.ensydo.nativeapp.ui.RowWords
import com.ensydo.nativeapp.ui.clock24
import com.ensydo.nativeapp.widget.GlanceRow
import java.util.Locale

/** The Today widget's rows ([TodayWidget]). */
class TodayWidgetService : RemoteViewsService() {

    override fun onGetViewFactory(intent: Intent): RemoteViewsFactory = Rows(applicationContext)

    /** Its calls come on the binder's threads. */
    class Rows(private val c: Context) : RemoteViewsFactory {
        private var rows: List<GlanceRow> = emptyList()
        private var words: RowWords? = null
        private var l: Context = c

        override fun onCreate() = Unit

        override fun onDataSetChanged() {
            val shown = TodayWidget.shown(c)
            l = TodayWidget.inLanguage(c)
            words = words(l, clock24(shown?.timeFormat ?: "auto", DateFormat.is24HourFormat(c)))
            rows = shown?.rows.orEmpty()
        }

        override fun onDestroy() = Unit

        override fun getCount(): Int = rows.size

        override fun getViewAt(position: Int): RemoteViews {
            val v = RemoteViews(c.packageName, R.layout.widget_row)
            val r = rows.getOrNull(position) ?: return v
            v.setTextViewText(R.id.row_title, r.title.ifEmpty { l.getString(R.string.untitled) })
            // Overdue: the day it was. Today: the time alone.
            val due = r.due?.let { d -> if (r.late) words?.due(d) else d.time?.let { words?.time(it) } }.orEmpty()
            v.setTextViewText(R.id.row_due, due)
            v.setTextViewText(R.id.row_due_late, due)
            v.setViewVisibility(R.id.row_due, if (due.isEmpty() || r.late) View.GONE else View.VISIBLE)
            v.setViewVisibility(R.id.row_due_late, if (due.isEmpty() || !r.late) View.GONE else View.VISIBLE)
            val check = when (r.priority) {
                3 -> R.drawable.widget_check_high
                2 -> R.drawable.widget_check_medium
                1 -> R.drawable.widget_check_low
                else -> R.drawable.widget_check
            }
            v.setImageViewResource(R.id.row_check, check)
            v.setContentDescription(R.id.row_check, l.getString(R.string.tile_done))
            v.setOnClickFillInIntent(
                R.id.row_check,
                Intent().setAction(TodayWidget.TICK).putExtra(TodayWidget.ITEM, r.id).putExtra(TodayWidget.OCC, r.occ),
            )
            v.setOnClickFillInIntent(R.id.row_text, Intent().setAction(TodayWidget.OPEN).putExtra(TodayWidget.ITEM, r.id))
            return v
        }

        override fun getLoadingView(): RemoteViews? = null

        override fun getViewTypeCount(): Int = 1

        override fun getItemId(position: Int): Long = rows.getOrNull(position)?.id?.hashCode()?.toLong() ?: position.toLong()

        override fun hasStableIds(): Boolean = true

        private fun words(l: Context, hours24: Boolean) = RowWords(
            l.getString(R.string.day_today),
            l.getString(R.string.day_tomorrow),
            l.getString(R.string.day_yesterday),
            { "" },
            l.resources.configuration.locales[0] ?: Locale.getDefault(),
            hours24,
        )
    }
}
