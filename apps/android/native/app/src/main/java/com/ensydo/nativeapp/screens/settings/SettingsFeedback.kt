package com.ensydo.nativeapp.screens.settings

import com.ensydo.nativeapp.ui.atLarge
import androidx.compose.foundation.background
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.ColumnScope
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.text.BasicTextField
import androidx.compose.foundation.text.KeyboardOptions
import androidx.compose.foundation.verticalScroll
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.saveable.listSaver
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.runtime.saveable.rememberSaveableStateHolder
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.graphics.SolidColor
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.res.stringResource
import androidx.compose.ui.semantics.LiveRegionMode
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.liveRegion
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.semantics.stateDescription
import androidx.compose.ui.text.input.ImeAction
import androidx.compose.ui.text.input.KeyboardCapitalization
import androidx.compose.ui.text.input.KeyboardType
import androidx.compose.ui.text.style.TextAlign
import androidx.compose.ui.unit.Dp
import androidx.compose.ui.unit.dp
import com.ensydo.nativeapp.R
import com.ensydo.nativeapp.core.Session
import com.ensydo.nativeapp.feedback.FeedbackDevice
import com.ensydo.nativeapp.feedback.FeedbackDraft
import com.ensydo.nativeapp.feedback.FeedbackSend
import com.ensydo.nativeapp.feedback.FeedbackShot
import com.ensydo.nativeapp.feedback.feedbackEmailOk
import com.ensydo.nativeapp.feedback.feedbackLocale
import com.ensydo.nativeapp.feedback.sameServer
import com.ensydo.nativeapp.ui.DEFAULT_SERVER
import com.ensydo.nativeapp.ui.EnsydoSheet
import com.ensydo.nativeapp.ui.EnsydoTokens
import com.ensydo.nativeapp.ui.Group
import com.ensydo.nativeapp.ui.Ico
import com.ensydo.nativeapp.ui.LocalColors
import com.ensydo.nativeapp.ui.LucidePaths
import com.ensydo.nativeapp.ui.PrimaryButton
import com.ensydo.nativeapp.ui.QuietAction
import com.ensydo.nativeapp.ui.SheetField
import com.ensydo.nativeapp.ui.SheetTitle
import com.ensydo.nativeapp.ui.SwitchRow
import com.ensydo.nativeapp.ui.TextAction
import com.ensydo.nativeapp.ui.Txt
import com.ensydo.nativeapp.ui.Type
import com.ensydo.nativeapp.ui.announced
import com.ensydo.nativeapp.ui.lucide.Check
import com.ensydo.nativeapp.ui.lucide.Mail
import com.ensydo.nativeapp.ui.lucide.MessageSquareText
import com.ensydo.nativeapp.ui.lucide.ShieldCheck
import com.ensydo.nativeapp.ui.tabLeaves
import kotlinx.coroutines.delay

/** The web's `FEEDBACK_TEXT_MAX`. */
internal const val TEXT_MAX = 8000

/** How long the thank-you shows before the sheet closes by itself (the web's 1800 ms). */
private const val THANKS_MS = 1800L

/** Settings › Feedback (YourFeedbackPage.svelte): Send feedback's card, then the threads (SettingsFeedbackThreads.kt). */
internal val feedbackPage: SettingsPage = { a ->
    item(key = "feedback", contentType = "group") { a.feedback?.invoke() }
}

/**
 * Settings › Feedback's card (the web's `help-feedback`): what it's for and Write, which opens
 * Send feedback's sheet ([FeedbackForm]). [state] is the form's, [accountEmail] the account's
 * address when signed in on the server feedback goes to (replies reach it), [local] a local
 * profile's (no account), [home] the server the app is signed in to.
 */
