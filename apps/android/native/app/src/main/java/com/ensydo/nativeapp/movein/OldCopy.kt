package com.ensydo.nativeapp.movein

import android.content.Context
import android.net.Uri
import android.util.Log
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material3.AlertDialog
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.collectAsState
import androidx.compose.runtime.getValue
import androidx.compose.runtime.produceState
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.res.pluralStringResource
import androidx.compose.ui.res.stringResource
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.semantics.testTagsAsResourceId
import androidx.work.BackoffPolicy
import androidx.work.ExistingWorkPolicy
import androidx.work.OneTimeWorkRequestBuilder
import androidx.work.WorkManager
import androidx.work.Worker
import androidx.work.WorkerParameters
import com.ensydo.nativeapp.core.Aside
import com.ensydo.nativeapp.R
import com.ensydo.nativeapp.core.DeviceKeys
import com.ensydo.nativeapp.core.MoveGate
import com.ensydo.nativeapp.ui.DialogText
import com.ensydo.nativeapp.ui.EnsydoTokens
import com.ensydo.nativeapp.ui.LocalColors
import com.ensydo.nativeapp.ui.TextButton
import java.io.File
import java.io.IOException
import java.util.concurrent.TimeUnit
import kotlin.concurrent.thread
import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.delay
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.runBlocking
import kotlinx.coroutines.sync.Mutex
import kotlinx.coroutines.sync.withLock
import kotlinx.coroutines.withContext
import org.json.JSONArray
import org.json.JSONException
import org.json.JSONObject

/**
 * What the Capacitor app's data still holds of an account that is gone here (s0w7UGSM). The move
 * ([Mover]) only reads that data and leaves it; it goes when the person says so in this app, as the
 * same tap did in the old one: Log out, Delete account, Delete everything. A session the server
 * refused takes only its keys ([What.Keys]): the tasks there stay, for the next log-in.
 *
 * Only the named account's: another profile the old app kept beside it (`ensydo:local-left`,
 * `pending-move`) is never touched. Asked for on the disk first ([ask]), so a process that dies
 * meanwhile finishes it at the next start.
 */
object OldCopy {
    enum class What {
        /** The session's token and the device's copy of the master key. Every task, file and `localKeyMk` stay. */
        Keys,

        /** Everything the old app deletes at a log-out. */
        Data,

        /** [Data], and the address its log-in form remembered: the account is deleted. */
        Account,
    }

    private const val TAG = "EnsydoMove"
    private const val PREFIX = "forget-"
    private const val JOINED = "joined-"
    private const val ME = "ensydo:me"
    private const val LOCAL_LEFT = "ensydo:local-left"
    private const val MOVE = "ensydo:move"
    private val TOKENS = setOf("ensydo:token", "ensydo:token-ks")

    /** What the old app's log-out took from its plain storage (app.svelte.ts `forget`, forget-places.ts). */
    private val VALUES = TOKENS + setOf(
        ME, "ensydo:me-private", "ensydo:ai-consent", "ensydo:usage-share", "ensydo:usage-device", "ensydo:usage-days",
        "ensydo:view", "ensydo:last-tasks-view", "ensydo:calendar-plan-filters", "ensydo:collapsed-sections",
        "ensydo:recent-searches", "ensydo:recent-errors",
    )

    /** Its feedback threads: several values, one of them per thread. */
    private const val FEEDBACK = "ensydo:feedback"

    /** What it took from the meta table when it made a session's keys useless. */
    private val KEY_ROWS = listOf("sealedMasterKey", "sessionKeyCopy")

    /** Chromium writes a page's plain storage to the disk within some seconds; the page stays that long. */
    private const val WRITTEN_MS = 10_000L

    private val one = Mutex()

    /** [userId]'s [what] goes from the old data, now or at a next start. Blocking, off the main thread. */
    fun ask(c: Context, userId: String, what: What) {
        // Until the move is through nobody was signed in here; and without the old app there's nothing.
        if (userId.isEmpty() || !MoveGate.settled(c) || !MoveGate.hasOldData(c)) return
        // While it waits for its account, whoever was signed in here is another one, even with the same ID
        // (at another server): nothing there is theirs.
        if (MoveGate.waits(c)) return
        val asked = mutableListOf(marker(c, what, userId))
        // A profile that became this account's: its old copy is the same tasks. (Until all of it is in the account, it stays.)
        if (what != What.Keys && !DeviceKeys(c).localMoveFile.exists()) asked += (joined(c) - userId).map { marker(c, What.Data, it) }
        val unnoted = asked.filterNot { note(c, it) }
        ifAsked(c)
        // Confirmed, and no room for one more file: done right here instead, once what goes with it has made some.
        if (unnoted.isNotEmpty()) now(c, unnoted)
    }

