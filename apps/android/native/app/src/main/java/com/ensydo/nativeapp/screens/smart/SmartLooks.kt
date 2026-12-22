package com.ensydo.nativeapp.screens.smart

import android.content.Context
import com.ensydo.nativeapp.nav.Route
import com.ensydo.nativeapp.screens.list.ListLook
import org.json.JSONException
import org.json.JSONObject

/**
 * The smart views whose look this device keeps (the web's `CONFIGURABLE`, workspace/views.ts),
 * by the name it's kept under, and each one's screen key for a look (the core's `ScreenKey`:
 * screens/mod.rs).
 */
enum class SmartView(val id: String) {
    Today("today"),
    Upcoming("upcoming"),
    Anytime("anytime"),
    Someday("someday"),
    Assigned("assigned");

    /** The core's screen key for this view shown as [look] (the look omitted while empty). */
    fun key(look: ListLook): String = when (this) {
        Today -> Route.Today.keyOf(look)
        Upcoming -> Route.Upcoming.keyOf(look)
        Anytime -> Route.View(Route.ViewKind.Anytime).keyOf(look)
        Someday -> Route.View(Route.ViewKind.Someday).keyOf(look)
        Assigned -> Route.View(Route.ViewKind.Assigned).keyOf(look)
    }

    companion object {
        /** Anytime's, Someday's or Assigned's. */
        fun of(kind: Route.ViewKind): SmartView = when (kind) {
            Route.ViewKind.Anytime -> Anytime
            Route.ViewKind.Someday -> Someday
            Route.ViewKind.Assigned -> Assigned
        }
    }
}

/**
 * [base], a screen key, with [look] in it as the core takes it (none while it's empty): its
 * filter too (what's typed in the page filter), which [SmartLookStore] doesn't keep.
 */
fun lookKey(base: JSONObject, look: ListLook): String {
    if (!look.isEmpty) base.put("look", look.toJson())
    return base.toString()
}

/**
 * How this device shows each smart view (decision a-list-s-layout-and-view-options-are-per-device):
 * its View options and the Completed chip's choice, a [ListLook] per [SmartView], as [com.ensydo.nativeapp.screens.list.ListStore]
 * keeps a list's. Never synced. Reads and writes disk: never call these on the main thread.
 */
interface SmartLookStore {
    fun look(view: SmartView): ListLook
    fun saveLook(view: SmartView, look: ListLook)
}

/** [SmartLookStore] in the app's SharedPreferences: one JSON string per view. */
class PrefsSmartLookStore(context: Context) : SmartLookStore {
    private val app = context.applicationContext

    // Opened on first use, which is off the main thread (the view model's background scope).
    private val prefs by lazy { app.getSharedPreferences("smart-looks", Context.MODE_PRIVATE) }

    override fun look(view: SmartView): ListLook {
        val s = prefs.getString(view.id, null) ?: return ListLook()
        return try {
            ListLook.fromJson(JSONObject(s)).kept()
        } catch (_: JSONException) {
            ListLook()
        }
    }

    override fun saveLook(view: SmartView, look: ListLook) {
        val kept = look.kept()
        prefs.edit().apply { if (kept.isEmpty) remove(view.id) else putString(view.id, kept.toJson(keep = true).toString()) }.apply()
    }
}

/** What a smart view's look holds: its View options and the Completed chip's choice (the rest is a list's). */
fun ListLook.kept(): ListLook = ListLook(view = view, showDone = showDone, doneSection = doneSection)