// @feature:feedback.send
@Composable
fun FeedbackSection(onWrite: () -> Unit) {
    val c = LocalColors.current
    Group(null, modifier = Modifier.padding(bottom = 24.dp)) {
        Row(
            Modifier.fillMaxWidth().heightIn(min = 56.dp).padding(horizontal = 16.dp, vertical = 10.dp).testTag("help-feedback"),
            verticalAlignment = Alignment.CenterVertically,
            horizontalArrangement = Arrangement.spacedBy(12.dp),
        ) {
            Column(Modifier.weight(1f), verticalArrangement = Arrangement.spacedBy(2.dp)) {
                Txt(stringResource(R.string.feedback_send), Type.rowSemibold, c.foreground, maxLines = atLarge())
                Txt(stringResource(R.string.feedback_card_desc), Type.meta, c.mutedForeground, maxLines = Int.MAX_VALUE)
            }
            QuietAction(stringResource(R.string.feedback_card_go), "help-feedback-write") { onWrite() }
        }
    }
}

/** Whether Send feedback's sheet is open, and its form's [round]: a fresh one each time it opens (the web's `round`). */
class FeedbackDoor(open: Boolean = false, round: Int = 0) {
    var open by mutableStateOf(open)
        internal set
    var round by mutableStateOf(round)
        private set

    fun open(state: FeedbackSend, onReset: () -> Unit) {
        // One still on its way, or that didn't go, is there again with its text.
        if (state == FeedbackSend.Idle || state == FeedbackSend.Sent || state == FeedbackSend.Kept) {
            onReset()
            round++
        }
        open = true
    }

    /** Signed out: the next account's sheet isn't this one's, nor its text. */
    fun signedOut(onReset: () -> Unit) {
        if (!open && round == 0) return
        open = false
        round++
        onReset()
    }
}

@Composable
internal fun rememberFeedbackDoor(): FeedbackDoor =
    rememberSaveable(saver = listSaver(save = { listOf(it.open, it.round) }, restore = { FeedbackDoor(it[0] as Boolean, it[1] as Int) })) { FeedbackDoor() }

/** Send feedback's sheet over the current view, opened by Settings' card and the account menu. */
// @feature:feedback.send
@Composable
internal fun FeedbackSheet(
    door: FeedbackDoor,
    state: FeedbackSend,
    accountEmail: String?,
    local: Boolean,
    home: String,
    words: () -> Set<String>,
    onSend: (FeedbackDraft) -> Unit,
    onReset: () -> Unit,
) {
    val forms = rememberSaveableStateHolder()
    // Closed unsent it's a fresh one next time, so its screenshot goes now.
    EnsydoSheet(visible = door.open, onDismiss = { door.open = false; if (state == FeedbackSend.Idle) onReset() }) {
        forms.SaveableStateProvider(door.round) {
            FeedbackForm(state, accountEmail, local, home, words, onSend, onClose = { door.open = false })
        }
    }
}

/**
 * Send feedback's sheet (FeedbackForm.svelte): the text, a screenshot ([FeedbackScreenshot]), Include device
 * info (on; what it holds one tap away), where it goes, how we reply or an address for it, Send.
 * Sent: a thank-you that closes the sheet by itself; offline, that it's saved and sends later.
 * Refused: the text stays, and a line says why.
 */