    /** Start syncing took profile [userId]'s tasks out of its store, on their way into an account: what the old data has of it goes with that account's. */
    fun joined(c: Context, userId: String) {
        if (!MoveGate.settled(c) || !MoveGate.hasOldData(c) || MoveGate.waits(c)) return
        try {
            // (One the move wrote says more.)
            if (!isJoined(c, userId)) MoveGate.mark(c, "$JOINED${Uri.encode(userId)}")
        } catch (_: IOException) {
            Log.w(TAG, "a profile that moved on couldn't be noted")
        }
    }

    /**
     * The same, before the move is settled: profile [userId]'s tasks wait to go into an account. Throws when it can't be written.
     * [how]: how much of it stayed behind, and its old data's own clock, sealed as it's stored ([stayed]).
     */
    internal fun noteJoined(c: Context, userId: String, how: String) = MoveGate.note(joinedFile(c, userId), how)

    private fun joinedFile(c: Context, userId: String) = File(MoveGate.dir(c), "$JOINED${Uri.encode(userId)}")

    internal fun isJoined(c: Context, userId: String) = joinedFile(c, userId).exists()

    /** How much of profile [userId]'s stayed behind when it came along, if its old data still has the [clock] of then; null: it changed, or nobody knows. */
    internal fun stayed(c: Context, userId: String, clock: String?): Long? {
        val (n, then) = runCatching { joinedFile(c, userId).readText() }.getOrDefault("").split(' ', limit = 2).takeIf { it.size == 2 } ?: return null
        return n.toLongOrNull()?.takeIf { !clock.isNullOrEmpty() && then == clock }
    }

    /** They don't ([only] that profile's): the move starts over. */
    internal fun unnoteJoined(c: Context, only: String? = null) {
        for (id in joined(c)) if ((only == null || id == only) && !File(MoveGate.dir(c), "$JOINED${Uri.encode(id)}").delete()) throw IOException("can't delete a marker")
    }

    private fun joined(c: Context): List<String> =
        MoveGate.dir(c).list().orEmpty().filter { it.startsWith(JOINED) }.map { Uri.decode(it.removePrefix(JOINED)) }

    private fun marker(c: Context, what: What, userId: String) = Asked(File(MoveGate.dir(c), "$PREFIX${what.name}-${Uri.encode(userId)}"), what, userId)

    /**
     * [a] is on the disk. On a full one, the spare file or the marker of the smaller deletion becomes it. One from
     * before the old app ran again would be dropped ([outdated]), and this is about what's there now: it's written anew.
     */
    private fun note(c: Context, a: Asked): Boolean = try {
        if (!a.file.exists() || old(c, a.file)) MoveGate.note(a.file, MoveGate.stamp(c))
        true
    } catch (_: IOException) {
        listOf(MoveGate.spare(c, a.userId), marker(c, What.Keys, a.userId).file).any { !old(c, it) && MoveGate.become(it, a.file) }
    }

    /** Whether the old app ran again since marker [f] was written. */
    private fun old(c: Context, f: File) = MoveGate.ranSince(c, runCatching { f.readText() }.getOrDefault(""))

    private fun now(c: Context, all: List<Asked>, after: Long = LATER_MS) {
        Log.w(TAG, "what's to be deleted couldn't be noted")
        thread(name = "move-forget") {
            Thread.sleep(after)
            val unnoted = all.filterNot { note(c, it) }
            if (unnoted.size < all.size) ifAsked(c)
            if (unnoted.isNotEmpty() && !runBlocking { run(c, unnoted = unnoted) }) _stuck.value = unnoted
        }
    }

    private val _stuck = MutableStateFlow<List<Asked>>(emptyList())

    /** What was to be deleted is still there, and only this process knows it: the person has to ([StuckAlert]). */
    internal val stuck: StateFlow<List<Asked>> = _stuck

