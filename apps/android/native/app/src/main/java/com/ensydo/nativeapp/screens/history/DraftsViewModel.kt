package com.ensydo.nativeapp.screens.history

import com.ensydo.nativeapp.AppViewModel
import com.ensydo.nativeapp.core.ScreenSource
import com.ensydo.nativeapp.nav.Route
import com.ensydo.nativeapp.screens.ScreenViewModel
import org.json.JSONObject

/** History's Drafts, parsed off the main thread; Restore and Let go are the core's history events. */
class DraftsViewModel(screens: ScreenSource, private val now: () -> Long = System::currentTimeMillis) :
    ScreenViewModel<DraftsModel>(screens, Route.Drafts.coreKey) {
    override fun parse(json: JSONObject) = DraftsModel.parse(json)

    /** Makes [id] a task again, in its list or [inbox]. */
    // @feature:history.drafts
    fun restore(id: String, inbox: String) {
        val at = now()
        screens.send { restoreEvent(id, inbox, at) }
    }

    /** Lets [id] go from this device for good. */
    // @feature:history.drafts
    fun letGo(id: String) {
        val at = now()
        screens.send { letGoEvent(id, at) }
    }

    companion object {
        fun restoreEvent(id: String, inbox: String, at: Long): JSONObject =
            AppViewModel.event("history", "restoreDraft").put("now", at).put("id", id).put("inbox", inbox)

        fun letGoEvent(id: String, at: Long): JSONObject = AppViewModel.event("history", "letGoDraft").put("now", at).put("id", id)
    }
}
