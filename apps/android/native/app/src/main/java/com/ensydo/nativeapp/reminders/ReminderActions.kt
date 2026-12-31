package com.ensydo.nativeapp.reminders

import android.content.Context
import android.util.Log
import com.ensydo.app.TodayWidget
import com.ensydo.nativeapp.AppViewModel
import com.ensydo.nativeapp.R
import com.ensydo.nativeapp.backup.BackupFolder
import com.ensydo.nativeapp.backup.BackupWork
import com.ensydo.nativeapp.capture.QuickAddNotice
import com.ensydo.nativeapp.capture.QuickAdds
import com.ensydo.nativeapp.capture.TodayCount
import com.ensydo.nativeapp.core.AccountNote
import com.ensydo.nativeapp.core.BrowseModel
import com.ensydo.nativeapp.core.ClosingStores
import com.ensydo.nativeapp.core.StoreClosed
import com.ensydo.nativeapp.core.CoreLibrary
import com.ensydo.nativeapp.core.Aside
import com.ensydo.nativeapp.core.CoreDied
import com.ensydo.nativeapp.core.DeviceKeys
import com.ensydo.nativeapp.core.Driver
import com.ensydo.nativeapp.core.DriverListener
import com.ensydo.nativeapp.core.FilesNote
import com.ensydo.nativeapp.core.Http
import com.ensydo.nativeapp.core.LocalMoves
import com.ensydo.nativeapp.core.OffMain
import com.ensydo.nativeapp.core.Session
import com.ensydo.nativeapp.core.SyncNote
import com.ensydo.nativeapp.core.Transfers
import com.ensydo.nativeapp.core.rust
import com.ensydo.nativeapp.feedback.Crashes
import com.ensydo.nativeapp.ui.DevStore
import com.ensydo.nativeapp.ui.DevSwitches
import com.ensydo.nativeapp.watch.WatchLink
import com.ensydo.nativeapp.watch.WatchModel
import com.ensydo.nativeapp.watch.WatchView
import com.ensydo.nativeapp.widget.GlanceBook
import com.ensydo.nativeapp.widget.GlanceChoices
import com.ensydo.nativeapp.widget.GlanceModel
import com.ensydo.nativeapp.widget.ListGlance
import com.ensydo.nativeapp.widget.WidgetPlaces
import java.io.File
import java.util.concurrent.LinkedBlockingQueue
import java.util.concurrent.TimeUnit
import java.util.concurrent.atomic.AtomicBoolean
import java.util.concurrent.locks.ReentrantLock
import kotlin.concurrent.withLock
import org.json.JSONArray
import org.json.JSONObject
import uniffi.ensydo_core_uniffi.Core
import uniffi.ensydo_core_uniffi.SqliteStore

/**
 * A reminder's Done, Snooze or Seen, written by the core (its `reminder` feature) without the
 * app on screen (9XB7nBy1). The tap is kept on disk first ([PendingActions]) and the alarm armed
 * again from the alarms kept (less the occurrence just done), so a process killed seconds after
 * the tap (x9r0Vqk6) loses neither the Done nor the next reminder; a background job
 * ([ReminderWork]) writes what a killed run left. With the app's core open, it goes there
 * ([live]), and the app's watch of the alarms arms again. Otherwise a core of its own opens the
 * store as a cold start does (the session and the storage key from the Keystore, the master key
 * from its device copy: offline too), writes, keeps the alarms it then works out, pushes if it
 * can within a few seconds (else the next sync does), and closes. One at a time, and never beside
 * the app's core: the app's start waits for [gate].
 */
object ReminderActions {
    private const val TAG = "EnsydoAlarms"

    /** A step's longest wait. */
    private const val STEP_MS = 4_000L

    /** How long a push may take before it's left to the next sync. */
    private const val PUSH_MS = 3_000L

    /**
     * All of it, opening to closing: a broadcast's receiver has about 10 s ([android.content.BroadcastReceiver.goAsync]),
     * so every step's wait ends by then, whatever is left.
     */
    private const val BUDGET_MS = 9_000L

    /** After the move ([moved]): how long a try takes at most, a step of it, how often it's tried, and the wait between. */
    private const val MOVED_MS = 90_000L
    private const val MOVED_STEP_MS = 40_000L
    private const val MOVED_TRIES = 3
    private const val MOVED_PAUSE_MS = 1_000L

    /** Held while a core of its own is open; the app takes it before it opens its own. */
    val gate = ReentrantLock()

    /**
     * The app's cores that are closing (its log-out, a lock): one opened under [gate] waits for
     * them first ([ClosingStores.await]), as [gate] itself is let go only once a store is closed.
     */
    val closing = ClosingStores()

    /**
     * The app lets its core go (log-out, a lock, a view model cleared): its [store] goes on
     * [closing] before [live] is cleared, so a reminder's button that then finds no live core
     * waits for that store to close before it opens its own. [mine]: only that live one is
     * cleared (null: whichever).
     */
    fun appLetsGo(store: StoreClosed?, mine: Live? = null, closing: ClosingStores = this.closing) {
        store?.let(closing::add)
        if (mine == null || live === mine) live = null
    }

