package com.ensydo.nativeapp.ui

import androidx.compose.foundation.background
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.BoxScope
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.ColumnScope
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.verticalScroll
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.collectAsState
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.rotate
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.res.stringResource
import androidx.compose.ui.semantics.LiveRegionMode
import androidx.compose.ui.semantics.liveRegion
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.style.TextAlign
import androidx.compose.ui.unit.dp
import com.ensydo.nativeapp.AppViewModel
import com.ensydo.nativeapp.R
import com.ensydo.nativeapp.feedback.Crashes
import com.ensydo.nativeapp.feedback.ReportAsk
import com.ensydo.nativeapp.feedback.ReportState
import com.ensydo.nativeapp.screens.ScreenState
import com.ensydo.nativeapp.screens.settings.SettingsViewModel
import com.ensydo.nativeapp.ui.lucide.Check
import com.ensydo.nativeapp.ui.lucide.ChevronDown
import java.text.SimpleDateFormat
import java.util.Locale
import java.util.TimeZone
import kotlinx.coroutines.delay
import org.json.JSONObject

/** How long the thank-you shows before the sheet closes by itself (as Send feedback's). */
private const val THANKS_MS = 1800L

/**
 * The crash card ([CrashCardHost]) and "Send a report?" (feedback/CrashReport.kt, 8hkzzCvi): the
 * app crashed last time; with the synced Ask to send a report (or Always send crash reports) the
 * view model asks the core for the crash's report, and the card offers Send report, which opens
 * [AskedReportSheet]. Don't ask again turns the synced setting off. [server] is where it goes
 * (the session's server).
 */
// @feature:feedback.crash-report
@Composable
fun BoxScope.CrashReportHost(vm: AppViewModel, synced: SettingsViewModel, server: String?) {
    val crashed by Crashes.crash.collectAsState()
    val prefs = (synced.state.collectAsState().value as? ScreenState.Ready)?.model
    LaunchedEffect(crashed, prefs != null) {
        val crash = crashed ?: return@LaunchedEffect
        if (prefs != null) vm.crashed(crash, prefs.askReports, prefs.alwaysReports)
    }
    val ask by vm.report.collectAsState()
    var sheet by rememberSaveable { mutableStateOf(false) }
    CrashCardHost(
        Crashes.card.collectAsState().value,
        onGone = {
            Crashes.dismiss()
            if (!sheet) vm.reportAnswered()
        },
        // The sheet takes the card's place.
        onReport = ask?.takeIf { it.state == ReportState.Asking }?.let { { sheet = true; Crashes.dismiss() } },
    )
    val done = {
        sheet = false
        vm.reportAnswered()
    }
    AskedReportSheet(
        visible = sheet && ask != null,
        ask = ask,
        server = shownServer(server.orEmpty()),
        onSend = vm::sendReport,
        onClose = done,
        onNever = {
            synced.set("askReports", false)
            done()
        },
    )
}

/** A server as its name is read out: without `https://`. */
internal fun shownServer(server: String) = server.substringAfter("://").trimEnd('/')

/**
 * "Send a report?" (AskedReportBody.svelte, the phone's sheet): where it goes and that no task
 * details do, What's in it (the report itself, opened in place), then Send report, Not now and
 * Don't ask again (not where there's no such setting: [onNever] null). Sent: a thank-you that closes it; not sent: a line says why, Send stays.
 */
// @feature:feedback.crash-report
@Composable
fun AskedReportSheet(
    visible: Boolean,
    ask: ReportAsk?,
    server: String,
    onSend: () -> Unit,
    onClose: () -> Unit,
    onNever: (() -> Unit)?,
) {
    EnsydoSheet(visible = visible, onDismiss = onClose) {
        if (ask != null) AskedReportBody(ask, server, onSend, onClose, onNever)
    }
}

