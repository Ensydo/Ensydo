package com.ensydo.nativeapp.screens.routines

import androidx.compose.runtime.Immutable
import com.ensydo.nativeapp.core.ScreenSource
import com.ensydo.nativeapp.screens.ScreenViewModel
import org.json.JSONArray
import org.json.JSONObject

/*
 * A routine's Move to a list… (crates/docs/core-pattern.md, the routine's Move): the sheet draws
 * the core's `{"screen":"routineMove","id":…}` (screens/routine_move.rs) and sends
 * `{"feature":"routine","event":"move",…}`; the core ends it with `routineMoved` ([CheckinEnd.Moved]).
 */

/** A list the routine can go into (the core's `MoveList`): [picked] is the one checked. */
@Immutable
data class MoveList(val id: String, val name: String, val current: Boolean, val others: Boolean, val picked: Boolean)

/** What the sheet has picked (the core's `MovePick`, its key's `pick`): a list (null: Only me) and the mode. */
@Immutable
data class MovePick(val list: String?, val mode: String)

/** What the sheet's button does (the core's `MoveAction`). */
@Immutable
sealed interface MoveAction {
    /** Nothing to do yet: "Move", off. */
    data object None : MoveAction

    /** Only the mode changes: "Save". */
    data object Save : MoveAction

    /** "Move to [name]". */
    data class MoveTo(val list: String, val name: String) : MoveAction

    /** "Move to Only me". */
    data object MoveToMe : MoveAction
}

/**
 * The Move sheet (the core's `RoutineMove`): where it is (null: Only me), the lists in the core's
 * order, what's picked ([pick], [onlyMePicked]), whether the mode choice shows and what the button does.
 */
@Immutable
data class RoutineMoveModel(
    val id: String,
    val name: String,
    val list: String?,
    val lists: List<MoveList>,
    /** "Only me" is offered (it's shared now). */
    val onlyMe: Boolean,
    /** `together` or `each`. */
    val mode: String,
    val watching: Boolean,
    val pick: MovePick,
    val onlyMePicked: Boolean,
    val modeShown: Boolean,
    val action: MoveAction,
) {
    companion object {
        fun parse(json: JSONObject): RoutineMoveModel {
            val lists = json.optJSONArray("lists") ?: JSONArray()
            return RoutineMoveModel(
                id = json.getString("id"),
                name = json.optString("name"),
                list = if (json.isNull("list")) null else json.getString("list"),
                lists = List(lists.length()) { i ->
                    val l = lists.getJSONObject(i)
                    MoveList(l.getString("id"), l.optString("name"), l.optBoolean("current"), l.optBoolean("others"), l.optBoolean("picked"))
                },
                onlyMe = json.optBoolean("onlyMe"),
                mode = json.optString("mode", "together"),
                watching = json.optBoolean("watching"),
                pick = json.getJSONObject("pick").let { p -> MovePick(if (p.isNull("list")) null else p.getString("list"), p.getString("mode")) },
                onlyMePicked = json.optBoolean("onlyMePicked"),
                modeShown = json.optBoolean("modeShown"),
                action = json.getJSONObject("action").let { a ->
                    when (a.optString("action")) {
                        "save" -> MoveAction.Save
                        "moveTo" -> MoveAction.MoveTo(a.getString("list"), a.optString("name"))
                        "moveToMe" -> MoveAction.MoveToMe
                        else -> MoveAction.None
                    }
                },
            )
        }
    }
}

/** The Move sheet while it's open: the core's `{"screen":"routineMove","id":…,"pick":…}` ([pick] null: nothing picked yet). */
class RoutineMoveViewModel(screens: ScreenSource, id: String, pick: MovePick?) : ScreenViewModel<RoutineMoveModel>(screens, key(id, pick)) {
    override fun parse(json: JSONObject) = RoutineMoveModel.parse(json)

    companion object {
        fun key(id: String, pick: MovePick?): String = JSONObject().put("screen", "routineMove").put("id", id).apply {
            if (pick != null) put("pick", JSONObject().put("list", pick.list ?: JSONObject.NULL).put("mode", pick.mode))
        }.toString()
    }
}

/** Sends routine [id]'s Move into [list] (null: Only me) with [mode], timed now. */
fun ScreenSource.moveRoutine(id: String, list: String?, mode: String) {
    val now = System.currentTimeMillis()
    send {
        JSONObject().put("feature", "routine").put("event", "move").put("id", id)
            .put("list", list ?: JSONObject.NULL).put("mode", mode).put("now", now)
    }
}
