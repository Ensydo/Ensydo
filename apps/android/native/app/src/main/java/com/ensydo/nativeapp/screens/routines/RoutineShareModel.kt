package com.ensydo.nativeapp.screens.routines

import androidx.compose.runtime.Immutable
import com.ensydo.nativeapp.screens.share.InviteMode
import com.ensydo.nativeapp.screens.share.inviteMode
import org.json.JSONArray
import org.json.JSONException
import org.json.JSONObject

/*
 * A routine's Share sheet, With people (crates/docs/core-pattern.md, "A routine's Share sheet"):
 * the core's `{"screen":"routineShare","id":…,"picks":[…],"mode":…}` takes what the sheet picked
 * and says who's offered, who's ticked, what Share does and what its button says. Nothing here
 * works that out: a tap changes the picks, and the sheet shows the core's model for the new key.
 */

/** One tick (the core's `routine_share::Pick`): someone offered ([id]) or an address typed in ([email]), and whether they only watch. */
@Immutable
data class SharePick(val id: String? = null, val email: String? = null, val watches: Boolean = false) {
    fun json(): JSONObject = JSONObject().apply {
        if (id != null) put("id", id)
        if (email != null) put("email", email)
        if (watches) put("watches", true)
    }

    /** The same person or address, whether they watch or not. */
    fun same(other: SharePick): Boolean = id == other.id && email == other.email

    companion object {
        fun parse(p: JSONObject) = SharePick(str(p, "id"), str(p, "email"), p.optBoolean("watches"))
    }
}

/** Someone the sheet offers (the core's `SharePerson`). [pick] is what ticking them puts in the picks, the core's. */
@Immutable
data class SharePerson(
    val id: String,
    /** Their name ("" for none: "Untitled"); an address's: the address. */
    val name: String,
    /** Their address under the name, when it isn't the name. */
    val email: String?,
    val avatar: PersonAvatar,
    val ticked: Boolean,
    val watches: Boolean,
    /** In the routine's list now. */
    val inList: Boolean,
    /** An address to invite by email: no watch choice. */
    val byEmail: Boolean,
    val pick: SharePick,
)

/** What the main button says (the core's `routine_share::Action`). */
@Immutable
sealed interface ShareAction {
    data object Save : ShareAction

    /** "Share with {name}" (one ticked) or "Share with {count} people". */
    data class ShareWith(val count: Int, val name: String?) : ShareAction

    /** "Move to {list}", or with no list "Move to Only me". */
    data class MoveTo(val list: String?, val listName: String?) : ShareAction

    /** "Share": nothing to do yet. */
    data object Share : ShareAction
}

/** "Add {names} to all of {list} instead" (the core's `WidenOffer`): [names] of who [add] adds, in its order. */
@Immutable
data class ShareWiden(val list: String, val listName: String, val add: List<String>, val names: List<String>)

/** The Share sheet's two ways (the core's `routine_share::Way`): With people, In a list. */
enum class ShareWay { People, List }