    /**
     * Raised while the app waits for [gate] to open its core: a background sync holding it
     * ([BackgroundSync]) ends early, so the app's start never waits for a pull.
     */
    val appWaiting = java.util.concurrent.atomic.AtomicInteger()

    /**
     * Raised while a reminder's action waits for [gate]: a background sync holding it ends early
     * too, so a notification's Done isn't kept waiting behind a pull past its receiver's time.
     */
    val actionWaiting = java.util.concurrent.atomic.AtomicInteger()

    /** How long a notification's action waits for [gate] before it leaves the write to [ReminderWork] (it's on disk). */
    private const val GATE_WAIT_MS = 3_000L

    /** The app's core, while it's open: an action goes there. */
    interface Live {
        /**
         * Sends a `reminder` event (once the core unlocked, the app sends it on); the app calls
         * [liveEnded] as each of its core's `reminder` calls ends.
         */
        fun reminder(event: JSONObject)

        /** Syncs now, as Sync now does (the background sync's run while the app's core is open: [BackgroundSync]). */
        fun sync() = Unit

        /** The app is on screen: its event stream brings other devices' changes (a wake needs no run). */
        fun shown(): Boolean = false

        /**
         * Adds a task titled [title] to the Inbox (the quick-add notification) once the core is
         * unlocked, by [until] ([System.nanoTime]): true once written, false when it wasn't and
         * won't be, null when it was sent and its end didn't come in time ([com.ensydo.nativeapp.quickAdd]).
         */
        fun add(title: String, until: Long): Boolean? = false

        /**
         * Writes a task typed over other apps ([QuickAdds]) for account [user]: [event] is the
         * core's `add` `quick` with the task's [id]. The app calls [quickEnded] as it ends.
         */
        fun quick(id: String, user: String, event: JSONObject) = Unit

        /** Sends an event that isn't a reminder's (a notification of others' news swiped away) once the core is unlocked. */
        fun send(event: JSONObject) = Unit

        /** Hands the watch its view now, and after every change from here on ([WatchLink]). */
        fun watch() = Unit

        /** The backup folder's daily backup, if it's due, by [until] ([System.nanoTime]): true once one was written ([com.ensydo.nativeapp.backup.BackupWork]). */
        fun backup(until: Long): Boolean = false
    }

    @Volatile
    var live: Live? = null

    /** Runs [event] (`{"feature":"reminder",…}`); off the main thread, blocking until it's written. */
    fun run(c: Context, event: JSONObject) {
        OffMain.check("ReminderActions.run")
        // The receiver's time, from the tap on.
        val deadline = System.nanoTime() + BUDGET_MS * 1_000_000
        // On disk before anything else, then the next alarm from what's kept, then the job that
        // writes it should this process die before it's written.
        val entry = try {
            PendingActions.add(c, event)
        } catch (e: Exception) {
            Log.w(TAG, "a reminder's action couldn't be kept: ${e::class.simpleName}")
            null
        }
        Notices.arm(c)
        if (entry == null) {
            // Not kept (the disk failed): written at once all the same, as before there was a queue.
            val l = live
            if (l != null) {
                l.reminder(event)
            } else {
                actionWaiting.incrementAndGet()
                gate.withLock {
                    actionWaiting.decrementAndGet()
                    runCatching { alone(c, listOf(null to event), deadline) }
                }
                Notices.arm(c)
            }
            return
        }
        // A Done's row in the widget goes at once.
        TodayWidget.update(c)
        ReminderWork.later(c)
        write(c, deadline)
    }

    /** [write] within a receiver's time. */
    fun writeWaiting(c: Context) = write(c, System.nanoTime() + BUDGET_MS * 1_000_000)

    /**
     * Writes what's waiting ([PendingActions], [QuickAdds]): to the app's core when it's open, else with a core
     * of its own. True when nothing is left to try again later. With a [deadline] (a
     * notification's receiver, [System.nanoTime]) it waits for [gate] only [GATE_WAIT_MS] and
     * leaves the rest to [ReminderWork]; without, it waits as long as the gate is held. Either
     * way a background sync holding the gate ends early ([actionWaiting]).
     */
    fun write(c: Context, deadline: Long? = null): Boolean {
        OffMain.check("ReminderActions.write")
        if (toLive(c)) return true
        actionWaiting.incrementAndGet()
        val locked = try {
            if (deadline == null) {
                gate.lock()
                true
            } else {
                gate.tryLock(minOf(GATE_WAIT_MS * 1_000_000, deadline - System.nanoTime()), TimeUnit.NANOSECONDS)
            }
        } finally {
            actionWaiting.decrementAndGet()
        }
        if (!locked) {
            // Kept on disk: the job writes it.
            Log.w(TAG, "a reminder's action waits for the job: the store is busy")
            return false
        }
        val wrote = try {
            when {
                // The app may have opened while this waited.
                toLive(c) -> return true
                // Another run may have written them meanwhile.
                PendingActions.all(c).isEmpty() && QuickAdds.waiting(c).isEmpty() -> return true
                else -> try {
                    alone(c, PendingActions.all(c).map { it.qid to it.event }, deadline ?: (System.nanoTime() + BUDGET_MS * 1_000_000))
                } catch (e: Exception) {
                    Log.w(TAG, "a reminder's action failed: ${e::class.simpleName}")
                    false
                }
            }
        } finally {
            gate.unlock()
        }
        Notices.arm(c)
        // As it's kept now; a Done given up on brings its row back.
        TodayWidget.update(c)
        return wrote && PendingActions.all(c).isEmpty() && !QuickAdds.any(c)
    }

