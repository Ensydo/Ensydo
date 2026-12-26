package com.ensydo.nativeapp.ui.account

import androidx.annotation.StringRes
import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.ColumnScope
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.verticalScroll
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.res.stringResource
import androidx.compose.ui.semantics.heading
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.style.TextAlign
import androidx.compose.ui.text.style.TextDecoration
import androidx.compose.ui.unit.dp
import com.ensydo.nativeapp.R
import com.ensydo.nativeapp.ui.EnsydoSheet
import com.ensydo.nativeapp.ui.Group
import com.ensydo.nativeapp.ui.Ico
import com.ensydo.nativeapp.ui.LinkRow
import com.ensydo.nativeapp.ui.LocalColors
import com.ensydo.nativeapp.ui.LucidePaths
import com.ensydo.nativeapp.ui.TextAction
import com.ensydo.nativeapp.ui.Txt
import com.ensydo.nativeapp.ui.Type
import com.ensydo.nativeapp.ui.atLarge
import com.ensydo.nativeapp.ui.openInBrowser
import com.ensydo.nativeapp.ui.lucide.Lock
import com.ensydo.nativeapp.ui.lucide.Server
import com.ensydo.nativeapp.ui.tap
import com.ensydo.nativeapp.ui.tokens.FontWeights
import com.ensydo.nativeapp.ui.tokens.Radii

// The privacy note (the web's PrivacyNote.svelte, PrivacyDialog.svelte, auth/EncryptedNote.svelte):
// what's end-to-end encrypted and what the server still sees. What the server says about itself
// ([InstanceInfo]: who runs it, its diagnostics) fills it in where it was asked (Settings); without
// it (signing in or up, or a server that couldn't say) the note stays general, as the web's does.

private const val LINES = Int.MAX_VALUE

/** Under Create account (EncryptedNote): what the server can't see, and Privacy, which opens the note. */
// @feature:account.privacy-note
@Composable
internal fun ColumnScope.EncryptedNote(onPrivacy: () -> Unit) {
    val c = LocalColors.current
    Row(
        Modifier.align(Alignment.CenterHorizontally).padding(start = 20.dp, end = 20.dp, top = 4.dp).testTag("privacy-short"),
        horizontalArrangement = Arrangement.spacedBy(4.dp),
    ) {
        Ico(LucidePaths.Lock, c.mutedForeground, 14.dp, modifier = Modifier.padding(top = 1.dp))
        Txt(stringResource(R.string.privacy_short), Type.xs, c.mutedForeground, maxLines = 3, align = TextAlign.Center)
    }
    TextAction(
        stringResource(R.string.privacy),
        "privacy-open",
        Modifier.align(Alignment.CenterHorizontally),
        style = Type.xs.copy(textDecoration = TextDecoration.Underline),
        onClick = onPrivacy,
    )
}

/** The privacy note in a sheet of its own, over the screen it was opened from (PrivacyDialog). */
// @feature:account.privacy-note
@Composable
internal fun PrivacySheet(visible: Boolean, info: InstanceInfo?, onDismiss: () -> Unit) {
    // @feature:views.sheet-drag
    EnsydoSheet(visible = visible, onDismiss = onDismiss, half = true) {
        Column(
            Modifier.fillMaxWidth().verticalScroll(rememberScrollState()).padding(start = 16.dp, end = 16.dp, top = 4.dp, bottom = 16.dp).testTag("privacy-dialog"),
            verticalArrangement = Arrangement.spacedBy(16.dp),
        ) {
            Txt(stringResource(R.string.privacy_title), Type.sheetTitle, LocalColors.current.foreground, Modifier.semantics { heading() }, maxLines = atLarge())
            PrivacyNote(info)
        }
    }
}

/**
 * Settings' privacy group (Settings › Privacy's links): how Ensydo protects the data (the website's
 * page) and this server's notice, which opens the note and asks the server about itself ([onOpened]).
 * [titled]: under the Privacy heading (a local profile's page is Privacy itself: none).
 */
