package com.ensydo.nativeapp.screens.settings

import androidx.activity.compose.rememberLauncherForActivityResult
import androidx.activity.result.contract.ActivityResultContracts
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.padding
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.collectAsState
import androidx.compose.runtime.getValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.res.pluralStringResource
import androidx.compose.ui.res.stringResource
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.unit.dp
import com.ensydo.nativeapp.R
import com.ensydo.nativeapp.ui.Group
import com.ensydo.nativeapp.ui.LocalColors
import com.ensydo.nativeapp.ui.PrimaryButton
import com.ensydo.nativeapp.ui.SecondaryButton
import com.ensydo.nativeapp.ui.Txt
import com.ensydo.nativeapp.ui.Type

private const val TAG = "import-keep"

/** Google Keep's page: the system's picker (several zips at once, as Google splits a big export), then [KeepImportSection]. */
@Composable
fun KeepImportPage(keep: KeepImporter, run: ImportRun, onOpenList: (String) -> Unit) {
    val context = LocalContext.current
    val words = KeepWords(stringResource(R.string.import_keep_list), stringResource(R.string.import_keep_archive), stringResource(R.string.import_keep_picture))
    val pick = rememberLauncherForActivityResult(ActivityResultContracts.OpenMultipleDocuments()) { uris ->
        if (uris.isNotEmpty()) keep.open(words, KeepTakeout.picked(context.contentResolver, uris, context.cacheDir))
    }
    val state by keep.state.collectAsState()
    val running by run.running.collectAsState()
    val ended by run.ended.collectAsState()
    val cutOff by run.cutOff.collectAsState()
    LaunchedEffect(run) { run.lookForCutOff() }
    KeepImportSection(
        state,
        running,
        ended?.takeIf { it.source == ImportRun.KEEP },
        onPick = { pick.launch(arrayOf("application/zip", "application/x-zip-compressed", "application/json", "application/octet-stream")) },
        onImport = keep::import,
        onOpenList = onOpenList,
        cutOff = cutOff,
    )
}

/**
 * Google Keep (KeepImport.svelte): the Takeout's row with its button; what couldn't be read; how
 * the last import ended or how far this one is; what was found, with Bring them in; and what stays
 * out, with why. What stays out is still there once the notes are in, with Open the list. Only the
 * next step's button is the main one. [cutOff]: the last import didn't finish, said until a file is picked.
 */