    /**
     * A task typed into the quick-add notification (capture.quick-add-notification), for the Inbox
     * as the core's `add` reads its title: to the app's core when it's open, else written with a
     * core of its own, its alarms kept and pushed as a reminder's action is. Off the main thread,
     * within a receiver's time. Told as it is (YAFjltcK): true once the core wrote it; false when
     * it wasn't written and won't be (signed out, the store busy, not unlocked in time, the add
     * failed), so typing it again adds it once; null when it was sent and its end didn't come (it
     * may be written: not told as failed). Nothing is kept in memory for later.
     */
    fun add(c: Context, title: String): Boolean? {
        OffMain.check("ReminderActions.add")
        val deadline = System.nanoTime() + BUDGET_MS * 1_000_000
        live?.let { return it.add(title, deadline) }
        actionWaiting.incrementAndGet()
        val locked = try {
            gate.tryLock(GATE_WAIT_MS, TimeUnit.MILLISECONDS)
        } finally {
            actionWaiting.decrementAndGet()
        }
        if (!locked) return false
        val wrote = try {
            // The app may have opened while this waited.
            live?.let { return it.add(title, deadline) }
            val session = DeviceKeys(c).session() ?: return false
            val notes = Notes(deadline)
            val d = open(c, session, notes) ?: return false
            val ended = { n: Any -> n.takeIf { it is SyncNote.Added || it is SyncNote.Failed && it.call == "add" } }
            var done: Any? = null
            try {
                val at = System.currentTimeMillis()
                d.send { addEvent(title, at) }
                // Its end, however long the write takes within the receiver's time.
                done = notes.await(BUDGET_MS, match = ended)
                if (done is SyncNote.Added) {
                    runCatching {
                        keep(c, d, session, notes)
                        // @feature:capture.quick-add-notification
                        todayCount(d, deadline)?.let { QuickAddNotice.counted(c, it) }
                        watchView(c, d, deadline)
                        if (!session.local) {
                            push(d, notes)
                        }
                    }
                }
            } finally {
                d.closeAndWait(closing)
            }
            // A slow write's end may come while the store closes.
            if (done == null) done = generateSequence { notes.queue.poll() }.firstNotNullOfOrNull(ended)
            when (done) {
                is SyncNote.Added -> true
                is SyncNote.Failed -> false.also { Log.w(TAG, "a quick add wasn't written: ${done.error}") }
                else -> null.also { Log.w(TAG, "a quick add's end didn't come") }
            }
        } finally {
            gate.unlock()
        }
        if (wrote != false) {
            Notices.arm(c)
            TodayWidget.update(c)
        }
        return wrote
    }

    /**
     * Others' news swiped away ([ActivityNotices]): [event] (`updates.seen`) to the app's core when
     * it's open, else written with a core of its own and pushed, within a receiver's time. Not
     * kept for later: a swipe that isn't written in time leaves the news unseen elsewhere.
     */
    // @feature:updates.shared-notices
    fun seen(c: Context, event: JSONObject) {
        OffMain.check("ReminderActions.seen")
        val deadline = System.nanoTime() + BUDGET_MS * 1_000_000
        live?.let { return it.send(event) }
        actionWaiting.incrementAndGet()
        val locked = try {
            gate.tryLock(GATE_WAIT_MS, TimeUnit.MILLISECONDS)
        } finally {
            actionWaiting.decrementAndGet()
        }
        if (!locked) return
        try {
            // The app may have opened while this waited.
            live?.let { return it.send(event) }
            val session = DeviceKeys(c).session() ?: return
            val notes = Notes(deadline)
            val d = open(c, session, notes) ?: return
            try {
                d.send { event }
                val done = notes.await(STEP_MS) { n -> n.takeIf { (it is SyncNote.Ended && it.call == "batch") || (it is SyncNote.Failed && it.call == "batch") } }
                if (done !is SyncNote.Ended) {
                    Log.w(TAG, "a swiped notice wasn't marked seen: ${(done as? SyncNote.Failed)?.error ?: "timeout"}")
                } else if (!session.local) {
                    push(d, notes)
                }
            } finally {
                d.closeAndWait(closing)
            }
        } finally {
            gate.unlock()
        }
    }

