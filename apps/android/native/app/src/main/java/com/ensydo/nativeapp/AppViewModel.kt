package com.ensydo.nativeapp

import com.ensydo.app.TodayWidget
import com.ensydo.nativeapp.ask.Ask
import com.ensydo.nativeapp.ask.AskNote
import com.ensydo.nativeapp.ask.AskOutcome
import com.ensydo.nativeapp.lock.AppLock
import com.ensydo.nativeapp.movein.MoveTrace
import com.ensydo.nativeapp.widget.GlanceBook
import com.ensydo.nativeapp.widget.GlanceWatch
import com.ensydo.nativeapp.widget.ListGlanceWatch
import com.ensydo.nativeapp.core.LostStores
import com.ensydo.nativeapp.core.LostStoreException
import com.ensydo.nativeapp.core.Aside
import com.ensydo.nativeapp.core.MoveGate
import com.ensydo.nativeapp.guide.Guide
import com.ensydo.nativeapp.guide.GuideDraft
import com.ensydo.nativeapp.movein.OldCopy
import com.ensydo.nativeapp.plan.PlanView
import com.ensydo.nativeapp.plan.TrialStart
import com.ensydo.nativeapp.tips.Tips
import com.ensydo.nativeapp.ui.AreaMove
import com.ensydo.nativeapp.ui.openInBrowser
import com.ensydo.nativeapp.ui.Beside
import com.ensydo.nativeapp.ui.CommentEdit
import com.ensydo.nativeapp.ui.GUIDE_CALL
import com.ensydo.nativeapp.ui.GUIDE_DONE_AWAY
import com.ensydo.nativeapp.ui.UnshareFailed
import com.ensydo.nativeapp.ui.subtaskEvent
import com.ensydo.nativeapp.ui.CalendarSpot
import com.ensydo.nativeapp.ui.CardCalendar
import com.ensydo.nativeapp.ui.ChecklistTap
import android.app.Application
import android.content.Context
import androidx.annotation.VisibleForTesting
import androidx.core.content.FileProvider
import android.net.ConnectivityManager
import android.net.NetworkCapabilities
import android.net.Network
import android.os.Bundle
import android.os.SystemClock
import android.util.Log
import androidx.compose.runtime.Immutable
import androidx.lifecycle.AndroidViewModel
import androidx.lifecycle.SavedStateHandle
import androidx.lifecycle.viewModelScope
import com.ensydo.nativeapp.screens.updates.ActivityWatch
import com.ensydo.nativeapp.screens.tags.TagPageNav
import com.ensydo.nativeapp.screens.routines.ShareAsks
import com.ensydo.nativeapp.screens.filters.FilterEditorHost
import com.ensydo.nativeapp.screens.routines.RoutineEditorHost
import com.ensydo.nativeapp.screens.list.DropSlot
import com.ensydo.nativeapp.screens.list.PrefsListStore
import com.ensydo.nativeapp.screens.list.UNPINS
import com.ensydo.nativeapp.screens.smart.ColumnDrop
import com.ensydo.nativeapp.screens.smart.PrefsSmartLookStore
import com.ensydo.nativeapp.core.Downloads
import com.ensydo.nativeapp.core.SyncLimit
import com.ensydo.nativeapp.core.nextSyncLimit
import com.ensydo.nativeapp.core.plainHttpRefused
import com.ensydo.nativeapp.core.typedServer
import com.ensydo.nativeapp.core.syncLimit
import com.ensydo.nativeapp.core.AccountNote
import com.ensydo.nativeapp.core.LocalMove
import com.ensydo.nativeapp.core.LocalMoves
import com.ensydo.nativeapp.core.MoveInvite
import com.ensydo.nativeapp.core.LocalTasksAsk
import com.ensydo.nativeapp.core.LocalCounts
import com.ensydo.nativeapp.ui.Picked
import com.ensydo.nativeapp.ui.dates.OtherReminder
import com.ensydo.nativeapp.ui.dates.OtherWheel
import com.ensydo.nativeapp.ui.QuickMark
import com.ensydo.nativeapp.ui.dates.WhenEdit
import com.ensydo.nativeapp.ui.dates.WhenReading
import com.ensydo.nativeapp.core.BrowseModel
import com.ensydo.nativeapp.core.DeviceKeys
import com.ensydo.nativeapp.core.CalendarWake
import com.ensydo.nativeapp.core.Driver
import com.ensydo.nativeapp.feedback.FeedbackDraft
import com.ensydo.nativeapp.feedback.FeedbackSend
import com.ensydo.nativeapp.feedback.FeedbackShots
import com.ensydo.nativeapp.feedback.FeedbackThreads
import com.ensydo.nativeapp.feedback.feedbackEvent
import com.ensydo.nativeapp.feedback.Crashes
import com.ensydo.nativeapp.store.FirstStart
import com.ensydo.nativeapp.store.PlayReferrer
import com.ensydo.nativeapp.store.ReviewPrompt
import com.ensydo.nativeapp.feedback.ReportAsk
import com.ensydo.nativeapp.feedback.ReportPlan
import com.ensydo.nativeapp.feedback.ReportState
import com.ensydo.nativeapp.feedback.reportEvent
import com.ensydo.nativeapp.ui.DEFAULT_SERVER
import com.ensydo.nativeapp.meaning.MeaningFiles
import com.ensydo.nativeapp.meaning.MeaningHub
import com.ensydo.nativeapp.meaning.MeaningRunner
import com.ensydo.nativeapp.core.DriverListener
import com.ensydo.nativeapp.core.FilesHub
import com.ensydo.nativeapp.core.FilesNote
import com.ensydo.nativeapp.core.OpenedFiles
import com.ensydo.nativeapp.core.TakenFiles
import com.ensydo.nativeapp.core.Transfers
import com.ensydo.nativeapp.core.Http
import com.ensydo.nativeapp.core.OffMain
import com.ensydo.nativeapp.screens.onboarding.GetStartedViewModel
import com.ensydo.nativeapp.screens.onboarding.StartWay
import com.ensydo.nativeapp.screens.onboarding.StartWays
import com.ensydo.nativeapp.screens.onboarding.fetchStartWays
import com.ensydo.nativeapp.core.PasskeyHost
import com.ensydo.nativeapp.core.Revoked
import com.ensydo.nativeapp.core.Session
import com.ensydo.nativeapp.core.ScreenHub
import com.ensydo.nativeapp.core.SyncNote
import com.ensydo.nativeapp.core.SyncPoll
import com.ensydo.nativeapp.core.ClosedLimit
import com.ensydo.nativeapp.core.SyncStream
import com.ensydo.nativeapp.core.Unanswered
import com.ensydo.nativeapp.core.UndoToast
import com.ensydo.nativeapp.links.HeldLink
import com.ensydo.nativeapp.links.LinkOpener
import com.ensydo.nativeapp.links.linkServer
import com.ensydo.nativeapp.links.putOnClipboard
import com.ensydo.nativeapp.nav.LastView
import com.ensydo.nativeapp.nav.Nav
import com.ensydo.nativeapp.nav.Route
import com.ensydo.nativeapp.ui.PullHints
import com.ensydo.nativeapp.nav.RouteCode
import com.ensydo.nativeapp.nav.listRoute
import com.ensydo.nativeapp.nav.shown
import com.ensydo.nativeapp.push.Wake
import com.ensydo.nativeapp.reading.Brake
import com.ensydo.nativeapp.reading.FileTexts
import com.ensydo.nativeapp.reading.PictureReader
import com.ensydo.nativeapp.reminders.AlarmBook
import com.ensydo.nativeapp.ui.account.AccountSettingsState
import com.ensydo.nativeapp.ui.account.DeviceLinkAsk
import com.ensydo.nativeapp.ui.account.LinkPhase
import com.ensydo.nativeapp.ui.account.LinkResult
import com.ensydo.nativeapp.ui.account.LinkTake
import com.ensydo.nativeapp.ui.account.openedLinkAsk
import com.ensydo.nativeapp.ui.account.LinkShown
import com.ensydo.nativeapp.ui.account.Qr
import com.ensydo.nativeapp.ui.account.DeviceRow
import com.ensydo.nativeapp.ui.account.DevicesError
import com.ensydo.nativeapp.ui.account.EmailChange
import com.ensydo.nativeapp.ui.account.emailMoved
import com.ensydo.nativeapp.ui.account.Handover
import com.ensydo.nativeapp.ui.account.Telemetry
import com.ensydo.nativeapp.ui.account.TwoStepAction
import com.ensydo.nativeapp.ui.account.TwoStepFlows
import com.ensydo.nativeapp.ui.account.PasskeyAction
import com.ensydo.nativeapp.ui.account.PasskeyEnd
import com.ensydo.nativeapp.ui.account.PasskeyFlows
import com.ensydo.nativeapp.ui.account.NewRecoveryKeyState
import com.ensydo.nativeapp.ui.account.RecoveryKeyActionsVm
import com.ensydo.nativeapp.backup.BackupFolder
import com.ensydo.nativeapp.backup.BackupHold
import com.ensydo.nativeapp.backup.BackupUi
import com.ensydo.nativeapp.backup.BackupWork
import com.ensydo.nativeapp.backup.BackupZip
import com.ensydo.nativeapp.backup.KeyFor
import com.ensydo.nativeapp.backup.PickedFile
import com.ensydo.nativeapp.backup.RestoreSyncOfferView
import com.ensydo.nativeapp.backup.RestoreUi
import com.ensydo.nativeapp.backup.backupName
import com.ensydo.nativeapp.backup.offersSyncAfterRestore
import com.ensydo.nativeapp.ui.account.RecoveryCheckActions
import com.ensydo.nativeapp.ui.account.RecoveryCheckState
import com.ensydo.nativeapp.ui.account.RecoveryUnsaved
import com.ensydo.nativeapp.reminders.AlarmsModel
import com.ensydo.nativeapp.reminders.BackgroundSync
import com.ensydo.nativeapp.reminders.Notices
import com.ensydo.nativeapp.reminders.PendingActions
import com.ensydo.nativeapp.reminders.ReminderActions
import com.ensydo.nativeapp.reminders.SyncNotice
import com.ensydo.nativeapp.reminders.SyncWork
import java.time.DayOfWeek
import java.time.ZoneId
import java.time.temporal.WeekFields
import java.util.Locale
import java.util.concurrent.Executors
import java.util.concurrent.atomic.AtomicBoolean
import java.util.concurrent.atomic.AtomicReference
import kotlin.concurrent.withLock
import kotlinx.coroutines.CompletableDeferred
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.CoroutineStart
import kotlinx.coroutines.SupervisorJob
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.Job
import kotlinx.coroutines.async
import kotlinx.coroutines.NonCancellable
import com.ensydo.nativeapp.screens.bins.Purges
import com.ensydo.nativeapp.screens.share.SharingDone
import com.ensydo.nativeapp.screens.history.DRAFT_KEPT_CALL
import com.ensydo.nativeapp.screens.history.KeptDraft
import com.ensydo.nativeapp.screens.history.draftKeptToast
import kotlinx.coroutines.async
import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.ExperimentalCoroutinesApi
import kotlinx.coroutines.flow.MutableSharedFlow
import kotlinx.coroutines.flow.asSharedFlow
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.asStateFlow
import kotlinx.coroutines.flow.SharingStarted
import kotlinx.coroutines.flow.distinctUntilChanged
import kotlinx.coroutines.flow.drop
import kotlinx.coroutines.flow.filterNotNull
import kotlinx.coroutines.flow.first
import kotlinx.coroutines.flow.map
import kotlinx.coroutines.flow.mapLatest
import kotlinx.coroutines.flow.stateIn
import kotlinx.coroutines.flow.update
import kotlinx.coroutines.delay
import kotlinx.coroutines.launch
import kotlinx.coroutines.runBlocking
import kotlinx.coroutines.sync.Mutex
import kotlinx.coroutines.sync.withLock
import kotlinx.coroutines.withContext
import kotlinx.coroutines.withTimeoutOrNull
import kotlinx.coroutines.yield
import org.json.JSONArray
import org.json.JSONObject
import uniffi.ensydo_core_uniffi.Core
import uniffi.ensydo_core_uniffi.SqliteStore
import com.ensydo.nativeapp.screens.search.SearchStore
import com.ensydo.nativeapp.store.AppUpdate
import com.ensydo.nativeapp.store.UpdateOffer
import com.ensydo.nativeapp.capture.KeptShares
import com.ensydo.nativeapp.capture.QuickAddAsk
import com.ensydo.nativeapp.capture.QuickAddNotice
import com.ensydo.nativeapp.capture.QuickAdds
import com.ensydo.nativeapp.capture.SharedIn
import com.ensydo.nativeapp.capture.TodayCount
import com.ensydo.nativeapp.capture.ShareTarget
import com.ensydo.nativeapp.core.ColdStart
import com.ensydo.nativeapp.core.CoreDied
import com.ensydo.nativeapp.core.CoreLibrary
import com.ensydo.nativeapp.core.rust
import com.ensydo.nativeapp.core.Kept
import com.ensydo.nativeapp.core.PasskeyCeremony
import com.ensydo.nativeapp.core.ServerFound
import com.ensydo.nativeapp.ui.Icons
import com.ensydo.nativeapp.core.StartMarks
import com.ensydo.nativeapp.core.lookForServer
import com.ensydo.nativeapp.screens.list.deviceLook
import com.ensydo.nativeapp.screens.list.listKey
import com.ensydo.nativeapp.screens.list.listWindow
import com.ensydo.nativeapp.screens.list.viewTypesMoveEnded
import com.ensydo.nativeapp.screens.list.withPreset
import com.ensydo.nativeapp.watch.WatchLink
import com.ensydo.nativeapp.watch.WatchModel
import com.ensydo.nativeapp.watch.WatchView
import uniffi.ensydo_core_uniffi.joinLink
import uniffi.ensydo_core_uniffi.deviceLink
import uniffi.ensydo_core_uniffi.ScannedLink
import uniffi.ensydo_core_uniffi.scanDeviceLink
import uniffi.ensydo_core_uniffi.qrCode
import uniffi.ensydo_core_uniffi.linksToTitle
import uniffi.ensydo_core_uniffi.markdownParse
import uniffi.ensydo_core_uniffi.markdownSerialize
import uniffi.ensydo_core_uniffi.resetLink
import uniffi.ensydo_core_uniffi.loginRedirect
import java.io.File
import com.ensydo.shared.Passkeys

enum class Phase { Starting, SignedOut, Ready }

/**
 * A kept move that can't be read, or whose tasks can't come back ([UiState.keptMove]): [broken] for
 * good; [open]: the profile kept here may be opened as it is; [bound]: they can't come back because
 * the store holds another profile's or an account's key (`restoreLocal`'s `bound`).
 */
@Immutable
data class KeptMove(val broken: Boolean, val open: Boolean, val bound: Boolean = false)

/** How an account left this phone because the person asked for it (the web's `loggedOut` and `accountDeleted`). */
enum class LeftAccount { LoggedOut, Deleted }

/**
 * The app's own state, as an immutable snapshot: the session, the open list's id, sync and
 * sign-in. What a screen lists comes from the core's screen for it (`screens/`), never from here.
 */
@Immutable
data class UiState(
    val phase: Phase = Phase.Starting,
    val session: Session? = null,
    /** The open list (a space): where quick add adds, and the card's list when a task names none. */
    val spaceId: String? = null,
    /** The sync engine's status: `idle`, `syncing` or `error`. */
    val syncStatus: String = "idle",
    val syncError: String? = null,
    /** When a sync last worked on this device (ms), also in the background; null: none yet, or not read yet. */
    val lastSynced: Long? = null,
    /** The server's limit (or its refusal of this version) the last sync ran into, until a sync gets through. */
    val syncLimit: SyncLimit? = null,
    /** The limit's banner was closed (its ×), until a sync runs into a limit again (the web's `feedback.clear`, then `warn`). */
    val syncNoticeClosed: Boolean = false,
    /** The server of the signed-in browser whose Play link installed the app: its sign-in offers Continue with the browser first. */
    val fromBrowser: String? = null,
    /** The browser was asked to sign this app in: its page shows, until that's done or left ([AppViewModel.leaveBrowser]). */
    val browserAsked: Boolean = false,
    /** The question whether to share anonymous usage statistics shows (the core's `usage` said it's due), until it's answered. */
    val usageOffer: Boolean = false,
    /** The start screen's restore is in where sync is sold: Start syncing is offered once, until it's tapped or closed (the web's `offerSyncAfterRestore`). */
    val restoreSyncOffer: Boolean = false,
    /** The start screen's restore left attachments out (couldn't be restored): said with its offer, or alone, until it's closed. */
    val restoreFilesFailed: Int = 0,
    /** The plan as the core says it (`Call::Plan`): its banners and Settings › Plan; null until it has. */
    val plan: PlanView? = null,
    /** The free trial's start is on its way (Settings › Plan's button). */
    val trialStarting: Boolean = false,
    /** The last start of the free trial failed. */
    val trialFailed: Boolean = false,
    /** The feedback sent from this device, with the team's replies. */
    val feedbackThreads: FeedbackThreads = FeedbackThreads(),
    /** A newer version of the app, offered in the account menu ([AppUpdate]); null: none known. */
    val update: UpdateOffer? = null,
    /** This device's first sync is on its way (the core's `firstSync`): the records it pulled so far; null once through, or none. */
    val firstSyncPulled: Long? = null,
    val signingIn: Boolean = false,
    val signInError: String? = null,
    /** What was just done to the account that was here: the start screen says it, until the next way in. */
    val leftAccount: LeftAccount? = null,
    /** A change made while logging out came too late to be saved: the start screen says so with [leftAccount]. */
    val changeNotSaved: Boolean = false,
    /**
     * Signed out although this device keeps a local profile (its start failed: the core or the
     * keystore). The start screen then only offers to open it again: a log-in would bind the store
     * to an account's key over the profile's, and its tasks would be lost (VGdZPQAR's review).
     */
    val keptLocal: Boolean = false,
    /**
     * Sync my devices or Log in, tapped over the local profile kept here ([AppViewModel.startWith]):
     * it opens and its tasks leave the store first (`sync.start`), then this way's sheet does.
     */
    val startWay: StartWay? = null,
    /** The ways with an account the start screen offers, once decided ([AppViewModel.askStartWays]); null until then. */
    val startWays: StartWays? = null,
    /**
     * A Start syncing's kept move that can't be read (`sync.start`): nothing starts over it. The
     * start screen says so, and offers its Delete (the word typed) and, with the profile kept
     * here ([KeptMove.open]), opening the profile as its store holds it.
     */
    val keptMove: KeptMove? = null,
    /** Start syncing left the profile's tasks kept aside (`sync.start`): the start screen offers to go back too. */
    val localMoving: Boolean = false,
    /** After a log-in, what to do with the profile's tasks (`sync.local-tasks-choice`). */
    val localTasks: LocalTasksAsk? = null,
    /**
     * The profile's tasks go into the account once it's online (an Add answered for it failed only
     * for the network): the account sheet says so, nothing covers the app ([LocalMove.Host.waiting]).
     */
    val localWaiting: LocalCounts? = null,
    /** This many attachments of a moved profile are still on their way into the account (`sync.start`): the account sheet says so. */
    val localFilesWaiting: Int = 0,
    /** Start syncing (or Delete everything during it) couldn't go on: the code, until seen; the profile stays as it was. */
    val localMoveError: String? = null,
    /** Start syncing asks first: this many comment drafts not sent would be lost (`sync.start`). */
    val unsentComments: Int? = null,
    /**
     * Start syncing packs the profile and clears its store (`sync.start`): the app says its tasks
     * are moving and takes no taps, and nothing new is written ([LocalMove.Host.moving]).
     */
    val localMoveBusy: Boolean = false,
    /** The Inbox's list (its space id) once the core's Browse named it; until then the account's id. */
    val inboxId: String? = null,
    /** The sign-in asks for its second step's code. */
    val twoStep: Boolean = false,
    /** The password signed in but doesn't open the data: the recovery key's step, and why. */
    val recoverKey: RecoverAsk? = null,
    /** This phone asks an unlocked device to unlock it instead: its link and QR code. */
    val linkShown: LinkShown? = null,
    /** A device link this phone was opened with: asking before it unlocks that device. */
    val deviceLinkAsk: DeviceLinkAsk? = null,
    /** The core's Browse: the Inbox and the lists, with their names. */
    val browse: BrowseModel? = null,
    /** A list page has its first content (the core's list screen is Ready). */
    val pagePainted: Boolean = false,
    /** Signing in creates an account (its "Create account" mode). */
    val signingUp: Boolean = false,
    /** [signingUp] only asks the server what it offers so far: Back gives that up ([AppViewModel.toSignIn]). */
    val askingSignUp: Boolean = false,
    /** Sign-up's second step: the code mailed to this address. */
    val signUpCodeTo: String? = null,
    /** A sign-up's new recovery key, shown once until the user says it's saved. */
    val recoveryKey: RecoveryKey? = null,
    /** "Log out?" is asked ([AppViewModel.askLogout]). */
    val logoutAsk: Boolean = false,
    /** Logging out: the core is syncing and ending the session. */
    val loggingOut: Boolean = false,
    /** The log-out stopped at changes that haven't reached the server: how many (the dialog's "Log out anyway?"). */
    val logoutUnsynced: Int? = null,
    /** An invitation the app was opened with (a join link), until an account signs in or it's put aside. */
    val join: Join? = null,
    /** A join link came while an account is signed in (log out first, the web's `join_signed_in`) or a local profile is kept ([localProfile]). */
    val joinSignedIn: Boolean = false,
    /** A link that would take the app to another server than its own: asked first (BaHoIE74). */
    val linkAsk: LinkAsk? = null,
    /** "Forgot password?" on a server that mails reset links: its form, then "Check your email". */
    val forgot: Forgot? = null,
    /** "Forgot password?" on a server that can't mail: the sheet says to ask its admin. */
    val forgotAdmin: Boolean = false,
    /** A reset link the app was opened with, until the new password is set or the link fails. */
    val reset: Reset? = null,
    /** A reset link came while an account is signed in (log out first) or a local profile is kept ([localProfile]). */
    val resetSignedIn: Boolean = false,
    /** What a password reset ended besides the sessions, to say once signed in. */
    val revoked: Revoked? = null,
    /** Settings › Account: the email's confirmation and the password change. */
    val accountSettings: AccountSettingsState = AccountSettingsState(),
    /** The recovery key check: its offer and its dialog. */
    val recoveryCheck: RecoveryCheckState = RecoveryCheckState(),
    /** Settings › Your data's backup: the local profile's key known, a download under way, how the last one ended. */
    val backup: BackupUi = BackupUi(),
    /** Restoring a backup: the start screen's (a new local profile) or Your data's (merged in). */
    val restore: RestoreUi = RestoreUi(),
) {
    /** The open list's tasks are on screen as stored: what the cold-start metric waits for. */
    val listPainted: Boolean get() = phase == Phase.Ready && pagePainted

    /**
     * A profile on this device only, open or kept: no account here, so Settings leaves out what
     * needs one, and a link that does says to delete the profile or move it to an account first.
     */
    val localProfile: Boolean get() = keptLocal || session?.local == true

    /** The question about the profile's tasks, once a new account's recovery key is saved: it would cover the only copy. */
    val localTasksNow: LocalTasksAsk? get() = localTasks.takeIf { recoveryKey == null }

    /** Whether the Inbox is here: as the core's Browse has it, or as it was at the last start until that's known. */
    val inboxHere: Boolean get() = if (browse != null) browse.inbox != null else inboxId != null
}

/**
 * An invitation the app was opened with (the core's `join_link`): its server and token, then what
 * the server said of it (`invitation`): who sent it ([from]), to which address ([email]), or that
 * it was used, expired or withdrawn ([expired]). The token stays out of logs.
 */
@Immutable
data class Join(
    val server: String,
    val token: String,
    val from: String? = null,
    val email: String = "",
    val expired: Boolean = false,
) {
    /** The server as the sheet names it: its origin without the scheme (the web's `new URL(server).host`). */
    val host: String get() = server.substringAfter("://")

    override fun toString() = "Join($server, expired=$expired)"
}

/**
 * A join link, a [reset] link, or the Play link the app was installed from ([login]: no invitation,
 * a browser signed in there) that leads to another server than the app's: any page or app can make one, and a password typed after it goes there. Nothing is sent to [server] before a yes.
 * [local]: a join link opened over a local profile, asked about on any server, as it would make an
 * account there and move the profile's tasks into it (the web's `askJoin`, ZOF216ix).
 */
@Immutable
data class LinkAsk(val server: String, val reset: Boolean = false, val login: Boolean = false, val local: Boolean = false) {
    /** The server's origin without the scheme, whole. */
    val host: String get() = server.substringAfter("://")

    companion object {
        /** The server the app signs in to unless another one is typed. */
        const val HOME = com.ensydo.nativeapp.ui.DEFAULT_SERVER

        /** What to ask for a link to [server]; null: the app's own, nothing to ask. */
        fun of(server: String, reset: Boolean = false, login: Boolean = false): LinkAsk? =
            if (server == HOME) null else LinkAsk(server, reset, login)
    }
}

/**
 * "Forgot password?" on [server]: the address typed, the one the link went to once it went
 * ([sentTo]), and the seconds until it may go again ([resendIn], the web's `resendIn`).
 */
@Immutable
data class Forgot(val server: String, val email: String = "", val sentTo: String? = null, val resendIn: Int = 0)

/** Where a password reset is (the web's ResetPassword steps). */
enum class ResetStep {
    /** Asking the server what the link needs. */
    Checking,

    /** That question failed (offline): try again. */
    CheckFailed,

    /** The account has data: its recovery key first. */
    Key,

    /** The new password (with the data kept, or an account without data). */
    Password,

    /** No recovery key: the data goes, and the account carries on empty. */
    StartOver,
}

/**
 * A reset link the app was opened with (the core's `reset_link`): where, for whom, and what the
 * server said it needs ([twoStep]: the authenticator's code too). [keyKept]: the recovery key
 * opened the data, so the new password keeps it. The token stays out of logs.
 */
@Immutable
data class Reset(
    val server: String,
    val token: String,
    val email: String,
    val step: ResetStep = ResetStep.Checking,
    val twoStep: Boolean = false,
    val keyKept: Boolean = false,
    /** How many of the account's passkeys can unlock: the key step offers "Use a passkey instead". */
    val passkeys: Int = 0,
    /** A passkey opened the data ([keyKept] too): the new password keeps it (`resetPassword`'s `passkey`). */
    val viaPasskey: Boolean = false,
) {
    /**
     * At the core's [step] (`key`, `password`, or `code`: the password with the authenticator's
     * code); another name keeps the step.
     */
    fun at(step: String, twoStep: Boolean = this.twoStep): Reset = when (step) {
        "key" -> copy(step = ResetStep.Key, keyKept = false, viaPasskey = false, twoStep = twoStep)
        "password" -> copy(step = ResetStep.Password, twoStep = twoStep)
        "code" -> copy(step = if (this.step == ResetStep.StartOver) ResetStep.StartOver else ResetStep.Password, twoStep = true)
        else -> copy(twoStep = twoStep)
    }

    override fun toString() = "Reset($server, $step)"
}

/**
 * The recovery key's step of a sign-in whose password doesn't open the data: [passphrase], a
 * passphrase from before wraps it; else the server's admin set the password anew.
 */
@Immutable
data class RecoverAsk(val passphrase: Boolean)

/** A recovery key to show once; never logged (its `toString` leaves it out) nor kept. */
@Immutable
class RecoveryKey(val value: String) {
    override fun toString() = "RecoveryKey"
}

/**
 * A list's Export, its file made by the core, to save where the user picks ([kind] `json` or
 * `csv`, [name] the core's, with its extension); [asked] once the picker was opened for it, so a
 * rotation doesn't open it again. The file's text stays in the view model.
 */
@Immutable
data class ExportAsk(val name: String, val kind: String, val asked: Boolean = false)

/**
 * The app's state over the Rust core (ensydo-core through ensydo-core-uniffi). It turns taps into
 * the core's events and the driver's notifications into [UiState]; it holds no task logic of its own.
 *
 * A cold start opens the view shown last from local storage before anything touches the network: the
 * storage key and the session come out of the Keystore, the store opens, the list is read and
 * drawn, the core unlocks from its device copy, and only then does the sync engine open and sync
 * in the background (AGENTS.md, "The app always works offline").
 */
class AppViewModel(app: Application, saved: SavedStateHandle) : AndroidViewModel(app) {
    constructor(app: Application) : this(app, SavedStateHandle())

    /** Settings › Account › Two-factor authentication: its flows run as the section's others ([accountFlow]). */
    // @feature:account.two-step
    val twoStepSettings = TwoStepFlows { action, started, event -> accountFlow(Flow.TwoStep(action), { started(); it }, event) }

    /** Settings › Account › Passkeys: its flows run as the section's others ([accountFlow]). */
    // @feature:account.passkeys
    val passkeySettings = PasskeyFlows { action, started, event ->
        val host = serverHost()
        accountFlow(Flow.Passkey(action), { started(); it }) { at -> event(at).apply { if (action.ceremony) put("serverHost", host) } }
    }

    /**
     * The host of the server this core talks to (`serverHost` of every passkey ceremony), lower-cased
     * as a browser's: the core asks only for an RP ID that is it or a domain above it.
     */
    private fun serverHost(): String = http?.host.orEmpty().lowercase()

    private val _states = MutableStateFlow(UiState())

    /** The screens' state: immutable snapshots, read by the UI as Compose state. */
    val states: StateFlow<UiState> = _states.asStateFlow()

    /**
     * M pressed on a hardware keyboard where nothing typed it (the web's `m`, Move to): the open
     * card's Move to, or the bulk bar's while tasks are selected, opens.
     */
    val moveKey = MutableSharedFlow<Unit>(extraBufferCapacity = 1)

    /** The open task's menu keys (KeyShortcuts): the entry's web id, for the open card (CardKeys.kt). */
    val cardKey = MutableSharedFlow<String>(extraBufferCapacity = 1)

    /** The ends of [addTask]'s adds, each with its new task's id: a new task's card closes into its row. */
    val addEnds = AddEnds()

    /** Which pages showed this session that they can be pulled down to search (here, so turning the phone keeps it). */
    val pullHints = PullHints()

    private val _undo = MutableStateFlow<UndoToast?>(null)

    /** The last bulk action's toast with its Undo, while it's up (the core's `Undoable`). */
    val undoToast: StateFlow<UndoToast?> = _undo.asStateFlow()

    /** The toast's Undo: the core puts back what the action did. */
    fun undo(t: UndoToast) {
        // @feature:attachments.edit-picture
        // An edit of a new task's card's picture: its original goes back.
        if (t.call == AttachActions.STAGED_EDIT) {
            attachments.undoStagedEdit(t)
            _undo.compareAndSet(t, null)
            return
        }
        // No core to send it to: the toast stays, as an Undo that failed does.
        val d = driver ?: return
        val at = now()
        // @feature:attachments.remove
        // An attachment's Remove: the core's `restore` takes it back; no batch Undo answers it.
        if (t.call == "files") {
            // First: the core's answer may come at once.
            attachments.undoing(t)
            if (d.send { undoEvent(t, at) }) _undo.compareAndSet(t, null)
            return
        }
        // A purge's Undo: it stays in the Trash.
        if (t.call == "purge") {
            purges.keep(purgedBy(t))
            _undo.compareAndSet(t, null)
            return
        }
        _undo.compareAndSet(t, null)
        // The guide skipped: on from the step it was at.
        if (t.call == GUIDE_CALL) {
            Guide.resume(t.line)
            return
        }
        // Get started hidden: shown again (settings' startHide).
        if (t.call == "start") {
            d.send { event("settings", "startHide").put("now", at).put("hidden", false) }
            return
        }
        // A deleted comment's or a removed calendar's Undo restores it (comments.rs, the
        // calendar feature: the shell's toast).
        if (t.restore.isNotEmpty()) {
            if (t.kind == "commentDeleted") commentChanges.restoring(t)
            d.send { event(t.call, "restore").put("now", at).put("id", t.restore).apply { if (t.line.isNotEmpty()) put("line", t.line) }.putWritten(t.on, t.at, t.was) }
            return
        }
        undoing = t
        d.send { undoEvent(t, at) }
        // A Duplicate's Undo trashes the copy: the original shows again, as on the web.
        if (t.show.isNotEmpty()) {
            open(t.show)
            nav.returnTo(listRoute(t.show, state.inboxId), gone = copied?.takeIf { it.first == t.undo }?.let { Route.List(it.second) })
        }
    }

    /** Ctrl+Z: the toast's Undo while one is up (a note has none); false when there's nothing to undo. */
    fun undoLatest(): Boolean {
        val t = _undo.value?.takeUnless { it.note || it.call == DRAFT_KEPT_CALL } ?: return false
        undo(t)
        return true
    }

    /** The last copy a Duplicate opened, with its toast's undo id. */
    private var copied: Pair<Long, String>? = null

    /** The Undo sent and not answered yet: put back on screen if it fails. */
    @Volatile
    private var undoing: UndoToast? = null

    // @feature:attachments.remove
    /** Removes attachment [id] of [item] at once, with the toast's Undo. */
    fun removeAttachment(item: String, id: String) {
        val at = now()
        viewer.forget(id)
        // A new task's card's: taken off it, as its ✕ does.
        if (DraftFiles.isKey(item)) return attachments.unstage(item, id)
        attachments.remove(item, id, at)
    }

    // @feature:attachments.edit-picture
    /** Saves an edited picture in its original's place, with the toast's Undo; on a new task's card, in the file it'll be added with. */
    fun savePicture(e: Edited) {
        if (DraftFiles.isKey(e.of.item)) return attachments.editStaged(e.of, e.doc, e.done, e.draft) { t ->
            _undo.value = t
            // Marked here, not by the collector, which a quicker toast may let skip it; one that came meanwhile lets it go at once.
            attachments.shown(t)
            attachments.toastIs(_undo.value)
        }
        attachments.attachEdited(e.of, e.doc, now(), e.done, e.draft)
    }

    // @feature:attachments.edit-picture
    /** Opens file [a] of the new task's card of [key] in the viewer, as an added task's (the web's draft list): a picture can be edited there. */
    fun openStaged(key: String, a: CardAttachment) {
        val f = draftFiles.file(key, a.id) ?: return
        viewer.openLocal(key, a, f.type.ifEmpty { "application/octet-stream" }, open = { draftFiles.file(key, a.id) != null }, failed = {
            files.note(FilesNote.Done("open", key, null, a.id, "failed", "file_io", null, null, null, null))
        }) { to -> attachments.readStaged(key, a.id, to) }
    }

    // @feature:attachments.drawing
    /**
     * Opens the editor on a new drawing for [item] (a task, a new task's card or a comment, as the
     * attach launchers take it), attached there once it closes. It's called [base], or "[base] 2", …
     * past the [names] there.
     */
    fun newDrawing(item: String, base: String, names: List<String>) {
        val coming = FilesHub.of(files.uploads.value, item).map { it.name }
        val kept = files.kept.value.mapNotNull { k -> k.name.takeIf { k.item == item } }
        viewer.newDrawing(item, AttachActions.freeDrawingName(names + coming + kept, base))
    }

    // @feature:attachments.drawing
    /** The drawing's editor closes: what was drawn takes its place, with the toast's Undo. */
    fun leaveDrawing(v: Viewing.Drawing) = viewer.leaveDrawing(v, now())

    /** The toast timed out: its Undo is no longer offered. */
    fun undoGone(t: UndoToast) {
        commitPurge(t)
        val next = afterNote?.takeIf { it.first == t }?.second
        afterNote = null
        _undo.compareAndSet(t, next)
    }

    /** A note, and the toast with an Undo that's up again once it goes. */
    private var afterNote: Pair<UndoToast, UndoToast>? = null

    /** The export waiting for its place, while the picker is up (the core's `exported`). */
    private val _export = MutableStateFlow<ExportAsk?>(null)
    val exportAsk: StateFlow<ExportAsk?> = _export.asStateFlow()

    // The file an Export made, until it's saved (gone after the process died: see [saveExport]).
    private var exportText: String? = null

    /**
     * The list's Export as JSON or CSV ([kind] `json` or `csv`, the web's `exportAs`): the core
     * writes the file (every task, its name with today's date), the system's picker asks where it
     * goes ([exportAsk]), and [saveExport] writes it there. Writes no records.
     */
    fun exportList(id: String, kind: String) {
        if (unlockedAs == null) return
        val at = now()
        driver?.send { event("lists", "export").put("now", at).put("id", id).put("kind", kind) }
    }

    // @feature:backup.export-json
    /**
     * Settings › Your data › Export (the web's `ExportData.svelte`): the core writes everything as
     * one JSON file (every list, also archived and trashed, with every task, and the habits;
     * `ensydo-<date>.json`), then it goes where the picker says as a list's Export does
     * ([exportAsk], [saveExport]). Writes no records.
     */
    fun exportAll() {
        if (unlockedAs == null) return
        val at = now()
        driver?.send { event("lists", "exportAll").put("now", at) }
    }

    /**
     * The list's Save as template (the web's `saveTemplate`): the core keeps its look, sections and
     * open tasks with this device's layout and View options for it, named [name] (the list's, the
     * Inbox's or "Untitled"); its toast's Undo removes the template.
     */
    // @feature:settings.templates
    fun saveTemplate(id: String, name: String) {
        if (unlockedAs == null) return
        val at = now()
        driver?.send {
            // (built on the core's thread: the look is read off the main thread)
            val look = listStore.look(id)
            event("lists", "saveTemplate").put("now", at).put("id", id).put("name", name).apply {
                look.layout?.let { put("layout", it) }
                look.view?.let { put("view", it.toJson()) }
            }
        }
    }

    /** Settings › Templates' buttons: the core's lists events; a new list from one opens once written. */
    /** Settings › Import's running import and how the last ended (the core's `import` events), kept while Settings is closed. */
    val imports = com.ensydo.nativeapp.screens.settings.ImportRun(
        com.ensydo.nativeapp.screens.settings.KeepOpen(viewModelScope) { TakenFiles.importOpen(getApplication()) },
    )

    // @feature:settings.templates
    val templateActions: com.ensydo.nativeapp.screens.settings.TemplateActions = object : com.ensydo.nativeapp.screens.settings.TemplateActions {
        // New list with the template's name, icon and colour, as the web's Use.
        override fun use(t: com.ensydo.nativeapp.screens.settings.TemplateRow) =
            createList("", board = false, color = t.color, icon = t.storedIcon, template = t.id)

        override fun rename(id: String, name: String) {
            if (unlockedAs == null) return
            val at = now()
            driver?.send { event("lists", "renameTemplate").put("now", at).put("id", id).put("name", name) }
        }

        override fun delete(id: String) {
            if (unlockedAs == null) return
            val at = now()
            driver?.send { event("lists", "deleteTemplate").put("now", at).put("id", id) }
        }
    }

    /** The picker for [ask] opened: a rotation doesn't open it again. */
    fun exportAsked(ask: ExportAsk) {
        _export.compareAndSet(ask, ask.copy(asked = true))
    }

    /**
     * Where the export goes ([uri]; null: cancelled, nothing happens): its text, as it is, in
     * UTF-8, off the main thread. The picker already made the file: one the text never reached
     * (the process died while the picker was up, or the write failed) is deleted, and the note says so.
     */
    fun saveExport(uri: android.net.Uri?) {
        val text = exportText
        exportText = null
        _export.value = null
        if (uri == null) return
        val resolver = getApplication<Application>().contentResolver
        viewModelScope.launch {
            val saved = withContext(Dispatchers.IO) {
                saveExportFile(
                    text,
                    open = { resolver.openOutputStream(uri, "wt") },
                    delete = { android.provider.DocumentsContract.deleteDocument(resolver, uri) },
                )
            }
            if (!saved) exportFailed()
        }
    }

    /** The web's `export_failed` warning: a note, no Undo. */
    private fun exportFailed() {
        _undo.value = UndoToast(undo = 0, kind = "exportFailed", count = 0, call = "lists", note = true)
    }

    // @feature:onboarding.get-started
    /** A sync went through (Get started waits for the account's answers before it shows). */
    val syncedOnce = MutableStateFlow(false)

    /** How often someone logged out here: what was kept about their account's sync goes (the guide and Get started wait for the next one's). */
    val signOuts = MutableStateFlow(0)

    /** This profile is on this device only (local mode). */
    val localNow: StateFlow<Boolean> = states.map { it.session?.local == true }.stateIn(viewModelScope, SharingStarted.Eagerly, false)

    // @feature:tasks.unsaved-drafts
    /** A draft this device just kept: its note, with Show. */
    fun draftKept(d: KeptDraft) {
        _undo.value = draftKeptToast(d)
    }

    /** Get started's toasts: hidden (its Undo shows it again) and all set up (a note). */
    fun startToast(kind: String) {
        _undo.value = UndoToast(undo = 0, kind = kind, count = 0, call = "start", note = kind != "startHidden")
    }

    /** The guide ended: skipped (its Undo goes on), or done, with the way to Get started from a page without it. */
    // @feature:onboarding.guide
    private fun guideEnded(ended: JSONObject) {
        val skipped = ended.optBoolean("skipped")
        val top = nav.stack.value.last()
        val here = !ended.optBoolean("away") && (top == Route.Inbox || top == Route.Today || top == state.inboxId?.let { Route.List(it) })
        val kind = if (skipped) "guideSkipped" else if (here) "guideDone" else GUIDE_DONE_AWAY
        _undo.value = UndoToast(undo = 0, kind = kind, count = 0, call = GUIDE_CALL, note = kind == "guideDone", line = if (skipped) ended.getJSONObject("undo").toString() else "")
    }

    /** Settings › Help's guide again, from the first step, at the Inbox. */
    // @feature:onboarding.guide
    fun restartGuide() {
        if (unlockedAs == null) return
        Guide.restart()
        state.inboxId?.let { open(it) }
        nav.start(Route.Inbox)
    }

    /** What [text] says about its date, for the guide: the core's quick add reads it. */
    suspend fun typedDate(text: String): GuideDraft.Typed {
        val at = now()
        return withContext(Dispatchers.Default) {
            val input = JSONObject().put("text", text).put("ignored", JSONArray()).put("now", at).put("note", false).put("picked", false).toString()
            GuideDraft.Typed.parse(driver?.quickAdd(input)?.let(::JSONObject))
        }
    }

    /** Settings › Developer came or went (five taps on About's version). */
    fun devToast(shown: Boolean) {
        _undo.value = UndoToast(undo = 0, kind = if (shown) "devShown" else "devHidden", count = 0, call = "dev", note = true)
    }

    /** The core's screens, for the screens' own view models ([com.ensydo.nativeapp.screens.ScreenViewModel]). */
    val screens = ScreenHub()

    /** Share's asks about a routine, queued once for every page with routines on it (the pages under the top one live on). */
    val shareAsks = ShareAsks(screens, viewModelScope)

    /** The attachments' transfers under way and how they ended. */
    val files = FilesHub()

    // @feature:tasks.add-card-picks
    /** The files on new tasks' cards, until the task is added. (Before [keptDrafts], whose reading fills it.) */
    val draftFiles = DraftFiles()

    /** The files picked and not attached yet: on this device, sealed. (Before [keptDrafts], whose reading asks it.) */
    // @feature:attachments.add
    private val pickedNotes = PickedNotes({ getApplication<Application>().noBackupFilesDir.resolve(PickedNotes.FILE) }, FileLeave(getApplication<Application>().contentResolver))

    /** A task's attachment writes (attach, cancel, remove, restore). */
    val attachments: AttachActions by lazy {
        val app = getApplication<Application>()
        AttachActions(
            app.contentResolver,
            files,
            viewModelScope,
            // Its folder is resolved on first use, off the main thread.
            TakenFiles { TakenFiles.dirOf(app) },
            share = { f -> FileProvider.getUriForFile(app, "${app.packageName}.files", f) },
            // A kept photo or scan's Save: the viewer's Downloads code.
            toDownloads = { f, name, mime -> Downloads.direct && Downloads.save(app, f, name, mime) != null },
            copyTo = { f, to -> Downloads.copyTo(app, f, to) },
            // A capture's result after a new start: once the core is unlocked, like the other writes (else it's kept, with Try again).
            ready = { withTimeoutOrNull(START_WAIT) { unlockedNow.first { it != null } } },
            forComment = commentFiles::add,
            copies = PastedCopies(app.contentResolver, { File(app.cacheDir, "pasted") }, { f -> FileProvider.getUriForFile(app, "${app.packageName}.files", f) }),
            inComments = commentFiles::own,
            forgetComments = commentFiles::forget,
            notes = pickedNotes,
            drafts = draftFiles,
            previews = { previews },
            // As files shared into the app: an Inbox task named after them; its card doesn't open over what's being written.
            homeless = { account, staged, at ->
                viewModelScope.launch {
                    shareTarget.takeFiles(SharedIn("", "", staged.map { it.uri }, at), mine = { unlockedAs?.userId == account }) { task ->
                        attachments.attachStaged(task, staged, at)
                    }
                }
            },
        ) { e -> driver?.send(e) ?: false }
    }

    // @feature:tasks.draft-kept
    /** The new task given up last, for the next one (KeptDrafts.kt): on this device, sealed. */
    val keptDrafts = KeptDrafts(
        { getApplication<Application>().noBackupFilesDir.resolve(KeptDrafts.FILE) },
        viewModelScope,
        dropped = { attachments.throwAway(it) },
        // (No account yet: they go on the next card's key, which names it.)
        reopen = { draftFiles.open("", it) },
        leave = FileLeave(getApplication<Application>().contentResolver),
        neededToo = pickedNotes::needed,
    ).also { it.load() }

    /** What's typed on a card and not added yet (CardLines.kt): on this device, sealed. */
    val cardLines = CardLines({ getApplication<Application>().noBackupFilesDir.resolve(CardLines.FILE) }, viewModelScope).also { it.load() }

    /** The files picked for each task's next comment, and how sending them goes. */
    // @feature:comments.add
    val commentFiles = CommentFiles(files::transferName, gone = { f ->
        attachments.discardPasted(f.map { it.uri })
        attachments.discardTaken(f)
        attachments.dropNotes(f)
    }) { e -> driver?.send(e) ?: false }

    /** The shares that wait to be saved, on this device. */
    // @feature:capture.share-target
    private val keptShares = KeptShares { getApplication<Application>().noBackupFilesDir.resolve(KeptShares.DIR) }

    /** What other apps share into this one, saved as Inbox tasks (MainActivity hands them over). */
    // @feature:capture.share-target
    val shareTarget: ShareTarget by lazy {
        val app = getApplication<Application>()
        ShareTarget(
            viewModelScope,
            app.contentResolver,
            // Unlocked, and into an Inbox this device knows (a first sync may not have brought it yet).
            ready = {
                unlockedNow.first { it != null }
                _states.first { it.phase == Phase.Ready && it.inboxHere }
            },
            addEnds,
            send = { e -> driver?.send(e) ?: false },
            attach = { task, files, at -> attachments.attach(task, files, at) },
            // Its card, over the Inbox, as a link to it opens it.
            open = { task ->
                val inbox = state.inboxId
                if (inbox != null) links.share(inbox, task, linkServer(state.session))?.let { links.open(it, fresh = false) }
            },
            kept = keptShares,
            // While it starts, whoever this phone keeps signed in, also when the start finds the session ended. A profile
            // on this device only is nobody: it goes with its shares (forgetHere), or into the account they're then for.
            account = {
                val kept = if (state.phase == Phase.Starting) withContext(Dispatchers.IO) { runCatching { keys.kept() }.getOrNull() } else null
                (kept ?: _states.first { it.phase != Phase.Starting }.session)?.takeIf { !it.local }?.userId
            },
            first = { DeviceKeys(app).nothingSealed() },
            attachKept = { task, files, at, gone, done -> attachments.attachKept(task, files, at, gone, done) },
        )
    }

    private val attachSourcesNow = MutableStateFlow(AttachSources())

    // @feature:attachments.camera-scan
    /** Whether this phone has a camera app and Google's document scanner (nothing until known). */
    val attachSources: StateFlow<AttachSources> = attachSourcesNow.asStateFlow()

    /** The opened attachments' plaintext files, the shell's to delete. */
    private val openedFiles by lazy { OpenedFiles(Transfers.dirOf(getApplication())) }

    /** The opened files' deletes and the viewer's own file work: they finish after the view model is cleared. */
    private val fileWork = CoroutineScope(SupervisorJob() + Dispatchers.IO)

    // @feature:attachments.viewer
    /** The attachments' viewer: what's opening, what shows full screen, what goes to another app. */
    val viewer = AttachmentViewer(
        resolve = { name -> openedFiles.file(name) },
        discard = { name -> fileWork.launch { openedFiles.discard(name) } },
        transferName = files::transferName,
        send = { item, id, transfer -> attachments.open(item, id, transfer, now()) },
        cancel = { transfer -> attachments.cancel(transfer, now()) },
        work = fileWork,
        drafts = { attachments.drawings },
        pictures = { attachments.pictures },
    )

    // @feature:attachments.text-search
    /** Reads the shown cards' files for search. */
    val fileTexts by lazy {
        FileTexts(
            files,
            resolve = { name -> openedFiles.file(name) },
            discard = { name -> fileWork.launch { openedFiles.discard(name) } },
            open = { item, id, transfer -> attachments.open(item, id, transfer, now()) },
            write = { item, id, w -> attachments.setText(item, id, w.text, if (w.whole) AttachActions.OCR_TEXT else AttachActions.OWN_TEXT, now()) },
            trying = FileTexts.Trying { getApplication<Application>().getSharedPreferences("file-texts", android.content.Context.MODE_PRIVATE) },
            brake = Brake(BuildConfig.VERSION_CODE) { getApplication<Application>().getSharedPreferences("picture-brake", android.content.Context.MODE_PRIVATE) },
            metered = { connectivity?.isActiveNetworkMetered ?: true },
            scope = viewModelScope,
            pictures = PictureReader(getApplication()),
        )
    }

    // @feature:attachments.add
    /** The cards' tiles' previews, made from the files as their tiles near the screen; in memory only. */
    val previews by lazy {
        AttachPreviews(
            files,
            resolve = { name -> openedFiles.file(name) },
            discard = { name -> fileWork.launch { openedFiles.discard(name) } },
            open = { item, id, transfer -> attachments.open(item, id, transfer, now()) },
            readLocal = { source -> AttachPreviews.thumbOf(getApplication<Application>().contentResolver, source) },
            // @feature:tasks.add-card-picks
            makeLocal = { kind, source -> AttachPreviews.localPreview(getApplication<Application>().contentResolver, kind, source) },
            scope = viewModelScope,
            trying = FileTexts.Trying { getApplication<Application>().getSharedPreferences("attach-previews", android.content.Context.MODE_PRIVATE) },
            metered = { connectivity?.isActiveNetworkMetered ?: true },
        )
    }

    // @feature:attachments.viewer
    /** The one recording that plays on a card (AttachAudio), its waveforms from [previews]. */
    val audio by lazy {
        AttachAudio(
            files,
            resolve = { name -> openedFiles.file(name) },
            discard = { name -> fileWork.launch { openedFiles.discard(name) } },
            open = { item, id, transfer -> attachments.open(item, id, transfer, now()) },
            previews = previews,
            newSound = { ended, stopped -> AndroidSound(getApplication<Application>(), ended, stopped) },
            scope = viewModelScope,
        )
    }

    /** Where the app is: the back stack. */
    val nav = Nav(RouteCode.stack(saved.get<Bundle>(NAV)?.getStringArrayList(NAV)))

    /** The back stack came back with the app's state (Android ended the process): the start opens it, not the view shown last. */
    private val navKept = saved.contains(NAV)

    /** The view shown last opened again ([reopen]): once a process. */
    private var reopened = false

    init {
        // Asked for when the app goes to the background; back after Android ended the process.
        saved.setSavedStateProvider(NAV) { Bundle().apply { putStringArrayList(NAV, ArrayList(nav.stack.value.map(RouteCode::of))) } }
    }

    /** Links to views and tasks: where one leads, and a list's or task's to share. */
    // @feature:views.url-links
    val links = LinkOpener(screens, nav) {
        _undo.value = UndoToast(undo = 0, kind = "linkUnknown", count = 0, call = "links", note = true)
    }

    /** A link to a view or task that came while signed out: it opens once signed in, over the first page. */
    // @feature:views.url-links
    private val heldLink = HeldLink(viewModelScope, _states.map { it.phase == Phase.Ready && !it.signingIn }) { links.open(it, fresh = false) }

    init {
        // Still held when Android ends the process behind a log-in: it's held again after.
        saved.setSavedStateProvider(LINK) { Bundle().apply { heldLink.url?.let { putString(LINK, it) } } }
        saved.get<Bundle>(LINK)?.getString(LINK)?.let(heldLink::hold)
    }

    /**
     * Whether Start syncing can open here (`sync.start`): a profile on this device only, open. The
     * buttons that lead to it (Share's in a local profile) show then.
     */
    val canStartSyncing: Boolean get() = state.phase == Phase.Ready && state.session?.local == true

    /**
     * Copies the link of list [list], or of its task [task] (the ⋯ menus' Copy link): on the
     * account's server, the default one for "Just this device"; "Link copied" says it's done.
     */
    // @feature:views.url-links
    fun copyLink(list: String, task: String? = null) {
        val server = linkServer(state.session)
        viewModelScope.launch {
            val url = links.share(list, task, server) ?: return@launch
            putOnClipboard(getApplication(), url)
            _undo.value = UndoToast(undo = 0, kind = "linkCopied", count = 0, call = "links", note = true)
        }
    }

    /** A held row of list [name] moved on its area's page, where it can't be dragged: the note says why. */
    // @feature:areas.page
    fun dragOff(name: String) {
        _undo.value = UndoToast(undo = 0, kind = "dragDisabled", count = 0, call = "drag", name = name, note = true)
    }

    /** The routine editor's sheet and its draft, kept over a rotation. */
    val routineEditor = RoutineEditorHost(screens)

    /** The saved filter editor (Browse's New, a filter's ⋮). */
    val filterEditor = FilterEditorHost(screens)

    // Read and written on the main thread only.
    private var state: UiState
        get() = _states.value
        set(v) {
            // An invitation's move that ended (Cancel, a failure, given up) takes the invitation with it.
            if (v.startWay != StartWay.Join) localJoin = null
            _states.value = v
        }

    private val keys = DeviceKeys(app)

    /** Before `init`, which reads the kept move. Start syncing for a profile on this device only, and the question after the log-in ([LocalMove]). */
    private val localMove: LocalMove by lazy {
        LocalMove(viewModelScope, LocalMoves(keys.localMoveFile), localMoveHost)
    }

    private val localMoveHost = object : LocalMove.Host {
        override fun run(event: (Long) -> JSONObject): Boolean {
            val d = driver ?: return false
            if (flow != null) {
                // Its core may be gone by its turn: the step ends then, nothing stays busy.
                queuedFlows[Flow.LocalMove] = { if (!run(event)) localMove.dropped(queued = true) }
                return true
            }
            flow = Flow.LocalMove
            val at = now()
            d.send { event(at) }
            return true
        }

        override fun moving(on: Boolean) {
            state = state.copy(localMoveBusy = on)
            if (!on) QuickAdds.release()
            // Ordered with what's sent: what was sent before still goes in (and is packed).
            driver?.hold(if (on) ::writesWhileMoving else null)
            // It didn't leave: the way asked for on the start screen goes no further.
            if (!on && state.phase == Phase.Ready) state = state.copy(startWay = null)
            // The profile stays (the move didn't go on): the reminder buttons held meanwhile are written now.
            if (!on && unlockedAs != null) {
                for (e in waitingActions) driver?.send { e }
                waitingActions.clear()
            }
        }

        override fun notBack(kept: Boolean, broken: Boolean, bound: Boolean) {
            state = if (kept) {
                state.copy(signingIn = false, signInError = null, keptMove = KeptMove(broken, open = false, bound = bound), startWay = null)
            } else {
                state.copy(signingIn = false, signInError = "back", startWay = null)
            }
        }

        override suspend fun unsentFiles(): Boolean =
            withContext(Dispatchers.IO) { runCatching { attachments.unsent() }.getOrDefault(true) }

        override fun restoringFiles() = restoringFiles || state.restore.busy

        override suspend fun storedFiles(): List<String> =
            withContext(Dispatchers.IO) { Transfers.storedIn(Transfers.localOf(getApplication())) }

        // @feature:sync.start
        override suspend fun sendFiles(files: List<String>): Int? {
            val transfer = this@AppViewModel.files.transferName()
            val end = filesFlow(transfer) { event("files", "moveFiles").put("now", now()).put("transfer", transfer).put("files", JSONArray(files)) }
            if (end?.outcome == "filesMoved") return end.left
            Log.w(TAG, "the profile's attachments didn't go up: ${end?.code}")
            return null
        }

        override suspend fun filesSent(files: List<String>) = withContext(Dispatchers.IO) {
            val app = getApplication<Application>()
            Transfers.storedToKept(Transfers.localOf(app), Transfers.keptOf(app), files)
        }

        override suspend fun deleteFiles() {
            // A profile that's here (or whose store another one's kept move is bound to) keeps its own.
            if (state.localProfile || state.keptMove?.bound == true) return
            withContext(Dispatchers.IO) { runCatching { if (!Aside.needsFiles(getApplication())) Transfers.localOf(getApplication()).deleteRecursively() } }
        }

        override fun filesWaiting(n: Int) {
            if (state.localFilesWaiting != n) state = state.copy(localFilesWaiting = n)
        }

        override suspend fun left() {
            // The session file goes before the core does: with it gone, no core of the reminders'
            // own opens this store (ReminderActions.open), which may be the one just cleared.
            val profile = state.session?.takeIf { it.local }?.userId
            withContext(Dispatchers.IO + NonCancellable) {
                // (Before the session: after that nothing says who it was.)
                if (profile != null) runCatching { OldCopy.joined(getApplication(), profile) }
                // (Its store was cleared: there's nothing to come back to.)
                runCatching { keys.forget(data = true) }.onFailure { Log.w(TAG, "the session couldn't be forgotten: ${it::class.simpleName}") }
            }
            forgetHere().join()
            // @feature:account.app-handoff
            viewModelScope.launch { openKeptInvite() }
        }

        override suspend fun reopen(): Boolean {
            closeDriver()
            state = state.copy(signingIn = true, signInError = null)
            return openCore("", null) != null
        }

        override suspend fun openLocal(userId: String, first: JSONObject): Boolean {
            val session = Session("", "", userId, "", local = true)
            // Its backups went when it was left, so what Get started kept of them starts anew too.
            if (withContext(Dispatchers.IO) { runCatching { keys.save(session).also { GetStartedViewModel.localStarted(getApplication()) } } }.isFailure) {
                failed("device")
                return false
            }
            unlockedAs = session
            // (An invitation put aside for it doesn't come back by itself.)
            state = state.copy(phase = Phase.Ready, leftAccount = null, changeNotSaved = false, session = session, spaceId = userId, signingIn = false, localMoving = false, keptLocal = false, keptMove = null, join = null)
            driver?.let { startScreens(session, it) }
            // Its Inbox only once its own records are in ([ownAdded]): made before, it would be a second one.
            startLocal(userId, inbox = false)
            keepWayBack()
            return run { at -> first.put("now", at) }
        }

        override fun ownAdded() {
            val at = now()
            driver?.send { event("lists", "ensureInbox").put("now", at) }
            // Its own keys are in only now.
            keepWayBack()
            // Once this step is over.
            if (state.startWay != null) viewModelScope.launch {
                yield()
                followStartWay()
            }
        }

        override fun ask(ask: LocalTasksAsk?) {
            state = state.copy(localTasks = ask)
        }

        override fun waiting(counts: LocalCounts?) {
            if (state.localWaiting != counts) state = state.copy(localWaiting = counts)
        }

        override fun failed(code: String) {
            state = if (state.phase == Phase.Ready) state.copy(localMoveError = code, startWay = null) else state.copy(signingIn = false, signInError = code, startWay = null)
        }
    }


    // Lazy: SharedPreferences are read and written on Dispatchers.IO only.
    private val prefs by lazy { app.getSharedPreferences("ensydo", 0) }

    /** Whose recovery key isn't saved yet: Settings asks. */
    val recoveryUnsaved = RecoveryUnsaved { prefs }

    init {
        // The view shown, kept for the next cold start (the web's `keepView`); the stack the app
        // starts with isn't a pick, and a page that isn't a view (Settings) leaves the last one.
        // @feature:views.reopen-last
        viewModelScope.launch {
            nav.stack.map { LastView.code(it.shown()) }.distinctUntilChanged().drop(1).filterNotNull().collect { code ->
                launch(Dispatchers.IO) { prefs.edit().putString(LAST_VIEW, code).apply() }
            }
        }
    }
    // Each list's look on this device (read and written on Dispatchers.IO): a Duplicate's copy gets the original's.
    private val listStore by lazy { com.ensydo.nativeapp.screens.list.PrefsListStore(app) }

    /** The lists this device shows as notebooks (notes.notebook): what's added or moved there is a note. Not on the main thread. */
    fun notebooks(): List<String> = listStore.notebooks()
    private var driver: Driver? = null

    /** [unlockedAs] as a flow, for a write that waits for the unlock (a capture's result after a new start). Before `init`, which may read it. */
    private val unlockedNow = MutableStateFlow<Session?>(null)

    /** The waiting sign-in's drops asked while another of its flows ran. */
    private val drops = WaitingDrops()
    private var http: Http? = null
    private var pushSoon: Job? = null

    /** The network: back after it was lost, the poll syncs at once (the web's `online` event). */
    private val connectivity = app.getSystemService(ConnectivityManager::class.java)
    private val network = object : ConnectivityManager.NetworkCallback() {
        // The callback says the network that's up when it's registered: not a "back". With none up
        // then it says nothing, and the first one is.
        @Volatile
        private var lost = connectivity.activeNetwork == null

        override fun onAvailable(n: Network) {
            if (!lost) return
            lost = false
            viewModelScope.launch { online() }
        }

        override fun onLost(n: Network) {
            lost = true
        }
    }

    /**
     * The core's alarms, while the app's core is open: each change is kept and the alarm armed
     * again (9XB7nBy1), so what fires follows every write and sync. On [alarmWork], never here.
     */
    private val alarmsWatch = screens.watch(AlarmsModel.KEY) { alarmsChanged() }

    /** The phone has a reminder to fire: where it asks for notifications, with why first (NotifyExplain). */
    private val _hasAlarms = MutableStateFlow(false)
    val hasAlarms: StateFlow<Boolean> = _hasAlarms.asStateFlow()

    /** One arming at a time, and changes that come while one runs make one more. */
    private val alarmWork = Executors.newSingleThreadExecutor { Thread(it, "ensydo-alarms-app").apply { isDaemon = true } }
    private val alarmsDirty = AtomicBoolean()

    private fun alarmsChanged() {
        if (!alarmsDirty.compareAndSet(false, true)) return
        runCatching {
            alarmWork.execute {
                alarmsDirty.set(false)
                val json = screens.read(AlarmsModel.KEY) ?: return@execute
                val alarms = AlarmsModel.parse(JSONObject(json)) ?: return@execute
                _hasAlarms.value = alarms.isNotEmpty()
                val app = getApplication<Application>()
                if (AlarmBook.save(app, json)) {
                    Notices.settle(app)
                    Notices.arm(app)
                }
            }
        }
    }

    /**
     * Today's count, while the app's core is open: the quick-add notification's line follows it
     * (QuickAddNotice). Read and kept on [alarmWork], never here.
     */
    // @feature:capture.quick-add-notification
    private val todayCountDirty = AtomicBoolean()
    private val todayCountWatch = screens.watch(TodayCount.KEY) { todayCountChanged() }

    /** The Today widget's tasks, while the app's core is open. */
    // @feature:capture.today-widget
    private val glanceWatch = GlanceWatch(getApplication(), screens, unlockedNow, viewModelScope, alarmWork)

    /** The list widgets', and the lists there are to choose from. */
    // @feature:capture.list-widget
    private val listGlanceWatch = ListGlanceWatch(getApplication(), screens, unlockedNow, syncedOnce, viewModelScope, alarmWork)

    /** What a sync just brought in to tell: a card in view, notifications out of it. */
    // @feature:updates.shared-notices @feature:updates.own-devices
    val activity = ActivityWatch(getApplication(), screens, { shown }, alarmWork)

    private fun todayCountChanged() {
        if (!todayCountDirty.compareAndSet(false, true)) return
        runCatching {
            alarmWork.execute {
                todayCountDirty.set(false)
                val count = screens.read(TodayCount.KEY)?.let { TodayCount.parse(JSONObject(it)) } ?: return@execute
                runCatching { QuickAddNotice.counted(getApplication(), count) }
            }
        }
    }

    /** The watch's view follows the core while it's open, on a phone that has a watch ([WatchLink]); main thread only. */
    // @feature:capture.watch
    private var watchWatch: AutoCloseable? = null
    private val watchDirty = AtomicBoolean()

    private fun followWatch() {
        if (watchWatch == null && !cleared) watchWatch = screens.watch(WatchView.KEY) { watchChanged() }
    }

    private fun watchChanged() {
        if (!watchDirty.compareAndSet(false, true)) return
        runCatching {
            alarmWork.execute {
                watchDirty.set(false)
                val model = screens.read(WatchView.KEY)?.let(WatchModel::parse) ?: return@execute
                runCatching { WatchLink.publish(getApplication(), model) }
            }
        }
    }

    /**
     * The launcher's Add to Inbox and quick add's Open in the app (MainActivity): the new task card
     * for the Inbox; taken by the app once it's ready ([quickAddTaken]).
     */
    // @feature:capture.launcher-shortcuts @feature:capture.quick-add-over-apps
    val quickAddAsk = MutableStateFlow<QuickAddAsk?>(null)

    fun quickAddTaken(ask: QuickAddAsk) {
        quickAddAsk.compareAndSet(ask, null)
    }

    /** A reminder's button while this core is open: sent once it's unlocked (the engine opens then). */
    private val reminderActions = object : ReminderActions.Live {
        override fun reminder(event: JSONObject) {
            viewModelScope.launch {
                // A profile leaving its store takes none ([LocalMove.Host.moving]): it waits, and stays on disk.
                if (unlockedAs != null && !takesNone()) driver?.send { event } else waitingActions += event
            }
        }

        // The background sync's run while this core is open (BackgroundSync): a sync as Sync now's.
        override fun sync() {
            viewModelScope.launch { this@AppViewModel.sync() }
        }

        // A wake while on screen: the event stream has it (Wake.received).
        override fun shown() = this@AppViewModel.shown

        // The quick-add notification's title (QuickAddNotice), for the Inbox: written by [until]
        // or told as not (never kept in memory for an unlock that comes later).
        override fun add(title: String, until: Long): Boolean? = runBlocking(Dispatchers.Main) {
            addEnds.quickAdd(until, { unlockedNow.first { it != null }; _states.first { it.inboxHere } }) { addTask(title, inbox = true, keep = false) }
        }

        // Quick add over other apps (QuickAdds): written once the engine and its Inbox are here,
        // for the account it was typed for, and told; one that isn't stays on disk.
        // @feature:capture.quick-add-over-apps
        override fun quick(id: String, user: String, event: JSONObject) {
            viewModelScope.launch {
                unlockedNow.first { it != null }
                _states.first { it.inboxHere && !takesNone(it) }
                // Its end, listened for before it's sent. (One that isn't told is sent again; the
                // core writes it once.)
                val end = async(start = CoroutineStart.UNDISPATCHED) { addEnds.written(id) }
                val sent = unlockedAs?.userId == user && driver?.send { event.also { ReminderActions.quickReached(id) } } == true
                if (sent) addEnds.sent()
                val written = sent && withTimeoutOrNull(QUICK_ADD_MS) { end.await() } == true
                end.cancel()
                ReminderActions.quickEnded(id, written)
            }
        }

        // Others' news swiped away (ActivityNotices): sent as a reminder's is, once unlocked.
        override fun send(event: JSONObject) = reminder(event)

        // The watch asked for its view, or its day changed (WatchLink).
        override fun watch() {
            viewModelScope.launch {
                // The core has the time it was last told: off screen that may be yesterday's.
                val at = now()
                driver?.send { event("screens", "tick").put("now", at) }
                followWatch()
                watchChanged()
            }
        }

        // The folder's daily backup while this core is open (BackupWork), by [until].
        // @feature:backup.auto-folder
        override fun backup(until: Long): Boolean = runBlocking(Dispatchers.Main) {
            withTimeoutOrNull((until - System.nanoTime()) / 1_000_000) { backupIfDue() } == true
        }
    }

    /** A notification tapped (TapSeen): [event] marks what it told of seen, once the core is unlocked. */
    fun noticeSeen(event: JSONObject) = reminderActions.send(event)

    /** The session whose wake subscription this start kept up ([wakeOnce]); main thread only. */
    private var wakeKept: Session? = null

    /**
     * After the first sync of each session this start: the server's wake subscription as this
     * phone's registration is (reminders.push-choice, `Wake.sync`; the web's `syncWake` once per
     * start). Background runs keep it up after that.
     */
    private fun wakeOnce() {
        val s = unlockedAs ?: return
        if (s.local || wakeKept == s) return
        wakeKept = s
        val app = getApplication<Application>()
        viewModelScope.launch(Dispatchers.IO) { runCatching { Wake.sync(app, s) } }
    }

    /** Reminder buttons tapped before the unlock; main thread only. */
    private val waitingActions = mutableListOf<JSONObject>()

    private val updates = AppUpdate.of(app)

    /**
     * A newer version of the app: looked for at a start ([away] null) and back after [away] ms, once
     * the first screen is there; [resume] shows Play's screen for an update left half way.
     */
    // @feature:platform.update
    suspend fun lookForUpdate(away: Long?, resume: suspend () -> Unit) {
        states.first { it.phase != Phase.Starting }
        withTimeoutOrNull(FIRST_SCREEN_MS) { states.first { it.listPainted || it.phase == Phase.SignedOut } }
        updates.check(accountServer(), away, resume)
    }

    /** Update tapped, from [context]'s activity: the version offered, or what's found now, else the download page. */
    fun updateNow(context: Context) {
        viewModelScope.launch { AppUpdate.take(context, updates.find(accountServer())) }
    }

    private fun accountServer() = state.session?.takeIf { !it.local }?.server

    /** The first start from a Play link ([followPlay]). Before `init`, which runs it. */
    private val firstStart = FirstStart.of(app)

    /** The store review prompt's counts and rules. */
    private val review = ReviewPrompt.of(app, screens, { state.feedbackThreads }, ::isOnline)

    private val reviewAsks = MutableSharedFlow<Unit>()

    /** Now is the moment to ask Play for its review card; collected while the activity is on screen, which leaves it when the person is busy. */
    val reviewMoments = reviewAsks.asSharedFlow()

    /**
     * The ids of what was typed into quick add while the old app's data moved and nothing says
     * whose it is, one at a time: the activity on screen opens its card ([QuickAdds.offer]).
     */
    // @feature:capture.quick-add-over-apps
    @OptIn(ExperimentalCoroutinesApi::class)
    val quickAddOffers: kotlinx.coroutines.flow.Flow<String> get() = unlockedNow.mapLatest { s ->
        if (s == null) return@mapLatest null
        _states.first { it.inboxHere && !takesNone(it) }
        withContext(Dispatchers.IO) { QuickAdds.offer(getApplication()) }
    }.filterNotNull()

    /** The activity asks Play for its card. */
    suspend fun reviewAsked() = review.asked()

    init {
        // A move of an app closed during it doesn't hold them any more.
        QuickAdds.release()
        viewModelScope.launch { updates.offer.collect { state = state.copy(update = it) } }
        viewModelScope.launch { followPlay() }
        viewModelScope.launch { review.used() }
        viewModelScope.launch { ReviewPrompt.ticked.collect { id -> launch { if (review.ticked(id)) reviewAsks.emit(Unit) } } }
        // No review prompt soon after something went wrong: a crash, or a failure a toast tells of.
        viewModelScope.launch { Crashes.card.collect { at -> if (at != null) review.problem(at) } }
        viewModelScope.launch { _undo.collect { if (it?.kind?.endsWith("Failed") == true) review.problem() } }
        // Signed in and unlocked: the quick-add notification shows (when it's on).
        viewModelScope.launch {
            unlockedNow.collect { s ->
                // A local profile has no sync to wait for: its daily backup is looked at now.
                if (s?.local == true) backupOnce()
                if (s != null) withContext(Dispatchers.IO) { runCatching { QuickAddNotice.refresh(getApplication()) } } }
        }
        runCatching { connectivity?.registerDefaultNetworkCallback(network) }
        // What the first screen doesn't need waits for it: these take the processor from it on a slow phone.
        val began = System.currentTimeMillis()
        viewModelScope.launch {
            withTimeoutOrNull(FIRST_SCREEN_MS) { states.first { it.listPainted || it.phase == Phase.SignedOut } }
            // Opened files left from before (handed to other apps, or shown when the app went): gone.
            launch(Dispatchers.IO) {
                openedFiles.sweep(began)
                // And Add to calendar's .ics files, a task's title and notes in plain text.
                CardCalendar.sweep(CardCalendar.dirOf(getApplication()), began)
            }
            // Photos and scans left from an earlier run: empty ones go, ones whose upload never succeeded are offered again.
            attachments.sweep(began)
            // What was shared and not saved before the app ended, and what waits for an account that signs in later.
            shareTarget.resume()
            launch { unlockedNow.filterNotNull().map { it.userId }.distinctUntilChanged().collect { shareTarget.resume() } }
            // Whether there is a watch to keep up to date (Play services calls).
            launch { if (withContext(Dispatchers.IO) { WatchLink.look(getApplication()) }) followWatch() }
            // What the attach button offers on this phone, once (package manager and Play services calls).
            launch(Dispatchers.IO) { attachSourcesNow.value = AttachSources.of(getApplication()) }
            // A photo of a device link's code the app never read (it holds the link's secret).
            launch(Dispatchers.IO) { com.ensydo.nativeapp.account.QrPhoto.sweep(getApplication(), began - com.ensydo.nativeapp.account.QrPhoto.KEEP_MS) }
            // A screenshot added to feedback that was never sent.
            launch(Dispatchers.IO) { FeedbackShots.sweep(getApplication(), began - FeedbackShots.KEEP_MS) }
            // Lucide's whole set, so the next icon the app doesn't bundle draws at once (one on the
            // first screen has asked for it itself).
            launch { Icons.lucide(getApplication()) }
        }
        viewModelScope.launch { files.ended.collect(viewer::ended) }
        // @feature:attachments.remove
        // A removal the core did: its toast with the Undo (a failed one says nothing here).
        viewModelScope.launch { files.ended.collect { e -> (attachments.removed(e) ?: attachments.stagedFailed(e))?.let { _undo.value = it } } }
        // @feature:attachments.edit-picture
        // An edited picture's original on a new task's card is let go once its Undo is gone.
        viewModelScope.launch { _undo.collect(attachments::toastIs) }
    }

    /** Opens the store and a core over it, off the main thread; null (and signed out) when it can't. */
    private suspend fun openCore(server: String, token: String?, room: Boolean = true): Driver? =
        // NonCancellable: opening isn't cut off halfway; a view model cleared meanwhile closes it ([unclaimed]).
        opened(withContext(Dispatchers.IO + NonCancellable) { openOffMain(server, token, room) })
            // One that made room is listed under another number now.
            .also { viewModelScope.launch { lost.look() } }

    /** The store and a core over it; not the app's yet ([opened]). */
    private fun openOffMain(server: String, token: String?, room: Boolean = false): Result<Pair<Driver, Http>> = runCatching {
        OffMain.check("core start")
        // Never beside a reminder button's own core: it ends first, and its buttons come here from now on.
        // A background sync's core holding the gate ends at once (BackgroundSync).
        ReminderActions.appWaiting.incrementAndGet()
        ReminderActions.gate.withLock {
            ReminderActions.appWaiting.decrementAndGet()
            // The one before (a log-out, a lock), or a reminder button's that took long, if
            // it's still closing: waited for up to [CLOSING_WAIT_MS], then it opens all the same,
            // as before (the app always opens; a store that slow to close is a bug to see in the log).
            val closed = ReminderActions.closing.await(System.nanoTime() + CLOSING_WAIT_MS * 1_000_000)
            if (!closed) {
                Log.w(TAG, "store-close-wait: opened while a store was still closing")
            }
            // @feature:app.lost-key
            // A store whose key is gone makes room for a log-in's; never for the one it belongs to.
            if (room && closed) Aside.roomHeld(getApplication())
            // Read while the library is still loading.
            val key = keys.storageKey(File(dbPath()))
            StartMarks.mark("key")
            CoreLibrary.load()
            val store = rust { SqliteStore.open(dbPath(), key, DeviceKeys.random32()) }
            StartMarks.mark("store")
            val h = Http(server, token)
            (Driver(Core.withSeed(DeviceKeys.random32()), store, h, listening(h), Transfers.of(getApplication(), h), ::isOnline, passkeyHost(h)) to h).also { (d, _) ->
                ReminderActions.live = reminderActions
                unclaimed.set(d)
                if (cleared) closeUnclaimed()
            }
        }
    }

    /**
     * The core [openOffMain] opened, until [opened] takes it. A cancelled scope drops what it was
     * waiting for, so a view model cleared meanwhile closes this one here: else it stays open, and
     * the reminders' buttons go to it.
     */
    private val unclaimed = AtomicReference<Driver?>()

    private fun closeUnclaimed() {
        letGo(unclaimed.getAndSet(null) ?: return)
    }

    /** A core of the app's that isn't [driver] closes: as [closeDriver] does, its store waited for before another opens. */
    private fun letGo(d: Driver) {
        ReminderActions.appLetsGo(d.storeClosed, reminderActions)
        d.close()
    }

    /** What [openOffMain] opened is the app's from now on (main thread); null, and signed out, when it failed. */
    private fun opened(result: Result<Pair<Driver, Http>>): Driver? =
        result.fold({ (d, h) ->
            unclaimed.set(null)
            if (cleared) {
                letGo(d)
                return null
            }
            driver = d
            http = h
            d
        }, {
            Log.e(TAG, "the core didn't start: ${it::class.simpleName}")
            state = state.copy(phase = Phase.SignedOut, signingIn = false, signInError = "start")
            null
        })

    /**
     * A cold start's first half, off the main thread: the store opens and the core gets its first
     * screens to work out (their kept models are read before every record), the Inbox the app
     * starts on among them, so its rows are there when the page is composed.
     */
    private fun openEarly(session: Session, inbox: String?): Result<Pair<Driver, Http>> =
        // (Nothing of an account whose session ended is worked out.)
        if (session.ended) openOffMain(session.server, session.token) else openOffMain(session.server, session.token).onSuccess { (d, _) ->
            startScreens(session, d)
            if (inbox != null) {
                val key = listKey(inbox, listStore.deviceLook(inbox))
                d.send { listWindow(key) }
                firstList = screens.watch(key) {}
            }
        }

    /**
     * The view shown last ([Kept.lastView]) in place of the Inbox, as the web's start opens it
     * (`readView`): before the first page is drawn, so the Inbox doesn't show first. Not over a
     * stack the app's state kept, nor over a link's or anything opened meanwhile.
     */
    // @feature:views.reopen-last
    private fun reopen(kept: Kept, inbox: String?) {
        if (reopened) return
        reopened = true
        if (navKept || nav.stack.value != listOf(Route.Inbox)) return
        LastView.route(kept.lastView, inbox)?.let(nav::start)
    }

    /** The list the start's first page shows ([openEarly]): the view shown last's, the Inbox's, or none for another view. */
    private fun firstList(kept: Kept): String? {
        if (navKept) return kept.inbox
        return when (val r = LastView.route(kept.lastView, kept.inbox)) {
            null -> kept.inbox
            is Route.List -> r.id
            else -> null
        }
    }

    /** The first page's list, shown before the page is there to ask for it; closed once it's painted ([pagePainted]). */
    @Volatile
    private var firstList: AutoCloseable? = null

    /**
     * Its second half, on the main thread: the app is ready, and the core's `unlock` (the master
     * key's device copy, else the session) runs; the sync engine opens once that's done.
     */
    private fun started(kept: Kept, result: Result<Pair<Driver, Http>>, keptOnly: Boolean = false) {
        val session = kept.session ?: return
        val d = opened(result) ?: run {
            if (session.local) state = state.copy(keptLocal = true)
            state = state.copy(startWay = null)
            return
        }
        // The server ended it while the app was off screen, or the app stopped in the middle of that.
        if (session.ended) return endSession(session)
        // Browse may have come first, and named the Inbox: else as the last one named it, so the
        // header says Inbox before it comes.
        val named = state.browse?.inbox?.id
        val inbox = named ?: kept.inbox
        reopen(kept, inbox)
        flow = Flow.Unlock(session)
        state = state.copy(phase = Phase.Ready, leftAccount = null, changeNotSaved = false, session = session, inboxId = inbox, spaceId = kept.lastSpace ?: inbox ?: session.userId, keptLocal = false)
        StartMarks.mark("ready")
        // @feature:sync.status
        if (!session.local) {
            viewModelScope.launch {
                val at = withContext(Dispatchers.IO) { SyncNotice.lastGood(getApplication()) }
                // (A sync since then said it itself.)
                if (state.session == session && state.lastSynced == null) state = state.copy(lastSynced = at)
            }
        }
        // Nothing picked yet: the Inbox is the open list from now on (as [DriverListener.onBrowse] does it).
        if (named != null && kept.lastSpace == null) open(named)
        // Closed meanwhile (a link that signs in): the screens go to this core again.
        if (!screens.on(d)) startScreens(session, d)
        val at = now()
        // Just this device: the core opens the profile's key kept here (or makes it), never a server.
        d.send {
            event("account", if (session.local) "startLocal" else "unlock").put("now", at).put("userId", session.userId)
                // Opened as it is: only the key its store holds, never a new one.
                .apply { if (keptOnly) put("kept", true) }
        }
    }

    /**
     * The start screen's Get started (`onboarding.local-mode`): a profile on this device only, no
     * account and no server (the web's `getStarted`). The core makes its master key and keeps it
     * here; the Inbox is made once the engine is open. Nothing waits for a network.
     */
    // @feature:onboarding.local-mode
    fun getStarted() = start(asItIs = false)

    /**
     * The profile kept here opened as its store holds it, its kept move that can't be read left
     * alone ([UiState.keptMove]): only a store still bound to it opens (`startLocal`'s `kept`),
     * never a new key over a cleared one.
     */
    // @feature:sync.start
    fun openAsItIs() {
        if (state.keptMove?.open == true) start(asItIs = true)
    }

    /** The kept move's Delete, once the word was typed: it can't be read, or its tasks can't be added back. */
    // @feature:sync.start
    fun deleteKeptMove() {
        if (localMove.busy) return
        viewModelScope.launch {
            localMove.discard()
            val ready = state.phase == Phase.Ready && state.session?.local == true
            state = state.copy(keptMove = null, localMoveError = null, signInError = null, localMoving = false)
            // The profile waited for its own Inbox ([LocalMove.Host.ownAdded]): made now.
            if (ready) localMoveHost.ownAdded()
        }
    }

    /**
     * Sync my devices or Log in over the local profile kept here (the web's start screen offers
     * both after leaving one): never an account over its store. The profile opens as Get started
     * opens it, its tasks leave as Start syncing moves them, and only then [way]'s sheet shows
     * ([UiState.startWay]); after the log-in they're added or asked about ([LocalMove.opened]).
     * If the profile doesn't open or leave, nothing changes and the start screen or the app says why.
     */
    // @feature:onboarding.start-choice
    fun startWith(way: StartWay) {
        if (!state.keptLocal || state.keptMove != null) return
        if (state.phase != Phase.SignedOut || state.signingIn || flow != null) return
        state = state.copy(startWay = way)
        start(asItIs = false)
    }

    /** The profile opened: what [startWith] asked for goes on, or ends if it's an account's after all. */
    private fun followStartWay() {
        if (state.startWay == null) return
        startSyncing("start")
        // Not asked about unsent comments, and nothing moves nor is about to: it can't go on.
        if (state.unsentComments == null && !quickAddsFirst && !localMove.busy) state = state.copy(startWay = null)
    }

    /** [UiState.startWay]'s sheet shows now. */
    fun startWayShown() {
        state = state.copy(startWay = null)
    }

    private fun start(asItIs: Boolean) {
        if (state.phase != Phase.SignedOut || state.signingIn || flow != null) return
        state = state.copy(signingIn = true, signInError = null)
        viewModelScope.launch {
            offerGone()
            if (!asItIs) {
                // The kept move read again: one that didn't open at the start may now.
                localMove.load()
                // Start syncing given up: the profile comes back from its kept tasks.
                if (localMove.pending != null) {
                    state = state.copy(signingIn = false, keptMove = null)
                    return@launch localMove.restore()
                }
                // A move kept that can't be read: no new profile over it (its tasks may be in it
                // only). Without a profile kept here, the ways with an account stay.
                if (localMove.unreadable) {
                    state = state.copy(signingIn = false, keptMove = KeptMove(localMove.broken, open = state.keptLocal), startWay = null)
                    return@launch
                }
                state = state.copy(keptMove = null)
            }
            val read = withContext(Dispatchers.IO) {
                runCatching {
                    if (asItIs) return@runCatching keys.session()?.takeIf { it.local }
                    // @feature:app.lost-key
                    Aside.makeRoom(getApplication())
                    val fresh = keys.session() == null
                    keys.localProfile().also { if (fresh) GetStartedViewModel.localStarted(getApplication()) }
                }
            }
            if (!asItIs) lost.look()
            val session = read.getOrNull() ?: run {
                Log.w(TAG, "the local profile couldn't be read or kept: ${read.exceptionOrNull()?.let { it::class.simpleName }}")
                state = state.copy(signingIn = false, signInError = "device", startWay = null)
                return@launch
            }
            state = state.copy(signingIn = false)
            val kept = withContext(Dispatchers.IO) { Kept(session, prefs.getString(LAST_SPACE, null), prefs.getString(INBOX, null), lastView = prefs.getString(LAST_VIEW, null)) }
            started(kept, withContext(Dispatchers.IO + NonCancellable) { openEarly(session, firstList(kept)) }, keptOnly = asItIs)
        }
    }

    /**
     * A local profile unlocked: its engine opens with no sync and no poll (the web's local mode
     * never asks a server), and the Inbox is made when this device has none.
     */
    private fun startLocal(userId: String, inbox: Boolean = true) {
        val at = now()
        driver?.let { openEngine(it, userId, at) }
        for (e in waitingActions) driver?.send { e }
        waitingActions.clear()
        // A profile coming back makes it once its own records are in (LocalMove.Host.ownAdded).
        if (inbox) driver?.send { event("lists", "ensureInbox").put("now", at) }
        // Get started's backup step asks whether they're on.
        backupShown()
        writeKept()
    }

    /** What was tapped or typed outside the app and is still on disk (a killed run's, x9r0Vqk6): this core writes it now. */
    private fun writeKept() {
        viewModelScope.launch(Dispatchers.IO) { runCatching { ReminderActions.write(getApplication()) } }
    }

    /**
     * Signed in or unlocked: the sync engine opens and syncs (the core holds the master key now),
     * and from then on [SyncPoll] says when: a failed first sync is retried, and the app polls
     * while it's on screen.
     */
    private fun startSync(userId: String) {
        val at = now()
        inboxAsked = false
        driver?.let { openEngine(it, userId, at) }
        // Reminder buttons tapped while it opened (they wait for the engine in the core).
        for (e in waitingActions) driver?.send { e }
        waitingActions.clear()
        writeKept()
        // An unlock retried by the poll is its sync for now; the sync itself follows at once.
        syncDone(true)
        poll().run()
    }

    /** The open core was asked for the account's Inbox: once, as two at a time would make one each. */
    private var inboxAsked = false

    /**
     * An account without an Inbox (a new one) gets it once a sync went through, as on the web:
     * before that, another device's may still be on its way. Not in a new account a local profile
     * moves into whole (`join` false), nor while a move's step runs or can't be read for now: the
     * profile's own may become its Inbox, and the next sync asks again.
     */
    private fun accountInbox() {
        val session = state.session
        // (It's here: one that's gone later is asked for again.)
        if (state.browse?.inbox != null) inboxAsked = false
        if (inboxAsked || session?.local != false || state.browse?.inbox != null) return
        if (localMove.busy || localMove.unreadable && !localMove.broken) return
        if (localMove.pending?.let { it.join == false && it.into == session.userId } == true) return
        val at = now()
        inboxAsked = driver?.send { event("lists", "ensureInbox").put("now", at) } == true
    }

    /**
     * The sync poll of the core that's open, made with the first sync, and the server's event
     * stream it listens to (`sync.live`): open while the app is on screen.
     */
    private fun poll(): SyncPoll = syncPoll ?: SyncPoll(viewModelScope, ::syncOnce, reconnect = { syncStream?.start() }, now = SystemClock::elapsedRealtime, unanswered = ::unansweredPull).also { p ->
        syncPoll = p
        val h = http
        syncStream = state.session?.let { s ->
            // @feature:sync.live
            SyncStream(viewModelScope, SyncStream.http(s.server) { h?.token }, p::heard, p::down)
        }
        if (!shown) p.visible(false) else syncStream?.start()
    }

    /** The sync's pull, if it has no answer yet; none while the account changes (an unlock, a log-out): theirs are waited for. */
    private fun unansweredPull(): Unanswered? = if (flow == null) driver?.unansweredPull() else null

    private var syncPoll: SyncPoll? = null
    private var syncStream: SyncStream? = null

    /** No sync starts from now on (a log-out, deleting the account, the core closing), nor does the stream stay open. */
    private fun stopSync() {
        syncPoll?.stop()
        syncPoll = null
        syncStream?.close()
        syncStream = null
    }

    /** The sync the poll waits for: its `done` (or the retried unlock's end) completes it. */
    private var syncWaiter: CompletableDeferred<Boolean>? = null

    /** On screen (between the activity's start and stop); read by a wake's receiver too. */
    @Volatile
    private var shown = true

    /** One sync for the poll: sent to the core, true once it ended well. */
    private suspend fun syncOnce(): Boolean {
        syncWaiter?.complete(false)
        val waiter = CompletableDeferred<Boolean>()
        syncWaiter = waiter
        if (!sendSync()) syncDone(false)
        // A sync the core never ends (it can't, but a hang mustn't stop the poll for good).
        return withTimeoutOrNull(SYNC_TIMEOUT_MS) { waiter.await() } ?: false
    }

    /**
     * After a sync, as the web's sync loop: the server is told when the reminders fire (times and
     * tokens, no task; the core sends them only when they changed), for the reminder emails and
     * the user's other devices (a1jkqT0O). Not in local mode: no server.
     */
    // @feature:reminders.email
    private fun uploadReminders() {
        if (state.session?.local != false) return
        val at = now()
        driver?.send { event("reminder", "upload").put("now", at) }
    }

    /**
     * After a sync, as the web's sync loop (pYYOGHqD): the core counts today and sends what's
     * unsent after a yes, or says the question is due. Not in local mode: no server.
     */
    // @feature:onboarding.usage-stats-offer
    private fun usageSynced() {
        if (state.session?.local != false) return
        val at = now()
        driver?.send { event("usage", "synced").put("now", at) }
    }

    /**
     * After a sync, as the web's sync loop (`planAfterSync`, VGdZPQAR): the core asks the server for
     * the plan when it's old or doesn't fit what the sync saw, and says the banners due. Not in local
     * mode: no server.
     */
    // @feature:billing.plan-notices
    private fun planSynced() {
        if (state.session?.local != false) return
        val at = now()
        driver?.send { event("plan", "synced").put("now", at) }
    }

    /** Settings › Plan opened: the plan as the server has it now (the web's `refreshMe`). */
    // @feature:billing.plan
    fun planRead() {
        if (state.session?.local != false) return
        val at = now()
        driver?.send { event("plan", "read").put("now", at) }
    }

    /** A plan's banner closed (its ×): gone at once; the core keeps it away as the web does. */
    // @feature:billing.plan-notices
    fun closePlanNotice(key: String) {
        val at = now()
        state = state.copy(plan = state.plan?.let { p -> p.copy(notices = p.notices.filterNot { it.key == key }) })
        driver?.send { event("plan", "close").put("now", at).put("key", key) }
    }

    /** Where the free trial's start comes from (the server's `entry`): `banner` when its banner opened Settings › Plan. */
    private var trialFrom: String? = null

    /** The free trial's banner's button: Settings › Plan, whose button starts it. */
    // @feature:billing.trial
    fun openPlanOffer() {
        trialFrom = "banner"
        nav.go(Route.SettingsPage("plan"))
    }

    /** Settings › Plan left: a start from there again is Settings'. */
    fun planLeft() {
        trialFrom = null
        state = state.copy(trialFailed = false)
    }

    /** Starts the free trial (the web's `startTrialHere`): its end comes back as the plan's note, and a start syncs. */
    // @feature:billing.trial
    fun startTrial() {
        if (state.trialStarting || state.session?.local != false) return
        val at = now()
        val entry = trialFrom ?: "settings"
        state = state.copy(trialStarting = true, trialFailed = false)
        driver?.send { event("plan", "startTrial").put("now", at).put("entry", entry).put("locale", locale()) }
    }

    /** Send feedback's form (Settings › Feedback): idle, sending, or how the last send ended. */
    // @feature:feedback.send
    private val _feedback = MutableStateFlow(FeedbackSend.Idle)
    val feedback: StateFlow<FeedbackSend> = _feedback

    /**
     * Send feedback's Send: the core sends it to the server that takes feedback (the default
     * server), with the session only when signed in there; a local profile's without an account.
     */
    // @feature:feedback.send
    fun sendFeedback(draft: FeedbackDraft) {
        if (_feedback.value == FeedbackSend.Sending) return
        val s = state.session
        val local = s?.local != false
        val at = now()
        fun event() = draft.event(at, DEFAULT_SERVER, if (local) "" else s!!.server, local)
        fun send(event: JSONObject) {
            _feedback.value = if (driver?.send { event } == true) FeedbackSend.Sending else FeedbackSend.Later
        }
        if (draft.shot == null) return send(event())
        // @feature:feedback.screenshot-redact
        _feedback.value = FeedbackSend.Sending
        viewModelScope.launch {
            val event = withContext(Dispatchers.IO) { runCatching(::event).getOrNull() }
            if (event == null) _feedback.value = FeedbackSend.Later else send(event)
        }
    }

    /** One of the feedback's core events, with where it goes and from where; whether the core took it. */
    private fun feedback(event: String, extra: JSONObject.() -> Unit = {}): Boolean {
        val s = state.session ?: return false
        val at = now()
        return driver?.send { feedbackEvent(event, at, DEFAULT_SERVER, if (s.local) "" else s.server, s.local).apply(extra) } == true
    }

    /** Settings › Feedback is open, or one [thread] in it: the team's replies are asked for. */
    // @feature:feedback.thread
    fun feedbackLook(thread: String?) {
        feedback("look") { thread?.let { put("thread", it) } }
    }

    /** An answer in one of the threads; offline it waits. It shows in the thread once it's kept. */
    // @feature:feedback.thread
    fun feedbackAnswer(thread: String, text: String) {
        feedback("answer") { put("thread", thread).put("text", text) }
    }

    /** A thread is on screen: its newest reply is seen. */
    // @feature:feedback.thread
    fun feedbackSeen(thread: String) {
        feedback("seen") { put("thread", thread) }
    }

    /** Send feedback's form opened again or closed: a fresh one. */
    // @feature:feedback.send
    fun feedbackReset() {
        if (_feedback.value == FeedbackSend.Sending) return
        _feedback.value = FeedbackSend.Idle
        // The form before is gone, and with it what its screenshot was for.
        val at = now()
        viewModelScope.launch(Dispatchers.IO) { FeedbackShots.sweep(getApplication(), at) }
    }

    /** "Send a report?" for the crash the card tells of (feedback/CrashReport.kt), or none. */
    // @feature:feedback.crash-report
    private val _report = MutableStateFlow<ReportAsk?>(null)
    val report: StateFlow<ReportAsk?> = _report

    /** The crash this start asked about (or sent): each crash once. */
    private var reportOf: JSONObject? = null

    /**
     * The app crashed last time ([Crashes.crash]): with Always send crash reports its report goes
     * now; with Ask to send a report the card offers it (the core builds it first, for "What's in
     * it"). Never in local mode.
     */
    // @feature:feedback.crash-report
    fun crashed(crash: JSONObject, askReports: Boolean, alwaysReports: Boolean) {
        if (reportOf === crash) return
        val local = state.session?.local != false
        val move = crash.has("moved")
        val plan = ReportPlan.of(local, askReports, alwaysReports, move)
        if (plan == ReportPlan.None) {
            // Never asked about in local mode, nor later in an account.
            if (move && state.session?.local == true) dropMove()
            return
        }
        reportOf = crash
        val at = now()
        driver?.send { reportEvent(crash, at, local, BuildConfig.VERSION_NAME, plan == ReportPlan.Send) }
    }

    private fun dropMove() {
        viewModelScope.launch(Dispatchers.IO) { MoveTrace.drop(getApplication()) }
    }

    /** The sheet's Send report. */
    // @feature:feedback.crash-report
    fun sendReport() {
        val crash = reportOf ?: return
        if (_report.value?.state != ReportState.Asking && _report.value?.state != ReportState.Failed) return
        _report.update { it?.copy(state = ReportState.Sending) }
        val at = now()
        val sent = driver?.send { reportEvent(crash, at, state.session?.local != false, BuildConfig.VERSION_NAME, true) } == true
        if (!sent) _report.update { it?.copy(state = ReportState.Failed) }
    }

    /** Not now, Don't ask again, or the card went: nothing (more) is asked about this crash. */
    // @feature:feedback.crash-report
    fun reportAnswered() {
        _report.value = null
        Crashes.answered()
    }

    /**
     * The usage statistics' question answered (Share or its ×), or Settings › Privacy's switch: the
     * core keeps it; after the question a toast says where to change it.
     */
    // @feature:onboarding.usage-stats-offer
    // @feature:settings.privacy-security
    fun answerUsage(yes: Boolean) {
        val asked = state.usageOffer
        state = state.copy(usageOffer = false)
        account { it.copy(usage = yes) }
        val at = now()
        driver?.send { event("usage", "choose").put("now", at).put("yes", yes) }
        if (asked) _undo.value = UndoToast(undo = 0, kind = if (yes) "usageThanks" else "usageClosed", count = 0, call = "usage", note = true)
    }

    private fun syncDone(ok: Boolean) {
        // Taken before it's completed: completing may resume the poll at once (the main thread's
        // immediate dispatch), whose next sync sets the next waiter, which must stay.
        val waiter = syncWaiter
        syncWaiter = null
        waiter?.complete(ok)
    }

    /** Whether the device has a network now (the web's `navigator.onLine`); any thread. */
    private fun isOnline(): Boolean = runCatching {
        val cm = connectivity ?: return true
        val n = cm.activeNetwork ?: return false
        cm.getNetworkCapabilities(n)?.hasCapability(NetworkCapabilities.NET_CAPABILITY_INTERNET) == true
    }.getOrDefault(true)

    /** The calendars' `tick` at the time the core asks (`wakeAt`), only while the app is shown. */
    private val calendarWake = CalendarWake(viewModelScope, ::now) { t -> driver?.send { event("screens", "tick").put("now", t) } }

    /** The app came on screen or went off it (the activity's start and stop). */
    fun shown(on: Boolean) {
        shown = on
        calendarWake.shown(on)
        // Its session was refused while it was off screen.
        if (on) sessionOver?.let { if (mayEnd(it)) return endSession(it) }
        // Off screen the stream closes (no radio kept awake for it); shown again it connects anew.
        if (on) {
            syncStream?.takeIf { !it.started }?.start()
        } else {
            syncStream?.close()
            syncPoll?.closed()
        }
        syncPoll?.visible(on)
        // What changed since the unlock (another master key or recovery key).
        if (!on) keepWayBack()
        // The day may have changed while it was away: Today and the dates read the time again.
        if (on) {
            // What the team answered meanwhile (the core asks at most every 6 hours).
            // @feature:feedback.thread
            feedback("start")
            val at = now()
            driver?.send { event("screens", "tick").put("now", at) }
            // (An account's comes after its next sync.)
            if (state.session?.local == true) cleanUp()
        } else {
            // What's shown (and Today) is kept for the next cold start to show at once.
            driver?.send { event("screens", "keep") }
        }
    }

    /** The language the screens were started in. */
    private val screensLanguage = ScreensLanguage()

    /**
     * The activity (re)started: when the app's language changed (Settings › Language starts it
     * again in the new one), the screens start again in it, so the core reads and words dates in it.
     */
    fun languageShown() {
        val session = _states.value.session ?: return
        if (!screensLanguage.changedTo(Locale.getDefault().language)) return
        val at = now()
        driver?.send { screensStart(session, at, getApplication<Application>().getString(R.string.list_inbox)) }
    }

    /** The network came back after it was lost. */
    fun online() {
        syncPoll?.online()
        if (addressUnsure) askEmailStatus()
        // @feature:feedback.offline-queue
        feedback("start")
    }

    /**
     * The core's screens, from the store: for now only Browse, for the Inbox's id (the Inbox is a
     * list of its own, not the account's personal space).
     */
    private fun startScreens(session: Session, d: Driver) {
        val at = now()
        screensLanguage.started(Locale.getDefault().language)
        d.send { screensStart(session, at, getApplication<Application>().getString(R.string.list_inbox)) }
        d.send { event("screens", "show").put("key", JSONObject(Driver.BROWSE)) }
        // The screens the app has open show on this core too.
        screens.attach(d)
        // @feature:search.by-meaning
        // Only the key there is: the runner never makes one.
        MeaningHub.attach(getApplication(), d, session, File(dbPath())) { MeaningRunner.keyOf(getApplication(), keys) }
    }

    /**
     * The sync engine opens, and what asks the core for the account's records at once (the tips,
     * the guide) starts after it: asked before, the core has no engine to answer with, and
     * nothing asks again.
     */
    private fun openEngine(d: Driver, userId: String, at: Long) {
        d.send { event("sync", "open").put("now", at).put("userId", userId) }
        Tips.attach(d::send)
        Ask.attach(d::send)
        Guide.attach(d::send)
        // Feedback written offline goes, and the team's replies are asked for.
        // @feature:feedback.offline-queue
        feedback("start")
    }

    /** Which account flow is running, so its end knows what it ended. */
    @VisibleForTesting
    internal sealed interface Flow {
        /** Signing in, or (with [signUp]) the sign-up itself. */
        data class SignIn(val server: String, val email: String, val signUp: Boolean = false) : Flow

        /** Asking the server what it offers, before a sign-up. */
        data object Methods : Flow

        /** Asking for the sign-up's emailed code. */
        data object SignUpCode : Flow

        /** Asking the server about the invitation the app was opened with. */
        data object Invitation : Flow

        data class Unlock(val session: Session) : Flow

        data object SignOut : Flow

        /** Letting go of [session]'s keys, which the server ended (`endSession`); [locked]: its data didn't open here any more. */
        data class EndSession(val session: Session, val locked: Boolean) : Flow

        /** Local mode's Delete everything (`deleteLocal`). */
        data object DeleteLocal : Flow
        /** Start syncing and what follows ([LocalMove]). */
        data object LocalMove : Flow

        /** A sign-in waiting for its recovery key, put aside: its session ends. */
        data object DropSignIn : Flow

        /** Handing the master key to the device whose link this phone was opened with. */
        data object ApproveLink : Flow

        /** This phone's own link for an unlocked device (`askLink`), and asking whether it answered (`checkLink`). */
        data class AskLink(val signIn: SignIn) : Flow

        data class CheckLink(val signIn: SignIn) : Flow

        /** This phone's link put aside (`dropLink`); the sign-in keeps waiting. */
        data object DropLink : Flow

        /** "Forgot password?": asking the server whether it mails reset links. */
        data class ForgotMethods(val server: String, val email: String) : Flow

        /** Mailing the reset link to [email]. */
        data class Forgot(val email: String) : Flow

        /** Asking what the reset link needs; [withKey]: whether the recovery key typed opens the data. */
        data class CheckReset(val withKey: Boolean) : Flow

        /** Setting the new password with the reset link. */
        data class ResetPassword(val server: String, val email: String) : Flow
        /** Settings › Account: whether the address is confirmed. */
        data object EmailStatus : Flow

        /** Settings › Privacy: whether diagnostics are collected, and about this user. */
        data object Telemetry : Flow

        /** Settings › Privacy: turning diagnostics about this user on or off. */
        data object SetTelemetry : Flow

        /** Settings › Account: mailing the code that confirms the address. */
        data object EmailCode : Flow

        /** Settings › Account: confirming the address with the code. */
        data object ConfirmEmail : Flow

        /** Settings › Account: moving the account to the address [to] (`changeEmail`), or mailing the code for it. */
        data class ChangeEmail(val to: String) : Flow

        /** Settings › Account: changing the password. */
        data object ChangePassword : Flow

        /** Settings › Notifications: whether reminders can be emailed, and are (`reminderEmails`). */
        data object ReminderEmails : Flow

        /** Settings › Notifications: turning reminder emails on or off (`setReminderEmails`). */
        data object SetReminderEmails : Flow

        /** Settings › Account: the signed-in devices (`sessions`). */
        data object Sessions : Flow

        /** Settings › Account: logging one other device out (`revokeSession`). */
        data object RevokeSession : Flow

        /** Settings › Account: logging every other device out (`revokeOtherSessions`). */
        data object RevokeOthers : Flow

        /** Settings › Account: what the server says about itself, for the privacy note (`instance`). */
        data object Instance : Flow

        /** Settings › Profile: this account's safety code (`safetyCode`). */
        data object SafetyCode : Flow

        /** Settings: a new recovery key for the password (`newRecoveryKey`). */
        data object NewRecoveryKey : Flow

        /** Settings: the new recovery key typed in again, saved (`saveRecoveryKey`). */
        data object SaveRecoveryKey : Flow

        /** The recovery key check's answer (`checkRecoveryKey`). */
        data object CheckRecoveryKey : Flow

        /** The recovery key check's schedule (`recoveryCheckDue`, `recoveryCheckLater`). */
        data object RecoveryCheck : Flow

        /** Settings › Your data: whether the local profile's recovery key is known (`backupState`). */
        data object BackupState : Flow

        /** A backup's entries written into [manifest] and [records] (`writeBackup`), then zipped into [uri], or a new file in the backup folder (null). */
        data class WriteBackup(val uri: String?, val manifest: String, val records: String, val files: Boolean, val hold: BackupHold.Run) : Flow

        /** The start screen's restore: a new local profile [session] with the backup's keys (`openBackup`). */
        data class OpenBackup(val session: Session) : Flow

        /** A backup's records merged in (`restoreBackup`); [first]: the new profile's first data, after [OpenBackup]. */
        data class RestoreBackup(val first: Boolean) : Flow

        /** Settings › Account: deleting the account (`deleteAccount`). */
        data object DeleteAccount : Flow

        /** Settings › Account: two-step sign-in's flows ([twoStep]). */
        data class TwoStep(val action: TwoStepAction) : Flow

        /** Settings › Account › Passkeys' flows ([passkeySettings]). */
        data class Passkey(val action: PasskeyAction) : Flow

        /** Signing in with a passkey on [server] (the log-in's). */
        data class PasskeySignIn(
            val server: String,
            /** Offered by itself as the log-in opened ([offerPasskey]), and none picked yet: how it ends isn't said. */
            val offered: Boolean = false,
        ) : Flow

        /** A reset link's data opened with a passkey (`resetPasskey`). */
        data object ResetPasskey : Flow

        /** Back from it: the core drops the master key it held (`forgetResetPasskey`). */
        data object ForgetResetPasskey : Flow

        /** Two-step's "Confirm it's you" with a passkey (`reauthPasskey`). */
        data object TwoStepPasskey : Flow

        /** "Continue with the browser" on [server]: the page to open (`startHandoff`), then the redirect back (`finishHandoff`). */
        data class StartHandoff(val server: String) : Flow

        data class FinishHandoff(val server: String) : Flow
    }

    private var flow: Flow? = null

    private fun accountDone(note: AccountNote) {
        val f = flow
        flow = null
        // @feature:account.unlock-recovery-key
        // The sheet was closed while this flow ran: unless it ended the sign-in after all (the
        // recovery key or the other device was quicker), the waiting sign-in goes now.
        val ended = note is AccountNote.SignedIn && (f is Flow.SignIn || f is Flow.CheckLink)
        if (drops.ended(signedIn = ended) == WaitingDrops.Next.DropSignIn) return sendDropSignIn()
        when (f) {
            is Flow.SignIn -> signedIn(f, note)
            Flow.Methods -> methods(note)
            Flow.SignUpCode -> codeSent(note)
            Flow.Invitation -> invitation(note)
            is Flow.Unlock -> unlocked(f.session, note)
            Flow.SignOut -> signedOut(note)
            is Flow.EndSession -> sessionEnded(f, note)
            Flow.DeleteLocal -> localDeleted(note)
            Flow.DropSignIn -> signInDropped()
            Flow.DropLink -> if (note is AccountNote.Failed) Log.w(TAG, "device link: drop ${note.code}")
            Flow.ApproveLink -> linkApproved(note)
            is Flow.AskLink -> if (note is AccountNote.SignedIn) signedIn(f.signIn, note) else linkAsked(note)
            is Flow.CheckLink -> if (note is AccountNote.SignedIn) signedIn(f.signIn, note) else linkChecked(note)
            Flow.LocalMove -> localMove.done(note)
            is Flow.ForgotMethods -> forgotMethods(f, note)
            is Flow.Forgot -> forgotSent(f, note)
            is Flow.CheckReset -> resetChecked(f, note)
            is Flow.ResetPassword -> resetDone(f, note)
            Flow.EmailStatus -> emailStatus(note)
            Flow.ReminderEmails -> reminderEmailsRead(note)
            Flow.SetReminderEmails -> reminderEmailsSet(note)
            Flow.Telemetry, Flow.SetTelemetry -> telemetryRead(note)
            Flow.EmailCode -> emailCodeSent(note)
            Flow.ConfirmEmail -> emailConfirmed(note)
            is Flow.ChangeEmail -> emailMoved(f, note)
            Flow.ChangePassword -> passwordChanged(note)
            Flow.Sessions -> sessionsListed(note)
            Flow.RevokeSession, Flow.RevokeOthers -> sessionsRevoked(note)
            Flow.Instance -> instanceInfo(note)
            Flow.SafetyCode -> safetyCodeShown(note)
            Flow.NewRecoveryKey -> recoveryKeyMade(note)
            Flow.SaveRecoveryKey -> recoveryKeySaved(note)
            Flow.CheckRecoveryKey -> recoveryKeyChecked(note)
            Flow.RecoveryCheck -> recoveryCheckDue(note)
            Flow.BackupState -> backupStateRead(note)
            is Flow.WriteBackup -> backupWritten(f, note)
            is Flow.OpenBackup -> backupOpened(f.session, note)
            is Flow.RestoreBackup -> backupRestored(f.first, note)
            Flow.DeleteAccount -> accountDeleted(note)
            is Flow.TwoStep -> twoStepSettings.done(f.action, note)
            is Flow.Passkey -> passkeySettings.done(f.action, note)
            is Flow.PasskeySignIn -> passkeySignedIn(f, note)
            is Flow.StartHandoff -> handoffAsked(f, note)
            is Flow.FinishHandoff -> handedOver(f, note)
            Flow.ResetPasskey -> resetPasskeyOpened(note)
            Flow.ForgetResetPasskey -> Unit
            // Ends as its password's would: `reauthed` runs the waiting change again; the user closing the passkey sheet says nothing.
            Flow.TwoStepPasskey -> PasskeyFlows.reauthFailure(PasskeyAction.ReauthPasskey, note).let { code ->
                if (note is AccountNote.Failed && code == null) twoStepSettings.reauthStopped()
                else twoStepSettings.done(TwoStepAction.Reauth, if (note is AccountNote.Failed) AccountNote.Failed(code ?: "failed") else note)
            }
            null -> Log.w(TAG, "account: an end with no flow ($note)")
        }
        // A log-out tapped while that flow ran (the cold start's unlock) goes now.
        if (logoutWaiting && flow == null) {
            logoutWaiting = false
            if (state.session?.local == true) deleteLocal() else logout(all = everything)
        }
        // A link put aside while that flow ran goes now.
        if (flow == null && drops.linkNow(waits = recovering != null)) sendDropLink()
        if (flow == null) queuedFlows.keys.firstOrNull()?.let { queuedFlows.remove(it)?.invoke() }
    }

    /** The account the old app's data waits for has signed in: the activity starts anew, to move it (movein/Mover.kt). */
    val oldDataNext = MutableStateFlow(false)

    /** The tasks whose key this phone has lost (core/Aside.kt), and their page. */
    // @feature:app.lost-key
    val lost = LostStores(app, viewModelScope)

    /** Beside the open store: what opens it again should this phone lose its key ([DeviceKeys.keepWayBack]). */
    private fun keepWayBack() {
        val session = unlockedAs ?: return
        val d = driver ?: return
        viewModelScope.launch(Dispatchers.IO) {
            val key = runCatching { keys.keptKey() }.getOrNull() ?: return@launch
            d.onStore { keys.keepWayBack(it, key, session) }
        }
    }

    fun openLost(n: Int, typed: String) {
        if (state.phase != Phase.SignedOut || state.signingIn || flow != null) return
        lost.open(n, typed) { startAnew() }
    }

    fun lostAgain() = lost.goOn(again = true) { startAnew() }

    /** Without the tasks that don't open: their page goes, and after a way back that failed the app starts. */
    fun withoutLost() = if (lost.state.value.failed) lost.goOn(again = false) { startAnew() } else lost.hide()

    /**
     * A log-in, a sign-up or Get started ended at another account's tasks, which this phone keeps ("bound"), and
     * they said those may go aside ([Aside.setAside]): sealed and whole, until that account logs in here again.
     * Then the place is free, and they go on where they were.
     */
    // @feature:app.lost-key
    fun setOthersAside() {
        if (state.signInError != "bound" || state.phase != Phase.SignedOut || state.signingIn || flow != null) return
        closeDriver()
        state = state.copy(signingIn = true, signInError = null)
        viewModelScope.launch {
            val app = getApplication<Application>()
            val done = withContext(Dispatchers.IO + NonCancellable) {
                runCatching { Aside.setAside(app).also { if (it) asideHere(app, prefs) } }
            }
            done.exceptionOrNull()?.let { Log.w(TAG, "another's tasks not set aside: ${it::class.simpleName}") }
            if (done.getOrDefault(false)) {
                // (Its new task and that one's files went along.)
                draftFiles.letGo()
                attachments.setAside()
                keptDrafts.signedOut()
                cardLines.signedOut()
            }
            state = state.copy(signingIn = false, signInError = if (done.isFailure) "aside_failed" else if (done.getOrThrow()) null else "bound_stays")
            lost.look()
        }
    }

    /** The start again, with what's in place now. */
    private suspend fun startAnew() {
        closeDriver()
        state = state.copy(signingIn = true, signInError = null)
        begin()
        state = state.copy(signingIn = false)
    }

    @VisibleForTesting
    internal fun signedIn(f: Flow.SignIn, note: AccountNote) {
        // What the browser started goes on here (one that failed: its page says so).
        if (state.browserAsked && note !is AccountNote.Failed) state = state.copy(browserAsked = false)
        // @feature:account.unlock-recovery-key
        if (note is AccountNote.NeedsRecoveryKey) {
            // Signed in on the core, which keeps the session until the recovery key opens the data.
            recovering = f
            twoStep = null
            state = state.copy(signingIn = false, signInError = null, twoStep = false, recoverKey = RecoverAsk(note.passphrase))
            return
        }
        if (recovering != null && note is AccountNote.Failed && note.code in KEY_AGAIN) {
            state = state.copy(signingIn = false, signInError = note.code)
            return
        }
        // Any other failure of the recovery step ends the sign-in, its session on the server too.
        if (recovering != null && note !is AccountNote.SignedIn) {
            recovering = null
            stopLinkPoll()
            Log.w(TAG, "recovery failed: ${failure(note)}")
            dropError = failure(note)
            state = state.copy(recoverKey = null, linkShown = null)
            return sendDropSignIn()
        }
        recovering = null
        stopLinkPoll()
        if (state.recoverKey != null || state.linkShown != null) state = state.copy(recoverKey = null, linkShown = null)
        if (note is AccountNote.TwoStep) {
            // The password was right; the code from the authenticator app (or a backup code)
            // comes next, on the same core, which keeps the sign-in it started.
            twoStep = f to note.challenge
            state = state.copy(signingIn = false, signInError = null, twoStep = true)
            return
        }
        if (note !is AccountNote.SignedIn) {
            val code = (note as? AccountNote.Failed)?.code ?: "failed"
            Log.w(TAG, "sign-in failed: $code")
            if (f.signUp && code == "invalid_invite") return inviteGone()
            // An invitation to another address than the one typed: the code proves it after all.
            val p = pendingSignUp
            if (f.signUp && code == "code_required" && p != null) {
                flow = Flow.SignUpCode
                val at = now()
                driver?.send { signUpCodeEvent(p, at) }
                return
            }
            if (f.signUp) {
                // On the code step only what the form must fix goes back to it (the web's LoginScreen).
                if (state.signUpCodeTo != null && code !in SIGN_UP_BACK_TO_FORM) {
                    state = state.copy(signingIn = false, signInError = code)
                    return
                }
                pendingSignUp = null
                closeDriver()
                state = state.copy(signingIn = false, signInError = code, signUpCodeTo = null)
                return
            }
            // A wrong code (or offline) may be typed again; anything else starts over.
            if (twoStep != null && code in CODE_AGAIN) {
                state = state.copy(signingIn = false, signInError = code)
                return
            }
            twoStep = null
            closeDriver()
            state = state.copy(signingIn = false, signInError = code, twoStep = false)
            return
        }
        twoStep = null
        pendingSignUp = null
        if (note.recoveryKey != null) recoveryUnsaved.shows(note.userId)
        state = state.copy(
            twoStep = false,
            signingUp = false,
            signUpCodeTo = null,
            recoveryKey = note.recoveryKey?.let(::RecoveryKey),
            join = null,
        )
        val session = Session(f.server, f.email, note.userId, note.token)
        // From now on the shell sends the session's token with every request.
        http?.token = note.token
        viewModelScope.launch {
            // @feature:app.move-in
            // The old app's data waits for this account: it takes this empty store's place before a sync fills it.
            // (With a new recovery key the account just got new keys: they open nothing old.)
            // Whether one waits has to be known: taken for "none", the first sync would fill the empty store in its place.
            val waits = withContext(Dispatchers.IO) {
                runCatching {
                    if (note.recoveryKey != null) null to false else Aside.waitsFor(getApplication(), session) to MoveGate.waitsFor(getApplication(), session)
                }
            }
            // @feature:app.lost-key
            // This phone's own store of the account, whose key it lost, is newer than the old app's: first.
            val (aside, back) = waits.getOrDefault(null to false)
            val saved = withContext(Dispatchers.IO) {
                runCatching {
                    waits.getOrThrow()
                    if (aside != null) {
                        // Noted before the session is: no start in between syncs into this empty store.
                        Aside.wait(getApplication(), session, aside)
                        keys.saveMovedSession(session)
                    } else if (back) {
                        // In this order: a start in between finds nobody signed in, never this store in use.
                        MoveGate.comeBack(getApplication())
                        keys.saveMovedSession(session)
                    } else {
                        keys.save(session)
                    }
                    note.device?.let { prefs.edit().putString(DEVICE_PREFIX + f.email, it).apply() }
                }
            }
            if (saved.isFailure) {
                Log.w(TAG, "the session couldn't be kept: ${saved.exceptionOrNull()?.let { it::class.simpleName }}")
                // The server made a session this phone can't keep: it ends rather than stays (best effort).
                val h = http
                withContext(Dispatchers.IO) {
                    if (aside != null) runCatching { Aside.waitNoMore(getApplication()) }
                    runCatching { h?.json("POST", "/auth/logout") }
                }
                closeDriver()
                state = state.copy(signingIn = false, signInError = "device")
                return@launch
            }
            // @feature:account.login-two-step
            note.backupLeft?.let { left -> _undo.value = UndoToast(undo = 0, kind = "backupLeft", count = left, call = "account", note = true) }
            if (aside != null) return@launch startAnew()
            if (back) {
                closeDriver()
                oldDataNext.value = true
                return@launch
            }
            unlockedAs = session
            state = state.copy(phase = Phase.Ready, leftAccount = null, changeNotSaved = false, session = session, spaceId = session.userId, signingIn = false)
            driver?.let { startScreens(session, it) }
            startSync(session.userId)
            keepWayBack()
            lost.look()
            localMove.opened(session, newAccount = f.signUp)
            keptMoveSaid(session)
        }
    }

    /** Signed in to an account with a kept move that can't be read: the account sheet says so too ([UiState.keptMove]). */
    // @feature:sync.start
    private fun keptMoveSaid(session: Session) {
        if (session.local) return
        val kept = if (localMove.unreadable) KeptMove(localMove.broken, open = false) else null
        if (state.keptMove != kept) state = state.copy(keptMove = kept)
    }

    private fun unlocked(session: Session, note: AccountNote) {
        when {
            note is AccountNote.Unlocked && note.unlocked -> {
                unlockedAs = session
                if (session.local) startLocal(session.userId) else startSync(session.userId)
                keepWayBack()
                viewModelScope.launch(Dispatchers.IO) {
                    Aside.opened(getApplication())
                    MoveGate.opened(getApplication())
                }
                localMove.opened(session, newAccount = false)
                keptMoveSaid(session)
                // (Only now: before `startLocal` there's no engine it could wait for.)
                if (session.local) cleanUp()
                followStartWay()
            }
            // Get started over the tasks of an account that moved here from the old app without its
            // session: they wait for that account. The profile just made holds nothing and goes.
            session.local && state.keptMove == null && (note as? AccountNote.Failed)?.code == "bound" -> {
                Log.w(TAG, "the store is another account's")
                closeDriver()
                // Gone before a log-in is offered: it must never take that log-in's session with it.
                state = UiState(phase = Phase.SignedOut, signingIn = true, startWays = state.startWays)
                viewModelScope.launch {
                    withContext(Dispatchers.IO) { runCatching { keys.forget() } }
                    state = state.copy(signingIn = false, signInError = "bound")
                }
            }
            // A local profile whose key this device can't open (the keystore lost it): nothing
            // to sign in to; the data stays as it is, and the start screen says so.
            session.local -> {
                Log.w(TAG, "the local profile didn't open: $note")
                closeDriver()
                // Opened as it is over a store that holds none of it: the kept move stays, and
                // opening it again isn't offered.
                val move = state.keptMove?.copy(open = false)
                state = UiState(phase = Phase.SignedOut, signInError = if (move != null) null else "local_keys", keptLocal = true, keptMove = move, startWays = state.startWays)
            }
            // The master key can't be opened here (no device copy, the session refused): the
            // session goes and the password is asked for again.
            note is AccountNote.Unlocked || (note is AccountNote.Failed && note.code in SESSION_GONE) -> {
                Log.w(TAG, "unlock failed: $note")
                endSession(session, locked = true, refused = note is AccountNote.Failed)
            }
            // Offline, or the server failed for now: the local list stays, and the next sync
            // tries the unlock again.
            else -> {
                Log.w(TAG, "unlock failed for now: $note")
                lockedSession = session
                // A retry the poll ran: it failed. A cold start's: the poll retries it.
                if (syncWaiter != null) syncDone(false) else poll().failed()
                state = state.copy(syncStatus = "error", syncError = unlockSyncError(note))
            }
        }
    }

    /** The session the server refused while the app was off screen: ended once it's shown again ([shown]). */
    private var sessionOver: Session? = null

    /** [listener] for a core whose requests [http] sends: a sync the server refused is told with the session it was for. */
    private fun listening(http: Http): DriverListener = object : DriverListener by listener {
        // Of a core that gave way to another (a passkey offered while a password was typed): not that one's answer.
        override fun onAccount(note: AccountNote) {
            viewModelScope.launch { if (http === this@AppViewModel.http) accountDone(note) }
        }

        override fun onSync(note: SyncNote) {
            listener.onSync(note)
            if (note is SyncNote.Failed && note.call == "sync" && BackgroundSync.endedSession(note.error)) viewModelScope.launch { sessionRefused(http) }
        }
    }

    /**
     * A sync's 401 from the server itself, as the web's sync loop takes it: the session is over (logged out
     * from another device, the password changed), so the log-in is asked for. [from]: the core it's from; a
     * late one of a core that's gone says nothing about the session there is now.
     */
    private fun sessionRefused(from: Http) {
        val s = unlockedAs ?: return
        if (from !== http || from.token != s.token || !mayEnd(s)) return
        if (shown) return endSession(s)
        // Off screen the notice says it ([SyncNotice]); noted, so that a start before this app is shown again ends it too.
        sessionOver = s
        viewModelScope.launch(Dispatchers.IO) { runCatching { keys.ended(s) } }
    }

    /** Whether [s] is the account open now, with nothing under way that changes that by itself (else the next sync says it again). */
    private fun mayEnd(s: Session) = !s.local && s === unlockedAs && state.phase == Phase.Ready && driver != null &&
        flow == null && queuedFlows.isEmpty() && !state.loggingOut && !state.signingIn && !localMove.busy

    /**
     * Lets go of [session], which the server ended, so that its account logs in again (the web's `unbindDevice`
     * and lock): its screens go first, then the core drops its keys and says whose store it is, so that no other
     * account takes it over; its tasks, unsynced ones among them, stay sealed for its next log-in. In an order
     * that ends the same way at the next start wherever it's cut off ([DeviceKeys.ended]). [locked]: its data
     * doesn't open here any more; [refused]: the server said so (never: it couldn't be reached).
     */
    private fun endSession(session: Session, locked: Boolean = false, refused: Boolean = true) {
        val open = state.phase == Phase.Ready && !locked
        flow = Flow.EndSession(session, locked)
        sessionOver = null
        stopSync()
        syncDone(false)
        forgetToast()
        state = UiState(phase = Phase.SignedOut, signingIn = true, startWays = state.startWays)
        viewModelScope.launch {
            // What's typed in an open card is written as the card goes: with this core, still open.
            if (open) delay(CARD_SAVES_MS)
            draftQueue.flush()
            withContext(Dispatchers.IO) {
                runCatching { keys.ended(session) }
                // The old app's copy of its session goes too.
                if (refused) runCatching { OldCopy.ask(getApplication(), session.userId, OldCopy.What.Keys) }
            }
            val at = now()
            if (driver?.send { event("account", "endSession").put("now", at).put("userId", session.userId) } != true) accountDone(AccountNote.Failed("closed"))
        }
    }

    /** The core let go of [f]'s keys; or it couldn't write that: then the session stays noted as over, and the next start tries again. */
    private fun sessionEnded(f: Flow.EndSession, note: AccountNote) {
        val done = note is AccountNote.SignedOut
        if (!done) Log.w(TAG, "ending the session: $note")
        val app = getApplication<Application>()
        // (Tasks typed over other apps stay, sealed, for its next log-in: they were told as added. QuickAdds.)
        if (f.locked) {
            // (The photos taken for them stay on the phone for the account, as its other unsent ones.)
            draftFiles.letGo()
            keptDrafts.signedOut()
            cardLines.signedOut()
        }
        // What waited for a turn isn't the next log-in's, nor is what was asked for this one's settings.
        localMove.dropped(queued = queuedFlows.containsKey(Flow.LocalMove))
        queuedFlows.clear()
        accountSettingsAsked = false
        twoStepSettings.reset()
        passkeySettings.reset()
        recoveryCheckAsked = false
        syncedOnce.value = false
        trialFrom = null
        // Its held files go with it: signed in again, they're fetched again.
        heldFor = null
        holdAgainAt = 0L
        closeDriver(then = {
            if (done) runCatching { keys.forget() }
            // No reminder of an account this phone can't open any more. One whose session ended rings on, as its
            // notice says and as in the Capacitor app: a missed one is worse. A Done waits for the log-in either way.
            if (f.locked) runCatching { Notices.clear(app, taps = false) } else runCatching { GlanceBook.clear(app) }.also { runCatching { TodayWidget.update(app) } }
            runCatching { QuickAddNotice.refresh(app) }
            runCatching { WatchLink.signedOut(app, ended = true) }
        })
        state = UiState(phase = Phase.SignedOut, signInError = "locked", startWays = state.startWays)
    }

    private fun signedOut(note: AccountNote) {
        if (note is AccountNote.SignedOut) {
            // The core cleared the store (a failed server call only warned).
            forgetHere(gone = OldCopy.What.Data)
            return
        }
        // Not signed out: the session and the store stay, and so does syncing (its wakes come back with the next sync).
        Log.w(TAG, "sign-out: $note")
        wakeKept = null
        val unsynced = (note as? AccountNote.Failed)?.takeIf { it.code == "unsynced" }?.let { it.count ?: 0 }
        if (unsynced == null) everything = false
        state = state.copy(loggingOut = false, logoutUnsynced = unsynced)
        stayedLoggedIn()
        if (refusedMeanwhile) _undo.value = UndoToast(undo = 0, kind = "notSaved", count = 0, call = "account", note = true)
        refusedMeanwhile = false
        toldMeanwhile = false
        poll().run()
    }

    /**
     * Signed out: the core goes, and with it the session, the reminders and the screen's state (the
     * web's `forget`). [local]: a local profile deleted (Delete everything), whose store, storage key
     * and profile go once the store is closed; until then nothing can start on this phone. [gone]: the
     * person asked for it (never a profile that only leaves its store): what the Capacitor app still
     * has of them goes too, and that is noted before anything here forgets who it was.
     */
    @VisibleForTesting
    internal fun forgetHere(local: Boolean = false, gone: OldCopy.What? = null): Job {
        val who = state.session
        val all = everything
        everything = false
        fun oldCopyGoes() {
            if (gone == null || who == null) return
            runCatching { OldCopy.ask(getApplication(), who.userId, gone) }
            // @feature:app.lost-key
            // What a second move replaced is theirs as well (nothing is moving: the app is open).
            runCatching { MoveGate.beforeGone(getApplication()) }
            // Theirs that this phone can't open too, as the question said.
            runCatching { Aside.removeOf(getApplication(), who) }
            if (gone == OldCopy.What.Data && all) runCatching { Aside.removeKept(getApplication()) }
        }
        // A move's step that waited for the core goes with it: it isn't running any more.
        localMove.dropped(queued = queuedFlows.containsKey(Flow.LocalMove))
        // An account's store goes: an Add into it that wasn't all pushed is added again.
        if (state.session?.local != true) localMove.storeCleared()
        queuedFlows.clear()
        wakeKept = null
        // Delete everything takes the kept move only when it's this profile's (and could be read).
        val move = local && !localMove.unreadable && localMove.pending?.userId == state.session?.userId
        if (move) localMove.dropped()
        accountSettingsAsked = false
        twoStepSettings.reset()
        passkeySettings.reset()
        recoveryCheckAsked = false
        // The comment typed a moment ago isn't written into the store being cleared.
        draftQueue.drop()
        closeDriver(
            then = if (!local) null else {
                {
                    oldCopyGoes()
                    deletedLocally(getApplication(), keys, File(dbPath()), move)
                    runCatching { Aside.sweep(getApplication()) }
                    viewModelScope.launch(Dispatchers.Main) {
                        // Read once they're gone: the look below may have come before this.
                        lost.look()
                        state = state.copy(signingIn = false)
                    }
                }
            },
        )
        // The photos and scans whose upload never succeeded: plaintext of the account that's gone.
        attachments.forget()
        commentFiles.forget()
        // A new task of the account that's gone: not kept for the next one (nor by its card still open).
        keptDrafts.signedOut()
        cardLines.signedOut()
        forgetToast(left = gone != null)
        syncedOnce.value = false
        // The plan was the account's that's gone.
        trialFrom = null
        // Its held files go with it: signed in again, they're fetched again.
        heldFor = null
        holdAgainAt = 0L
        state = state.copy(plan = null, trialStarting = false, trialFailed = false)
        signOuts.value++
        val app = getApplication<Application>()
        // What was shared for them and not saved yet: none of it from here on.
        if (gone != null) keptShares.loggedOut()
        val forgotten = viewModelScope.launch(Dispatchers.IO) {
            // (Its files before the session: after that nothing would come back for them.)
            // Those of somebody else whose tasks were set aside here wait for them, as their quick adds do ([QuickAdds.clear]).
            if (gone != null) {
                val aside = if (all) emptySet() else runCatching { Aside.users(app) }.getOrNull()
                val theirs = { user: String -> user != who?.userId && (aside == null || user in aside) }
                runCatching { keptShares.clear(theirs.takeIf { aside == null || aside.isNotEmpty() }) }
            }
            // A local profile's goes with its store (above), after it.
            // (Whose a quick add is can only be told while the session is here.)
            val typed = gone != null && !local && runCatching { QuickAdds.any(app) }.getOrDefault(false)
            if (!local) {
                oldCopyGoes()
                runCatching { keys.forget(data = gone != null) }
                // The attachments this account was told to keep: a log-out takes them, as in the old app.
                if (gone != null) runCatching { Transfers.heldOf(app).deleteRecursively() }
            }
            // The account logged out or the profile deleted: nothing left to lock (a session the server ended keeps it).
            if (local || gone != null) runCatching { AppLock.of(app).forget() }
            // Without a session nothing is taken any more. What was tapped or typed outside the app since
            // [logout] handed on the rest goes with the account: said, never left as if it were saved.
            // (A profile leaving its store still holds them.)
            if (gone != null && !local) {
                QuickAdds.release()
                if (typed || runCatching { PendingActions.changes(app) > 0 || WatchLink.waits(app) }.getOrDefault(false)) viewModelScope.launch(Dispatchers.Main) { lostMeanwhile() }
            }
            signedOutHere(app, prefs, who)
            lost.look()
        }
        // Signing in or Get started waits for a deleted profile's files (signingIn).
        // A profile that leaves its store is still moving until this is done ([LocalMove.Host.moving]).
        // The start screen's ways, once decided, stay: they aren't asked again ([askStartWays]).
        val way = state.startWay.takeIf { !local && localMove.pending != null }
        // @feature:account.logout @feature:account.delete
        val left = when (gone.takeIf { !local && who != null }) {
            OldCopy.What.Data -> LeftAccount.LoggedOut
            OldCopy.What.Account -> LeftAccount.Deleted
            else -> null
        }
        state = UiState(phase = Phase.SignedOut, signingIn = local, localMoving = localMove.pending != null, localMoveBusy = state.localMoveBusy, startWays = state.startWays, startWay = way, leftAccount = left, changeNotSaved = (refusedMeanwhile || toldMeanwhile) && left == LeftAccount.LoggedOut)
        refusedMeanwhile = false
        toldMeanwhile = false
        return forgotten
    }

    /**
     * Settings › Your data's Delete everything: a local profile's ([deleteLocal]); signed in, the
     * log-out, which syncs first and asks when changes haven't reached the server.
     */
    // @feature:settings.local-delete
    fun deleteEverything() {
        if (state.session?.local != true) return logout(all = true)
        everything = true
        deleteLocal()
    }

    /**
     * Local mode's Delete everything (the web's `deleteLocal`, asked first by Your data's dialog):
     * the core stops the engine and clears the store (`deleteLocal`), then the profile, its storage
     * key and the store's files go from the phone and the start screen shows, with no profile kept.
     */
    private fun deleteLocal() {
        if (state.loggingOut || state.phase != Phase.Ready || state.session?.local != true) return
        // Its tasks may be half way into an account or back (lane 5): finish or cancel that first.
        if (localMove.busy || quickAddsFirst) {
            state = state.copy(localMoveError = "moving")
            return
        }
        // Its unlock is on the core now: the delete follows its end.
        if (flow != null) {
            logoutWaiting = true
            return
        }
        val d = driver ?: run { forgetHere(local = true, gone = OldCopy.What.Data); return }
        state = state.copy(loggingOut = true)
        flow = Flow.DeleteLocal
        val at = now()
        d.send { event("account", "deleteLocal").put("now", at) }
    }

    /** The core cleared the local profile's store: everything else of it goes (a failure too: the files go anyway). */
    private fun localDeleted(note: AccountNote) {
        if (note !is AccountNote.SignedOut) Log.w(TAG, "delete local: $note")
        // A kept move of this profile's goes with the store (forgetHere, DeviceKeys.deleteLocal).
        forgetHere(local = true, gone = OldCopy.What.Data)
    }

    /** [UiState.localMoveError] was seen. */
    fun localMoveErrorSeen() {
        state = state.copy(localMoveError = null)
    }

    /**
     * Start syncing (the web's `openSyncFlow(entry)`): this device's profile moves out of the store
     * ([LocalMove]), then the start screen offers an account. [entry]: where it was tapped
     * (`settings`: the account sheet; `share`: a Share in a local profile); no telemetry is sent.
     */
    // @feature:sync.start
    @Suppress("UNUSED_PARAMETER")
    fun startSyncing(entry: String = "settings") = startSyncing(lose = false)

    /** Start syncing once [UiState.unsentComments] was answered with Continue: they're lost. */
    // @feature:sync.start
    fun startSyncingAnyway() {
        state = state.copy(unsentComments = null)
        startSyncing(lose = true)
    }

    /** [UiState.unsentComments] answered with Cancel: nothing moves. */
    fun unsentCommentsSeen() {
        state = state.copy(unsentComments = null, startWay = null)
    }

    /**
     * Unsent comment drafts aren't carried by the bundle (they're this device's, not records):
     * asked about first ([UiState.unsentComments]), unless [lose]. (Not kept in the store first:
     * it's cleared.)
     */
    private fun startSyncing(lose: Boolean) {
        if (!canStartSyncing || localMove.busy) return
        val drafts = unsentComments(_commentDrafts.value) + _commentEdits.value.size
        if (drafts > 0 && !lose) {
            state = state.copy(unsentComments = drafts)
            return
        }
        if (quickAddsFirst) return
        // Moving from the tap on: no new task, folder backup or Delete everything in between.
        quickAddsFirst = true
        state = state.copy(localMoveBusy = true)
        viewModelScope.launch {
            // What was typed over other apps goes into the store before it's packed, and nothing
            // more is taken until the move is over: it would be left behind.
            try {
                val written = withContext(Dispatchers.IO) { QuickAdds.handOver(getApplication()) }
                if (canStartSyncing) if (written) localMove.startSyncing(localJoin) else localMoveHost.failed("failed")
            } finally {
                quickAddsFirst = false
                // It didn't start: what's typed is taken again, and no sheet waits for it.
                if (!localMove.leaving) {
                    localMoveHost.moving(false)
                    if (state.startWay != null) state = state.copy(startWay = null)
                }
            }
        }
    }

    /** Start syncing waits for [QuickAdds.handOver]; main thread only. */
    private var quickAddsFirst = false

    /**
     * Whether a profile leaving its store takes nothing any more, also not what waits on disk
     * (reminders' buttons, quick adds): not yet while [quickAddsFirst], whose point is that these
     * still go in and are packed.
     */
    private fun takesNone(s: UiState = state) = s.localMoveBusy && !quickAddsFirst

    // @feature:sync.local-tasks-choice
    fun addLocalTasks() = localMove.add()

    /** Not now (or Back) after an Add that failed only for the network: they go in once online. */
    // @feature:sync.local-tasks-choice
    fun notNowLocalTasks() = localMove.notNow()

    fun keepLocalTasks() = localMove.keep()

    fun deleteLocalTasks() = localMove.delete()

    /** Log out tapped (the account sheet, this phone's row in Settings › Account): asked first ([UiState.logoutAsk]). */
    // @feature:account.logout
    fun askLogout() {
        if (state.loggingOut || state.phase != Phase.Ready || state.session?.local == true) return
        state = state.copy(logoutAsk = true)
    }

    /** "Log out?" answered Cancel: one that still waited for another flow doesn't go either. */
    fun stayLoggedIn() {
        logoutWaiting = false
        everything = false
        state = state.copy(logoutAsk = false)
    }

    /**
     * Logs out (`{"feature":"account","event":"signOut"}`): the core syncs first, refuses while
     * changes haven't reached the server unless [force] (then [UiState.logoutUnsynced] asks), ends
     * the session on the server and clears the store. [all]: Delete everything, which [force] goes on with.
     */
    // @feature:account.logout
    fun logout(force: Boolean = false, all: Boolean = false) {
        if (!force) everything = all
        state = state.copy(logoutAsk = false)
        // A profile on this device only has no account to log out of (its sheet offers none).
        if (state.loggingOut || state.phase != Phase.Ready || state.session?.local == true) return
        // An unlock (the cold start's, or a retry) is on the core now: the log-out follows its end.
        if (flow != null) {
            logoutWaiting = true
            return
        }
        val d = driver ?: run { forgetHere(gone = OldCopy.What.Data); return }
        state = state.copy(loggingOut = true, logoutUnsynced = null)
        // No sync starts while the core signs out (it syncs once itself first).
        stopSync()
        pushSoon?.cancel()
        flow = Flow.SignOut
        refusedMeanwhile = false
        toldMeanwhile = false
        viewModelScope.launch {
            // What was tapped in a notification or typed over other apps goes into the store first, and from
            // here on nothing more is taken there: it would be told as added and go with the store.
            val app = getApplication<Application>()
            val waits = withContext(Dispatchers.IO) { if (QuickAdds.handOver(app, if (force) 0 else QuickAdds.HAND_OVER_MS)) 0 else runCatching { notWritten(app) }.getOrDefault(1) }
            // Gone meanwhile, by another way out.
            if (driver !== d || flow != Flow.SignOut) return@launch QuickAdds.release()
            if (waits > 0 && !force) {
                flow = null
                return@launch signedOut(AccountNote.Failed("unsynced", count = waits))
            }
            // The server stops waking this phone while the session still holds (it drops the subscription with the session too).
            state.session?.let { s -> launch(Dispatchers.IO) { runCatching { Wake.unsubscribe(app, s) } } }
            val at = now()
            d.send { event("account", "signOut").put("now", at).put("force", force) }
        }
    }

    /** How many taps in notifications and tasks typed outside the app no core has written yet. */
    private fun notWritten(app: Application): Int = PendingActions.changes(app) + QuickAdds.waiting(app).size.let { if (it == 0 && QuickAdds.any(app)) 1 else it }

    /** The log-out ended without one: what's tapped and typed outside the app is taken again, and what wasn't written yet is. */
    private fun stayedLoggedIn() {
        QuickAdds.release()
        viewModelScope.launch(Dispatchers.IO) { runCatching { if (notWritten(getApplication()) > 0) QuickAdds.write(getApplication()) } }
    }

    /** The core refused an edit made while it logs out (it takes none once it has counted what isn't synced); main thread only. */
    private var refusedMeanwhile = false

    /** As [refusedMeanwhile], of one whose own toast is up already (a comment's, an Undo's): only a log-out that goes through has to say it. */
    private var toldMeanwhile = false

    /** The start screen says it, if it's still the log-out's. */
    private fun lostMeanwhile() {
        if (state.leftAccount == LeftAccount.LoggedOut) state = state.copy(changeNotSaved = true)
    }

    /**
     * Starts one of Settings › Account's flows on the signed-in core: only while signed in and
     * no other account flow runs (an unlock, a log-out); otherwise the tap does nothing.
     */
    private fun accountFlow(f: Flow, busy: (AccountSettingsState) -> AccountSettingsState, event: (Long) -> JSONObject) {
        val d = driver
        if (d == null || state.phase != Phase.Ready || state.loggingOut) return
        // Another account flow is running (the cold start's unlock, the email's status): this one
        // goes when it ended (of each kind, the last tap wins). It shows busy only once it started,
        // so a queued one that never starts (logged out meanwhile) leaves nothing busy.
        if (flow != null) {
            queuedFlows.remove(f)
            queuedFlows[f] = { accountFlow(f, busy, event) }
            return
        }
        state = state.copy(accountSettings = busy(state.accountSettings))
        flow = f
        val at = now()
        d.send { event(at) }
    }

    /** The address the account signs in with, asked for when a flow starts: one that waited for an address change proves the password with the new one. */
    private fun signInEmail() = state.session?.email.orEmpty()

    private fun account(change: (AccountSettingsState) -> AccountSettingsState) {
        state = state.copy(accountSettings = change(state.accountSettings))
    }

    private fun failure(note: AccountNote) = (note as? AccountNote.Failed)?.code ?: "failed"

    /**
     * Settings › Account is shown: asks whether the address is confirmed (`emailStatus`) and for
     * the signed-in devices (`sessions`).
     */
    // @feature:account.email-confirm
    // @feature:account.logout-others
    fun accountSettingsShown() {
        // Once per visit to Settings (the web's page mount), not each time the section scrolls back
        // into view: Settings' list composes it anew then.
        if (accountSettingsAsked) return
        accountSettingsAsked = true
        // Confirmed too: the address may have moved on another device, and the forms below prove the password with it.
        askEmailStatus()
        loadDevices()
        // @feature:settings.diagnostics
        if (state.accountSettings.telemetry == null) {
            accountFlow(Flow.Telemetry, { it }) { at -> event("account", "telemetry").put("now", at) }
        }
        // @feature:settings.privacy-security
        val at = now()
        driver?.send { event("usage", "read").put("now", at) }
    }

    /**
     * A Share sheet opened: asks again whether the address is confirmed, unless it is (the web's
     * ShareDialog `load()`, confirmed on another device meanwhile), so the sheet asks for it first.
     */
    // @feature:share.invite
    fun shareShown() {
        if (state.accountSettings.emailVerified != true) askEmailStatus()
    }

    private fun askEmailStatus() = accountFlow(Flow.EmailStatus, { it }) { at -> event("account", "emailStatus").put("now", at) }

    /** Settings › Profile shows the safety code: asks the core for it, once. */
    // @feature:account.safety-code
    fun safetyCodeOpened() {
        if (state.accountSettings.safetyCode == null) {
            accountFlow(Flow.SafetyCode, { it }) { at -> event("account", "safetyCode").put("now", at) }
        }
    }

    private fun safetyCodeShown(note: AccountNote) {
        if (note is AccountNote.SafetyCode) account { it.copy(safetyCode = note.code) }
        else Log.w(TAG, "safety code: ${failure(note)}")
    }

    /**
     * Deletes the account (`deleteAccount`, the web's `app.deleteAccount`): the core proves it
     * with the [password], hands over or deletes each shared list the user owns as the core's
     * Delete account screen worked out ([lists]), then clears the store. Deleted, the app returns
     * to the signed-out start as after logging out; the password goes to the core and nowhere else.
     */
    // @feature:account.delete
    fun deleteAccount(password: String, lists: List<Handover>) {
        if (state.session == null) return
        if (state.accountSettings.deleteBusy || password.isEmpty() || driver == null || state.phase != Phase.Ready) return
        // No sync starts while the core deletes (it stops the engine itself once deleted); a
        // failure starts syncing again.
        stopSync()
        pushSoon?.cancel()
        accountFlow(Flow.DeleteAccount, { it.copy(deleteBusy = true, deleteError = null) }) { at ->
            event("account", "deleteAccount").put("now", at).put("email", signInEmail()).put("password", password)
                .put("lists", JSONArray(lists.map { it.json() }))
        }
    }

    private fun accountDeleted(note: AccountNote) {
        if (note is AccountNote.Deleted) {
            // The core cleared the store: what's left here goes, as after logging out.
            forgetHere(gone = OldCopy.What.Account)
            return
        }
        Log.w(TAG, "delete account: ${failure(note)}")
        account { it.copy(deleteBusy = false, deleteError = failure(note)) }
        poll().run()
    }

    /** Settings › Account asked the core this visit (reset when Settings is left). */
    private var accountSettingsAsked = false

    /** Settings was left: the next visit asks again. */
    fun accountSettingsLeft() {
        accountSettingsAsked = false
    }

    /** The privacy note opened in Settings: asks the server about itself once (`instance`). */
    // @feature:account.privacy-note
    fun privacyOpened() {
        if (state.accountSettings.instance != null) return
        accountFlow(Flow.Instance, { it }) { at -> event("account", "instance").put("now", at) }
    }

    /**
     * Settings › Privacy's Send diagnostics (the web's `toggleTelemetry`): saved on the server
     * (`setTelemetry`); offline, it stays as it was and says so.
     */
    // @feature:settings.diagnostics
    fun setTelemetry(on: Boolean) {
        if (state.accountSettings.telemetryBusy) return
        accountFlow(Flow.SetTelemetry, { it.copy(telemetryBusy = true, telemetryError = false) }) { at ->
            event("account", "setTelemetry").put("now", at).put("on", on)
        }
    }

    private fun telemetryRead(note: AccountNote) {
        if (note is AccountNote.Telemetry) {
            account {
                val usage = note.usageStats ?: it.telemetry?.usageStats ?: false
                it.copy(telemetry = Telemetry(note.available, note.on, usage), telemetryBusy = false, telemetryError = false)
            }
        } else {
            Log.w(TAG, "telemetry: ${failure(note)}")
            account { it.copy(telemetryBusy = false, telemetryError = it.telemetryBusy) }
        }
    }

    private fun instanceInfo(note: AccountNote) {
        // Failed: the note stays general (the web's `info = null`).
        if (note is AccountNote.Instance) account { it.copy(instance = note.info) }
        else Log.w(TAG, "instance: ${failure(note)}")
    }

    /** Account settings flows asked for while another ran, in order: each starts when the one before ended. */
    private val queuedFlows = LinkedHashMap<Flow, () -> Unit>()

    /** Asks the core for the signed-in devices (`sessions`): it answers them as the list shows them. */
    private fun loadDevices() = accountFlow(Flow.Sessions, { it }) { at -> event("account", "sessions").put("now", at) }

    private fun sessionsListed(note: AccountNote) = account {
        if (note is AccountNote.Sessions) {
            it.copy(devices = note.devices, devicesError = null)
        } else {
            Log.w(TAG, "sessions: ${failure(note)}")
            it.copy(devicesError = DevicesError.Load)
        }
    }

    /**
     * Logs a device out (DeviceList's `revoke`): this device's row asks to log this device out ([askLogout]);
     * another's ends its session (`revokeSession`), and the list is asked for again.
     */
    // @feature:account.logout-others
    fun logOutDevice(row: DeviceRow) {
        if (row.current) return askLogout()
        if (state.accountSettings.devicesBusy) return
        accountFlow(Flow.RevokeSession, { it.copy(devicesBusy = true, devicesError = null) }) { at ->
            event("account", "revokeSession").put("now", at).put("id", row.id)
        }
    }

    /** "Log out all other devices" confirmed (`revokeOtherSessions`): every session but this one and API keys'. */
    // @feature:account.logout-others
    fun logOutOtherDevices() {
        if (state.accountSettings.devicesBusy) return
        accountFlow(Flow.RevokeOthers, { it.copy(devicesBusy = true, devicesError = null) }) { at ->
            event("account", "revokeOtherSessions").put("now", at)
        }
    }

    private fun sessionsRevoked(note: AccountNote) {
        val ok = note is AccountNote.SessionsEnded
        if (!ok) Log.w(TAG, "revoke: ${failure(note)}")
        account { it.copy(devicesBusy = false, devicesError = if (ok) null else DevicesError.LogOut) }
        if (ok) loadDevices()
    }

    /** Settings › Notifications is shown, signed in: whether reminders can be emailed, and are. */
    // @feature:reminders.email
    fun reminderEmailsShown() {
        if (state.session?.local != false) return
        accountFlow(Flow.ReminderEmails, { it }) { at -> event("account", "reminderEmails").put("now", at) }
    }

    private fun reminderEmailsRead(note: AccountNote) {
        if (note is AccountNote.ReminderEmails) account { it.copy(reminderEmails = note.emails) }
        else Log.w(TAG, "reminder emails: ${failure(note)}")
    }

    /** "Email me when a reminder is due", in the app's language (as the web's `toggleEmails`). */
    // @feature:reminders.email
    fun setReminderEmails(on: Boolean) {
        val emails = state.accountSettings.reminderEmails ?: return
        if (emails.busy) return
        val locale = if (getApplication<Application>().resources.configuration.locales[0].language == "de") "de" else "en"
        accountFlow(Flow.SetReminderEmails, { it.copy(reminderEmails = emails.copy(busy = true, failed = false)) }) { at ->
            event("account", "setReminderEmails").put("now", at).put("on", on).put("locale", locale)
        }
    }

    private fun reminderEmailsSet(note: AccountNote) {
        val ok = note as? AccountNote.ReminderEmailsSet
        if (ok == null) Log.w(TAG, "reminder emails: ${failure(note)}")
        account { a ->
            a.copy(reminderEmails = a.reminderEmails?.let { e -> e.copy(on = ok?.on ?: e.on, busy = false, failed = ok == null) })
        }
    }

    /** An email change failed, and the server hasn't said since which address the account has: asked again [online]. */
    private var addressUnsure = false

    private fun emailStatus(note: AccountNote) {
        if (note !is AccountNote.EmailStatus) {
            Log.w(TAG, "email status: ${failure(note)}")
            return
        }
        if (note.from !== driver) return
        addressUnsure = false
        account { it.copy(emailVerified = note.verified) }
        // Another address than this phone's: a change whose answer got lost went through after all.
        if (note.email.isNotEmpty() && readdress(note.email)) account { it.emailMoved(note.email, note.verified) }
    }

    /**
     * Changes the account's address to [to] (`changeEmail`). Without a [code] the core checks the password
     * and mails one there; with it (or on a server that can't mail) the account moves. The password goes to
     * the core and nowhere else.
     */
    // @feature:account.change-email
    fun changeEmail(to: String, password: String, code: String?) {
        if (state.session == null) return
        val address = to.trim().lowercase(Locale.ROOT)
        if (address.isEmpty() || state.accountSettings.emailChange.busy) return
        accountFlow(Flow.ChangeEmail(address), { it.copy(emailChange = it.emailChange.copy(busy = true, error = null, done = null)) }) { at ->
            event("account", "changeEmail").put("now", at).put("email", signInEmail()).put("to", address).put("password", password)
                .put("code", code ?: JSONObject.NULL).put("locale", locale())
        }
    }

    /** "Another address": the new address is asked for again. */
    // @feature:account.change-email
    fun otherEmail() = account { it.copy(emailChange = it.emailChange.copy(sentTo = null, error = null)) }

    private fun emailMoved(f: Flow.ChangeEmail, note: AccountNote) {
        when (note) {
            is AccountNote.EmailChanged -> if (note.from === driver) {
                readdress(note.email)
                account { it.emailMoved(note.email) }
            }
            is AccountNote.CodeSent -> account { it.copy(emailChange = EmailChange(sentTo = f.to)) }
            else -> {
                val code = failure(note)
                Log.w(TAG, "email change failed: $code")
                account { it.copy(emailChange = it.emailChange.failed(code)) }
                // Its answer may be all that got lost: the server knows which address the account has.
                addressUnsure = true
                askEmailStatus()
            }
        }
    }

    /** The account open here signs in with [email] from now on: what asks for its password names it. False: it did already. */
    private fun readdress(email: String): Boolean {
        val now = unlockedAs ?: return false
        if (now.local || now.email.equals(email, ignoreCase = true)) return false
        val next = now.copy(email = email)
        unlockedAs = next
        state = state.copy(session = next)
        // The core's screens know the user by the address too.
        val at = now()
        driver?.send { screensStart(next, at, getApplication<Application>().getString(R.string.list_inbox)) }
        // (Not kept: the next look at the server's status says it again.)
        viewModelScope.launch(Dispatchers.IO) {
            runCatching { keys.readdress(now, email) }.onFailure { Log.w(TAG, "the new address couldn't be kept: ${it::class.simpleName}") }
        }
        return true
    }

    /** Mails the code that confirms the account's address (`emailCode`, purpose `confirm`). */
    // @feature:account.email-confirm
    fun sendEmailCode() {
        if (state.accountSettings.emailBusy) return
        accountFlow(Flow.EmailCode, { it.copy(emailBusy = true, emailError = null) }) { at ->
            event("account", "emailCode").put("now", at).put("purpose", "confirm").put("locale", locale())
        }
    }

    private fun emailCodeSent(note: AccountNote) = account {
        when {
            note is AccountNote.CodeSent && note.sent -> it.copy(emailBusy = false, codeSent = true)
            // This server can't mail: there's no code to confirm with.
            note is AccountNote.CodeSent -> it.copy(emailBusy = false, emailError = "no_mail")
            failure(note) == "already_verified" -> it.copy(emailBusy = false, emailVerified = true, emailConfirmed = true, codeSent = false)
            else -> it.copy(emailBusy = false, emailError = failure(note))
        }
    }

    /** Confirms the account's address with the mailed [code] (`confirmEmail`). */
    // @feature:account.email-confirm
    fun confirmEmail(code: String) {
        val c = code.filterNot(Char::isWhitespace)
        if (c.isEmpty() || state.accountSettings.emailBusy) return
        accountFlow(Flow.ConfirmEmail, { it.copy(emailBusy = true, emailError = null) }) { at ->
            event("account", "confirmEmail").put("now", at).put("code", c)
        }
    }

    private fun emailConfirmed(note: AccountNote) = account {
        if (note is AccountNote.EmailConfirmed) {
            it.copy(emailBusy = false, emailVerified = true, emailConfirmed = true, codeSent = false)
        } else {
            it.copy(emailBusy = false, emailError = failure(note))
        }
    }

    /**
     * Changes the password (`changePassword`): the core re-wraps the master key with the new one;
     * the server logs out the other devices. The passwords go to the core and nowhere else.
     */
    // @feature:account.change-password
    fun changePassword(current: String, next: String) {
        if (state.session == null) return
        if (state.accountSettings.passwordBusy) return
        accountFlow(Flow.ChangePassword, { it.copy(passwordBusy = true, passwordError = null, passwordChanged = false) }) { at ->
            event("account", "changePassword").put("now", at).put("email", signInEmail()).put("current", current).put("next", next)
        }
    }

    private fun passwordChanged(note: AccountNote) = account {
        if (note is AccountNote.PasswordChanged) {
            it.copy(passwordBusy = false, passwordChanged = true)
        } else {
            Log.w(TAG, "password change failed: ${failure(note)}")
            it.copy(passwordBusy = false, passwordError = failure(note))
        }
    }

    /**
     * Settings' New key: the current password, checked by the server and against the key blob
     * (`newRecoveryKey`); the core answers with the new key to show.
     */
    // @feature:backup.recovery-key-new
    fun newRecoveryKey(current: String) {
        if (state.session == null) return
        if (state.accountSettings.recovery.busy) return
        accountFlow(Flow.NewRecoveryKey, { it.copy(recovery = NewRecoveryKeyState(busy = true)) }) { at ->
            event("account", "newRecoveryKey").put("now", at).put("email", signInEmail()).put("current", current)
        }
    }

    private fun recoveryKeyMade(note: AccountNote) = account {
        if (note is AccountNote.NewRecoveryKey) {
            it.copy(recovery = NewRecoveryKeyState(key = RecoveryKey(note.key)))
        } else {
            Log.w(TAG, "a new recovery key failed: ${failure(note)}")
            it.copy(recovery = NewRecoveryKeyState(error = failure(note)))
        }
    }

    /** The new key typed in again: the core saves it if it's the same (`saveRecoveryKey`). */
    // @feature:backup.recovery-key-new
    fun saveRecoveryKey(typed: String) {
        if (state.accountSettings.recovery.key == null || state.accountSettings.recovery.busy) return
        accountFlow(Flow.SaveRecoveryKey, { it.copy(recovery = it.recovery.copy(busy = true, error = null)) }) { at ->
            event("account", "saveRecoveryKey").put("now", at).put("typed", typed)
        }
    }

    private fun recoveryKeySaved(note: AccountNote) {
        recoveryKeySavedHere(note)
        if (note is AccountNote.RecoveryKeySaved) {
            state.session?.let { recoveryUnsaved.saved(it.userId) }
            localKeySaved()
            keepWayBack()
        }
    }

    private fun recoveryKeySavedHere(note: AccountNote) = account {
        when {
            note is AccountNote.RecoveryKeySaved -> NewRecoveryKeyState(saved = true).let { r -> it.copy(recovery = r) }
            // The blob changed elsewhere: this key is gone, the form starts over.
            (note as? AccountNote.Failed)?.code == "keys_changed" -> it.copy(recovery = NewRecoveryKeyState(error = "keys_changed"))
            else -> it.copy(recovery = it.recovery.copy(busy = false, error = failure(note)))
        }
    }

    /** The new key's form closed: the key leaves memory. */
    fun recoveryKeyClosed() {
        if (state.accountSettings.recovery.busy) return
        account { it.copy(recovery = NewRecoveryKeyState()) }
        // Backed out at the key: backups aren't on, so the folder just picked goes again.
        if (state.backup.keyFor == KeyFor.Folder) forgetFolder()
        if (state.backup.keyFor != null) state = state.copy(backup = state.backup.copy(keyFor = null))
    }

    /** Settings › Your data shown: whether backups take the attachments along; a local profile asks whether its recovery key is known (`backupState`). */
    fun backupShown() {
        folderRead()
        val withFiles = prefs.getBoolean(BACKUP_FILES, true)
        if (state.backup.withFiles != withFiles) state = state.copy(backup = state.backup.copy(withFiles = withFiles))
        if (state.session?.local != true) return
        accountFlow(Flow.BackupState, { it }) { at -> event("account", "backupState").put("now", at) }
    }

    private fun backupStateRead(note: AccountNote) {
        if (note is AccountNote.BackupState) state = state.copy(backup = state.backup.copy(recoveryKnown = note.recoveryKnown))
        else Log.w(TAG, "backup state: ${failure(note)}")
    }

    /**
     * A local profile's new recovery key (`localRecoveryKey`), shown in the new key's form: before
     * its first download ([KeyFor.Download], which then asks where to save it) or its first backup
     * into the folder ([KeyFor.Folder], which then makes it), or replacing the one its backups open
     * with ([KeyFor.Replace]).
     */
    // @feature:backup.local-setup
    fun localRecoveryKey(forWhat: KeyFor) {
        if (state.session?.local != true || state.accountSettings.recovery.busy) return
        state = state.copy(backup = state.backup.copy(keyFor = forWhat, failed = false, done = null))
        accountFlow(Flow.NewRecoveryKey, { it.copy(recovery = NewRecoveryKeyState(busy = true)) }) { at ->
            event("account", "localRecoveryKey").put("now", at)
        }
    }

    /** A local profile's key was typed in again and kept: its backups can be made, the first download goes on. */
    private fun localKeySaved() {
        if (state.session?.local != true) return
        val b = state.backup
        state = state.copy(backup = b.copy(recoveryKnown = true, keyFor = null, askFile = b.keyFor == KeyFor.Download))
        // @feature:backup.auto-folder
        // A folder was picked before its key: the daily backups start now.
        if (b.folder == null) return
        viewModelScope.launch { scheduleBackups() }
        if (b.keyFor == KeyFor.Folder) writeBackup(null)
    }

    /**
     * Get started's Turn on backups (the web's `turnOnHere`): Settings › Your data, straight on to
     * what's missing: the folder ([backupFolderChosen] asks for the key then), or only the key.
     */
    // @feature:backup.local-setup
    // @feature:onboarding.get-started
    fun turnOnBackups() {
        if (state.session?.local != true || state.backup.running) return
        nav.go(Route.Settings)
        nav.go(Route.SettingsPage("data"))
        if (state.backup.folder != null && state.backup.lost == null && state.backup.recoveryKnown == false) localRecoveryKey(KeyFor.Folder)
        else state = state.copy(backup = state.backup.copy(askFolder = true))
    }

    /** The folder picker opened for [turnOnBackups]. */
    fun backupFolderAsked() {
        if (state.backup.askFolder) state = state.copy(backup = state.backup.copy(askFolder = false))
    }

    /** Whether a local profile's backups are on: a folder picked and its recovery key known; null until both were read. */
    // @feature:onboarding.get-started
    val backupsOn: StateFlow<Boolean?> = states.map { s ->
        val b = s.backup
        if (s.session?.local != true || !b.folderRead || b.recoveryKnown == null) null else b.folder != null && b.lost == null && b.recoveryKnown
    }.stateIn(viewModelScope, SharingStarted.Eagerly, null)

    /** Include attachments switched: kept on this device for its next backups (the web's `setBackupFiles`). */
    // @feature:backup.include-attachments
    fun setBackupFiles(on: Boolean) {
        state = state.copy(backup = state.backup.copy(withFiles = on))
        prefs.edit().putBoolean(BACKUP_FILES, on).apply()
    }

    /** The save picker opened for the download the key was made for. */
    fun backupFileAsked() {
        if (state.backup.askFile) state = state.copy(backup = state.backup.copy(askFile = false))
    }

    /**
     * Download: the core writes the backup's entries into two temporaries (`writeBackup`) and,
     * with Include attachments, says which attachments go along (`backupFiles`: this device's
     * sealed copies, downloaded first where it has none), which are zipped into [uri], the file
     * the user picked (SAF); the temporaries are deleted.
     */
    // @feature:backup.download
    fun downloadBackup(uri: android.net.Uri) = writeBackup(uri.toString())

    /** A backup made (`writeBackup`) and zipped into [uri], or into the backup folder (null). */
    private fun writeBackup(uri: String?) {
        val session = state.session ?: return
        // (During a log-out the core would never hear of it, and it would never end; one that waits
        // for another flow's end goes before it.)
        if (state.backup.running || state.phase != Phase.Ready || state.loggingOut || logoutWaiting || driver == null) return
        // Not into the folder while a profile leaves its store ([LocalMove.Host.moving]): an empty
        // backup of the store just cleared would take the place of a full one.
        if (uri == null && state.localMoveBusy) return
        val id = java.util.UUID.randomUUID().toString()
        val f = Flow.WriteBackup(uri, "backup-$id.json", "backup-$id.msgpack", files = prefs.getBoolean(BACKUP_FILES, true), hold = BackupHold.start(notify = uri == null))
        state = state.copy(backup = state.backup.copy(running = true, progress = null, failed = false, done = null, missing = 0, skipped = 0))
        viewModelScope.launch(Dispatchers.IO) { BackupHold.hold(getApplication(), f.hold) }
        backing = f.hold
        // Its job ends with it, also when a log-out or this model's end cuts it short; a file being
        // written is written to its end, and the job with it.
        viewModelScope.launch {
            try {
                states.first { !it.backup.running }
            } finally {
                if (!f.hold.writing) BackupHold.end(f.hold)
            }
        }
        accountFlow(f, { it }) { at ->
            event("account", "writeBackup").put("now", at).put("local", session.local).put("manifest", f.manifest).put("records", f.records)
        }
    }

    /** The backup last begun: an earlier one, cut off by a log-out, changes nothing of it. */
    private var backing: BackupHold.Run? = null

    private fun backupWritten(f: Flow.WriteBackup, note: AccountNote) {
        val app = getApplication<Application>()
        val dir = Transfers.dirOf(app)
        val manifest = File(dir, f.manifest)
        val records = File(dir, f.records)
        val local = state.session?.local == true
        // The folder's backups are the account's that asked for this one.
        val owner = state.session?.userId.orEmpty()
        val ended = backupEnded
        fun mine() = state.backup.running && backing === f.hold
        val shown = viewModelScope.launch {
            f.hold.progress.collect { if (it != null && mine()) state = state.copy(backup = state.backup.copy(progress = it)) }
        }
        viewModelScope.launch {
            val (attached, written) = sealedCopies.withLock {
                // @feature:backup.include-attachments
                val attached = if (note is AccountNote.BackupWritten && f.files) {
                    val transfer = files.transferName()
                    filesFlow(transfer) { event("files", "backupFiles").put("now", now()).put("transfer", transfer).put("fetch", !local) }
                        ?.takeIf { it.outcome == "backupFiles" }
                        .also { if (it == null) Log.w(TAG, "backup: its attachments couldn't be listed") }
                } else {
                    null
                }
                f.hold.writing = true
                // To its end also when the app's screens close meanwhile, and in one piece: a cancelled
                // scope takes no step after it.
                val written = withContext(Dispatchers.IO + NonCancellable) {
                    val made = if (note !is AccountNote.BackupWritten) {
                        Log.w(TAG, "backup: ${failure(note)}")
                        null
                    } else if (f.files && attached == null) {
                        null
                    } else {
                        val entries = attached?.backupFiles.orEmpty().map { it to Transfers.copyOf(app, it.file) }
                        val zip = { out: java.io.OutputStream ->
                            val total = manifest.length() + records.length() + entries.sumOf { it.second.length() }
                            BackupZip.write(out, manifest, records, System.currentTimeMillis(), entries) {
                                // A download is zipped here first, then copied to the picked file: half of it each.
                                f.hold.at(if (f.uri == null) it else it / 2, total)
                            }
                        }
                        if (f.uri == null) {
                            // @feature:backup.auto-folder
                            BackupFolder.write(app, owner, backupName(), note.skipped, attached?.missing, zip)
                        } else {
                            // Zipped and checked here first: the picked file is written only with a complete backup.
                            val temp = File(dir, "backup-${f.manifest}.zip")
                            var size = 0L
                            PickedFile.write(app, android.net.Uri.parse(f.uri), temp, { f.hold.at((size + it) / 2, size) }) { out -> zip(out).also { size = it.bytes } }
                        }
                    }
                    // The picked file, still empty when the backup failed before it: not left where the user looks.
                    if (made == null && f.uri != null) PickedFile.dropIfEmpty(app, android.net.Uri.parse(f.uri))
                    manifest.delete()
                    records.delete()
                    BackupHold.end(f.hold)
                    BackupHold.tell(app, f.hold, owner, made?.bytes)
                    made
                }
                attached to written
            }
            val missing = (attached?.missing ?: 0) + (written?.missing ?: 0)
            // Read before the state is: what changes meanwhile (anything on screen) would be undone.
            val last = if (f.uri == null) withContext(Dispatchers.IO) { BackupFolder.last(app, owner) } else null
            shown.cancel()
            if (mine()) state = state.copy(
                backup = state.backup.copy(
                    running = false,
                    progress = null,
                    failed = written == null,
                    done = written?.bytes,
                    missing = missing,
                    skipped = (note as? AccountNote.BackupWritten)?.skipped ?: 0,
                    last = if (f.uri == null) last else state.backup.last,
                ),
            )
            ended?.complete(written != null)
            if (backupEnded === ended) backupEnded = null
        }
    }

    /** The backup to the folder under way, which a background run waits for ([ReminderActions.Live.backup]). */
    private var backupEnded: kotlinx.coroutines.CompletableDeferred<Boolean>? = null

    /**
     * What's kept of the backup folder is read and changed one at a time, in the order asked for: a
     * folder picked right after the last one was let go (backing out at the key, Stop) would be
     * forgotten with it while the screen shows it, and no backup would ever be made (MN4fQo8M).
     */
    private val folderWork = Mutex()

    /** Sets the daily job, while a folder is picked. */
    private suspend fun scheduleBackups() = folderWork.withLock {
        if (state.backup.folder != null) withContext(Dispatchers.IO) { BackupWork.schedule(getApplication()) }
    }

    /** Settings › Your data's folder, as it's kept on this device. */
    // @feature:backup.auto-folder
    private fun folderRead() {
        val app = getApplication<Application>()
        val owner = state.session?.userId.orEmpty()
        viewModelScope.launch {
            folderWork.withLock {
                val (folder, last, lost) = withContext(Dispatchers.IO) { Triple(BackupFolder.folder(app, owner), BackupFolder.last(app, owner), BackupFolder.lost(app, owner)) }
                // Not into the next account's screen, after a log-out meanwhile.
                if (state.session?.userId.orEmpty() == owner) {
                    state = state.copy(backup = state.backup.copy(folder = folder, last = last, lost = lost, folderRead = true))
                }
            }
        }
    }

    /** The folder picked (Choose folder, Change folder): kept, the daily job set, and a backup made into it at once (the web's `choose`). */
    // @feature:backup.auto-folder
    fun backupFolderChosen(uri: android.net.Uri) {
        val app = getApplication<Application>()
        val owner = state.session?.userId ?: return
        viewModelScope.launch {
            var before: BackupFolder.Folder? = null
            // To its end also when the app closes meanwhile: no folder kept without its daily job
            // (which makes none itself until a local profile's key is noted).
            val folder = withContext(NonCancellable) {
                folderWork.withLock {
                    before = state.backup.folder
                    val picked = withContext(Dispatchers.IO) { BackupFolder.chosen(app, uri, owner) }
                    if (state.session?.userId != owner) {
                        // Logged out meanwhile: the log-out's own clearing may have come before it was kept.
                        if (picked != null) withContext(Dispatchers.IO) { BackupFolder.forget(app) }
                        return@withLock null
                    }
                    if (picked == null) {
                        state = state.copy(backup = state.backup.copy(failed = true))
                        return@withLock null
                    }
                    state = state.copy(backup = state.backup.copy(folder = picked, lost = null, last = if (picked.uri == before?.uri) state.backup.last else null))
                    withContext(Dispatchers.IO) { BackupWork.schedule(app) }
                    picked
                }
            } ?: return@launch
            // Stopped, changed again or logged out while this waited: nothing more for this one.
            fun still() = state.session?.userId == owner && state.backup.folder?.uri == folder.uri
            // A local profile's backups open with its recovery key: noted first, and only then they start.
            if (state.session?.local == true && !localKeyKnown()) {
                if (!still()) return@launch
                // Not known because the core didn't say: no new key over one there may be.
                if (state.backup.recoveryKnown == false) localRecoveryKey(KeyFor.Folder) else state = state.copy(backup = state.backup.copy(failed = true))
                return@launch
            }
            if (folder.uri == before?.uri) return@launch
            // One under way went to the folder before (or is the daily job's, into this one already).
            states.first { !it.backup.running }
            if (still() && state.backup.last == null) writeBackup(null)
        }
    }

    /** Back up now: into the folder. */
    // @feature:backup.auto-folder
    fun backupNow() {
        if (state.backup.folder != null) writeBackup(null)
    }

    /** Stop backing up: the folder forgotten, the daily job taken away (the backups there stay). */
    // @feature:backup.auto-folder
    fun backupFolderStop() {
        if (state.backup.running) return
        forgetFolder()
    }

    private fun forgetFolder() {
        val app = getApplication<Application>()
        fun shown() {
            state = state.copy(backup = state.backup.copy(folder = null, last = null, lost = null))
        }
        shown()
        viewModelScope.launch {
            // Also when the app closes meanwhile: the folder was let go.
            withContext(NonCancellable) {
                folderWork.withLock {
                    withContext(Dispatchers.IO) {
                        BackupFolder.forget(app)
                        BackupWork.cancel(app)
                    }
                    // Again: a read of the folder that was under way has shown it once more.
                    shown()
                }
            }
        }
    }

    /**
     * The folder's daily backup while the app is open: after this start's first sync (the web's
     * `backupIfDue` at start), and a background run's while the core is open; [BackupWork] makes
     * it while the app is closed. Ends true once one was written, false when none was or it failed.
     */
    // @feature:backup.auto-folder
    private suspend fun backupIfDue(): Boolean {
        val app = getApplication<Application>()
        if (withTimeoutOrNull(STATE_WAIT_MS) { states.first { it.phase == Phase.Ready } } == null) return false
        // Only into the folder this account or profile picked.
        val owner = state.session?.userId ?: return false
        // (A folder that's gone is told by [BackupRun], once, not as a failure at every start.)
        if (!withContext(Dispatchers.IO) { BackupFolder.due(app, owner) && BackupFolder.lost(app, owner) == null }) return false
        // A local profile's backups open with its recovery key: none until it's noted.
        if (state.session?.local == true && !localKeyKnown()) return false
        if (state.backup.running) return false
        val ended = kotlinx.coroutines.CompletableDeferred<Boolean>()
        backupEnded = ended
        writeBackup(null)
        if (!state.backup.running) {
            backupEnded = null
            return false
        }
        return ended.await()
    }

    /** Whether a local profile's recovery key is known (`backupState`, asked once). */
    private suspend fun localKeyKnown(): Boolean {
        if (state.backup.recoveryKnown == null) accountFlow(Flow.BackupState, { it }) { at -> event("account", "backupState").put("now", at) }
        return withTimeoutOrNull(STATE_WAIT_MS) { states.first { it.backup.recoveryKnown != null } }?.backup?.recoveryKnown == true
    }

    /** After this start's first sync: the folder's backup, if it's due. */
    private fun backupOnce() {
        if (backupChecked) return
        backupChecked = true
        viewModelScope.launch { backupIfDue() }
    }

    private var backupChecked = false

    /**
     * After each sync, as the web does: the files the server may lack (a restored server's, one
     * whose record waited to be pushed, one a move couldn't copy) go up again from this device's
     * copies. The core knows which and usually has none; what fails for now is left for the next
     * sync. One round at a time.
     */
    private fun filesAgain() {
        if (state.session?.local != false || filesAgainRuns) return
        filesAgainRuns = true
        viewModelScope.launch {
            try {
                val transfer = files.transferName()
                val end = filesFlow(transfer) { event("files", "restoreFiles").put("now", now()).put("transfer", transfer) }
                if (end?.outcome == "failed") Log.w(TAG, "files the server lacks didn't go up: ${end.code}")
            } finally {
                filesAgainRuns = false
            }
        }
    }

    private var filesAgainRuns = false

    /**
     * A trial ended without a plan, and the server copy of the account's own lists goes on
     * [deletes]: until then the files this device lacks are fetched, and all of them held
     * ([Transfers.hold]), so a plan later brings them back from here ([filesAgain]). As on the web,
     * once a start and date; while some couldn't be had (offline, refused), again after an hour.
     */
    // @feature:billing.trial
    private fun holdFiles(deletes: String?) {
        val owner = state.session?.takeIf { !it.local }?.userId ?: return
        if (deletes == null || heldFor == owner to deletes || holdingFiles || now() < holdAgainAt) return
        holdingFiles = true
        viewModelScope.launch {
            try {
                sealedCopies.withLock {
                    val transfer = files.transferName()
                    val end = filesFlow(transfer) { event("files", "backupFiles").put("now", now()).put("transfer", transfer).put("fetch", true).put("own", true) }
                    // Logged out meanwhile: nothing of theirs is held here any more.
                    if (end?.outcome != "backupFiles" || state.session?.userId != owner) return@withLock
                    val app = getApplication<Application>()
                    val lacking = end.missing + withContext(Dispatchers.IO) { Transfers.hold(Transfers.keptOf(app), Transfers.heldOf(app), end.backupFiles.map { it.file }) }
                    if (lacking == 0) heldFor = owner to deletes else Log.w(TAG, "$lacking files aren't held before the server copy goes")
                }
            } finally {
                holdingFiles = false
                if (state.session?.userId == owner) holdAgainAt = now() + 60 * 60_000L
            }
        }
    }

    /** The sealed copies move ([holdFiles]) or are read for a backup ([backupWritten]), and missing ones are fetched: one after the other. */
    private val sealedCopies = Mutex()

    private var holdingFiles = false
    private var holdAgainAt = 0L

    /** Whose files are all held, and for which date ([holdFiles]). */
    private var heldFor: Pair<String, String>? = null

    /**
     * The daily clean-up, as the web's (the core's `cleanUp`, which runs once a day at most): what
     * was in the trash for 30 days, and removed attachments' files on the server. An account's
     * only after a sync that got through, so what other devices did is here; a local profile's
     * when it opens or shows again. Not while a profile's records move, or can't be read for now.
     */
    // @feature:history.trash
    private fun cleanUp() {
        if (unlockedAs == null || localMove.busy || localMove.unreadable && !localMove.broken) return
        // An Undo still shown (its toast waits while it's covered or the phone sleeps) must find
        // its file: the next sync or start looks again.
        if (_undo.value?.note == false) return
        val at = now()
        driver?.send { event("history", "cleanUp").put("now", at) }
    }

    /**
     * Sends a files event for [transfer] and waits for its end (the core's `Done` for that
     * transfer); null when no core took it or it closed meanwhile (a log-out, a lock).
     */
    private suspend fun filesFlow(transfer: String, event: () -> JSONObject): FilesNote.Done? {
        val d = driver ?: return null
        return files.flow(transfer) { d.send(event) }
    }

    /** The restore's temporaries, in the transfers' directory (the core reads its entries from there). */
    private fun restoreFile(name: String) = File(Transfers.dirOf(getApplication()), name)

    private fun dropRestoreFiles() {
        restoreEntries = emptyList()
        viewModelScope.launch(Dispatchers.IO + NonCancellable) {
            for (n in listOf(RESTORE_ZIP, RESTORE_MANIFEST, RESTORE_RECORDS)) restoreFile(n).delete()
        }
    }

    /** Restore from a backup opens: [merge] into this profile (Your data), else a new local profile (the start screen). */
    // @feature:backup.restore
    fun restoreOpen(merge: Boolean) {
        if (state.restore.busy || restoringFiles) return
        if (!merge && (state.phase != Phase.SignedOut || state.keptLocal || state.signingIn)) return
        // A profile's tasks kept aside by Start syncing (or a kept move that can't be read): Get
        // started brings them back, or they're deleted first; no other profile over them.
        if (!merge && (state.localMoving || state.keptMove != null || localMove.pending != null || localMove.unreadable)) return
        if (merge && state.phase != Phase.Ready) return
        state = state.copy(restore = RestoreUi(open = true, merge = merge))
    }

    /** Its sheet closed: what was picked goes. */
    fun restoreClose() {
        if (state.restore.busy) return
        state = state.copy(restore = RestoreUi())
        dropRestoreFiles()
    }

    /**
     * A backup file picked (SAF): copied here, its zip checked and its manifest and records
     * unzipped (BackupZip, strict); the core checks what they hold when it restores them. The
     * manifest's date is read to say which backup it is.
     */
    // @feature:backup.restore
    fun restorePicked(uri: android.net.Uri) {
        if (state.restore.busy || !state.restore.open) return
        state = state.copy(restore = state.restore.copy(busy = true, error = null, result = null, createdAt = null, picked = false))
        val app = getApplication<Application>()
        viewModelScope.launch {
            val read = withContext(Dispatchers.IO) {
                val zip = restoreFile(RESTORE_ZIP)
                runCatching {
                    val input = app.contentResolver.openInputStream(uri) ?: throw java.io.IOException("gone")
                    input.use { BackupZip.copyIn(it, zip) }
                    BackupZip.read(zip, restoreFile(RESTORE_MANIFEST), restoreFile(RESTORE_RECORDS))
                    val manifest = try {
                        JSONObject(restoreFile(RESTORE_MANIFEST).readText())
                    } catch (e: org.json.JSONException) {
                        throw BackupZip.NotABackup("manifest")
                    }
                    restoreEntries = BackupZip.files(zip)
                    manifest.optString("createdAt")
                }.onFailure { zip.delete() }
            }
            val r = state.restore
            if (!r.open) return@launch dropRestoreFiles()
            state = state.copy(
                restore = read.fold(
                    { r.copy(busy = false, picked = true, createdAt = it) },
                    {
                        Log.w(TAG, "restore: the file ${it::class.simpleName}")
                        r.copy(busy = false, error = if (it is BackupZip.NotABackup) "not_a_backup" else "failed")
                    },
                ),
            )
        }
    }

    /** Restore with the backup's recovery key: merged into this profile, or a new local profile made from it. */
    // @feature:backup.restore
    fun restoreRun(recoveryKey: String) {
        val r = state.restore
        if (r.busy || !r.picked || recoveryKey.isBlank()) return
        val key = recoveryKey.trim()
        if (r.merge) {
            if (state.phase != Phase.Ready) return
            state = state.copy(restore = r.copy(busy = true, error = null, result = null))
            // An account's: synced at once, so what its server had deleted for good is told apart.
            val sync = state.session?.local == false
            accountFlow(Flow.RestoreBackup(first = false), { it }) { at -> restoreEvent(at, key, sync) }
            return
        }
        if (state.phase != Phase.SignedOut || state.keptLocal || state.signingIn || flow != null) return
        // Never a new profile's key over a store a Start syncing cleared (its tasks kept aside).
        if (state.localMoving || state.keptMove != null || localMove.pending != null || localMove.unreadable) return
        state = state.copy(signingIn = true, signInError = null, restore = r.copy(busy = true, error = null))
        restoreKey = key
        viewModelScope.launch {
            closeDriver()
            // Kept only once the backup opened: a wrong key leaves nothing behind.
            val session = Session.local()
            val d = openCore(session.server, null) ?: run {
                restoreKey = null
                state = state.copy(signingIn = false, restore = state.restore.copy(busy = false, error = "failed"))
                return@launch
            }
            flow = Flow.OpenBackup(session)
            val at = now()
            d.send {
                event("account", "openBackup").put("now", at).put("userId", session.userId)
                    .put("manifest", RESTORE_MANIFEST).put("records", RESTORE_RECORDS).put("recoveryKey", key)
            }
        }
    }

    /** The start screen's restore: the recovery key from `openBackup` to `restoreBackup`, in memory only, then gone. */
    private var restoreKey: String? = null

    private fun restoreEvent(at: Long, key: String, sync: Boolean = false) = event("account", "restoreBackup").put("now", at)
        .put("manifest", RESTORE_MANIFEST).put("records", RESTORE_RECORDS).put("recoveryKey", key).put("sync", sync)

    /** The backup opened as a new local profile: it's kept, the app opens on it, and its records go in. */
    private fun backupOpened(session: Session, note: AccountNote) {
        if (note !is AccountNote.BackupOpened) {
            restoreKey = null
            closeDriver()
            state = state.copy(signingIn = false, restore = state.restore.copy(busy = false, error = failure(note)))
            return
        }
        viewModelScope.launch {
            val saved = withContext(Dispatchers.IO) { runCatching { keys.save(session).also { GetStartedViewModel.localStarted(getApplication()) } } }
            val d = driver
            if (saved.isFailure || d == null) {
                Log.w(TAG, "the restored profile couldn't be kept: ${saved.exceptionOrNull()?.let { it::class.simpleName }}")
                restoreKey = null
                closeDriver()
                state = state.copy(signingIn = false, signInError = "device", restore = state.restore.copy(busy = false, error = "failed"))
                return@launch
            }
            unlockedAs = session
            state = state.copy(phase = Phase.Ready, leftAccount = null, changeNotSaved = false, session = session, spaceId = session.userId, signingIn = false, keptLocal = false)
            if (!screens.on(d)) startScreens(session, d)
            val at = now()
            // As a local start's, with the backup's records before the Inbox is made (`restoreLocal`).
            openEngine(d, session.userId, at)
            flow = Flow.RestoreBackup(first = true)
            val key = restoreKey.orEmpty()
            restoreKey = null
            d.send { restoreEvent(at, key) }
            keepWayBack()
            // Get started's backup step asks whether they're on.
            backupShown()
        }
    }

    private fun backupRestored(first: Boolean, note: AccountNote) {
        val r = state.restore
        if (first) {
            // The Inbox now (the backup's, or a new one), and the taps that waited.
            val at = now()
            for (e in waitingActions) driver?.send { e }
            waitingActions.clear()
            driver?.send { event("lists", "ensureInbox").put("now", at) }
            // The backup's keys are in only now.
            keepWayBack()
            writeKept()
        }
        // @feature:backup.include-attachments
        // The records are in: now the attachments, from the zip (the web's `restoreFrom`).
        if (note is AccountNote.Restored && restoreEntries.isNotEmpty()) return restoreAttachments(first, note)
        // Kept while a merge can be tried again with another key.
        if (first || note is AccountNote.Restored) dropRestoreFiles()
        state = if (note is AccountNote.Restored) {
            // The first restore's sheet closes on the new profile; a merge says what it did.
            // @feature:backup.restore
            // A fresh device's: sync is offered once, the way into a new account with what came back
            // (with attachments, once they're in: restoreAttachments). It reads the start screen's
            // ways as they were decided: an answer that came too late (Log in) offers nothing.
            state.copy(
                restore = if (first) RestoreUi() else RestoreUi(open = r.open, merge = true, result = note),
                restoreSyncOffer = state.restoreSyncOffer || (first && offersSyncAfterRestore(state.startWays)),
            )
        } else {
            Log.w(TAG, "restore: ${failure(note)}")
            state.copy(restore = r.copy(busy = false, picked = r.picked && !first, error = failure(note)))
        }
        // An account's merged records go to the server with the next sync.
        if (!first && note is AccountNote.Restored && state.session?.local == false) poll().run()
    }

    /** The picked backup's attachments (BackupZip.files), restored after its records. */
    private var restoreEntries: List<BackupZip.FileEntry> = emptyList()

    /** A restore's attachments are going in: no other restore starts meanwhile (they read the same zip). */
    private var restoringFiles = false

    /**
     * A restore's attachments, one after the other (the web's `restoreFrom`): each unzipped into
     * a temporary the core keeps for a restored task (`restoreBackupFile`, to the list it became)
     * and, for an account, uploads, after a sync that got the records to the server (else they're
     * only kept, and counted as not uploaded, as are the rest once one found no network). A
     * merge's sheet stays busy until they're in and then says what didn't go up; a new local
     * profile's go in behind the app, which is open already.
     */
    // @feature:backup.include-attachments
    private fun restoreAttachments(first: Boolean, note: AccountNote.Restored) {
        val entries = restoreEntries
        val app = getApplication<Application>()
        val zip = restoreFile(RESTORE_ZIP)
        val account = state.session?.local == false
        restoringFiles = true
        if (first) state = state.copy(restore = RestoreUi())
        viewModelScope.launch {
            // An account's lists must be on the server before their files.
            var reachable = account && syncOnce()
            var failed = 0
            for (e in entries) {
                val transfer = files.transferName()
                val sealed = File(Transfers.dirOf(app), "$transfer.sealed")
                val out = withContext(Dispatchers.IO) { runCatching { BackupZip.extractFile(zip, e, sealed) } }
                if (out.isFailure) {
                    Log.w(TAG, "restore: an attachment ${out.exceptionOrNull()?.let { it::class.simpleName }}")
                    withContext(Dispatchers.IO + NonCancellable) { sealed.delete() }
                    failed++
                    continue
                }
                val upload = reachable
                val end = filesFlow(transfer) {
                    event("files", "restoreBackupFile").put("now", now()).put("transfer", transfer)
                        .put("space", e.space).put("id", e.id).put("item", e.item).put("upload", upload)
                        .put("spaces", JSONObject(note.spaces)).put("items", JSONObject(note.items))
                }
                when {
                    end == null -> {
                        withContext(Dispatchers.IO + NonCancellable) { sealed.delete() }
                        failed++
                        // The core closed (a log-out, a lock): the rest can't go in either.
                        if (driver == null) break
                    }
                    end.outcome == "backupFileRestored" -> if (end.kept && account && !end.uploaded) failed++
                    else -> {
                        failed++
                        // The connection went: the rest isn't tried.
                        if (end.code == "unreachable") reachable = false
                    }
                }
            }
            restoringFiles = false
            dropRestoreFiles()
            if (first) {
                if (failed > 0) Log.w(TAG, "restore: $failed attachments not restored")
                // Only now, as on the web: Start syncing refuses while a restore's attachments go in.
                // What didn't come back is said, so nobody syncs and drops the backup unaware (as a merge's sheet does).
                state = state.copy(
                    restoreSyncOffer = state.restoreSyncOffer || offersSyncAfterRestore(state.startWays),
                    restoreFilesFailed = failed,
                )
                return@launch
            }
            val r = state.restore
            state = state.copy(restore = RestoreUi(open = r.open, merge = true, result = note, filesFailed = failed))
            if (account) poll().run()
        }
    }

    /** The restore's sync offer's buttons ([UiState.restoreSyncOffer]): Start syncing, or ×. */
    // @feature:backup.restore
    val restoreSyncOfferView = RestoreSyncOfferView(
        onStart = {
            state = state.copy(restoreSyncOffer = false, restoreFilesFailed = 0)
            startSyncing("restore")
        },
        onClose = { state = state.copy(restoreSyncOffer = false, restoreFilesFailed = 0) },
    )

    /** Your data's backup, wired to this view model. */
    fun backupActions() = com.ensydo.nativeapp.backup.BackupActions(
        onShown = ::backupShown,
        onNewKey = ::localRecoveryKey,
        onFileAsked = ::backupFileAsked,
        onDownload = ::downloadBackup,
        onRestore = { restoreOpen(merge = true) },
        onWithFiles = ::setBackupFiles,
        onFolder = ::backupFolderChosen,
        onBackupNow = ::backupNow,
        onStopFolder = ::backupFolderStop,
        key = RecoveryKeyActionsVm(onNew = {}, onSave = ::saveRecoveryKey, onClose = ::recoveryKeyClosed),
        onFolderAsked = ::backupFolderAsked,
    )

    /** The restore sheet, wired to this view model. */
    fun restoreActions() = com.ensydo.nativeapp.backup.RestoreActions(::restorePicked, ::restoreRun, ::restoreClose, ::restoreShowDrafts)

    /** The restore's result named what's in Drafts: the sheet closes on them. */
    private fun restoreShowDrafts() {
        restoreClose()
        nav.go(Route.Drafts)
    }

    /** Once a start, after the first sync: whether the recovery key check asks now (`showRecoveryCheck`). */
    private var recoveryCheckAsked = false

    // @feature:backup.recovery-key-check
    private fun askRecoveryCheck() {
        if (recoveryCheckAsked) return
        recoveryCheckAsked = true
        accountFlow(Flow.RecoveryCheck, { it }) { at -> event("account", "recoveryCheckDue").put("now", at) }
    }

    private fun recoveryCheckDue(note: AccountNote) {
        val due = (note as? AccountNote.RecoveryCheck)?.due == true
        state = state.copy(recoveryCheck = state.recoveryCheck.copy(offered = due))
    }

    /** The offer's Check it: the dialog opens. */
    fun recoveryCheckOpen() {
        state = state.copy(recoveryCheck = RecoveryCheckState(dialog = true))
    }

    /** Not now, ✕, or I can't find it: asks again in a week (`recoveryCheckLater`). */
    // @feature:backup.recovery-key-check
    fun recoveryCheckLater() {
        state = state.copy(recoveryCheck = RecoveryCheckState(closed = true))
        accountFlow(Flow.RecoveryCheck, { it }) { at -> event("account", "recoveryCheckLater").put("now", at) }
    }

    /** The dialog's Check: the key typed, checked on this device against the recovery slot. */
    // @feature:backup.recovery-key-check
    fun checkRecoveryKey(typed: String) {
        if (state.recoveryCheck.busy) return
        state = state.copy(recoveryCheck = state.recoveryCheck.copy(busy = true, error = null))
        accountFlow(Flow.CheckRecoveryKey, { it }) { at -> event("account", "checkRecoveryKey").put("now", at).put("typed", typed) }
    }

    private fun recoveryKeyChecked(note: AccountNote) {
        if (note is AccountNote.RecoveryKeyChecked && note.right) state.session?.let { recoveryUnsaved.saved(it.userId) }
        val r = state.recoveryCheck
        state = state.copy(
            recoveryCheck = when {
                note is AccountNote.RecoveryKeyChecked && note.right -> RecoveryCheckState(ok = true)
                note is AccountNote.RecoveryKeyChecked -> r.copy(busy = false, error = "wrong")
                else -> r.copy(busy = false, error = "failed")
            },
        )
    }

    /** The check's offer and dialog, wired to this view model; I can't find it opens where a new key is made. */
    fun recoveryCheckActions() = RecoveryCheckActions(
        onCheck = ::recoveryCheckOpen,
        onLost = {
            recoveryCheckLater()
            nav.go(Route.SettingsPage("privacy"))
        },
        onLater = ::recoveryCheckLater,
        onSubmit = ::checkRecoveryKey,
        onDone = ::recoveryCheckDone,
    )

    /** The dialog closed, or its note was shown. */
    fun recoveryCheckDone() {
        state = state.copy(recoveryCheck = RecoveryCheckState())
    }

    /** A form of Settings › Account opened: the last answer's message goes. */
    fun accountFormOpened() = account { it.copy(emailChange = EmailChange(busy = it.emailChange.busy), emailError = null, passwordError = null, passwordChanged = false, emailConfirmed = false, deleteError = null) }

    /** A log-out tapped while another account flow ran: it follows that flow's end. */
    private var logoutWaiting = false

    /** Delete everything is under way, not only a log-out: what was set aside for others goes too ([Aside.removeKept]). */
    private var everything = false

    /** "Log out anyway?" answered Cancel. */
    fun keepLoggedIn() {
        everything = false
        state = state.copy(logoutUnsynced = null)
    }

    /** The session whose unlock failed for now, so the next sync tries it again; null once unlocked. */
    private var lockedSession: Session? = null

    /** Set once the core unlocked: writes and syncs go to the engine only then. */
    private var unlockedAs: Session?
        get() = unlockedNow.value
        set(value) {
            unlockedNow.value = value
        }


    /**
     * The account is gone: a toast of it (an Undo, or one that names something of it) isn't shown to the next one. [left]: its
     * data went too, as the person asked, and so does a toast that a change to it failed (the start screen says it).
     */
    private fun forgetToast(left: Boolean = false) = _undo.update { t ->
        t?.takeIf { it.note && it.name.isEmpty() && !(left && (it.call == "comments" || it.kind.startsWith("notSaved"))) }
    }

    /** The core closes; [then] runs once its store is closed, off the main thread. */
    private fun closeDriver(then: (() -> Unit)? = null) {
        // A move's step that waited for this core goes with it (a failed unlock closes it too).
        if (queuedFlows.remove(Flow.LocalMove) != null) localMove.dropped(queued = true)
        Tips.detach()
        Ask.detach()
        Guide.detach()
        MeaningHub.detach()
        // Before a reminder's button can open its own core (live gone): it waits for this store to close.
        ReminderActions.appLetsGo(driver?.storeClosed)
        ReminderActions.liveClosed()
        waitingActions.clear()
        stopSync()
        syncDone(false)
        if (state.firstSyncPulled != null) state = state.copy(firstSyncPulled = null)
        // A trial's start this core had on its way ends with it: its button works again.
        if (state.trialStarting) state = state.copy(trialStarting = false)
        calendarWake.clear()
        // An import of this account's ends with its core: both imports open again, and how the last one ended (a list's name) goes.
        imports.reset()
        screens.attach(null)
        // The account's opened files go with it: nothing of it stays on screen or on disk.
        viewer.reset()
        // @feature:attachments.edit-picture
        // An edited new task's picture's original isn't kept over a lock: its toast goes with it.
        attachments.letGoStagedEdits()
        // Nor does the Trash's: what it held back was never sent, so it stays there.
        _undo.update { t -> t?.takeUnless { it.call == AttachActions.STAGED_EDIT || it.call == "purge" } }
        purges.clear()
        fileTexts.reset()
        previews.reset()
        viewModelScope.launch(Dispatchers.IO) { FeedbackShots.sweep(getApplication()) }
        audio.reset()
        // The comment typed a moment ago reaches the core's store first (a log-out dropped it:
        // [forgetHere]); the ones typed go from the screen.
        draftQueue.flush()
        _commentDrafts.value = emptyMap()
        _commentEdits.value = emptyMap()
        commentChanges.clear()
        afterNote = null
        // An open editor goes too: its draft names the account's lists, tags and people.
        routineEditor.close()
        filterEditor.close()
        firstList?.close()
        firstList = null
        val d = driver
        if (d != null) {
            d.close(then)
        } else if (then != null) {
            // No core of the app's: [then] (deleting the store) under the gate all the same, once
            // a store still closing closed, never under a reminder button's core.
            viewModelScope.launch(Dispatchers.IO) {
                ReminderActions.gate.withLock {
                    if (!ReminderActions.closing.await(System.nanoTime() + CLOSING_WAIT_MS * 1_000_000)) {
                        Log.w(TAG, "store-close-wait: a store still closing")
                    }
                    then()
                }
            }
        }
        driver = null
        // A files flow waiting on it (a backup's attachments, a restore's) ends.
        files.coreClosed()
        http = null
        lockedSession = null
        unlockedAs = null
        addressUnsure = false
        logoutWaiting = false
        // A sign-in waiting for its recovery key lived in that core: it's gone with it.
        recovering = null
        drops.clear()
        stopLinkPoll()
        if (state.recoverKey != null || state.linkShown != null) state = state.copy(recoverKey = null, linkShown = null)
    }

    // @feature:onboarding.get-started
    /** An import that ran ticks off Get started's import step (the web's `getStarted.mark('import')`). */
    private fun importRan() {
        val at = System.currentTimeMillis()
        screens.send { JSONObject().put("feature", "settings").put("event", "startDone").put("now", at).put("ids", JSONArray(listOf("import"))) }
    }

    /** What the core says, on its thread; tests hand it a note as a closed core would. */
    @VisibleForTesting
    internal val listener = object : DriverListener {
        /**
         * The core died of a bug: without it the app would stand still, saving nothing. It ends as
         * in any crash, with what was typed on disk as far as it's saved while typing; the next
         * start has a new core, and tells of it ([Crashes]).
         */
        override fun onDied(died: CoreDied) {
            ReminderActions.liveDied()
            Thread({ throw died }, "ensydo-died").start()
        }

        override fun onFault(fault: CoreDied) = Crashes.note(getApplication(), fault)

        override fun onSync(note: SyncNote) {
            viewModelScope.launch {
                when (note) {
                    is SyncNote.Status -> nextSyncLimit(state.syncLimit, note.status, note.code).let { limit ->
                        // A banner closed stays closed for the same limit; another one shows.
                        state = state.copy(syncStatus = note.status, syncError = note.error, syncLimit = limit, syncNoticeClosed = closedLimit.closes(limit))
                    }
                    // Records changed underneath: the core's screens follow them.
                    SyncNote.Received, SyncNote.WriteDone -> MeaningHub.changed()
                    is SyncNote.FirstSync -> if (state.session?.local != true) state = state.copy(firstSyncPulled = note.pulled.takeIf { note.on })
                    // After the sync's `idle` (which cleared the last limit): lists it left out.
                    is SyncNote.LeftOut -> (syncLimit(note.code) ?: state.syncLimit).let { limit ->
                        state = state.copy(syncLimit = limit, syncNoticeClosed = closedLimit.closes(limit))
                    }
                    is SyncNote.Added -> {
                        MeaningHub.changed()
                        addEnds.ended(note.id)
                        Guide.added(note.id)
                    }
                    SyncNote.PushSoon -> {
                        pushSoon?.cancel()
                        pushSoon = viewModelScope.launch {
                            delay(PUSH_DELAY_MS)
                            sync()
                        }
                    }
                    is SyncNote.Warn -> Log.w(TAG, "sync: ${note.message}")
                    // @feature:views.layout-sync
                    is SyncNote.ViewTypesMoved -> {
                        if (!note.ok) Log.w(TAG, "carrying over the view types failed")
                        viewModelScope.launch(Dispatchers.IO) { listStore.viewTypesMoveEnded(note) }
                    }
                    // @feature:areas.share-confirm
                    is SyncNote.UnshareFailed -> {
                        Log.w(TAG, "stop sharing failed: ${note.error}")
                        val name = stopping?.takeIf { it.list == note.list }?.listName.orEmpty()
                        _unshareFailed.value = UnshareFailed(note.list, name, note.error == "still_in_lists")
                    }
                    is SyncNote.Failed -> {
                        Log.w(TAG, "sync ${note.call} failed: ${note.error}")
                        if (note.call == "reminder") ReminderActions.liveEnded(false)
                        if (note.call == "add") addEnds.ended(null)
                        // @feature:tags.view
                        if (note.call == "batch") tagPageNav.failed(note.undid)
                        // A Delete forever that failed: back in the Trash, to try again.
                        // @feature:history.trash
                        if (note.call == "batch") purges.ended(note.ids)
                        // An Undo that failed stays offered: the core kept it, a second tap tries again.
                        val undone = undoing?.takeIf { it.answeredBy(note.call, note.undid) }
                        if (undone != null) {
                            _undo.value = undone
                            undoing = null
                        } else if (note.comment != null) {
                            // (Logged out, there's no comment to go back to.)
                            if (state.phase != Phase.SignedOut) commentFailed(note.comment, note.error)
                        } else if (editDidNotFit(note.call, note.error)) {
                            _undo.value = UndoToast(undo = 0, kind = "notSavedFull", count = 0, call = note.call, note = true)
                        }
                        if (editCameTooLate(note.call, note.error)) {
                            when {
                                !state.loggingOut -> lostMeanwhile()
                                undone != null || note.comment != null -> toldMeanwhile = true
                                else -> refusedMeanwhile = true
                            }
                        }
                        if (note.call == "sync") {
                            syncDone(false)
                            // It ran: nothing is stuck, as the background's.
                            if (state.session?.local == false) viewModelScope.launch(Dispatchers.IO) { SyncNotice.ran(getApplication()) }
                            // Off screen the background runs ask this core to sync: only here is the refusal seen.
                            if (!shown && state.session?.local == false && BackgroundSync.refusedSession(note.error)) {
                                viewModelScope.launch(Dispatchers.IO) { SyncNotice.refused(getApplication()) }
                            }
                        }
                        // (the account's Inbox may be what failed: the next sync asks again)
                        if (note.call == "lists") inboxAsked = false
                        // (an Add section that failed: nothing to rename)
                        if (note.call == "lists") screens.sectionAdded(null)
                    }
                    SyncNote.Synced -> {
                        syncDone(true)
                        if (state.session?.local == false) {
                            state = state.copy(lastSynced = System.currentTimeMillis())
                            viewModelScope.launch(Dispatchers.IO) { SyncNotice.synced(getApplication()) }
                        }
                        // (Refused off screen, and then it worked after all.)
                        sessionOver?.let { s ->
                            sessionOver = null
                            viewModelScope.launch(Dispatchers.IO) { runCatching { keys.ended(s, false) } }
                        }
                        // An Add of a profile's tasks that failed for now tries once more.
                        localMove.synced()
                        attachments.sendImported()
                        accountInbox()
                        uploadReminders()
                        wakeOnce()
                        filesAgain()
                        cleanUp()
                        backupOnce()
                        usageSynced()
                        planSynced()
                        moveViewTypes()
                        syncedOnce.value = true
                        askRecoveryCheck()
                    }
                    is SyncNote.Checkin -> screens.checkin(note.call)
                    // @feature:onboarding.usage-stats-offer
                    is SyncNote.Usage -> {
                        if (note.ask) state = state.copy(usageOffer = true)
                        // @feature:settings.privacy-security
                        account { it.copy(usage = note.choice) }
                    }
                    // @feature:billing.plan-notices
                    // Only this core's, for an account on a server: a closed core's late answer
                    // (logged out) or a local profile's never shows the plan.
                    is SyncNote.Plan -> if (note.from === driver && state.session?.local == false) {
                        val trial = note.view.trial
                        state = state.copy(
                            plan = note.view,
                            trialStarting = state.trialStarting && trial == null,
                            trialFailed = if (trial == null) state.trialFailed else trial == TrialStart.Failed,
                        )
                        // @feature:billing.trial
                        // A trial just started: the lists sync now.
                        if (trial == TrialStart.Started) sync()
                        holdFiles(note.view.deletes)
                    }
                    // @feature:onboarding.tips
                    // (A closed account's last word says nothing about the open one.)
                    is SyncNote.Ask -> if (note.from === driver) {
                        when ((note.note as? AskNote.Ended)?.outcome) {
                            is AskOutcome.Made, is AskOutcome.Changed, is AskOutcome.Undone -> MeaningHub.changed()
                            else -> Unit
                        }
                        Ask.note(note.note)
                    }

                    is SyncNote.Tips -> Tips.answer(note.due, note.allowed, note.explain)
                    // @feature:feedback.send
                    is SyncNote.Feedback -> {
                        val end = FeedbackSend.of(note.outcome)
                        _feedback.value = end
                        // The core has the screenshot by now: the form's copies go.
                        if (end == FeedbackSend.Sent || end == FeedbackSend.Kept) viewModelScope.launch(Dispatchers.IO) { FeedbackShots.sweep(getApplication()) }
                    }
                    // @feature:feedback.thread
                    is SyncNote.Threads -> note.threads?.let { state = state.copy(feedbackThreads = it) }
                    // A crash's report: built to ask about, or how its send ended.
                    is SyncNote.Report -> when {
                        note.sent == null -> note.report?.let {
                            _report.value = ReportAsk(it)
                            reportOf?.takeIf { it.has("moved") }?.let { move ->
                                Crashes.offer(move)
                                dropMove()
                            }
                        }
                        else -> _report.update { it?.copy(state = if (note.sent) ReportState.Sent else ReportState.Failed) }
                    }
                    is SyncNote.Guide -> {
                        Guide.answer(note.state)
                        note.ended?.let(::guideEnded)
                    }
                    // A new list, area or saved filter opens once it's written, as the web shows it
                    // after New list, New area or New filter: an area or a filter its page.
                    is SyncNote.ListsDone -> if (note.area) {
                        nav.go(Route.Area(note.made))
                    } else if (note.filter) {
                        nav.go(Route.Filter(note.made))
                    } else {
                        // New list's Notebook: this device's look of it, before it opens (notes.notebook).
                        if (notebookNext) {
                            notebookNext = false
                            withContext(Dispatchers.IO) { listStore.saveLook(note.made, listStore.look(note.made).withPreset("notebook")) }
                            // And on the user's other devices (views.layout-sync).
                            setListLayout(note.made, "notebook")
                        }
                        open(note.made)
                        nav.go(Route.List(note.made))
                    }
                    // The Inbox a local start made (or found): Browse names it too; until then it's opened here.
                    is SyncNote.InboxMade -> {
                        if (note.id != state.inboxId) withContext(Dispatchers.IO) { prefs.edit().putString(INBOX, note.id).apply() }
                        val fallback = state.session?.userId
                        state = state.copy(inboxId = note.id)
                        if (state.spaceId == null || state.spaceId == fallback) open(note.id)
                    }
                    is SyncNote.SectionAdded -> screens.sectionAdded(note.id)
                    // An Export's file: the picker asks where it goes (ui/HeaderMenu.kt `ExportSaver`).
                    is SyncNote.Exported -> {
                        exportText = note.text
                        _export.value = ExportAsk(note.name, note.kind)
                    }
                    // An Export that failed: no file, the web's warning.
                    SyncNote.ExportFailed -> exportFailed()
                    is SyncNote.Undoable -> {
                        _undo.value = note.toast
                        // A rename from the tag's page: the page shows the tag under its new name.
                        // @feature:tags.view
                        if (note.toast.call == "batch") tagPageNav.toast(note.toast)
                        // The copy opens once it's written, with the original's look on this device, as the web shows it after Duplicate.
                        note.made?.let { made ->
                            val of = note.toast.show
                            if (of.isNotEmpty()) withContext(Dispatchers.IO) { listStore.saveLook(made, listStore.look(of)) }
                            copied = note.toast.undo to made
                            open(made)
                            nav.go(Route.List(made))
                        }
                    }
                    is SyncNote.Ended -> {
                        if (note.call == "reminder") ReminderActions.liveEnded(true)
                        // The Undo of a rename from the tag's page: the old name's page again.
                        // @feature:tags.view
                        if (note.call == "batch") tagPageNav.ended(note.undid)
                        // @feature:history.trash
                        if (note.call == "batch") purges.ended(note.ids)
                        undoing?.takeIf { it.answeredBy(note.call, note.undid) }?.let {
                            undoing = null
                            // A saved filter back from its Delete shows again, as on the web (once it's there: its page leaves while it isn't).
                            if (it.filter.isNotEmpty()) nav.go(Route.Filter(it.filter))
                        }
                        // (a lists call that made no section: an Add section on the Inbox, say)
                        if (note.call == "lists") screens.sectionAdded(null)
                    }
                    // @feature:import.progress
                    is SyncNote.ImportProgress -> imports.progress(note.count, note.total)
                    is SyncNote.Imported -> {
                        if (note.error != null) Log.w(TAG, "an import stopped: ${note.error}")
                        imports.end(note.lists, note.tasks, note.error)
                        if (note.error == null) importRan()
                    }
                    // @feature:import.google-keep
                    is SyncNote.KeepCame -> {
                        if (note.error != null) Log.w(TAG, "an import stopped: ${note.error}")
                        viewModelScope.launch {
                            imports.keepMade(note.made, note.error) { from, files, tell -> attachments.attachImported(files, from::open, tell) }
                            if (note.error == null) importRan()
                        }
                    }
                    SyncNote.Other -> Unit
                }
            }
        }

        override fun onScreens(changed: JSONArray) {
            StartMarks.mark("screens")
            screens.changed(changed)
        }
        override fun onFiles(note: FilesNote) {
            files.note(note)
            // @feature:comments.add
            // A comment with files is written: its draft goes (kept until then, as its files were).
            // Its end on the main thread, both at once: the field never shows the sent text again.
            // Its progress here, as the attachments' rows take theirs.
            if (note is FilesNote.Done) {
                viewModelScope.launch(Dispatchers.Main) { commentWritten(note) }
            } else {
                commentFiles.note(note)
            }
        }

        // What a routine's Share asked about, sent again: to the routines' screen, as its writes' ends.
        override fun onSharing(done: String) = screens.checkin(done)
        override fun onAccess(done: String) = screens.access(done)
        override fun onGroups(done: String) = screens.groups(done)
        override fun onViewLinks(done: String) = screens.viewLinks(done)

        override fun onCalendarWake(at: Long?) {
            viewModelScope.launch { calendarWake.wakeAt(at) }
        }

        override fun onBrowse(browse: BrowseModel) {
            viewModelScope.launch {
                val fallback = state.session?.userId
                val inbox = browse.inbox?.id
                if (inbox != null && inbox != state.inboxId) {
                    viewModelScope.launch(Dispatchers.IO) { prefs.edit().putString(INBOX, inbox).apply() }
                }
                state = state.copy(browse = browse, inboxId = inbox ?: state.inboxId)
                // Still on the fallback (nothing picked yet): the Inbox it stood for.
                if (inbox != null && state.phase == Phase.Ready && (state.spaceId == null || state.spaceId == fallback)) open(inbox)
            }
        }

        // (Not `onAccount`: inside this object that name is this method, which then launched
        // itself forever on the main thread and never finished signing in.)
        override fun onAccount(note: AccountNote) {
            viewModelScope.launch { accountDone(note) }
        }
    }

    /**
     * Signs in with the core's account flow (`{"feature":"account","event":"signIn"}`): it derives
     * the login keys, signs in, opens the master key and keeps its device copy. The password goes
     * to the core and nowhere else.
     */
    fun signIn(server: String, email: String, password: String) {
        if (state.keptLocal) return // never an account over a kept local profile (UiState.keptLocal)
        if (state.signingIn) return
        twoStep = null
        state = state.copy(signingIn = true, signInError = null, twoStep = false, forgotAdmin = false)
        val e = email.trim()
        val at = now()
        viewModelScope.launch {
            offerGone()
            closeDriver()
            val device = withContext(Dispatchers.IO) {
                // (The old app kept them by the address in small letters.)
                prefs.getString(DEVICE_PREFIX + e, null) ?: prefs.getString(DEVICE_PREFIX + e.lowercase(Locale.ROOT), null)
            }
            val s = typedServer(server)
            val d = openCore(s, null) ?: return@launch
            flow = Flow.SignIn(s, e)
            d.send {
                event("account", "signIn").put("now", at).put("email", e).put("password", password)
                    .put("device", device ?: JSONObject.NULL)
            }
        }
    }

    /** The sign-in waiting for its second step, and the challenge it gave. */
    private var twoStep: Pair<Flow.SignIn, String>? = null

    /** The second step of a sign-in: the code (`{"feature":"account","event":"twoStep"}`). */
    fun signInCode(code: String) {
        if (state.keptLocal) return
        val (f, challenge) = twoStep ?: return
        if (state.signingIn || code.isBlank()) return
        state = state.copy(signingIn = true, signInError = null)
        flow = f
        val at = now()
        val c = code.filterNot(Char::isWhitespace)
        driver?.send { event("account", "twoStep").put("now", at).put("challenge", challenge).put("code", c) }
    }

    /** The sign-in waiting for its recovery key ([UiState.recoverKey]). */
    private var recovering: Flow.SignIn? = null

    /**
     * The recovery key opens the data, and the password unlocks from then on
     * (`{"feature":"account","event":"unlockWithRecoveryKey"}`); ends as the sign-in does.
     */
    // @feature:account.unlock-recovery-key
    fun unlockWithRecoveryKey(key: String) {
        val f = recovering ?: return
        if (state.signingIn || key.isBlank()) return
        // Busy at once; while another of the sign-in's flows runs (a link's check), it goes after.
        state = state.copy(signingIn = true, signInError = null)
        if (flow != null) {
            queuedFlows.remove(f)
            queuedFlows[f] = { sendRecoveryKey(f, key) }
            return
        }
        sendRecoveryKey(f, key)
    }

    private fun sendRecoveryKey(f: Flow.SignIn, key: String) {
        if (recovering !== f) return
        flow = f
        val at = now()
        if (driver?.send { event("account", "unlockWithRecoveryKey").put("now", at).put("recoveryKey", key.trim()) } != true) {
            flow = null
            state = state.copy(signingIn = false, signInError = "failed")
        }
    }

    /**
     * Back from the recovery key, or the sheet closed: the waiting sign-in's session ends
     * (`dropSignIn`), then the core goes. While another of its flows runs (a link's check), the
     * drop goes when that one ended ([accountDone]); busy until then.
     */
    fun dropRecovery() {
        if (recovering == null) return
        recovering = null
        stopLinkPoll()
        if (!drops.dropSignIn(flowRunning = flow != null)) {
            state = state.copy(signingIn = true, signInError = null, recoverKey = null, linkShown = null)
            return
        }
        sendDropSignIn()
    }


    private fun sendDropSignIn() {
        val d = driver ?: return signInDropped()
        state = state.copy(signingIn = true, signInError = null, recoverKey = null, linkShown = null)
        flow = Flow.DropSignIn
        val at = now()
        if (!d.send { event("account", "dropSignIn").put("now", at) }) {
            flow = null
            signInDropped()
        }
    }

    private fun signInDropped() {
        stopLinkPoll()
        closeDriver()
        val error = dropError
        dropError = null
        state = state.copy(recoverKey = null, linkShown = null, signingIn = false, signInError = error)
    }

    /** Why the waiting sign-in is being dropped, when it failed: said once it's gone. */
    private var dropError: String? = null

    /**
     * Instead of the recovery key, an unlocked device unlocks this phone (`askLink`): the link and
     * its QR code, then asking every 2 s whether it answered (`checkLink`); its master key ends the
     * sign-in as the recovery key would.
     */
    // @feature:account.unlock-other-device
    fun askLink() {
        val f = recovering ?: return
        if (state.linkShown?.phase == LinkPhase.Asking) return
        stopLinkPoll()
        // Asking at once (the code's place shows it); while another flow runs, it goes after.
        state = state.copy(linkShown = LinkShown(), signInError = null)
        if (flow != null) {
            queuedFlows.remove(Flow.AskLink(f))
            queuedFlows[Flow.AskLink(f)] = { sendAskLink(f) }
            return
        }
        sendAskLink(f)
    }

    private fun sendAskLink(f: Flow.SignIn) {
        if (recovering !== f || state.linkShown?.phase != LinkPhase.Asking) return
        flow = Flow.AskLink(f)
        val at = now()
        if (driver?.send { event("account", "askLink").put("now", at).put("server", f.server) } != true) {
            flow = null
            state = state.copy(linkShown = LinkShown(LinkPhase.Failed))
        }
    }

    private fun linkAsked(note: AccountNote) {
        if (state.linkShown == null) return
        if (note !is AccountNote.LinkAsked) {
            Log.w(TAG, "device link: ${failure(note)}")
            state = state.copy(linkShown = LinkShown(LinkPhase.Failed))
            return
        }
        viewModelScope.launch {
            // The code's modules are made off the main thread.
            val qr = withContext(Dispatchers.Default) { rust { qrCode(note.url) }?.let { Qr(it.size.toInt(), it.modules.toBooleanArray()) } }
            if (state.linkShown?.phase != LinkPhase.Asking) return@launch
            state = state.copy(linkShown = LinkShown(LinkPhase.Waiting, note.url, qr))
            linkPoll = viewModelScope.launch {
                while (true) {
                    delay(LINK_POLL_MS)
                    val f = recovering ?: break
                    if (state.linkShown?.phase != LinkPhase.Waiting) break
                    if (flow != null) continue
                    flow = Flow.CheckLink(f)
                    val at = now()
                    if (driver?.send { event("account", "checkLink").put("now", at) } != true) {
                        flow = null
                        state = state.copy(linkShown = state.linkShown?.copy(phase = LinkPhase.Failed))
                        break
                    }
                }
            }
        }
    }

    private fun linkChecked(note: AccountNote) {
        val shown = state.linkShown ?: return
        val phase = when {
            note is AccountNote.LinkWaiting && !note.expired -> return
            note is AccountNote.LinkWaiting -> LinkPhase.Expired
            // Offline for a moment: asked again on the next round.
            failure(note) == "unreachable" -> return
            failure(note) == "wrong_link" -> LinkPhase.Wrong
            else -> LinkPhase.Failed
        }
        Log.w(TAG, "device link: $phase")
        stopLinkPoll()
        state = state.copy(linkShown = shown.copy(phase = phase))
    }

    /** Back from the link to the recovery key: the link goes (`dropLink`), once no other flow runs. */
    fun dropLink() {
        if (state.linkShown == null) return
        stopLinkPoll()
        state = state.copy(linkShown = null)
        if (recovering == null) return
        if (drops.dropLink(flowRunning = flow != null)) sendDropLink()
    }

    private fun sendDropLink() {
        val d = driver ?: return
        flow = Flow.DropLink
        val at = now()
        if (!d.send { event("account", "dropLink").put("now", at) }) flow = null
    }

    private var linkPoll: Job? = null

    private fun stopLinkPoll() {
        linkPoll?.cancel()
        linkPoll = null
    }

    /**
     * Hands the master key to the device whose link this phone was opened with (`approveLink`), once
     * the user said yes; signed in and unlocked only.
     */
    // @feature:account.unlock-other-device
    fun approveLink() {
        val ask = state.deviceLinkAsk ?: return
        if (ask.busy || ask.result != null) return
        // Locked (the data isn't open here yet): nothing to hand over; it says to unlock first.
        if (unlockedAs == null) {
            state = state.copy(deviceLinkAsk = ask.copy(result = LinkResult.Locked, secret = null))
            return
        }
        // Another account flow runs: this one goes when it ended, unless the ask was put aside
        // (or replaced) meanwhile.
        if (flow != null) {
            queuedFlows.remove(Flow.ApproveLink)
            queuedFlows[Flow.ApproveLink] = queuedApprove(ask, { state.deviceLinkAsk }, ::approveLink)
            return
        }
        accountFlow(Flow.ApproveLink, { it }) { at ->
            event("account", "approveLink").put("now", at).put("server", ask.server).put("home", state.session?.server ?: "")
                .put("id", ask.id).put("keyHash", ask.keyHash).put("secret", ask.secret ?: JSONObject.NULL)
        }
        if (flow == Flow.ApproveLink) state = state.copy(deviceLinkAsk = ask.copy(busy = true))
    }

    private fun linkApproved(note: AccountNote) {
        val ask = state.deviceLinkAsk ?: return
        val result = when {
            note is AccountNote.LinkApproved && note.approved -> LinkResult.Done
            note is AccountNote.LinkApproved -> LinkResult.Gone
            // A link on another server than this account's (the core's check).
            failure(note) == "other_server" -> LinkResult.Wrong
            else -> LinkResult.Failed
        }
        if (result != LinkResult.Done) Log.w(TAG, "device link: $result ${failure(note)}")
        // The link is answered (or refused): its secret isn't needed any more.
        state = state.copy(deviceLinkAsk = ask.copy(busy = false, result = result, secret = null))
    }

    /**
     * A code Settings' "Unlock another device" scanned, or a link pasted there (any server's: an
     * App Link reaches the app only for the default one). The core reads it for this account's
     * server only ([scanDeviceLink]); a device link is then asked about as an opened one is.
     */
    // @feature:account.unlock-other-device
    suspend fun takeDeviceLink(text: String): LinkTake {
        val home = state.session?.takeIf { !it.local }?.server ?: return LinkTake.NotALink
        return when (val scan = withContext(Dispatchers.Default) { rust { scanDeviceLink(text, home) } }) {
            is ScannedLink.Link -> {
                val l = scan.link
                state = state.copy(deviceLinkAsk = DeviceLinkAsk(l.server, l.id, l.keyHash, l.secret))
                LinkTake.Asked
            }
            is ScannedLink.OtherServer -> LinkTake.OtherServer(scan.host, LinkAsk(home).host)
            ScannedLink.NotALink -> LinkTake.NotALink
        }
    }

    /** The ask put aside, or its result seen. */
    fun linkAskDone() {
        if (state.deviceLinkAsk?.busy == true) return
        state = state.copy(deviceLinkAsk = null)
    }

    /** Back from the code to the password: the sign-in starts over. */
    fun cancelTwoStep() {
        // (A code still being checked: its core goes, so its answer never comes.)
        if (twoStep != null && flow === twoStep?.first) flow = null
        twoStep = null
        closeDriver()
        state = state.copy(twoStep = false, signingIn = false, signInError = null)
    }

    /**
     * "Log in with a passkey" on [server] (`passkeySignIn`): the core asks for the system's passkey
     * sheet, signs in, and unlocks with the passkey's PRF output. This phone has no lock screen (a
     * locked device is signed out), so this is its "Unlock with a passkey" too.
     */
    // @feature:account.login-passkey
    // @feature:account.unlock-passkey
    fun signInWithPasskey(server: String) {
        if (state.keptLocal) return // never an account over a kept local profile (UiState.keptLocal)
        if (state.signingIn || server.isBlank()) return
        twoStep = null
        state = state.copy(signingIn = true, signInError = null, twoStep = false, forgotAdmin = false)
        val at = now()
        viewModelScope.launch {
            offerGone()
            closeDriver()
            val s = typedServer(server)
            val d = openCore(s, null) ?: return@launch
            flow = Flow.PasskeySignIn(s)
            val host = serverHost()
            d.send { event("account", "passkeySignIn").put("now", at).put("serverHost", host) }
        }
    }

    /** The passkey offer that still stands: until something else is done ([dropOffer]) or a later one replaces it. */
    private var offer: Any? = null

    /** The offer's core opening: another one waits for it, so there are never two over one store. */
    private var offerOpening: Job? = null

    /**
     * The log-in opened: a passkey of [server]'s that this phone has offers itself (the system's sheet,
     * `immediate`: without one nothing shows). It keeps nobody waiting: the fields can be typed in
     * meanwhile, which drops it, and until a passkey is picked it ends without a word.
     */
    // @feature:account.login-passkey
    fun offerPasskey(server: String) {
        if (state.keptLocal || state.localMoving || state.session != null || state.signingIn || server.isBlank()) return
        if (state.join != null || state.reset != null || state.forgot != null || state.recoveryKey != null) return
        if (flow != null || handoff != null || twoStep != null || recovering != null || !Passkeys.available()) return
        val mine = Any()
        offer = mine
        val at = now()
        val before = offerOpening
        offerOpening = viewModelScope.launch {
            before?.join()
            // @feature:app.lost-key
            // Nobody asked for anything yet: a store that would have to make room first stays where it is.
            val free = withContext(Dispatchers.IO) { runCatching { !Aside.busy(getApplication()) && !Aside.lost(getApplication()) }.getOrDefault(false) }
            if (!free || offer !== mine) return@launch
            closeDriver()
            val s = typedServer(server)
            val d = openCore(s, null, room = false) ?: return@launch
            if (offer !== mine) return@launch closeDriver()
            flow = Flow.PasskeySignIn(s, offered = true)
            val host = serverHost()
            d.send { event("account", "passkeySignIn").put("now", at).put("serverHost", host).put("immediate", true) }
        }
    }

    /** Something else is done than taking the offered passkey: it's gone, unless one was picked already. */
    fun dropOffer() {
        offer = null
        if ((flow as? Flow.PasskeySignIn)?.offered != true) return
        flow = null
        PasskeyHost.takeBackOffer()
        closeDriver()
    }

    /** [dropOffer], and its core is out of the way of the next one. */
    private suspend fun offerGone() {
        dropOffer()
        offerOpening?.join()
        offerOpening = null
    }

    /** The passkey ceremonies of the core over [http]: once an offered one is picked, the sign-in runs as a tapped one's does. */
    private fun passkeyHost(http: Http) = PasskeyCeremony { op, answer ->
        PasskeyHost.run(op) { a ->
            if (op.optBoolean("immediate") && runCatching { JSONObject(a).optString("answer") }.getOrNull() == "passkey") {
                viewModelScope.launch {
                    val f = flow as? Flow.PasskeySignIn
                    if (http === this@AppViewModel.http && f?.offered == true) {
                        flow = f.copy(offered = false)
                        state = state.copy(signingIn = true, signInError = null)
                    }
                }
            }
            answer(a)
        }
    }

    /** Whether an Ensydo server answers at the address typed for another one ([typedServer]), asked before it's used. */
    suspend fun findServer(typed: String): ServerFound = withContext(Dispatchers.IO) { lookForServer(typed, ::isOnline) }

    /** Back from the browser's page: what's finished there still signs this app in. */
    fun leaveBrowser() {
        if (state.signingIn) return
        state = state.copy(browserAsked = false, signInError = null)
    }

    /** A passkey's sign-in ended: kept as a password's is; closing the passkey sheet says nothing. */
    private fun passkeySignedIn(f: Flow.PasskeySignIn, note: AccountNote) {
        if (note is AccountNote.Failed && (f.offered || note.code == "cancelled")) {
            closeDriver()
            // (One only offered said nothing before, and takes away nothing that was said.)
            if (!f.offered) state = state.copy(signingIn = false, signInError = null)
            return
        }
        signedIn(Flow.SignIn(f.server, (note as? AccountNote.SignedIn)?.email.orEmpty()), note)
    }

    /**
     * The core waiting for the browser to send this app back (`startHandoff`), on that core and
     * server: the login's secret and key stay in it, so only a redirect to that same core counts.
     */
    private var handoff: Pair<Driver, String>? = null

    /**
     * The log-in's "Use the browser" (the web's `startHandoff`): the system browser
     * opens the server's /app-signin, which asks there, once signed in and unlocked, to sign this
     * app in; it comes back by [openLink] with the redirect.
     */
    // @feature:account.app-handoff
    fun signInWithBrowser(server: String) {
        if (state.keptLocal) return // never an account over a kept local profile (UiState.keptLocal)
        // Signed in already (or a local profile in use): nothing for the browser to sign in.
        if (state.session != null || state.signingIn || server.isBlank()) return
        twoStep = null
        state = state.copy(signingIn = true, signInError = null, twoStep = false, forgotAdmin = false, browserAsked = true)
        val at = now()
        viewModelScope.launch {
            offerGone()
            closeDriver()
            handoff = null
            val s = typedServer(server)
            val d = openCore(s, null) ?: return@launch
            flow = Flow.StartHandoff(s)
            d.send { event("account", "startHandoff").put("now", at).put("server", s).put("package", getApplication<Application>().packageName) }
        }
    }

    /** The page is ready: the browser opens on it; the sheet is free again until the browser sends the app back. */
    private fun handoffAsked(f: Flow.StartHandoff, note: AccountNote) {
        val d = driver
        if (note !is AccountNote.HandoffAsked || d == null) {
            closeDriver()
            state = state.copy(signingIn = false, signInError = failure(note))
            return
        }
        viewModelScope.launch {
            // The password is typed on that page: as little over plain http as here.
            val refused = withContext(Dispatchers.IO) { plainHttpRefused(note.url) }
            if (driver !== d) return@launch
            if (refused) {
                closeDriver()
                state = state.copy(signingIn = false, signInError = "unreachable")
                return@launch
            }
            handoff = d to f.server
            state = state.copy(signingIn = false)
            openInBrowser(getApplication(), note.url)
        }
    }

    /**
     * The browser sent the app back ([openLink]): to the core that asked. None waits (Android ended
     * the app meanwhile, another sign-in replaced it, or one is running): that sign-in expired.
     */
    // @feature:account.app-handoff
    private fun finishHandoff(url: String) {
        val waiting = handoff
        if (waiting == null || driver !== waiting.first || flow != null) return handoffExpired()
        val (d, server) = waiting
        state = state.copy(signingIn = true, signInError = null)
        flow = Flow.FinishHandoff(server)
        val at = now()
        d.send { event("account", "finishHandoff").put("now", at).put("url", url) }
    }

    /**
     * A redirect with no sign-in waiting for it: signed in, a toast; signed out, the sheet says to
     * try again; with a local profile kept here, nothing (no log-in over it).
     */
    private fun handoffExpired() {
        if (state.session != null) {
            _undo.value = UndoToast(undo = 0, kind = "handoffExpired", count = 0, call = "account", note = true)
        } else if (!state.signingIn && !state.localProfile) {
            state = state.copy(signInError = "handoff_expired")
        }
    }

    /**
     * Signed in from the browser: kept as a passkey's is, and the account it signed in as is told
     * (no address was typed here). A redirect for another sign-in leaves this one waiting.
     */
    private fun handedOver(f: Flow.FinishHandoff, note: AccountNote) {
        if (note is AccountNote.Failed && note.code == "other_login") {
            state = state.copy(signingIn = false)
            return handoffExpired()
        }
        handoff = null
        val email = (note as? AccountNote.SignedIn)?.email.orEmpty()
        signedIn(Flow.SignIn(f.server, email), note)
        if (note is AccountNote.SignedIn) {
            _undo.value = UndoToast(undo = 0, kind = "signedInAs", count = 0, call = "account", name = email, note = true)
        }
    }

    /** Two-step's "Confirm it's you" with a passkey: it ends as the password's ([TwoStepFlows.done]). */
    // @feature:account.reauth
    fun twoStepReauthPasskey() {
        // One ceremony at a time: the sheet's buttons wait while it's on the core.
        if (twoStepSettings.state.value.busy) return
        val host = serverHost()
        accountFlow(Flow.TwoStepPasskey, { twoStepSettings.reauthStarted(); it }) { at -> event("account", "reauthPasskey").put("now", at).put("serverHost", host) }
    }

    /** A sign-up's address and password, between asking for the code and signing up with it. */
    private class PendingSignUp(val server: String, val email: String, val password: String, val invite: String?) {
        override fun toString() = "PendingSignUp"
    }

    private var pendingSignUp: PendingSignUp? = null

    /**
     * The sheet's "Create account": asks [server] what it offers (`methods`). A server without open
     * sign-up goes back to signing in, with why (invite-only, or no new accounts).
     */
    fun startSignUp(server: String) {
        if (state.keptLocal) return // never an account over a kept local profile (UiState.keptLocal)
        if (state.signingIn) return
        twoStep = null
        pendingSignUp = null
        // Busy until the server answers: no second core, and no sign-up racing this question.
        state = state.copy(signingUp = true, signingIn = true, signInError = null, signUpCodeTo = null, twoStep = false, forgotAdmin = false)
        // An invitation signs up at its own server, whichever was chosen for the log-in since, and even
        // where sign-up is by invitation only.
        if (state.join != null) {
            state = state.copy(signingIn = false)
            return
        }
        val s = typedServer(server)
        val at = now()
        viewModelScope.launch {
            offerGone()
            closeDriver()
            val d = openCore(s, null) ?: return@launch
            flow = Flow.Methods
            state = state.copy(askingSignUp = true)
            d.send { event("account", "methods").put("now", at) }
        }
    }

    /**
     * A link the app was opened with (`MainActivity`). A join link (`account.sign-up-invite-only`)
     * opens its sign-up once the cold start knows whether an account is signed in; signed in, it
     * says to log out first. A reset link (`account.forgot-password`) opens the reset the same way.
     * One for another server than the app's asks first ([UiState.linkAsk], [answerLink]).
     * Any other is a link to a view or task ([links]), opened once the app is open: on top of
     * where the user is, or with [fresh] (the app was started with it) in place of the stack.
     */
    fun openLink(url: String, fresh: Boolean = false) {
        viewModelScope.launch {
            // @feature:account.app-handoff
            // The browser sending this app back from "Continue with the browser".
            if (withContext(Dispatchers.Default) { rust { loginRedirect(url) } }) {
                // At a cold start, once the kept session (or local profile) is known.
                _states.first { it.phase != Phase.Starting }
                return@launch finishHandoff(url)
            }
            // @feature:account.unlock-other-device
            // A device link: asked about once this phone is signed in and unlocked.
            val device = withContext(Dispatchers.Default) { rust { deviceLink(url) } }
            if (device != null) {
                // This phone is itself waiting to be unlocked (its own code, scanned with its own
                // camera): there's nothing here to unlock another device with.
                if (recovering != null) return@launch
                // Signed in: a link of another server than this account's says so at once, instead
                // of asking first (the core reads it as a scanned one).
                val ready = _states.first { it.phase != Phase.Starting && !it.signingIn }
                val home = ready.session?.takeIf { !it.local }?.server
                val scan = home?.let { h -> withContext(Dispatchers.Default) { rust { scanDeviceLink(url, h) } } }
                state = state.copy(deviceLinkAsk = openedLinkAsk(device, scan))
                return@launch
            }
            val (link, reset) = withContext(Dispatchers.Default) {
                rust { joinLink(url)?.let { it to null } ?: (null to resetLink(url)) }
            }
            if (reset != null) return@launch openReset(reset.server, reset.token, reset.email)
            // @feature:views.url-links
            if (link == null) {
                val ready = _states.first { it.phase != Phase.Starting && !it.signingIn }
                if (ready.phase == Phase.Ready) links.open(url, fresh) else heldLink.hold(url)
                return@launch
            }
            // A sign-in waiting for its recovery key gives way: its session ends first.
            dropRecovery()
            // (A profile only busy for now, its quick adds handed over or its tasks moving: once that's over.)
            val ready = idleProfile()
            // @feature:account.app-handoff
            // A local profile: asked first, then its tasks move into the account the invitation
            // makes (the web's joinLocal, ZOF216ix); one that can't move (kept here, but didn't
            // open) says what to do instead.
            if (ready.localProfile) {
                if (!canJoinLocal(ready)) {
                    state = state.copy(joinSignedIn = true)
                    return@launch
                }
                return@launch askThen(LinkAsk(link.server, local = true)) { joinLocal(link.server, link.token) }
            }
            // Signed in: an invitation can't sign up over it.
            if (ready.session != null) {
                state = state.copy(joinSignedIn = true)
                return@launch
            }
            askThen(LinkAsk.of(link.server)) { openJoin(link.server, link.token) }
        }
    }

    /** List [id], tapped in a widget: opened as its link is, once the app is open. */
    // @feature:capture.list-widget
    fun openList(id: String, fresh: Boolean = false) {
        viewModelScope.launch {
            val ready = _states.first { it.phase != Phase.Starting && !it.signingIn }
            if (ready.phase == Phase.Ready) links.openList(id, fresh)
        }
    }

    /** What a link does once [UiState.linkAsk] got its yes. */
    private var linkYes: (suspend () -> Unit)? = null

    /** And what its no does, if anything. */
    private var linkNo: (suspend () -> Unit)? = null

    private suspend fun askThen(ask: LinkAsk?, no: (suspend () -> Unit)? = null, go: suspend () -> Unit) {
        // (A newer link takes the place of one still asked about.)
        linkYes = if (ask == null) null else go
        linkNo = if (ask == null) null else no
        state = state.copy(linkAsk = ask)
        if (ask == null) go()
    }

    /** The answer to [UiState.linkAsk]: without a yes the link is dropped, and nothing changed. */
    fun answerLink(yes: Boolean) {
        val go = linkYes
        val no = linkNo
        val local = state.linkAsk?.local == true
        linkYes = null
        linkNo = null
        state = state.copy(linkAsk = null)
        // (Signed in, or signing in, meanwhile: not under it; over a local profile, only while it's still here.)
        val free = if (local) !state.signingIn else state.session == null && !state.signingIn && !state.keptLocal
        if (yes && go != null && free) viewModelScope.launch { go() }
        if (!yes && no != null) viewModelScope.launch { no() }
    }

    /**
     * The first start of the app Google Play installed from one of our links: the invitation opens
     * its sign-up, a signed-in browser's link offers Continue with the browser first. The start
     * screen doesn't wait for it: the sheet comes over it. Anything the person began meanwhile, or
     * another link, stays.
     */
    // @feature:account.sign-up-invite-only @feature:account.app-handoff
    private suspend fun followPlay() {
        // An account or a local profile, now or later: no start after it is the first one.
        viewModelScope.launch {
            states.first { it.session != null || it.keptLocal }
            firstStart.over()
        }
        val started = states.first { it.phase != Phase.Starting && !it.signingIn }
        if (started.session != null || started.keptLocal) return
        val ref = firstStart.look() ?: return
        if (!freeForPlay()) return
        askThen(LinkAsk.of(ref.server, login = ref is PlayReferrer.Browser), no = { firstStart.done(ref) }) {
            when (ref) {
                // Every start from that link, until an account is here: it's the browser's server.
                is PlayReferrer.Browser -> state = state.copy(fromBrowser = ref.server)
                is PlayReferrer.Invite -> playInvite(ref, asked = ref.server != LinkAsk.HOME)
            }
        }
    }

    private var browserOffered = false

    /** Whether to open the sign-in for [UiState.fromBrowser] now: once, so a sheet closed stays closed when the activity is made anew. */
    fun offerFromBrowser(): Boolean {
        if (state.fromBrowser == null || state.session != null || browserOffered) return false
        browserOffered = true
        return true
    }

    private fun freeForPlay() = state.phase == Phase.SignedOut && state.session == null && !state.signingIn && !state.keptLocal &&
        state.join == null && state.reset == null && state.linkAsk == null && recovering == null

    /** [asked]: the person said yes to its server just now, so what went wrong is said. */
    private suspend fun playInvite(ref: PlayReferrer.Invite, asked: Boolean) {
        val token = try {
            firstStart.token(ref)
        } catch (e: CancellationException) {
            throw e
        } catch (_: Exception) {
            // No answer: the next start asks again.
            if (asked && freeForPlay()) state = state.copy(signInError = "invite_unreachable")
            return
        }
        // The claim used it up on the server: it opens as soon as nothing else is signing in or asked about.
        val then = states.first { !it.signingIn && it.linkAsk == null }
        if (then.session != null || then.keptLocal) return
        // A link opened while the server took its time stays: a late answer never swaps the server
        // under a form (a password typed there would go to this one).
        if (then.join != null || then.reset != null || recovering != null) return
        when {
            token != null -> openJoin(ref.server, token)
            asked && freeForPlay() -> state = state.copy(join = Join(ref.server, "", expired = true))
        }
    }

    /**
     * The invitation a local profile said yes to ([joinLocal]), until Start syncing takes it
     * ([LocalMove.startSyncing]): from then on it's kept with the move, sealed ([MoveInvite]), and a
     * restart opens it again ([openKeptInvite]). Goes with [UiState.startWay] [StartWay.Join] (the
     * [state] setter): a move that ended or was cancelled takes it along. The token stays out of logs.
     */
    private var localJoin: MoveInvite? = null

    /**
     * Whether the local profile here can move into an account now: open, and no move kept or under
     * way. One kept here that didn't open ([UiState.keptLocal]) says to delete or move it instead.
     */
    private fun canJoinLocal(s: UiState) = s.phase == Phase.Ready && s.session?.local == true && s.keptMove == null && !s.localMoveBusy && !localMove.busy

    /** The app once nothing starts, signs in or moves (a profile's quick adds handed over, its tasks packed or a step of its move). */
    private suspend fun idleProfile(): UiState {
        while (true) {
            val s = _states.first { it.phase != Phase.Starting && !it.signingIn && !it.localMoveBusy }
            if (!localMove.busy) return s
            delay(BUSY_POLL_MS)
        }
    }

    /**
     * An invitation over a local profile, said yes to (the web's `joinLocal`): Start syncing's move
     * takes its tasks out of the store as for any account, then the invitation's sign-up opens
     * ([openKeptInvite]); the new account takes the tasks at once ([LocalMove.opened]). Anything that
     * stops the move (unsent comments answered with Cancel, a failure) ends it there, as Start
     * syncing's own does, and the invitation with it. A profile that left meanwhile (Start syncing
     * tapped while it asked): the invitation opens over its kept tasks.
     */
    // @feature:account.app-handoff
    private suspend fun joinLocal(server: String, token: String) {
        val now = idleProfile()
        if (now.phase == Phase.SignedOut && now.localMoving && now.session == null && now.join == null && !now.keptLocal) {
            return openJoin(server, token)
        }
        if (!canJoinLocal(now)) {
            state = state.copy(joinSignedIn = true)
            return
        }
        state = state.copy(startWay = StartWay.Join)
        localJoin = MoveInvite(server, token)
        startSyncing()
    }

    /**
     * The invitation kept with the move opens, once nothing else is busy: when the profile's tasks
     * left the store for it ([LocalMove.Host.left]), or at a start that finds them kept. A link,
     * Get started or a sign-in that came first wins: it stays aside then, and goes from the move.
     */
    // @feature:account.app-handoff
    private suspend fun openKeptInvite() {
        val now = states.first { !it.localMoveBusy && !it.signingIn && it.phase != Phase.Starting }
        val invite = localMove.pending?.invite ?: return
        val open = now.phase == Phase.SignedOut && now.localMoving && now.join == null && now.reset == null && now.linkAsk == null && recovering == null
        if (state.startWay == StartWay.Join) state = state.copy(startWay = null)
        // Another invitation took its place (it's the one kept now, [openJoin]); over the profile come
        // back, the move and its invitation are gone already; under a question or another form, it
        // stays for later.
        if (!open) return
        // Checked again right before: nothing took its place since.
        if (state.join != null || !state.localMoving || state.signingIn || localMove.pending?.invite !== invite) return
        openJoin(invite.server, invite.token)
    }

    /**
     * "Keep using this device only" while a local profile's tasks wait (the web's `cancelMove`,
     * on the invitation's form and on log-in and sign-up alike): the invitation is put aside and the
     * profile comes back as it was, as Get started brings it back.
     */
    // @feature:account.app-handoff
    fun keepThisDevice() {
        if (state.signingIn || !state.localMoving || localMove.busy) return
        pendingSignUp = null
        closeDriver()
        state = state.copy(join = null, signingUp = false, signUpCodeTo = null, signInError = null)
        start(asItIs = false)
    }

    private suspend fun openJoin(server: String, token: String) {
        twoStep = null
        pendingSignUp = null
        state = state.copy(
            join = Join(server, token),
            // (The invitation names the server now.)
            fromBrowser = null,
            browserAsked = false,
            signingUp = true,
            signingIn = true,
            signInError = null,
            signUpCodeTo = null,
            twoStep = false,
        )
        // @feature:account.app-handoff
        // A local profile's tasks wait: this one is kept with them for a restart, in place of one kept before.
        localMove.keepInvite(MoveInvite(server, token))
        val at = now()
        offerGone()
        closeDriver()
        val d = openCore(server, null) ?: return
        flow = Flow.Invitation
        d.send { event("account", "invitation").put("now", at).put("token", token) }
    }

    private fun invitation(note: AccountNote) {
        val j = state.join
        state = when {
            j == null -> state.copy(signingIn = false)
            note is AccountNote.Invitation && note.found ->
                state.copy(signingIn = false, join = j.copy(from = note.from, email = note.email))
            note is AccountNote.Invitation -> state.copy(signingIn = false, join = j.copy(expired = true))
            // Offline or the server didn't answer: the sign-up still tries, and says what's wrong then.
            else -> state.copy(signingIn = false)
        }
    }

    /** The server refused the invitation (`invalid_invite`): the sheet says it has expired. */
    private fun inviteGone() {
        pendingSignUp = null
        closeDriver()
        val j = state.join
        state = state.copy(
            signingIn = false,
            signUpCodeTo = null,
            signInError = if (j == null) "invalid_invite" else null,
            join = j?.copy(expired = true),
        )
    }

    /** The expired invitation's way out: put it aside, and keep using the app without an account or sign in. */
    fun dropJoin(signIn: Boolean) {
        if (state.signingIn) return
        pendingSignUp = null
        state = state.copy(join = null, signingUp = false, signUpCodeTo = null, signInError = null)
        if (!signIn) closeDriver()
        // @feature:account.app-handoff
        // Kept with a move's tasks: a restart doesn't open it again.
        viewModelScope.launch { localMove.forgetInvite() }
    }

    /** The "log out first" note was read. */
    fun joinSignedInSeen() {
        state = state.copy(joinSignedIn = false)
    }

    /** [askStartWays] was called: the start screen's ways are being decided, or are. */
    private var startAsked = false

    /**
     * Decides the start screen's ways with an account ([StartWays], V2tb0rPV) from [server]'s
     * answers, as the web's start screen asks them. Once: what the start screen shows doesn't change
     * under a finger later. An answer that takes longer than [START_WAYS_WAIT] (or none) decides
     * Log in, and what comes later is dropped; their place stays empty until then.
     */
    // @feature:onboarding.start-choice
    fun askStartWays(server: String, ask: (String) -> StartWays = ::fetchStartWays) {
        if (startAsked) return
        startAsked = true
        val asked = viewModelScope.async(Dispatchers.IO) { ask(server) }
        viewModelScope.launch {
            val ways = withTimeoutOrNull(START_WAYS_WAIT) { asked.await() } ?: StartWays.LogIn
            state = state.copy(startWays = ways)
        }
    }

    /** Back from creating an account to signing in. */
    fun toSignIn() {
        // Only asking what the server offers: that is given up, however long it would take.
        if (flow == Flow.Methods) stopAsking()
        if (state.signingIn) return
        pendingSignUp = null
        state = state.copy(signingUp = false, signUpCodeTo = null, signInError = null)
    }

    /** A question of what the server offers is given up: its core goes, and its answer with it. */
    private fun stopAsking() {
        flow = null
        closeDriver()
        state = state.copy(signingIn = false, askingSignUp = false)
    }

    private fun methods(note: AccountNote) {
        state = state.copy(askingSignUp = false)
        state = when {
            note is AccountNote.Methods && !note.signup ->
                state.copy(signingIn = false, signingUp = false, signInError = if (note.inviteOnly) "invite_only" else "signup_disabled")
            note is AccountNote.Failed -> state.copy(signingIn = false, signInError = note.code)
            else -> state.copy(signingIn = false)
        }
    }

    /**
     * Creates an account: first the code that proves the address (`signUpCode`), then, with the
     * code (or at once when the server mails none), `signUp`. The password goes to the core only.
     */
    fun signUp(server: String, email: String, password: String) {
        if (state.keptLocal) return // never an account over a kept local profile (UiState.keptLocal)
        if (state.signingIn) return
        state = state.copy(signingIn = true, signInError = null)
        // (The page names the invitation's server: the address and the password go there and nowhere else.)
        val join = state.join?.takeIf { !it.expired }
        val s = join?.server ?: typedServer(server)
        val p = PendingSignUp(s, email.trim(), password, join?.token)
        val at = now()
        viewModelScope.launch {
            closeDriver()
            val d = openCore(p.server, null) ?: return@launch
            pendingSignUp = p
            // The invitation was mailed to this address (or names none, as the server's setup link): no code
            // first (the web's LoginScreen); a server that wants one after all answers `code_required`.
            if (join != null && (join.email.isEmpty() || join.email.equals(p.email, ignoreCase = true))) {
                sendSignUp(null)
                return@launch
            }
            flow = Flow.SignUpCode
            d.send { signUpCodeEvent(p, at) }
        }
    }

    /** Back from the code to the sign-up form. */
    fun signUpBack() {
        if (state.signingIn) return
        pendingSignUp = null
        state = state.copy(signUpCodeTo = null, signInError = null)
    }

    /** "No email?": mails a new code to the same address. */
    fun resendSignUpCode() {
        val p = pendingSignUp ?: return
        if (state.signingIn) return
        val d = driver ?: return
        state = state.copy(signingIn = true, signInError = null)
        flow = Flow.SignUpCode
        val at = now()
        d.send { signUpCodeEvent(p, at) }
    }

    /** Sign-up's second step: the code from the email. */
    fun signUpWithCode(code: String) {
        if (state.keptLocal) return
        if (state.signingIn || code.isBlank()) return
        sendSignUp(code.filterNot(Char::isWhitespace))
    }

    private fun signUpCodeEvent(p: PendingSignUp, at: Long): JSONObject =
        event("account", "signUpCode").put("now", at).put("email", p.email).put("locale", locale())
            .put("invite", p.invite ?: JSONObject.NULL)

    private fun codeSent(note: AccountNote) {
        val p = pendingSignUp ?: run {
            state = state.copy(signingIn = false)
            return
        }
        when {
            note is AccountNote.CodeSent && note.sent ->
                state = state.copy(signingIn = false, signInError = null, signUpCodeTo = p.email)
            // This server mails nothing and needs no code.
            note is AccountNote.CodeSent -> sendSignUp(null)
            note is AccountNote.Failed && note.code == "invalid_invite" -> inviteGone()
            else -> state = state.copy(signingIn = false, signInError = (note as? AccountNote.Failed)?.code ?: "failed")
        }
    }

    private fun sendSignUp(code: String?) {
        val p = pendingSignUp
        val d = driver
        if (p == null || d == null) {
            state = state.copy(signingIn = false, signUpCodeTo = null)
            return
        }
        state = state.copy(signingIn = true, signInError = null)
        flow = Flow.SignIn(p.server, p.email, signUp = true)
        val at = now()
        d.send {
            event("account", "signUp").put("now", at).put("email", p.email).put("password", p.password)
                .put("locale", locale()).put("code", code ?: JSONObject.NULL).put("invite", p.invite ?: JSONObject.NULL)
        }
    }

    /**
     * "Forgot password?" (`account.forgot-password`): asks [server] whether it mails reset links
     * (`methods`); yes opens the form with [email] in it, no says to ask the server's admin.
     */
    fun forgot(server: String, email: String) {
        if (state.signingIn) return
        twoStep = null
        val s = typedServer(server)
        state = state.copy(signingIn = true, signInError = null, forgotAdmin = false, twoStep = false)
        val at = now()
        viewModelScope.launch {
            offerGone()
            closeDriver()
            val d = openCore(s, null) ?: return@launch
            flow = Flow.ForgotMethods(s, email.trim())
            d.send { event("account", "methods").put("now", at) }
        }
    }

    private fun forgotMethods(f: Flow.ForgotMethods, note: AccountNote) {
        state = when {
            note is AccountNote.Methods && note.reset -> state.copy(signingIn = false, forgot = Forgot(f.server, f.email))
            note is AccountNote.Methods -> state.copy(signingIn = false, forgotAdmin = true)
            else -> state.copy(signingIn = false, signInError = (note as? AccountNote.Failed)?.code ?: "failed")
        }
    }

    /** The forgot form's "Send link": the reset link to [email] (`forgotPassword`). */
    fun sendForgot(email: String) {
        val f = state.forgot ?: return
        if (state.signingIn || email.isBlank()) return
        val e = email.trim()
        state = state.copy(signingIn = true, signInError = null, forgot = f.copy(email = e))
        val at = now()
        viewModelScope.launch {
            val d = driver ?: openCore(f.server, null) ?: return@launch
            flow = Flow.Forgot(e)
            d.send { event("account", "forgotPassword").put("now", at).put("email", e).put("locale", locale()) }
        }
    }

    private fun forgotSent(f: Flow.Forgot, note: AccountNote) {
        val forgot = state.forgot
        state = when {
            forgot == null -> state.copy(signingIn = false)
            note is AccountNote.ResetMailed -> {
                countResend()
                state.copy(signingIn = false, forgot = forgot.copy(sentTo = f.email, resendIn = RESEND_S))
            }
            else -> state.copy(signingIn = false, signInError = (note as? AccountNote.Failed)?.code ?: "failed")
        }
    }

    private var resendClock: Job? = null

    /** Counts [Forgot.resendIn] down to 0, a second at a time. */
    private fun countResend() {
        resendClock?.cancel()
        val until = SystemClock.elapsedRealtime() + RESEND_S * 1000L
        resendClock = viewModelScope.launch {
            while (true) {
                delay(1000)
                val left = ((until - SystemClock.elapsedRealtime() + 999) / 1000).toInt().coerceAtLeast(0)
                val f = state.forgot ?: return@launch
                state = state.copy(forgot = f.copy(resendIn = left))
                if (left == 0) return@launch
            }
        }
    }

    /** "Didn't get it? Send it again": back to the form, the address still in it. */
    fun forgotAgain() {
        val f = state.forgot ?: return
        if (state.signingIn || f.resendIn > 0) return
        state = state.copy(forgot = f.copy(sentTo = null), signInError = null)
    }

    /** Back to signing in from the forgot form, its "Check your email" or a reset (the sheet closed). */
    fun leaveForgot() {
        if (flow is Flow.ForgotMethods) stopAsking()
        if (state.signingIn) return
        if (state.forgot == null && state.reset == null && !state.forgotAdmin) return
        resetKey = null
        if (state.reset != null) closeDriver()
        state = state.copy(forgot = null, forgotAdmin = false, reset = null, signInError = null)
    }

    /** The recovery key that opened the data (`checkReset` said so), for `resetPassword`; never in [UiState]. */
    private var resetKey: String? = null

    /** The recovery key being checked, until `checkReset` answers. */
    private var resetKeyAsked: String? = null

    /**
     * A reset link: once the cold start knows whether an account is signed in, asks the server
     * what the reset needs (`checkReset`); signed in, it says to log out first (the log-out clears
     * this phone's data, so the reset never meets another account's).
     */
    private suspend fun openReset(server: String, token: String, email: String) {
        // A sign-in waiting for its recovery key gives way: its session ends first.
        dropRecovery()
        val ready = _states.first { it.phase != Phase.Starting && !it.signingIn }
        if (ready.session != null || ready.keptLocal) {
            state = state.copy(resetSignedIn = true)
            return
        }
        askThen(LinkAsk.of(server, reset = true)) { startReset(server, token, email) }
    }

    private suspend fun startReset(server: String, token: String, email: String) {
        twoStep = null
        pendingSignUp = null
        resetKey = null
        state = state.copy(
            reset = Reset(server, token, email),
            forgot = null,
            forgotAdmin = false,
            browserAsked = false,
            join = null,
            signingUp = false,
            signingIn = true,
            signInError = null,
            signUpCodeTo = null,
            twoStep = false,
        )
        offerGone()
        closeDriver()
        openCore(server, null) ?: return
        sendCheckReset(null)
    }

    /** The "log out first" note of a reset link was read. */
    fun resetSignedInSeen() {
        state = state.copy(resetSignedIn = false)
    }

    /** Checking the link failed (offline): "Try again". */
    fun checkResetAgain() {
        val r = state.reset ?: return
        if (state.signingIn) return
        state = state.copy(signingIn = true, signInError = null, reset = r.copy(step = ResetStep.Checking))
        viewModelScope.launch {
            if (driver == null) openCore(r.server, null) ?: return@launch
            sendCheckReset(null)
        }
    }

    /** The key step's "Continue": whether [key] opens the data (`checkReset` with it). */
    fun resetWithKey(key: String) {
        if (state.reset == null || state.signingIn || key.isBlank()) return
        state = state.copy(signingIn = true, signInError = null)
        sendCheckReset(key.trim())
    }

    private fun sendCheckReset(key: String?) {
        val r = state.reset
        val d = driver
        if (r == null || d == null) {
            state = state.copy(signingIn = false)
            return
        }
        resetKeyAsked = key
        flow = Flow.CheckReset(withKey = key != null)
        val at = now()
        d.send {
            event("account", "checkReset").put("now", at).put("token", r.token).put("email", r.email)
                .put("recoveryKey", key ?: JSONObject.NULL)
        }
    }

    private fun resetChecked(f: Flow.CheckReset, note: AccountNote) {
        val r = state.reset ?: return run { state = state.copy(signingIn = false) }
        val asked = resetKeyAsked
        resetKeyAsked = null
        state = when (note) {
            is AccountNote.ResetCheck -> {
                if (f.withKey) resetKey = asked
                state.copy(signingIn = false, reset = r.at(note.step, twoStep = note.twoStep).copy(keyKept = f.withKey, passkeys = note.passkeys))
            }
            is AccountNote.Failed -> {
                if (note.step == "forgot") return resetGone(note.code)
                // No step from the core: where it is (the key step says why), or "Try again" for the first check.
                val stay = if (r.step == ResetStep.Checking) r.copy(step = ResetStep.CheckFailed) else r
                state.copy(signingIn = false, signInError = note.code, reset = note.step?.let { stay.at(it) } ?: stay)
            }
            else -> state.copy(signingIn = false, signInError = "failed", reset = r.copy(step = ResetStep.CheckFailed))
        }
    }

    /** "I don't have my recovery key" ([ResetStep.StartOver]) and "I found my recovery key" ([ResetStep.Key]). */
    fun resetStep(step: ResetStep) {
        val r = state.reset ?: return
        if (state.signingIn) return
        resetKey = null
        state = state.copy(signInError = null, reset = r.copy(step = step, keyKept = false, viaPasskey = false))
        // Back from a passkey's opened data: the master key the core holds for it goes.
        if (r.viaPasskey) driver?.let(::forgetResetPasskey)
    }

    /**
     * `forgetResetPasskey` on [d]: now, or behind the flow that runs (never skipped, so the master
     * key a passkey opened doesn't stay on the core). Nothing once [d] is no longer the core.
     */
    private fun forgetResetPasskey(d: Driver) {
        if (driver !== d) return
        if (flow != null) {
            queuedFlows.remove(Flow.ForgetResetPasskey)
            queuedFlows[Flow.ForgetResetPasskey] = { forgetResetPasskey(d) }
            return
        }
        flow = Flow.ForgetResetPasskey
        val at = now()
        d.send { event("account", "forgetResetPasskey").put("now", at) }
    }

    /**
     * The key step's "Use a passkey instead" (`resetPasskey`): one of the account's passkeys opens
     * the data, which the core holds for this link until the new password is set.
     */
    // @feature:account.reset-recovery-key
    fun resetWithPasskey() {
        val r = state.reset ?: return
        val d = driver
        if (state.signingIn || d == null || flow != null) return
        state = state.copy(signingIn = true, signInError = null)
        flow = Flow.ResetPasskey
        val at = now()
        val host = serverHost()
        d.send { event("account", "resetPasskey").put("now", at).put("token", r.token).put("email", r.email).put("serverHost", host) }
    }

    private fun resetPasskeyOpened(note: AccountNote) {
        val r = state.reset ?: return run { state = state.copy(signingIn = false) }
        resetKey = null
        state = when {
            (note as? AccountNote.Passkeys)?.end == PasskeyEnd.ResetOpened ->
                state.copy(signingIn = false, reset = r.at("password").copy(keyKept = true, viaPasskey = true))
            // Closing the passkey sheet says nothing; a passkey that can't unlock says to use the key.
            note is AccountNote.Failed && note.code == "cancelled" -> state.copy(signingIn = false)
            note is AccountNote.Failed && note.step == "forgot" -> return resetGone(note.code)
            else -> state.copy(signingIn = false, signInError = (note as? AccountNote.Failed)?.code?.let { if (it == "passkey_cant_unlock") "reset_passkey_cant" else it } ?: "failed")
        }
    }

    /**
     * Sets the new password (`resetPassword`): with the recovery key that opened the data, or,
     * starting over, without the data (the core clears this phone's store once the server took it).
     */
    fun resetSave(password: String, code: String?) {
        val r = state.reset ?: return
        if (state.signingIn || password.isEmpty()) return
        val startOver = r.step == ResetStep.StartOver
        state = state.copy(signingIn = true, signInError = null)
        val key = resetKey.takeUnless { startOver }
        val c = code?.filterNot(Char::isWhitespace)?.takeIf { r.twoStep && it.isNotEmpty() }
        val at = now()
        viewModelScope.launch {
            val d = driver ?: openCore(r.server, null) ?: return@launch
            flow = Flow.ResetPassword(r.server, r.email)
            d.send {
                event("account", "resetPassword").put("now", at).put("token", r.token).put("email", r.email)
                    .put("password", password).put("recoveryKey", key ?: JSONObject.NULL).put("startOver", startOver)
                    .put("code", c ?: JSONObject.NULL).put("passkey", r.viaPasskey && !startOver)
            }
        }
    }

    private fun resetDone(f: Flow.ResetPassword, note: AccountNote) {
        val r = state.reset
        if (note is AccountNote.SignedIn) {
            resetKey = null
            // What else the reset ended, said once signed in (the web's `showRevoked`).
            state = state.copy(reset = null, revoked = note.revoked)
            // Signed in as a sign-in ends: the session kept, the sync opened; a new recovery key
            // (starting over) is shown once.
            return signedIn(Flow.SignIn(f.server, f.email), note)
        }
        val failed = note as? AccountNote.Failed ?: AccountNote.Failed("failed")
        Log.w(TAG, "reset failed: ${failed.code}")
        if (failed.step == "forgot") return resetGone(failed.code)
        if (failed.step == "key") resetKey = null
        state = when {
            r == null -> state.copy(signingIn = false)
            // The step the core goes back to, else where it is, with why.
            failed.step != null -> state.copy(signingIn = false, signInError = failed.code.takeUnless { failed.step == "code" }, reset = r.at(failed.step))
            else -> state.copy(signingIn = false, signInError = failed.code)
        }
    }

    /** The "reset ended these" note was shown. */
    fun revokedSeen() {
        state = state.copy(revoked = null)
    }

    /** The link was used, expired or its keys changed: the forgot form, with why (the web's `onInvalid`). */
    private fun resetGone(code: String) {
        val r = state.reset
        resetKey = null
        closeDriver()
        state = state.copy(
            signingIn = false,
            reset = null,
            signInError = code,
            forgot = r?.let { Forgot(it.server, it.email) },
        )
    }

    /** The recovery key is saved (or the user moved on): it leaves the screen and memory. */
    fun recoveryKeyDone() {
        recoveryUnsaved.kept()
        state = state.copy(recoveryKey = null)
    }

    /** The shown list page has its first content, or another view is on screen (kept from before, or a link's): what the cold-start metric waits for. */
    fun pagePainted() {
        if (state.pagePainted) return
        state = state.copy(pagePainted = true)
        // The page watches its list itself by now.
        firstList?.close()
        firstList = null
    }

    /** Opens a list (a space) and remembers it for the next cold start. */
    fun open(spaceId: String) {
        viewModelScope.launch(Dispatchers.IO) { prefs.edit().putString(LAST_SPACE, spaceId).apply() }
        state = state.copy(spaceId = spaceId)
    }

    /** Quick add's marks on a new task's [text] as typed, but for the words kept as text ([ignored]). */
    suspend fun quickMarks(text: String, ignored: List<String>, note: Boolean = false, dated: Boolean = false): List<QuickMark> {
        val at = now()
        return withContext(Dispatchers.Default) {
            val input = JSONObject().put("text", text).put("ignored", JSONArray(ignored)).put("now", at).put("note", note).put("picked", dated).toString()
            driver?.quickAdd(input)?.let(QuickMark::parse).orEmpty()
        }
    }

    /**
     * Quick add's Enter: the core's add event, which reads the text as the web's quick add does
     * (dates, #tags, ~lists), picks the list, the place at its end and the id, writes the task and
     * asks for a push. Added from the open list; the Inbox when none is open.
     */
    /**
     * Adds a task (the core's add): false when nothing was sent (nothing written, the app locked
     * or closing), so no add's end will come for it ([addEnds]). One that fails after all is kept
     * for the next new task, and a toast says so ([NotAdded]), unless [keep] is false: for one
     * nobody wrote, or whose failure is said elsewhere. [card]: the new task's card it's from, whose
     * files attach once the core has added it; not sent, they stay on the card, kept with its draft.
     */
    fun addTask(title: String, section: String? = null, spot: CalendarSpot? = null, ignored: List<String> = emptyList(), draft: NewTaskDraft? = null, note: Boolean = false, beside: Beside? = null, pinned: Boolean = false, inbox: Boolean = false, card: NewCard? = null, keep: Boolean = true, list: String? = null): Boolean {
        // A profile leaving its store takes no new task (told as not written: [LocalMove.Host.moving]).
        if (title.isBlank() && draft?.filled != true || unlockedAs == null || state.localMoveBusy) return false
        val d = driver ?: return false
        if (!canAdd(inbox)) return false
        val from = addedFrom(section, spot, beside, pinned, inbox, list)
        val at = now()
        val sent = d.send {
            val input = JSONObject().put("text", title.trim()).put("ignored", JSONArray(ignored)).put("now", at).put("note", note)
            JSONObject().put("feature", "add").put("event", "add").put("input", input).put("from", from.json()).put("notebooks", JSONArray(listStore.notebooks()))
                .apply { if (draft != null) put("draft", draft.json()) }
        }
        // (Counted once it's on its way: its end comes after, on this thread. Its links wait for
        // that end, so they're asked for first.)
        if (sent) {
            titleLinks(title, draft?.body.orEmpty(), draft?.takeIf { it.checklistMode }?.checklist.orEmpty().map { it.text.trim() })
            notAdded.watch(title, ignored, draft, card, at, keep)
            addEnds.sent()
        }
        return sent
    }

    /**
     * Whether a task added now has a list to go to; if not, it says so. Before an account's first
     * sync there may be no Inbox yet: the core would drop the task (a1jkqT0O), so nothing is sent
     * and its card stays open with what's written.
     */
    fun canAdd(inbox: Boolean = false): Boolean {
        val route = nav.current
        // (Until the Inbox is known, the user's own id stands in for it as the open list.)
        val here = if (!inbox && route is Route.List) route.id != state.session?.userId else state.inboxHere
        if (!here) _undo.value = UndoToast(undo = 0, kind = "noInboxYet", count = 0, call = "add", note = true)
        return here
    }

    // @feature:tasks.add-card-picks
    /** Opens a new task's card for files ([DraftFiles.open]), for the account signed in (a cold start's card opens before it's unlocked). */
    fun openDraftFiles(): String = draftFiles.open((state.session ?: unlockedAs)?.userId.orEmpty())

    /** The adds sent from the app's cards, until they end: a failed one is kept and said. */
    private val notAdded = NotAdded(
        viewModelScope, addEnds, draftFiles, keptDrafts,
        account = { unlockedAs?.userId },
        attach = { task, files, at -> attachments.attachStaged(task, files, at) },
        rehome = { key, files, at -> attachments.rehome(key, files, at) },
        tell = { title -> _undo.value = UndoToast(undo = 0, kind = "notAdded", count = 0, call = "add", name = title, note = true) },
    )

    /** Settings › Privacy's Titles for links on this phone: on unless switched off ([LinkTitlesStore]). */
    private val linkTitlesSetting = LinkTitlesStore.of(app).also { it.load() }

    /** Reads the pages of links typed into a new task, on the phone ([LinkTitles]), unless switched off. */
    private val linkTitles = LinkTitles(on = { linkTitlesSetting.on })

    /** Links typed or pasted into a task that's already there get their pages' titles too ([EditedLinkTitles]). */
    // @feature:tasks.link-titles
    private val editedLinks = EditedLinkTitles(
        viewModelScope,
        links = { text -> val server = state.session?.server.orEmpty(); withContext(Dispatchers.Default) { rust { linksToTitle(text, server) } } },
        read = { urls -> if (linkTitlesSetting.on) linkTitles.titles(urls) else emptyMap() },
        rewrite = { md -> withContext(Dispatchers.Default) { runCatching { rust { markdownSerialize(markdownParse(md)) } }.getOrNull() } },
        send = { id, titles, line -> sendLinkTitles(id, titles, line = line) },
    )

    /**
     * Has the core put pages' [titles] into task [id]'s title and notes, and into a new task's checklist [lines];
     * or only into the [line] just written.
     */
    private fun sendLinkTitles(id: String, titles: Map<String, String>, lines: List<String> = emptyList(), line: EditedLinkTitles.WrittenLine? = null) {
        val at = now()
        driver?.send {
            val found = JSONObject()
            for ((url, t) in titles) found.put(url, t)
            event("add", "linkTitles").put("now", at).put("id", id).put("titles", found).put("lines", JSONArray(lines))
                .apply { line?.let { put("line", JSONObject().put("id", it.id ?: JSONObject.NULL).put("text", it.text)) } }
        }
    }

    /**
     * Links typed into the task about to be added get their pages' titles (the web's
     * `#titleLinks`, u16iJLeB): the core names the links ([linksToTitle]), the phone reads the
     * pages while the add runs, then the core's `add` `linkTitles` puts the titles into the new
     * task as it is by then. Called once the add is on its way, before it's counted (its end is
     * the next one).
     */
    // @feature:tasks.link-titles
    private fun titleLinks(title: String, body: String, lines: List<String>) {
        // Switched off (or not read yet): no page is read, and the core isn't asked.
        if (!linkTitlesSetting.on) return
        val text = (listOf(title, body) + lines).joinToString("\n")
        // Most titles have no address: the core isn't asked.
        if (!text.contains("http", ignoreCase = true)) return
        val server = state.session?.server.orEmpty()
        val added = viewModelScope.async(start = CoroutineStart.UNDISPATCHED) { addEnds.next() }
        viewModelScope.launch {
            val urls = withContext(Dispatchers.Default) { rust { linksToTitle(text, server) } }
            if (urls.isEmpty()) return@launch added.cancel()
            val titles = linkTitles.titles(urls)
            val id = added.await() ?: return@launch
            if (titles.isEmpty()) return@launch
            sendLinkTitles(id, titles, lines)
        }
    }

    /**
     * Where a task is added from, as the core's add gets it ([addedFromJson]): the screen is taken
     * now (the tap's); its JSON is written where it's sent, off the main thread. [inbox]: for the
     * Inbox, whatever the screen; [list]: for that one (an area's board, which has several).
     */
    fun addedFrom(section: String? = null, spot: CalendarSpot? = null, beside: Beside? = null, pinned: Boolean = false, inbox: Boolean = false, list: String? = null): AddFrom {
        if (inbox) return AddFrom { JSONObject().put("from", "other") }
        val route = nav.current
        // (The list on screen: the open one, `spaceId`, follows a frame after Back.)
        val space = list ?: if (route is Route.List) route.id else if (route == Route.Inbox) state.inboxId ?: state.spaceId else null
        return AddFrom { addedFromJson(route, space, section, spot, beside, pinned) }
    }

    /**
     * Moves task [id] to list [listId], into [section] or none (the card's Move to): the bulk Move
     * with one id, so the core fills a shared list's members and ends with the toast and its Undo.
     */
    fun moveTask(id: String, listId: String, section: String? = null) {
        if (unlockedAs == null) return
        val at = now()
        driver?.send {
            event("batch", "move").put("now", at).put("ids", JSONArray().put(id)).put("listId", listId).put("notebook", listId in listStore.notebooks())
                .apply { if (section != null) put("section", section) }
        }
    }

    /**
     * Drops task [id], dragged on list [listId]'s page, at place [to] among the top-level rows of
     * part [part] there (the core's batch `drop`: it reads the part from the list's screen, and
     * orders, moves into the section, pins or unpins and reopens as the web's drag does, the
     * others selected with it: [DropSlot.with]).
     */
    fun dropTask(id: String, listId: String, slot: DropSlot) {
        if (unlockedAs == null) return
        val at = now()
        driver?.send { dropEvent(id, listId, slot, at) }
    }

    /** Task [id] let go on Today in Browse: the core's batch `dropDay` puts it on today keeping its time. */
    fun dropToday(id: String) {
        if (unlockedAs == null) return
        val at = now()
        driver?.send { event("batch", "dropDay").put("now", at).put("id", id).put("day", "today") }
    }

    /**
     * Task [id] let go on Quick edit's [option] (`today`, `p3`, `s:<id>`, `l:<id>`, `done`, …): the
     * core's batch `quick`, made to all the [picked] ones when it's one of them.
     */
    // @feature:tasks.quick-edit
    fun quickDrop(id: String, option: String, picked: List<String> = emptyList()) {
        if (unlockedAs == null) return
        val at = now()
        driver?.send { event("batch", "quick").put("now", at).put("id", id).put("to", option).put("picked", JSONArray(picked)) }
    }

    /** Task [id] let go on a group of Upcoming: the core's batch `dropDay` on [day] (`{"on": date}`, `later`, `none`). */
    fun dropDay(id: String, day: Any) {
        if (unlockedAs == null) return
        val at = now()
        driver?.send { event("batch", "dropDay").put("now", at).put("id", id).put("day", day) }
    }

    /** Task [id] let go on a group of Today: the core's batch `dropToday` to [to] (`evening`, `{"list": id}`). */
    fun dropToday(id: String, to: Any) {
        if (unlockedAs == null) return
        val at = now()
        driver?.send { event("batch", "dropToday").put("now", at).put("id", id).put("to", to) }
    }

    /**
     * A card let go on a smart view's board: the core's batch `dropColumn` out of its column into
     * the slot's (the board's column keys, as JSON) sets that column's field; at a place among its
     * cards, it takes a neighbour's value or its order there as the board's sorting allows.
     */
    // @feature:views.smart-board
    fun dropColumn(drop: ColumnDrop) {
        if (unlockedAs == null) return
        val at = now()
        val slot = drop.slot
        driver?.send {
            event("batch", "dropColumn").put("now", at).put("id", drop.id).put("from", JSONObject(drop.from)).put("to", JSONObject(slot.part)).apply {
                // The core's `Place` among the column's cards: "start", "end", or {"before": id}; none where the sorting puts it.
                if (slot.placed) put("place", slot.before?.let { JSONObject().put("before", it) } ?: if (slot.end) "end" else "start")
                drop.of?.let { put("of", JSONObject(it)) }
                if (drop.with.isNotEmpty()) put("with", JSONArray(drop.with))
            }
        }
    }

    /**
     * Today's Overdue Reschedule: the core's batch `reschedule` moves the tasks Today shows overdue
     * to [to] (`today`, `tomorrow`, `nextWeek`, or a date, `YYYY-MM-DD`), keeping their times.
     */
    fun reschedule(to: String) {
        if (unlockedAs == null) return
        val at = now()
        driver?.send {
            val day: Any = if (to.firstOrNull()?.isDigit() == true) JSONObject().put("on", to) else to
            event("batch", "reschedule").put("now", at).put("to", day)
        }
    }

    /** Renames a task (its card's title); [listId] is its list's, else the open list's. */
    fun setTitle(id: String, title: String, listId: String? = null, was: String? = null) {
        val clean = title.trim()
        if (clean.isEmpty()) return
        val space = listId ?: state.spaceId ?: return
        write(space, id) { JSONObject().put("title", clean) }
        editedLinks.edited(id, "title", clean, was)
    }

    /**
     * Writes a task's notes (its card's editor; Markdown, as the web's editor stores them);
     * [listId] is its list's, else the open list's. The card reads them back from the core's task
     * screen, so there is no copy to update here. [was]: the notes as they were shown when this was
     * typed: what another device wrote since stays, merged line by line in the core.
     */
    fun setBody(id: String, body: String, listId: String? = null, was: String? = null) {
        val space = listId ?: state.spaceId ?: return
        writeText(space, id, "body", body, was)
        editedLinks.edited(id, "body", body, was)
    }

    /**
     * A tap in a task's When picker: the core's `when` event, which works out the change from the
     * task as stored (`DueEditor.svelte`) and writes it.
     */
    fun editWhen(id: String, edit: WhenEdit) {
        if (unlockedAs == null) return
        val at = now()
        driver?.send { event("when", "edit").put("now", at).put("id", id).also(edit::into) }
    }

    /**
     * "Add a subtask" on task [parent]'s card: the core's `add` `subtask` event reads [text], puts
     * the new task after the open subtasks and writes it here (pushed with the next sync).
     */
    fun addSubtask(parent: String, text: String) = addSubtask(parent, text, asWritten = false)

    /** A step Ask suggested for task [parent], kept as its subtask: [step] word for word, no date or tag read from it. */
    fun keepStep(parent: String, step: String) = addSubtask(parent, step, asWritten = true)

    private fun addSubtask(parent: String, text: String, asWritten: Boolean) {
        if (unlockedAs == null) return
        val at = now()
        driver?.send { subtaskEvent(parent, text, at, asWritten) }
        // Its subtasks unfold, so the new one shows (`actions.svelte.ts` `addSubtask`'s `unfold`).
        // @feature:tasks.subtask-fold
        viewModelScope.launch(Dispatchers.IO) { listStore.setSubtasksFolded(parent, false) }
    }

    /**
     * A tap on task [id]'s checklist or the band's toggle: the core's `checklist` event, which
     * splits the notes into lines and back, adds, ticks, edits, moves or deletes a line, from the
     * task as stored (the core works out every order). A deleted line's toast offers Undo, the
     * core's `restore`, as on the web.
     */
    fun checklist(id: String, tap: ChecklistTap) {
        if (unlockedAs == null) return
        val at = now()
        driver?.send {
            when (tap) {
                is ChecklistTap.Mode -> event("checklist", "mode").put("now", at).put("id", id).put("on", tap.on).apply { tap.body?.let { put("body", it) }; tap.was?.let { put("was", it) } }
                is ChecklistTap.Add -> event("checklist", "add").put("now", at).put("id", id).put("text", tap.text)
                is ChecklistTap.AddBelow -> event("checklist", "add").put("now", at).put("id", id).put("text", tap.text).put("line", tap.line).apply { tap.after?.let { put("after", it) } ?: put("first", true) }
                is ChecklistTap.Tick -> event("checklist", "tick").put("now", at).put("id", id).put("line", tap.line).put("done", tap.done)
                is ChecklistTap.Edit -> event("checklist", "edit").put("now", at).put("id", id).put("line", tap.line).put("text", tap.text)
                is ChecklistTap.Move -> event("checklist", "move").put("now", at).put("id", id).put("line", tap.line).put("to", tap.to)
                is ChecklistTap.Delete -> event("checklist", "delete").put("now", at).put("id", id).put("line", tap.line)
            }
        }
        editedLinks.tapped(id, tap)
        if (tap is ChecklistTap.Delete) {
            _undo.value = UndoToast(undo = 0, kind = "checklistDeleted", count = 1, call = "checklist", restore = id, line = tap.line)
        }
    }

    /**
     * The comments typed and not sent since the app started, per task id ("": none any more), drawn
     * at once; a task not here opens with what the core kept on the device (the card's `draft`, the
     * web's `comment-drafts.ts`).
     */
    private val _commentDrafts = MutableStateFlow<Map<String, String>>(emptyMap())
    val commentDrafts: StateFlow<Map<String, String>> = _commentDrafts.asStateFlow()

    /** The last draft typed, kept by the core a moment after the typing stops. */
    private val draftQueue = CommentDraftQueue(viewModelScope) { task, body ->
        driver?.send { event("screens", "commentDraft").put("task", task).put("body", body) }
    }

    /** Keeps task [taskId]'s unsent comment (the screens' `commentDraft`); blank drops it. */
    // @feature:comments.draft
    fun keepCommentDraft(taskId: String, body: String, now: Boolean = false) {
        _commentDrafts.update { it + (taskId to if (body.isBlank()) "" else body) }
        draftQueue.keep(taskId, body, now)
    }

    /** Sends a comment on task [taskId] (the core's `comments.add`; it trims it) and drops its draft. */
    // @feature:comments.add
    fun addComment(taskId: String, body: String) {
        if (unlockedAs == null) return
        // With files: the core uploads them under the comment, then writes it; the text and the
        // files stay until it's written (a failed send keeps them and says why).
        if (commentFiles.has(taskId)) {
            commentFiles.send(taskId, body, now())
            return
        }
        if (body.isBlank()) return
        val at = now()
        keepCommentDraft(taskId, "", now = true)
        driver?.send { event("comments", "add").put("now", at).put("taskId", taskId).put("body", body) }
    }

    /** A comment with files ended ([note]): written, its text goes with its files. */
    // @feature:comments.add
    internal fun commentWritten(note: FilesNote.Done) {
        commentFiles.note(note)?.let { task -> keepCommentDraft(task, "", now = true) }
    }

    /** Copies the link to comment [code] of task [task] in list [list]: the task's link with `#c-<code>` (the web's `commentHash`). */
    // @feature:comments.links
    fun copyCommentLink(list: String, task: String, code: String) {
        val server = linkServer(state.session)
        viewModelScope.launch {
            val url = links.share(list, task, server) ?: return@launch
            putOnClipboard(getApplication(), "$url#c-$code")
        }
    }

    /**
     * The edits of comments begun and not saved since the app started, by comment: a card closed
     * and opened again goes on with them.
     */
    private val _commentEdits = MutableStateFlow<Map<String, CommentEdit>>(emptyMap())
    val commentEdits: StateFlow<Map<String, CommentEdit>> = _commentEdits.asStateFlow()

    /** Keeps the edit of comment [id] as typed so far; null: it was saved or cancelled, or is as it was. */
    // @feature:comments.reply-edit-delete
    fun keepCommentEdit(id: String, edit: CommentEdit?) {
        val kept = edit ?: commentChanges.next(id)
        _commentEdits.update { if (kept == null) it - id else it + (id to kept) }
    }

    /** Saves the user's own [comment] on task [taskId] as [body] (`comments.edit`); [was]: what it said as the edit began, so what came into it since stays. */
    // @feature:comments.reply-edit-delete
    fun editComment(taskId: String, comment: CardComment, body: String, was: String) {
        val at = now()
        commentChanges.saving(comment.id, CommentEdit(body, was, taskId, comment.at))
        val sent = unlockedAs != null && driver?.send { event("comments", "edit").put("now", at).put("id", comment.id).put("body", body).put("was", was).putWritten(taskId, comment.at) } == true
        // (Kept screens show before the account is open.)
        if (!sent) commentFailed(CommentChange(comment.id, "edit"), "not_open")
    }

    /** The edits and Undos of comments on their way to the core. */
    private val commentChanges = CommentChanges()

    /** A comment's edit, delete or Undo failed: that's said, an edit's text is back in its editor, an Undo stays offered. */
    // @feature:comments.reply-edit-delete
    private fun commentFailed(of: CommentChange, error: String) {
        // (While a note is up, what comes back after it.)
        val up = _undo.value.let { t -> afterNote?.takeIf { it.first == t }?.second ?: t }
        val failed = commentChanges.failed(of, error, up)
        _undo.value = failed.toast
        afterNote = failed.then?.let { failed.toast to it }
        // (One begun since goes first.)
        failed.edit?.let { edit -> if (of.id in _commentEdits.value) commentChanges.waits(of.id, edit) else keepCommentEdit(of.id, edit) }
    }

    /** Deletes the user's own [comment] on task [taskId] (`comments.delete`), with the web's toast; its Undo restores it. */
    // @feature:comments.reply-edit-delete
    fun deleteComment(taskId: String, comment: CardComment) {
        val at = now()
        // First: the core's answer may come at once.
        _undo.value = UndoToast(undo = 0, kind = "commentDeleted", count = 1, call = "comments", restore = comment.id, on = taskId, at = comment.at, was = comment.body)
        val sent = unlockedAs != null && driver?.send { event("comments", "delete").put("now", at).put("id", comment.id).putWritten(taskId, comment.at, comment.body) } == true
        // (Kept screens show before the account is open.)
        if (!sent) commentFailed(CommentChange(comment.id, "delete"), "not_open")
    }

    /** Removes external calendar [id] (the calendar feature's `remove`), with the web's toast; its Undo puts it back. */
    // @feature:calendars.manage
    fun removeCalendar(id: String) {
        val at = now()
        driver?.send { event("calendar", "remove").put("now", at).put("id", id) }
        _undo.value = UndoToast(undo = 0, kind = "calendarRemoved", count = 1, call = "calendar", restore = id)
    }

    /** Task [taskId]'s comments were shown: read up to [upTo] (the card's `readUpTo`), `comments.markRead`. */
    // @feature:comments.unread
    fun markCommentsRead(taskId: String, upTo: String?) {
        if (unlockedAs == null) return
        val at = now()
        driver?.send { event("comments", "markRead").put("now", at).put("taskId", taskId).apply { upTo?.let { put("at", it) } } }
    }

    /**
     * The When picker's "Other…" reminder before [due] for the wheel at [wheel], with [set] the
     * offsets set (the core's `reminder_other`, a wheel's rate). Worked out off the main thread.
     */
    // @feature:reminders.set
    suspend fun reminderOther(due: DateFact, wheel: OtherWheel, set: List<Long>): OtherReminder? {
        val at = now()
        return withContext(Dispatchers.Default) {
            val input = JSONObject()
                .put("date", due.date)
                .put("time", due.time ?: JSONObject.NULL)
                .put("wheel", wheel.json())
                .put("set", JSONArray(set))
                .put("now", at)
                .toString()
            driver?.reminderOther(input)?.let(OtherReminder::parse)
        }
    }

    /**
     * What [text] typed into the When picker reads as (the core's `when_text`, keystroke rate):
     * null while it isn't all date. Read and parsed off the main thread.
     */
    suspend fun readWhen(text: String): WhenReading? {
        val at = now()
        return withContext(Dispatchers.Default) {
            val input = JSONObject().put("text", text).put("now", at).toString()
            driver?.whenText(input)?.let(WhenReading::parse)
        }
    }

    /**
     * Writes a list's description (its page's editor; Markdown, as the web's ListNotes stores it). A
     * list's record is its own space's (`repo/lists.rs`); the page reads it back from the core's list
     * screen. [was]: the text it was typed over: what another device wrote since stays, as in [setBody].
     */
    fun setListDescription(listId: String, description: String, was: String? = null) {
        writeText(listId, listId, "description", description, was)
    }

    /** A saved filter's description, from the field under its title: the core's `lists` Describe filter (`updateFilter`). [was] as in [setListDescription]. */
    fun describeFilter(id: String, description: String, was: String?) {
        if (unlockedAs == null) return
        val at = now()
        driver?.send { event("lists", "describeFilter").put("now", at).put("id", id).put("description", description).apply { if (was != null) put("was", was) } }
    }

    /** A saved filter's Delete (its ⋮): the Inbox shows, as on the web; the toast's Undo brings it back. */
    // @feature:views.saved-filters
    fun trashFilter(id: String) {
        if (unlockedAs == null) return
        val at = now()
        driver?.send { event("lists", "trashFilter").put("now", at).put("id", id) }
        state.inboxId?.let { open(it) }
        nav.leave(Route.Filter(id))
        nav.go(Route.Inbox)
    }

    /**
     * Ticks or unticks a task through the core's `batch` Done and Not done, as the web's `toggle`
     * completes and reopens: a repeating one moves on to its next occurrence and leaves a done
     * copy (`complete_item`), a reopened one is no longer won't do, and both say who did it.
     */
    fun setDone(id: String, done: Boolean) {
        if (unlockedAs == null) return
        val at = now()
        driver?.send { event("batch", if (done) "complete" else "reopen").put("now", at).put("ids", JSONArray().put(id)) }
        if (done) Guide.completed(id)
        if (done) ReviewPrompt.tick(id)
    }

    /** New list's Create: the core's `lists` feature puts it after the others; it opens once written. */
    fun createList(name: String, board: Boolean, color: String?, icon: String?, template: String? = null, into: String? = null, notebook: Boolean = false) {
        if (unlockedAs == null) return
        val clean = name.trim()
        val at = now()
        notebookNext = notebook
        driver?.send {
            event("lists", "create").put("now", at).put("name", clean).put("board", board)
                .put("color", color ?: JSONObject.NULL).put("icon", icon ?: JSONObject.NULL)
                // @feature:tasks.templates
                .apply { if (template != null) put("template", template) }
                // The area it goes in (the sheet's Area, else the area shown).
                .apply { if (into != null) put("into", into) }
        }
    }

    /** The list New list is making shows as a notebook on this device, once it's written ([SyncNote.ListsDone]). */
    // @feature:lists.create
    @Volatile
    private var notebookNext = false

    /** Edit list's Save: its [name], colour, icon and [marked] that were changed (null: not; null in color and icon: none, the default icon); the core keeps what it isn't given. */
    fun editList(id: String, name: String?, color: Picked?, icon: Picked?, marked: Boolean? = null) {
        if (unlockedAs == null || (name == null && color == null && icon == null && marked == null)) return
        val at = now()
        driver?.send {
            event("lists", "edit").put("now", at).put("id", id).apply {
                if (name != null) put("name", name.trim())
                if (color != null) put("color", color.value ?: JSONObject.NULL)
                if (icon != null) put("icon", icon.value ?: JSONObject.NULL)
                // The switch "Show the list colour on its tasks": the core makes the tint of it.
                if (marked != null) put("marked", marked)
            }
        }
    }

    /** A list's view type (`list`, `board` or `notebook`) picked here, for the user's other devices too (the core's `setListLayout`, 6zRmgfRH). */
    // @feature:views.layout-sync
    private fun setListLayout(id: String, layout: String) {
        if (unlockedAs == null) return
        val at = now()
        driver?.send { event("lists", "setListLayout").put("now", at).put("id", id).put("layout", layout) }
    }

    /**
     * The view types this device chose before they synced (List, Board or Notebook in View
     * options, kept with [listStore]'s looks): into the user's own records once per device, after
     * a sync. The core writes each only for a list of theirs that has none yet, under an old
     * stamp, so a pick made on any device wins over it (`moveListLayouts`, 6zRmgfRH); it's noted
     * done only when the core's answer says it went through ([viewTypesMoveEnded]). A device that
     * never chose one sends nothing.
     */
    // @feature:views.layout-sync
    private fun moveViewTypes() {
        val user = unlockedAs?.userId ?: return
        if (localMove.busy) return
        viewModelScope.launch {
            val types = withContext(Dispatchers.IO) { if (listStore.viewTypesMoved()) null else listStore.viewTypes() } ?: return@launch
            if (unlockedAs?.userId != user) return@launch
            if (types.isEmpty()) {
                withContext(Dispatchers.IO) { listStore.noteViewTypesMoved() }
                return@launch
            }
            val at = now()
            driver?.send { event("lists", "moveListLayouts").put("now", at).put("layouts", JSONObject(types)) }
        }
    }

    /** A shared list's Notifications: how much of what others do in it is told ([level]: `default`, `all`, `mine` or `off`). */
    // @feature:lists.notifications
    fun setNotifyLevel(id: String, level: String) {
        if (unlockedAs == null) return
        val at = now()
        driver?.send { event("lists", "notify").put("now", at).put("id", id).put("level", level) }
    }

    /**
     * The list's or area's Archive, or out of the archive again; [withLists]: an area's lists go to
     * the archive with it (the dialog's answer), else they leave it first.
     */
    fun archiveList(id: String, archived: Boolean, withLists: Boolean = false) {
        if (unlockedAs == null) return
        val at = now()
        driver?.send {
            event("lists", "archive").put("now", at).put("id", id).put("archived", archived).put("withLists", withLists)
        }
    }

    /**
     * The list's Duplicate: the core puts a copy (its look, sections and open tasks) right below it,
     * named "<name> (copy)"; the copy opens, and its toast's Undo trashes it.
     */
    fun duplicateList(id: String, name: String) {
        if (unlockedAs == null) return
        val at = now()
        driver?.send { event("lists", "duplicate").put("now", at).put("id", id).put("name", name) }
    }

    /**
     * The list's or area's Delete: to the trash with its tasks, [withLists] the lists inside too (the
     * dialog's answer); the Inbox shows, as on the web.
     */
    fun trashList(id: String, withLists: Boolean = false) {
        if (unlockedAs == null) return
        val at = now()
        driver?.send { event("lists", "trash").put("now", at).put("id", id).put("withLists", withLists) }
        state.inboxId?.let { open(it) }
        nav.leave(Route.List(id))
        nav.leave(Route.Area(id))
        nav.go(Route.Inbox)
    }

    /** The user left a shared list or area (its Share sheet's Leave): a sync takes it away, the Inbox shows, as on the web. */
    fun leftList() {
        sync()
        state.inboxId?.let { open(it) }
        // (Back to what was left before the sync took it: it isn't there and goes, as any that's deleted elsewhere.)
        nav.go(Route.Inbox)
    }

    /** A bin's restore button: out of the Archive, or back from the Trash with its tasks. */
    fun restoreList(from: Route.Bin, id: String) {
        if (unlockedAs == null) return
        val at = now()
        if (from == Route.Trash) takeBackPurge(id)
        driver?.send { restoreEvent(from, id, at) }
    }

    /** Takes a task out of the Trash: the core's batch `restore`. [list] is its list, whose own Delete forever would take it along. */
    fun restoreTask(id: String, list: String? = null) {
        if (unlockedAs == null) return
        val at = now()
        takeBackPurge(id)
        list?.let(::takeBackPurge)
        driver?.send { event("batch", "restore").put("now", at).put("ids", JSONArray().put(id)) }
    }

    /**
     * [id] is restored while the toast of its Delete forever still has its Undo (its card offers Restore): it isn't deleted when
     * the toast goes, as after the Undo. The toast goes at once when nothing else is in it. (Restored on another device: the core
     * deletes only what's still in the trash.)
     */
    // @feature:history.trash
    private fun takeBackPurge(id: String) {
        purges.restored(id)
        val t = _undo.value?.takeIf { it.call == "purge" && id in purgedBy(it) } ?: return
        if (purgedBy(t).none { it in purges.hidden.value }) _undo.compareAndSet(t, null)
    }

    /** The Trash's purges and leaves on their way (a toast that goes twice sends once). */
    private val purges = Purges()

    /** The purge toasts that went, themselves and not their likes: one that's gone sends nothing of what a later one holds. */
    private val purgesGone = java.util.Collections.synchronizedSet(java.util.Collections.newSetFromMap(java.util.IdentityHashMap<UndoToast, Boolean>()))

    /** What the Trash deletes for good or leaves once its toast goes: hidden there meanwhile, and until its write ends. */
    // @feature:history.trash
    val purging: StateFlow<Set<String>> = purges.hidden

    init {
        // A purge's toast another toast took the place of goes through too.
        viewModelScope.launch {
            var last: UndoToast? = null
            _undo.collect { t ->
                last?.takeIf { it !== t }?.let {
                    commitPurge(it)
                    attachments.toastGone(it)
                }
                last = t
            }
        }
        // A Leave's end: the list can be left again, and shows in the Trash again when it failed.
        viewModelScope.launch(Dispatchers.Default) {
            screens.checkins.collect { json ->
                val d = SharingDone.parse(json) ?: return@collect
                if (d.call == "leave" && d.list != null) purges.ended(listOf(d.list))
            }
        }
    }

    /**
     * The Trash's Delete forever ([kind] `taskPurged` or `listPurged`) or Leave (`listLeft`) of
     * [id], as the web's `purge` and `leaveTrashed`: gone from the Trash now, sent once the toast
     * went without its Undo ([commitPurge]).
     */
    // @feature:history.trash
    fun purgeLater(kind: String, id: String) {
        if (unlockedAs == null) return
        _undo.value?.let(::commitPurge)
        purges.hide(listOf(id))
        _undo.value = UndoToast(undo = 0, kind = kind, count = 1, call = "purge", restore = id)
    }

    /**
     * Empty trash: [tasks] and the user's own [lists] in it, as [purgeLater] does one of them
     * (the web's `emptyTrash`): one toast, one Undo.
     */
    // @feature:history.trash
    fun emptyTrash(tasks: List<String>, lists: List<String>) {
        if (unlockedAs == null || tasks.isEmpty() && lists.isEmpty()) return
        _undo.value?.let(::commitPurge)
        purges.hide(tasks + lists)
        _undo.value = UndoToast(undo = 0, kind = "trashEmptied", count = tasks.size + lists.size, call = "purge", tasks = tasks, lists = lists)
    }

    /** A purge's toast went: unless its Undo took it back, the core deletes it for good (the history feature) or leaves it (sharing). */
    private fun commitPurge(t: UndoToast) {
        if (t.call != "purge" || !purgesGone.add(t)) return
        val ids = purges.send(purgedBy(t)).toSet()
        if (ids.isEmpty()) return
        val at = now()
        purgeEvents(t, ids, at).forEach { driver?.send(it) }
        if (t.kind == "listLeft") sync()
    }

    /**
     * New area's Create: the core's `createArea` puts it after the areas, the user's "Personal" area
     * ([personalName], in their language) first when they have none, so it doesn't take their lists.
     * Its end says it made an area ([SyncNote.ListsDone.area]): its page opens, as on the web.
     */
    fun createArea(name: String, color: String?, icon: String?, personalName: String) {
        if (unlockedAs == null) return
        val at = now()
        driver?.send {
            event("lists", "createArea").put("now", at).put("name", name.trim()).put("personalName", personalName)
                .put("color", color ?: JSONObject.NULL).put("icon", icon ?: JSONObject.NULL)
        }
    }

    /**
     * Take the tour (Get started's tour step, Settings › Help): the core's `takeTour` makes the
     * area of sample lists with its filter, "Personal" first when the user has no area yet, and
     * remembers it (the synced `showcases`, which ticks Get started's step). The tour's first
     * list opens once it's written ([SyncNote.ListsDone]).
     */
    // @feature:onboarding.tour
    fun takeTour() {
        if (unlockedAs == null) return
        val at = now()
        // A second tap before the lists open would make them all twice.
        if (at - tourAt in 0..TOUR_AGAIN_MS) return
        tourAt = at
        // The copy in the app's language, as the screens' (screensStart).
        val locale = java.util.Locale.getDefault().language
        val personal = getApplication<android.app.Application>().getString(R.string.area_default)
        driver?.send { event("lists", "takeTour").put("now", at).put("locale", locale).put("personalName", personal) }
    }

    private var tourAt = 0L

    /** The tour's banner's End the tour: its area, lists and filter to the trash, with Undo (the core's `endTour`); the Inbox shows meanwhile. */
    // @feature:onboarding.tour
    fun endTour(id: String) {
        if (unlockedAs == null) return
        val at = now()
        state.inboxId?.let { open(it); nav.go(Route.Inbox) }
        driver?.send { event("lists", "endTour").put("now", at).put("id", id) }
    }

    /** An area's Move up or down: to [to] among the user's areas in Browse's order (the core's `moveArea`). */
    fun moveArea(id: String, to: Int) {
        if (unlockedAs == null) return
        val at = now()
        driver?.send { event("lists", "moveArea").put("now", at).put("id", id).put("to", to) }
    }

    /**
     * A list's Move to area: after the lists right inside [area] (the core's `moveToArea`); Arrange's
     * drag gives [to], its index among the lists shown there now, and null [area] for no area.
     */
    fun moveToArea(id: String, area: String?, to: Int? = null, stop: Boolean = false) {
        if (unlockedAs == null) return
        val at = now()
        driver?.send {
            event("lists", "moveToArea").put("now", at).put("id", id).put("area", area ?: JSONObject.NULL)
                .put("to", to ?: JSONObject.NULL).put("stop", stop)
        }
    }

    /** A list's move waiting for its answer, while its question is up (ui/AreaMoveDialog.kt). */
    private val _areaMove = MutableStateFlow<AreaMove?>(null)
    val areaMove: StateFlow<AreaMove?> = _areaMove.asStateFlow()

    /** A list's move into or out of an area: asked first when the core says it changes who sees it ([AreaMove.ask]). */
    fun moveToArea(move: AreaMove) {
        if (move.ask == null) moveToArea(move.list, move.area, move.to) else _areaMove.value = move
    }

    /** The answer to [areaMove]: go ahead (sharing it, or keeping it shared), [stop] sharing it, or not ([go] false). */
    fun answerAreaMove(go: Boolean, stop: Boolean = false) {
        val move = _areaMove.value ?: return
        _areaMove.value = null
        if (go && stop) stopping = move
        if (go) moveToArea(move.list, move.area, move.to, stop)
    }

    /** The last move answered Stop sharing, for its name should it fail. */
    private var stopping: AreaMove? = null

    /** A Stop sharing that failed (the list moved, its people stay), while its note is up (ui/AreaMoveDialog.kt). */
    private val _unshareFailed = MutableStateFlow<UnshareFailed?>(null)
    val unshareFailed: StateFlow<UnshareFailed?> = _unshareFailed.asStateFlow()

    /** Its note was closed, or its Share sheet opened. */
    fun unshareFailedSeen() {
        _unshareFailed.value = null
    }

    /** Pins a task, or unpins it when it's pinned (its card's ⋯): the core's batch `pin`. */
    fun togglePin(id: String) {
        if (unlockedAs == null) return
        val at = now()
        driver?.send { event("batch", "pin").put("now", at).put("ids", JSONArray().put(id)) }
    }

    /** Closes a task as won't do (its card's ⋯): the core's batch `wontDo`; [series] for a repeating one's whole series. */
    fun wontDo(id: String, series: Boolean) {
        if (unlockedAs == null) return
        val at = now()
        driver?.send { event("batch", "wontDo").put("now", at).put("ids", JSONArray().put(id)).put("series", series) }
    }

    /** Skips this occurrence of a repeating task (its card's ⋯ → Skip this one): the core's batch `skip`, with Undo. */
    fun skip(id: String) {
        if (unlockedAs == null) return
        val at = now()
        driver?.send { event("batch", "skip").put("now", at).put("ids", JSONArray().put(id)) }
    }

    /** Moves a task to the trash with its subtasks (its card's ⋯ → Delete task): the core's batch `trash`. */
    fun trash(id: String) {
        if (unlockedAs == null) return
        val at = now()
        driver?.send { event("batch", "trash").put("now", at).put("ids", JSONArray().put(id)) }
    }

    /**
     * Starts a task [days] days from today, keeping its time (a row swiped to Today or Tomorrow):
     * the core's batch `date` with `{"days": n}`, the day worked out by the core.
     */
    fun startIn(id: String, days: Int) {
        if (unlockedAs == null) return
        val at = now()
        driver?.send { event("batch", "date").put("now", at).put("ids", JSONArray().put(id)).put("start", JSONObject().put("days", days)) }
    }

    /** Renames tag [from] to [to] on every task, its colour along (Settings → Tags; the core cleans [to]). Undoable. */
    // @feature:tags.settings
    fun renameTag(from: String, to: String) {
        if (unlockedAs == null) return
        val at = now()
        driver?.send { event("batch", "renameTag").put("now", at).put("from", from).put("to", to) }
    }

    /** Takes [tag] off every task (Settings → Tags). Undoable. */
    // @feature:tags.settings
    fun removeTag(tag: String) {
        if (unlockedAs == null) return
        val at = now()
        driver?.send { event("batch", "removeTag").put("now", at).put("tag", tag) }
    }

    /** Where a tag's page goes after its Rename, Remove and the rename's Undo. */
    // @feature:tags.view
    private val tagPageNav = TagPageNav(nav)

    /** The tag page's Remove from all tasks: its page leaves (the web shows the Inbox), then the core takes it off every task (Undo puts it back). */
    // @feature:tags.view
    fun removeShownTag(tag: String) {
        if (unlockedAs == null) return
        tagPageNav.removing(tag)
        removeTag(tag)
    }

    /** The tag page's Rename: as Settings → Tags', and the page goes to the tag's new name (the core's cleaned one, from its toast). */
    // @feature:tags.view
    fun renameShownTag(from: String, to: String) {
        if (unlockedAs == null) return
        tagPageNav.renaming(from)
        renameTag(from, to)
    }

    /** Picks [tag]'s colour; null: its automatic one (Settings → Tags). */
    // @feature:tags.settings
    fun colorTag(tag: String, color: String?) {
        if (unlockedAs == null) return
        val at = now()
        driver?.send { event("batch", "colorTag").put("now", at).put("tag", tag).put("color", color ?: JSONObject.NULL) }
    }

    /** The sync limit's banner closed (its ×): it comes back only for another limit ([ClosedLimit]). */
    // @feature:sync.limits
    fun closeSyncNotice() {
        closedLimit.close(state.syncLimit)
        state = state.copy(syncNoticeClosed = true)
    }

    private val closedLimit = ClosedLimit()

    /** Syncs now ("Sync now", a push after an edit), through the poll, which retries it if it fails. */
    fun sync() {
        syncPoll?.run()
    }

    /**
     * Sends one sync, or the unlock again when that failed for now (its end then ends the poll's
     * wait); false when nothing could be sent.
     */
    private fun sendSync(): Boolean {
        lockedSession?.let { s ->
            if (flow != null) return false
            lockedSession = null
            flow = Flow.Unlock(s)
            val at = now()
            driver?.send { event("account", "unlock").put("now", at).put("userId", s.userId) }
            return true
        }
        if (unlockedAs == null || driver == null) return false
        val at = now()
        driver?.send { event("sync", "sync").put("now", at) }
        return true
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

    /** A description, typed over [was] (null when not known: it replaces what's stored). */
    private fun writeText(space: String, id: String, field: String, text: String, was: String?) {
        if (was == null) return write(space, id) { JSONObject().put(field, text) }
        if (unlockedAs == null) return
        val at = now()
        driver?.send {
            val record = JSONObject().put("spaceId", space).put("id", id)
            event("sync", "writeText").put("now", at).put("record", record).put("field", field).put("text", text).put("was", was)
        }
    }

    override fun onCleared() {
        runCatching { connectivity?.unregisterNetworkCallback(network) }
        cleared = true
        closeUnclaimed()
        closeDriver()
        alarmsWatch.close()
        todayCountWatch.close()
        glanceWatch.close()
        listGlanceWatch.close()
        watchWatch?.close()
        activity.close()
        alarmWork.shutdown()
    }

    @Volatile
    private var cleared = false

    private fun dbPath() = getApplication<Application>().noBackupFilesDir.resolve(DB).absolutePath

    /** The app's start, and once more when a store came back into its place ([lost]). */
    private suspend fun begin() {
        val app = getApplication<Application>()
        // One stretch off the main thread, which is busy with the first screen: the session, the
        // store and the first screens' events never wait for it.
        val (began, kept, opened) = withContext(Dispatchers.IO + NonCancellable) {
            // @feature:app.lost-key
            // Before anything opens the store: one that's on its way back.
            val began = Aside.begin(app)
            // (Set aside, and killed before the rest went. The push app hears of it at the next log-in or log-out.)
            if (began.said != Aside.Said.Failed) runCatching { asideHere(app, prefs) {} }
            val early = ColdStart.kept(app)
            if (began.said == Aside.Said.Failed) return@withContext Triple(began, early, null)
            // (Its lines came back with it.)
            if (began.changed) cardLines.load()
            val kept = if (began.changed) ColdStart.kept(app) else early
            val opened = kept.session?.let { openEarly(it, firstList(kept)) }
            Triple(began, kept, opened)
        }
        lost.began(began.said)
        if (began.said == Aside.Said.Failed) {
            state = state.copy(phase = Phase.SignedOut)
            return
        }
        // A Start syncing that's under way (its kept tasks): read once the store opens, before
        // anything is sent to the core (started), where the move's file is written.
        withContext(NonCancellable) { localMove.load() }
        val local = kept.session?.local == true
        when {
            // The profile whose move was cut short (before or after the store was cleared):
            // it comes back from its kept tasks, never as a new profile over an empty store.
            kept.session?.let(localMove::resumes) == true -> {
                opened?.let { this@AppViewModel.opened(it) }
                // The store may still be bound to the profile (cut short before the clear): no
                // log-in or sign-up over it (keptLocal) until it's back or its tasks deleted.
                state = state.copy(phase = Phase.SignedOut, keptLocal = true, signingIn = true)
                localMove.restore()
            }
            // A move kept that can't be read now: the profile doesn't start over it (its store may
            // be the one the move cleared); Get started reads it again.
            local && localMove.unreadable -> {
                opened?.let { this@AppViewModel.opened(it) }
                closeDriver()
                state = state.copy(phase = Phase.SignedOut, keptLocal = true, keptMove = KeptMove(localMove.broken, open = true))
            }
            // @feature:app.lost-key
            // The store is there and its key isn't: never an empty one under the same name.
            opened?.exceptionOrNull() is LostStoreException -> state = state.copy(phase = Phase.SignedOut, signInError = null)
            // A local profile while a move is kept (its own, added back with some left out):
            // only the key its store holds, never a new one (`startLocal`'s `kept`).
            opened != null -> started(kept, opened, keptOnly = local && localMove.pending != null)
            // Kept but not readable for now (the Keystore failed): it may be a local profile,
            // whose tasks are nowhere else, so no log-in or sign-up over it; Get started tries
            // it again (DeviceKeys.localProfile opens whatever is kept, never a new one over it).
            kept.unreadable -> state = state.copy(phase = Phase.SignedOut, signInError = "device", keptLocal = true)
            // No profile kept here: a move kept aside (or one that can't be read) is said, with
            // its Delete, and Get started goes back to it (or reads it again).
            else -> {
                state = state.copy(
                    phase = Phase.SignedOut,
                    localMoving = localMove.pending != null || localMove.unreadable,
                    keptMove = if (localMove.unreadable) KeptMove(localMove.broken, open = false) else null,
                )
                // @feature:account.app-handoff
                // An invitation its tasks left for (the app closed before its sign-up was done): it opens again.
                if (localMove.pending?.invite != null) viewModelScope.launch { openKeptInvite() }
            }
        }
        lost.look(start = state.phase == Phase.SignedOut && !state.signingIn)
    }

    // Last in the class: it runs beside the constructor on other threads, which use what's declared above.
    init {
        viewModelScope.launch { begin() }
    }

    companion object {
        /** How long after Take the tour another tap on it does nothing. */
        private const val TOUR_AGAIN_MS = 3_000L

        private const val TAG = "Ensydo"

        /** How long an open card has to save what's typed in it once its screen goes ([endSession]): a few frames. */
        private const val CARD_SAVES_MS = 150L

        /** The back stack in the saved state. */
        private const val NAV = "nav"

        /** The link held until signed in, in the saved state. */
        private const val LINK = "held-link"

        /** How long the start screen waits for its server's answer before it offers Log in alone ([askStartWays]). */
        const val START_WAYS_WAIT = 1_500L

        /** How often a link over a local profile looks whether its move's step is over ([idleProfile]). */
        private const val BUSY_POLL_MS = 100L

        /** How long a capture's result waits for the core after a new start (then it's kept, with Try again). */
        private const val START_WAIT = 60_000L

        /** The store's file, in `noBackupFilesDir`. */
        const val DB = "ensydo.db"

        /** How long the app's start waits for a store still closing before it opens all the same. */
        private const val CLOSING_WAIT_MS = 15_000L

        /** Delete everything of a local profile: its store, its kept [move], its keys and its attachments. Blocking, off the main thread. */
        internal fun deletedLocally(app: Application, keys: DeviceKeys, db: File, move: Boolean) {
            runCatching { keys.deleteLocal(db, move) }.onFailure { Log.w(TAG, "the local profile's files: ${it::class.simpleName}") }
            // Its index for search by meaning (sealed with the store's key); the model stays.
            runCatching { MeaningFiles.forget(db) }
            runCatching { MeaningFiles.signedOut(app) }
            // Its attachments, kept on this phone (sealed).
            runCatching { Transfers.localOf(app).deleteRecursively() }
            // What was typed for it, and what the widget kept, while its session was still here (signedOutHere may have run before).
            runCatching { QuickAdds.clear(app, all = true) }
            runCatching { GlanceBook.clear(app) }
            runCatching { TodayWidget.update(app) }
            runCatching { WatchLink.forgetLater(app) }
        }

        /** How long a quick add's end is waited for before it's left on disk to be sent again. */
        private const val QUICK_ADD_MS = 60_000L

        /**
         * At log-out, the account's plaintext copies left in the cache: the shared .ics files (a
         * task's title and notes), however recent. Blocking, off the main thread.
         */
        internal fun forgetFiles(app: Application) {
            runCatching { CardCalendar.sweep(CardCalendar.dirOf(app), Long.MAX_VALUE) }
        }

        /**
         * After a log-out, what the account left on this phone goes, and then the push app's
         * registration ([wake]: Wake.loggedOut), last: it may wait behind a wake sync's network
         * calls, and the process may die meanwhile. Blocking, off the main thread.
         */
        internal fun signedOutHere(app: Application, prefs: android.content.SharedPreferences, who: Session? = null, wake: (Application) -> Unit = { Wake.loggedOut(it) }) {
            runCatching { QuickAdds.clear(app, who) }
            runCatching { Notices.clear(app) }
            runCatching { QuickAddNotice.refresh(app) }
            runCatching { WatchLink.signedOut(app) }
            // The places of this account: the next one's start opens its own (the web's `forgetPlaces`).
            runCatching { prefs.edit().remove(LAST_SPACE).remove(INBOX).remove(LAST_VIEW).apply() }
            // And each tag's and filter's Completed choice, kept by the tag's name (the web's
            // `ensydo:view-done` in `PLACE_KEYS`).
            runCatching { PrefsSmartLookStore.forgetDones(app) }
            // And the folded sections and groups, a tag's by its name (`collapsed-sections` in `PLACE_KEYS`).
            runCatching { PrefsListStore.forgetFolded(app) }
            // And the tasks folded on this device: the account's task ids.
            runCatching { PrefsListStore.forgetFoldedSubtasks(app) }
            // And what was searched for (the web's `recentSearches` in `PLACE_KEYS`).
            runCatching { SearchStore.forget(app) }
            // That it synced: the next account's guide waits for its own first sync.
            runCatching { GetStartedViewModel.forgetSynced(app) }
            // The backup folder and its daily job were this account's: the next one picks its own
            // (the backups there stay).
            runCatching { BackupFolder.forget(app) }
            runCatching { BackupWork.cancel(app) }
            // The background sync was the account's: nothing to sync until the next one signs in.
            runCatching { SyncWork.cancel(app) }
            forgetFiles(app)
            // The account's index for search by meaning; the model (public) stays, as on the web.
            runCatching { MeaningFiles.forget(app.noBackupFilesDir.resolve(DB)) }
            runCatching { MeaningFiles.signedOut(app) }
            runCatching { wake(app) }
        }

        /**
         * [signedOutHere] for somebody whose store was set aside ([Aside.setAside]), once; the next start does it
         * if this one is killed first. What they typed outside the app isn't named and stays: it waits for them as their store does.
         */
        internal fun asideHere(app: Application, prefs: android.content.SharedPreferences, wake: (Application) -> Unit = { Wake.loggedOut(it) }) {
            if (!Aside.leftTraces(app)) return
            signedOutHere(app, prefs, wake = wake)
            Aside.tracesGone(app)
        }

        /** The screens' start: the time, the phone's zone, language and region, the account, the Inbox's name in its language. */
        fun screensStart(session: Session, at: Long, inboxName: String): JSONObject {
            val zone = ZoneId.systemDefault().id
            val locale = Locale.getDefault()
            return event("screens", "start").put("now", at).put("zone", zone).put("me", session.userId).put("inboxName", inboxName)
                .put("language", JSONObject().put("language", locale.language).put("dayFirst", dayFirst(locale)))
                // The region's; the settings' weekStart, when set, goes first in the core.
                .put("weekStartsOn", regionWeekStart(locale))
                .put("email", session.email)
                // For view-only links' addresses and title chips; none in a local profile.
                .put("server", session.server.ifEmpty { null })
        }

        /** "10/12" is 10 December: in every language but English, and in English where the region says so (the web's `reading`). */
        internal fun dayFirst(locale: Locale) = locale.language != "en" || (locale.country.isNotEmpty() && locale.country !in MONTH_FIRST)

        /** Where English's "10/12" is 12 October: the US and the Philippines. */
        private val MONTH_FIRST = setOf("US", "PH")
        private const val LAST_SPACE = ColdStart.LAST_SPACE
        private const val LAST_VIEW = ColdStart.LAST_VIEW

        /** Seconds before a reset link may be sent again (the web's LoginScreen). */
        private const val RESEND_S = 60
        private const val INBOX = ColdStart.INBOX

        /** A picked backup's copy and its unzipped entries (the transfers' directory: the core reads them there). */
        private const val RESTORE_ZIP = "restore-backup.zip"

        /** Prefs: backups take the attachments along (on unless turned off). */
        private const val BACKUP_FILES = "backupFiles"

        /** How long the daily backup waits for the app to be ready, or for whether a local profile's key is known. */
        private const val STATE_WAIT_MS = 30_000L
        private const val RESTORE_MANIFEST = "restore-backup.json"
        private const val RESTORE_RECORDS = "restore-records.msgpack"

        /** Failures of the second step after which the code may be typed again. */
        private val CODE_AGAIN = setOf("wrong_code", "unreachable")

        /** How often a device link asks whether the other device answered (the web's 2 s). */
        private const val LINK_POLL_MS = 2_000L

        /** What leaves the recovery key's step open to try again. */
        private val KEY_AGAIN = setOf("wrong_recovery_key", "malformed_recovery_key", "unreachable", "keys_changed")

        /** A sign-up's errors that leave the code step for the form (the web's LoginScreen); the rest stay. */
        private val SIGN_UP_BACK_TO_FORM = setOf("email_taken", "signup_disabled", "password_login_disabled")

        /** The language for the server's mails: one the web's messages have, else the server's default. */
        private fun locale(): Any = java.util.Locale.getDefault().language.takeIf { it == "en" || it == "de" } ?: JSONObject.NULL

        /** The login-device token per email (`device:<email>`), so the server skips its new-device email. */
        private const val DEVICE_PREFIX = "device:"

        /** Unlock failures that mean the session is gone (the server refused it), not that it failed for now. */
        private val SESSION_GONE = setOf("http_401", "unauthenticated", "unauthorized", "reauth_required")

        private const val PUSH_DELAY_MS = 800L

        /** The longest the start's housekeeping waits for the first screen (another page than a list may be open). */
        private const val FIRST_SCREEN_MS = 4_000L

        /** The longest a sync may take before the poll counts it as failed. */
        private const val SYNC_TIMEOUT_MS = 5 * 60_000L

        fun event(feature: String, name: String): JSONObject = JSONObject().put("feature", feature).put("event", name)

        fun now(): Long = clock()

        /** The time the core is told (the tests' own, days ahead). */
        @androidx.annotation.VisibleForTesting
        internal var clock: () -> Long = System::currentTimeMillis

        /** The core's batch `drop` of task [id] at [slot] of list [listId]; a step out of Pinned ([UNPINS]) only unpins it (`pin`), so its section stays. */
        fun dropEvent(id: String, listId: String, slot: DropSlot, at: Long): JSONObject {
            if (slot == UNPINS) return event("batch", "pin").put("now", at).put("ids", JSONArray().put(id))
            // The core's `Place`: "start", "end", or {"before": id}.
            val place: Any = slot.before?.let { JSONObject().put("before", it) } ?: if (slot.end) "end" else "start"
            return event("batch", "drop").put("now", at).put("id", id).put("listId", listId).put("part", slot.part).put("place", place)
                .apply { if (slot.with.isNotEmpty()) put("with", JSONArray(slot.with)) }
        }

        /** The core's event that restores list [id] from bin [from]: `archive` (archived: false) or `restore`. */
        fun restoreEvent(from: Route.Bin, id: String, at: Long): JSONObject = when (from) {
            Route.Archive -> event("lists", "archive").put("now", at).put("id", id).put("archived", false)
            Route.Trash -> event("lists", "restore").put("now", at).put("id", id)
        }

        /** The events a purge's toast [t] sends for those [ids] of it that go out (built on the core's thread): its tasks in one, each list in its own. */
        // @feature:history.trash
        fun purgeEvents(t: UndoToast, ids: Set<String>, at: Long): List<() -> JSONObject> {
            if (t.kind != "trashEmptied") return listOf({ purgeEvent(t.kind, t.restore, at) })
            val tasks = t.tasks intersect ids
            return listOfNotNull(tasks.takeIf { it.isNotEmpty() }?.let { { event("history", "purgeItems").put("now", at).put("ids", JSONArray(it)) } }) +
                t.lists.filter { it in ids }.map { { purgeEvent("listPurged", it, at) } }
        }

        /** What a purge's toast deletes or leaves. */
        fun purgedBy(t: UndoToast): List<String> = if (t.kind == "trashEmptied") t.tasks + t.lists else listOf(t.restore)

        /** What the Trash's Delete forever ([kind] `taskPurged`, `listPurged`) or Leave (`listLeft`) of [id] sends the core. */
        fun purgeEvent(kind: String, id: String, at: Long): JSONObject = when (kind) {
            "taskPurged" -> event("history", "purgeItems").put("now", at).put("ids", JSONArray().put(id))
            "listPurged" -> event("history", "purgeList").put("now", at).put("id", id)
            else -> event("sharing", "leave").put("now", at).put("list", id)
        }

        /** The event a toast's Undo sends: its call's `undo`, or for an attachment's Remove (`files`) its `restore`, for an edited picture's `putBack`. */
        fun undoEvent(t: UndoToast, now: Long): JSONObject =
            if (t.instead.isNotEmpty()) {
                AttachActions.putBackEvent(t.item, t.instead, t.attachment, now)
            } else if (t.call == "files") {
                AttachActions.restoreEvent(t.item, t.attachment, now)
            } else {
                event(t.call, "undo").put("now", now).put("undo", t.undo)
            }
    }
}

/** The comment drafts typed and not sent ([AppViewModel.commentDrafts]: "" is none). */
internal fun unsentComments(drafts: Map<String, String>) = drafts.values.count { it.isNotBlank() }

/**
 * What a local profile leaving its store refuses ([LocalMove.Host.moving], `sync.start`): every
 * write, which would be lost with the store (the driver ends each with a failure, so nothing waits
 * for it). The move's own account events, reads and what the screens draw still go.
 */
internal fun writesWhileMoving(event: JSONObject): Boolean {
    val name = event.optString("event")
    return when (val feature = event.optString("feature")) {
        // Only the move's own steps, and a backup written (it reads): no sign-out, no other key
        // (openBackup binds one), nothing restored into the store.
        "account" -> name !in MOVE_ACCOUNT
        "sync" -> name == "write" || name == "writeText"
        // (A request under way can still be stopped.)
        "ask" -> name != "stop"
        "screens" -> name in SCREEN_WRITES
        else -> feature in WRITE_FEATURES
    }
}

/** The account events a move sends while it holds the core ([writesWhileMoving]), and a backup written. */
private val MOVE_ACCOUNT = setOf("packLocal", "leaveLocal", "restoreLocal", "addLocal", "checkLocal", "writeBackup")

/**
 * The core's features whose events write records (the core's `Event`): every event of theirs is
 * refused while a profile leaves its store, as it would be lost with the store (or keep the store
 * from being cleared). Those that only read or draw go on: `list`, `screens` (but
 * [SCREEN_WRITES]), `sync` (but its `write`), `usage` (this device's choice, not the profile's
 * data), `access` (the server's, never a local profile's), `report` (a crash report, never in
 * local mode, writes nothing) and `plan` (the server's plan, never a local profile's; its banners
 * put off on this device). `feedback` keeps its reply key in the store: held too.
 */
internal val WRITE_FEATURES = setOf(
    "lists", "add", "batch", "complete", "reminder", "routine", "when", "calendar", "checklist", "settings",
    "comments", "history", "files", "sharing", "groups", "updates", "tips", "import", "viewLinks",
    "feedback", "guide", "ask",
)

/** The screens' events that write: a comment draft kept, a calendar added, the shown screens kept for the next start (they'd go back into the cleared store). */
private val SCREEN_WRITES = setOf("commentDraft", "tryCalendar", "keep")

/** The region's first day of the week as the web's `autoWeekStart`: 0 Sunday, else 1 Monday. */
internal fun regionWeekStart(locale: Locale): Int = if (WeekFields.of(locale).firstDayOfWeek == DayOfWeek.SUNDAY) 0 else 1

/**
 * The language the core's screens were started in (`screensStart`'s), and whether the app's
 * language now asks for them to start again: only once they've started, and only for another one
 * (a rotation restarts the activity in the same).
 */
internal class ScreensLanguage {
    @Volatile
    private var language: String? = null

    /** The screens started in [now]. */
    fun started(now: String) {
        language = now
    }

    /** Whether the app's language is now [now], not the screens': they start again in it. */
    @Synchronized
    fun changedTo(now: String): Boolean {
        val was = language ?: return false
        if (was == now) return false
        language = now
        return true
    }
}

/**
 * Writes an export's [text] to the file the picker made ([open]), on Dispatchers.IO; whether it
 * did. No text (the process died while the picker was up) or a write that failed: the file,
 * empty or partial, is deleted ([delete], its own failure ignored).
 */
internal fun saveExportFile(text: String?, open: () -> java.io.OutputStream?, delete: () -> Unit): Boolean {
    val saved = text != null && try {
        open()?.use { it.write(text.toByteArray(Charsets.UTF_8)) } != null
    } catch (e: Exception) {
        Log.w("Ensydo", "export: ${e::class.simpleName}")
        false
    }
    if (!saved) {
        try {
            delete()
        } catch (e: Exception) {
            Log.w("Ensydo", "export: not deleted, ${e::class.simpleName}")
        }
    }
    return saved
}

/**
 * Where a task is added from, as the core's add gets it (`AddedFrom`): the list on screen
 * ([space]), Today (the Inbox, starting today), Upcoming (the Inbox, from tomorrow), Someday (the
 * Inbox, put off), a tag's view (the Inbox, with the tag), else the Inbox.
 */
internal fun addedFromJson(route: Route, space: String?, section: String?, spot: CalendarSpot?, beside: Beside?, pinned: Boolean = false): JSONObject = when {
    // In a group of a view (+ dragged there): the core says what the group gives it.
    beside?.group != null -> JSONObject().put("from", "group").put("view", addedFromJson(route, space, null, null, null)).put("group", beside.group.json())
        .apply { if (beside.id != null) put("beside", JSONObject().put("id", beside.id).put("before", beside.before)) }
    // A day tapped on the calendar: the core picks the hour from the finger's minute.
    spot != null -> JSONObject().put("from", "calendar").put("date", spot.date).put("minute", spot.minute ?: JSONObject.NULL)
        .apply {
            if (spot.end != null) put("end", spot.end)
            if (spot.quarter) put("quarter", true)
        }
    space != null -> JSONObject().put("from", "list").put("id", space).apply {
        // A board's column: at its end; right above or below a task (+ dragged in, Shift+Enter's
        // next task), in its section (the core's `Place`; "" is no section); in its Pinned.
        if (section != null || beside != null || pinned) {
            val place = JSONObject().put("section", section?.ifEmpty { null } ?: JSONObject.NULL)
            if (beside != null) place.put("beside", JSONObject().put("id", beside.id).put("before", beside.before))
            if (pinned) place.put("pinned", true)
            put("place", place)
        }
    }
    route == Route.Today -> JSONObject().put("from", "today")
    route == Route.Upcoming -> JSONObject().put("from", "upcoming")
    route == Route.View(Route.ViewKind.Anytime) -> JSONObject().put("from", "anytime")
    // Someday: the Inbox, put off.
    route == Route.View(Route.ViewKind.Someday) -> JSONObject().put("from", "someday")
    // The Notes view: the Inbox, as a note (notes.view).
    route == Route.View(Route.ViewKind.Notes) -> JSONObject().put("from", "notes")
    // A tag's view: the Inbox, with the tag (the web's `withTag`).
    route is Route.Tag -> JSONObject().put("from", "tag").put("tag", route.name)
    route is Route.Area -> JSONObject().put("from", "area")
    else -> JSONObject().put("from", "other")
}

/**
 * The sync error of an unlock that failed for now: offline when the server couldn't be reached or
 * failed itself (5xx), as the web's engine, still locked then, fails its sync with LockedError;
 * else the core's code.
 */
internal fun unlockSyncError(note: AccountNote): String? {
    val failed = note as? AccountNote.Failed ?: return null
    return if (failed.code == "unreachable" || (failed.status ?: 0) >= 500) "offline" else failed.code
}
