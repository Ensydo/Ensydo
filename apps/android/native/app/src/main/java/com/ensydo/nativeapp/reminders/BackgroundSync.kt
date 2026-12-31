package com.ensydo.nativeapp.reminders

import android.content.Context
import android.os.Build
import android.util.Log
import androidx.annotation.VisibleForTesting
import androidx.work.BackoffPolicy
import androidx.work.Constraints
import androidx.work.ExistingPeriodicWorkPolicy
import androidx.work.ExistingWorkPolicy
import androidx.work.OneTimeWorkRequestBuilder
import androidx.work.OutOfQuotaPolicy
import androidx.work.NetworkType
import androidx.work.PeriodicWorkRequestBuilder
import androidx.work.WorkInfo
import androidx.work.WorkManager
import androidx.work.Worker
import androidx.work.WorkerParameters
import com.ensydo.app.TodayWidget
import com.ensydo.nativeapp.Phase
import com.ensydo.nativeapp.UiState
import com.ensydo.nativeapp.core.DeviceKeys
import com.ensydo.nativeapp.core.Driver
import com.ensydo.nativeapp.core.OffMain
import com.ensydo.nativeapp.core.Session
import com.ensydo.nativeapp.core.SyncNote
import com.ensydo.nativeapp.push.Wake
import com.ensydo.nativeapp.screens.invitations.InvitationsModel
import com.ensydo.nativeapp.screens.updates.NoticesModel
import com.ensydo.nativeapp.ui.DevStore
import com.ensydo.nativeapp.ui.DevSwitches
import com.ensydo.nativeapp.watch.WatchLink
import com.ensydo.nativeapp.watch.WatchModel
import com.ensydo.nativeapp.widget.GlanceBook
import java.util.concurrent.Executor
import java.util.concurrent.Executors
import java.util.concurrent.TimeUnit
import kotlin.concurrent.withLock
import kotlin.coroutines.CoroutineContext
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.flow.Flow
import kotlinx.coroutines.flow.distinctUntilChanged
import kotlinx.coroutines.flow.map
import kotlinx.coroutines.withContext
import org.json.JSONArray
import org.json.JSONObject

/**
 * Sync in the background (reminders.push-choice, step 1; a1jkqT0O), as the Capacitor app's
 * BackgroundWork: every 15 minutes, with a network, what other devices changed comes down while
 * the app is closed, with the new keys of shared lists that wait for this user (the core's
 * `takeKeys`: without them what's written since stays hidden), the server is told the reminders'
 * schedule (for the reminder emails and the user's other devices; the core's `reminder` `upload`,
 * which waits for the records the pull brought), the alarms are set again from the core's alarms screen and others' news in shared
 * lists is posted (the core's notices screen, [ActivityNotices]), as is an invitation that waits
 * for an answer ([InvitationNotices]). Everything it changes is
 * the core's work; this only schedules it and keeps what the core worked out.
 *
 * With the app's core open, that core syncs ([ReminderActions.Live.sync]; its sync's end uploads
 * and its alarms watch arms). Otherwise a core of its own opens the store under
 * [ReminderActions.gate], as a reminder's button does, never beside the app's: the app's start
 * raises [ReminderActions.appWaiting] and the run ends at once, so the app never waits for a pull.
 * Nothing for a local profile (no server) or a signed-out app. Each run ends by keeping the
 * server's wake subscription up to date ([Wake.sync]); a wake starts a run at once ([runSoon]).
 * On unless turned off in Developer ([DevSwitches.BackgroundSync]); set only while an account is
 * signed in ([SyncWork.wanted]), taken away at log-out.
 */
object BackgroundSync {
    private const val TAG = "EnsydoSync"

    /**
     * The longest a run takes, opening to closing: well inside WorkManager's 10 minutes. More than
     * the steps below together, so that what the sync brought always reaches the alarms.
     */
    private const val BUDGET_MS = 120_000L

    /** How long the sync may take of it. */
    private const val SYNC_MS = 60_000L

