package com.ensydo.nativeapp.screens.settings

import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.ColumnScope
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.lazy.LazyListScope
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material3.AlertDialog
import androidx.compose.material3.ButtonDefaults
import androidx.compose.material3.OutlinedButton
import androidx.compose.material3.Text
import androidx.compose.material3.TextButton
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.ExperimentalComposeUiApi
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.LocalConfiguration
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.res.stringResource
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.semantics.testTagsAsResourceId
import androidx.compose.ui.unit.dp
import com.ensydo.nativeapp.R
import com.ensydo.nativeapp.regionWeekStart
import com.ensydo.nativeapp.ui.EnsydoTokens
import com.ensydo.nativeapp.ui.Group
import com.ensydo.nativeapp.ui.LanguageChoice
import com.ensydo.nativeapp.ui.LocalColors
import com.ensydo.nativeapp.ui.Rule
import com.ensydo.nativeapp.ui.Txt
import com.ensydo.nativeapp.ui.Type
import com.ensydo.nativeapp.ui.tokens.ControlsTouch
import java.util.Locale

/** Settings › Language & region. */
internal val generalPage: SettingsPage = { a -> general(a.language, a.onLanguage, a.synced, a.onSync) }

/**
 * Settings › Language & region (GeneralPage.svelte), one group: the app's language on this device
 * ([language] `null`: no choice, before Android 13, the app speaks the system's), then the synced
 * time format, date format and week start once the core has published them ([synced]); its note
 * says what Automatic follows.
 */
internal fun LazyListScope.general(
    language: LanguageChoice?,
    onLanguage: (LanguageChoice) -> Unit,
    synced: SettingsModel?,
    onSync: (String, Any) -> Unit,
) {
    if (language == null && synced == null) return
    item(key = "general", contentType = "group") {
        Group(
            null,
            modifier = Modifier.padding(bottom = 24.dp),
            note = if (synced != null) stringResource(R.string.settings_formats_note) else null,
        ) {
            if (language != null) {
                // @feature:settings.language
                SelectRow(
                    stringResource(R.string.settings_language),
                    LanguageChoice.entries,
                    language,
                    "settings-language",
                    label = { languageLabel(it) },
                    key = { it.key },
                ) { onLanguage(it) }
            }
            if (synced != null) {
                if (language != null) Rule()
                Formats(synced, onSync)
            }
        }
    }
}

/** The date format's choices: the web's, each shown as a date in its order (GeneralPage.svelte). */
private val DATE_FORMATS = listOf("auto" to null, "dmy" to "15.10.2026", "mdy" to "10/15/2026", "ymd" to "2026-10-15")

/**
 * The time format, date format and week start (synced: `timeFormat`, `dateFormat`, `weekStart`),
 * in the web's order and with its choices; Automatic says in brackets what it means here.
 */
@Composable
private fun ColumnScope.Formats(synced: SettingsModel, onSync: (String, Any) -> Unit) {
    val context = LocalContext.current
    val locale = LocalConfiguration.current.locales[0] ?: Locale.getDefault()
    val phone24 = remember(context, locale) { android.text.format.DateFormat.is24HourFormat(context) }
    val sunday = remember(locale) { regionWeekStart(locale) == 0 }
    val auto = stringResource(R.string.format_auto)
    // @feature:settings.formats
    SelectRow(
        stringResource(R.string.settings_time_format),
        listOf("auto", "24", "12"),
        synced.timeFormat,
        "settings-time-format",
        label = {
            when (it) {
                "24" -> stringResource(R.string.time_24h)
                "12" -> stringResource(R.string.time_12h)
                else -> "$auto (${stringResource(if (phone24) R.string.time_24h else R.string.time_12h)})"
            }
        },
    ) { onSync("timeFormat", it) }
    Rule()
    // @feature:settings.formats
    SelectRow(
        stringResource(R.string.settings_date_format),
        DATE_FORMATS.map { it.first },
        synced.dateFormat,
        "settings-date-format",
        label = { k -> DATE_FORMATS.firstOrNull { it.first == k }?.second ?: auto },
    ) { onSync("dateFormat", it) }
    Rule()
    // @feature:settings.formats
    SelectRow(
        stringResource(R.string.settings_week_start),
        listOf("auto", "mon", "sun"),
        synced.weekStart,
        "settings-week-start",
        label = {
            when (it) {
                "mon" -> stringResource(R.string.week_monday)
                "sun" -> stringResource(R.string.week_sunday)
                else -> "$auto (${stringResource(if (sunday) R.string.week_sunday else R.string.week_monday)})"
            }
        },
    ) { onSync("weekStart", it) }
}

/** Settings › Your data. */
internal val dataPage: SettingsPage = { a -> data(a.onDeleteLocal) }

/**
 * Settings › Your data (DataPage.svelte): Delete everything, one row whose button asks first (stock
 * M3 dialog), then deletes this device's tasks, lists and settings and signs out ([onDelete]: the
 * core's sign-out, which syncs first, asks again with the count when changes haven't reached the
 * server, and clears the store).
 * Backup and export aren't in this app yet.
 */
@OptIn(ExperimentalComposeUiApi::class)
internal fun LazyListScope.data(onDelete: () -> Unit) {
    item(key = "local-delete", contentType = "group") {
        val c = LocalColors.current
        var asking by rememberSaveable { mutableStateOf(false) }
        Group(
            stringResource(R.string.local_delete_group),
            modifier = Modifier.padding(bottom = 24.dp).testTag("settings-local-delete"),
            note = stringResource(R.string.local_delete_group_desc),
        ) {
            // The web's outline button (DataPage.svelte) at the row's end, as Help's Reset tips.
            Row(
                Modifier.fillMaxWidth().heightIn(min = ControlsTouch.control).padding(horizontal = 16.dp, vertical = 6.dp),
                verticalAlignment = Alignment.CenterVertically,
                horizontalArrangement = Arrangement.spacedBy(12.dp),
            ) {
                Txt(stringResource(R.string.local_delete_row), Type.row, c.foreground, Modifier.weight(1f), maxLines = 2)
                // @feature:settings.local-delete
                OutlinedButton(
                    onClick = { asking = true },
                    modifier = Modifier.testTag("settings-local-delete-button"),
                    colors = ButtonDefaults.outlinedButtonColors(contentColor = c.destructive),
                ) { Txt(stringResource(R.string.local_delete_go), Type.rowMedium, c.destructive) }
            }
        }
        if (asking) {
            AlertDialog(
                onDismissRequest = { asking = false },
                // Its buttons by tag in the emulator's tests, as LogoutDialog's.
                modifier = Modifier.semantics { testTagsAsResourceId = true }.testTag("settings-local-delete-dialog"),
                shape = RoundedCornerShape(EnsydoTokens.radius.card),
                containerColor = c.popover,
                titleContentColor = c.foreground,
                textContentColor = c.mutedForeground,
                title = { Text(stringResource(R.string.local_delete_title)) },
                text = { Text(stringResource(R.string.local_delete_text)) },
                dismissButton = {
                    TextButton(onClick = { asking = false }, modifier = Modifier.testTag("settings-local-delete-cancel")) {
                        Text(stringResource(R.string.action_cancel), color = c.foreground)
                    }
                },
                confirmButton = {
                    TextButton(
                        onClick = {
                            asking = false
                            onDelete()
                        },
                        modifier = Modifier.testTag("settings-local-delete-confirm"),
                    ) {
                        Text(stringResource(R.string.local_delete_action), color = c.destructive)
                    }
                },
            )
        }
    }
}
