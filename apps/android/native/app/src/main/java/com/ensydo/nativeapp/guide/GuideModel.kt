package com.ensydo.nativeapp.guide

import androidx.compose.runtime.Immutable
import org.json.JSONException
import org.json.JSONObject

/** The guide's steps, as the core names them (crates/ensydo-core/src/features/guide.rs `Beat`). */
enum class Beat(val id: String) { Add("add"), Open("open"), When("when"), More("more"), Finish("finish"), Routines("routines"), Calendar("calendar") }

/** Where the guide stands: the core's `State`, kept as it came ([json]) to ask its screen with. */
@Immutable
data class GuideState(val json: String, val beat: Beat, val taskId: String?) {
    companion object {
        fun parse(json: JSONObject): GuideState? {
            val beat = Beat.entries.firstOrNull { it.id == json.optString("beat") } ?: return null
            return GuideState(json.toString(), beat, json.optString("taskId").ifEmpty { null })
        }
    }
}

/** The task the guide is about (the core's `GuideTask`); [listName] null: the Inbox. */
@Immutable
data class GuideTask(val id: String, val listId: String, val listName: String?, val dated: Boolean, val repeats: Boolean) {
    /** Its list's key among the bar's places. */
    val place: String get() = if (listName == null) INBOX else listId

    companion object {
        const val INBOX = "inbox"
    }
}

/** What the core's guide screen says (crates/ensydo-core/src/screens/guide.rs `GuideScreen`). */
@Immutable
data class GuideScreen(val begin: Boolean, val next: JSONObject?, val over: Boolean, val task: GuideTask?) {
    companion object {
        /** Null: another screen's, or not one this version reads. */
        fun parse(json: JSONObject): GuideScreen? = try {
            if (json.optString("screen") != "guide") {
                null
            } else {
                GuideScreen(
                    json.optBoolean("begin"),
                    json.optJSONObject("next"),
                    json.optBoolean("over"),
                    json.optJSONObject("task")?.let { t ->
                        GuideTask(t.getString("id"), t.getString("listId"), t.optString("listName").takeIf { t.has("listName") }, t.optBoolean("dated"), t.optBoolean("repeats"))
                    },
                )
            }
        } catch (e: JSONException) {
            null
        }
    }
}

/** The new task's card, as the guide sees it: nothing written yet ([blank]), what the text's date is, and whether typing has [paused]. The text itself ([Guide.draft]) changes at every key, this doesn't. */
@Immutable
data class GuideDraft(val blank: Boolean, val kind: Typed, val paused: Boolean) {
    enum class Typed {
        Undated, Dated, Repeats;

        companion object {
            /** From the core's quick add ([com.ensydo.nativeapp.AppViewModel.typedDate]); null: it had no answer. */
            fun parse(read: JSONObject?): Typed = when {
                read == null -> Undated
                read.optJSONObject("repeat") != null -> Repeats
                read.optJSONObject("start") != null || read.optJSONObject("deadline") != null || read.optBoolean("evening") -> Dated
                else -> Undated
            }
        }
    }
}