    /** How long taking the shared lists' new keys may take after it. */
    private const val KEYS_MS = 20_000L

    /** How long the upload may take after them. */
    private const val UPLOAD_MS = 15_000L

    enum class Outcome {
        /** Nothing to do (the switch is off, signed out, a local profile) or cut short (the app opening, WorkManager stopping it). */
        Skipped,

        /** The app's core is open: it syncs. */
        Live,

        /** Synced, the schedule sent (or left for the next sync) and the alarms set. */
        Synced,

        /** It couldn't sync (not unlocked, no engine, the sync failed): the periodic job tries again with a backoff. */
        Failed,
    }

    /** A core of its own's steps, open and unlocked (a test passes a fake); [close] returns once its store is closed. */
    interface Steps : AutoCloseable {
        /** One sync; true once it ended well. */
        fun sync(): Boolean

        /** Whether [sync] ran to its end, though it failed (offline, the server away): not cut short, no hang. */
        val ended: Boolean get() = false

        /** Whether the server refused the session (401) in [sync]. */
        val refused: Boolean get() = false

        /** Whether it did with its own code: the session is over ([endedSession]). */
        val over: Boolean get() = false

        /**
         * Takes the new keys of shared lists that wait on the server and brings in what's written
         * under them. Left for the next run (or the open app) when it fails.
         */
        fun keys() = Unit

        /** Tells the server the reminders' schedule, after the sync's records are in. */
        fun upload()

        /** The core's alarms screen now; null when it hasn't worked them out. */
        fun alarms(): String?

        /** The Today widget's tasks now ([ReminderActions.glance]); null when they aren't worked out in time. */
        fun glance(): String? = null

        /** What the sync brought in to tell (updates.shared-notices), said to the core as told; null when it isn't worked out in time. */
        fun notices(): NoticesModel? = null

        /**
         * The lists and groups whose invitation or request waits for an answer, asked of the server;
         * null when it didn't say (then nothing is told or taken away).
         */
        fun invitations(): Set<String>? = null

        /** The core's `watch` screen now ([WatchLink]); null when it isn't worked out in time. */
        fun watch(): WatchModel? = null

        /** The core died of a bug on the way: whatever is left is a new one's, at the next try. */
        val died: Boolean get() = false
    }

    /** The session kept on this device (a test sets its own). */
    @VisibleForTesting
    @Volatile
    var session: (Context) -> Session? = { DeviceKeys(it).session() }

    /** Opens a core of its own (a test sets a fake); null when it couldn't. */
    @VisibleForTesting
    @Volatile
    var open: (Context, Session, Long, () -> Boolean) -> Steps? = ::openCore

    /** One run, off the main thread; [stopped] says WorkManager wants it to end. */
    fun run(c: Context, stopped: () -> Boolean): Outcome {
        OffMain.check("BackgroundSync.run")
        if (!DevStore.onNow(c, DevSwitches.BackgroundSync)) return Outcome.Skipped
        val s = session(c) ?: return Outcome.Skipped
        // Just this device: no server to sync with.
        if (s.local) return Outcome.Skipped
        val out = pull(c, s, stopped)
        // The server's wake subscription kept up (a new endpoint is often why this run came), as the
        // web's background run does after its sync; not when the app's start cut it short (it does it).
        if (!stopped() && ReminderActions.appWaiting.get() == 0) wake(c, s)
        return out
    }

    /** Keeps the server's wake subscription for the session ([Wake.sync]; a test sets its own). */
    @VisibleForTesting
    @Volatile
    var wake: (Context, Session) -> Unit = { c, s -> Wake.sync(c, s) }

    /** Where [runSoon] looks at the queue and enqueues, one at a time (a test runs it in place). */
    @VisibleForTesting
    @Volatile
    var queue: Executor = Executors.newSingleThreadExecutor { Thread(it, "EnsydoSyncSoon").apply { isDaemon = true } }

