package com.ensydo.nativeapp.movein

import android.app.Application
import android.net.Uri
import android.util.Log
import androidx.compose.foundation.background
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.safeDrawingPadding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.widthIn
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.verticalScroll
import androidx.compose.material3.AlertDialog
import androidx.compose.material3.CircularProgressIndicator
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.res.pluralStringResource
import androidx.compose.ui.res.stringResource
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.heading
import androidx.compose.ui.semantics.paneTitle
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.semantics.testTagsAsResourceId
import androidx.compose.ui.text.input.ImeAction
import androidx.compose.ui.text.input.KeyboardType
import androidx.compose.ui.text.style.TextAlign
import androidx.compose.ui.tooling.preview.Preview
import androidx.compose.ui.unit.dp
import androidx.lifecycle.AndroidViewModel
import androidx.lifecycle.viewModelScope
import com.ensydo.nativeapp.BuildConfig
import com.ensydo.nativeapp.R
import com.ensydo.nativeapp.RecoveryKey
import com.ensydo.nativeapp.backup.PickedFile
import com.ensydo.nativeapp.core.Http
import com.ensydo.nativeapp.core.MoveGate
import com.ensydo.nativeapp.core.rust
import com.ensydo.nativeapp.feedback.ReportAsk
import com.ensydo.nativeapp.feedback.ReportState
import com.ensydo.nativeapp.ui.DEFAULT_SERVER
import com.ensydo.nativeapp.ui.DialogText
import com.ensydo.nativeapp.ui.EnsydoTheme
import com.ensydo.nativeapp.ui.EnsydoTokens
import com.ensydo.nativeapp.ui.LocalColors
import com.ensydo.nativeapp.ui.OutlinedButton
import com.ensydo.nativeapp.ui.SheetField
import com.ensydo.nativeapp.ui.TextButton
import com.ensydo.nativeapp.ui.Txt
import com.ensydo.nativeapp.ui.Type
import com.ensydo.nativeapp.ui.account.NewRecoveryKeyState
import com.ensydo.nativeapp.ui.announced
import java.io.IOException
import kotlin.concurrent.thread
import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.Job
import kotlinx.coroutines.NonCancellable
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.update
import kotlinx.coroutines.launch
import kotlinx.coroutines.runBlocking
import kotlinx.coroutines.sync.withLock
import kotlinx.coroutines.withContext
import org.json.JSONObject
import uniffi.ensydo_core_uniffi.moveReport
import uniffi.ensydo_core_uniffi.reportWent

/** The start after the update from the Capacitor app, while its data moves ([Mover]); a rotation keeps it. */
class MoveInViewModel(app: Application) : AndroidViewModel(app) {
    private val _ended = MutableStateFlow<Moved?>(null)

    /** How the last try ended; null while one runs. */
    val ended: StateFlow<Moved?> = _ended
    private var job: Job? = null

    /** What opened a profile most of whose tasks don't open, or that then didn't move: asked for once, not again for [moveTheRest] or [saveCopy]. Gone with the next try. */
    private var opened: String? = null

    /** Tries that failed: from the second on they may go on without. */
    private var failures = 0

    fun tryAgain() = attempt(null, false)

    /** With the recovery key or passphrase asked for. */
    fun unlock(typed: String) = attempt(typed, false)

    /** What opens comes along, and the rest stays behind: they know. */
    fun moveTheRest() = attempt(opened, true)

    private fun attempt(typed: String?, anyway: Boolean) {
        if (job?.isActive == true) return
        opened = null
        _copying.value = null
        _report.value = null
        _ended.value = null
        job = viewModelScope.launch {
            val ended = Mover(getApplication()).run(typed, anyway)
            if (ended is Moved.Locked && ended.rest.some || ended is Moved.Failed) opened = typed
            if (ended is Moved.Failed) failures++
            _ended.value = if (ended is Moved.Failed) ended.copy(lasting = failures > 1) else ended
        }
    }

    /** The app starts, to log in there; [then] once that's on the disk. */
    fun logIn(rest: Moved.Rest, then: () -> Unit) = write(then) { waitForLogin(rest) }

    /** The app starts without what [rest] says. */
    fun goOnWithout(rest: Moved.Rest, then: () -> Unit) = write(then) { goOnWithout(rest) }

    private fun write(then: () -> Unit, act: suspend Mover.() -> Unit) {
        if (job?.isActive == true) return
        job = viewModelScope.launch {
            val written = try {
                Mover(getApplication()).act()
                true
            } catch (e: IOException) {
                false
            }
            // Only a full disk keeps a marker away.
            if (written) then() else _ended.value = Moved.NoSpace
        }
    }

