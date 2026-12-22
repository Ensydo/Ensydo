package com.ensydo.nativeapp.screens.invitations

import androidx.compose.runtime.Immutable
import com.ensydo.nativeapp.CardAssignee
import org.json.JSONException
import org.json.JSONObject

/** What an invitation is to (the core's `InviteKind`): the banner's and the rows' words differ. */
enum class InviteKind { List, Watch, Routine }

/** An invitation to a shared list that waits for an answer (the core's `InvitationRow`). */
@Immutable
data class InvitationRow(
    val shareId: String,
    /** The list it's to (accepting opens it). */
    val spaceId: String,
    /** The list's name; null when it can't be opened. */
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
            val rows = json.optJSONArray("invitations")
            return InvitationsModel(
                invitations = (0 until (rows?.length() ?: 0)).map { i -> row(rows!!.getJSONObject(i)) },
                askName = json.optBoolean("askName"),
                nameGuess = json.optString("nameGuess"),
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

/** How a sharing flow the invitations sent ended (the core's `{"effect":"sharing","op":"done",…}`). */
@Immutable
sealed interface InvitationDone {
    /** `accept` joined the list ([spaceId]): sync to bring it. */
    data class Joined(val shareId: String, val spaceId: String) : InvitationDone

    /** `accept` or `decline` failed. */
    data class Failed(val shareId: String) : InvitationDone

    /** `decline` went through. */
    data class Declined(val shareId: String) : InvitationDone

    /** `updateProfile` ended ([ok]: written). */
    data class Profile(val ok: Boolean) : InvitationDone

    companion object {
        /** A notification's JSON; null for anything but the end of `accept`, `decline` or `updateProfile`. */
        fun parse(json: String): InvitationDone? = try {
            val e = JSONObject(json)
            val call = e.optJSONObject("call")
            val result = e.optJSONObject("result")
            if (e.optString("effect") != "sharing" || e.optString("op") != "done" || call == null || result == null) {
                null
            } else {
                val outcome = result.optString("outcome")
                val share = call.optString("shareId")
                when (call.optString("call")) {
                    "accept" -> if (outcome == "joined") Joined(share, result.getString("spaceId")) else Failed(share)
                    "decline" -> if (outcome == "declined") Declined(share) else Failed(share)
                    "updateProfile" -> Profile(outcome == "profileUpdated")
                    else -> null
                }
            }
        } catch (e: JSONException) {
            null
        }
    }
}