    /** The core's `add` of [title] for the Inbox, as the app's add sends it from elsewhere. */
    fun addEvent(title: String, at: Long): JSONObject {
        val input = JSONObject().put("text", title.trim()).put("ignored", JSONArray()).put("now", at).put("note", false)
        return AppViewModel.event("add", "add").put("input", input).put("from", JSONObject().put("from", "other")).put("notebooks", JSONArray())
    }

    /** Sent to the app's core but not written yet, oldest first: its `reminder` calls end in that order. */
    private val sent = ArrayDeque<String>()

    /** The [QuickAdds] the app's core has and hasn't ended yet, by their tasks' ids; under [sent]'s lock. */
    private val quickSent = HashSet<String>()

    /** Those of [quickSent] the core has begun with: only they can be what it dies of. Under [sent]'s lock. */
    private val quickBegun = HashSet<String>()

    /** The context [sent]'s entries are kept in. */
    @Volatile
    private var sentIn: Context? = null

    /** Hands what's waiting and not sent yet to the app's core; false when it isn't open. */
    private fun toLive(c: Context): Boolean {
        val l = live ?: return false
        val fresh = synchronized(sent) {
            sentIn = c.applicationContext
            PendingActions.all(c).filter { it.qid !in sent }.onEach { sent.addLast(it.qid) }
        }
        for (e in fresh) {
            PendingActions.tried(c, e.qid)
            l.reminder(e.event)
        }
        // Opened before the lock, which the main thread takes too.
        val adds = QuickAdds.waiting(c)
        // (Closed meanwhile: not marked as on their way after [liveClosed], or none would send them again.)
        val go = synchronized(sent) { if (live === l) adds.filter { quickSent.add(it.id) } else null } ?: return false
        for (a in go) l.quick(a.id, a.user, a.sent())
        return true
    }

    /**
     * One of the app's core's `reminder` calls ended ([written]: without an error): the oldest one
     * sent from here goes ([PendingActions]); a failed one stays for the job to try again, or was
     * tried too often, and its row is back in the widget. Any thread; the disk work is off the caller's. A Done from the app's own Reminders page ends
     * the same way and may take the place of one sent from here: that one is already queued in
     * the core behind it, so at worst it's dropped from disk a moment early.
     */
    fun liveEnded(written: Boolean) {
        val (qid, c) = synchronized(sent) { (sent.removeFirstOrNull() ?: return) to sentIn }
        if (c == null) return
        disk.execute { runCatching { if (written) written(c, qid) else TodayWidget.update(c) } }
    }

    /**
     * A core wrote [qid]: a Done's row leaves the widget's kept tasks first, as the tap no longer
     * hides it once it's off the disk; a kill after that doesn't write it twice.
     */
    private fun written(c: Context, qid: String) {
        val e = PendingActions.all(c).firstOrNull { it.qid == qid }?.event
        // @feature:capture.today-widget
        if (e?.optString("event") == "done") GlanceBook.done(c, e.optString("id"), e.optString("occ"))
        PendingActions.remove(c, qid)
    }

    /** The app's core is done with quick add [id]: [written], it goes from the disk; else it's sent again with the next [write]. Any thread. */
    fun quickEnded(id: String, written: Boolean) {
        val c = synchronized(sent) {
            quickSent.remove(id)
            quickBegun.remove(id)
            sentIn
        }
        if (written && c != null) disk.execute { runCatching { QuickAdds.remove(c, id) } }
    }

    /** The app's core begins with quick add [id]; on its thread. */
    fun quickReached(id: String) {
        synchronized(sent) { if (id in quickSent) quickBegun.add(id) }
    }

    /**
     * The app's core died of a bug, and the app is about to end ([CoreDied]): the quick adds it
     * had begun with are counted first ([QuickAdds.died]), on disk before this returns. (A reminder's action
     * was when it was sent: [PendingActions.tried].) Off the main thread.
     */
    fun liveDied() {
        val (c, ids) = synchronized(sent) { sentIn to quickBegun.toList() }
        if (c != null && ids.isNotEmpty()) runCatching { QuickAdds.died(c, ids) }
    }

    /** The app's core closed: what it didn't write stays on disk, for the next run or the job. */
    fun liveClosed() {
        synchronized(sent) {
            sent.clear()
            quickSent.clear()
            quickBegun.clear()
        }
    }

    private val disk = java.util.concurrent.Executors.newSingleThreadExecutor { Thread(it, "ensydo-actions").apply { isDaemon = true } }

    /** What the core said, as the steps wait for it; a wait ends early once [stop] says so. */
    internal class Notes(val deadline: Long, val stop: () -> Boolean = { false }, val stepMs: Long = STEP_MS) : DriverListener {
        val queue = LinkedBlockingQueue<Any>()

        /** The core died of a bug: nothing more comes. Apart from [stop], which isn't a failure. */
        @Volatile
        var died = false
            private set

