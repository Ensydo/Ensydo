package com.ensydo.nativeapp.meaning

import android.content.Context
import android.os.Process
import android.util.Log
import androidx.compose.runtime.Immutable
import androidx.work.WorkInfo
import androidx.work.WorkManager
import com.ensydo.nativeapp.core.CoreLibrary
import com.ensydo.nativeapp.core.CoreReaders
import com.ensydo.nativeapp.core.DeviceKeys
import com.ensydo.nativeapp.core.OffMain
import com.ensydo.nativeapp.core.Session
import com.ensydo.nativeapp.core.rust
import com.ensydo.nativeapp.screens.search.RelatedSource
import com.ensydo.nativeapp.ui.DEFAULT_SERVER
import com.ensydo.nativeapp.ui.DevStore
import com.ensydo.nativeapp.ui.DevSwitches
import java.io.File
import java.util.concurrent.CountDownLatch
import java.util.concurrent.RejectedExecutionException
import java.util.concurrent.ScheduledExecutorService
import java.util.concurrent.ScheduledFuture
import java.util.concurrent.ScheduledThreadPoolExecutor
import java.util.concurrent.TimeUnit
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

/** Where search by meaning stands on this device (Settings › Assist & search; the web's `meaning.status`). */
@Immutable
sealed interface MeaningStatus {
    /** Turned off here (or its developer switch is off); [present]: its model is still on this device. */
    data class Off(val present: Boolean = false) : MeaningStatus

    /** This build has no runtime for the model. */
    data object Unavailable : MeaningStatus

    /** Not downloaded; [auto]: it downloads by itself on Wi-Fi while charging (not in a local profile). [bytes]: the download's size. */
    data class Absent(val auto: Boolean, val bytes: Long) : MeaningStatus

    data class Downloading(val percent: Int) : MeaningStatus

    /** Reading the tasks: [done] of [total]. */
    data class Indexing(val done: Long, val total: Long) : MeaningStatus

    data object Ready : MeaningStatus

    /** The download or the model failed: the core's words, no content. */
    data class Failed(val error: String) : MeaningStatus
}

/**
 * Search by meaning for the profile that's open (rOhEQvBu): its index ([Meaning], the core's,
 * sealed beside the store) and the work around it, all on a thread of its own at background
 * priority, never the main one, and never before [START_DELAY_MS] after the core opened, so the
 * start and the first lists aren't slowed. After a change ([changed]) it waits [SETTLE_MS], then
 * runs the core's index rounds until one says it's done. The model loads at the first round or
 * search and is freed after [IDLE_MS] unused. The index is read into memory when it opens: a
 * search touches no file. Kotlin decides nothing about what's indexed or found: the core does.
 */
