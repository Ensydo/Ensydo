package com.ensydo.nativeapp.screens.settings

import androidx.activity.compose.rememberLauncherForActivityResult
import androidx.activity.result.contract.ActivityResultContracts
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.heightIn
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
import com.ensydo.nativeapp.screens.settings.FileImporter.Companion.GOOGLE
import com.ensydo.nativeapp.screens.settings.FileImporter.Companion.ICS
import com.ensydo.nativeapp.screens.settings.FileImporter.Companion.TICKTICK
import com.ensydo.nativeapp.ui.Choice
import com.ensydo.nativeapp.ui.GlyphMark
import com.ensydo.nativeapp.ui.Group
import com.ensydo.nativeapp.ui.LocalColors
import com.ensydo.nativeapp.ui.PrimaryButton
import com.ensydo.nativeapp.ui.Txt
import com.ensydo.nativeapp.ui.Type
import com.ensydo.nativeapp.ui.tokens.ControlsTouch

/** The test tags' prefix of a file source's page (the web's `testid`). */
internal fun fileTag(source: String) = "import-$source"

/** A file source's words: its group's title, its note, the button's description, the note over its lists. */
private class FileWords(val title: String, val note: String, val choose: String, val listsNote: String?)

@Composable
private fun wordsOf(source: String) = when (source) {
    TICKTICK -> FileWords("TickTick", stringResource(R.string.import_ticktick_desc), stringResource(R.string.import_choose), stringResource(R.string.import_ticktick_note))
    GOOGLE -> FileWords("Google Tasks", stringResource(R.string.import_google_desc), stringResource(R.string.import_google_choose), null)
    else -> FileWords(stringResource(R.string.import_ics), stringResource(R.string.import_ics_desc), stringResource(R.string.import_ics_choose), null)
}

/** What the system's picker offers for [source] (the web's `accept`). */
private fun typesOf(source: String) = when (source) {
    TICKTICK -> arrayOf("text/csv", "text/comma-separated-values", "application/vnd.ms-excel", "text/plain", "application/octet-stream")
    GOOGLE -> arrayOf("application/zip", "application/x-zip-compressed", "application/json", "application/octet-stream")
    else -> arrayOf("text/calendar", "text/x-vcalendar", "application/ics", "application/octet-stream")
}

/**
 * A file source's page (ImportPage.svelte's FileImport): the system's picker (several .ics files
 * at once), then [FileImportSection]. The files are opened off the main thread ([FileImporter]).
 */
@Composable
fun FileImportPage(files: FileImporter, source: String, run: ImportRun) {
    LaunchedEffect(source) { files.show(source) }
    val resolver = LocalContext.current.contentResolver
    val one = rememberLauncherForActivityResult(ActivityResultContracts.OpenDocument()) { uri ->
        if (uri != null) files.open(source, FileImportFiles.picked(resolver, listOf(uri)))
    }
    val several = rememberLauncherForActivityResult(ActivityResultContracts.OpenMultipleDocuments()) { uris ->
        if (uris.isNotEmpty()) files.open(source, FileImportFiles.picked(resolver, uris))
    }
    val state by files.state.collectAsState()
    val running by run.running.collectAsState()
    val ended by run.ended.collectAsState()
    val personal = stringResource(R.string.area_default)
    FileImportSection(
        source,
        state?.takeIf { it.source == source } ?: FileImportState(source),
        running,
        ended?.takeIf { it.source == source },
        onPick = { if (source == ICS) several.launch(typesOf(source)) else one.launch(typesOf(source)) },
        onChoose = files::choose,
        onMerge = files::merge,
        onImport = { files.import(personal) },
    )
}

/**
 * A file import (FileImport.svelte): the file and what it is in one row, its button below it;
 * what couldn't be read; how the last import ended or how far this one is; then what was found
 * with Import, the names that clash (Keep both · Add to mine), and every list by folder with
 * Keep · Omit · Archive (2Jv7PR9c).
 */