        /** Notes the bug a core died of, or met ([Crashes.note]). */
        @Volatile
        var bug: (CoreDied) -> Unit = {}

        override fun onDied(died: CoreDied) {
            bug(died)
            this.died = true
        }

        override fun onFault(fault: CoreDied) = bug(fault)

        override fun onSync(note: SyncNote) {
            queue.add(note)
        }

        override fun onAccount(note: AccountNote) {
            queue.add(note)
        }

        override fun onBrowse(browse: BrowseModel) = Unit

        override fun onScreens(changed: JSONArray) {
            queue.add(changed)
        }

        override fun onFiles(note: FilesNote) {
            queue.add(note)
        }

        /** A sharing flow's end, as the core words it. */
        override fun onSharing(done: String) {
            queue.add(JSONObject(done))
        }

        /** The first note [match] takes within [ms] and the deadline and before the core [died], else null (the notes before it are dropped). */
        fun <T> await(ms: Long, stop: () -> Boolean = this.stop, match: (Any) -> T?): T? {
            val until = minOf(System.nanoTime() + ms * 1_000_000, deadline)
            while (true) {
                val left = until - System.nanoTime()
                if (left <= 0 || stop()) return null
                // (Read first: all it said is in the queue once it died.)
                val over = died
                val note = queue.poll(minOf(left, SLICE_NS), TimeUnit.NANOSECONDS) ?: if (over) return null else continue
                match(note)?.let { return it }
            }
        }
    }

    /**
     * The Capacitor app's data is here (movein/): its reminders worked out and armed, with the app
     * closed. In a job, so with a job's time: a first opening of years of tasks on a slow phone
     * takes longer than a receiver has, and until the alarms are kept no reminder rings. The app
     * opening ends it early (and arms them itself).
     */
    fun moved(c: Context) {
        OffMain.check("ReminderActions.moved")
        val stop = { appWaiting.get() > 0 || actionWaiting.get() > 0 }
        for (tried in 1..MOVED_TRIES) {
            var kept = false
            gate.withLock {
                if (live != null) return
                try {
                    // With what was tapped or typed under the old app and not applied (PendingActions, QuickAdds).
                    val notes = Notes(System.nanoTime() + MOVED_MS * 1_000_000, stop, MOVED_STEP_MS)
                    alone(c, PendingActions.all(c).map { it.qid to it.event }, notes) { kept = true }
                } catch (e: Exception) {
                    Log.w(TAG, "the moved reminders weren't worked out: ${e::class.simpleName}")
                }
            }
            if (kept || appWaiting.get() > 0 || DeviceKeys(c).session() == null) break
            Thread.sleep(MOVED_PAUSE_MS)
        }
        Notices.arm(c)
        // A widget placed under the old app has its tasks again, without the app being opened.
        TodayWidget.update(c)
        goOn(c)
        // What that didn't get to.
        if (PendingActions.all(c).isNotEmpty() || QuickAdds.any(c)) ReminderWork.later(c)
    }

    /** What the app's start sets, for someone who doesn't open it that day: the sync and the backup in the background, and the quick-add notification. */
    private fun goOn(c: Context) {
        QuickAddNotice.dropOldChannels(c)
        val session = DeviceKeys(c).session() ?: return
        // @feature:reminders.push-choice
        SyncWork.follow(c, !session.local && DevStore.onNow(c, DevSwitches.BackgroundSync))
        // @feature:backup.auto-folder
        if (BackupFolder.folder(c, session.userId) != null) BackupWork.schedule(c)
        // @feature:capture.quick-add-notification
        QuickAddNotice.refresh(c)
    }

    /**
     * Pushes what [d] just wrote, for [PUSH_MS] at most; the app opening or another action waiting
     * for [gate] ends the wait (a push cut short goes with the next sync).
     */
    private fun push(d: Driver, notes: Notes) {
        val stop = { appWaiting.get() > 0 || actionWaiting.get() > 0 }
        if (stop()) return
        d.send { AppViewModel.event("sync", "sync").put("now", System.currentTimeMillis()) }
        notes.await(PUSH_MS, stop) { n -> n.takeIf { it == SyncNote.Synced || it is SyncNote.Failed && it.call == "sync" } }
    }

    /**
     * Writes [events] in order, then the [QuickAdds], with a core of its own, each dropped from what's waiting
     * ([PendingActions], by its qid; null: not kept) once written; false when it couldn't write
     * them all (signed out, not unlocked, no engine, a failure or the time up): the rest waits.
     */
    private fun alone(c: Context, events: List<Pair<String?, JSONObject>>, deadline: Long): Boolean = alone(c, events, Notes(deadline))

