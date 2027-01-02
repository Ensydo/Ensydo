package com.ensydo.nativeapp.core

import android.util.Log
import androidx.compose.runtime.Immutable
import com.ensydo.nativeapp.CommentChange
import com.ensydo.nativeapp.ask.AskNote
import com.ensydo.nativeapp.feedback.FeedbackThreads
import com.ensydo.nativeapp.plan.PlanView
import com.ensydo.nativeapp.screens.settings.KeepMade
import com.ensydo.nativeapp.ui.account.Devices
import com.ensydo.nativeapp.ui.account.InstanceInfo
import java.io.IOException
import java.util.concurrent.ExecutorService
import java.util.concurrent.RejectedExecutionException
import java.util.concurrent.Executors
import java.util.concurrent.atomic.AtomicInteger
import java.util.concurrent.atomic.AtomicReference
import kotlinx.coroutines.CompletableDeferred
import org.json.JSONArray
import org.json.JSONException
import org.json.JSONObject
import uniffi.ensydo_core_uniffi.Core
import uniffi.ensydo_core_uniffi.CoreException
import uniffi.ensydo_core_uniffi.InternalException
import uniffi.ensydo_core_uniffi.Message
import uniffi.ensydo_core_uniffi.SqliteStore
import uniffi.ensydo_core_uniffi.StoreException
import uniffi.ensydo_core_uniffi.Stored
import uniffi.ensydo_core_uniffi.compute

/** A notification of the sync engine's, parsed on the core's thread: nothing here is JSON. */
sealed interface SyncNote {
    @Immutable
    /** [code]: the server's, when it refused the sync (`storage_full`, `update`, …). */
    data class Status(val status: String, val error: String?, val code: String? = null) : SyncNote

    /** Ask's model, a request to it, or "What was sent" (the core's `ask` feature); [from]: the driver that says it. */
    @Immutable
    data class Ask(val note: AskNote, val from: Driver? = null) : SyncNote

    /** Records changed underneath. */
    data object Received : SyncNote

    /** A write or an add finished. */
    data object WriteDone : SyncNote

    /** An add finished with a new task: its id (the core's `Call::Add`). */
    @Immutable
    data class Added(val id: String) : SyncNote

    data object PushSoon : SyncNote

    /** This device's first sync (the core's `firstSync`): [on] while it's on its way, with the records [pulled] so far. */
    @Immutable
    data class FirstSync(val on: Boolean, val pulled: Long) : SyncNote

    /** A sync that got through left lists out at their owner's storage limit (the core's `leftOut`): [code] says whose. */
    @Immutable
    data class LeftOut(val code: String) : SyncNote

    /** A call (`open`, `sync`, `write`, `add`) ended with an error: the engine's, no content; a batch's names its records ([ids]), a comment's edit, delete or Undo its [comment]. */
    @Immutable
    data class Failed(val call: String, val error: String, val undid: Long? = null, val ids: List<String> = emptyList(), val comment: CommentChange? = null) : SyncNote

    @Immutable
    data class Warn(val message: String) : SyncNote

    /** A `sync` call ended without an error. */
    data object Synced : SyncNote

    /** Send feedback ended (`{"call":"feedback","outcome":…}`): `sent`, `kept` (offline, the server away: it goes later), `later` (it couldn't be kept) or `refused`. */
    @Immutable
    data class Feedback(val outcome: String) : SyncNote

    /** The feedback sent from this device changed (`{"call":"feedbackThreads",…}`): all of it, or null when it couldn't be read. */
    @Immutable
    data class Threads(val threads: FeedbackThreads?) : SyncNote

    /** A crash's report built (`{"call":"report","report":…,"sent":…}`): the report, and whether it went (null: not sent). */
    @Immutable
    data class Report(val report: JSONObject?, val sent: Boolean?) : SyncNote

    /** The usage statistics' flow ended (`{"call":"usage","ask":…,"choice":…}`): whether to ask now, and what this device chose (null: not asked yet). */
    @Immutable
    data class Usage(val ask: Boolean, val choice: Boolean?) : SyncNote

    /**
     * The plan's flow ended (`{"call":"plan","view":…}`): its banners and Settings › Plan now.
     * [from]: the core that said it, so a closed one's late answer (the account logged out) is
     * dropped, never shown to the next profile.
     */
    @Immutable
    data class Plan(val view: PlanView, val from: Driver? = null) : SyncNote

    /** The tips' flow ended (`{"call":"tips","due":[…],"allowed":…}`): the tips due and whether one may show now; [explain]: the one asked for that may. */
    @Immutable
    data class Tips(val due: List<String>, val allowed: Boolean, val explain: String? = null) : SyncNote

    /** Where the guide for someone new stands now (null: not running here), and how it just ended ([com.ensydo.nativeapp.guide.Guide]). */
    data class Guide(val state: JSONObject?, val ended: JSONObject?) : SyncNote

    /** A routine write ended: a check-in (`{"call":"checkin",…}`, its outcome: a toast or an ask), the ⋯ menu's (`{"call":"routineSet",…}`, its toast), the editor's (`{"call":"routineSaved",…}`), a Move's (`{"call":"routineMoved",…}`), Share's (`{"call":"routineShared",…}`), a category's (`{"call":"routineCategory",…}`) or Leave's (`{"call":"routineLeft",…}`), as the core's JSON. */
    @Immutable
    data class Checkin(val call: String) : SyncNote
    /** A lists Create ended without an error; [made] is the list it made, an area when [area] (`madeArea`), a saved filter when [filter] (`madeFilter`). */
    @Immutable
    data class ListsDone(val made: String, val area: Boolean = false, val filter: Boolean = false) : SyncNote
    /** A lists ensureInbox ended: [id] is the Inbox, made now or there already (`madeInbox`). */
    data class InboxMade(val id: String) : SyncNote
    /** A lists addSection ended without an error; [id] is the section it made (opened for renaming). */
    @Immutable
    data class SectionAdded(val id: String) : SyncNote
    /**
     * A bulk action (`batch`) or a list's Archive, Delete or Duplicate (`lists`) ended with a toast
     * that offers its Undo; [made]: the list a Duplicate made, which opens.
     */
    @Immutable
    data class Undoable(val toast: UndoToast, val made: String? = null) : SyncNote

    /**
     * A list's Export ended with its file (the core's `exported`): [kind] `json` or `csv`, [name]
     * with its extension, and [text], the whole file to write as it is (UTF-8).
     */
    @Immutable
    data class Exported(val kind: String, val name: String, val text: String) : SyncNote {
        override fun toString() = "Exported($kind, $name)"
    }

    /** A list's Export failed (the core's `export` on a Done with an error): no file. */
    data object ExportFailed : SyncNote

    /**
     * A move's Stop sharing of list [list] failed (the core's `unshare` on a Done with an error):
     * it moved but its people stay; [error] the core's code (`still_in_lists`, `unreachable`, …).
     */
    @Immutable
    data class UnshareFailed(val list: String, val error: String) : SyncNote

    /** The carry-over of this device's view types from before ended (the core's `movedViewTypes`, 6zRmgfRH): [ok] without an error. */
    @Immutable
    data class ViewTypesMoved(val ok: Boolean) : SyncNote

    /** Another call (`open`, `reminder`, …) ended without an error; an Undo's names its number ([undid]), a batch its records ([ids]). */
    @Immutable
    data class Ended(val call: String, val undid: Long? = null, val ids: List<String> = emptyList()) : SyncNote

    /** An import made another task: [done] of [total] (the core's `importProgress`). */
    @Immutable
    data class ImportProgress(val count: Int, val total: Int) : SyncNote

    /** An import ended (the core's `import` call): the [lists] and [tasks] it made; [error] why it stopped (what it made stays). */
    @Immutable
    data class Imported(val lists: Int, val tasks: Int, val error: String? = null) : SyncNote