    private val _copying = MutableStateFlow<Copying?>(null)

    /** Saving a copy of what doesn't move; null when nobody asked. */
    val copying: StateFlow<Copying?> = _copying

    @Volatile
    private var save: OldSave? = null

    /** [save]'s recovery key was made for it. */
    private var newKey = false

    private val _report = MutableStateFlow<ReportAsk?>(null)

    /** "Send a report?" about how the move ended, shown before it goes; null when nobody asked. */
    // @feature:feedback.crash-report
    val report: StateFlow<ReportAsk?> = _report

    /** Where it goes: their account's server, or ours when there's none or it couldn't be read. */
    @Volatile
    var reportServer = DEFAULT_SERVER
        private set

    private var sending: Job? = null

    /** What's sent: the core's words, with [report] in them. */
    private var body = ""

    // After every field it uses: it runs at once.
    init {
        tryAgain()
    }

    /** The tasks of a profile on this phone only as a backup file. */
    fun saveCopy() = copies(Copying.Reading) {
        val app = getApplication<Application>()
        val made = Mover(app).copy(opened)
        if (made == null) {
            // It moved after all (another window's try): the app opens.
            // (With how much stayed behind: that's still to be said.)
            withContext(Dispatchers.IO) { if (MoveGate.settled(app)) Moved.Done(MoveGate.unreadable(app), MoveGate.joined(app)) else null }?.let { _ended.value = it }
            return@copies Copying.Failed
        }
        save = made
        val key = withContext(Dispatchers.IO) { if (made.keyKnown()) null else RecoveryKey(made.newKey()) }
        newKey = key != null
        if (key == null) Copying.Ask else Copying.Key(NewRecoveryKeyState(key = key))
    }

    /** The new recovery key, typed again. */
    fun keyTyped(typed: String) {
        val shown = (_copying.value as? Copying.Key)?.state ?: return
        val made = save ?: return
        copies(Copying.Key(shown.copy(busy = true, error = null))) {
            val wrong = withContext(Dispatchers.IO) { made.saveKey(typed) }
            if (wrong == null) Copying.Ask else Copying.Key(shown.copy(error = wrong))
        }
    }

    /** The picker opens now. */
    fun asked() {
        _copying.value = Copying.Picking
    }

    fun noPicker() = copies(Copying.Writing) { Copying.Failed }

    /** Where to save it; null when they went back. */
    fun picked(uri: Uri?) {
        if (uri == null) return cancelCopy()
        val app = getApplication<Application>()
        val made = save
        if (made == null) {
            // The app was ended while they picked, and the copy went with it.
            viewModelScope.launch(Dispatchers.IO) { PickedFile.dropIfEmpty(app, uri) }
            return
        }
        copies(Copying.Writing) {
            try {
                Copying.Saved(Mover(app).write(made, uri), newKey)
            } catch (e: Exception) {
                withContext(NonCancellable + Dispatchers.IO) { PickedFile.dropIfEmpty(app, uri) }
                throw e
            }
        }
    }

    fun cancelCopy() {
        val reading = job
        if (_copying.value == Copying.Reading && reading?.isActive == true) {
            reading.cancel()
            _copying.value = Copying.Stopping
            job = viewModelScope.launch {
                reading.join()
                val made = save
                save = null
                withContext(NonCancellable + Dispatchers.IO) { made?.close() }
                _copying.value = null
            }
            return
        }
        if (_copying.value is Copying.Busy) copies(null) { null }
    }

    /** Shows [during] while [act] runs, then what it gives; the copy goes unless that needs it still. */
    private fun copies(during: Copying?, act: suspend () -> Copying?) {
        if (job?.isActive == true) return
        _copying.value = during
        job = viewModelScope.launch {
            val next = try {
                act()
            } catch (e: CancellationException) {
                throw e
            } catch (e: Full) {
                Copying.NoSpace
            } catch (e: Exception) {
                Log.w("EnsydoMove", "no copy: ${e::class.simpleName}")
                Copying.Failed
            }
            if (next !is Copying.Busy) {
                val made = save
                save = null
                withContext(NonCancellable + Dispatchers.IO) { made?.close() }
            }
            _copying.value = next
        }
    }

    override fun onCleared() {
        val last = job
        // What's being written ends first.
        thread(name = "copy-close") {
            runBlocking { last?.join() }
            save?.close()
        }
    }

