package com.ensydo.nativeapp.widget

import android.content.Context
import android.content.SharedPreferences
import com.ensydo.nativeapp.core.OffMain
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.asStateFlow
import kotlinx.coroutines.flow.update

/**
 * Which place each list widget is of, by the system's id of the widget. Only ids are kept here, no
 * names; it stays at a log-out, so the same account's widgets fill again after the next log-in.
 */
// @feature:capture.list-widget
object WidgetPlaces {
    private const val PREFS = "ensydo-widgets"

    private val _changes = MutableStateFlow(0)

    /** Counts up as a widget is put on a place or goes. */
    val changes: StateFlow<Int> = _changes.asStateFlow()

    private fun prefs(c: Context): SharedPreferences {
        OffMain.check("WidgetPlaces")
        return c.getSharedPreferences(PREFS, Context.MODE_PRIVATE)
    }

    /** Null: none was chosen. */
    fun of(c: Context, widget: Int): GlancePlace? = GlancePlace.of(prefs(c).getString("$widget", null))

    /** All places with a widget, each once. */
    fun chosen(c: Context): Set<GlancePlace> = prefs(c).all.values.mapNotNullTo(LinkedHashSet()) { GlancePlace.of(it as? String) }

    @Synchronized
    fun put(c: Context, widget: Int, place: GlancePlace) {
        prefs(c).edit().putString("$widget", place.text).commit()
        _changes.update { it + 1 }
    }

    /** Widgets taken off the screen. */
    @Synchronized
    fun remove(c: Context, widgets: IntArray) {
        prefs(c).edit().apply { widgets.forEach { remove("$it") } }.commit()
        _changes.update { it + 1 }
    }
}