// @feature:import.ticktick
// @feature:import.google-tasks
// @feature:import.ics
@Composable
fun FileImportSection(
    source: String,
    state: FileImportState,
    running: ImportRunning?,
    ended: ImportEnded?,
    onPick: () -> Unit,
    onChoose: (Int, ListChoice) -> Unit,
    onMerge: (String, Boolean) -> Unit,
    onImport: () -> Unit,
) {
    val c = LocalColors.current
    val tag = fileTag(source)
    val words = wordsOf(source)
    val busy = running != null || state.reading
    Column(Modifier.testTag("$tag-page"), verticalArrangement = Arrangement.spacedBy(16.dp)) {
        Group(words.title, modifier = Modifier.testTag(tag)) {
            Column(Modifier.fillMaxWidth().padding(horizontal = 16.dp, vertical = 10.dp), verticalArrangement = Arrangement.spacedBy(12.dp)) {
                Column(verticalArrangement = Arrangement.spacedBy(2.dp)) {
                    Txt(stringResource(R.string.import_file), Type.rowMedium, c.foreground)
                    Txt(words.note, Type.meta, c.mutedForeground, maxLines = Int.MAX_VALUE)
                }
                // The screen's one action: the accent.
                PrimaryButton(stringResource(R.string.import_file_go), "$tag-file", enabled = !busy, modifier = Modifier.fillMaxWidth().semantics { contentDescription = words.choose }, onClick = onPick)
            }
        }
        problems(source, state).forEach { Said(it, true, "$tag-error") }
        state.failed?.let { Said(stringResource(R.string.import_failed, it), true, "$tag-error") }
        ended?.let { e ->
            if (e.error != null) {
                Said(stringResource(R.string.import_failed, e.error), true, "$tag-error")
            } else {
                val lists = pluralStringResource(R.plurals.import_new_lists, e.lists, e.lists)
                val tasks = pluralStringResource(R.plurals.import_tasks, e.tasks, e.tasks)
                Said(stringResource(R.string.import_done, lists, tasks), false, "$tag-done")
            }
        }
        if (running?.source == source) ImportProgressBar(running, "$tag-progress")
        val found = state.found?.takeIf { it.lists.isNotEmpty() } ?: return@Column
        val clashes = state.clashes
        Group(null, note = words.listsNote, modifier = Modifier.testTag("$tag-preview")) {
            Column(Modifier.fillMaxWidth().padding(horizontal = 16.dp, vertical = 10.dp), verticalArrangement = Arrangement.spacedBy(12.dp)) {
                Column(verticalArrangement = Arrangement.spacedBy(2.dp)) {
                    val lists = pluralStringResource(R.plurals.import_lists, found.lists.size, found.lists.size)
                    val tasks = pluralStringResource(R.plurals.import_tasks, found.tasks, found.tasks)
                    Txt(stringResource(R.string.import_found, lists, tasks), Type.rowMedium, c.foreground, maxLines = 3)
                    if (clashes.isNotEmpty()) Txt(stringResource(R.string.import_clash_desc), Type.meta, c.mutedForeground, maxLines = Int.MAX_VALUE)
                }
                PrimaryButton(
                    stringResource(if (running != null) R.string.import_running else R.string.import_start),
                    "$tag-start",
                    enabled = !busy && state.choices.any { it != ListChoice.Omit },
                    modifier = Modifier.fillMaxWidth(),
                    onClick = onImport,
                )
            }
            // @feature:import.merge-choice
            clashes.forEach { clash ->
                ChoiceRow(clash.name, null, null, "$tag-clash") {
                    Choice(listOf(KEEP_BOTH, MERGE), if (clash.key in state.merge) MERGE else KEEP_BOTH, "$tag-clash-${clash.key}", { mergeLabel(it) }, enabled = !busy) { onMerge(clash.key, it == MERGE) }
                }
            }
        }
        found.folders.forEach { g ->
            Group(g.folder ?: stringResource(R.string.import_lists_heading), modifier = Modifier.testTag("$tag-lists")) {
                g.lists.forEach { i ->
                    val l = found.lists[i]
                    ChoiceRow(l.name, pluralStringResource(R.plurals.import_list_tasks, l.tasks, l.tasks), l, "$tag-list") {
                        Choice(ListChoice.entries.map { it.word }, (state.choices.getOrNull(i) ?: ListChoice.Keep).word, "$tag-list-$i", { choiceLabel(it) }, enabled = !busy) { w ->
                            ListChoice.entries.firstOrNull { it.word == w }?.let { onChoose(i, it) }
                        }
                    }
                }
            }
        }
    }
}

/** A list's or a clash's row: its icon, name and count, its choice below them. */
@Composable
private fun ChoiceRow(name: String, meta: String?, list: FoundList?, tag: String, choice: @Composable () -> Unit) {
    val c = LocalColors.current
    Column(Modifier.fillMaxWidth().heightIn(min = ControlsTouch.control).padding(horizontal = 16.dp, vertical = 10.dp).testTag(tag), verticalArrangement = Arrangement.spacedBy(8.dp)) {
        Row(verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(8.dp)) {
            list?.icon?.let { GlyphMark(it, c.foreground, 20.dp) }
            Column(Modifier.weight(1f)) {
                Txt(name, Type.rowMedium, c.foreground, Modifier.testTag("$tag-name"))
                if (meta != null) Txt(meta, Type.meta, c.mutedForeground)
            }
        }
        choice()
    }
}

private const val KEEP_BOTH = "keep-both"
private const val MERGE = "merge"

@Composable
private fun mergeLabel(o: String) = stringResource(if (o == MERGE) R.string.import_merge else R.string.import_keep_both)

@Composable
private fun choiceLabel(w: String) = stringResource(
    when (w) {
        ListChoice.Omit.word -> R.string.import_list_omit
        ListChoice.Archive.word -> R.string.import_list_archive
        else -> R.string.import_list_keep
    },
)

/**
 * The files that couldn't be read, in the web's words (its `notIt`), each said once: a TickTick
 * backup's or a Google export's one line; an .ics file's by its name. A Takeout's JSON files that
 * aren't Tasks (an archive's index) say nothing while its tasks were found.
 */
@Composable
private fun problems(source: String, state: FileImportState): List<String> {
    val found = state.found ?: return emptyList()
    if (found.problems.isEmpty()) return emptyList()
    return when (source) {
        TICKTICK -> listOf(stringResource(R.string.import_not_ticktick))
        GOOGLE -> if (found.lists.isEmpty()) listOf(stringResource(R.string.import_not_google)) else emptyList()
        else -> found.problems.map { p -> stringResource(if (p.noTasks) R.string.import_ics_no_tasks else R.string.import_ics_invalid, p.file) }.distinct()
    }
}
