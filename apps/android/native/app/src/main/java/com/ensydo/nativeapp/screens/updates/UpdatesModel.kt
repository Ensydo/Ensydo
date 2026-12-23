package com.ensydo.nativeapp.screens.updates

import androidx.compose.runtime.Immutable
import com.ensydo.nativeapp.screens.reminders.MissedReminder
import com.ensydo.nativeapp.screens.reminders.RemindersModel
import org.json.JSONArray
import org.json.JSONObject

/** Updates › For you (the core's `updates` screen, screens/updates.rs), in its order. */
@Immutable
data class UpdatesModel(
    /** How many of others' changes are new ("N new changes since you last looked"); 0: none. */
    val fresh: Int,
    /** Others did something this week and all of it was seen. */
    val nothingNew: Boolean,
    /** The missed reminders that still wait, newest first. */
    val missed: List<MissedReminder>,
    /** Others' changes of the last week, newest first. */
    val cards: List<FeedCard>,
    /** The card "Seen up to here" goes above; null: none. */
    val seenAt: Int?,
    /** More than shown: "Show more". */
    val more: Boolean,
    /** The spaces of what shows as new: the look that marks it seen takes them. */
    val look: List<String>,
    /** Nothing to show: "All caught up". */
    val empty: Boolean,
) {
    companion object {
        /** Parses the core's model; off the main thread ([UpdatesViewModel]). */
        fun parse(json: JSONObject): UpdatesModel = UpdatesModel(
            fresh = json.optInt("fresh"),
            nothingNew = json.optBoolean("nothingNew"),
            missed = RemindersModel.missed(json.optJSONArray("missed")),
            cards = FeedParse.cards(json.optJSONArray("cards")),
            seenAt = if (json.has("seenAt") && !json.isNull("seenAt")) json.getInt("seenAt") else null,
            more = json.optBoolean("more"),
            look = json.optJSONArray("look")?.let { a -> (0 until a.length()).map { a.getString(it) } }.orEmpty(),
            empty = json.optBoolean("empty"),
        )
    }
}

/** For you's key (`ScreenKey::Updates`): what's seen is taken as of [opened]; [limit] past the first 40 shows more. */
internal fun updatesKey(opened: Long, limit: Int): String {
    val key = JSONObject().put("screen", "updates").put("opened", opened)
    if (limit > 0) key.put("limit", limit)
    return key.toString()
}

/** The look ([UpdatesModel.look]): what For you showed as new is seen, on every device. */
internal fun lookEvent(now: Long, spaces: List<String>): JSONObject =
    JSONObject().put("feature", "updates").put("event", "look").put("now", now).put("spaces", JSONArray(spaces))
