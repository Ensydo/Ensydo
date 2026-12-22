package com.ensydo.nativeapp.screens.members

import androidx.compose.runtime.Immutable
import com.ensydo.nativeapp.CardAssignee
import org.json.JSONObject

/**
 * Whom a list's tasks can be assigned to (the core's members screen, `{"screen":"members"}`: its
 * `assignees`, `canAssign` and `canFollow`, the web's `app.membersOf`), for the member picker.
 */
@Immutable
data class AssigneesModel(
    val list: String,
    /** Its members (not those only invited), each with their avatar (`you` marks the user) and whether it's an agent. */
    val people: List<Pair<CardAssignee, Boolean>>,
    /** It's shared: Assign is offered. */
    val canAssign: Boolean,
    /** It's shared: Follow is offered on its tasks' cards (the web's `members.length > 1`). */
    val canFollow: Boolean = false,
) {
    companion object {
        fun parse(json: JSONObject): AssigneesModel {
            val rows = json.optJSONArray("assignees")
            return AssigneesModel(
                list = json.getString("list"),
                people = (0 until (rows?.length() ?: 0)).map { i ->
                    // A members row names the user `me`; the card's assignee `you`.
                    val r = rows!!.getJSONObject(i)
                    CardAssignee.parse(r.put("you", r.optBoolean("me"))) to r.optBoolean("agent")
                },
                canAssign = json.optBoolean("canAssign"),
                canFollow = json.optBoolean("canFollow"),
            )
        }

        /** The core's key for [list]'s people. */
        fun key(list: String): String = JSONObject().put("screen", "members").put("list", list).toString()
    }
}