    /** [kept] is told once the alarms are kept. */
    private fun alone(c: Context, events: List<Pair<String?, JSONObject>>, notes: Notes, kept: () -> Unit = {}): Boolean {
        val deadline = notes.deadline
        // Signed out: nothing to write to.
        val session = DeviceKeys(c).session() ?: return false
        val d = open(c, session, notes) ?: return false
        try {
            var all = true
            for ((qid, event) in events) {
                qid?.let { PendingActions.tried(c, it) }
                d.send { event }
                when (val done = notes.await(notes.stepMs) { n -> n.takeIf { it is SyncNote.Ended && it.call == "reminder" || it is SyncNote.Failed && it.call == "reminder" } }) {
                    // Off the disk the moment it's written: a kill after this doesn't write it twice.
                    is SyncNote.Ended -> qid?.let { written(c, it) }
                    else -> {
                        // (A core that died on it did try.)
                        if (done == null && !notes.died && notes.stop()) qid?.let { PendingActions.untried(c, it) }
                        Log.w(TAG, "a reminder's action wasn't written: ${(done as? SyncNote.Failed)?.error ?: "timeout"}")
                        all = false
                        break
                    }
                }
            }
            val added = quickAdds(c, d, session, notes)
            if (QuickAdds.any(c)) all = false
            // The alarms as they are after the write (the screens follow it before the next note).
            if (keep(c, d, session, notes)) kept()
            // @feature:capture.quick-add-notification
            if (added) todayCount(d, deadline)?.let { QuickAddNotice.counted(c, it) }
            watchView(c, d, deadline)
            // Just this device: nothing to push.
            if (session.local) return all
            push(d, notes)
            return all
        } finally {
            // Closed before the gate lets go: never two cores over the store.
            d.closeAndWait(closing)
        }
    }

    /**
     * Writes the [QuickAdds] of [session]'s account with [d], each off the disk once it's written;
     * whether any was. One that fails doesn't hold up the next, and stays.
     */
    // @feature:capture.quick-add-over-apps
    private fun quickAdds(c: Context, d: Driver, session: Session, notes: Notes): Boolean {
        var any = false
        for (a in QuickAdds.waiting(c)) {
            if (a.user != session.userId) continue
            // The rest waits for a new core: they aren't what it died of.
            if (notes.died) break
            // (Whether this core had it: one that died before isn't its death.)
            val begun = AtomicBoolean()
            d.send { a.sent().also { begun.set(true) } }
            val done = notes.await(STEP_MS) { n -> n.takeIf { it is SyncNote.Added && it.id == a.id || it is SyncNote.Failed && it.call == "add" } }
            if (done is SyncNote.Added) {
                QuickAdds.remove(c, a.id)
                any = true
            } else {
                Log.w(TAG, "a quick add wasn't written: ${(done as? SyncNote.Failed)?.error ?: "timeout"}")
                if (done == null && notes.died && begun.get()) QuickAdds.died(c, listOf(a.id))
            }
        }
        return any
    }

    /**
     * A core of its own over the app's store, as a cold start opens it (the session and the
     * storage key from the Keystore, the master key from its device copy: offline too), unlocked,
     * its engine open and its alarms screen shown; null (and closed) when it didn't unlock or the
     * engine didn't open. Under [gate]; the caller closes it. [files]: with the attachments' streams (a backup's).
     */
    internal fun open(c: Context, session: Session, notes: Notes, files: Boolean = false): Driver? {
        val keys = DeviceKeys(c)
        // A local profile while a Start syncing's move is kept: its store may be the one the move
        // cleared (the session not gone yet: a kill, or this run beside the app's leave), whose
        // tasks are only in the move. Not opened (the action stays on disk) until the move is
        // over, unless it's this profile's own, back in its store already.
        if (session.local && !ownStore(keys, session)) {
            Log.w(TAG, "a core of its own: not over a profile whose tasks are kept aside")
            return null
        }
        val db = File(c.noBackupFilesDir, AppViewModel.DB)
        // The app's store, if it's still closing: never two cores over it. Waited for only until
        // [notes]' deadline (a receiver's ~10 s, never an ANR; a job's budget): then nothing
        // opens, the action stays on disk for ReminderWork and a background sync for its next run.
        if (!closing.await(notes.deadline)) {
            Log.w(TAG, "store-close-wait: a store still closing, tried again later")
            return null
        }
        // Only the app's own start brings a store back or puts one aside (Aside): the action stays on disk.
        val key = if (Aside.busy(c)) null else keys.keptKey()
        if (key == null) {
            Log.w(TAG, "a core of its own: the store's key isn't here")
            return null
        }
        CoreLibrary.load()
        notes.bug = { Crashes.note(c, it) }
        val store = rust { SqliteStore.open(db.absolutePath, key, DeviceKeys.random32()) }
        val http = Http(session.server, session.token)
        val d = Driver(Core.withSeed(DeviceKeys.random32()), store, http, notes, if (files) Transfers.of(c, http) else null)
        val ready = try {
            ready(c, d, session, notes)
        } catch (e: Exception) {
            d.closeAndWait(closing)
            throw e
        }
        if (!ready) d.closeAndWait(closing)
        return d.takeIf { ready }
    }

