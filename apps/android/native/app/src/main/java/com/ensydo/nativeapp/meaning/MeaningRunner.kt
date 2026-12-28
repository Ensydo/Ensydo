package com.ensydo.nativeapp.meaning

import android.content.ComponentCallbacks2
import android.content.Context
import android.content.res.Configuration
import android.os.Process
import android.util.Log
import androidx.compose.runtime.Immutable
import androidx.work.WorkInfo
import androidx.work.WorkManager
import com.ensydo.nativeapp.core.CoreLibrary
import com.ensydo.nativeapp.core.CoreReaders
import com.ensydo.nativeapp.core.DeviceKeys
import com.ensydo.nativeapp.core.MoveGate
import com.ensydo.nativeapp.core.OffMain
import com.ensydo.nativeapp.core.Session
import com.ensydo.nativeapp.core.rust
import com.ensydo.nativeapp.screens.search.RelatedSource
import com.ensydo.nativeapp.ui.DEFAULT_SERVER
import com.ensydo.nativeapp.ui.DevStore
import com.ensydo.nativeapp.ui.DevSwitches
import java.io.File
import java.io.IOException
import java.util.concurrent.CountDownLatch
import java.util.concurrent.RejectedExecutionException
import java.util.concurrent.ScheduledFuture
import java.util.concurrent.ScheduledThreadPoolExecutor
import java.util.concurrent.TimeUnit
import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.SupervisorJob
import kotlinx.coroutines.cancel
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.asStateFlow
import kotlinx.coroutines.launch
import uniffi.ensydo_core_uniffi.Meaning
import uniffi.ensydo_core_uniffi.MeaningException
import uniffi.ensydo_core_uniffi.MeaningState
import uniffi.ensydo_core_uniffi.meaningDownloadSize
import uniffi.ensydo_core_uniffi.meaningDownloads

/** Where search by meaning stands on this device (Settings › Assist & search; the web's `meaning.status`). */
@Immutable
sealed interface MeaningStatus {
    /** Turned off here (or its developer switch is off); [present]: its model is still on this device. */
    data class Off(val present: Boolean = false) : MeaningStatus

    /** This build has no runtime for the model. */
    data object Unavailable : MeaningStatus

    /** A phone Android calls low on memory: ordinary search only, nothing loads or downloads. */
    data object LowMemory : MeaningStatus

    /** Not downloaded; [auto]: it downloads by itself on Wi-Fi while charging (not in a local profile). [bytes]: the download's size. */
    data class Absent(val auto: Boolean, val bytes: Long) : MeaningStatus

    data class Downloading(val percent: Int) : MeaningStatus

    /** Reading the tasks: [done] of [total]. */
    data class Indexing(val done: Long, val total: Long) : MeaningStatus

    data object Ready : MeaningStatus

    /** The download or the model failed: the core's words, no content. */
    data class Failed(val error: String) : MeaningStatus
}

/** How the runner waits ([MeaningRunner]); a test's are shorter. */
internal data class MeaningTiming(
    /** After the core opened: the start and the first lists come first. */
    val start: Long = 5_000L,
    /** After the last change, before reading the tasks again (the web's settle). */
    val settle: Long = 1_500L,
    /** The model (its ONNX session and tokenizer) is freed this long after its last use. */
    val idle: Long = 30_000L,
    /** After the system asked for memory back: no indexing for this long. */
    val pause: Long = 60_000L,
)

/** The model's download in the background, as the runner sees it ([MeaningDownloadWork]; a test's own). */
internal interface MeaningDownloads {
    /** [seen] gets the download's state now and at each change, until [scope] ends. */
    fun watch(scope: CoroutineScope, seen: (WorkInfo?) -> Unit)

    fun auto(server: String)

    fun now(server: String)

    fun cancel()

    /** The old app's copy of the model is seen to ([OldModel]), when there's one. */
    fun oldModel()

    class Work(private val app: Context, private val manager: () -> WorkManager = { WorkManager.getInstance(app) }) : MeaningDownloads {
        override fun watch(scope: CoroutineScope, seen: (WorkInfo?) -> Unit) {
            scope.launch {
                try {
                    manager().getWorkInfosForUniqueWorkFlow(MeaningDownloadWork.NAME).collect { seen(it.firstOrNull()) }
                } catch (e: CancellationException) {
                    throw e
                } catch (e: Exception) {
                    // Its database doesn't open (a full phone, [WorkStart]): the app goes on without the download's state.
                    Log.w("EnsydoMeaning", "the model's download can't be followed: ${e::class.simpleName}")
                }
            }
        }

