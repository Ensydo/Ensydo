package com.ensydo.nativeapp.core

import androidx.compose.runtime.Immutable
import org.json.JSONArray
import org.json.JSONObject

/**
 * What a profile on this device only holds that the user made (the core's `LocalCounts`, the
 * web's `localCounts`): what the question after a log-in says came from this phone. List names are
 * content: `toString` leaves them out.
 */
@Immutable
class LocalCounts(val tasks: Long, val lists: List<String>, val habits: Long, val other: Long) {
    /** Nothing made: the profile goes without a question (the web's `nothingMade`). */
    val nothingMade: Boolean get() = tasks == 0L && lists.isEmpty() && habits == 0L && other == 0L

    override fun toString() = "LocalCounts($tasks tasks, ${lists.size} lists)"

    override fun equals(other: Any?) =
        other is LocalCounts && tasks == other.tasks && lists == other.lists && habits == other.habits && this.other == other.other

    override fun hashCode() = listOf(tasks, lists, habits, other).hashCode()

    fun toJson(): JSONObject = JSONObject().put("tasks", tasks).put("lists", JSONArray(lists)).put("habits", habits).put("other", other)

    companion object {
        fun parse(o: JSONObject?): LocalCounts = LocalCounts(
            o?.optLong("tasks") ?: 0,
            o?.optJSONArray("lists")?.let { a -> (0 until a.length()).map { a.optString(it) } }.orEmpty(),
            o?.optLong("habits") ?: 0,
            o?.optLong("other") ?: 0,
        )
    }
}

/** `packLocal`: the profile's bundle (its records sealed, and its key), its user id and what's in it. Never logged. */
class LocalPacked(val bundle: String, val counts: LocalCounts, val userId: String) : AccountNote {
    override fun toString() = "LocalPacked"
}

/** `restoreLocal`: the profile's key is kept here again, under [userId]. */
@Immutable
data class LocalRestored(val userId: String) : AccountNote

/**
 * `addLocal`: the bundle's records are in; [synced]: the server has them all and none was left out
 * (until then the bundle stays); [skipped]: records left out, or not in the account after all; [moved]: the ids the lists
 * got in the account, kept with the bundle for the next Add (`PendingMove.moved`).
 */
@Immutable
data class LocalAdded(val synced: Boolean, val skipped: Long = 0, val moved: String? = null) : AccountNote {
    /** Without the lists' ids: notes reach the log. */
    override fun toString() = "LocalAdded(synced=$synced, skipped=$skipped)"
}

/** The core's outcomes of moving a local profile (`features::account::local_move`). */
internal val LOCAL_OUTCOMES = setOf("localPacked", "localRestored", "localAdded")

/** One of [LOCAL_OUTCOMES] as its note; on the core's thread. */
internal fun localNote(result: JSONObject): AccountNote = when (result.optString("outcome")) {
    "localPacked" -> LocalPacked(result.getString("bundle"), LocalCounts.parse(result.optJSONObject("counts")), result.getString("userId"))
    "localRestored" -> LocalRestored(result.getString("userId"))
    else -> LocalAdded(result.optBoolean("synced"), result.optLong("skipped"), result.optString("moved").takeIf { result.has("moved") && !result.isNull("moved") })
}

/**
 * The invitation a local profile said yes to (the web's kept join token): its sign-up opens once
 * the profile's tasks left the store. [token] is a secret: kept only sealed with the move, and
 * never in [toString].
 */
@Immutable
data class MoveInvite(val server: String, val token: String) {
    override fun toString() = "MoveInvite($server)"
}

/**
 * A move this phone keeps until it's done ([LocalMoves]): the profile's [bundle] as `packLocal`
 * gave it, its [userId] (kept apart, so nothing reads the bundle to know it), [counts], and the
 * answer to the question: [join] null while unanswered, true to add the tasks to the signed-in
 * account, false for a new account (Start syncing's sign-up); [into] the account it was answered
 * for (another one asks again), and [moved] what the last Add into it gave back. [invite]: the
 * invitation the move was started for (an invitation opened over the profile), kept with it so a
 * restart opens it again; it goes once the move is answered. Never logged.
 */
class PendingMove(
    val bundle: String,
    val counts: LocalCounts,
    val userId: String,
    val join: Boolean? = null,
    val into: String? = null,
    val moved: String? = null,
    /** An Add (or the profile's own) wrote all it could already: not added again on its own (the account is checked instead). */
    val added: Boolean = false,
    /** Records that Add left out (they don't open): the bundle is their only copy, so it stays until a Delete. */
    val skipped: Long = 0,
    /** The server of the account [into] has every record: only attachments still have to go up ([LocalMove]), so nothing is added, checked or asked again there. */
    val arrived: Boolean = false,
    val invite: MoveInvite? = null,
) {
    fun toJson(): String = JSONObject().put("bundle", bundle).put("counts", counts.toJson()).put("userId", userId).apply {
        if (join != null) put("join", join)
        if (into != null) put("into", into)
        if (moved != null) put("moved", moved)
        if (added) put("added", true)
        if (skipped > 0) put("skipped", skipped)
        if (arrived) put("arrived", true)
        if (invite != null) put("invite", JSONObject().put("server", invite.server).put("token", invite.token))
    }.toString()

    /** With [invite] kept instead of this one's (null: put aside, a restart doesn't open it again). */
    fun withInvite(invite: MoveInvite?) = PendingMove(bundle, counts, userId, join, into, moved, added, skipped, arrived, invite)

    /** Answered for the account [into]: what an Add into another one gave back doesn't count there, and it's added anew. */
    fun answered(join: Boolean, into: String) =
        if (into == this.into) PendingMove(bundle, counts, userId, join, into, moved, added, skipped) else PendingMove(bundle, counts, userId, join, into)

    /** In as far as it goes ([skipped] left out), with the ids the lists got ([moved]). */
    fun added(moved: String?, skipped: Long) = PendingMove(bundle, counts, userId, join, into, moved ?: this.moved, true, skipped)

    /** All of it is on the account's server ([moved]: its lists' ids there). */
    fun arrived(moved: String?) = PendingMove(bundle, counts, userId, join, into, moved ?: this.moved, true, arrived = true)

    /** To be added again (Try again): everything goes in once more. */
    fun again() = PendingMove(bundle, counts, userId, join, into, moved)

    /**
     * Not answered any more (Keep using this phone only): a log-in again asks, never adds quietly.
     * The account an Add put some of it in, and the ids its lists got there, stay: an Add into it
     * later (or after a sign-out that was refused) merges instead of copying.
     */
    fun unanswered() = PendingMove(bundle, counts, userId, null, into, moved)

    /** Some of it went into the account [account] already (an Add gave back its lists' ids there). */
    fun partlyIn(account: String?) = account != null && into == account && moved != null

    override fun toString() = "PendingMove(join=$join)"

    companion object {
        fun parse(json: String): PendingMove = JSONObject(json).let {
            fun text(k: String) = if (it.has(k) && !it.isNull(k)) it.getString(k) else null
            PendingMove(
                it.getString("bundle"),
                LocalCounts.parse(it.optJSONObject("counts")),
                // A move kept before the id was kept apart: the bundle names it (read once, off the main thread).
                text("userId") ?: JSONObject(it.getString("bundle")).getString("userId"),
                if (it.has("join")) it.getBoolean("join") else null,
                text("into"),
                text("moved"),
                it.optBoolean("added"),
                it.optLong("skipped"),
                it.optBoolean("arrived"),
                it.optJSONObject("invite")?.let { i -> MoveInvite(i.getString("server"), i.getString("token")) },
            )
        }
    }
}