// @feature:account.privacy-note
@Composable
internal fun PrivacyGroup(info: InstanceInfo?, onOpened: () -> Unit, modifier: Modifier = Modifier, titled: Boolean = true) {
    val context = LocalContext.current
    var open by rememberSaveable { mutableStateOf(false) }
    Group(if (titled) stringResource(R.string.privacy) else null, modifier = modifier) {
        LinkRow(stringResource(R.string.privacy_how), ENCRYPTION_PAGE.removePrefix("https://").removeSuffix("/"), "privacy-encryption") {
            openInBrowser(context, ENCRYPTION_PAGE)
        }
        LinkRow(stringResource(R.string.privacy_server_notice), stringResource(R.string.privacy_server_notice_desc), "privacy-server", out = false) {
            open = true
            onOpened()
        }
    }
    PrivacySheet(open, info, onDismiss = { open = false })
}

/** The website's page on how the data is protected (the web's `${SITE}docs/encryption/`). */
private const val ENCRYPTION_PAGE = "https://ensydo.com/docs/encryption/"

/** The note itself (PrivacyNote.svelte), one column. */
// @feature:account.privacy-note
@Composable
internal fun PrivacyNote(info: InstanceInfo?, modifier: Modifier = Modifier) {
    val c = LocalColors.current
    val context = LocalContext.current
    Column(modifier.fillMaxWidth().testTag("privacy-note"), verticalArrangement = Arrangement.spacedBy(24.dp)) {
        Column(verticalArrangement = Arrangement.spacedBy(4.dp)) {
            Txt(stringResource(R.string.privacy_intro), Type.body, c.foreground, maxLines = LINES)
            val name = info?.operatorName
            val email = info?.operatorEmail
            if (name != null || email != null) {
                Column(Modifier.testTag("privacy-operator"), verticalArrangement = Arrangement.spacedBy(2.dp)) {
                    if (name != null) Txt(stringResource(R.string.privacy_operator, name), Type.body, c.foreground, maxLines = LINES)
                    if (email != null) {
                        Row(horizontalArrangement = Arrangement.spacedBy(4.dp)) {
                            Txt(stringResource(R.string.privacy_contact), Type.body, c.foreground)
                            Txt(
                                email,
                                Type.body.copy(textDecoration = TextDecoration.Underline),
                                c.foreground,
                                Modifier.tap(onClick = { openInBrowser(context, "mailto:$email") }).testTag("privacy-operator-email"),
                                maxLines = atLarge(),
                            )
                        }
                    }
                }
            } else {
                Txt(stringResource(R.string.privacy_operator_unknown), Type.body, c.mutedForeground, maxLines = LINES)
            }
        }
        Column(verticalArrangement = Arrangement.spacedBy(16.dp)) {
            NoteCard(
                LucidePaths.Lock,
                c.success,
                R.string.privacy_e2ee_title,
                R.string.privacy_e2ee_lead,
                listOf(
                    R.string.privacy_e2ee_items,
                    R.string.privacy_e2ee_dates,
                    R.string.privacy_e2ee_tags,
                    R.string.privacy_e2ee_people,
                    R.string.privacy_e2ee_lists,
                    R.string.privacy_e2ee_files,
                    R.string.privacy_e2ee_habits,
                    R.string.privacy_e2ee_settings,
                    R.string.privacy_e2ee_profile,
                ),
                R.string.privacy_e2ee_lost,
                "privacy-e2ee",
            )
            NoteCard(
                LucidePaths.Server,
                c.warning,
                R.string.privacy_sees_title,
                R.string.privacy_sees_lead,
                listOf(
                    R.string.privacy_sees_account,
                    R.string.privacy_sees_sharing,
                    R.string.privacy_sees_activity,
                    R.string.privacy_sees_file_text,
                    R.string.privacy_sees_reminders,
                ),
                R.string.privacy_sees_code,
                "privacy-sees",
            )
        }
        Column(verticalArrangement = Arrangement.spacedBy(16.dp)) {
            Section(R.string.privacy_account_title, R.string.privacy_account_text)
            Section(R.string.privacy_lists_title, R.string.privacy_lists_text)
            // Diagnostics as this server collects them (the web's `info?.telemetry`).
            val diag = when {
                info?.telemetry == "none" -> listOf(R.string.privacy_diag_none)
                info?.telemetry == "on" -> listOf(R.string.privacy_diag_on, R.string.privacy_diag_what, R.string.privacy_diag_errors)
                else -> listOf(R.string.privacy_diag_off, R.string.privacy_diag_what, R.string.privacy_diag_errors)
            } + if (info?.usageStats == true) listOf(R.string.privacy_diag_usage) else emptyList()
            Section(R.string.privacy_diag_title, *diag.toIntArray(), tag = "privacy-telemetry")
            Section(R.string.privacy_push_title, R.string.privacy_push_web, if (info?.fcm ?: true) R.string.privacy_push_android_fcm else R.string.privacy_push_android)
            if (info?.email ?: true) Section(R.string.privacy_email_title, R.string.privacy_email_text)
            Section(R.string.privacy_calendar_title, R.string.privacy_calendar_text)
            Section(R.string.privacy_import_title, R.string.privacy_import_text)
            Section(R.string.privacy_link_titles_title, R.string.privacy_link_titles_text)
            Section(R.string.privacy_device_title, R.string.privacy_device_text)
            Section(R.string.privacy_extension_title, R.string.privacy_extension_text)
            Section(R.string.privacy_backup_title, R.string.privacy_backup_text)
            Section(R.string.privacy_delete_title, R.string.privacy_delete_text)
        }
    }
}

