package com.ensydo.nativeapp.screens.groups

import androidx.compose.runtime.Immutable
import com.ensydo.nativeapp.CardAssignee
import com.ensydo.nativeapp.screens.share.InviteMode
import com.ensydo.nativeapp.screens.share.SharePending
import com.ensydo.nativeapp.screens.share.inviteMode
import org.json.JSONArray
import org.json.JSONException
import org.json.JSONObject

/**
 * Someone in a group or invited to it (the core's `GroupPersonRow`): their [name] (empty: the
 * shell's "Untitled"), their address under it, the user's own row, the owner, invited (not in it
 * yet), and what the owner may do: Make owner and Remove ([canManage]), Withdraw ([canWithdraw]).
 */
@Immutable
data class GroupPerson(
    val id: String,
    val name: String,
    val email: String?,
    val me: Boolean,
    val owner: Boolean,
    val invited: Boolean,
    val canManage: Boolean,
    val canWithdraw: Boolean,
    val avatar: CardAssignee,
)

/** An area or list shared with the group that the user sees (the core's `SharedRow`). */
@Immutable
data class GroupShared(val id: String, val name: String, val area: Boolean)

/**
 * A group as its row and its page show it (the core's `GroupRow`): [name] null when it can't be
 * opened here ("Unnamed group"); [mine]: the user owns it; [faces]: its first people's circles.
 */
@Immutable
data class GroupItem(
    val id: String,
    val name: String?,
    val mine: Boolean,
    val count: Int,
    val ownerName: String,
    val faces: List<CardAssignee>,
    val people: List<GroupPerson>,
    val pending: List<SharePending>,
    val shared: List<GroupShared>,
)

/**
 * Settings › Groups (the core's `{"screen":"groups"}`): the groups in the server's order;
 * [loading] until the server's first answer, [failed] when it couldn't be asked and nothing is
 * known, [offline] when the last ask failed (what's shown may be old).
 */
@Immutable
data class GroupsModel(val loading: Boolean, val failed: Boolean, val offline: Boolean, val groups: List<GroupItem>) {
    companion object {
        fun parse(json: JSONObject): GroupsModel {
            val fetch = json.optString("fetch")
            val all = json.optJSONArray("groups")
            return GroupsModel(
                loading = fetch == "loading",
                failed = fetch == "failed",
                offline = json.optBoolean("offline"),
                groups = objects(all).map(::group),
            )
        }

        private fun group(g: JSONObject): GroupItem {
            val id = g.getString("id")
            return GroupItem(
                id = id,
                name = text(g, "name"),
                mine = g.optBoolean("mine"),
                count = g.optInt("count"),
                ownerName = g.optString("ownerName"),
                faces = objects(g.optJSONArray("faces")).mapIndexed { i, a -> CardAssignee.of("$id-$i", "", false, a) },
                people = objects(g.optJSONArray("people")).map { p ->
                    val pid = p.getString("id")
                    val name = p.optString("name")
                    GroupPerson(
                        id = pid,
                        name = name,
                        email = text(p, "email"),
                        me = p.optBoolean("me"),
                        owner = p.optBoolean("owner"),
                        invited = p.optBoolean("invited"),
                        canManage = p.optBoolean("canManage"),
                        canWithdraw = p.optBoolean("canWithdraw"),
                        avatar = CardAssignee.of(pid, name, p.optBoolean("me"), p.getJSONObject("avatar")),
                    )
                },
                pending = objects(g.optJSONArray("pending")).map { p ->
                    SharePending(p.getString("id"), p.getString("email"), p.optString("via") == "admin", p.optBoolean("canWithdraw"))
                },
                shared = objects(g.optJSONArray("shared")).map { s -> GroupShared(s.getString("id"), s.optString("name"), s.optBoolean("area")) },
            )
        }
    }
}

/** A list of the user's that goes along when they leave a group, if they hand it over (the core's `OwnedList`). */
@Immutable
data class OwnedList(val id: String, val name: String)

/**
 * How one of the groups events ended (the core's `{"effect":"groups","op":"done",…}`): [call] is
 * which event, [group] the group it was about, [list] the list (`share`, `unshare`).
 */
@Immutable
data class GroupsDone(val call: String, val group: String?, val outcome: Outcome, val list: String? = null) {
    @Immutable
    sealed interface Outcome {
        data class Created(val id: String) : Outcome

        data object Invited : Outcome

        /** Nobody here has [email]: worded as the server invites ([invites]; [discovery] off, any address reads the same). */
        data class NoAccount(val email: String, val discovery: Boolean = true, val invites: InviteMode = InviteMode.Unknown) : Outcome

        data class KeyChanged(val email: String?, val fingerprint: String) : Outcome

        data object InvitedByEmail : Outcome

        data object NoMail : Outcome

        data class Owned(val lists: List<OwnedList>) : Outcome

        data object Done : Outcome

        data class Failed(val code: String, val status: Int?) : Outcome

        /** Any other (the groups the core keeps for its screen). */
        data object Other : Outcome
    }

    companion object {
        /** A notification's JSON as the driver passes it on; null for anything but a groups flow's end. */
        fun parse(json: String): GroupsDone? = try {
            val e = JSONObject(json)
            val call = e.optJSONObject("call")
            val result = e.optJSONObject("result")
            if (e.optString("effect") != "groups" || e.optString("op") != "done" || call == null || result == null) {
                null
            } else {
                GroupsDone(call.optString("call"), text(call, "group"), outcome(result), text(call, "list"))
            }
        } catch (e: JSONException) {
            null
        }

        private fun outcome(r: JSONObject): Outcome = when (r.optString("outcome")) {
            "created" -> Outcome.Created(r.getString("id"))
            "invited" -> Outcome.Invited
            "noAccount" -> Outcome.NoAccount(r.getString("email"), r.optBoolean("discovery", true), inviteMode(r.optString("invites")))
            "keyChanged" -> Outcome.KeyChanged(text(r, "email"), r.getString("fingerprint"))
            "invitedByEmail" -> Outcome.InvitedByEmail
            "noMail" -> Outcome.NoMail
            "owned" -> Outcome.Owned(objects(r.optJSONArray("lists")).map { OwnedList(it.getString("id"), it.optString("name")) })
            "done", "left" -> Outcome.Done
            "failed" -> Outcome.Failed(r.optString("code", "failed"), if (r.has("status") && !r.isNull("status")) r.getInt("status") else null)
            else -> Outcome.Other
        }
    }
}

private fun objects(a: JSONArray?): List<JSONObject> = if (a == null) emptyList() else List(a.length()) { a.getJSONObject(it) }

private fun text(o: JSONObject, key: String): String? = if (!o.has(key) || o.isNull(key)) null else o.optString(key).ifEmpty { null }