    /** Tries [stuck] once more, or leaves it. */
    internal fun unstick(c: Context, again: Boolean) {
        val all = _stuck.value
        _stuck.value = emptyList()
        if (again && all.isNotEmpty()) now(c, all, 0)
    }

    /**
     * How many entries of [userId]'s only the old data has ([MoveGate.leftOf]), with those of a profile that became
     * theirs. [MoveGate.UNKNOWN] too when the old app ran again after the move: what it changed since is nowhere else.
     */
    fun onlyThere(c: Context, userId: String): Long =
        (joined(c) + userId).map { MoveGate.leftOf(c, it) }.firstOrNull { it != 0L } ?: if (MoveGate.ranSinceMove(c)) MoveGate.UNKNOWN else 0L

    /** Sets the job when something is still to go: after [ask], and at each start. Off the main thread. */
    fun ifAsked(c: Context) {
        OldSave.clear(c)
        if (asked(c).isEmpty() && !MoveGate.ownerless(c)) return
        try {
            val req = OneTimeWorkRequestBuilder<Work>().setBackoffCriteria(BackoffPolicy.EXPONENTIAL, 1, TimeUnit.MINUTES).build()
            // After one that runs: it may have read the list before this was on it.
            WorkManager.getInstance(c).enqueueUniqueWork("move-forget", ExistingWorkPolicy.APPEND_OR_REPLACE, req)
        } catch (e: Exception) {
            Log.w(TAG, "the job couldn't be set: ${e::class.simpleName}")
        }
    }

    internal class Asked(val file: File, val what: What, val userId: String)

    private fun asked(c: Context): List<Asked> = MoveGate.dir(c).listFiles().orEmpty().mapNotNull { f ->
        val what = What.entries.find { f.name.startsWith("$PREFIX${it.name}-") } ?: return@mapNotNull null
        Asked(f, what, Uri.decode(f.name.removePrefix("$PREFIX${what.name}-")))
    }

    /** Does what was asked; false when some of it still has to be (tried again). */
    internal suspend fun run(
        c: Context,
        open: suspend (suspend (OldData) -> Unit) -> Unit = { use -> OldPage.open(c, forget = true, use = use) },
        written: Long = WRITTEN_MS,
        /** Asked for, and there's no room to say so on the disk. */
        unnoted: List<Asked> = emptyList(),
    ): Boolean = withContext(Dispatchers.IO) {
        one.withLock {
            val all = asked(c).filterNot { outdated(c, it) } + unnoted
            if (all.isEmpty() && !MoveGate.ownerless(c)) return@withLock true
            try {
                open { old ->
                    if (MoveGate.ownerless(c)) owner(old)?.let { MoveGate.owned(c, it) }
                    if (all.isEmpty()) return@open
                    for (a in all) forget(c, old, a)
                    delay(written)
                }
                for (a in all) {
                    if (a.what == What.Keys) {
                        // The rest may be asked for later: this file is its spare again.
                        if (a.file.exists() && !MoveGate.become(a.file, MoveGate.spare(c, a.userId))) throw IOException("can't rename a marker")
                        continue
                    }
                    MoveGate.leftGone(c, a.userId)
                    for (f in listOf(File(MoveGate.dir(c), "$JOINED${Uri.encode(a.userId)}"), MoveGate.spare(c, a.userId), a.file)) {
                        if (f.exists() && !f.delete()) throw IOException("can't delete a marker")
                    }
                }
                if (all.isNotEmpty()) Log.i(TAG, "the old copy: ${all.joinToString { it.what.name }} gone")
                true
            } catch (e: CancellationException) {
                throw e
            } catch (e: OldDataException) {
                Log.w(TAG, "the old copy stays for now: read-${e.reason}")
                false
            } catch (e: IOException) {
                Log.w(TAG, "the old copy stays for now: disk")
                false
            } catch (_: JSONException) {
                Log.w(TAG, "the old copy stays for now: shape")
                false
            }
        }
    }

    /** The old app ran again since: what it holds now isn't what the person deleted. The request is dropped. */
    private fun outdated(c: Context, a: Asked): Boolean {
        if (!old(c, a.file)) return false
        Log.w(TAG, "the old copy: ${a.what.name} dropped, the old app ran since")
        a.file.delete()
        return true
    }

