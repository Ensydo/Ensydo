package com.ensydo.nativeapp.screens.share

import androidx.compose.runtime.Immutable
import org.json.JSONException
import org.json.JSONObject

/**
 * A contact of this user's (the core's sharing `ContactInfo`): whom they shared with or were
 * invited by; [name] is the core's (`app.nameOf`: their profile's name, else their address's).
 */
@Immutable
data class Contact(val userId: String, val email: String, val name: String = email)

/** How the server invites someone without an account (the core's `InviteMode`, ShareInviteNew.svelte's `mode`). */
enum class InviteMode {
    /** A link to sign up goes to them. */
    Email,

    /** Invite-only: its admin is asked to invite them. */
    Admin,

    /** It can't send email: its address is passed on. */
    NoMail,

    /** Not said (an older server): it can't hold an invitation. */
    Unknown,
}

/** The core's `InviteMode` (`email`, `admin`, `noMail`; anything else: not said). */
internal fun inviteMode(m: String): InviteMode = when (m) {
    "email" -> InviteMode.Email
    "admin" -> InviteMode.Admin
    "noMail" -> InviteMode.NoMail
    else -> InviteMode.Unknown
}

/** How an invitation went out: to an account ([Account]), by email ([Email]), or as a request to the server's admins ([Admin]). */
enum class SentVia { Account, Email, Admin }

/** An invitation that went out from the sheet: to [email], [via]. */
@Immutable
data class Sent(val email: String, val via: SentVia)

/** Why an invitation didn't go out, in the web's words (ShareDialog's `error`). */
enum class InviteError { AlreadyMember, TooMany, Unconfirmed, LookUnsupported, Offline }

/**
 * How one of the sharing flows the invite sheet sends ended (the core's
 * `{"effect":"sharing","op":"done","call":{…},"result":{…}}`): [call] is which event, for [list]
 * and [email] as it was sent.
 */
@Immutable
data class SharingDone(val call: String, val list: String?, val email: String?, val outcome: Outcome) {
    /** The core's sharing `Outcome`, as far as inviting reads it. */
    @Immutable
    sealed interface Outcome {
        data object Invited : Outcome

        /** Nobody here has [email]: the server finds people by email ([discovery]) and [invites] them as it said for this address. */
        data class NoAccount(val email: String, val discovery: Boolean = true, val invites: InviteMode = InviteMode.Unknown) : Outcome

        data class KeyChanged(val fingerprint: String) : Outcome

        data class InvitedByEmail(val via: String?) : Outcome

        data object NoMail : Outcome

        /** This user's [contacts]; whether the server finds people by email ([discovery]) and how it [invites] someone new. */
        data class Contacts(val contacts: List<Contact>, val discovery: Boolean = true, val invites: InviteMode = InviteMode.Unknown) : Outcome

        /** Out of the list; [stillIn] are the lists in it someone else owns, who alone can take them out there. */
        data class Removed(val stillIn: List<StillIn> = emptyList()) : Outcome

        data class Failed(val code: String, val status: Int?) : Outcome

        /** Any other outcome (another flow's). */
        data object Other : Outcome
    }

    /** A list someone is still in: its [name] and its [owner]'s. */
    @Immutable
    data class StillIn(val name: String, val owner: String)