/** The Share sheet's With people, as the core gives it. */
@Immutable
data class RoutineShareModel(
    val id: String,
    val name: String,
    /** The list's name its people are marked with, if any. */
    val via: String?,
    val people: List<SharePerson>,
    /** The picks as the core has them for this sheet: what the sheet's changes start from. */
    val picks: List<SharePick>,
    /** The addresses ticked to be invited by email. */
    val byEmail: List<String>,
    /** The way the sheet opens on. */
    val opens: ShareWay,
    /** Who's in its list is known: Share waits for it. */
    val ready: Boolean,
    /** `together` or `each`. */
    val mode: String,
    /** It ends up in a list: the mode choice shows. */
    val inList: Boolean,
    val widen: ShareWiden?,
    /** What Share does, said under the people; empty: nothing to say. */
    val note: List<NotePart> = emptyList(),
    /** What those who only watch will see, said apart. */
    val watchNote: List<NotePart> = emptyList(),
    val action: ShareAction,
    val canShare: Boolean,
    /** Someone else's routine the user only watches: it can't be shared. */
    val watching: Boolean,
) {
    companion object {
        fun parse(json: JSONObject): RoutineShareModel {
            val people = json.optJSONArray("people") ?: JSONArray()
            val picks = json.optJSONArray("picks") ?: JSONArray()
            return RoutineShareModel(
                id = json.getString("id"),
                name = json.optString("name"),
                via = str(json, "via"),
                people = List(people.length()) { person(people.getJSONObject(it)) },
                picks = List(picks.length()) { SharePick.parse(picks.getJSONObject(it)) },
                byEmail = strings(json.optJSONArray("byEmail")),
                opens = if (json.optString("opens") == "list") ShareWay.List else ShareWay.People,
                ready = json.optBoolean("ready"),
                mode = json.optString("mode", "together"),
                inList = json.optBoolean("inList"),
                widen = json.optJSONObject("widen")?.let { w ->
                    ShareWiden(w.getString("list"), w.optString("listName"), strings(w.optJSONArray("add")), strings(w.optJSONArray("names")))
                },
                note = NotePart.parseAll(json.optJSONArray("note")),
                watchNote = NotePart.parseAll(json.optJSONArray("watchNote")),
                action = action(json.optJSONObject("action")),
                canShare = json.optBoolean("canShare"),
                watching = json.optBoolean("watching"),
            )
        }

        private fun person(p: JSONObject): SharePerson {
            val a = p.getJSONObject("avatar")
            return SharePerson(
                id = p.getString("id"),
                name = p.optString("name"),
                email = str(p, "email"),
                avatar = PersonAvatar(Pictures.decode(str(a, "picture")), a.optString("color"), a.optString("letters")),
                ticked = p.optBoolean("ticked"),
                watches = p.optBoolean("watches"),
                inList = p.optBoolean("inList"),
                byEmail = p.optBoolean("byEmail"),
                pick = p.optJSONObject("pick")?.let(SharePick::parse) ?: SharePick(),
            )
        }

        private fun action(a: JSONObject?): ShareAction = when (a?.optString("action")) {
            "save" -> ShareAction.Save
            "shareWith" -> ShareAction.ShareWith(a.optInt("count"), str(a, "name"))
            "moveTo" -> ShareAction.MoveTo(str(a, "list"), str(a, "listName"))
            else -> ShareAction.Share
        }
    }
}

/** An invitation the user is asked about after Share (the core's `ShareAsk`): a key that changed, or an address with no account. */
@Immutable
sealed interface ShareAsk {
    val list: String
    val listName: String
    val email: String

    /** Their name as the sheet showed them ("" for none), for the toast once invited. */
    val name: String

    /** The ask as the core gave it, for the routine's `answer` event. */
    fun json(): JSONObject {
        val a = this
        return JSONObject().put("ask", if (a is KeyChanged) "keyChanged" else "noAccount")
            .put("list", list).put("listName", listName).put("email", email).put("name", name).apply {
                if (a is KeyChanged) {
                    if (a.watches) put("watches", true)
                    put("fingerprint", a.fingerprint)
                }
                if (a is NoAccount) {
                    put("discovery", a.discovery)
                    a.invites?.let { put("invites", it) }
                }
            }
    }

    /** Their key changed: show [fingerprint]; trusting it sends the sharing `invite` again with it. */
    data class KeyChanged(
        override val list: String,
        override val listName: String,
        override val email: String,
        override val name: String,
        val watches: Boolean,
        val fingerprint: String,
    ) : ShareAsk

    /**
     * Nobody has that address here: "Email them an invite" sends the sharing `inviteByEmail`,
     * worded as the server invites ([mode], [discovery]; [invites] the core's word for it, sent back).
     */
    data class NoAccount(
        override val list: String,
        override val listName: String,
        override val email: String,
        override val name: String,
        val discovery: Boolean = true,
        val invites: String? = null,
    ) : ShareAsk {
        val mode: InviteMode get() = inviteMode(invites.orEmpty())
    }

    companion object {
        fun parse(a: JSONObject): ShareAsk? = when (a.optString("ask")) {
            "keyChanged" -> KeyChanged(a.getString("list"), a.optString("listName"), a.getString("email"), a.optString("name"), a.optBoolean("watches"), a.getString("fingerprint"))
            "noAccount" -> NoAccount(
                a.getString("list"), a.optString("listName"), a.getString("email"), a.optString("name"),
                a.optBoolean("discovery", true), a.optString("invites").ifEmpty { null },
            )
            else -> null
        }
    }
}