@Composable
internal fun ColumnScope.AskedReportBody(ask: ReportAsk, server: String, onSend: () -> Unit, onClose: () -> Unit, onNever: (() -> Unit)?, open: Boolean = false) {
    val c = LocalColors.current
    if (ask.state == ReportState.Sent) {
        LaunchedEffect(Unit) {
            delay(THANKS_MS)
            onClose()
        }
        Column(
            Modifier.fillMaxWidth().padding(horizontal = 24.dp, vertical = 40.dp).testTag("asked-report-sent").semantics { liveRegion = LiveRegionMode.Polite },
            horizontalAlignment = Alignment.CenterHorizontally,
            verticalArrangement = Arrangement.spacedBy(12.dp),
        ) {
            Ico(LucidePaths.Check, c.primary, 28.dp)
            Txt(stringResource(R.string.report_sent), Type.rowSemibold, c.foreground, align = TextAlign.Center)
        }
        return
    }
    var details by rememberSaveable { mutableStateOf(open) }
    SheetTitle(stringResource(R.string.report_title))
    Column(Modifier.weight(1f, fill = false).verticalScroll(rememberScrollState()).padding(bottom = 8.dp).testTag("asked-report")) {
        Txt(
            stringResource(R.string.report_text, server),
            Type.row,
            c.mutedForeground,
            Modifier.padding(horizontal = 20.dp, vertical = 4.dp),
            maxLines = Int.MAX_VALUE,
        )
        // What's in it: a quiet panel that opens in place.
        Column(
            Modifier.fillMaxWidth().padding(horizontal = 16.dp, vertical = 8.dp)
                .background(c.fillQuiet, RoundedCornerShape(EnsydoTokens.radius.control)),
        ) {
            Row(
                Modifier.fillMaxWidth().heightIn(min = 48.dp).tap { details = !details }.padding(horizontal = 14.dp).testTag("asked-report-see"),
                verticalAlignment = Alignment.CenterVertically,
            ) {
                Txt(stringResource(R.string.report_whats_in), Type.rowMedium, c.foreground, Modifier.weight(1f))
                Ico(LucidePaths.ChevronDown, c.mutedForeground, 18.dp, modifier = Modifier.rotate(if (details) 180f else 0f))
            }
            if (details) {
                Column(Modifier.padding(start = 14.dp, end = 14.dp, bottom = 14.dp).testTag("asked-report-rows"), verticalArrangement = Arrangement.spacedBy(6.dp)) {
                    for ((field, text) in reportRows(ask.report)) {
                        Row(horizontalArrangement = Arrangement.spacedBy(16.dp)) {
                            Txt(fieldLabel(field), Type.meta, c.mutedForeground, Modifier.weight(0.3f))
                            Txt(text, Type.meta, c.foreground, Modifier.weight(0.7f), maxLines = if (field == "stack") 8 else 4)
                        }
                    }
                    if (onNever != null) Txt(stringResource(R.string.report_always_switch), Type.meta, c.mutedForeground, Modifier.padding(top = 4.dp), maxLines = 4)
                }
            }
        }
        if (ask.state == ReportState.Failed) {
            Txt(stringResource(R.string.server_failed), Type.meta, c.destructive, Modifier.padding(horizontal = 20.dp, vertical = 4.dp).testTag("asked-report-problem"), maxLines = 4)
        }
        PrimaryButton(stringResource(R.string.report_send), "asked-report-send", enabled = ask.state != ReportState.Sending, onClick = onSend)
        SecondaryButton(stringResource(R.string.report_not_now), "asked-report-not-now", onClick = onClose)
        if (onNever != null) TextAction(stringResource(R.string.report_never), "asked-report-never", Modifier.align(Alignment.CenterHorizontally), onClick = onNever)
    }
}

@Composable
private fun fieldLabel(field: String): String = when (field) {
    "message" -> stringResource(R.string.report_field_message)
    "where" -> stringResource(R.string.report_field_where)
    "screen" -> stringResource(R.string.report_field_screen)
    "version" -> stringResource(R.string.report_field_version)
    "at" -> stringResource(R.string.report_field_at)
    "uptime" -> stringResource(R.string.report_field_uptime)
    else -> stringResource(R.string.report_field_stack)
}

/** What's in the report, row by row (asked-report.ts `reportRows`): the fields as they're sent. */
internal fun reportRows(report: JSONObject): List<Pair<String, String>> {
    val iso = SimpleDateFormat("yyyy-MM-dd'T'HH:mm:ss.SSS'Z'", Locale.ROOT).apply { timeZone = TimeZone.getTimeZone("UTC") }
    val stack = report.optJSONArray("stack")?.let { a -> List(a.length()) { a.getString(it) } }.orEmpty()
    return listOf(
        "message" to report.optString("message").ifEmpty { "-" },
        "where" to "${report.optString("source")} · ${report.optString("where")}",
        "screen" to report.optString("screen"),
        "version" to "${report.optString("version")} · ${report.optString("platform")}",
        "at" to iso.format(report.optLong("at")),
        "uptime" to "${Math.round(report.optLong("uptime") / 1000.0)} s",
        "stack" to stack.joinToString("\n").ifEmpty { "-" },
    )
}