    /** Whose the old data is; null: that can't be read. */
    private suspend fun owner(old: OldData): String? = id(profile((old.ask("about") as JSONObject).getJSONObject("local"), ME))

    private fun id(profile: JSONObject?): String? = (profile?.opt("id") as? String)?.ifEmpty { null }

    private suspend fun forget(c: Context, old: OldData, a: Asked) {
        val left = what(old, a, MoveGate.ownerless(c))
        // The files first: once the plain values are gone, nothing says whose they are.
        if (left.files) files(c)
        old.ask(
            "forget",
            JSONObject().put("values", JSONArray(left.values)).put("dbs", JSONArray(left.dbs)).put(
                "rows",
                JSONArray(left.rows.map { JSONObject().put("db", "ensydo-${a.userId}").put("table", "meta").put("key", it) }),
            ),
        )
        val now = what(old, a, MoveGate.ownerless(c))
        if (now.values.isNotEmpty() || now.dbs.isNotEmpty()) throw OldDataException("still-there")
    }

    private class ToGo(val values: List<String>, val dbs: List<String>, val rows: List<String> = emptyList(), val files: Boolean = false)

    /**
     * What of [a]'s is there. [ownerless]: nobody can say whose the old data is, and the question said that
     * it goes too ([onlyThere]): all of it does, but a profile that was left and says itself whose it is.
     */
    private suspend fun what(old: OldData, a: Asked, ownerless: Boolean): ToGo {
        val about = old.ask("about") as JSONObject
        val local = about.getJSONObject("local")
        val there = local.keys().asSequence().toList()
        val dbs = about.getJSONArray("dbs").let { d -> (0 until d.length()).map(d::getString) }
        val me = profile(local, ME)
        if (a.what == What.Keys) {
            // A profile on this phone only has no session, and its key is the only one there is.
            if (me != null && me.optBoolean("local")) return ToGo(emptyList(), emptyList())
            val mine = me?.opt("id") == a.userId
            return ToGo(if (mine) there.filter { it in TOKENS } else emptyList(), emptyList(), if ("ensydo-${a.userId}" in dbs) KEY_ROWS else emptyList())
        }
        val wasLeft = profile(local, LOCAL_LEFT)?.opt("id") == a.userId
        // The plain values and the files are whoever's was signed in, or the last left when nobody was.
        val mine = if (local.has(ME)) me?.opt("id") == a.userId else wasLeft
        val values = there.filter { mine && (it in VALUES || it.startsWith(FEEDBACK) || (a.what == What.Account && it == "ensydo:last-email")) }
        if (ownerless && id(me) == null) {
            // (Start syncing's too: its tasks may be nowhere else.)
            val left = id(profile(local, LOCAL_LEFT))?.takeIf { it != a.userId }
            val moving = id(profile(local, MOVE)?.optJSONObject("me"))?.takeIf { it != a.userId }
            fun others(name: String) = listOfNotNull(left, moving).any { name in databases(it) }
            return ToGo(
                there.filter {
                    it in VALUES || it.startsWith(FEEDBACK) || it == "ensydo:last-email" || (it == LOCAL_LEFT && left == null) ||
                        (it.startsWith(Mover.TYPED) && !others(it.removePrefix(Mover.TYPED).substringBefore(':')))
                },
                dbs.filter { it.startsWith("ensydo-") && !others(it) },
                files = true,
            )
        }
        // Text it hadn't stored yet says itself whose it is.
        val typed = there.filter { it.startsWith("${Mover.TYPED}ensydo-${a.userId}:") }
        return ToGo(
            values + typed + if (wasLeft) listOf(LOCAL_LEFT) else emptyList(),
            dbs.filter { it in databases(a.userId) },
            files = mine,
        )
    }

    private fun databases(user: String) = listOf("ensydo-$user", "ensydo-$user-meaning", "ensydo-$user-ai")

    private fun profile(local: JSONObject, key: String): JSONObject? =
        (local.opt(key) as? String)?.let { runCatching { JSONObject(it) }.getOrNull() }