    /**
     * Whether the store is the local profile [session]'s own for sure: no move kept, or its own
     * move, added back into its store (only what didn't open is kept). One that can't be read
     * counts as not.
     */
    internal fun ownStore(keys: DeviceKeys, session: Session): Boolean {
        val moves = LocalMoves(keys.localMoveFile)
        if (!moves.exists()) return true
        val move = runCatching { moves.read() }.getOrNull() ?: return false
        return move.userId == session.userId && move.added
    }

    /** Starts [d]'s screens with the alarms shown, unlocks it and opens its engine; false when one step didn't end well. */
    internal fun ready(c: Context, d: Driver, session: Session, notes: Notes, stepMs: Long = notes.stepMs): Boolean {
        val at = System.currentTimeMillis()
        d.send { AppViewModel.screensStart(session, at, c.getString(R.string.list_inbox)) }
        d.send { AppViewModel.event("screens", "show").put("key", JSONObject(AlarmsModel.KEY)) }
        // A local profile's: only the key its store holds (`kept`), never a new one. A store with
        // none is one a Start syncing cleared (its tasks kept aside): `not_bound`, and the action
        // waits on disk. Only the app's Get started makes a profile.
        d.send {
            AppViewModel.event("account", if (session.local) "startLocal" else "unlock").put("now", at).put("userId", session.userId)
                .apply { if (session.local) put("kept", true) }
        }
        val unlocked = notes.await(stepMs) { it as? AccountNote }
        if (unlocked !is AccountNote.Unlocked || !unlocked.unlocked) {
            Log.w(TAG, "a core of its own: not unlocked ($unlocked)")
            if (!session.local && BackgroundSync.refusedUnlock((unlocked as? AccountNote.Failed)?.code)) SyncNotice.refused(c)
            return false
        }
        d.send { AppViewModel.event("sync", "open").put("now", at).put("userId", session.userId) }
        if (notes.await(stepMs) { n -> n.takeIf { it is SyncNote.Ended && it.call == "open" || it is SyncNote.Failed && it.call == "open" } } !is SyncNote.Ended) {
            Log.w(TAG, "a core of its own: the engine didn't open")
            return false
        }
        return true
    }

    /** Keeps the core's alarms and the widget's tasks once it has them; whether the alarms are. */
    private fun keep(c: Context, d: Driver, session: Session, notes: Notes): Boolean {
        val kept = alarms(d, notes.deadline, notes.stop, notes.stepMs)?.let { AlarmBook.save(c, it) } == true
        // (The caller arms, with the core closed.)
        if (kept) Notices.settle(c)
        glance(d, notes.deadline, notes.stop)?.let { GlanceBook.save(c, session.userId, it) }
        GlanceBook.saveLists(c, session.userId, lists(c, d, notes.deadline, notes.stop), whole = session.local)
        return kept
    }

    /** The Today widget's tasks as the core has them now; null when they aren't worked out in time, or once [stop] says so. */
    // @feature:capture.today-widget
    internal fun glance(d: Driver, deadline: Long, stop: () -> Boolean = { false }): String? =
        shown(d, mapOf(GlanceModel.KEY to { GlanceModel.parse(it) != null }), deadline, stop)[GlanceModel.KEY]

    /** The list widgets' screens as the core has them now, by their keys, and the lists to [choices] from; without those not worked out in time. */
    // @feature:capture.list-widget
    internal fun lists(c: Context, d: Driver, deadline: Long, stop: () -> Boolean = { false }, choices: Boolean = false): Map<String, String> {
        val keys = LinkedHashMap<String, (JSONObject) -> Boolean>()
        for (p in WidgetPlaces.chosen(c)) keys[p.key] = { ListGlance.parse(it) != null }
        if (choices) keys[GlanceChoices.KEY] = { GlanceChoices.parse(it) != null }
        return shown(d, keys, deadline, stop)
    }

    /** Shows the screens [keys] and waits, within a step and [deadline], for each to be ready. */
    private fun shown(d: Driver, keys: Map<String, (JSONObject) -> Boolean>, deadline: Long, stop: () -> Boolean): Map<String, String> {
        for (k in keys.keys) d.send { AppViewModel.event("screens", "show").put("key", JSONObject(k)) }
        val until = minOf(System.nanoTime() + STEP_MS * 1_000_000, deadline)
        val ready = LinkedHashMap<String, String>()
        while (ready.size < keys.size && System.nanoTime() < until && !stop() && !d.dead) {
            for ((k, isReady) in keys) if (k !in ready) d.screen(k)?.takeIf { isReady(JSONObject(it)) }?.let { ready[k] = it }
            if (ready.size < keys.size) Thread.sleep(POLL_MS)
        }
        return ready
    }