    /** The page's Send report: shows what's in it. */
    fun report() {
        val ended = _ended.value ?: return
        if (_report.value != null) return
        viewModelScope.launch {
            val app = getApplication<Application>()
            val built = withContext(Dispatchers.IO) {
                val trace = MoveTrace.of(app, ended)
                reportServer = trace.optString("server").ifEmpty { DEFAULT_SERVER }
                val built = rust { moveReport(trace.toString(), BuildConfig.VERSION_NAME) }
                built to JSONObject(built).getJSONArray("reports").getJSONObject(0)
            }
            // Trying again meanwhile: that's over.
            if (_ended.value != ended) return@launch
            body = built.first
            _report.value = ReportAsk(built.second)
        }
    }

    /** The sheet's Send report: without any session. Offline it says so, and can be sent again. */
    fun sendReport() {
        val state = _report.value?.state
        if (state != ReportState.Asking && state != ReportState.Failed) return
        _report.update { it?.copy(state = ReportState.Sending) }
        sending = viewModelScope.launch {
            val went = withContext(Dispatchers.IO) {
                val status = try {
                    post(reportServer, body)
                } catch (e: IOException) {
                    null
                }
                rust { reportWent(status?.toUShort()) }
            }
            _report.update { it?.copy(state = if (went) ReportState.Sent else ReportState.Failed) }
        }
    }

    /** Sent, or Not now. When it couldn't be sent, the app may still ask once the move went well. */
    fun reportAnswered() {
        val state = _report.value?.state ?: return
        // Its answer isn't about the next one.
        sending?.cancel()
        _report.value = null
        if (state == ReportState.Failed) return
        // Between two tries, never while one notes how it ended.
        viewModelScope.launch(Dispatchers.IO) { Mover.one.withLock { MoveTrace.asked(getApplication()) } }
    }

    /** They know what was left behind: [then] the app starts. */
    fun goOn(then: () -> Unit) {
        // A page without Send report asked nothing: a try that failed before is the app's card's to ask about.
        val asked = (_ended.value as? Moved.Done)?.whole != true
        viewModelScope.launch {
            withContext(Dispatchers.IO) {
                MoveGate.hear(getApplication())
                if (asked) MoveTrace.drop(getApplication())
            }
            then()
        }
    }
}

/** What the move's page asks for. */
class MoveInActions(
    val onContinue: () -> Unit = {},
    val onLogIn: (Moved.Rest) -> Unit = {},
    val onUnlock: (String) -> Unit = {},
    val onMoveRest: () -> Unit = {},
    val onWithout: (Moved.Rest) -> Unit = {},
    val onTryAgain: () -> Unit = {},
    val onSaveCopy: () -> Unit = {},
    val onCopyKey: (String) -> Unit = {},
    val onCopyCancel: () -> Unit = {},
    val onReport: () -> Unit = {},
)

/** Sends [body] to [server], with no session; the answer's status. Throws IOException when none came. */
private fun post(server: String, body: String): Int =
    Http(server).send("POST", "/problem-reports", listOf("content-type" to "application/json"), body.toByteArray(), session = false).status

/**
 * In the whole app's place until the data is here, in the look of Start syncing's move
 * (`LocalMovingScreen`): what's happening, or why not and the way on. [progress] is from 0 to 1;
 * [ended] null while it moves. A move that left something behind says so, with Continue.
 * [copying]: a copy being saved of what doesn't move.
 */
