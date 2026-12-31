package com.ensydo.app

import android.app.PendingIntent
import android.appwidget.AppWidgetManager
import android.appwidget.AppWidgetProvider
import android.content.Context
import android.content.Intent
import android.content.res.Configuration
import android.graphics.Bitmap
import android.graphics.Canvas
import android.graphics.Color
import android.graphics.Paint
import android.graphics.drawable.Icon
import android.os.Build
import android.view.View
import android.widget.RemoteViews
import androidx.compose.ui.graphics.toArgb
import androidx.core.graphics.PathParser
import com.ensydo.app.TodayWidget.Companion.later
import com.ensydo.nativeapp.R
import com.ensydo.nativeapp.capture.OldIntents
import com.ensydo.nativeapp.core.MoveGate
import com.ensydo.nativeapp.lock.AppLock
import com.ensydo.nativeapp.reminders.PendingActions
import com.ensydo.nativeapp.ui.EnsydoColors
import com.ensydo.nativeapp.ui.Icons
import com.ensydo.nativeapp.ui.ListGlyph
import com.ensydo.nativeapp.ui.ListIcons
import com.ensydo.nativeapp.ui.LucidePaths
import com.ensydo.nativeapp.ui.lucide.List
import com.ensydo.nativeapp.ui.spacedArcs
import com.ensydo.nativeapp.widget.GlanceBook
import com.ensydo.nativeapp.widget.GlancePlace
import com.ensydo.nativeapp.widget.ListGlance
import com.ensydo.nativeapp.widget.WidgetItem
import com.ensydo.nativeapp.widget.WidgetPlaces
import java.time.LocalDate
import kotlinx.coroutines.runBlocking

/**
 * A list on the home screen (48V5Jn4B): the list, or the Inbox, Today or Upcoming, chosen as it's
 * placed and later in the widget's own settings ([ListWidgetSetup]); any number of them, each of
 * its own place ([WidgetPlaces]). It looks and works as the Today widget, whose frame, rows, ticks
 * and redraws it shares ([TodayWidget], which also draws it at midnight or when the clock or the
 * language changes); its + adds into the place.
 */
// @feature:capture.list-widget
class ListWidget : AppWidgetProvider() {

    override fun onReceive(context: Context, intent: Intent) {
        val c = context.applicationContext
        when (intent.action) {
            AppWidgetManager.ACTION_APPWIDGET_UPDATE -> later { TodayWidget.update(c) }
            AppWidgetManager.ACTION_APPWIDGET_DELETED -> {
                val id = intent.getIntExtra(AppWidgetManager.EXTRA_APPWIDGET_ID, AppWidgetManager.INVALID_APPWIDGET_ID)
                later {
                    WidgetPlaces.remove(c, intArrayOf(id))
                    GlanceBook.prune(c)
                }
            }
            else -> super.onReceive(context, intent)
        }
    }

    /** What one shows now; null [place], none was chosen; null [glance], nobody signed in, nothing worked out yet, or the app's lock keeps it out ([locked]). */
    internal class Shown(val place: GlancePlace?, val glance: ListGlance?, val items: List<WidgetItem>, val locked: Boolean = false)