    /** Google Keep's notes came in (the core's `keep` call): what it [made], or the [error] why it stopped. */
    @Immutable
    data class KeepCame(val made: KeepMade, val error: String? = null) : SyncNote

    data object Other : SyncNote
}

/**
 * How an account flow ended (`{"effect":"account","op":"done",…}`), parsed on the core's thread.
 * The token stays out of logs: [SignedIn]'s `toString` leaves it out.
 */
sealed interface AccountNote {
    /**
     * Signed in (or up) and unlocked: keep [token] as the session, and [device] for this email's
     * next sign-in. A sign-up's keys came with [recoveryKey], to show once and never keep. A
     * password reset says what else it ended ([revoked]). A passkey's sign-in names the account's
     * [email] (the user typed none). A backup code used says how many are left ([backupLeft]).
     */
    class SignedIn(
        val userId: String,
        val token: String,
        val device: String?,
        val recoveryKey: String? = null,
        val revoked: Revoked? = null,
        val email: String? = null,
        val backupLeft: Int? = null,
    ) : AccountNote {
        override fun toString() = "SignedIn"
    }

    /** What the server offers (`methods`): open sign-up, sign-up by invitation only, reset by email. */
    @Immutable
    data class Methods(val signup: Boolean, val inviteOnly: Boolean, val reset: Boolean) : AccountNote

    /** `signUpCode`: whether a code was mailed (no: this server can't mail and needs none). */
    @Immutable
    data class CodeSent(val sent: Boolean) : AccountNote

    /**
     * `invitation`: who invited ([from], when the server says) and which address ([email]; empty
     * for the server's setup link); [found] false when the invitation was used, expired or withdrawn.
     */
    @Immutable
    data class Invitation(val found: Boolean, val from: String? = null, val email: String = "") : AccountNote

    /** The sign-in needs its second step: the code, sent with [challenge]. */
    class TwoStep(val challenge: String) : AccountNote {
        override fun toString() = "TwoStep"
    }

    /**
     * The password signed in but doesn't open the data: the recovery key comes next, or the
     * sign-in is put aside. [passphrase]: a passphrase from before wraps it (else the password was
     * set anew by the server's admin).
     */
    @Immutable
    data class NeedsRecoveryKey(val passphrase: Boolean) : AccountNote

    /** `approveLink`: whether the master key went to the other device (no: the link is gone or not its key). */
    @Immutable
    data class LinkApproved(val approved: Boolean) : AccountNote

    /** `askLink`: the link (and its QR code) for an unlocked device; it holds the link's secret. */
    class LinkAsked(val url: String) : AccountNote {
        override fun toString() = "LinkAsked"
    }

    /** `startHandoff`: the browser's page that asks to sign this app in (account.app-handoff). */
    class HandoffAsked(val url: String) : AccountNote {
        override fun toString() = "HandoffAsked"
    }

    /** `checkLink`: no answer yet; [expired]: the link is gone, none will come. */
    @Immutable
    data class LinkWaiting(val expired: Boolean) : AccountNote

    /** `forgotPassword`: the server took it (a link went out if the address has an account). */
    data object ResetMailed : AccountNote

    /**
     * `checkReset`: the reset link works, and the [step] to draw next (`key`, `password` or
     * `code`); [twoStep]: the reset needs the authenticator's code too (starting over as well).
     */
    @Immutable
    data class ResetCheck(val step: String, val twoStep: Boolean, val passkeys: Int = 0) : AccountNote

    /** The cold start's unlock: whether the master key opened. */
    @Immutable
    data class Unlocked(val unlocked: Boolean) : AccountNote

    /** Signed out and the store cleared: drop this core. */
    data object SignedOut : AccountNote

    /** `deleteAccount`: the account is gone and the store cleared: drop this core, as after signing out. */
    data object Deleted : AccountNote

    /** `safetyCode`: this account's safety code, grouped as the web shows it. */
    @Immutable
    data class SafetyCode(val code: String) : AccountNote

    /** `changePassword`: the password changed (the server logged the other devices out). */
    data object PasswordChanged : AccountNote

    /** `newRecoveryKey`: the new key, to show until it's typed in again; never logged nor kept. */
    class NewRecoveryKey(val key: String) : AccountNote {
        override fun toString() = "NewRecoveryKey"
    }

    /** `saveRecoveryKey`: the new key replaced the old one. */
    data object RecoveryKeySaved : AccountNote

    /** `checkRecoveryKey`: whether the key typed is the account's. */
    @Immutable
    data class RecoveryKeyChecked(val right: Boolean) : AccountNote

    /** `recoveryCheckDue`, `recoveryCheckLater`: whether the recovery key check asks now. */
    @Immutable
    data class RecoveryCheck(val due: Boolean) : AccountNote

    /** `backupState`: whether this local profile's recovery key is known (its backups need it). */
    @Immutable
    data class BackupState(val recoveryKnown: Boolean) : AccountNote

    /** `writeBackup`: the backup's entries are in the files asked for. */
    @Immutable
    data class BackupWritten(val records: Int, val skipped: Int) : AccountNote

    /** `openBackup`: a new local profile with the backup's keys; its records come next (`restoreBackup`). */
    data object BackupOpened : AccountNote

    /** `restoreBackup`: what it did. [inDrafts]: records the server had deleted for good, kept in Drafts instead. */
    @Immutable
    data class Restored(
        val restored: Int,
        val unchanged: Int,
        val skipped: Int,
        val inDrafts: Int = 0,
        /** The backup's list ids to the ones they got here, and its records that got new ids: where its attachments go. */
        val spaces: Map<String, String> = emptyMap(),
        val items: Map<String, String> = emptyMap(),
    ) : AccountNote

    /** `emailStatus`: whether the account's address is confirmed, and the address the server has ("": it said none). */
    @Immutable
    data class EmailStatus(val verified: Boolean, val email: String = "", val from: Driver? = null) : AccountNote

    /** `changeEmail`: the account signs in with [email] now (the other devices stay logged in, and learn it from `emailStatus`). */
    @Immutable
    data class EmailChanged(val email: String, val from: Driver? = null) : AccountNote

    /** `reminderEmails`: whether reminders can be emailed, and are. */
    @Immutable
    data class ReminderEmails(val emails: com.ensydo.nativeapp.screens.settings.ReminderEmails) : AccountNote

    /** `setReminderEmails`: they're [on] or off as asked. */
    @Immutable
    data class ReminderEmailsSet(val on: Boolean) : AccountNote

    /** `confirmEmail`: the address is confirmed. */
    data object EmailConfirmed : AccountNote

    /**
     * `telemetry`, `setTelemetry`: whether the server collects diagnostics, and about this user;
     * [usageStats]: whether it takes anonymous usage statistics (read with `telemetry`; null after a change).
     */
    @Immutable
    data class Telemetry(val available: Boolean, val on: Boolean, val usageStats: Boolean? = null) : AccountNote

    /** `sessions`: the signed-in devices, as Settings › Account lists them (the core's `devices`). */
    @Immutable
    data class Sessions(val devices: Devices) : AccountNote

    /** `revokeSession`, `revokeOtherSessions`: [ended] sessions ended. */
    @Immutable
    data class SessionsEnded(val ended: Long) : AccountNote

    /** `instance`: what the server says about itself, for the privacy note. */
    @Immutable
    data class Instance(val info: InstanceInfo) : AccountNote

    /**
     * It failed, with the core's code (`invalid_credentials`, `unreachable`, …); for `unsynced`,
     * [count] is how many changes haven't reached the server; for a password reset, the [step]
     * it goes back to (`key`, `code`, `forgot`), if any; [status]: the HTTP status, when the server answered.
     */
    @Immutable
    data class Failed(val code: String, val count: Int? = null, val step: String? = null, val status: Int? = null) : AccountNote

