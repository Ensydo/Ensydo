package com.ensydo.nativeapp

import android.app.Application
import android.util.Log
import androidx.compose.runtime.Immutable
import androidx.lifecycle.AndroidViewModel
import androidx.lifecycle.viewModelScope
import com.ensydo.nativeapp.core.AccountNote
import com.ensydo.nativeapp.core.DeviceKeys
import com.ensydo.nativeapp.core.Driver
import com.ensydo.nativeapp.core.DriverListener
import com.ensydo.nativeapp.core.Http
import com.ensydo.nativeapp.core.ListView
import com.ensydo.nativeapp.core.OffMain
import com.ensydo.nativeapp.core.Session
import com.ensydo.nativeapp.core.SyncNote
import java.time.Instant
import java.time.ZoneId
import java.time.ZoneOffset
import java.time.format.DateTimeFormatter
import java.util.Locale
import java.util.UUID
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.Job
import kotlinx.coroutines.NonCancellable
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.asStateFlow
import kotlinx.coroutines.delay
import kotlinx.coroutines.launch
import kotlinx.coroutines.withContext
import org.json.JSONObject
import uniffi.ensydo_core_uniffi.Core
import uniffi.ensydo_core_uniffi.SqliteStore
import java.io.File

/** A task as the open list shows it (the core's `ViewItem`). */
@Immutable
data class TaskRow(val id: String, val title: String, val done: Boolean)

enum class Phase { Starting, SignedOut, Ready }

/** What the screens draw, as an immutable snapshot. Everything in it comes from the core's view or the driver's notifications. */
@Immutable
data class UiState(
    val phase: Phase = Phase.Starting,
    val session: Session? = null,
    /** The open list (a space), its tasks in the core's order, and whether they're being read. */
    val spaceId: String? = null,
    val tasks: List<TaskRow> = emptyList(),
    val loading: Boolean = true,
    /** The view's error code (`notStored`, `keptChanging`, `shell`), for a toast. */
    val error: String? = null,
    /** The sync engine's status: `idle`, `syncing` or `error`. */
    val syncStatus: String = "idle",
    val syncError: String? = null,
    val signingIn: Boolean = false,
    val signInError: String? = null,
    /**
     * Adding tasks is open (a developer switch, off by default): until the core picks a new
     * task's id and order (quick add's commit, dsBezHc8), a task added here gets a placeholder
     * order, which must not reach a real account. CI's smoke test turns it on.
     */
    val canAdd: Boolean = false,
    /** The Inbox's list (its space id) once the core's Browse named it; until then the account's id. */
    val inboxId: String? = null,
    /** The list [tasks] are from: while another opens, the rows on screen are still this one's. */
    val tasksSpace: String? = null,
) {
    /** The open list's tasks are on screen as stored: what the cold-start metric waits for. */
    val listPainted: Boolean get() = phase == Phase.Ready && spaceId != null && !loading
}

/**
 * The core's view of a list, taken in. The open list stays the one last asked for: a view of
 * another one is a render from before that opening reached the core, and is dropped. Taken as the
 * open list, it sent the next reopen (a sync's `received`) back to that list, after sign-in the
 * account's own space instead of the Inbox, so the Inbox's tasks never showed.
 */
internal fun UiState.withView(view: ListView): UiState {
    if (view.spaceId != null && spaceId != null && view.spaceId != spaceId) return this
    return copy(
        spaceId = view.spaceId ?: spaceId,
        tasks = view.tasks,
        tasksSpace = view.spaceId ?: tasksSpace,
        loading = view.loading,
        error = view.error,
    )
}

/**
 * The app's state over the Rust core (ensydo-core through ensydo-core-uniffi). It turns taps into
 * the core's events and the core's view into [UiState]; it holds no task logic of its own.
 *
 * A cold start opens the last list from local storage before anything touches the network: the
 * storage key and the session come out of the Keystore, the store opens, the list is read and
 * drawn, the core unlocks from its device copy, and only then does the sync engine open and sync
 * in the background (AGENTS.md, "The app always works offline").
 */
class AppViewModel(app: Application) : AndroidViewModel(app) {
    private val _states = MutableStateFlow(UiState())

    /** The screens' state: immutable snapshots, read by the UI as Compose state. */
    val states: StateFlow<UiState> = _states.asStateFlow()

    // Read and written on the main thread only.
    private var state: UiState
        get() = _states.value
        set(v) {
            _states.value = v
        }

    private val keys = DeviceKeys(app)

