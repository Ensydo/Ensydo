package com.ensydo.nativeapp.screens.share

import org.json.JSONArray
import org.json.JSONObject

/** The core's members screen for the people tests: [me]'s place in list `l1` and the rows. */
internal object SharePeopleFixtures {
    private fun avatar(color: String, letters: String) = JSONObject().put("picture", JSONObject.NULL).put("color", color).put("letters", letters)

    fun row(
        id: String,
        name: String,
        email: String?,
        role: String,
        me: Boolean = false,
        invited: Boolean = false,
        canMakeOwner: Boolean = false,
        canRemove: Boolean = false,
        keyChanged: Boolean = false,
        agent: Boolean = false,
        letters: String = name.take(1).uppercase(),
        canSetRole: Boolean = false,
    ): JSONObject = JSONObject()
        .put("id", id).put("name", name).put("email", email ?: JSONObject.NULL).put("me", me).put("agent", agent)
        .put("role", role).put("invited", invited).put("canMakeOwner", canMakeOwner).put("canRemove", canRemove).put("canSetRole", canSetRole)
        .put("avatar", avatar(if (me) "blue" else "teal", letters))
        .put("fingerprint", "1a2b 3c4d 5e6f 7a8b 9c0d 1e2f 3a4b 5c6d").put("keyChanged", keyChanged)

    /** The user owns the list: Bob can change it (his key changed), an agent of theirs, Dave is invited to look, an address waits. */
    fun owner(): JSONObject = JSONObject()
        .put("screen", "members").put("list", "l1").put("fetch", "ready").put("canInvite", true).put("canLeave", false)
        .put("watching", false).put("ownerName", "Alice")
        .put(
            "people",
            JSONArray()
                .put(row("u1", "Alice", "alice@example.com", "owner", me = true))
                .put(row("u2", "Bob Builder", "bob@example.com", "editor", canMakeOwner = true, canRemove = true, keyChanged = true, letters = "BB", canSetRole = true))
                .put(row("a1", "Helper", null, "editor", agent = true, canRemove = true, canSetRole = true))
                .put(row("u4", "dave", "dave@example.com", "invitedToWatch", invited = true, canRemove = true, canSetRole = true)),
        )
        .put("pending", JSONArray().put(JSONObject().put("id", "p1").put("email", "erin@example.com").put("via", "email").put("canWithdraw", true).put("looks", false).put("canSetRole", true)))

    /** The user edits Bob's list: no menus, Leave list…. */
    fun member(): JSONObject = JSONObject()
        .put("screen", "members").put("list", "l1").put("fetch", "ready").put("canInvite", true).put("canLeave", true)
        .put("watching", false).put("ownerName", "Bob Builder")
        .put(
            "people",
            JSONArray()
                .put(row("u2", "Bob Builder", "bob@example.com", "owner", letters = "BB"))
                .put(row("u1", "Alice", "alice@example.com", "editor", me = true)),
        )
        .put("pending", JSONArray())

    /** As [member], who invited Dave and an address: only the owner says what those may do. */
    fun inviter(): JSONObject = member().apply {
        getJSONArray("people").put(row("u4", "dave", "dave@example.com", "invited", invited = true, canRemove = true))
        getJSONArray("pending").put(JSONObject().put("id", "p1").put("email", "erin@example.com").put("via", "email").put("canWithdraw", true))
    }
}