/** What Share's toast says (the core's `ShareToast`): who was invited, that someone couldn't be, or where it moved. */
@Immutable
sealed interface ShareToast {
    /** "Invited {names} to “{list}”": names "" for none ("Untitled"). */
    data class Invited(val names: List<String>, val listName: String) : ShareToast

    data object Failed : ShareToast

    /** "“{name}” moved to {list}", or with no list "is only yours again". */
    data class Moved(val name: String, val listName: String?) : ShareToast

    companion object {
        fun parse(t: JSONObject?): ShareToast? = when (t?.optString("toast")) {
            "invited" -> Invited(strings(t.optJSONArray("names")), t.optString("listName"))
            "failed" -> Failed
            "moved" -> Moved(t.optString("name"), str(t, "listName"))
            else -> null
        }
    }
}

/**
 * How Share ended (the core's `{"call":"routineShared",…}`), or an ask answered yes (its
 * `{"call":"routineAnswered",…}`): routine [id] is [moved] now (its details open that one; none for
 * an answer); [toast] what to say (null: nothing); [asks] what to ask about, in order.
 */
@Immutable
data class ShareEnd(val id: String?, val moved: String?, val toast: ShareToast?, val asks: List<ShareAsk>) {
    companion object {
        /** A routine call's JSON; null for anything else, and for a refused Share (its error shows as a failed write). */
        fun parse(json: String): ShareEnd? = try {
            val c = JSONObject(json)
            val call = c.optString("call")
            if ((call != "routineShared" && call != "routineAnswered") || c.has("error")) {
                null
            } else {
                val asks = c.optJSONArray("asks") ?: JSONArray()
                ShareEnd(
                    str(c, "id"),
                    str(c, "moved"),
                    ShareToast.parse(c.optJSONObject("toast")),
                    List(asks.length()) { asks.getJSONObject(it) }.mapNotNull(ShareAsk::parse),
                )
            }
        } catch (e: JSONException) {
            null
        }
    }
}

/**
 * A sentence of the note under the sheet (the core's `NotePart`): which message, with its words.
 * [lead] ones are said first and stronger. Names are as the sheet shows them ("" for none: "Untitled").
 */
@Immutable
sealed interface NotePart {
    val lead: Boolean get() = false

    data class Loses(val names: List<String>, val name: String) : NotePart { override val lead get() = true }

    data class Leaves(val list: String, val names: List<String>) : NotePart

    data class RoleMoves(val name: String, val names: List<String>, val list: String) : NotePart

    data class NotInOne(val name: String, val list: String) : NotePart { override val lead get() = true }

    data class NotInMany(val names: List<String>, val list: String) : NotePart { override val lead get() = true }

    data class OwnList(val name: String, val names: List<String>, val list: String) : NotePart

    data class Sees(val names: List<String>) : NotePart { override val lead get() = true }

    data object SeesNobody : NotePart { override val lead get() = true }

    data class DoesNow(val names: List<String>) : NotePart { override val lead get() = true }

    data object Yours : NotePart

    data class Stays(val category: String) : NotePart

    data object Prefs : NotePart

    data object Out : NotePart

    data class Watch(val names: List<String>, val name: String) : NotePart

    companion object {
        fun parse(p: JSONObject): NotePart? {
            val names = strings(p.optJSONArray("names"))
            val name = p.optString("name")
            val list = p.optString("list")
            return when (p.optString("part")) {
                "loses" -> Loses(names, name)
                "leaves" -> Leaves(list, names)
                "roleMoves" -> RoleMoves(name, names, list)
                "notInOne" -> NotInOne(name, list)
                "notInMany" -> NotInMany(names, list)
                "ownList" -> OwnList(name, names, list)
                "sees" -> Sees(names)
                "seesNobody" -> SeesNobody
                "doesNow" -> DoesNow(names)
                "yours" -> Yours
                "stays" -> Stays(p.optString("category"))
                "prefs" -> Prefs
                "out" -> Out
                "watch" -> Watch(names, name)
                else -> null
            }
        }

        fun parseAll(a: JSONArray?): List<NotePart> = if (a == null) emptyList() else List(a.length()) { a.getJSONObject(it) }.mapNotNull(::parse)
    }
}

private fun str(o: JSONObject, key: String): String? = if (!o.has(key) || o.isNull(key)) null else o.optString(key)

private fun strings(a: JSONArray?): List<String> = if (a == null) emptyList() else List(a.length()) { a.getString(it) }