    // Lazy: SharedPreferences are read and written on Dispatchers.IO only.
    private val prefs by lazy { app.getSharedPreferences("ensydo", 0) }
    private var driver: Driver? = null
    private var http: Http? = null
    private var pushSoon: Job? = null

    /** Set once the intent has decided it, so the stored value read at start doesn't undo it. */
    private var devWritesSet = false

    init {
        viewModelScope.launch {
            val (session, canAdd) = withContext(Dispatchers.IO) {
                runCatching { keys.session() }.getOrNull() to prefs.getBoolean(DEV_WRITES, false)
            }
            if (!devWritesSet) state = state.copy(canAdd = canAdd)
            if (session == null) state = state.copy(phase = Phase.SignedOut, loading = false) else start(session)
        }
    }

    /** The developer switch for adding tasks, from the launch intent: kept until the app's data is cleared. */
    fun setDevWrites(on: Boolean) {
        devWritesSet = true
        state = state.copy(canAdd = on)
        viewModelScope.launch(Dispatchers.IO) { prefs.edit().putBoolean(DEV_WRITES, on).apply() }
    }

    /** Opens the store and a core over it, off the main thread; null (and signed out) when it can't. */
    private suspend fun openCore(server: String, token: String?): Driver? {
        // NonCancellable: a core opened while the view model is cleared comes back here to be closed.
        val opened = withContext(Dispatchers.IO + NonCancellable) {
            runCatching {
                OffMain.check("core start")
                val store = SqliteStore.open(dbPath(), keys.storageKey(File(dbPath())), DeviceKeys.random32())
                val h = Http(server, token)
                Driver(Core.withSeed(DeviceKeys.random32()), store, h, listener) to h
            }
        }
        return opened.fold({ (d, h) ->
            if (cleared) {
                d.close()
                return null
            }
            driver = d
            http = h
            d
        }, {
            Log.e(TAG, "the core didn't start: ${it::class.simpleName}")
            state = state.copy(phase = Phase.SignedOut, loading = false, signingIn = false, signInError = "start")
            null
        })
    }

    /**
     * A cold start: the last list from the store at once, and the core's `unlock` (the master
     * key's device copy, else the session); the sync engine opens once that's done.
     */
    private suspend fun start(session: Session) {
        val space = withContext(Dispatchers.IO) { prefs.getString(LAST_SPACE, null) } ?: session.userId
        val d = openCore(session.server, session.token) ?: return
        flow = Flow.Unlock(session)
        state = state.copy(phase = Phase.Ready, session = session, spaceId = space, loading = true)
        d.send { event("list", "open").put("spaceId", space) }
        startScreens(session.userId)
        val at = now()
        d.send { event("account", "unlock").put("now", at).put("userId", session.userId) }
    }

    /** Signed in or unlocked: the sync engine opens and syncs (the core holds the master key now). */
    private fun startSync(userId: String) {
        val at = now()
        driver?.send { event("sync", "open").put("now", at).put("userId", userId) }
        driver?.send { event("sync", "sync").put("now", at) }
    }

    /**
     * The core's screens, from the store: for now only Browse, for the Inbox's id (the Inbox is a
     * list of its own, not the account's personal space).
     */
    private fun startScreens(userId: String) {
        val at = now()
        val zone = ZoneId.systemDefault().id
        val locale = Locale.getDefault()
        driver?.send {
            event("screens", "start").put("now", at).put("zone", zone).put("me", userId).put("inboxName", "Inbox")
                .put("language", JSONObject().put("language", locale.language).put("dayFirst", locale.country !in MONTH_FIRST))
        }
        driver?.send { event("screens", "show").put("key", JSONObject(Driver.BROWSE)) }
    }

    /** Which account flow is running, so its end knows what it ended. */
    private sealed interface Flow {
        data class SignIn(val server: String, val email: String) : Flow

        data class Unlock(val session: Session) : Flow
    }

    private var flow: Flow? = null

    private fun accountDone(note: AccountNote) {
        val f = flow
        flow = null
        when (f) {
            is Flow.SignIn -> signedIn(f, note)
            is Flow.Unlock -> unlocked(f.session, note)
            null -> Log.w(TAG, "account: an end with no flow ($note)")
        }
    }