// @feature:feedback.send
@Composable
internal fun ColumnScope.FeedbackForm(
    state: FeedbackSend,
    accountEmail: String?,
    local: Boolean,
    home: String,
    words: () -> Set<String>,
    onSend: (FeedbackDraft) -> Unit,
    onClose: () -> Unit,
) {
    val c = LocalColors.current
    if (state == FeedbackSend.Sent || state == FeedbackSend.Kept) {
        LaunchedEffect(Unit) {
            delay(THANKS_MS)
            onClose()
        }
        Column(
            Modifier.fillMaxWidth().padding(horizontal = 24.dp, vertical = 40.dp).testTag("feedback-sent").semantics { liveRegion = LiveRegionMode.Polite },
            horizontalAlignment = Alignment.CenterHorizontally,
            verticalArrangement = Arrangement.spacedBy(12.dp),
        ) {
            Ico(LucidePaths.Check, c.primary, 28.dp)
            val kept = state == FeedbackSend.Kept
            Txt(stringResource(if (kept) R.string.feedback_saved else R.string.feedback_thanks), Type.rowSemibold, c.foreground, align = TextAlign.Center, maxLines = 3)
            Txt(stringResource(if (kept) R.string.feedback_saved_where else R.string.feedback_thanks_where), Type.meta, c.mutedForeground, align = TextAlign.Center, maxLines = 4)
        }
        return
    }
    val context = LocalContext.current
    val locale = remember(context) { feedbackLocale(context) }
    val shown = remember(locale) { FeedbackDevice.of(locale) }
    var text by rememberSaveable { mutableStateOf("") }
    var info by rememberSaveable { mutableStateOf(true) }
    var details by rememberSaveable { mutableStateOf(false) }
    var email by rememberSaveable { mutableStateOf("") }
    var shot by rememberSaveable(stateSaver = FeedbackShot.Saver) { mutableStateOf(null) }
    var making by remember { mutableStateOf(false) }
    val busy = state == FeedbackSend.Sending
    val emailOk = accountEmail != null || feedbackEmailOk(email)
    val shownState = stringResource(if (details) R.string.detail_actions_expanded else R.string.detail_actions_collapsed)
    SheetTitle(stringResource(R.string.feedback_send))
    Column(Modifier.weight(1f, fill = false).verticalScroll(rememberScrollState()).padding(bottom = 8.dp)) {
        FeedbackText(text, { text = it.take(TEXT_MAX) }, stringResource(R.string.feedback_placeholder), "feedback-text", 112.dp)
        FeedbackScreenshot(shot, words, enabled = !busy, onBusy = { making = it }) { shot = it }
        SwitchRow(stringResource(R.string.feedback_device), info, "feedback-device") { info = it }
        TextAction(
            stringResource(R.string.feedback_see_sent),
            "feedback-see-sent",
            Modifier.padding(horizontal = 4.dp).semantics { stateDescription = shownState },
            style = Type.meta,
        ) { details = !details }
        if (details) Details(if (info) shown else null, if (local) null else home.substringAfter("://").trimEnd('/'), shot != null)
        Column(Modifier.padding(horizontal = 20.dp, vertical = 8.dp), verticalArrangement = Arrangement.spacedBy(8.dp)) {
            IconLine(LucidePaths.ShieldCheck, stringResource(if (local) R.string.feedback_goes_to_local else R.string.feedback_goes_to), "feedback-where")
            if (accountEmail != null) IconLine(LucidePaths.Mail, stringResource(R.string.feedback_reply_email, maskEmail(accountEmail)), "feedback-reply-line")
            else IconLine(LucidePaths.MessageSquareText, stringResource(R.string.feedback_reply_app), "feedback-reply-line")
        }
        if (accountEmail == null) {
            SheetField(
                null,
                email,
                { email = it },
                "feedback-email",
                keyboard = KeyboardType.Email,
                ime = ImeAction.Done,
                placeholder = stringResource(R.string.feedback_email_placeholder),
                description = stringResource(R.string.feedback_email_placeholder),
            )
        }
        val problem = when (state) {
            FeedbackSend.Refused -> stringResource(R.string.feedback_refused)
            FeedbackSend.Later -> stringResource(R.string.server_failed)
            else -> null
        }
        if (problem != null) {
            Txt(problem, Type.meta, c.destructive, Modifier.padding(horizontal = 20.dp, vertical = 4.dp).announced().testTag("feedback-problem"), maxLines = 4)
        }
        PrimaryButton(
            stringResource(R.string.feedback_send_go),
            "feedback-send",
            enabled = !busy && !making && text.isNotBlank() && emailOk,
        ) {
            onSend(FeedbackDraft(text.trim(), locale, if (info) shown else null, email.trim().takeIf { accountEmail == null && it.isNotEmpty() }, shot))
        }
    }
}

/** The address our replies reach: the account's, only when signed in where feedback goes. */
internal fun feedbackEmail(session: Session?): String? =
    session?.takeUnless { it.local }?.takeIf { sameServer(it.server, DEFAULT_SERVER) }?.email?.ifBlank { null }