        override fun auto(server: String) = MeaningDownloadWork.auto(app, server)

        override fun now(server: String) = MeaningDownloadWork.now(app, server)

        override fun cancel() = MeaningDownloadWork.cancel(app)

        override fun oldModel() {
            if (OldModel.due(app)) OldModel.enqueue(app)
        }
    }
}

/**
 * Search by meaning for the profile that's open (rOhEQvBu): its index ([Meaning], the core's,
 * sealed beside the store) and the work around it, all on a thread of its own at background
 * priority, never the main one, and never before [MeaningTiming.start] after the core opened, so
 * the start and the first lists aren't slowed. The index opens only while search by meaning is on
 * here, and never on a phone Android calls low on memory ([isLowRam]: ordinary search only). After a
 * change ([changed]) it waits [MeaningTiming.settle], then runs the core's index rounds (8 tasks
 * each) until one says it's done. The model loads at the first round that has a task to read, or
 * at a search, and is freed (its session and tokenizer with it) [MeaningTiming.idle] after its
 * last use, and at once when the system asks for memory back ([trim]): indexing then waits
 * [MeaningTiming.pause]. The index is read into memory when it opens: a search touches no file.
 * Kotlin decides nothing about what's indexed or found: the core does.
 */
class MeaningRunner internal constructor(
    private val app: Context,
    private val core: CoreReaders,
    private val session: Session,
    /** Opens the index; null: it can't be now (no storage key: this never makes one). */
    private val open: () -> Meaning?,
    private val prefs: MeaningPrefs,
    /** The developer switch. */
    private val switched: () -> Boolean,
    private val models: File,
    /** Android calls this phone low on memory (`ActivityManager.isLowRamDevice`). */
    private val isLowRam: () -> Boolean,
    private val downloads: MeaningDownloads = MeaningDownloads.Work(app),
    private val timing: MeaningTiming = MeaningTiming(),
) {
    private val thread = ScheduledThreadPoolExecutor(1) { r ->
        Thread({
            Process.setThreadPriority(Process.THREAD_PRIORITY_BACKGROUND)
            r.run()
        }, "ensydo-meaning").apply { isDaemon = true }
    }.apply {
        removeOnCancelPolicy = true
        // A close before the start: the start (and every other waiting task) never runs ([close]).
        executeExistingDelayedTasksAfterShutdownPolicy = false
    }

    /** Ends once the index is closed ([MeaningFiles.forget] waits for it). */
    private val closed = CountDownLatch(1)

    @Volatile
    private var meaning: Meaning? = null

    @Volatile
    private var stopped = false

    /** The system asked for memory back: no rounds until [resume]. */
    private var paused = false

    /** Read once, on this thread. */
    private var low: Boolean? = null

    /** A change ([changed]) the core hasn't been told of, or whose rounds a [trim] held back: [settled] runs them. */
    private var pending = false

    private var settle: ScheduledFuture<*>? = null
    private var idle: ScheduledFuture<*>? = null
    private var resume: ScheduledFuture<*>? = null
    private var download: WorkInfo? = null
    private var watching = false

    private val _status = MutableStateFlow<MeaningStatus>(MeaningStatus.Off())
    val status: StateFlow<MeaningStatus> = _status.asStateFlow()

    private val scope = CoroutineScope(SupervisorJob() + Dispatchers.Default)

    init {
        MeaningFiles.closing.set(closed)
        later(timing.start) { start() }
    }

    private fun on() = switched() && prefs.on

    private fun lowRam(): Boolean = low ?: isLowRam().also { low = it }

    /** The tasks changed (a write, a sync): rounds once things settle. */
    fun changed() = later(0) {
        pending = true
        settle?.cancel(false)
        settle = schedule(timing.settle) { settled() }
    }

    /** The core is told of the change and its rounds run; while paused they wait for the resume ([trim]). */
    private fun settled() = step { m ->
        m.changed()
        if (paused) return@step
        pending = false
        rounds(m)
    }

    /** Settings' switch: on or off on this device. Off closes the index and frees the model. */
    fun switch(on: Boolean) = later(0) {
        prefs.on = on
        if (lowRam()) return@later
        if (on()) {
            opened()?.let { m -> if (refresh(m)) rounds(m) }
        } else {
            downloads.cancel()
            shut()
            _status.value = MeaningStatus.Off(present())
        }
    }

    /** Settings' Download now: with any network, as the old app's; a local profile asks the app's default server (the web's). */
    fun downloadNow() = later(0) {
        if (lowRam()) return@later
        downloads.now(if (session.local) DEFAULT_SERVER else session.server)
    }

    /**
     * Settings' Remove: the model goes (the index stays, for when it's back). The cancel only asks:
     * the files go once a download that's writing them stopped ([ModelFetch.removing]), and one
     * that hasn't started writing writes nothing after. Only while it's off (Settings offers it
     * only then, as the web's): on, the model would be downloaded again by itself ([refresh]), so
     * a Remove then does nothing. A phone low on memory counts as off: nothing downloads there.
     */
    fun removeModel() = later(0) {
        if (on() && !lowRam()) return@later
        downloads.cancel()
        val m = meaning
        ModelFetch.removing {
            if (m != null) {
                step { it.removeModel() }
            } else {
                // Not open (off, or a phone low on memory): the files are only these.
                models.deleteRecursively()
            }
        }
        if (m != null) {
            step { refresh(it) }
        } else {
            _status.value = if (lowRam()) MeaningStatus.LowMemory else MeaningStatus.Off(present())
        }
    }

    /**
     * The system asks for memory back ([MeaningHub]'s `onTrimMemory`, `onLowMemory`): the model
     * is freed now, and indexing waits [MeaningTiming.pause] (a round running now ends first: they
     * share this thread). A search still works, and loads the model for itself. A change that
     * was settling is kept ([pending]): the resume runs its rounds.
     */
    fun trim() = later(0) {
        settle?.cancel(false)
        idle?.cancel(false)
        resume?.cancel(false)
        paused = true
        meaning?.let { m -> runCatching { m.release() } }
        resume = schedule(timing.pause) {
            paused = false
            if (pending) settled() else step { m -> if (refresh(m)) rounds(m) }
        }
    }

    /**
     * The tasks related to [text] by meaning, as the search's key takes them (`related`, JSON):
     * null when there's none to ask (off, no model, an empty index). Blocking: off the main thread.
     */
    fun search(text: String): String? {
        OffMain.check("meaning.search")
        if (!on()) return null
        val m = meaning ?: return null
        return try {
            m.search(text).also { later(0) { freeLater() } }
        } catch (e: MeaningException) {
            Log.w(TAG, "a search by meaning failed: ${e::class.simpleName}")
            null
        } catch (_: IllegalStateException) {
            // Closed meanwhile.
            null
        }
    }

    /**
     * The profile closes (a lock, a log-out): the model is freed, the index written and closed.
     * Nothing waiting runs after it, the start included: the close is the last task this thread
     * runs (it shuts the thread down itself, so the policy above can't drop it).
     */
    fun close() {
        if (stopped) return
        stopped = true
        scope.cancel()
        try {
            thread.execute {
                try {
                    shut()
                } finally {
                    closed.countDown()
                    thread.shutdown()
                }
            }
        } catch (_: RejectedExecutionException) {
            closed.countDown()
        }
    }

    private fun start() {
        if (stopped) return
        // Whatever this phone does with the model, the old app's copy isn't kept twice.
        if (switched()) runCatching { downloads.oldModel() }
        if (lowRam()) {
            // Ordinary search only: nothing loads, nothing downloads (Settings says why).
            _status.value = MeaningStatus.LowMemory
            return
        }
        CoreLibrary.load()
        watch()
        if (!on()) {
            _status.value = MeaningStatus.Off(present())
            return
        }
        opened()?.let { m -> if (refresh(m)) rounds(m) }
    }

    /** The index, opened now if it isn't (only while it's on, and never after [close]). */
    private fun opened(): Meaning? {
        meaning?.let { return it }
        if (stopped || lowRam() || !on()) return null
        val m = try {
            open()
        } catch (e: MeaningException) {
            Log.w(TAG, "the index didn't open: ${e::class.simpleName}")
            _status.value = MeaningStatus.Failed(e::class.simpleName.orEmpty())
            return null
        } catch (e: IOException) {
            Log.w(TAG, "the index didn't open: ${e::class.simpleName}")
            return null
        } ?: return null
        if (stopped) {
            m.close()
            return null
        }
        meaning = m
        return m
    }

    /** Frees the model and closes the index (written first). */
    private fun shut() {
        settle?.cancel(false)
        idle?.cancel(false)
        val m = meaning ?: return
        meaning = null
        runCatching { m.release() }
        m.close()
    }

    /** The download's state, followed once the runner started. */
    private fun watch() {
        if (watching) return
        watching = true
        downloads.watch(scope) { info ->
            later(0) {
                val was = download?.state
                download = info
                step { m ->
                    refresh(m)
                    // Downloaded: the tasks are read now.
                    if (was != WorkInfo.State.SUCCEEDED && info?.state == WorkInfo.State.SUCCEEDED) rounds(m)
                }
            }
        }
    }

    /** Whether the model's files are on this device (without opening the index). */
    private fun present(): Boolean = runCatching { rust { meaningDownloads(models.path, "") }.isEmpty() }.getOrDefault(false)

    /** The status from the core's state and the download's; true: the model is here and it's on. */
    private fun refresh(m: Meaning): Boolean {
        val s: MeaningState = m.state()
        val d = download
        val running = d != null && d.state == WorkInfo.State.RUNNING
        val failed = d != null && d.state == WorkInfo.State.FAILED
        val status = when {
            !on() -> MeaningStatus.Off(s.present)
            !s.available -> MeaningStatus.Unavailable
            d != null && running && !s.present -> MeaningStatus.Downloading(percent(d))
            d != null && failed && !s.present -> MeaningStatus.Failed(d.outputData.getString(MeaningDownloadWork.FAILED).orEmpty())
            !s.present -> MeaningStatus.Absent(!session.local, rust { meaningDownloadSize() }.toLong())
            !s.done -> MeaningStatus.Indexing(minOf(s.indexed, s.total).toLong(), s.total.toLong())
            else -> MeaningStatus.Ready
        }
        _status.value = status
        // By itself only with a server, as the web's app: a local profile sends nothing unasked.
        if (on() && s.available && !s.present && !session.local && !running && d?.state != WorkInfo.State.ENQUEUED) {
            downloads.auto(session.server)
        }
        return on() && s.available && s.present
    }

    private fun percent(d: WorkInfo): Int {
        val total = d.progress.getLong(MeaningDownloadWork.TOTAL, 0)
        return if (total <= 0) 0 else (100 * d.progress.getLong(MeaningDownloadWork.DONE, 0) / total).toInt()
    }

    /** Rounds until the core says the index is up to date, each a task of its own (a close, a trim or a search goes between). */
    private fun rounds(m: Meaning) {
        if (stopped || paused || !on()) return
        val round = core.reading("meaning.round", "an index round failed") { c ->
            try {
                m.indexRound(c)
            } catch (e: MeaningException) {
                Log.w(TAG, "an index round failed: ${e::class.simpleName}")
                _status.value = MeaningStatus.Failed(e::class.simpleName.orEmpty())
                null
            }
        } ?: return
        refresh(m)
        freeLater()
        if (!round.done) later(0) { step(::rounds) }
    }

    /** Frees the model [MeaningTiming.idle] after its last use. */
    private fun freeLater() {
        idle?.cancel(false)
        idle = schedule(timing.idle) { meaning?.let { m -> runCatching { m.release() } } }
    }

    /** [use] with the index on this thread, if it's open; a failure goes to the log (no content). */
    private fun step(use: (Meaning) -> Unit) {
        if (stopped) return
        val m = meaning ?: return
        try {
            use(m)
        } catch (e: MeaningException) {
            Log.w(TAG, "search by meaning: ${e::class.simpleName}")
        } catch (_: IllegalStateException) {
            // Closed meanwhile.
        }
    }

    private fun schedule(ms: Long, run: () -> Unit): ScheduledFuture<*>? = try {
        thread.schedule({ if (!stopped) run() }, ms, TimeUnit.MILLISECONDS)
    } catch (_: RejectedExecutionException) {
        null
    }

    private fun later(ms: Long, run: () -> Unit) {
        if (stopped) return
        schedule(ms, run)
    }

    companion object {
        private const val TAG = "EnsydoMeaning"

        /**
         * The index's key: the storage key there is, never a new one (that's the store's to make, at its
         * own first open: one made here, right after Delete everything, could race the next profile's).
         * Null: none, or the move isn't settled: the index doesn't open.
         */
        fun keyOf(app: Context, keys: DeviceKeys): String? = if (MoveGate.settled(app)) keys.keptKey() else null

        /** The runner of the profile [session] whose store is [db], over its [core]; [key]: [keyOf]. */
        internal fun of(app: Context, core: CoreReaders, session: Session, db: File, timing: MeaningTiming = MeaningTiming(), key: () -> String?): MeaningRunner {
            val models = MeaningFiles.modelsDir(app)
            val switched = { DevStore.of(app).state.value?.isOn(DevSwitches.Meaning) ?: DevStore.onNow(app, DevSwitches.Meaning) }
            return MeaningRunner(app, core, session, {
                key()?.let { k -> rust { Meaning.open(MeaningFiles.indexOf(db).path, k, DeviceKeys.random32(), models.path) } }
            }, MeaningPrefs.of(app), switched, models, { MeaningFiles.lowRam(app) }, timing = timing)
        }
    }
}