// @feature:app.move-in
@Composable
fun MoveInScreen(ended: Moved?, progress: () -> Float, on: MoveInActions, copying: Copying? = null) {
    val c = LocalColors.current
    val title = stringResource(titleOf(ended, copying))
    Box(
        Modifier
            .fillMaxSize()
            .background(c.background)
            .safeDrawingPadding()
            .semantics {
                // TalkBack says it as the page comes and each time it changes; the text under it is there to read.
                paneTitle = title
                // Beside the app's root, which sets it for everything else: the emulator's checks find it by its tags.
                testTagsAsResourceId = true
            }
            .testTag("move-in"),
        contentAlignment = Alignment.Center,
    ) {
        Column(
            Modifier.widthIn(max = 420.dp).fillMaxWidth().verticalScroll(rememberScrollState()).padding(16.dp),
            horizontalAlignment = Alignment.CenterHorizontally,
        ) {
            when {
                ended is Moved.Failed && copying is Copying.Busy -> CopyRuns(copying, progress, on)
                ended is Moved.Locked -> Locked(ended, title, on)
                ended is Moved.Done && ended.toSay -> {
                    val left = if (ended.unreadable > 0) counted(R.plurals.move_in_left_text, ended.unreadable) else null
                    val both = if (ended.joined) stringResource(R.string.move_in_both_text) else null
                    Says(title, listOfNotNull(both, left).joinToString("\n\n"))
                    Second(R.string.action_continue, "move-in-continue", on.onContinue)
                    if (!ended.whole) Report(on)
                }
                // Done looks as it did a moment ago: the app takes its place at once.
                ended == null || ended is Moved.Done -> {
                    Says(title, stringResource(R.string.move_in_text))
                    CircularProgressIndicator(progress, Modifier.size(28.dp).semantics { contentDescription = title }.testTag("move-in-progress"), color = c.primary, trackColor = c.border, strokeWidth = 3.dp)
                }
                else -> {
                    val space = ended == Moved.NoSpace
                    if (!space && copying is Copying.Saved) CopySaved(copying) else Says(
                        title,
                        stringResource(if (space) R.string.move_in_space_text else R.string.move_in_failed_text),
                    )
                    Second(R.string.action_try_again, "move-in-retry", on.onTryAgain)
                    if (ended is Moved.Failed && ended.lasting) {
                        // Nobody but this phone has them: a file is the way out.
                        if (ended.rest.local && copying !is Copying.Saved) {
                            Spacer(Modifier.height(8.dp))
                            Second(R.string.move_in_copy, "move-in-copy", on.onSaveCopy)
                            if (copying != null) {
                                Txt(
                                    stringResource(if (copying == Copying.NoSpace) R.string.move_in_copy_space else R.string.move_in_copy_failed),
                                    Type.xs,
                                    c.destructive,
                                    Modifier.fillMaxWidth().padding(vertical = 4.dp).announced().testTag("move-in-copy-failed"),
                                    maxLines = Int.MAX_VALUE,
                                    align = TextAlign.Center,
                                )
                            }
                        }
                    }
                    Report(on)
                    if (ended is Moved.Failed && ended.lasting) Without(ended.rest, on)
                }
            }
        }
    }
}

/** What the page says first. */
private fun titleOf(ended: Moved?, copying: Copying?): Int = when (ended) {
    is Moved.Locked -> when (ended.way) {
        Moved.Way.SignIn -> R.string.move_in_login_title
        Moved.Way.RecoveryKey -> R.string.move_in_recovery_title
        Moved.Way.Passphrase -> R.string.move_in_passphrase_title
        Moved.Way.None -> if (ended.rest.apart) R.string.move_in_apart_title else R.string.move_in_locked_title
    }
    is Moved.Done -> when {
        ended.unreadable > 0 -> R.string.move_in_left_title
        ended.joined -> R.string.move_in_both_title
        else -> R.string.move_in_title
    }
    null -> R.string.move_in_title
    Moved.NoSpace -> R.string.move_in_space_title
    else -> when (copying) {
        is Copying.Busy -> R.string.move_in_copy_title
        is Copying.Saved -> R.string.move_in_copy_done_title
        else -> R.string.move_in_failed_title
    }
}

@Composable
internal fun Says(title: String, text: String) {
    val c = LocalColors.current
    Txt(title, Type.title, c.foreground, Modifier.fillMaxWidth().semantics { heading() }.testTag("move-in-title"), maxLines = Int.MAX_VALUE, align = TextAlign.Center)
    Spacer(Modifier.height(8.dp))
    Txt(text, Type.body, c.mutedForeground, Modifier.fillMaxWidth(), maxLines = Int.MAX_VALUE, align = TextAlign.Center)
    Spacer(Modifier.height(48.dp))
}

@Composable
private fun Second(text: Int, tag: String, onClick: () -> Unit) =
    OutlinedButton(onClick, Modifier.testTag(tag)) { Text(stringResource(text)) }

