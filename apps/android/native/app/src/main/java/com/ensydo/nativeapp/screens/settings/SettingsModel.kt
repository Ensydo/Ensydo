package com.ensydo.nativeapp.screens.settings

import androidx.compose.runtime.Immutable
import androidx.compose.runtime.staticCompositionLocalOf
import com.ensydo.nativeapp.ui.DEFAULT_DARK_BACKGROUND
import com.ensydo.nativeapp.ui.DEFAULT_LIGHT_BACKGROUND
import org.json.JSONObject

/**
 * The synced settings as the core publishes them (crates/ensydo-core/src/screens/settings.rs
 * `SettingsScreen`: the record's preferences, each its fallback where the record has none). The
 * defaults here are the core's fallbacks, for before it has published (a preview, a test).
 */
@Immutable
data class SettingsModel(
    /** The sidebar's task counts (Browse's, on a phone). */
    val showCounts: Boolean = true,
    /** The sidebar's list progress (the desktop sidebar's; a phone shows none). */
    val showProgress: Boolean = false,
    /** What swiping a task right does (lib/swipe.ts SWIPE_ACTIONS' `value`). */
    val swipeRight: String = "complete",
    /** What swiping a task left does. */
    val swipeLeft: String = "select",
    /** The light theme's page colour (appearance.ts BACKGROUNDS.light). */
    val lightBackground: String = DEFAULT_LIGHT_BACKGROUND,
    /** The dark theme's page colour. */
    val darkBackground: String = DEFAULT_DARK_BACKGROUND,
    /** What a swipe can be set to, in Settings' order (the core's `swipeOptions`). */
    val swipeOptions: List<String> = emptyList(),
    /** What each direction does on a row, by the row's kind (`task`, `note`): the core's `swipes`. */
    val swipes: Map<String, RowSwipe> = emptyMap(),
) {
    companion object {
        fun parse(json: JSONObject): SettingsModel {
            val p = json.getJSONObject("prefs")
            return SettingsModel(
                showCounts = p.getBoolean("showCounts"),
                showProgress = p.getBoolean("showProgress"),
                swipeRight = p.getString("swipeRight"),
                swipeLeft = p.getString("swipeLeft"),
                lightBackground = p.getString("lightBackground"),
                darkBackground = p.getString("darkBackground"),
                swipeOptions = json.getJSONArray("swipeOptions").let { a -> List(a.length()) { a.getString(it) } },
                swipes = json.getJSONObject("swipes").let { o ->
                    o.keys().asSequence().associateWith { k ->
                        o.getJSONObject(k).let { RowSwipe(it.getString("right"), it.getString("left")) }
                    }
                },
            )
        }
    }
}

/** What swiping a row right and left does (a swipe action's key; `none`: nothing), as the core worked it out. */
@Immutable
data class RowSwipe(val right: String, val left: String)

/** The synced settings the core published last, for what follows them (the task rows' swipes, Browse's counts). */
val LocalSynced = staticCompositionLocalOf { SettingsModel() }