    /**
     * What the list widgets show and the lists to choose from, worked out now with a core of its
     * own: a widget is placed with the app closed. The app's core, when it's open, keeps them
     * itself ([com.ensydo.nativeapp.widget.ListGlanceWatch]). Off the main thread. False when it
     * couldn't now (the app or another action is at it, no core): what's kept is as it was.
     */
    // @feature:capture.list-widget
    fun widgets(c: Context): Boolean {
        OffMain.check("ReminderActions.widgets")
        val deadline = System.nanoTime() + BUDGET_MS * 1_000_000
        if (live != null) return false
        actionWaiting.incrementAndGet()
        val locked = try {
            gate.tryLock(GATE_WAIT_MS, TimeUnit.MILLISECONDS)
        } finally {
            actionWaiting.decrementAndGet()
        }
        if (!locked) return false
        val kept: Boolean
        try {
            // The app may have opened while this waited.
            if (live != null) return false
            val session = DeviceKeys(c).session() ?: return false
            // (The app opening doesn't wait for this: its core keeps them itself.)
            val notes = Notes(deadline, { appWaiting.get() > 0 })
            val d = open(c, session, notes) ?: return false
            kept = try {
                GlanceBook.saveLists(c, session.userId, lists(c, d, deadline, notes.stop, choices = true), whole = session.local)
            } finally {
                d.closeAndWait(closing)
            }
        } finally {
            gate.unlock()
        }
        TodayWidget.update(c)
        return kept
    }

    /**
     * The core's alarms screen once it has worked them out (within a step and [deadline]); null
     * when it didn't, or once [stop] says so.
     */
    internal fun alarms(d: Driver, deadline: Long, stop: () -> Boolean = { false }, stepMs: Long = STEP_MS): String? {
        val until = minOf(System.nanoTime() + stepMs * 1_000_000, deadline)
        while (System.nanoTime() < until) {
            if (stop() || d.dead) return null
            val json = d.screen(AlarmsModel.KEY)
            if (json != null && AlarmsModel.parse(JSONObject(json)) != null) return json
            Thread.sleep(POLL_MS)
        }
        Log.w(TAG, "the alarms weren't worked out in time")
        return null
    }

    /** Today's count (the quick-add notification's line), from a core of its own; null when it isn't worked out in time. */
    private fun todayCount(d: Driver, deadline: Long): TodayCount? {
        d.send { AppViewModel.event("screens", "show").put("key", JSONObject(TodayCount.KEY)) }
        val until = minOf(System.nanoTime() + STEP_MS * 1_000_000, deadline)
        while (System.nanoTime() < until && !d.dead) {
            d.screen(TodayCount.KEY)?.let { json -> TodayCount.parse(JSONObject(json))?.let { return it } }
            Thread.sleep(POLL_MS)
        }
        return null
    }

    /** Hands the watch its view ([WatchLink]), if this phone has one, from a core of its own; false when it isn't worked out in time. */
    // @feature:capture.watch
    private fun watchView(c: Context, d: Driver, deadline: Long, stop: () -> Boolean = { false }): Boolean {
        if (!WatchLink.inUse(c)) return true
        return try {
            watchModel(d, deadline, stop)?.let { WatchLink.publish(c, it) } != null
        } catch (e: Exception) {
            // The write it follows went well all the same.
            Log.w(TAG, "the watch's view failed: ${e::class.simpleName}")
            false
        }
    }

    /** The core's `watch` screen once it has worked it out (within a step and [deadline]); null when it didn't, or once [stop] says so. */
    internal fun watchModel(d: Driver, deadline: Long, stop: () -> Boolean): WatchModel? {
        d.send { AppViewModel.event("screens", "show").put("key", JSONObject(WatchView.KEY)) }
        val until = minOf(System.nanoTime() + STEP_MS * 1_000_000, deadline)
        while (System.nanoTime() < until && !stop() && !d.dead) {
            d.screen(WatchView.KEY)?.let(WatchModel::parse)?.let { return it }
            Thread.sleep(POLL_MS)
        }
        return null
    }

    /**
     * The watch's view now ([com.ensydo.nativeapp.watch.WatchWork]): from the app's core when it's
     * open, else one of its own, which the app's start or a reminder's action ends early. False:
     * to be tried again.
     */
    // @feature:capture.watch
    fun watch(c: Context): Boolean {
        OffMain.check("ReminderActions.watch")
        live?.let { return true.also { _ -> it.watch() } }
        val stop = { appWaiting.get() > 0 || actionWaiting.get() > 0 }
        return gate.withLock {
            // The app may have opened while this waited.
            live?.let { return true.also { _ -> it.watch() } }
            val session = DeviceKeys(c).session() ?: return true.also { WatchLink.empty(c) }
            val deadline = System.nanoTime() + BUDGET_MS * 1_000_000
            val d = open(c, session, Notes(deadline, stop)) ?: return false
            try {
                watchView(c, d, deadline, stop)
            } finally {
                d.closeAndWait(closing)
            }
        }
    }

    private const val POLL_MS = 20L

    /** How often a wait looks whether it should stop. */
    private const val SLICE_NS = 100_000_000L
}
