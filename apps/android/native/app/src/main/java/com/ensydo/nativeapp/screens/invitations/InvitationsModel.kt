package com.ensydo.nativeapp.screens.invitations

import androidx.compose.runtime.Immutable
import com.ensydo.nativeapp.CardAssignee
import org.json.JSONException
import org.json.JSONObject

/** What an invitation is to (the core's `InviteKind`): the banner's and the rows' words differ. */
enum class InviteKind { List, Watch, Routine, Group }

/**
 * An invitation to a shared list that waits for an answer (the core's `InvitationRow`), or to a
 * group with what's shared with it (`GroupInvitationRow`, [InviteKind.Group]).
 */
@Immutable
data class InvitationRow(
    val shareId: String,
    /** The list it's to (accepting opens it); a group's invitation: the group. */
    val spaceId: String,
    /** The list's or the group's name; null when it can't be opened. */
    val list: String?,
    val kind: InviteKind,
    /** Who sent it, by name. */
    val name: String,
    /** Their address, as Browse's rows say it. */
    val email: String?,
    /** Their address under the banner's line, when it isn't their name. */
    val shownEmail: String?,
    val avatar: CardAssignee,
    /** Their keys' fingerprint as shown: Accept sends it back, so the keys joined are these. */
    val fingerprint: String,
    /** Their key changed since this user's devices saw it: warn, Accept is destructive. */
    val keyChanged: Boolean,
    val canAccept: Boolean,
    /** Accepting opens the Routines page, else the list. */
    val opensRoutines: Boolean,
    /** A group's: how many areas and lists come with it. */
    val lists: Int = 0,
)

/**
 * The invitations waiting for an answer (the core's `{"screen":"invitations"}`,
 * screens/invitations.rs): the banner's and Browse's rows, and whether to ask for a name first.
 */
@Immutable
data class InvitationsModel(
    val invitations: List<InvitationRow> = emptyList(),
    /** The user's profile has no name: ask for one before answering (NamePrompt.svelte). */
    val askName: Boolean = false,
    /** What the name field starts from (`guessName`). */
    val nameGuess: String = "",
) {
    companion object {
        /** The core's key. */
        val KEY: String = JSONObject().put("screen", "invitations").toString()

        fun parse(json: JSONObject): InvitationsModel {
            return InvitationsModel(
                invitations = rows(json, "invitations", ::row) + rows(json, "groups", ::group),
                askName = json.optBoolean("askName"),
                nameGuess = json.optString("nameGuess"),
            )
        }

        /**
         * The lists and groups whose invitation, or request not said yes to yet, waits for an answer
         * ([com.ensydo.nativeapp.reminders.InvitationNotices]); null while the core hasn't them.
         */
        // @feature:share.invitation-notices
        fun waiting(json: JSONObject): Set<String>? {
            if (json.optString("screen") != "invitations") return null
            fun ids(key: String, id: String) = json.optJSONArray(key).let { rows ->
                List(rows?.length() ?: 0) { rows!!.getJSONObject(it) }.filterNot { it.optBoolean("accepted") }.map { it.getString(id) }
            }
            return (ids("invitations", "spaceId") + ids("groups", "groupId") + ids("requests", "spaceId") + ids("groupRequests", "spaceId")).toSet()
        }

        private fun rows(json: JSONObject, key: String, read: (JSONObject) -> InvitationRow): List<InvitationRow> {
            val rows = json.optJSONArray(key) ?: return emptyList()
            return List(rows.length()) { read(rows.getJSONObject(it)) }
        }

        // @feature:share.groups
        private fun group(r: JSONObject): InvitationRow {
            val name = r.optString("name")
            return InvitationRow(
                shareId = r.getString("inviteId"),
                spaceId = r.getString("groupId"),
                list = text(r, "group"),
                kind = InviteKind.Group,
                name = name,
                email = text(r, "email"),
                shownEmail = text(r, "shownEmail"),
                avatar = CardAssignee.of(r.getString("inviteId"), name, false, r.getJSONObject("avatar")),
                fingerprint = r.optString("fingerprint"),
                keyChanged = r.optBoolean("keyChanged"),
                canAccept = r.optBoolean("canAccept"),
                opensRoutines = false,
                lists = r.optInt("lists"),
            )
        }

        private fun row(r: JSONObject): InvitationRow {
            val name = r.optString("name")
            return InvitationRow(
                shareId = r.getString("shareId"),
                spaceId = r.getString("spaceId"),
                list = text(r, "list"),
                kind = when (r.optString("kind")) {
                    "watch" -> InviteKind.Watch
                    "routine" -> InviteKind.Routine
                    else -> InviteKind.List
                },
                name = name,
                email = text(r, "email"),
                shownEmail = text(r, "shownEmail"),
                avatar = CardAssignee.of(r.optString("shareId"), name, false, r.getJSONObject("avatar")),
                fingerprint = r.optString("fingerprint"),
                keyChanged = r.optBoolean("keyChanged"),
                canAccept = r.optBoolean("canAccept"),
                opensRoutines = r.optBoolean("opensRoutines"),
            )
        }

        private fun text(o: JSONObject, key: String): String? = if (o.isNull(key)) null else o.optString(key).takeIf { it.isNotEmpty() }
    }
}

/**
 * How a sharing or groups flow the invitations sent ended (the core's
 * `{"effect":"sharing","op":"done",…}`, a group's `{"effect":"groups",…}`).
 */
@Immutable
sealed interface InvitationDone {
    /** `accept` joined the list ([spaceId]): sync to bring it. */
    data class Joined(val shareId: String, val spaceId: String) : InvitationDone

    /** `accept` or `decline` failed; [keyChanged]: who invites, or their key, isn't what was shown. */
    data class Failed(val shareId: String, val keyChanged: Boolean = false) : InvitationDone

    /** `decline` went through, or a group's invitation was answered (or is gone). */
    data class Answered(val shareId: String) : InvitationDone

    /** `updateProfile` ended ([ok]: written). */
    data class Profile(val ok: Boolean) : InvitationDone

    companion object {
        /** A notification's JSON; null for anything but the end of an answer or of `updateProfile`. */
        fun parse(json: String): InvitationDone? = try {
            val e = JSONObject(json)
            val call = e.optJSONObject("call")
            val result = e.optJSONObject("result")
            if (e.optString("op") != "done" || call == null || result == null) {
                null
            } else if (e.optString("effect") == "groups") {
                val invite = call.optString("invite")
                when (call.optString("call")) {
                    "acceptInvitation", "declineInvitation" ->
                        if (result.optString("outcome") != "failed") Answered(invite)
                        else Failed(invite, result.optString("code") == "key_changed")
                    else -> null
                }
            } else if (e.optString("effect") != "sharing") {
                null
            } else {
                val outcome = result.optString("outcome")
                val share = call.optString("shareId")
                when (call.optString("call")) {
                    "accept" -> if (outcome == "joined") Joined(share, result.getString("spaceId")) else Failed(share)
                    "decline" -> if (outcome == "declined") Answered(share) else Failed(share)
                    "updateProfile" -> Profile(outcome == "profileUpdated")
                    else -> null
                }
            }
        } catch (e: JSONException) {
            null
        }
    }
}