    private fun signedIn(f: Flow.SignIn, note: AccountNote) {
        if (note !is AccountNote.SignedIn) {
            val code = when (note) {
                is AccountNote.Failed -> note.code
                // Two-step sign-in (a code or a passkey after the password) isn't in this app yet.
                AccountNote.TwoStep -> "two_step"
                else -> "failed"
            }
            Log.w(TAG, "sign-in failed: $code")
            closeDriver()
            state = state.copy(signingIn = false, signInError = code)
            return
        }
        val session = Session(f.server, f.email, note.userId, note.token)
        // From now on the shell sends the session's token with every request.
        http?.token = note.token
        viewModelScope.launch {
            val saved = withContext(Dispatchers.IO) {
                runCatching {
                    keys.save(session)
                    note.device?.let { prefs.edit().putString(DEVICE_PREFIX + f.email, it).apply() }
                }
            }
            if (saved.isFailure) {
                Log.w(TAG, "the session couldn't be kept: ${saved.exceptionOrNull()?.let { it::class.simpleName }}")
                closeDriver()
                state = state.copy(signingIn = false, signInError = "device")
                return@launch
            }
            unlockedAs = session
            state = state.copy(phase = Phase.Ready, session = session, spaceId = session.userId, loading = true, signingIn = false)
            driver?.send { event("list", "open").put("spaceId", session.userId) }
            startScreens(session.userId)
            startSync(session.userId)
        }
    }

    private fun unlocked(session: Session, note: AccountNote) {
        when {
            note is AccountNote.Unlocked && note.unlocked -> {
                unlockedAs = session
                startSync(session.userId)
            }
            // The master key can't be opened here (no device copy, the session refused): the
            // session goes and the password is asked for again.
            note is AccountNote.Unlocked || (note is AccountNote.Failed && note.code in SESSION_GONE) -> {
                Log.w(TAG, "unlock failed: $note")
                closeDriver()
                viewModelScope.launch(Dispatchers.IO) { runCatching { keys.forget() } }
                state = UiState(phase = Phase.SignedOut, loading = false, canAdd = state.canAdd, signInError = "locked")
            }
            // Offline, or the server failed for now: the local list stays, and the next sync
            // tries the unlock again.
            else -> {
                Log.w(TAG, "unlock failed for now: $note")
                lockedSession = session
                val code = (note as? AccountNote.Failed)?.code
                state = state.copy(syncStatus = "error", syncError = if (code == "unreachable") "offline" else code)
            }
        }
    }

    /** The session whose unlock failed for now, so the next sync tries it again; null once unlocked. */
    private var lockedSession: Session? = null

    /** Set once the core unlocked: writes and syncs go to the engine only then. */
    private var unlockedAs: Session? = null

    private fun closeDriver() {
        driver?.close()
        driver = null
        http = null
        lockedSession = null
        unlockedAs = null
    }

    private val listener = object : DriverListener {
        override fun onView(view: ListView) {
            viewModelScope.launch { state = state.withView(view) }
        }

        override fun onSync(note: SyncNote) {
            viewModelScope.launch {
                when (note) {
                    is SyncNote.Status -> state = state.copy(syncStatus = note.status, syncError = note.error)
                    // Records changed underneath: read the open list again.
                    SyncNote.Received, SyncNote.WriteDone -> reopen()
                    SyncNote.PushSoon -> {
                        pushSoon?.cancel()
                        pushSoon = viewModelScope.launch {
                            delay(PUSH_DELAY_MS)
                            sync()
                        }
                    }
                    is SyncNote.Warn -> Log.w(TAG, "sync: ${note.message}")
                    is SyncNote.Failed -> {
                        Log.w(TAG, "sync ${note.call} failed: ${note.error}")
                        // What's on screen goes back to what's stored.
                        if (note.call == "write") reopen()
                    }
                    SyncNote.Other -> Unit
                }
            }
        }

        override fun onInbox(spaceId: String) {
            viewModelScope.launch {
                val fallback = state.session?.userId
                state = state.copy(inboxId = spaceId)
                // Still on the fallback (nothing picked yet): the Inbox it stood for.
                if (state.phase == Phase.Ready && (state.spaceId == null || state.spaceId == fallback)) open(spaceId)
            }
        }

        // (Not `onAccount`: inside this object that name is this method, which then launched
        // itself forever on the main thread and never finished signing in.)
        override fun onAccount(note: AccountNote) {
            viewModelScope.launch { accountDone(note) }
        }
    }

    private fun reopen() {
        state.spaceId?.let { id -> driver?.send { event("list", "open").put("spaceId", id) } }
    }