    /** Settings › Two-step sign-in's ends (`twoStepInfo`, `twoStepSetup`, `backupCodes`, `twoStepOff`, `reauthed`). */
    class TwoStepSettings(val end: com.ensydo.nativeapp.ui.account.TwoStepEnd) : AccountNote {
        override fun toString() = "TwoStepSettings($end)"
    }

    /** Passkeys' ends (`passkeys`, `passkeyAdded`, `passkeyUnlock`, `passkeyRemoved`, `resetPasskeyOpened`). */
    @Immutable
    data class Passkeys(val end: com.ensydo.nativeapp.ui.account.PasskeyEnd) : AccountNote

    data object Other : AccountNote
}

/** What a password reset ended besides the sessions (the core's `Revoked`): API keys, agents' sessions, passkeys. */
@Immutable
data class Revoked(val apiKeys: Int, val agents: Int, val passkeys: Int)

/** What the driver tells the app. Called on the core's thread, with immutable values: hand them to the UI's. */
interface DriverListener {
    /** A notification of the sync engine's (`{"effect":"sync","op":…}`). */
    fun onSync(note: SyncNote)

    /** How an account flow ended (sign-in, unlock). */
    fun onAccount(note: AccountNote)

    /** The core's Browse model changed: the Inbox's list and the areas' lists. */
    fun onBrowse(browse: BrowseModel)

    /** The core's screens whose models changed (`{"effect":"screens","changed":[keys]}`): for [ScreenHub.changed]. */
    fun onScreens(changed: JSONArray)

    /** The attachment flows' progress and outcomes. */
    fun onFiles(note: FilesNote) = Unit

    /** A sharing flow ended (`{"effect":"sharing","op":"done",…}`), as the core's JSON. */
    fun onSharing(done: String) = Unit

    /** An access flow ended (`{"effect":"access","op":"done",…}`: API keys, agents), as the core's JSON. */
    fun onAccess(done: String) = Unit

    /** A groups event ended (`{"effect":"groups","op":"done",…}`), as the core's JSON. */
    fun onGroups(done: String) = Unit

    /** A view link event ended (`{"effect":"viewLinks","op":"done",…}`), as the core's JSON. */
    fun onViewLinks(done: String) = Unit

    /**
     * When the core wants a `tick` for the external calendars (`{"effect":"calendar","op":"wakeAt","at":…}`):
     * the next one due, in ms; null: none is.
     */
    fun onCalendarWake(at: Long?) = Unit

    /**
     * The core or its store died of a bug (a panic): this [Driver] answers nothing any more. Told
     * once, on the core's thread, after everything the core still said. Whoever waits on it ends;
     * a new core over the same store works (what the dead one was writing was rolled back).
     */
    fun onDied(died: CoreDied) = Unit

    /** A bug in a call beside the core (a panic in a reader or a computation), which goes on: to be noted. Any thread. */
    fun onFault(fault: CoreDied) = Unit
}

/**
 * The shell's driver loop (crates/docs/core-pattern.md, "The driver contract"): sends events to
 * the core and carries out what it asks. Storage requests go to [store] as the core sent them,
 * on the store's thread, in the order asked (the store carries them out on SQLite and keeps the
 * answer in Rust: a large account's every record never goes through JSON), the server's to
 * [http], and their answers go back under their ids; a computation (`compute`, the login keys'
 * Argon2) runs on its own thread, one at a time. Every request with an id is answered exactly
 * once, a failure as `failed`; notifications (`Render`, `Sync`, `Account`, `Screens`) are never
 * answered. What the app draws comes from the core's screens ([screen], `effect: screens`): the
 * core's flat list view isn't read (crates/docs/core-pattern.md, "Screens: the view models").
 * All core calls run on one thread, so the core is never entered twice at once; the store, HTTP
 * and computations run beside it, so reading every record at start doesn't hold up the events
 * (the contract's rule 3: answers come in any order, any time).
 *
 * A core or store that dies of a bug (a panic) ends the driver ([DriverListener.onDied]): it can
 * answer nothing any more, so nothing is sent to it and [dead] says so to whoever polls.
 *
 * No app logic here: what a task is, how a list is ordered and what a sync does are the core's.
 */