    /**
     * The old app's own files of who was signed in (its Store.clear): the widget's list, what waited, files
     * shared with it, picked for an attachment or shared out, and its preferences (snoozed reminders, with their titles).
     */
    private fun files(c: Context) {
        val gone = listOf("native/snapshot.json", "native/queue.json").map { File(c.filesDir, it) }.all { !it.exists() || it.delete() }
        val folders = listOf(File(c.filesDir, "shared"), File(c.filesDir, "picked"), File(c.cacheDir, "shared")).all(File::deleteRecursively)
        val prefs = c.deleteSharedPreferences(OldSettings.OLD_NATIVE)
        if (!gone || !folders || !prefs) throw IOException("can't delete the old app's files")
    }

    class Work(c: Context, params: WorkerParameters) : Worker(c, params) {
        override fun doWork(): Result = when {
            runBlocking { run(applicationContext) } -> Result.success()
            runAttemptCount + 1 < MAX_RUNS -> Result.retry()
            // The next start asks again.
            else -> Result.success()
        }
    }

    private const val MAX_RUNS = 5

    /** By then the account's own store and files are gone from a full disk. */
    private const val LATER_MS = 5_000L
}

/** What a question that deletes an account from this phone has to add. */
class OnlyInOldCopy(
    /** Null: nothing. */
    val text: String?,
    /** It isn't read yet: the question can't be answered before. */
    val known: Boolean = true,
)

/** How many entries of this account's the move couldn't take, which only the old app's data has; [everything]: it's Delete everything's question. */
// @feature:app.move-in
@Composable
fun onlyInOldCopy(everything: Boolean = false): OnlyInOldCopy {
    val c = LocalContext.current.applicationContext
    // Only where the old app was, or a store lost its key, is there anything to read.
    val n by produceState(if (MoveGate.successor(c) || Aside.any) null else 0L to Aside.With()) {
        if (value == null) value = withContext(Dispatchers.IO) {
            val s = DeviceKeys(c).session()
            (s?.let { OldCopy.onlyThere(c, it.userId) } ?: 0L) to (s?.let { runCatching { Aside.with(c, it) }.getOrNull() } ?: Aside.With())
        }
    }
    val (old, aside) = n ?: return OnlyInOldCopy(null, known = false)
    // @feature:app.lost-key
    val said = listOfNotNull(
        onlyInOldCopy(old).text,
        if (aside.goes > 0) stringResource(R.string.lost_goes_too) else null,
        if (aside.stays > 0) stringResource(R.string.lost_stays) else null,
        if (everything && aside.kept > 0) stringResource(R.string.lost_kept_goes) else null,
    )
    return OnlyInOldCopy(said.joinToString("\n\n").ifEmpty { null })
}

/** [n] of them ([MoveGate.UNKNOWN]: some), said. */
@Composable
internal fun onlyInOldCopy(n: Long): OnlyInOldCopy = OnlyInOldCopy(
    when {
        n == 0L -> null
        n < 0 -> stringResource(R.string.move_in_some_only_there)
        else -> n.coerceAtMost(Int.MAX_VALUE.toLong()).toInt().let { pluralStringResource(R.plurals.move_in_only_there, it, it) }
    },
)

/** The old app's copy of what they deleted is still there, for want of room: said over the app, with another try. */
// @feature:app.move-in
@Composable
fun StuckAlert() {
    val c = LocalContext.current.applicationContext
    if (OldCopy.stuck.collectAsState().value.isNotEmpty()) StuckAlert({ OldCopy.unstick(c, again = true) }) { OldCopy.unstick(c, again = false) }
}

@Composable
internal fun StuckAlert(onAgain: () -> Unit, onLater: () -> Unit) {
    val c = LocalColors.current
    AlertDialog(
        onDismissRequest = onLater,
        modifier = Modifier.semantics { testTagsAsResourceId = true }.testTag("move-in-stuck"),
        shape = RoundedCornerShape(EnsydoTokens.radius.card),
        containerColor = c.popover,
        titleContentColor = c.foreground,
        textContentColor = c.mutedForeground,
        title = { Text(stringResource(R.string.move_in_stuck_title)) },
        text = { DialogText(stringResource(R.string.move_in_stuck_text)) },
        dismissButton = {
            TextButton(onLater, Modifier.testTag("move-in-stuck-leave")) { Text(stringResource(R.string.move_in_stuck_leave), color = c.mutedForeground) }
        },
        confirmButton = {
            TextButton(onAgain, Modifier.testTag("move-in-stuck-again")) { Text(stringResource(R.string.action_try_again), color = c.foreground) }
        },
    )
}
