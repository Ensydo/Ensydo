package com.ensydo.nativeapp.ui.account

import androidx.compose.runtime.Immutable
import com.ensydo.nativeapp.core.ScreenSource
import com.ensydo.nativeapp.screens.ScreenViewModel
import org.json.JSONArray
import org.json.JSONObject

/** What becomes of a shared list the user owns: handed to member [to], or deleted for everyone (null). */
@Immutable
data class Handover(val list: String, val to: String?) {
    fun json(): JSONObject = JSONObject().put("list", list).put("to", to ?: JSONObject.NULL)
}

/** Someone who could take a list over: their id and name as the app shows it. */
@Immutable
data class Heir(val id: String, val name: String)

/** A shared list the user owns ([name] "" when untitled), who could take it, and who's picked ([to] null: deleted). */
@Immutable
data class HandoverRow(val id: String, val name: String, val heirs: List<Heir>, val to: String?)

/**
 * Delete account (the core's `{"screen":"deleteAccount"}`, screens/delete_account.rs): the shared
 * lists the user owns, each handed to a member or deleted; [handovers] is what the delete sends;
 * [ready]: every list's people are known (until then, and when they couldn't be asked, the delete
 * waits; [failed]: offline).
 */
@Immutable
data class DeleteAccountModel(
    val lists: List<HandoverRow>,
    val handovers: List<Handover>,
    val ready: Boolean,
    val failed: Boolean,
) {
    companion object {
        fun parse(json: JSONObject): DeleteAccountModel {
            val lists = json.optJSONArray("lists") ?: JSONArray()
            val handovers = json.optJSONArray("handovers") ?: JSONArray()
            return DeleteAccountModel(
                lists = List(lists.length()) { i ->
                    val l = lists.getJSONObject(i)
                    val heirs = l.optJSONArray("heirs") ?: JSONArray()
                    HandoverRow(
                        l.getString("id"),
                        l.optString("name"),
                        List(heirs.length()) { j -> heirs.getJSONObject(j).let { Heir(it.getString("id"), it.optString("name")) } },
                        to(l),
                    )
                },
                handovers = List(handovers.length()) { i -> handovers.getJSONObject(i).let { Handover(it.getString("list"), to(it)) } },
                ready = json.optBoolean("ready"),
                failed = json.optString("fetch") == "failed",
            )
        }

        private fun to(o: JSONObject): String? = if (o.isNull("to")) null else o.getString("to")
    }
}

/** Delete account while its sheet shows, for [picks] (the core's key: picking is a new key). */
class DeleteAccountViewModel(screens: ScreenSource, picks: List<Handover>) : ScreenViewModel<DeleteAccountModel>(screens, key(picks)) {
    override fun parse(json: JSONObject) = DeleteAccountModel.parse(json)

    companion object {
        fun key(picks: List<Handover>): String = JSONObject().put("screen", "deleteAccount").apply {
            if (picks.isNotEmpty()) put("picks", JSONArray(picks.map { it.json() }))
        }.toString()
    }
}