class MeaningRunner internal constructor(
    private val app: Context,
    private val core: CoreReaders,
    private val session: Session,
    private val open: () -> Meaning,
    private val on: () -> Boolean,
) {
    private val thread: ScheduledExecutorService = ScheduledThreadPoolExecutor(1) { r ->
        Thread({
            Process.setThreadPriority(Process.THREAD_PRIORITY_BACKGROUND)
            r.run()
        }, "ensydo-meaning").apply { isDaemon = true }
    }.apply { removeOnCancelPolicy = true }

    /** Ends once the index is closed ([MeaningFiles.forget] waits for it). */
    private val closed = CountDownLatch(1)

    @Volatile
    private var meaning: Meaning? = null

    @Volatile
    private var stopped = false

    private var settle: ScheduledFuture<*>? = null
    private var idle: ScheduledFuture<*>? = null
    private var download: WorkInfo? = null

    private val _status = MutableStateFlow<MeaningStatus>(MeaningStatus.Off())
    val status: StateFlow<MeaningStatus> = _status.asStateFlow()

    private val scope = CoroutineScope(SupervisorJob() + Dispatchers.Default)

    init {
        MeaningFiles.closing.set(closed)
        later(START_DELAY_MS) { start() }
    }

    /** The tasks changed (a write, a sync): rounds once things settle. */
    fun changed() = later(0) {
        settle?.cancel(false)
        settle = thread.schedule({ step { m -> m.changed(); rounds(m) } }, SETTLE_MS, TimeUnit.MILLISECONDS)
    }

    /** Settings' switch: on or off on this device. */
    fun switch(on: Boolean) = later(0) {
        MeaningPrefs.of(app).on = on
        step { m -> if (refresh(m)) rounds(m) else m.release() }
    }

    /** Settings' Download now: with any network; a local profile asks the app's default server (the web's). */
    fun downloadNow() = later(0) {
        MeaningDownloadWork.now(app, if (session.local) DEFAULT_SERVER else session.server)
    }

    /** Settings' Remove: the model goes (the index stays, for when it's back). */
    fun removeModel() = later(0) {
        MeaningDownloadWork.cancel(app)
        step { m -> m.removeModel(); refresh(m) }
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

    /** The profile closes (a lock, a log-out): the model is freed, the index written and closed. */
    fun close() {
        stopped = true
        scope.cancel()
        try {
            thread.execute {
                meaning?.let { m ->
                    runCatching { m.release() }
                    m.close()
                }
                meaning = null
                closed.countDown()
            }
            thread.shutdown()
        } catch (_: RejectedExecutionException) {
            closed.countDown()
        }
    }

    private fun start() {
        CoreLibrary.load()
        val m = try {
            open()
        } catch (e: MeaningException) {
            Log.w(TAG, "the index didn't open: ${e::class.simpleName}")
            _status.value = MeaningStatus.Failed(e::class.simpleName.orEmpty())
            return
        }
        meaning = m
        scope.launch {
            WorkManager.getInstance(app).getWorkInfosForUniqueWorkFlow(MeaningDownloadWork.NAME).collect { infos ->
                val info = infos.firstOrNull()
                later(0) {
                    val was = download?.state
                    download = info
                    step { m2 ->
                        refresh(m2)
                        // Downloaded: the tasks are read now.
                        if (was != WorkInfo.State.SUCCEEDED && info?.state == WorkInfo.State.SUCCEEDED) rounds(m2)
                    }
                }
            }
        }
        step { m2 -> if (refresh(m2)) rounds(m2) }
    }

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
            MeaningDownloadWork.auto(app, session.server)
        }
        return on() && s.available && s.present
    }

    private fun percent(d: WorkInfo): Int {
        val total = d.progress.getLong(MeaningDownloadWork.TOTAL, 0)
        return if (total <= 0) 0 else (100 * d.progress.getLong(MeaningDownloadWork.DONE, 0) / total).toInt()
    }

    /** Rounds until the core says the index is up to date, each a task of its own (a close or a search goes between). */
    private fun rounds(m: Meaning) {
        if (stopped || !on()) return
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

    /** Frees the model [IDLE_MS] after its last use. */
    private fun freeLater() {
        idle?.cancel(false)
        idle = thread.schedule({ meaning?.let { m -> runCatching { m.release() } } }, IDLE_MS, TimeUnit.MILLISECONDS)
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

    private fun later(ms: Long, run: () -> Unit) {
        try {
            thread.schedule(run, ms, TimeUnit.MILLISECONDS)
        } catch (_: RejectedExecutionException) {
            // Closed.
        }
    }

    companion object {
        private const val TAG = "EnsydoMeaning"

        /** After the core opened: the start and the first lists come first. */
        const val START_DELAY_MS = 5_000L

        /** After the last change, before reading the tasks again (the web's settle). */
        const val SETTLE_MS = 1_500L

        /** The model is freed this long after its last use. */
        const val IDLE_MS = 120_000L

        /** The runner of the profile [session] whose store is [db], over its [core]. */
        fun of(app: Context, core: CoreReaders, session: Session, db: File, key: () -> String): MeaningRunner {
            val prefs = MeaningPrefs.of(app)
            val switched = { DevStore.of(app).state.value?.isOn(DevSwitches.Meaning) ?: DevStore.onNow(app, DevSwitches.Meaning) }
            return MeaningRunner(app, core, session, {
                rust { Meaning.open(MeaningFiles.indexOf(db).path, key(), DeviceKeys.random32(), MeaningFiles.modelsDir(app).path) }
            }, { switched() && prefs.on })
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
    fun attach(app: Context, core: CoreReaders, session: Session, db: File, key: () -> String) {
        if (attachedTo === core) return
        detach()
        attachedTo = core
        _runner.value = MeaningRunner.of(app.applicationContext, core, session, db, key)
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
