package com.ensydo.nativeapp.screens.settings

import com.ensydo.nativeapp.core.ScreenSource
import com.ensydo.nativeapp.nav.Route
import com.ensydo.nativeapp.screens.ScreenViewModel
import org.json.JSONObject

/**
 * The synced settings (the core's Settings screen), parsed off the main thread into
 * [SettingsModel]. One for the activity: the theme's page colour, the task rows' swipes and
 * Browse follow it, and the Settings page shows and changes it. A change is the core's
 * `settings` `update` event (the web's `updateSettings`); what's shown is what the core publishes
 * after it, never a guess ahead of it.
 */
class SettingsViewModel(screens: ScreenSource) : ScreenViewModel<SettingsModel>(screens, Route.Settings.coreKey) {
    override fun parse(json: JSONObject) = SettingsModel.parse(json)

    /** Sets the synced preference [name] (the record's field, as the web names it) to [value]. */
    fun set(name: String, value: Any) {
        val at = System.currentTimeMillis()
        screens.send {
            JSONObject().put("feature", "settings").put("event", "update").put("now", at)
                .put("changes", JSONObject().put(name, value))
        }
    }
}