    /**
     * Signs in with the core's account flow (`{"feature":"account","event":"signIn"}`): it derives
     * the login keys, signs in, opens the master key and keeps its device copy. The password goes
     * to the core and nowhere else.
     */
    fun signIn(server: String, email: String, password: String) {
        if (state.signingIn) return
        state = state.copy(signingIn = true, signInError = null)
        val e = email.trim()
        val at = now()
        viewModelScope.launch {
            closeDriver()
            val device = withContext(Dispatchers.IO) { prefs.getString(DEVICE_PREFIX + e, null) }
            val s = server.trim().trimEnd('/')
            val d = openCore(s, null) ?: return@launch
            flow = Flow.SignIn(s, e)
            d.send {
                event("account", "signIn").put("now", at).put("email", e).put("password", password)
                    .put("device", device ?: JSONObject.NULL)
            }
        }
    }

    /** Opens a list (a space) and remembers it for the next cold start. */
    fun open(spaceId: String) {
        viewModelScope.launch(Dispatchers.IO) { prefs.edit().putString(LAST_SPACE, spaceId).apply() }
        state = state.copy(spaceId = spaceId, loading = true)
        driver?.send { event("list", "open").put("spaceId", spaceId) }
    }

    /** A new task in the open list, written through the sync engine (it stamps and queues it). */
    fun addTask(title: String) {
        val space = state.spaceId ?: return
        if (title.isBlank() || !state.canAdd) return
        val id = UUID.randomUUID().toString()
        val trimmed = title.trim()
        write(space, id) { JSONObject().put("title", trimmed).put("order", NEW_ORDER) }
    }

    /** Ticks or unticks a task: `completedAt` set to now, or to null. */
    fun setDone(id: String, done: Boolean) {
        val space = state.tasksSpace ?: state.spaceId ?: return
        state = state.copy(tasks = state.tasks.map { if (it.id == id) it.copy(done = done) else it })
        val at = if (done) iso() else null
        write(space, id) { JSONObject().put("completedAt", at ?: JSONObject.NULL) }
    }

    fun sync() {
        lockedSession?.let { s ->
            if (flow != null) return
            lockedSession = null
            flow = Flow.Unlock(s)
            val at = now()
            driver?.send { event("account", "unlock").put("now", at).put("userId", s.userId) }
            return
        }
        if (unlockedAs == null) return
        val at = now()
        driver?.send { event("sync", "sync").put("now", at) }
    }

    /** [fields] is built on the core's thread, the time is the tap's. */
    private fun write(space: String, id: String, fields: () -> JSONObject) {
        // The engine opens once the core unlocked.
        if (unlockedAs == null) return
        val at = now()
        driver?.send {
            // No keyId: the core keeps the stored record's key, or takes its list's current one.
            val record = JSONObject().put("spaceId", space).put("id", id)
            event("sync", "write").put("now", at).put("record", record).put("fields", fields())
        }
    }

    override fun onCleared() {
        cleared = true
        closeDriver()
    }

    private var cleared = false

    private fun dbPath() = getApplication<Application>().noBackupFilesDir.resolve("ensydo.db").absolutePath

    companion object {
        private const val TAG = "Ensydo"

        /** Where "10/12" is 12 October (the core's `Language.dayFirst` is false): the US and the Philippines. */
        private val MONTH_FIRST = setOf("US", "PH")
        private const val LAST_SPACE = "lastSpace"

        /** The login-device token per email (`device:<email>`), so the server skips its new-device email. */
        private const val DEVICE_PREFIX = "device:"

        /** Unlock failures that mean the session is gone (the server refused it), not that it failed for now. */
        private val SESSION_GONE = setOf("http_401", "unauthorized", "reauth_required")

        /** The developer switch for adding tasks ([UiState.canAdd]): `am start --ez devWrites true`. */
        const val DEV_WRITES = "devWrites"
        private const val PUSH_DELAY_MS = 800L


        /**
         * Where a new task goes. A placeholder until the core picks a new task's place (its order
         * between its neighbours'): the view doesn't carry orders yet, so the shell can't, and
         * shouldn't, work it out.
         */
        private const val NEW_ORDER = "a0"

        private val ISO = DateTimeFormatter.ofPattern("yyyy-MM-dd'T'HH:mm:ss.SSS'Z'").withZone(ZoneOffset.UTC)

        fun event(feature: String, name: String): JSONObject = JSONObject().put("feature", feature).put("event", name)

        fun now(): Long = System.currentTimeMillis()

        /** The time as `new Date().toISOString()` writes it. */
        fun iso(): String = ISO.format(Instant.now())
    }
}