    companion object {
        /** A notification's JSON as the driver passes it on; null for anything but a sharing flow's end. */
        fun parse(json: String): SharingDone? = try {
            val e = JSONObject(json)
            val call = e.optJSONObject("call")
            val result = e.optJSONObject("result")
            if (e.optString("effect") != "sharing" || e.optString("op") != "done" || call == null || result == null) {
                null
            } else {
                SharingDone(call.optString("call"), str(call, "list"), str(call, "email"), outcome(result))
            }
        } catch (e: JSONException) {
            null
        }

        private fun outcome(r: JSONObject): Outcome = when (r.optString("outcome")) {
            "invited" -> Outcome.Invited
            "noAccount" -> Outcome.NoAccount(r.getString("email"), r.optBoolean("discovery", true), mode(r.optString("invites")))
            "keyChanged" -> Outcome.KeyChanged(r.getString("fingerprint"))
            "invitedByEmail" -> Outcome.InvitedByEmail(str(r, "via"))
            "noMail" -> Outcome.NoMail
            "contacts" -> {
                val all = r.optJSONArray("contacts")
                Outcome.Contacts(
                    if (all == null) {
                        emptyList()
                    } else {
                        List(all.length()) { all.getJSONObject(it) }.map {
                            val email = it.getString("email")
                            Contact(it.getString("userId"), email, it.optString("name").ifEmpty { email })
                        }
                    },
                    discovery = r.optBoolean("discovery", true),
                    invites = mode(r.optString("invites")),
                )
            }
            "removed" -> {
                val still = r.optJSONArray("stillIn")
                Outcome.Removed(List(still?.length() ?: 0) { still!!.getJSONObject(it) }.map { StillIn(it.getString("name"), it.getString("owner")) })
            }
            "failed" -> Outcome.Failed(r.optString("code"), if (r.has("status") && !r.isNull("status")) r.getInt("status") else null)
            else -> Outcome.Other
        }

        private fun mode(m: String): InviteMode = inviteMode(m)

        private fun str(o: JSONObject, key: String): String? = if (o.has(key) && !o.isNull(key)) o.getString(key) else null
    }
}

/**
 * The list's people as the invite part reads them (the core's members screen,
 * `{"screen":"members","list":…}`): whether the user may invite ([canInvite], an owner or an
 * editor), and who is in it or invited already ([ids], [emails]: members, invitations and
 * invitations by email), whom it doesn't suggest. Not [known] before the server's answer: may invite
 * until it says otherwise, so the field doesn't come late. [routine]: a routine's list, whose own
 * Share asks what its people do.
 */
@Immutable
data class ListPeople(
    val canInvite: Boolean = true,
    val ids: Set<String> = emptySet(),
    val emails: Set<String> = emptySet(),
    val known: Boolean = true,
    val routine: Boolean = false,
) {
    companion object {
        fun parse(json: JSONObject): ListPeople {
            val people = json.optJSONArray("people")
            val pending = json.optJSONArray("pending")
            val rows = if (people == null) emptyList() else List(people.length()) { people.getJSONObject(it) }
            val waiting = if (pending == null) emptyList() else List(pending.length()) { pending.getJSONObject(it) }
            return ListPeople(
                canInvite = json.optBoolean("canInvite", true),
                ids = rows.map { it.getString("id") }.toSet(),
                emails = (rows.mapNotNull { if (it.isNull("email")) null else it.optString("email").ifEmpty { null } } + waiting.map { it.getString("email") })
                    .map { it.lowercase() }.toSet(),
                known = json.optString("fetch") != "loading",
                routine = json.optBoolean("routine"),
            )
        }

        /** The core's key for [list]'s people. */
        fun key(list: String): String = JSONObject().put("screen", "members").put("list", list).toString()
    }
}

/**
 * What the invite sheet shows: [busy] while an invitation to [inFlight] is on its way (Add waits);
 * the [ask] about it (a changed key, no account); [noMail] the address the server can't email;
 * [sent] what went out from here, in order; [error] why the last one didn't; [contacts] and the
 * [suggestions] for what's typed; the list's [people]; whether the server finds people by email
 * ([discovery]) and how it [invites] someone without an account (the core's, once asked). Who is
 * added next can change the list, or only look at it ([looks]).
 */