class Driver(
    private val core: Core,
    private val store: SqliteStore,
    private val http: Http,
    private val listener: DriverListener,
    /** The attachments' file and network streams; none: every `transfer` request fails. */
    private val transfers: Transfers? = null,
    /** Whether the device has a network now (the web's `navigator.onLine`): without, a calendar's fetch answers `offline`. */
    private val online: () -> Boolean = { true },
    /** The `passkey` effect's ceremonies (Credential Manager); none: each answers `failed`. */
    private val passkeys: PasskeyCeremony? = null,
) : CoreReaders {
    /** The transfers' file work (reads in order, appends, discards), one at a time. */
    private val filing: ExecutorService = Executors.newSingleThreadExecutor { Thread(it, "ensydo-files").apply { isDaemon = true } }

    /** Uploads and downloads of attachments, beside the API's requests so a big file doesn't hold them up. */
    private val moving: ExecutorService = Executors.newFixedThreadPool(2) { Thread(it, "ensydo-transfer").apply { isDaemon = true } }

    /** The trace: `adb shell setprop log.tag.EnsydoDriver DEBUG` (the smoke run turns it on). Kinds, paths, statuses and times only. */
    private val trace = Log.isLoggable(TAG, Log.DEBUG)

    private val thread: ExecutorService = Executors.newSingleThreadExecutor { Thread(it, "ensydo-core") }
    /** The store's requests, one at a time in the order asked (reads on its second connection: they don't wait for a write). */
    private val storing: ExecutorService = Executors.newSingleThreadExecutor { Thread(it, "ensydo-store").apply { isDaemon = true } }
    private val network: ExecutorService = Executors.newFixedThreadPool(4) { Thread(it, "ensydo-http").apply { isDaemon = true } }

    /** The sync's pull the server hasn't answered yet, if one is out. */
    private val pull = AtomicReference<Unanswered?>()

    /**
     * The sync's pull that's out without an answer: one a lost network left hanging may be given up. A push has
     * none: when its body has left the phone can't be told, only when the system took it.
     */
    fun unansweredPull(): Unanswered? = pull.get()

    /** Ask's requests ([ModelRequests]), on their own threads: a model can take minutes, and sync must not wait for it. */
    private val models = ModelRequests()
    private val asking: ExecutorService = Executors.newCachedThreadPool { Thread(it, "ensydo-model").apply { isDaemon = true } }

    /** One computation at a time: each takes the account's Argon2 memory (256 MiB by default). */
    private val computing: ExecutorService = Executors.newSingleThreadExecutor { Thread(it, "ensydo-compute").apply { isDaemon = true } }

    /** [hold]'s, on the core's thread only. */
    private var refuse: ((JSONObject) -> Boolean)? = null

    /**
     * From the events sent after this on (those sent before still run), one [refuse] says yes to
     * is dropped on the core's thread before the core sees it; null: none is any more. A local
     * profile leaving its store (LocalMove): a write then would be lost with the store. The
     * app's policy, not the driver's.
     */
    fun hold(refuse: ((JSONObject) -> Boolean)?) {
        if (closing) return
        try {
            thread.execute { this.refuse = refuse }
        } catch (_: RejectedExecutionException) {
            // Closed: nothing is sent any more.
        }
    }

    /** A held event's end ([hold]): an account flow's failure, else the sync call's it would have ended as. On the core's thread. */
    private fun refused(json: JSONObject) {
        if (json.optString("feature") == "account") return listener.onAccount(AccountNote.Failed(HELD))
        if (json.optString("feature") == "ask") return AskNote.refused(json)?.let { listener.onSync(SyncNote.Ask(it)) } ?: Unit
        listener.onSync(SyncNote.Failed(heldCall(json), HELD, comment = CommentChange.of(json)))
    }

    /**
     * Sends an event. [event] runs on the core's thread (building and encoding JSON isn't the main
     * thread's work), so values that must be those of the tap (the time) are taken by the caller.
     */
    fun send(event: () -> JSONObject): Boolean {
        if (closing || dead) return false
        return try {
            thread.execute {
                // Not made either: whoever's it is knows that this core never had it.
                if (dead || dying) return@execute
                val json = event()
                if (refuse?.invoke(json) == true) {
                    Log.w(TAG, "refused while held: ${nameOf(json)}")
                    // Ended as a failure, as the core ends a call it can't make: whoever waits for
                    // it (an account flow, a quick add, a reminder's button) goes on, and says it
                    // wasn't saved.
                    refused(json)
                    return@execute
                }
                step(Call(null, if (trace) nameOf(json) else "") { core.update(json.toString(), ByteArray(0)) })
            }
            true
        } catch (_: RejectedExecutionException) {
            // Closed: the screen is gone.
            false
        }
    }

    /** An address names the core that said it: a closed one's late answer isn't the next account's address. */
    private fun saidHere(note: AccountNote): AccountNote = when (note) {
        is AccountNote.EmailStatus -> note.copy(from = this)
        is AccountNote.EmailChanged -> note.copy(from = this)
        else -> note
    }

    /** [use] with the store, on its thread, after what was asked of it so far; nothing once it's closed. */
    fun onStore(use: (SqliteStore) -> Unit) {
        try {
            storing.execute {
                // Closed in between: UniFFI says so with an IllegalStateException.
                runCatching { use(store) }.onFailure {
                    Log.w(TAG, "beside the core: ${it::class.simpleName}")
                    if (gone(it)) died()
                }
            }
        } catch (_: RejectedExecutionException) {
            // Closed.
        }
    }

    /**
     * The model the core published for a screen key (JSON), null until it has one. The core
     * publishes after each call, so any thread may read it; never the main one.
     */
    fun screen(key: String): String? {
        OffMain.check("core.screen")
        if (closed || dead) return null
        return try {
            core.screen(key)
        } catch (e: CoreException) {
            Log.w(TAG, "a screen couldn't be read: ${e::class.simpleName}")
            if (gone(e)) died()
            null
        } catch (e: InternalException) {
            fault("a screen couldn't be read", e)
            null
        } catch (_: IllegalStateException) {
            // The core closed between the check and the call (UniFFI's "already destroyed").
            null
        }
    }

    /** The core's screen readers ([CoreReaders], made from the core's declaration) run here. */
    override fun <T> reading(what: String, failed: String, call: (Core) -> T): T? {
        OffMain.check(what)
        if (closed || dead) return null
        return try {
            call(core)
        } catch (e: CoreException) {
            Log.w(TAG, "$failed: ${e::class.simpleName}")
            if (gone(e)) died()
            null
        } catch (e: InternalException) {
            fault(failed, e)
            null
        } catch (_: IllegalStateException) {
            // The core closed between the check and the call (UniFFI's "already destroyed").
            null
        }
    }

    /**
     * Stops taking events; the core and the store close once what's queued ran and every storage
     * request asked so far was answered (a write's second step, `putIfUnchanged` after `getMany`,
     * is asked from the first one's answer: it isn't cut off), for at most [STORE_CLOSE_MS].
     * [then] runs once the store is closed, off the main thread (deleting its file is safe then).
     */
    fun close(then: (() -> Unit)? = null) {
        closing = true
        network.shutdownNow()
        models.close()
        asking.shutdownNow()
        computing.shutdownNow()
        moving.shutdownNow()
        try {
            filing.execute { transfers?.close() }
            filing.shutdown()
        } catch (_: RejectedExecutionException) {
            // Closed already.
        }
        try {
            val until = System.nanoTime() + STORE_CLOSE_MS * 1_000_000
            thread.execute { closeWhenStored(until, then) }
        } catch (_: RejectedExecutionException) {
            // Closed already: the store is too.
            then?.let { Thread(it, "ensydo-closed").start() }
        }
    }

    /**
     * [close], then waits until the store is really closed: for a core opened beside the app's,
     * under [com.ensydo.nativeapp.reminders.ReminderActions.gate], which must not let the gate go
     * while its store is still open (the app would open the same file). It closes within
     * [STORE_CLOSE_MS] and the core's step running now. Longer (the wait is bounded: a
     * receiver's time, a job's): it goes on [closing], which the next core waits for before it
     * opens. Off the main thread; false when it took longer.
     */
    fun closeAndWait(closing: ClosingStores): Boolean {
        OffMain.check("Driver.closeAndWait")
        close()
        if (storeClosed.await(STORE_CLOSE_MS + CLOSE_SLACK_MS)) return true
        closing.add(storeClosed)
        return false
    }

    /** Ends once [closeWhenStored] closed the store (for [ClosingStores]). */
    val storeClosed = StoreClosed()

    /** On the core's thread: closes once no storage request is open, else looks again after the answers queued meanwhile. */
    private fun closeWhenStored(until: Long, then: (() -> Unit)?) {
        OffMain.check("Driver.close")
        if (open.get() > 0 && System.nanoTime() < until) {
            Thread.sleep(CLOSE_POLL_MS)
            thread.execute { closeWhenStored(until, then) }
            return
        }
        // An answer that arrives after this finds the core gone and is dropped.
        closed = true
        tellWaiting()
        try {
            storing.shutdown()
            store.close()
            core.close()
        } finally {
            thread.shutdown()
            // After [then] (its file deleted, say): a core opened next waits for both ([ClosingStores]).
            storeClosed.doneAfter(then)
        }
    }

    /** The core or its store died of a bug ([DriverListener.onDied]): it answers nothing any more. */
    @Volatile
    var dead = false
        private set

    /** Whether [e] says that the core or the store is dead, for good. (`InternalException` from a call that changes them: what it left half done isn't known.) */
    private fun gone(e: Throwable) = e is CoreException.Poisoned || e is StoreException.Poisoned || e is InternalException

    /** The store died, and [die] is queued behind what was sent before it. */
    @Volatile
    private var dying = false

    /** [die], from any thread. */
    private fun died() {
        dying = true
        try {
            thread.execute(::die)
        } catch (_: RejectedExecutionException) {
            // Closed: nobody waits for it any more.
        }
    }

    /** On the core's thread, once: nothing is asked of the core from here on. */
    private fun die() {
        if (dead || closed) return
        dead = true
        tellWaiting()
        val died = CoreDied()
        Log.e(TAG, "the core died: ${died.stackTrace.firstOrNull()}")
        listener.onDied(died)
    }

    /** A panic beside the core, which goes on ([DriverListener.onFault]). */
    private fun fault(what: String, e: InternalException) {
        val fault = CoreDied(e)
        Log.e(TAG, "$what: ${fault.stackTrace.firstOrNull()}")
        listener.onFault(fault)
    }

    /** Storage requests asked and not yet resolved. */
    private val open = AtomicInteger()

    /** Who waits in [written], on the core's thread only. */
    private val waiting = mutableListOf<CompletableDeferred<Unit>>()

    /**
     * Returns once the store has answered all that the events sent before this asked of it, what
     * its answers asked in turn included, however long it takes: by then the core has said which
     * models changed ([DriverListener.onScreens]). At once when the core is closed or dead.
     */
    suspend fun written() {
        val done = CompletableDeferred<Unit>()
        try {
            thread.execute { if (closed || dead || open.get() == 0) done.complete(Unit) else waiting += done }
        } catch (_: RejectedExecutionException) {
            return // Closed: nothing is written any more.
        }
        done.await()
    }

    /** Lets go who waits in [written]; on the core's thread. */
    private fun tellWaiting() {
        waiting.forEach { it.complete(Unit) }
        waiting.clear()
    }

    /** Set by [close]: events sent after it are dropped. */
    @Volatile
    private var closing = false

    /**
     * Runs one core call and every answer that follows synchronously (the answers the driver has
     * at once), as a queue: an answer is resolved only after the call that asked returned (rule 4).
     */
    private fun step(first: () -> Message) = step(Call(null, run = first))

    /** A core call, and the id it answers (null for an event, whose [name] the trace says). */
    private class Call(val id: UInt?, val name: String = "", val run: () -> Message)

    /** Set on the core's thread once the core and the store are closed ([screen] reads it from others). */
    @Volatile
    private var closed = false

    private fun step(first: Call) {
        OffMain.check("Driver.step")
        if (closed || dead) return
        val queue = ArrayDeque<Call>()
        queue.add(first)
        while (queue.isNotEmpty()) {
            val call = queue.removeFirst()
            val started = System.nanoTime()
            val batch = try {
                call.run().also {
                    val ms = (System.nanoTime() - started) / 1_000_000
                    if (trace && ms >= SLOW_MS) Log.d(TAG, "core call ${call.id ?: "event ${call.name}"} took $ms ms")
                }
            } catch (e: InternalException) {
                Log.w(TAG, "core call failed: ${e::class.simpleName}")
                return die()
            } catch (e: CoreException) {
                // The core's thread ended in this call or one before it.
                if (gone(e)) return die()
                // A mistake of ours (rule 7): log it.
                Log.w(TAG, "core refused a call: ${e::class.simpleName}")
                // Rule 5: an answer the binding couldn't decode leaves its request open.
                if (e is CoreException.Decode && call.id != null) {
                    val id = call.id
                    queue.add(Call(null) { core.resolve(id, failed("decode"), ByteArray(0)) })
                }
                continue
            }
            for (request in RawJson.elements(batch.json)) {
                val id = RawJson.field(request, "id")?.takeIf { it != "null" }?.toUInt()
                val effect = RawJson.field(request, "effect") ?: continue
                val kind = JSONObject(effect).getString("effect")
                if (trace) Log.d(TAG, "→ $kind ${JSONObject(effect).optString("op")} ${if (kind == "server") JSONObject(effect).optString("path").substringBefore('?') else ""} id=$id")
                when {
                    // The flat list view changed: nothing here draws it.
                    kind == "render" -> Unit
                    id == null && kind == "sync" -> listener.onSync(syncNote(JSONObject(effect)).let {
                        when (it) {
                            is SyncNote.Plan -> it.copy(from = this)
                            is SyncNote.Ask -> it.copy(from = this)
                            else -> it
                        }
                    })
                    id == null && kind == "account" -> accountNote(JSONObject(effect))?.let { listener.onAccount(saidHere(it)) }
                    id == null && kind == "screens" -> {
                        val note = JSONObject(effect)
                        note.optJSONArray("changed")?.let(listener::onScreens)
                        browse(note)?.let(listener::onBrowse)
                    }
                    // A sharing flow's end (an invitation the routine's Share asked about, sent again).
                    id == null && kind == "sharing" -> if (JSONObject(effect).optString("op") == "done") listener.onSharing(effect)
                    id == null && kind == "access" -> listener.onAccess(effect)
                    id == null && kind == "groups" -> listener.onGroups(effect)
                    id == null && kind == "viewLinks" -> listener.onViewLinks(effect)
                    id == null && kind == "files" -> runCatching { FilesNote.parse(JSONObject(effect)) }.getOrNull()?.let(listener::onFiles)
                    id == null && kind == "calendar" -> JSONObject(effect).takeIf { it.optString("op") == "wakeAt" }?.let { op ->
                        listener.onCalendarWake(if (op.isNull("at")) null else op.getLong("at"))
                    }
                    id == null && kind == "model" -> JSONObject(effect).takeIf { it.optString("op") == "cancel" }?.let { models.cancel(it.getLong("request")) }
                    id == null -> Log.w(TAG, "unknown notification $kind")
                    kind == "transfer" -> transfer(id, JSONObject(effect), batch.bytes)
                    kind == "storage" -> carryOut(id, effect, batch.bytes)
                    kind == "server" -> try {
                        fetch(id, JSONObject(effect), batch.bytes)
                    } catch (e: Exception) {
                        // Rule 1: answered all the same.
                        queue.add(Call(null) { core.resolve(id, failed("server: ${e::class.simpleName}"), ByteArray(0)) })
                    }
                    kind == "calendar" -> try {
                        fetchCalendar(id, JSONObject(effect))
                    } catch (e: Exception) {
                        queue.add(Call(null) { core.resolve(id, failed("calendar: ${e::class.simpleName}"), ByteArray(0)) })
                    }
                    kind == "model" -> try {
                        askModel(id, JSONObject(effect), batch.bytes)
                    } catch (e: Exception) {
                        queue.add(Call(null) { core.resolve(id, failed("model: ${e::class.simpleName}"), ByteArray(0)) })
                    }
                    kind == "compute" -> try {
                        runCompute(id, effect, batch.bytes)
                    } catch (e: Exception) {
                        queue.add(Call(null) { core.resolve(id, failed("compute: ${e::class.simpleName}"), ByteArray(0)) })
                    }
                    kind == "passkey" -> passkey(id, JSONObject(effect))
                    // `beforeMerge` (only asked when Open said so; this app doesn't): go ahead.
                    kind == "sync" -> queue.add(Call(id) { core.resolve(id, ANSWER_DONE, ByteArray(0)) })
                    else -> queue.add(Call(null) { core.resolve(id, failed("unknown effect $kind"), ByteArray(0)) })
                }
            }
        }
    }

    /** A passkey ceremony ([PasskeyCeremony]); its answer goes back on the core's thread. */
    private fun passkey(id: UInt, op: JSONObject) {
        val answer = { json: String ->
            try {
                thread.execute { step(Call(id) { core.resolve(id, json, ByteArray(0)) }) }
            } catch (_: RejectedExecutionException) {
                // Closed meanwhile: the core is gone, there's nothing left to answer.
            }
        }
        val ceremony = passkeys ?: return answer(failed("no passkeys"))
        try {
            ceremony.run(withRpId(op, http.host), answer)
        } catch (e: Exception) {
            answer(failed("passkey: ${e::class.simpleName}"))
        }
    }

    /** A flow's end, or null for a `warn` (logged: it never holds content or keys). */
    private fun accountNote(op: JSONObject): AccountNote? {
        if (op.optString("op") != "done") {
            Log.w(TAG, "account: ${op.optString("message")}")
            return null
        }
        val result = op.getJSONObject("result")
        if (trace) Log.d(TAG, "account ${op.optJSONObject("call")?.optString("call")} ${result.optString("outcome")} ${result.optString("code")}")
        return accountResult(result)
    }

    /** The core's Browse model when it changed (read on the core's thread); null otherwise. */
    private fun browse(effect: JSONObject): BrowseModel? {
        val changed = effect.optJSONArray("changed") ?: return null
        if ((0 until changed.length()).none { changed.optJSONObject(it)?.optString("screen") == "browse" }) return null
        val browse = try {
            core.screen(BROWSE)
        } catch (e: CoreException) {
            Log.w(TAG, "Browse couldn't be read: ${e::class.simpleName}")
            if (gone(e)) died()
            null
        } catch (e: InternalException) {
            fault("Browse couldn't be read", e)
            null
        } ?: return null
        return try {
            BrowseModel.parse(JSONObject(browse))
        } catch (e: JSONException) {
            Log.w(TAG, "Browse didn't parse: ${e::class.simpleName}")
            null
        }
    }

    private fun Core.resolve(id: UInt, answer: Message): Message = resolve(id, answer.json, answer.bytes)

    /**
     * Carries out a storage request on the store's thread and resolves its answer on the core's;
     * `failed` when the store refused it.
     */
    private fun carryOut(id: UInt, effect: String, bytes: ByteArray) {
        open.incrementAndGet()
        try {
            storing.execute {
                val started = System.nanoTime()
                val answer: Stored? = try {
                    store.carryOut(effect, bytes)
                } catch (e: Exception) {
                    Log.w(TAG, "the store refused a request: ${e::class.simpleName}")
                    // Dead: it refuses all that follows too.
                    if (gone(e)) died()
                    null
                }
                val ms = (System.nanoTime() - started) / 1_000_000
                if (trace && ms >= SLOW_MS) Log.d(TAG, "store id=$id took $ms ms")
                try {
                    thread.execute {
                        try {
                            if (closed) {
                                answer?.close()
                            } else {
                                step(Call(id) {
                                    if (answer != null) {
                                        // Freed at once: it held every record it read until resolved.
                                        answer.use { core.resolveStored(id, it) }
                                    } else {
                                        core.resolve(id, failed("store"), ByteArray(0))
                                    }
                                })
                            }
                        } finally {
                            // After the step: the requests its answer asked are counted already.
                            if (open.decrementAndGet() == 0) tellWaiting()
                        }
                    }
                } catch (_: RejectedExecutionException) {
                    // Closed meanwhile: the core is gone, there's nothing left to answer.
                    answer?.close()
                    open.decrementAndGet()
                }
            }
        } catch (_: RejectedExecutionException) {
            // Closed: the core and the store are gone.
            open.decrementAndGet()
        }
    }

    /** Sends a `ServerOp.Fetch` as it is; its answer, whatever the status, goes back on the core's thread. */
    private fun fetch(id: UInt, effect: JSONObject, bytes: ByteArray) {
        // `{"effect":"server","op":"fetch","method":…,"path":…,"headers":[[name,value]…],"body":{"${'$'}bytes":…}}`
        val request = effect
        require(request.getString("op") == "fetch") { "unknown server op" }
        val method = request.getString("method")
        val path = request.getString("path")
        // For the trace: a query can hold an address (`/users?email=…`).
        val bare = path.substringBefore('?')
        val headers = request.optJSONArray("headers")?.let { h ->
            (0 until h.length()).map { h.getJSONArray(it).let { p -> p.getString(0) to p.getString(1) } }
        } ?: emptyList()
        val body = request.optJSONObject("body")?.getJSONArray("\$bytes")?.let { at ->
            bytes.copyOfRange(at.getInt(0), at.getInt(0) + at.getInt(1))
        }
        val (server, session) = fetchTarget(request)
        network.execute {
            val started = System.nanoTime()
            val unanswered = if (path == PULL && session && server == null) Unanswered().also(pull::set) else null
            val answer = try {
                val response = http.send(method, path, headers, body, session, server, unanswered)
                if (trace) Log.d(TAG, "← $method $bare ${response.status} in ${(System.nanoTime() - started) / 1_000_000} ms")
                Message(
                    """{"answer":"response","status":${response.status},"body":{"${'$'}bytes":[0,${response.body.size}]}}""",
                    response.body,
                )
            } catch (e: IOException) {
                if (trace) Log.d(TAG, "← $method $bare ${e::class.simpleName}")
                Message(failed("offline"), ByteArray(0))
            } catch (e: Exception) {
                // Rule 1: whatever went wrong, the request is answered.
                Message(failed("server: ${e::class.simpleName}"), ByteArray(0))
            } finally {
                if (unanswered != null) pull.compareAndSet(unanswered, null)
            }
            try {
                thread.execute { step(Call(id) { core.resolve(id, answer) }) }
            } catch (_: RejectedExecutionException) {
                // Closed meanwhile: the core is gone, there's nothing left to answer.
            }
        }
    }

    /**
     * Carries out a calendar's `fetch` ([CalendarFetch], `CalendarOp::Fetch`) on the network's
     * threads; its answer goes back on the core's. Offline: `failed`, which the core tries again
     * a minute later. Only the outcome's code is traced, never the link.
     */
    private fun fetchCalendar(id: UInt, effect: JSONObject) {
        require(effect.getString("op") == "fetch") { "unknown calendar op" }
        val url = effect.getString("url")
        val etag = if (effect.isNull("etag")) null else effect.getString("etag")
        val lastModified = if (effect.isNull("lastModified")) null else effect.getString("lastModified")
        network.execute {
            val started = System.nanoTime()
            val answer = try {
                if (!online()) {
                    Message(failed("offline"), ByteArray(0))
                } else {
                    val result = CalendarFetch.fetch(url, etag, lastModified)
                    if (trace) {
                        val outcome = when (result) {
                            is CalendarFetch.Result.Fetched -> result.status.toString()
                            is CalendarFetch.Result.Failed -> result.error
                        }
                        Log.d(TAG, "← calendar $outcome in ${(System.nanoTime() - started) / 1_000_000} ms")
                    }
                    CalendarFetch.answer(result).let { (json, bytes) -> Message(json, bytes) }
                }
            } catch (e: Exception) {
                // Rule 1: whatever went wrong, the request is answered.
                Message(failed("calendar: ${e::class.simpleName}"), ByteArray(0))
            }
            try {
                thread.execute { step(Call(id) { core.resolve(id, answer) }) }
            } catch (_: RejectedExecutionException) {
                // Closed meanwhile: the core is gone, there's nothing left to answer.
            }
        }
    }

    /** Carries out Ask's `send` ([ModelRequests]); its answer goes back on the core's thread. Only its status is traced. */
    private fun askModel(id: UInt, effect: JSONObject, bytes: ByteArray) {
        require(effect.getString("op") == "send") { "unknown model op" }
        val run = models.begin(effect, bytes)
        asking.execute {
            val answer = run.answer().let { (json, body) -> Message(json, body) }
            if (trace) Log.d(TAG, "← model id=$id ${JSONObject(answer.json).opt("status") ?: "failed"}")
            try {
                thread.execute { step(Call(id) { core.resolve(id, answer) }) }
            } catch (_: RejectedExecutionException) {
                // Closed meanwhile: the core is gone, there's nothing left to answer.
            }
        }
    }

    /**
     * Carries out a `transfer` request (an attachment's stream, [Transfers]): uploads and
     * downloads on their own threads, the file work on the files thread in the order asked; the
     * answer goes back on the core's thread. Nothing of a file's name or bytes is logged.
     */
    private fun transfer(id: UInt, effect: JSONObject, bytes: ByteArray) {
        val op = effect.optString("op")
        val pool = if (op == "upload" || op == "download") moving else filing
        try {
            pool.execute {
                val answer = transfers?.let { t ->
                    try {
                        t.carryOut(effect, bytes) { transfer, done, total -> sent(FilesNote.Sent(transfer, done, total)) }
                            .let { (json, body) -> Message(json, body) }
                    } catch (e: Exception) {
                        // Rule 1: whatever went wrong, the request is answered.
                        Message(failed("transfer: ${e::class.simpleName}"), ByteArray(0))
                    }
                } ?: Message(failed("no transfers"), ByteArray(0))
                if (trace) Log.d(TAG, "← transfer $op id=$id")
                try {
                    thread.execute { step(Call(id) { core.resolve(id, answer) }) }
                } catch (_: RejectedExecutionException) {
                    // Closed meanwhile: nothing left to answer.
                }
            }
        } catch (_: RejectedExecutionException) {
            // Closing: the files' threads are gone, the core may not be yet (rule 1: answered all the same).
            try {
                thread.execute { step(Call(id) { core.resolve(id, failed("closed"), ByteArray(0)) }) }
            } catch (_: RejectedExecutionException) {
                // The core is gone too.
            }
        }
    }

    /** An upload's progress, to the listener on the core's thread as its other notes. */
    private fun sent(note: FilesNote.Sent) {
        try {
            thread.execute { if (!closed) listener.onFiles(note) }
        } catch (_: RejectedExecutionException) {
            // Closed meanwhile.
        }
    }

    /**
     * Runs a `compute` request (the login keys) off the core's thread, as the core sent it, and
     * resolves its answer on the core's thread. Neither the effect (it holds the password) nor the
     * answer (the keys) is logged or read here.
     */
    private fun runCompute(id: UInt, effect: String, bytes: ByteArray) {
        computing.execute {
            val started = System.nanoTime()
            val answer = try {
                compute(effect, bytes)
            } catch (e: InternalException) {
                fault("a computation failed", e)
                Message(failed("compute: ${e::class.simpleName}"), ByteArray(0))
            } catch (e: Exception) {
                Message(failed("compute: ${e::class.simpleName}"), ByteArray(0))
            }
            if (trace) Log.d(TAG, "computed id=$id in ${(System.nanoTime() - started) / 1_000_000} ms")
            try {
                thread.execute { step(Call(id) { core.resolve(id, answer) }) }
            } catch (_: RejectedExecutionException) {
                // Closed meanwhile: nothing left to answer.
            }
        }
    }

    companion object {
        private const val TAG = "EnsydoDriver"
        private const val SLOW_MS = 50L
        private const val PULL = "/sync/pull"

        /** An event's kind for the trace: its feature, event and screen, never what's in it. */
        /** What a held event fails with ([hold]): a local profile's tasks are moving. */
        const val HELD = "moving"

        /**
         * The call a held event's failure names: the sync engine's and the screens' by their event
         * (`write`), the others by their feature (`add`, `reminder`, `batch`, `lists`, …), as
         * their waits look for them.
         */
        internal fun heldCall(event: JSONObject): String = when (val feature = event.optString("feature")) {
            "sync", "screens" -> event.optString("event")
            else -> feature
        }

        private fun nameOf(event: JSONObject): String =
            listOf(event.optString("feature"), event.optString("event"), event.optJSONObject("key")?.optString("screen").orEmpty()).filter { it.isNotEmpty() }.joinToString(" ")

        /** How long closing waits for the storage requests still open, and how often it looks. */
        private const val STORE_CLOSE_MS = 5_000L
        private const val CLOSE_POLL_MS = 5L

        /** [closeAndWait]'s wait past [STORE_CLOSE_MS]: the core's step that runs while it's asked. */
        private const val CLOSE_SLACK_MS = 2_000L
        private const val ANSWER_DONE = """{"answer":"done"}"""

        /** Browse's screen key: the places, the Inbox among them. */
        const val BROWSE = """{"screen":"browse"}"""

        /** `Answer::Failed`, for developers (no content: [message] names a kind, never a value). */
        fun failed(message: String): String = JSONObject().put("answer", "failed").put("message", message).toString()
    }
}