    /**
     * A run now, besides the periodic one (a wake: [Wake.received], or a new endpoint for the
     * server). Coalesced: nothing more while one waits to start; while one runs, one more after it
     * (it may have missed what the wake was for), never a second one behind it. A failed one isn't
     * retried (the periodic job is), so it never holds up the next. Expedited from Android 12 on
     * (where it needs no foreground notification); before, a plain one-off run, which Android
     * starts soon unless Doze holds it. Returns at once: fine on a receiver's thread.
     */
    fun runSoon(c: Context) {
        val app = c.applicationContext ?: c
        queue.execute {
            try {
                val wm = WorkManager.getInstance(app)
                val waiting = wm.getWorkInfosForUniqueWork(SyncWork.NOW).get()
                    .any { it.state == WorkInfo.State.ENQUEUED || it.state == WorkInfo.State.BLOCKED }
                if (waiting) return@execute
                val req = OneTimeWorkRequestBuilder<SyncWork>()
                    .addTag(SyncWork.NOW)
                    .setConstraints(Constraints.Builder().setRequiredNetworkType(NetworkType.CONNECTED).build())
                    .apply { if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.S) setExpedited(OutOfQuotaPolicy.RUN_AS_NON_EXPEDITED_WORK_REQUEST) }
                    .build()
                // Waited for, so the next look at the queue sees it.
                wm.enqueueUniqueWork(SyncWork.NOW, ExistingWorkPolicy.APPEND_OR_REPLACE, req).result.get()
            } catch (e: Exception) {
                Log.w(TAG, "the background sync couldn't be started: ${e::class.simpleName}")
            }
        }
    }

    /** The sync itself: with the app's core, or one of its own. */
    private fun pull(c: Context, s: Session, stopped: () -> Boolean): Outcome {
        ReminderActions.live?.let {
            it.sync()
            return Outcome.Live
        }
        // The app opening, or a reminder's action waiting for the gate: either goes first.
        val stop = { stopped() || ReminderActions.appWaiting.get() > 0 || ReminderActions.actionWaiting.get() > 0 }
        // The app is opening its core: it syncs itself.
        if (stop()) return Outcome.Skipped
        val kept = ReminderActions.gate.withLock {
            // The app may have opened while this waited.
            ReminderActions.live?.let {
                it.sync()
                return Outcome.Live
            }
            val deadline = System.nanoTime() + BUDGET_MS * 1_000_000
            val steps = try {
                open(c, s, deadline, stop)
            } catch (e: Exception) {
                Log.w(TAG, "the background sync's core didn't open: ${e::class.simpleName}")
                null
            } ?: return failed(stop)
            try {
                if (!steps.sync()) {
                    if (steps.ended) SyncNotice.ran(c)
                    if (steps.refused) SyncNotice.refused(c)
                    // The app lets go of the account at its next start, before anything shows, also offline.
                    if (steps.over) runCatching { DeviceKeys(c).ended(s) }
                    return failed(stop)
                }
                SyncNotice.synced(c)
                if (s.ended) runCatching { DeviceKeys(c).ended(s, false) }
                // The app opening meanwhile uploads after its own sync, and its alarms watch arms.
                if (stop()) return Outcome.Skipped
                // Before the alarms, the widget and the news: they show what came with a key too.
                steps.keys()
                if (stop()) return Outcome.Skipped
                steps.upload()
                // Kept under the gate: the app's core, opened after this one, keeps newer ones.
                val saved = steps.alarms()?.let { AlarmBook.save(c, it) } == true
                // @feature:capture.today-widget
                steps.glance()?.let { if (GlanceBook.save(c, s.userId, it)) TodayWidget.update(c) }
                // Others' news in shared lists, as notifications (the app isn't open).
                steps.notices()?.let { runCatching { ActivityNotices.post(c, it.events) } }
                // @feature:capture.watch
                if (WatchLink.inUse(c)) steps.watch()?.let { runCatching { WatchLink.publish(c, it) } }
                if (steps.died && !saved) return failed(stop)
                // Last: it asks the server once more. The run is as good as done: the alarms are set
                // first, and however this ends, it doesn't change how the run did.
                // @feature:share.invitation-notices
                if (!stop()) {
                    if (saved) arm(c)
                    try {
                        steps.invitations()?.let { InvitationNotices.tell(c, it, inView = false) }
                    } catch (e: Exception) {
                        Log.w(TAG, "the invitations weren't told: ${e::class.simpleName}")
                    }
                    return Outcome.Synced
                }
                saved
            } finally {
                steps.close()
            }
        }
        // Out of the gate: the app is opening.
        if (kept) arm(c)
        return Outcome.Synced
    }

    /** As the app's alarms watch does, once they're kept. */
    private fun arm(c: Context) {
        Notices.settle(c)
        Notices.arm(c)
    }

    /** Cut short by the app's start or WorkManager: not a failure to retry; else one. */
    private fun failed(stop: () -> Boolean) = if (stop()) Outcome.Skipped else Outcome.Failed

    /** The app's store and a core over it, through [ReminderActions.open]. */
    private fun openCore(c: Context, s: Session, deadline: Long, stop: () -> Boolean): Steps? {
        val notes = ReminderActions.Notes(deadline, stop)
        val d = ReminderActions.open(c, s, notes) ?: return null
        return CoreSteps(d, notes, deadline)
    }

    /** The kernel's words for a request the server refused with a 401 (transport.rs `http_message`), without or with a code. */
    internal fun refusedSession(error: String?) = error != null && (error == "HTTP 401" || error.startsWith("HTTP 401 "))

    /**
     * [refusedSession], and by the server itself (http.rs `unauthenticated`): the session is over. A 401 without
     * its code may be a proxy's or a Wi-Fi's log-in page in front of it: that ends nothing.
     */
    internal fun endedSession(error: String?) = error == "HTTP 401 unauthenticated"

    /** The same for an unlock's failure, which has the server's code (http.rs `unauthenticated`) or, without one, the status. */
    internal fun refusedUnlock(code: String?) = code == "unauthenticated" || code == "http_401"

    /** The result in a note that says taking keys ended (the core's sharing `done` effect), else null. */
    internal fun keysResult(note: Any): JSONObject? =
        (note as? JSONObject)?.takeIf { it.optJSONObject("call")?.optString("call") == TAKE_KEYS }?.optJSONObject("result")

    /** The result in a note that says the server was asked what's shared with this user (the core's sharing `done` effect), else null. */
    internal fun sharesResult(note: Any): JSONObject? =
        (note as? JSONObject)?.takeIf { it.optJSONObject("call")?.optString("call") == RECEIVE_SHARES }?.optJSONObject("result")

    internal class CoreSteps(private val d: Driver, private val notes: ReminderActions.Notes, private val deadline: Long) : Steps {
        override var ended = false
            private set
        override var refused = false
            private set
        override var over = false
            private set
        override val died get() = d.dead

        override fun sync(): Boolean {
            d.send { com.ensydo.nativeapp.AppViewModel.event("sync", "sync").put("now", System.currentTimeMillis()) }
            val end = notes.await(SYNC_MS) { n -> n.takeIf { it == SyncNote.Synced || it is SyncNote.Failed && it.call == "sync" } }
            ended = end is SyncNote.Failed
            refused = refusedSession((end as? SyncNote.Failed)?.error)
            over = endedSession((end as? SyncNote.Failed)?.error)
            if (end != SyncNote.Synced) Log.w(TAG, "the background sync didn't end well: ${(end as? SyncNote.Failed)?.error ?: "timeout"}")
            return end == SyncNote.Synced
        }

        override fun keys() {
            d.send { com.ensydo.nativeapp.AppViewModel.event("sharing", "takeKeys").put("now", System.currentTimeMillis()) }
            val end = notes.await(KEYS_MS) { keysResult(it) }
            // (The code only: never what a list holds.)
            if (end?.optString("outcome") != KEYS_TAKEN) Log.w(TAG, "the lists' new keys weren't taken: ${end?.optString("code") ?: "timeout"}")
        }

        override fun upload() {
            d.send { com.ensydo.nativeapp.AppViewModel.event("reminder", "upload").put("now", System.currentTimeMillis()) }
            val end = notes.await(UPLOAD_MS) { n -> n.takeIf { it is SyncNote.Ended && it.call == UPLOADED || it is SyncNote.Failed && it.call == UPLOADED } }
            // Not sent: the next sync's upload sends it (the core sends only a changed schedule).
            if (end !is SyncNote.Ended) Log.w(TAG, "the reminders' schedule wasn't sent: ${(end as? SyncNote.Failed)?.error ?: "timeout"}")
        }

        override fun alarms(): String? = ReminderActions.alarms(d, deadline, notes.stop)

        override fun glance(): String? = ReminderActions.glance(d, deadline, notes.stop)

        // @feature:updates.shared-notices
        override fun notices(): NoticesModel? {
            d.send { com.ensydo.nativeapp.AppViewModel.event("screens", "show").put("key", JSONObject(NoticesModel.KEY)) }
            val until = minOf(System.nanoTime() + NOTICES_MS * 1_000_000, deadline)
            while (System.nanoTime() < until) {
                if (notes.stop() || d.dead) return null
                val model = d.screen(NoticesModel.KEY)?.let { NoticesModel.parse(JSONObject(it)) }
                if (model != null) {
                    if (model.events.isNotEmpty()) {
                        val keys = JSONArray(model.events.map { it.key })
                        d.send { com.ensydo.nativeapp.AppViewModel.event("screens", "noticesTold").put("keys", keys) }
                    }
                    return model
                }
                Thread.sleep(20L)
            }
            Log.w(TAG, "the notices weren't worked out in time")
            return null
        }

        // The screen shown, the core asks by itself, as in the open app.
        // @feature:share.invitation-notices
        override fun invitations(): Set<String>? {
            d.send { com.ensydo.nativeapp.AppViewModel.event("screens", "show").put("key", JSONObject(InvitationsModel.KEY)) }
            val end = notes.await(INVITATIONS_MS) { sharesResult(it) }
            if (end?.optString("outcome") != SHARES_RECEIVED) {
                Log.w(TAG, "the invitations weren't received: ${end?.optString("code") ?: "timeout"}")
                return null
            }
            // The groups' couldn't be asked for: what waits isn't known as a whole.
            if (end.isNull("groups")) return null
            return d.screen(InvitationsModel.KEY)?.let { InvitationsModel.waiting(JSONObject(it)) }
        }

        override fun watch(): WatchModel? = ReminderActions.watchModel(d, deadline, notes.stop)

        // The store closed before the gate lets go: the app opens it next.
        override fun close() {
            if (!d.closeAndWait(ReminderActions.closing)) Log.w(TAG, "the background sync's store didn't close in time")
        }
    }

    /** How long the notices may take to be worked out. */
    private const val NOTICES_MS = 5_000L

    /** How long asking for the invitations may take. */
    private const val INVITATIONS_MS = 10_000L

    /** The core's `call` asking for them ends with (`Call::ReceiveShares`), and its `outcome` when it went well (`Outcome::Received`). */
    private const val RECEIVE_SHARES = "receiveShares"
    private const val SHARES_RECEIVED = "received"

    /** The core's `call` taking keys ends with (`Call::TakeKeys`), and its `outcome` when it went well (`Outcome::KeysTaken`). */
    private const val TAKE_KEYS = "takeKeys"
    private const val KEYS_TAKEN = "keysTaken"

    /** The core's `call` an upload ends with (`Call::RemindersUploaded`). */
    private const val UPLOADED = "remindersUploaded"
}