/**
 * The open profile's [MeaningRunner], for the search and Settings (the app has one profile open
 * at a time). [attach] when its core opens, [detach] when it closes.
 */
object MeaningHub : RelatedSource {
    private val _runner = MutableStateFlow<MeaningRunner?>(null)
    val runner: StateFlow<MeaningRunner?> = _runner.asStateFlow()

    /** The profile's core is open: its search by meaning starts in a moment. Not twice for one [core]. */
    fun attach(app: Context, core: CoreReaders, session: Session, db: File, key: () -> String?) {
        if (attachedTo === core) return
        detach()
        attachedTo = core
        listen(app.applicationContext)
        _runner.value = MeaningRunner.of(app.applicationContext, core, session, db, key = key)
    }

    /** The system asks for memory back: the runner frees the model and pauses ([MeaningRunner.trim]). */
    internal fun trimmed(level: Int) {
        if (frees(level)) _runner.value?.trim()
    }

    /**
     * Whether [level] (`onTrimMemory`'s) asks for memory back: running low or worse while in use,
     * or the app in the background and up; not only the screen gone (UI_HIDDEN).
     */
    @Suppress("DEPRECATION") // The running levels: only older Androids send them, and those are the ones short of memory.
    internal fun frees(level: Int): Boolean =
        level == ComponentCallbacks2.TRIM_MEMORY_RUNNING_LOW || level == ComponentCallbacks2.TRIM_MEMORY_RUNNING_CRITICAL ||
            level >= ComponentCallbacks2.TRIM_MEMORY_BACKGROUND

    @Volatile
    private var listening = false

    private fun listen(app: Context) {
        if (listening) return
        listening = true
        app.registerComponentCallbacks(object : ComponentCallbacks2 {
            override fun onTrimMemory(level: Int) = trimmed(level)

            override fun onConfigurationChanged(newConfig: Configuration) = Unit

            @Deprecated("Deprecated in Java")
            override fun onLowMemory() = trimmed(ComponentCallbacks2.TRIM_MEMORY_COMPLETE)
        })
    }

    fun detach() {
        attachedTo = null
        _runner.getAndUpdate(null)?.close()
    }

    override fun related(text: String): String? = _runner.value?.search(text)

    override fun searchable(): Boolean = _runner.value?.status?.value.let { it is MeaningStatus.Ready || it is MeaningStatus.Indexing }

    /** The tasks changed. */
    fun changed() {
        _runner.value?.changed()
    }

    @Volatile
    private var attachedTo: CoreReaders? = null

    private fun <T> MutableStateFlow<T>.getAndUpdate(next: T): T {
        while (true) {
            val was = value
            if (compareAndSet(was, next)) return was
        }
    }
}