@Immutable
data class ListInviteState(
    val inFlight: String? = null,
    val ask: InviteAsk? = null,
    val noMail: String? = null,
    val sent: List<Sent> = emptyList(),
    val error: InviteError? = null,
    val contacts: List<Contact> = emptyList(),
    val typed: String = "",
    val suggestions: List<Contact> = emptyList(),
    val people: ListPeople = ListPeople(known = false),
    val discovery: Boolean = true,
    val invites: InviteMode = InviteMode.Unknown,
    val looks: Boolean = false,
) {
    val busy: Boolean get() = inFlight != null

    /** The server refused an invitation until this account's email is confirmed (ShareDialog's `mustConfirm`). */
    val mustConfirm: Boolean get() = error == InviteError.Unconfirmed

    /** The email is confirmed now: what it refused can be sent again. */
    fun confirmed(): ListInviteState = if (mustConfirm) copy(error = null) else this

    /** An invitation to [address] starts: what the last one left goes. */
    fun adding(address: String): ListInviteState = copy(inFlight = address, ask = null, noMail = null, error = null).fresh()

    /** The [ask] answered: yes, it goes out again (still busy); no, nothing more happens. */
    fun answered(yes: Boolean): ListInviteState = copy(ask = null, inFlight = if (yes) inFlight else null).fresh()

    /** What's typed in the field changed: the contacts it matches. */
    fun typing(text: String): ListInviteState = copy(typed = text).fresh()

    /** The list's people changed (the core's members screen). */
    fun with(p: ListPeople): ListInviteState = copy(people = p).fresh()

    /** The suggestions for the state as it is now. */
    private fun fresh(): ListInviteState = copy(suggestions = suggest(this))

    /**
     * After [done] of the sheet's [list]: the new state, and the invitation that went out (for the
     * sheet's `onDone`), if one did. A flow of another list or address leaves it as it is.
     */
    fun after(done: SharingDone, list: String): Pair<ListInviteState, Sent?> {
        val o = done.outcome
        if (o is SharingDone.Outcome.Contacts) {
            return copy(contacts = o.contacts, discovery = o.discovery, invites = o.invites).fresh() to null
        }
        val address = inFlight
        val ours = (done.call == "invite" || done.call == "inviteByEmail") && done.list == list &&
            address != null && done.email.equals(address, ignoreCase = true)
        if (!ours) return this to null
        return when (o) {
            SharingDone.Outcome.Invited -> went(Sent(address, SentVia.Account))
            is SharingDone.Outcome.InvitedByEmail -> went(Sent(address, if (o.via == "admin") SentVia.Admin else SentVia.Email))
            // As the server said for this address; one that can't email: its address to pass on,
            // nothing to ask (ShareInviteNew.svelte).
            is SharingDone.Outcome.NoAccount -> with(copy(discovery = o.discovery, invites = o.invites)) {
                if (o.invites == InviteMode.NoMail) {
                    copy(inFlight = null, noMail = o.email).fresh() to null
                } else {
                    copy(ask = InviteAsk.NoAccount(o.email, o.invites, o.discovery)) to null
                }
            }
            is SharingDone.Outcome.KeyChanged -> copy(ask = InviteAsk.KeyChanged(address, o.fingerprint)) to null
            SharingDone.Outcome.NoMail -> copy(inFlight = null, noMail = address).fresh() to null
            is SharingDone.Outcome.Failed -> copy(inFlight = null, error = errorOf(o)).fresh() to null
            else -> copy(inFlight = null).fresh() to null
        }
    }

    private fun went(s: Sent): Pair<ListInviteState, Sent> {
        val now = sent.filterNot { it.email.equals(s.email, ignoreCase = true) } + s
        return copy(inFlight = null, sent = now).fresh() to s
    }

    companion object {
        /** At most this many suggestions (the web's). */
        const val SUGGESTIONS = 5

        /**
         * The web's suggestions (ShareDialog.svelte `suggestions`): only on a server without user
         * discovery, nothing while an invitation is on its way; else the contacts whose address or
         * name holds what's typed (not exactly the address), who aren't in the list, invited to it,
         * or invited from here, in the core's order.
         */
        internal fun suggest(s: ListInviteState): List<Contact> {
            val t = s.typed.trim().lowercase()
            if (s.discovery || t.isEmpty() || s.busy) return emptyList()
            return s.contacts.asSequence()
                .filter { c -> (c.email.contains(t, ignoreCase = true) || c.name.contains(t, ignoreCase = true)) && !c.email.equals(t, ignoreCase = true) }
                .filter { c -> c.userId !in s.people.ids && c.email.lowercase() !in s.people.emails }
                .filter { c -> s.sent.none { it.email.equals(c.email, ignoreCase = true) } }
                .take(SUGGESTIONS)
                .toList()
        }

        /** The web's words for a failure's code. */
        internal fun errorOf(f: SharingDone.Outcome.Failed): InviteError = when {
            f.code == "already_member" -> InviteError.AlreadyMember
            f.code == "email_unconfirmed" -> InviteError.Unconfirmed
            f.code == LOOK_UNSUPPORTED -> InviteError.LookUnsupported
            f.code == "too_many_attempts" || f.status == 429 -> InviteError.TooMany
            else -> InviteError.Offline
        }
    }
}
