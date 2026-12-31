package com.ensydo.nativeapp.screens.share

import androidx.compose.runtime.Immutable
import com.ensydo.nativeapp.CardAssignee
import org.json.JSONObject

/** A person's place in the list, as the row words it (the core's `RowRole`, the web's `roleOf`). */
enum class PersonRole { Owner, Editor, Viewer, Invited, InvitedToWatch }

/**
 * A member or someone invited (the core's members screen `PersonRow`): their [name] (empty: the
 * shell's "Agent" or "Untitled"), the [email] under it, whether it's the user ([me]) or an
 * [agent], their [role], whether it's an invitation ([invited]: Withdraw instead of the menu),
 * what the user may do about them ([canMakeOwner], [canRemove], [canSetRole]: whether they change
 * the list or only look at it), their [avatar], the security
 * code of their keys ([fingerprint], empty without a key) and whether their key changed since
 * the user last shared with them ([keyChanged]).
 */
@Immutable
data class SharePerson(
    val id: String,
    val name: String,
    val email: String?,
    val me: Boolean,
    val agent: Boolean,
    val role: PersonRole,
    val invited: Boolean,
    val canMakeOwner: Boolean,
    val canRemove: Boolean,
    val avatar: CardAssignee,
    val fingerprint: String,
    val keyChanged: Boolean,
    val canSetRole: Boolean = false,
) {
    /** They only look at the list, or are invited to. */
    val looks: Boolean get() = role == PersonRole.Viewer || role == PersonRole.InvitedToWatch
}

/** An invitation by email waiting for an account (the core's `PendingRow`): to change the list or only look at it ([looks]), which its owner says ([canSetRole]). */
@Immutable
data class SharePending(
    val id: String,
    val email: String,
    val admin: Boolean,
    val canWithdraw: Boolean,
    val looks: Boolean = false,
    val canSetRole: Boolean = false,
)

/**
 * A list's people as its Share sheet shows them (the core's members screen,
 * `{"screen":"members","list":…}`): [loading] before the server's first answer, [failed]
 * offline; the [people] (members, then invitations) and [pending] invitations by email, in the
 * core's order; whether the user may leave ([canLeave]) and only watches a routine ([watching]); the
 * [ownerName] the leave question names. [routine]: a routine's list, whose people do it too or
 * watch, rather than change or look.
 */
@Immutable
data class SharePeople(
    val loading: Boolean = true,
    val failed: Boolean = false,
    val people: List<SharePerson> = emptyList(),
    val pending: List<SharePending> = emptyList(),
    val canLeave: Boolean = false,
    val watching: Boolean = false,
    val ownerName: String? = null,
    val routine: Boolean = false,
) {
    companion object {
        /** The core's members screen; its pictures are decoded here (off the main thread). */
        fun parse(json: JSONObject): SharePeople {
            val rows = json.optJSONArray("people")
            val waiting = json.optJSONArray("pending")
            val fetch = json.optString("fetch")
            return SharePeople(
                loading = fetch == "loading",
                failed = fetch == "failed",
                people = (0 until (rows?.length() ?: 0)).map { i -> person(rows!!.getJSONObject(i)) },
                pending = (0 until (waiting?.length() ?: 0)).map { i ->
                    val p = waiting!!.getJSONObject(i)
                    SharePending(p.getString("id"), p.getString("email"), p.optString("via") == "admin", p.optBoolean("canWithdraw"), p.optBoolean("looks"), p.optBoolean("canSetRole"))
                },
                canLeave = json.optBoolean("canLeave"),
                watching = json.optBoolean("watching"),
                ownerName = if (json.isNull("ownerName")) null else json.optString("ownerName").ifEmpty { null },
                routine = json.optBoolean("routine"),
            )
        }

        private fun person(r: JSONObject): SharePerson {
            val id = r.getString("id")
            val name = r.optString("name")
            val me = r.optBoolean("me")
            return SharePerson(
                id = id,
                name = name,
                email = if (r.isNull("email")) null else r.optString("email").ifEmpty { null },
                me = me,
                agent = r.optBoolean("agent"),
                role = when (r.optString("role")) {
                    "owner" -> PersonRole.Owner
                    "viewer" -> PersonRole.Viewer
                    "invited" -> PersonRole.Invited
                    "invitedToWatch" -> PersonRole.InvitedToWatch
                    else -> PersonRole.Editor
                },
                invited = r.optBoolean("invited"),
                canMakeOwner = r.optBoolean("canMakeOwner"),
                canRemove = r.optBoolean("canRemove"),
                avatar = CardAssignee.of(id, name, me, r.getJSONObject("avatar")),
                fingerprint = r.optString("fingerprint"),
                keyChanged = r.optBoolean("keyChanged"),
                canSetRole = r.optBoolean("canSetRole"),
            )
        }
    }
}

/**
 * What the Share sheet's people part asks before it goes ahead (the web's confirm dialogs):
 * removing [person], handing the list to them, or leaving it.
 */
@Immutable
sealed interface PeopleAsk {
    data class Remove(val person: SharePerson) : PeopleAsk

    data class MakeOwner(val person: SharePerson) : PeopleAsk

    data object Leave : PeopleAsk
}