/**
 * The periodic job ([BackgroundSync]): unique ([schedule] keeps the one there), every 15 minutes
 * (Android's shortest), only with a network, retried with an exponential backoff when it couldn't
 * sync. A wake's run ([NOW]) isn't retried: the periodic job is, and a retried one would hold up
 * every wake queued behind it for as long as its backoff.
 */
class SyncWork(c: Context, params: WorkerParameters) : Worker(c, params) {
    override fun doWork(): Result {
        val at = System.currentTimeMillis()
        val out = BackgroundSync.run(applicationContext) { isStopped }
        SyncNotice.ranInBackground(applicationContext, at, out)
        // The outcome only (the smoke run reads it): which run, how it ended, and whether WorkManager
        // stopped it on the way: that one doesn't count for it, it starts the job again by itself.
        Log.i(TAG, "run ${if (NOW in tags) "now" else "periodic"}: $out${if (isStopped) ", stopped" else ""}")
        return when (out) {
            BackgroundSync.Outcome.Failed -> if (NOW in tags) Result.success() else Result.retry()
            else -> Result.success()
        }
    }

    companion object {
        private const val TAG = "EnsydoSync"
        const val NAME = "background-sync"

        /** The one-off run a wake starts ([BackgroundSync.runSoon]). */
        const val NOW = "background-sync-now"

        /** The first retry's wait; it doubles from there (WorkManager caps it at 5 hours). */
        const val BACKOFF_S = 60L

        /** Sets the job; the one there stays as it is (its timing too), across restarts. Off the main thread. */
        fun schedule(c: Context) {
            set(c, ExistingPeriodicWorkPolicy.KEEP)
            SyncNotice.watch(c)
        }

        /** The job set anew, in place of one that seems stuck ([SyncNotice.check]): it runs as soon as there's a network. */
        fun renew(c: Context) = set(c, ExistingPeriodicWorkPolicy.CANCEL_AND_REENQUEUE)

        private fun set(c: Context, there: ExistingPeriodicWorkPolicy) {
            try {
                WorkManager.getInstance(c).enqueueUniquePeriodicWork(NAME, there, request())
            } catch (e: Exception) {
                Log.w(TAG, "the background sync couldn't be set: ${e::class.simpleName}")
            }
        }

        /** The job's request: no wake-up without a network, a failed run tried again later and later. */
        internal fun request() = PeriodicWorkRequestBuilder<SyncWork>(15, TimeUnit.MINUTES)
            .setConstraints(Constraints.Builder().setRequiredNetworkType(NetworkType.CONNECTED).build())
            .setBackoffCriteria(BackoffPolicy.EXPONENTIAL, BACKOFF_S, TimeUnit.SECONDS)
            .build()

        /**
         * Whether the job is wanted for the app in [phase] with [session]: an account's (a server
         * to sync with); null while the start hasn't read it yet.
         */
        fun wanted(phase: Phase, session: Session?): Boolean? = when (phase) {
            Phase.Starting -> null
            Phase.SignedOut -> false
            Phase.Ready -> session != null && !session.local
        }

        /** Sets the job ([schedule]) when [wanted], else takes it away ([cancel]). Off the main thread. */
        fun follow(c: Context, wanted: Boolean) = if (wanted) schedule(c) else cancel(c)

        /**
         * Keeps the job as the app's [states] want it ([wanted]; [on]: the switch), until cancelled:
         * set or taken away only when an account is signed in or out (not every state change), so
         * a local profile that moved into an account (Start syncing, a1jkqT0O) gets it once the
         * account is signed in. Nothing while the start reads. [io]: where the job is set.
         */
        suspend fun follow(c: Context, on: Boolean, states: Flow<UiState>, io: CoroutineContext = Dispatchers.IO) {
            states.map { wanted(it.phase, it.session) }.distinctUntilChanged().collect { account ->
                if (account != null) withContext(io) { follow(c, on && account) }
            }
        }

        /** Takes the job away (the switch off, signed out, a local profile). Off the main thread. */
        fun cancel(c: Context) {
            SyncNotice.stop(c)
            try {
                WorkManager.getInstance(c).cancelUniqueWork(NAME)
                WorkManager.getInstance(c).cancelUniqueWork(NOW)
            } catch (e: Exception) {
                Log.w(TAG, "the background sync couldn't be taken away: ${e::class.simpleName}")
            }
        }
    }
}