    companion object {
        /** Before the widgets' ids, for the intents only one of them has (the Today widget's have small numbers). */
        private const val CODES = 2_000_000

        /** The header's icon, in dp. */
        private const val ICON = 20

        internal fun shown(c: Context, widget: Int): Shown {
            val place = WidgetPlaces.of(c, widget)
            // (No name, icon or count either, and not whether the list is still there.)
            if (AppLock.of(c).hidesTasks()) return Shown(place, null, emptyList(), locked = true)
            val glance = place?.let { GlanceBook.load(c, it) }
            return Shown(place, glance, glance?.on(LocalDate.now().toString(), PendingActions.done(c)).orEmpty())
        }

        /** Never on the main thread. */
        internal fun views(c: Context, widget: Int, shown: Shown = shown(c, widget)): RemoteViews {
            val l = TodayWidget.inLanguage(c)
            val v = RemoteViews(c.packageName, R.layout.widget_today)
            val place = shown.place
            val glance = shown.glance
            val gone = glance?.gone == true
            v.setTextViewText(R.id.widget_title, title(l, place, glance))
            val count = shown.items.sumOf { if (it is WidgetItem.Task) 1 else if (it is WidgetItem.More) it.count else 0 }
            v.setTextViewText(R.id.widget_count, if (count == 0) "" else count.toString())
            mark(c, v, place, glance)
            val empty = when {
                // The old app's data is on its way (MoveGate): nobody has to log in for it.
                !MoveGate.settled(c) -> ""
                GlanceBook.signedIn(c) == null -> l.getString(R.string.open_to_log_in)
                shown.locked -> l.getString(R.string.app_lock_locked)
                place == null -> l.getString(R.string.widget_choose)
                gone -> l.getString(R.string.widget_gone)
                glance != null -> l.getString(R.string.widget_list_none)
                // Signed in, and the core hasn't worked it out yet.
                else -> ""
            }
            v.setTextViewText(R.id.widget_empty, empty)
            TodayWidget.rows(
                c,
                v,
                Intent(c, TodayWidgetService::class.java).putExtra(AppWidgetManager.EXTRA_APPWIDGET_ID, widget).putExtra(TodayWidgetService.LIST, true),
            )

            val fixed = PendingIntent.FLAG_IMMUTABLE or PendingIntent.FLAG_UPDATE_CURRENT
            val open = when {
                GlanceBook.signedIn(c) == null -> TodayWidget.app(c)
                place == null || gone -> ListWidgetSetup.intent(c, widget)
                else -> TodayWidget.app(c).putExtra(OldIntents.PLACE, place.text)
            }
            val opens = PendingIntent.getActivity(c, CODES + widget, open, fixed)
            v.setOnClickPendingIntent(R.id.widget_header, opens)
            v.setOnClickPendingIntent(R.id.widget_empty, opens)
            v.setViewVisibility(R.id.widget_add, if (shown.locked || place == null || gone || glance?.viewOnly == true) View.GONE else View.VISIBLE)
            v.setContentDescription(R.id.widget_add, l.getString(R.string.new_task))
            val add = Intent(c, QuickAddActivity::class.java).addFlags(Intent.FLAG_ACTIVITY_NEW_TASK or Intent.FLAG_ACTIVITY_CLEAR_TASK).putExtra(OldIntents.PLACE, place?.text)
            v.setOnClickPendingIntent(R.id.widget_add, PendingIntent.getActivity(c, CODES + widget, add, fixed))
            return v
        }

        private fun title(l: Context, place: GlancePlace?, glance: ListGlance?): String = when (place?.kind) {
            GlancePlace.Kind.Inbox -> l.getString(R.string.list_inbox)
            GlancePlace.Kind.Today -> l.getString(R.string.today)
            GlancePlace.Kind.Upcoming -> l.getString(R.string.view_upcoming)
            // (No name while there's none to show: signed out, gone, locked, not worked out yet.)
            GlancePlace.Kind.List, null -> glance?.name?.ifEmpty { l.getString(R.string.untitled) } ?: l.getString(R.string.widget_list)
        }

        /** The list's icon in its colour; without one in the text's, which follows the dark mode by itself. */
        private fun mark(c: Context, v: RemoteViews, place: GlancePlace?, glance: ListGlance?) {
            val glyph = glance?.icon
            val emoji = (glyph as? ListGlyph.Emoji)?.emoji
            val paths = when (glyph) {
                is ListGlyph.Lucide -> glyph.paths
                is ListGlyph.Named -> ListIcons.byName[glyph.name] ?: runBlocking { Icons.lucide(c) }.paths(glyph.name) ?: LucidePaths.List
                else -> null
            }
            val inbox = place?.kind == GlancePlace.Kind.Inbox
            val plain = !inbox && glance?.color == null
            v.setViewVisibility(R.id.widget_emoji, if (emoji != null) View.VISIBLE else View.GONE)
            v.setViewVisibility(R.id.widget_icon, if (paths != null && !plain) View.VISIBLE else View.GONE)
            v.setViewVisibility(R.id.widget_icon_plain, if (paths != null && plain) View.VISIBLE else View.GONE)
            if (emoji != null) v.setTextViewText(R.id.widget_emoji, emoji)
            if (paths == null) return
            fun ink(dark: Boolean) = EnsydoColors(dark).let { if (inbox) it.info else it.tint(glance?.color) }.toArgb()
            when {
                plain -> v.setImageViewBitmap(R.id.widget_icon_plain, icon(c, paths, Color.WHITE))
                Build.VERSION.SDK_INT >= 31 -> v.setIcon(R.id.widget_icon, "setImageIcon", Icon.createWithBitmap(icon(c, paths, ink(dark = false))), Icon.createWithBitmap(icon(c, paths, ink(dark = true))))
                else -> {
                    val dark = c.resources.configuration.uiMode and Configuration.UI_MODE_NIGHT_MASK == Configuration.UI_MODE_NIGHT_YES
                    v.setImageViewBitmap(R.id.widget_icon, icon(c, paths, ink(dark)))
                }
            }
        }

        /** A Lucide icon drawn as the app draws it. */
        private fun icon(c: Context, paths: List<String>, color: Int): Bitmap {
            val size = (ICON * c.resources.displayMetrics.density).toInt().coerceAtLeast(1)
            val bitmap = Bitmap.createBitmap(size, size, Bitmap.Config.ARGB_8888)
            val canvas = Canvas(bitmap)
            canvas.scale(size / 24f, size / 24f)
            val pen = Paint(Paint.ANTI_ALIAS_FLAG).apply {
                style = Paint.Style.STROKE
                strokeWidth = 2f
                strokeCap = Paint.Cap.ROUND
                strokeJoin = Paint.Join.ROUND
                this.color = color
            }
            for (d in paths) canvas.drawPath(PathParser.createPathFromPathData(spacedArcs(d)), pen)
            return bitmap
        }
    }
}
