package com.ensydo.nativeapp.screens.smart

import android.content.Context
import com.ensydo.nativeapp.nav.Route
import com.ensydo.nativeapp.screens.list.ListLook
import com.ensydo.nativeapp.screens.list.PrefsListStore
import org.json.JSONException
import org.json.JSONObject
import java.text.Normalizer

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
    Assigned("assigned"),

    /** The Notes view (the web's `view-config`'s `notes`). */
    // @feature:notes.view
    Notes("notes"),

    /** Every tag's view, one look for them all (the web's `view-config` and `view:tag` by kind). */
    Tag("tag"),

    /** Every saved filter's view, one look for them all (the web's `configKind` `filter`). */
    Filter("filter");

    /**
     * The core's screen key for this view shown as [look] (the look omitted while empty); a tag's
     * view of tag [tag], a saved filter's of the filter whose id is [tag].
     */
    fun key(look: ListLook, tag: String = ""): String = when (this) {
        Today -> Route.Today.keyOf(look)
        Upcoming -> Route.Upcoming.keyOf(look)
        Anytime -> Route.View(Route.ViewKind.Anytime).keyOf(look)
        Someday -> Route.View(Route.ViewKind.Someday).keyOf(look)
        Assigned -> Route.View(Route.ViewKind.Assigned).keyOf(look)
        Notes -> Route.View(Route.ViewKind.Notes).keyOf(look)
        Tag -> Route.Tag(tag).keyOf(look)
        Filter -> lookKey(JSONObject(Route.Filter(tag).coreKey), look)
    }

    /**
     * The core's key for this view as a board shown as [look] (`ScreenKey::SmartBoard`,
     * crates/ensydo-core/src/screens/smart_board.rs; Sk7dTdLv); a tag's view of tag [tag], a saved
     * filter's of the filter whose id is [tag].
     */
    // @feature:views.smart-board
    fun boardKey(look: ListLook, tag: String = ""): String {
        val of = when (this) {
            Today -> JSONObject().put("kind", "today")
            Upcoming -> JSONObject().put("kind", "upcoming")
            Anytime, Someday, Assigned -> JSONObject().put("kind", "view").put("view", JSONObject().put("kind", id))
            Tag -> JSONObject().put("kind", "view").put("view", JSONObject().put("kind", "tag").put("tag", tag))
            // (Notes is never a board: its View options have no Layout.)
            Notes -> error("Notes has no board")
            Filter -> JSONObject().put("kind", "view").put("view", JSONObject().put("kind", "filter").put("id", tag))
        }
        // (The board needs no layout: it is one.)
        return lookKey(JSONObject().put("screen", "smartBoard").put("of", of), look.copy(layout = null))
    }

    companion object {
        /** Anytime's, Someday's or Assigned's. */
        fun of(kind: Route.ViewKind): SmartView = when (kind) {
            Route.ViewKind.Anytime -> Anytime
            Route.ViewKind.Someday -> Someday
            Route.ViewKind.Assigned -> Assigned
            Route.ViewKind.Notes -> Notes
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

    /**
     * The Completed chip's choice of one tag's or saved filter's view, by its [doneKey] (only
     * `showDone` and `doneSection` set); null: none made there yet.
     */
    // @feature:views.completed-toggle
    fun done(key: String): ListLook? = null

    /** Keeps [look]'s Completed choice for the view [key] names ([doneKey]). */
    // @feature:views.completed-toggle
    fun saveDone(key: String, look: ListLook) {}
}

/**
 * The key a tag's view ([tag]) or a saved filter's ([filterId]) keeps its Completed choice under,
 * each its own: the web's `#doneKey` (workspace/model.svelte.ts), `tag:` and the tag as tags are
 * compared (the core's `tag_key`: NFC, lower case), or `filter:` and the filter's id.
 */
// @feature:views.completed-toggle
fun doneKey(tag: String? = null, filterId: String? = null): String = when {
    tag != null -> "tag:" + Normalizer.normalize(tag, Normalizer.Form.NFC).lowercase()
    else -> "filter:" + requireNotNull(filterId)
}

/** [SmartLookStore] in the app's SharedPreferences: one JSON string per view. */
class PrefsSmartLookStore(context: Context) : SmartLookStore {
    companion object {
        /** The Completed choices' file: keys like `tag:<name>`, the account's, gone at log-out. */
        const val DONES = "view-done"

        /** At log-out: the Completed choices go (they name tags). Blocking. */
        fun forgetDones(context: Context) {
            context.getSharedPreferences(DONES, Context.MODE_PRIVATE).edit().clear().commit()
        }
    }

    private val app = context.applicationContext

    // Opened on first use, which is off the main thread (the view model's background scope).
    private val prefs by lazy { app.getSharedPreferences("smart-looks", Context.MODE_PRIVATE) }

    // This device's column width for boards (View options' Use for new lists, as the lists keep it: PrefsListStore).
    private val lists by lazy { PrefsListStore(app) }

    override fun look(view: SmartView): ListLook {
        val device = lists.defaultColumnWidth()
        val s = prefs.getString(view.id, null) ?: return ListLook(defaultColumnWidth = device)
        return try {
            ListLook.fromJson(JSONObject(s)).kept().copy(defaultColumnWidth = device)
        } catch (_: JSONException) {
            ListLook(defaultColumnWidth = device)
        }
    }

    override fun saveLook(view: SmartView, look: ListLook) {
        val kept = look.kept()
        prefs.edit().apply { if (kept.isEmpty) remove(view.id) else putString(view.id, kept.toJson(keep = true).toString()) }.apply()
    }

    // Each tag's and saved filter's Completed choice, as the web's `ensydo:view-done` keeps it:
    // one JSON string `{"showDone":…,"doneSection":…}` per doneKey.
    private val dones by lazy { app.getSharedPreferences(DONES, Context.MODE_PRIVATE) }

    override fun done(key: String): ListLook? {
        val s = dones.getString(key, null) ?: return null
        return try {
            val o = JSONObject(s)
            ListLook(
                showDone = if (o.has("showDone")) o.optBoolean("showDone") else null,
                doneSection = if (o.has("doneSection")) o.optBoolean("doneSection") else null,
            )
        } catch (_: JSONException) {
            null
        }
    }

    override fun saveDone(key: String, look: ListLook) {
        val o = JSONObject()
        look.showDone?.let { o.put("showDone", it) }
        look.doneSection?.let { o.put("doneSection", it) }
        dones.edit().putString(key, o.toString()).apply()
    }
}

/**
 * What a smart view's look holds: its View options, the Completed chip's choice, its layout
 * (List or Board, Sk7dTdLv) and its board's column width (the rest is a list's).
 */
fun ListLook.kept(): ListLook = ListLook(view = view, showDone = showDone, doneSection = doneSection, layout = layout, columnWidth = columnWidth)