/** One of the two cards: what only you can read, what the server sees. */
@Composable
private fun NoteCard(
    icon: List<String>,
    tint: Color,
    @StringRes title: Int,
    @StringRes lead: Int,
    lines: List<Int>,
    @StringRes end: Int,
    tag: String,
) {
    val c = LocalColors.current
    val shape = RoundedCornerShape(Radii.radiusPage)
    Column(
        Modifier.fillMaxWidth().background(c.item, shape).padding(16.dp).testTag(tag),
        verticalArrangement = Arrangement.spacedBy(8.dp),
    ) {
        Row(verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(8.dp)) {
            Ico(icon, tint, 16.dp)
            Txt(stringResource(title), Type.body.copy(fontWeight = FontWeights.fontSemibold), c.foreground, Modifier.semantics { heading() }, maxLines = atLarge())
        }
        Txt(stringResource(lead), Type.body, c.mutedForeground, maxLines = LINES)
        Column(verticalArrangement = Arrangement.spacedBy(4.dp)) {
            lines.forEach { line ->
                Row(horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                    Txt("•", Type.body, c.foreground)
                    Txt(stringResource(line), Type.body, c.foreground, maxLines = LINES)
                }
            }
        }
        Txt(stringResource(end), Type.body, c.mutedForeground, Modifier.padding(top = 4.dp), maxLines = LINES)
    }
}

/** A section below the cards: its title and paragraphs. */
@Composable
private fun Section(@StringRes title: Int, @StringRes vararg paragraphs: Int, tag: String? = null) {
    val c = LocalColors.current
    Column(if (tag != null) Modifier.testTag(tag) else Modifier, verticalArrangement = Arrangement.spacedBy(4.dp)) {
        Txt(stringResource(title), Type.body.copy(fontWeight = FontWeights.fontSemibold), c.foreground, Modifier.semantics { heading() }, maxLines = atLarge())
        paragraphs.forEach { Txt(stringResource(it), Type.body, c.foreground, maxLines = LINES) }
    }
}