/** Only the person can go on: what's needed of them, and (but where a log-in brings everything) going on without. */
@Composable
private fun Locked(ended: Moved.Locked, title: String, on: MoveInActions) {
    val rest = ended.rest
    when (ended.way) {
        Moved.Way.SignIn -> {
            Says(title, stringResource(R.string.move_in_login_text))
            Second(R.string.action_login, "move-in-login") { on.onLogIn(rest) }
            Report(on)
            return
        }
        Moved.Way.RecoveryKey, Moved.Way.Passphrase -> {
            val passphrase = ended.way == Moved.Way.Passphrase
            Says(
                title,
                stringResource(if (passphrase) R.string.move_in_passphrase_text else R.string.move_in_recovery_text),
            )
            // Not kept in the activity's saved state: that goes to the disk.
            var typed by remember { mutableStateOf("") }
            val unlock = {
                val secret = typed
                typed = ""
                if (secret.isNotBlank()) on.onUnlock(secret)
            }
            val wrong = if (ended.wrong) stringResource(if (passphrase) R.string.move_in_passphrase_wrong else R.string.pass_wrong_recovery_key) else null
            SheetField(
                stringResource(if (passphrase) R.string.move_in_passphrase_label else R.string.recovery_key),
                typed,
                { typed = it },
                "move-in-key",
                keyboard = KeyboardType.Password,
                ime = ImeAction.Done,
                secret = true,
                onDone = unlock,
                inset = 0.dp,
                autoCorrect = false,
                error = wrong,
            )
            if (wrong != null) {
                Txt(
                    wrong,
                    Type.xs,
                    LocalColors.current.destructive,
                    Modifier.fillMaxWidth().padding(vertical = 4.dp).announced().testTag("move-in-wrong"),
                    maxLines = Int.MAX_VALUE,
                )
            }
            Spacer(Modifier.height(8.dp))
            OutlinedButton(unlock, Modifier.testTag("move-in-unlock"), enabled = typed.isNotBlank()) { Text(stringResource(R.string.move_in_unlock)) }
        }
        Moved.Way.None -> {
            Says(title, if (rest.apart) stringResource(R.string.move_in_apart_text) else counted(R.plurals.move_in_locked_text, rest.entries))
            if (rest.some) Second(R.string.move_in_rest, "move-in-rest", on.onMoveRest)
        }
    }
    Report(on)
    Without(rest, on)
}

/** So that we learn of it: after everything that helps them. */
// @feature:feedback.crash-report
@Composable
private fun Report(on: MoveInActions) {
    Spacer(Modifier.height(8.dp))
    TextButton(on.onReport, Modifier.testTag("move-in-report")) { Text(stringResource(R.string.report_send), color = LocalColors.current.mutedForeground) }
}

/** Going on without what stays behind: the quieter way, and asked once more. */
@Composable
private fun Without(rest: Moved.Rest, on: MoveInActions) {
    val c = LocalColors.current
    var asked by remember { mutableStateOf(false) }
    Spacer(Modifier.height(8.dp))
    TextButton({ asked = true }, Modifier.testTag("move-in-without")) { Text(stringResource(R.string.move_in_without), color = c.mutedForeground) }
    if (asked) WithoutAlert(rest, { asked = false; on.onWithout(rest) }) { asked = false }
}

/** Asked once more, with what it means: nothing brings back what no server has. */
@Composable
private fun WithoutAlert(rest: Moved.Rest, onWithout: () -> Unit, onCancel: () -> Unit) {
    val c = LocalColors.current
    AlertDialog(
        onDismissRequest = onCancel,
        modifier = Modifier.semantics { testTagsAsResourceId = true }.testTag("move-in-without-dialog"),
        shape = RoundedCornerShape(EnsydoTokens.radius.card),
        containerColor = c.popover,
        titleContentColor = c.foreground,
        textContentColor = c.mutedForeground,
        title = { Text(stringResource(R.string.move_in_without_title)) },
        text = {
            DialogText(
                if (rest.entries == 0L) {
                    stringResource(if (rest.local) R.string.move_in_without_all_local else R.string.move_in_without_all_account)
                } else {
                    counted(if (rest.local) R.plurals.move_in_without_local else R.plurals.move_in_without_account, rest.entries)
                },
            )
        },
        dismissButton = {
            TextButton(onCancel, Modifier.testTag("move-in-without-cancel")) { Text(stringResource(R.string.action_cancel), color = c.foreground) }
        },
        confirmButton = {
            TextButton(onWithout, Modifier.testTag("move-in-without-confirm")) { Text(stringResource(R.string.action_continue), color = c.destructive) }
        },
    )
}

@Composable
internal fun counted(text: Int, entries: Long): String {
    val n = entries.coerceIn(1, Int.MAX_VALUE.toLong()).toInt()
    return pluralStringResource(text, n, n)
}

@Preview(widthDp = 412, heightDp = 400)
@Composable
private fun MovingPreview() = EnsydoTheme { MoveInScreen(null, { 0.4f }, MoveInActions()) }

@Preview(widthDp = 412, heightDp = 400)
@Composable
private fun NoSpacePreview() = EnsydoTheme { MoveInScreen(Moved.NoSpace, { 0f }, MoveInActions()) }
