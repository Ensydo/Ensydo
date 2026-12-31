package com.ensydo.app

import android.appwidget.AppWidgetManager
import android.content.Context
import android.content.Intent
import android.text.format.DateFormat
import android.view.View
import android.widget.RemoteViews
import android.widget.RemoteViewsService
import com.ensydo.nativeapp.R
import com.ensydo.nativeapp.capture.OldIntents
import com.ensydo.nativeapp.ui.RowWords
import com.ensydo.nativeapp.ui.clock24
import com.ensydo.nativeapp.widget.GlancePlace
import com.ensydo.nativeapp.widget.GlanceRow
import com.ensydo.nativeapp.widget.WidgetItem
import java.util.Locale

/** The widgets' rows: the Today widget's ([TodayWidget]) and, asked for with [LIST], a list widget's ([ListWidget]). */
class TodayWidgetService : RemoteViewsService() {

    override fun onGetViewFactory(intent: Intent): RemoteViewsFactory =
        Rows(applicationContext, if (intent.getBooleanExtra(LIST, false)) intent.getIntExtra(AppWidgetManager.EXTRA_APPWIDGET_ID, 0) else null)

    companion object {
        /** The rows of the list widget with the intent's id. */
        const val LIST = "list"
    }

    /** Of the list widget [list], or the Today widget's. Its calls come on the binder's threads. */
    class Rows(private val c: Context, private val list: Int? = null) : RemoteViewsFactory {
        private var items: List<WidgetItem> = emptyList()
        private var words: RowWords? = null
        private var l: Context = c

        /** Its rows have no boxes. */
        private var viewOnly = false
        private var place: GlancePlace? = null

        override fun onCreate() = Unit

        override fun onDataSetChanged() {
            l = TodayWidget.inLanguage(c)
            val timeFormat: String?
            if (list == null) {
                val shown = TodayWidget.shown(c)
                items = shown?.rows.orEmpty().map(WidgetItem::Task)
                timeFormat = shown?.timeFormat
            } else {
                val shown = ListWidget.shown(c, list)
                items = shown.items
                place = shown.place
                viewOnly = shown.glance?.viewOnly == true
                timeFormat = shown.glance?.timeFormat
            }
            words = words(l, clock24(timeFormat ?: "auto", DateFormat.is24HourFormat(c)))
        }

        override fun onDestroy() = Unit

        override fun getCount(): Int = items.size

        override fun getViewAt(position: Int): RemoteViews = when (val item = items.getOrNull(position)) {
            null -> RemoteViews(c.packageName, R.layout.widget_row)
            is WidgetItem.Task -> task(item.row)
            is WidgetItem.Section -> head(item.name.ifEmpty { l.getString(R.string.untitled) })
            is WidgetItem.Day -> head(words?.day(item.day).orEmpty())
            WidgetItem.Later -> head(l.getString(R.string.group_later))
            is WidgetItem.More -> RemoteViews(c.packageName, R.layout.widget_more).apply {
                setTextViewText(R.id.row_more, l.getString(R.string.widget_more, item.count))
                setOnClickFillInIntent(R.id.row_more, Intent().setAction(TodayWidget.OPEN).putExtra(OldIntents.PLACE, place?.text))
            }
        }

        private fun head(text: String) = RemoteViews(c.packageName, R.layout.widget_head).apply { setTextViewText(R.id.row_head, text) }

        private fun task(r: GlanceRow): RemoteViews {
            val v = RemoteViews(c.packageName, R.layout.widget_row)
            v.setTextViewText(R.id.row_title, r.title.ifEmpty { l.getString(R.string.untitled) })
            // Overdue: the day it was. Under its day: the time alone.
            val due = r.due?.let { d -> if (!r.timeOnly) words?.due(d) else d.time?.let { words?.time(it) } }.orEmpty()
            v.setTextViewText(R.id.row_due, due)
            v.setTextViewText(R.id.row_due_late, due)
            v.setViewVisibility(R.id.row_due, if (due.isEmpty() || r.late) View.GONE else View.VISIBLE)
            v.setViewVisibility(R.id.row_due_late, if (due.isEmpty() || !r.late) View.GONE else View.VISIBLE)
            v.setOnClickFillInIntent(R.id.row_text, Intent().setAction(TodayWidget.OPEN).putExtra(TodayWidget.ITEM, r.id))
            // (Said either way: a row's views are used again for the next.)
            v.setViewVisibility(R.id.row_check, if (viewOnly) View.GONE else View.VISIBLE)
            v.setViewVisibility(R.id.row_no_check, if (viewOnly) View.VISIBLE else View.GONE)
            if (viewOnly) return v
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
            return v
        }

        override fun getLoadingView(): RemoteViews? = null

        /** A task, a heading, how many more. */
        override fun getViewTypeCount(): Int = 3

        override fun getItemId(position: Int): Long = when (val item = items.getOrNull(position)) {
            null -> position.toLong()
            is WidgetItem.Task -> item.row.id.hashCode().toLong()
            // Apart from the tasks', which are within an Int.
            else -> (1L shl 40) + item.hashCode()
        }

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
