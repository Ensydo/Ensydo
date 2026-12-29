package com.ensydo.nativeapp.screens.share

import androidx.compose.runtime.Immutable
import com.ensydo.nativeapp.CardAssignee
import org.json.JSONException
import org.json.JSONObject

/**
 * A share request (a server without user discovery; the core's `RequestRow` in its invitations
 * screen): someone invited the user's address to a list and waits for the user's yes.
 */
@Immutable
data class ShareRequestRow(
    val requestId: String,
    /** The list it's for: Accept sends it back, so the list noted is this one. */
    val spaceId: String,
    /** Who asks (their id): Accept sends it back, so the person trusted is this one. */
    val fromId: String,
    /** Who asks, by name (their profile's, else their address). */
    val name: String,
    val email: String?,
    val avatar: CardAssignee,
    /** Their keys' security code: Accept sends it back, so the key trusted is this one. */
    val fingerprint: String,
    /** Their key changed since this user's devices saw it: warn, Accept is destructive. */
    val keyChanged: Boolean,
    /** Said yes: "Joining <name>'s list…" until the invitation comes. */
    val accepted: Boolean,
    /** To join their group ([spaceId] is the group), not to share a list. */
    val toGroup: Boolean = false,
)

/** The share requests of the core's `{"screen":"invitations"}` (screens/invitations.rs). */
@Immutable
data class ShareRequestsModel(val requests: List<ShareRequestRow> = emptyList()) {
    companion object {
        fun parse(json: JSONObject): ShareRequestsModel {
            fun rows(key: String, toGroup: Boolean): List<ShareRequestRow> {
                val rows = json.optJSONArray(key) ?: return emptyList()
                return List(rows.length()) { row(rows.getJSONObject(it), toGroup) }
            }
            return ShareRequestsModel(rows("requests", toGroup = false) + rows("groupRequests", toGroup = true))
        }

        private fun row(r: JSONObject, toGroup: Boolean): ShareRequestRow {
            val name = r.optString("name")
            return ShareRequestRow(
                requestId = r.getString("requestId"),
                spaceId = r.optString("spaceId"),
                fromId = r.optString("fromId"),
                name = name,
                email = if (r.isNull("email")) null else r.optString("email").takeIf { it.isNotEmpty() },
                avatar = CardAssignee.of(r.getString("requestId"), name, false, r.getJSONObject("avatar")),
                fingerprint = r.optString("fingerprint"),
                keyChanged = r.optBoolean("keyChanged"),
                accepted = r.optBoolean("accepted"),
                toGroup = toGroup,
            )
        }
    }
}

/** How the core's `acceptRequest` or `declineRequest` ended (`{"effect":"sharing","op":"done",…}`, a group's `"groups"`). */
@Immutable
data class ShareRequestDone(val requestId: String, val ok: Boolean, val keyChanged: Boolean = false) {
    companion object {
        /** A notification's JSON; null for anything but the end of an answer to a share request. */
        fun parse(json: String): ShareRequestDone? = try {
            val e = JSONObject(json)
            val call = e.optJSONObject("call")
            val result = e.optJSONObject("result")
            val which = call?.optString("call")
            val group = e.optString("effect") == "groups"
            if ((!group && e.optString("effect") != "sharing") || e.optString("op") != "done" || result == null ||
                (which != "acceptRequest" && which != "declineRequest")
            ) {
                null
            } else {
                // Gone (answered elsewhere, withdrawn, expired) is an answer too: it's off the screen.
                val failed = result.optString("outcome") == "failed"
                // Refused: the request isn't from whom, or with the key, it showed (the core asks again).
                ShareRequestDone(call.optString(if (group) "invite" else "requestId"), !failed, failed && result.optString("code") == "key_changed")
            }
        } catch (e: JSONException) {
            null
        }
    }
}