// @feature:import.google-keep
@Composable
fun KeepImportSection(state: KeepState, running: ImportRunning?, ended: ImportEnded?, onPick: () -> Unit, onImport: () -> Unit, onOpenList: (String) -> Unit, cutOff: Boolean = false) {
    val c = LocalColors.current
    val busy = running != null || state.reading
    Column(Modifier.testTag("$TAG-page"), verticalArrangement = Arrangement.spacedBy(16.dp)) {
        val unfinished = cutOff && !busy && ended == null && state.found == null
        Group("Google Keep", note = if (unfinished) stringResource(R.string.import_keep_cut_off) else null, modifier = Modifier.testTag(TAG)) {
            Column(Modifier.fillMaxWidth().padding(horizontal = 16.dp, vertical = 10.dp), verticalArrangement = Arrangement.spacedBy(12.dp)) {
                Column(verticalArrangement = Arrangement.spacedBy(2.dp)) {
                    Txt(stringResource(R.string.import_file), Type.rowMedium, c.foreground)
                    Txt(stringResource(R.string.import_keep_desc), Type.meta, c.mutedForeground, maxLines = Int.MAX_VALUE)
                }
                val choose = stringResource(R.string.import_google_choose)
                val go = stringResource(if (state.reading) R.string.import_todoist_reading else R.string.import_file_go)
                val wide = Modifier.fillMaxWidth().semantics { contentDescription = choose }
                val quiet = if (ended != null) ended.error == null else (state.found?.count ?: 0) > 0
                if (quiet) SecondaryButton(go, "$TAG-file", enabled = !busy, modifier = wide, onClick = onPick) else PrimaryButton(go, "$TAG-file", enabled = !busy, modifier = wide, onClick = onPick)
            }
        }
        state.not.distinct().forEach { Said(stringResource(R.string.import_keep_not, it), true, "$TAG-error") }
        state.failed?.let { Said(stringResource(R.string.import_failed, it), true, "$TAG-error") }
        ended?.let { e ->
            if (e.error != null) Said(stringResource(R.string.import_failed, e.error), true, "$TAG-error") else {
                Said(outcome(e), false, "$TAG-done")
                e.list?.let { list -> PrimaryButton(stringResource(R.string.import_keep_open), "$TAG-open", modifier = Modifier.padding(horizontal = 16.dp).fillMaxWidth()) { onOpenList(list) } }
            }
        }
        if (running?.source == ImportRun.KEEP) ImportProgressBar(running, "$TAG-progress")
        val found = state.found ?: return@Column
        if (found.count > 0 && !state.sent) {
            Group(null, note = stringResource(R.string.import_keep_adds), modifier = Modifier.testTag("$TAG-preview")) {
                Column(Modifier.fillMaxWidth().padding(horizontal = 16.dp, vertical = 10.dp), verticalArrangement = Arrangement.spacedBy(12.dp)) {
                    Txt(pluralStringResource(R.plurals.import_keep_found, found.count, found.count), Type.rowMedium, c.foreground, maxLines = 3)
                    PrimaryButton(stringResource(R.string.import_keep_go), "$TAG-start", enabled = !busy, modifier = Modifier.fillMaxWidth(), onClick = onImport)
                }
                listOf(
                    R.string.import_keep_notes to found.notes,
                    R.string.import_keep_checklists to found.checklists,
                    R.string.import_keep_archived to found.archived,
                    R.string.import_keep_labels to found.labels,
                    R.string.import_keep_pictures to found.pictures,
                    R.string.import_keep_files to found.files,
                ).forEach { (label, n) -> if (n > 0) CountRow(stringResource(label), null, n) }
            }
        }
        if (found.left.isNotEmpty()) {
            Group(stringResource(R.string.import_keep_left), modifier = Modifier.testTag("$TAG-left")) {
                found.left.forEach { l ->
                    // The first few by name, and that there are more.
                    val names = l.names.joinToString() + if (l.names.isNotEmpty() && l.count > l.names.size) ", …" else ""
                    whyLeft(l.why)?.let { CountRow(stringResource(it), names.ifEmpty { null }, l.count) }
                }
            }
        }
    }
}

/** A row that says how many: read as one by the screen reader. */
@Composable
private fun CountRow(label: String, names: String?, n: Int) {
    val c = LocalColors.current
    Row(
        Modifier.fillMaxWidth().padding(horizontal = 16.dp, vertical = 10.dp).semantics(mergeDescendants = true) {},
        verticalAlignment = Alignment.CenterVertically,
        horizontalArrangement = Arrangement.spacedBy(12.dp),
    ) {
        Column(Modifier.weight(1f), verticalArrangement = Arrangement.spacedBy(2.dp)) {
            Txt(label, Type.row, c.foreground, maxLines = Int.MAX_VALUE)
            if (names != null) Txt(names, Type.meta, c.mutedForeground, maxLines = 3)
        }
        Txt("$n", Type.count, c.mutedForeground)
    }
}

/** How an import ended, a sentence each: the notes, those here already, their pictures. */
@Composable
private fun outcome(e: ImportEnded): String = listOfNotNull(
    pluralStringResource(R.plurals.import_keep_done, e.tasks, e.tasks),
    e.already.takeIf { it > 0 }?.let { pluralStringResource(R.plurals.import_keep_already, it, it) },
    e.coming.takeIf { it > 0 }?.let { pluralStringResource(R.plurals.import_keep_files_coming, it, it) },
    e.filesFailed.takeIf { it > 0 }?.let { pluralStringResource(R.plurals.import_keep_files_failed, it, it) },
).joinToString(" ")

private fun whyLeft(why: String): Int? = when (why) {
    "trashed" -> R.string.import_keep_left_trashed
    "empty" -> R.string.import_keep_left_empty
    "twice" -> R.string.import_keep_left_twice
    "broken" -> R.string.import_keep_left_broken
    "tooLong" -> R.string.import_keep_left_too_long
    "filesOff" -> R.string.import_keep_left_files_off
    "fileMissing" -> R.string.import_keep_left_file_missing
    "fileTooBig" -> R.string.import_keep_left_file_too_big
    "labels" -> R.string.import_keep_left_labels
    "colours" -> R.string.import_keep_left_colours
    "formatting" -> R.string.import_keep_left_formatting
    "people" -> R.string.import_keep_left_people
    "reminders" -> R.string.import_keep_left_reminders
    else -> null
}