/** A sync notification (`{"effect":"sync",…}`) as the app reads it, parsed on the core's thread. */
internal fun syncNote(op: JSONObject): SyncNote = when (op.optString("op")) {
    "status" -> SyncNote.Status(op.getString("status"), op.optString("error").ifEmpty { null }, op.optString("code").ifEmpty { null })
    "received" -> SyncNote.Received
    "done" -> {
        val call = op.optJSONObject("call")?.optString("call").orEmpty()
        val error = op.optString("error").takeIf { op.has("error") && !op.isNull("error") }
        // An Undo's end: the number it was sent with (the core's `undid`).
        val undid = op.optJSONObject("call")?.takeIf { it.has("undid") && !it.isNull("undid") }?.getLong("undid")
        val routine = call in ROUTINE_CALLS
        val ask = op.optJSONObject("call")?.let { AskNote.parse(it, failed = error != null) }
        when {
            // Ask's screens say their own errors.
            ask != null -> SyncNote.Ask(ask)
            // Send feedback's end: sent, kept, later or refused (one that couldn't start: later).
            // A crash's report: built, and sent or not.
            call == "report" -> op.getJSONObject("call").let { c ->
                SyncNote.Report(c.optJSONObject("report"), if (c.isNull("sent")) null else c.optBoolean("sent"))
            }
            call == "feedbackThreads" -> SyncNote.Threads(if (error != null) null else FeedbackThreads.parse(op.getJSONObject("call")))
            call == "feedback" -> SyncNote.Feedback(if (error != null) "later" else op.getJSONObject("call").optString("outcome", "later"))
            // A routine's write that failed: its screen says so (the web's `change_not_saved`).
            error != null && routine -> SyncNote.Checkin(op.getJSONObject("call").put("error", error).toString())
            // An Export's every end names it: one that failed says so.
            error != null && call == "lists" && op.getJSONObject("call").optString("export").isNotEmpty() -> SyncNote.ExportFailed
            // A Stop sharing that failed: the list moved, its people stay.
            error != null && call == "lists" && op.getJSONObject("call").optString("unshare").isNotEmpty() ->
                SyncNote.UnshareFailed(op.getJSONObject("call").getString("unshare"), error)
            // The view types' carry-over, on its every end: noted done only when it went through.
            call == "lists" && op.getJSONObject("call").optBoolean("movedViewTypes") -> SyncNote.ViewTypesMoved(error == null)
            error != null && call == "import" -> op.getJSONObject("call").let { c -> SyncNote.Imported(c.optInt("lists"), c.optInt("tasks"), error) }
            call == "keep" -> SyncNote.KeepCame(KeepMade.parse(op.getJSONObject("call")), error)
            error != null -> SyncNote.Failed(call, error, undid, batchIds(op), CommentChange.parse(op.optJSONObject("call")))
            call == "import" -> op.getJSONObject("call").let { c -> SyncNote.Imported(c.optInt("lists"), c.optInt("tasks")) }
            call == "add" -> op.getJSONObject("call").let { c -> if (c.isNull("id")) SyncNote.WriteDone else SyncNote.Added(c.getString("id")) }
            call == "write" -> SyncNote.WriteDone
            call == "sync" -> SyncNote.Synced
            call == "usage" -> op.getJSONObject("call").let { c -> SyncNote.Usage(c.optBoolean("ask"), if (c.isNull("choice")) null else c.getBoolean("choice")) }
            call == "plan" -> SyncNote.Plan(PlanView.parse(op.getJSONObject("call").getJSONObject("view")))
            call == "guide" -> op.getJSONObject("call").let { c -> SyncNote.Guide(c.optJSONObject("state"), c.optJSONObject("ended")) }
            call == "tips" -> op.getJSONObject("call").let { c -> SyncNote.Tips(c.optJSONArray("due")?.let { a -> List(a.length()) { a.getString(it) } }.orEmpty(), c.optBoolean("allowed"), c.optString("explain").ifEmpty { null }) }
            routine -> SyncNote.Checkin(op.getJSONObject("call").toString())
            // An Archive's or Delete's end offers its Undo; a Create's opens the list it made, a Duplicate's both;
            // an Export's carries its file.
            call == "lists" -> op.getJSONObject("call").let { c ->
                c.optJSONObject("exported")?.let { SyncNote.Exported(it.getString("kind"), it.getString("name"), it.getString("text")) }
                    ?: c.optString("made").takeIf { c.optBoolean("madeInbox") && it.isNotEmpty() }?.let(SyncNote::InboxMade)
                    ?: UndoToast.parse(c.optJSONObject("undo"), call)?.let { SyncNote.Undoable(it, c.optString("made").ifEmpty { null }) }
                    ?: c.optString("made").ifEmpty { null }?.let { SyncNote.ListsDone(it, c.optBoolean("madeArea"), c.optBoolean("madeFilter")) }
                    ?: c.optString("added").ifEmpty { null }?.let(SyncNote::SectionAdded)
                    ?: SyncNote.Ended(call, undid)
            }
            call == "batch" -> UndoToast.parse(op.getJSONObject("call").optJSONObject("undo"), call)
                ?.let(SyncNote::Undoable) ?: SyncNote.Ended(call, undid, batchIds(op))
            call.isNotEmpty() -> SyncNote.Ended(call)
            else -> SyncNote.Other
        }
    }
    "pushSoon" -> SyncNote.PushSoon
    "firstSync" -> SyncNote.FirstSync(op.optBoolean("on"), op.optLong("pulled"))
    "importProgress" -> SyncNote.ImportProgress(op.optInt("count"), op.optInt("total"))
    "leftOut" -> SyncNote.LeftOut(op.optString("code"))
    "warn" -> SyncNote.Warn(op.optString("message"))
    else -> SyncNote.Other
}