/** The account's email as the sheet shows it: its first letter, then dots (the web's `maskEmail`). */
internal fun maskEmail(email: String): String {
    val name = email.substringBefore('@', "")
    val domain = email.substringAfter('@', "")
    return if (name.isNotEmpty() && domain.isNotEmpty()) "${name[0]}•••@$domain" else email
}

/** The feedback's text: several lines, the app's quiet field. */
@Composable
internal fun FeedbackText(value: String, onChange: (String) -> Unit, hint: String, tag: String, min: Dp, max: Dp = Dp.Unspecified) {
    val c = LocalColors.current
    BasicTextField(
        value = value,
        onValueChange = onChange,
        textStyle = Type.input.copy(color = c.foreground),
        cursorBrush = SolidColor(c.primary),
        keyboardOptions = KeyboardOptions(capitalization = KeyboardCapitalization.Sentences, imeAction = ImeAction.Default),
        modifier = Modifier.fillMaxWidth().padding(horizontal = 16.dp, vertical = 5.dp).heightIn(min = min, max = max).tabLeaves().testTag(tag).semantics { contentDescription = hint },
        decorationBox = { field ->
            Box(
                Modifier.fillMaxWidth().heightIn(min = min)
                    .background(c.fillQuiet, RoundedCornerShape(EnsydoTokens.radius.control))
                    .padding(horizontal = 12.dp, vertical = 11.dp),
            ) {
                if (value.isEmpty()) Txt(hint, Type.input, c.mutedForeground, maxLines = 3)
                field()
            }
        },
    )
}

/** A line with its icon at the start (where it goes, how we reply). */
@Composable
private fun IconLine(icon: List<String>, text: String, tag: String) {
    val c = LocalColors.current
    Row(horizontalArrangement = Arrangement.spacedBy(10.dp)) {
        Ico(icon, c.mutedForeground, 16.dp, modifier = Modifier.padding(top = 2.dp))
        Txt(text, Type.meta, c.mutedForeground, Modifier.testTag(tag), maxLines = Int.MAX_VALUE)
    }
}

/** "See what's sent": the device info as it goes ([device] null: it's off; [synced] the server's host, null in local mode), whether a [shot] goes, and what never goes. */
@Composable
private fun Details(device: FeedbackDevice?, synced: String?, shot: Boolean) {
    val c = LocalColors.current
    Column(
        Modifier.fillMaxWidth().padding(horizontal = 16.dp, vertical = 4.dp)
            .background(c.fillQuiet, RoundedCornerShape(EnsydoTokens.radius.control))
            .padding(horizontal = 12.dp, vertical = 10.dp)
            .testTag("feedback-details"),
        verticalArrangement = Arrangement.spacedBy(4.dp),
    ) {
        if (device != null) {
            Field(stringResource(R.string.feedback_info_version), device.version)
            Field(stringResource(R.string.feedback_info_platform), device.platform)
            device.device?.let { Field(stringResource(R.string.feedback_info_device), it) }
            Field(stringResource(R.string.feedback_info_language), device.language)
            Field(
                stringResource(R.string.feedback_info_mode),
                if (synced == null) stringResource(R.string.feedback_mode_local) else stringResource(R.string.feedback_mode_synced, synced),
            )
            Field(stringResource(R.string.feedback_info_errors), stringResource(R.string.feedback_info_no_errors))
        } else {
            Txt(stringResource(if (shot) R.string.feedback_only_message_shot else R.string.feedback_only_message), Type.meta, c.mutedForeground, maxLines = 3)
        }
        // A picked picture isn't greyed out as one the app took is: it may show tasks.
        Txt(stringResource(if (shot) R.string.feedback_never_sent_shot else R.string.feedback_never_sent), Type.meta, c.mutedForeground, Modifier.padding(top = 4.dp), maxLines = 4)
    }
}

@Composable
private fun Field(label: String, value: String) {
    val c = LocalColors.current
    Row(horizontalArrangement = Arrangement.spacedBy(12.dp)) {
        Txt(label, Type.meta, c.mutedForeground, Modifier.weight(0.4f))
        Txt(value, Type.meta, c.foreground, Modifier.weight(0.6f), maxLines = 3)
    }
}