/** The records a batch call names (its `ids`), none for another call. */
private fun batchIds(op: JSONObject): List<String> {
    val call = op.optJSONObject("call")?.takeIf { it.optString("call") == "batch" } ?: return emptyList()
    val ids = call.optJSONArray("ids") ?: return emptyList()
    return List(ids.length()) { ids.getString(it) }
}

/** The routines' calls: their ends go to the routine screens ([SyncNote.Checkin]). */
private val ROUTINE_CALLS = setOf("checkin", "routineSet", "routineJoined", "routineSaved", "routineMoved", "routineShared", "routineCategory", "routineLeft")

/** A flow's end (`result` of `{"op":"done"}`, the core's `Outcome`) as an [AccountNote]; on the core's thread. */
/** A JSON object of strings (the core's id maps); empty for none. */
private fun stringMap(o: JSONObject?): Map<String, String> = o?.keys()?.asSequence()?.associateWith { o.getString(it) } ?: emptyMap()

internal fun accountResult(result: JSONObject): AccountNote = when (result.optString("outcome")) {
    "signedIn" -> AccountNote.SignedIn(
        result.getString("userId"),
        result.getString("token"),
        result.optString("device").ifEmpty { null },
        result.optString("recoveryKey").ifEmpty { null },
        result.optJSONObject("revoked")?.let { Revoked(it.optInt("apiKeys"), it.optInt("agents"), it.optInt("passkeys")) },
        backupLeft = if (result.has("backupLeft")) result.getInt("backupLeft") else null,
    )
    "passkeySignedIn" -> AccountNote.SignedIn(result.getString("userId"), result.getString("token"), null, email = result.getString("email"))
    "handoffAsked" -> AccountNote.HandoffAsked(result.getString("url"))
    "handedOver" -> AccountNote.SignedIn(result.getString("userId"), result.getString("token"), null, email = result.getString("email"))
    "methods" -> AccountNote.Methods(
        result.optBoolean("signup"),
        result.optBoolean("inviteOnly"),
        result.optBoolean("reset"),
    )
    "codeSent" -> AccountNote.CodeSent(result.optBoolean("sent"))
    "invitation" -> result.optJSONObject("invitation").let { i ->
        if (i == null) {
            AccountNote.Invitation(found = false)
        } else {
            AccountNote.Invitation(true, i.optString("from").takeUnless { i.isNull("from") || it.isEmpty() }, i.optString("email"))
        }
    }
    "twoStep" -> AccountNote.TwoStep(result.getString("challenge"))
    "needsRecoveryKey" -> AccountNote.NeedsRecoveryKey(result.optString("reason") == "passphrase")
    "linkApproved" -> AccountNote.LinkApproved(result.getBoolean("approved"))
    "linkAsked" -> AccountNote.LinkAsked(result.getString("url"))
    "linkWaiting" -> AccountNote.LinkWaiting(result.getBoolean("expired"))
    "unlocked" -> AccountNote.Unlocked(result.getBoolean("unlocked"))
    "signedOut" -> AccountNote.SignedOut
    "deleted" -> AccountNote.Deleted
    "safetyCode" -> AccountNote.SafetyCode(result.getString("code"))
    "resetMailed" -> AccountNote.ResetMailed
    "resetCheck" -> AccountNote.ResetCheck(result.optString("step"), result.optBoolean("twoStep"), result.optInt("passkeys"))
    "passwordChanged" -> AccountNote.PasswordChanged
    "recoveryKey" -> AccountNote.NewRecoveryKey(result.getString("recoveryKey"))
    "recoveryKeySaved" -> AccountNote.RecoveryKeySaved
    "recoveryKeyChecked" -> AccountNote.RecoveryKeyChecked(result.getBoolean("right"))
    "recoveryCheck" -> AccountNote.RecoveryCheck(result.getBoolean("due"))
    "backupState" -> AccountNote.BackupState(result.getBoolean("recoveryKnown"))
    "backupWritten" -> AccountNote.BackupWritten(result.getInt("records"), result.getInt("skipped"))
    "backupOpened" -> AccountNote.BackupOpened
    "restored" -> AccountNote.Restored(
        result.getInt("restored"),
        result.getInt("unchanged"),
        result.getInt("skipped"),
        result.optInt("inDrafts"),
        stringMap(result.optJSONObject("spaces")),
        stringMap(result.optJSONObject("items")),
    )
    "emailStatus" -> AccountNote.EmailStatus(result.getBoolean("verified"), if (result.isNull("email")) "" else result.optString("email"))
    "emailChanged" -> AccountNote.EmailChanged(result.getString("email"))
    "emailConfirmed" -> AccountNote.EmailConfirmed
    "reminderEmails" -> AccountNote.ReminderEmails(com.ensydo.nativeapp.screens.settings.ReminderEmails.parse(result))
    "reminderEmailsSet" -> AccountNote.ReminderEmailsSet(result.getBoolean("on"))
    "telemetry" -> AccountNote.Telemetry(
        result.getBoolean("available"),
        result.getBoolean("on"),
        if (result.has("usageStats")) result.getBoolean("usageStats") else null,
    )
    "sessions" -> AccountNote.Sessions(Devices.parse(result.getJSONObject("devices")))
    "revoked" -> AccountNote.SessionsEnded(result.optLong("ended"))
    "instance" -> AccountNote.Instance(InstanceInfo.parse(result.getJSONObject("info")))
    "failed" -> AccountNote.Failed(
        result.optString("code").ifEmpty { "failed" },
        if (result.has("count")) result.optInt("count") else null,
        result.optString("step").ifEmpty { null },
        if (result.has("status")) result.optInt("status") else null,
    )
    in com.ensydo.nativeapp.ui.account.PasskeyEnd.OUTCOMES ->
        AccountNote.Passkeys(com.ensydo.nativeapp.ui.account.PasskeyEnd.parse(result))
    in LOCAL_OUTCOMES -> localNote(result)
    in com.ensydo.nativeapp.ui.account.TwoStepEnd.OUTCOMES ->
        AccountNote.TwoStepSettings(com.ensydo.nativeapp.ui.account.TwoStepEnd.parse(result))
    else -> AccountNote.Other
}

/**
 * Where a `ServerOp.Fetch` goes, and whether with the session: its `server` (Send feedback's,
 * the app's default server) when it names one, and then never with the session's token;
 * else the session's server, without the token when it's `anonymous` (the usage statistics).
 */
internal fun fetchTarget(request: JSONObject): Pair<String?, Boolean> {
    val server = request.optString("server").takeIf { request.has("server") && !request.isNull("server") && it.isNotEmpty() }
    return server to (server == null && !request.optBoolean("anonymous"))
}
