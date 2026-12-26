package com.ensydo.nativeapp.screens.settings

import androidx.activity.compose.BackHandler
import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.PaddingValues
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.items
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.text.BasicTextField
import androidx.compose.material3.DropdownMenu
import androidx.compose.material3.DropdownMenuItem
import androidx.compose.material3.LinearProgressIndicator
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.collectAsState
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.graphics.RectangleShape
import androidx.compose.ui.graphics.SolidColor
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.res.pluralStringResource
import androidx.compose.ui.res.stringResource
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.selected
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.semantics.stateDescription
import androidx.compose.ui.text.font.FontFamily
import androidx.compose.ui.text.style.TextDecoration
import androidx.compose.ui.text.input.ImeAction
import androidx.compose.ui.unit.dp
import com.ensydo.nativeapp.R
import com.ensydo.nativeapp.screens.routines.dayLabel
import com.ensydo.nativeapp.ui.TitleAndValue
import com.ensydo.nativeapp.ui.announced
import com.ensydo.nativeapp.ui.atLarge
import com.ensydo.nativeapp.ui.largestLetters
import com.ensydo.nativeapp.ui.tabLeaves
import com.ensydo.nativeapp.ui.tokens.ControlsTouch
import com.ensydo.nativeapp.ui.Group
import com.ensydo.nativeapp.ui.Ico
import com.ensydo.nativeapp.ui.LocalColors
import com.ensydo.nativeapp.ui.LucidePaths
import com.ensydo.nativeapp.ui.PressBox
import com.ensydo.nativeapp.ui.PrimaryButton
import com.ensydo.nativeapp.ui.QuietAction
import com.ensydo.nativeapp.ui.SheetField
import com.ensydo.nativeapp.ui.Txt
import com.ensydo.nativeapp.ui.Type
import com.ensydo.nativeapp.ui.lucide.Check
import com.ensydo.nativeapp.ui.lucide.ChevronDown
import com.ensydo.nativeapp.ui.lucide.ChevronLeft
import com.ensydo.nativeapp.ui.lucide.ChevronRight
import com.ensydo.nativeapp.ui.menuItemColors
import com.ensydo.nativeapp.ui.EnsydoTokens
import com.ensydo.nativeapp.ui.tokens.Radii
import com.ensydo.nativeapp.ui.timeLabel
import com.ensydo.nativeapp.screens.settings.ImportViewModel.Companion.PASTED
import com.ensydo.nativeapp.screens.settings.ImportViewModel.Companion.TODOIST

/** Settings › Import's page ([ImportSettings]), with [SettingsPageArgs.imports]. */
internal val importPage: SettingsPage = { a ->
    a.imports?.let { imports -> item(key = "import", contentType = "section") { imports() } }
}

/**
 * Settings › Import (ImportPage.svelte): first the source, then its own page with only that
 * source's controls and the preview: a file (TickTick, Google Tasks, .ics: [FileImportPage]),
 * Todoist or pasted text. Back from a source goes back to the sources.
 */
@Composable
fun ImportSettings(vm: ImportViewModel) {
    var source by rememberSaveable { mutableStateOf<String?>(null) }
    BackHandler(enabled = source != null) { source = null }
    val running by vm.run.running.collectAsState()
    val ended by vm.run.ended.collectAsState()
    when (source) {
        null -> ImportSources { source = it }
        PASTED -> Column(verticalArrangement = Arrangement.spacedBy(16.dp)) {
            SourceBack { source = null }
            val text by vm.text.collectAsState()
            val preview by vm.pasted.collectAsState()
            PastedImportSection(text, preview, running, ended?.takeIf { it.source == PASTED }, vm::type, vm::importPasted)
        }
        TODOIST -> Column(verticalArrangement = Arrangement.spacedBy(16.dp)) {
            SourceBack { source = null }
            val reading by vm.reading.collectAsState()
            val failed by vm.failed.collectAsState()
            val found by vm.found.collectAsState()
            TodoistImportSection(reading, failed, found, running, ended?.takeIf { it.source == TODOIST }, vm::readTodoist, vm::importTodoist)
        }
        else -> Column(verticalArrangement = Arrangement.spacedBy(16.dp)) {
            SourceBack { source = null }
            FileImportPage(vm.files, source!!, vm.run)
        }
    }
}

/** The sources, each a row that opens its page (the web's order). */
@Composable
internal fun ImportSources(onPick: (String) -> Unit) {
    Group(null, modifier = Modifier.testTag("import-sources")) {
        SourceRow("TickTick", "import-source-ticktick") { onPick(FileImporter.TICKTICK) }
        SourceRow("Google Tasks", "import-source-google") { onPick(FileImporter.GOOGLE) }
        SourceRow("Todoist", "import-source-todoist") { onPick(TODOIST) }
        SourceRow(stringResource(R.string.import_ics), "import-source-ics") { onPick(FileImporter.ICS) }
        SourceRow(stringResource(R.string.import_pasted), "import-source-pasted") { onPick(PASTED) }
    }
}

@Composable
private fun SourceRow(name: String, tag: String, onClick: () -> Unit) {
    val c = LocalColors.current
    PressBox(onClick = onClick, modifier = Modifier.fillMaxWidth().heightIn(min = ControlsTouch.control).testTag(tag), shape = RectangleShape, contentAlignment = Alignment.CenterStart) {
        Row(Modifier.padding(horizontal = 16.dp, vertical = 10.dp), verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(12.dp)) {
            Txt(name, Type.row, c.foreground, Modifier.weight(1f))
            Ico(LucidePaths.ChevronRight, c.mutedForeground, 16.dp)
        }
    }
}

/** Back to the sources (SettingsBack.svelte, as [backToSettings]). */
@Composable
private fun SourceBack(onBack: () -> Unit) {
    val c = LocalColors.current
    PressBox(onClick = onBack, modifier = Modifier.padding(start = 4.dp).heightIn(min = ControlsTouch.control).testTag("import-back"), shape = RoundedCornerShape(Radii.radiusControl)) {
        Row(Modifier.padding(horizontal = 8.dp), verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(4.dp)) {
            Ico(LucidePaths.ChevronLeft, c.foreground, 18.dp)
            Txt(stringResource(R.string.settings_import), Type.rowMedium, c.foreground)
        }
    }
}

/** A line under a group: what an import or a read ended with. */
@Composable
internal fun Said(text: String, error: Boolean, tag: String) {
    val c = LocalColors.current
    Txt(text, Type.body, if (error) c.destructive else c.foreground, Modifier.padding(horizontal = 16.dp).announced().testTag(tag), maxLines = Int.MAX_VALUE)
}

/**
 * Pasted text or Markdown (PastedImport.svelte): one task per line, read by the core as it's
 * typed; the preview shows the sections, tasks and subtasks it makes, and where they go: a new
 * list (named after the text's heading, or what's typed) or one here.
 */
// @feature:import.text
@Composable
fun PastedImportSection(
    text: String,
    preview: PastedPreview?,
    running: ImportRunning?,
    ended: ImportEnded?,
    onType: (String) -> Unit,
    onImport: (target: String?, name: String, into: String) -> Unit,
) {
    val c = LocalColors.current
    var target by rememberSaveable { mutableStateOf<String?>(null) }
    var name by rememberSaveable { mutableStateOf("") }
    Column(Modifier.testTag("import-pasted-page"), verticalArrangement = Arrangement.spacedBy(16.dp)) {
        Group(stringResource(R.string.import_pasted), note = stringResource(R.string.import_pasted_desc), modifier = Modifier.testTag("import-pasted")) {
            TextBox(text, onType)
        }
        ended?.let { e ->
            if (e.error != null) {
                Said(stringResource(R.string.import_failed, e.error), true, "import-pasted-error")
            } else {
                Said(pluralStringResource(R.plurals.import_pasted_done, e.tasks, e.tasks, e.into), false, "import-pasted-done")
            }
        }
        if (preview != null) {
            // A list that went meanwhile: a new one again.
            val into = preview.lists.firstOrNull { it.id == target }
            val untitled = stringResource(R.string.untitled)
            val listName = name.trim().ifEmpty { preview.title ?: stringResource(R.string.import_pasted_default_name) }
            Group(null, modifier = Modifier.testTag("import-pasted-preview")) {
                val summary = if (preview.count == 0) {
                    stringResource(R.string.import_pasted_none)
                } else {
                    listOfNotNull(
                        pluralStringResource(R.plurals.import_pasted_found, preview.count, preview.count),
                        preview.sections.takeIf { it > 0 }?.let { pluralStringResource(R.plurals.import_pasted_sections, it, it) },
                    ).joinToString(" · ")
                }
                FoundRow {
                    Txt(summary, Type.row, c.foreground, it, maxLines = 3)
                    if (preview.count > 0) {
                        PrimaryButton(
                            if (running != null) stringResource(R.string.import_running) else pluralStringResource(R.plurals.import_pasted_start, preview.count, preview.count),
                            "import-pasted-start",
                            enabled = running == null,
                            modifier = Modifier,
                        ) { onImport(into?.id, listName, into?.name?.ifEmpty { untitled } ?: listName) }
                    }
                }
                if (preview.count > 0) {
                    PastedRows(preview.rows)
                    TargetRow(preview.lists, into, untitled) { target = it }
                    if (into == null) {
                        Row(Modifier.fillMaxWidth().padding(start = 16.dp), verticalAlignment = Alignment.CenterVertically) {
                            Txt(stringResource(R.string.import_pasted_name), Type.row, c.foreground)
                            SheetField(null, name, { name = it }, "import-pasted-name", ime = ImeAction.Done, placeholder = preview.title ?: stringResource(R.string.import_pasted_default_name), description = stringResource(R.string.import_pasted_name), modifier = Modifier.weight(1f))
                        }
                    }
                }
            }
        }
    }
}

/** What was found with the button that imports it at its end; under it with the largest letters, which leave the words no room. */
@Composable
private fun FoundRow(content: @Composable (words: Modifier) -> Unit) {
    val m = Modifier.fillMaxWidth().heightIn(min = ControlsTouch.control).padding(horizontal = 16.dp, vertical = 6.dp)
    if (largestLetters()) {
        Column(m, verticalArrangement = Arrangement.spacedBy(8.dp)) { content(Modifier) }
    } else {
        Row(m, verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(12.dp)) { content(Modifier.weight(1f)) }
    }
}

/** The pasted text's field: several lines, in a monospaced face (the web's textarea). */
@Composable
private fun TextBox(text: String, onType: (String) -> Unit) {
    val c = LocalColors.current
    val label = stringResource(R.string.import_pasted)
    BasicTextField(
        value = text,
        onValueChange = onType,
        textStyle = Type.body.copy(color = c.foreground, fontFamily = FontFamily.Monospace),
        cursorBrush = SolidColor(c.primary),
        minLines = 4,
        maxLines = 12,
        modifier = Modifier.fillMaxWidth().padding(horizontal = 16.dp, vertical = 6.dp).tabLeaves().testTag("import-pasted-text").semantics { contentDescription = label },
        decorationBox = { field ->
            Box(Modifier.fillMaxWidth().background(c.fillQuiet, RoundedCornerShape(EnsydoTokens.radius.control)).padding(12.dp)) {
                if (text.isEmpty()) Txt(stringResource(R.string.import_pasted_placeholder), Type.body, c.mutedForeground)
                field()
            }
        },
    )
}

/** The preview's tasks: a section's name above its first, subtasks indented, done ones struck through. */
@Composable
private fun PastedRows(rows: List<PastedRow>) {
    val c = LocalColors.current
    val done = stringResource(R.string.habit_state_done)
    // Lazy: a long paste composes only the rows in sight.
    LazyColumn(Modifier.fillMaxWidth().heightIn(max = 256.dp).testTag("import-pasted-rows"), contentPadding = PaddingValues(horizontal = 16.dp, vertical = 8.dp)) {
        items(rows) { r ->
            Column {
                r.section?.let { Txt(it, Type.label, c.mutedForeground, Modifier.padding(top = 8.dp, bottom = 2.dp)) }
                Row(Modifier.padding(start = (r.depth * 20).dp, top = 2.dp, bottom = 2.dp).testTag("import-pasted-row"), verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                    val mark = Modifier.size(12.dp)
                    Box(if (r.done) mark.background(c.mutedForeground.copy(alpha = 0.4f), CircleShape) else mark.border(1.dp, c.mutedForeground.copy(alpha = 0.5f), CircleShape))
                    Txt(
                        r.title,
                        Type.body.copy(textDecoration = if (r.done) TextDecoration.LineThrough else null),
                        if (r.done) c.mutedForeground else c.foreground,
                        Modifier.weight(1f, fill = false).semantics { if (r.done) stateDescription = done },
                        maxLines = atLarge(),
                    )
                    val start = r.date?.let { d -> dayLabel(d, r.days, r.thisYear) + (r.time?.let { " " + timeLabel(it) } ?: "") }
                    val extra = listOfNotNull(start, *r.tags.map { "#$it" }.toTypedArray(), "!".repeat(r.priority).ifEmpty { null }).joinToString(" ")
                    if (extra.isNotEmpty()) Txt(extra, Type.xs, c.mutedForeground)
                }
            }
        }
    }
}

/** Add to: a new list, or one here, in a stock menu. */
@Composable
private fun TargetRow(lists: List<ImportTarget>, into: ImportTarget?, untitled: String, onPick: (String?) -> Unit) {
    val c = LocalColors.current
    var open by remember { mutableStateOf(false) }
    val newList = stringResource(R.string.new_list)
    Box {
        PressBox(onClick = { open = true }, modifier = Modifier.fillMaxWidth().heightIn(min = ControlsTouch.control).testTag("import-pasted-target"), shape = RectangleShape, contentAlignment = Alignment.CenterStart) {
            Row(Modifier.padding(horizontal = 16.dp, vertical = 10.dp), verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                TitleAndValue(Modifier.weight(1f), gap = 8.dp, title = { Txt(stringResource(R.string.import_pasted_into), Type.row, c.foreground, maxLines = atLarge()) }) {
                    Txt(into?.name?.ifEmpty { untitled } ?: newList, Type.row, c.mutedForeground, maxLines = atLarge())
                }
                Ico(LucidePaths.ChevronDown, c.mutedForeground, 14.dp)
            }
        }
        DropdownMenu(
            expanded = open,
            onDismissRequest = { open = false },
            shape = RoundedCornerShape(Radii.radiusXl),
            modifier = Modifier.heightIn(max = 320.dp).testTag("import-pasted-target-menu"),
        ) {
            (listOf<ImportTarget?>(null) + lists).forEach { l ->
                DropdownMenuItem(
                    text = { Text(l?.name?.ifEmpty { untitled } ?: newList, maxLines = 1) },
                    trailingIcon = { if (l?.id == into?.id) Ico(LucidePaths.Check, c.foreground, 16.dp) },
                    onClick = {
                        open = false
                        onPick(l?.id)
                    },
                    colors = menuItemColors(),
                    modifier = Modifier.semantics { selected = l?.id == into?.id }.testTag("import-pasted-target-${l?.id ?: "new"}"),
                )
            }
        }
    }
}

/**
 * Todoist (TodoistImport.svelte): the API token typed here is used for one read, straight from
 * this phone to Todoist ([TodoistFetch]), and not kept (not even across a rotation); what's found
 * becomes lists here, encrypted on this phone. A name that clashes with a list here keeps both
 * (the web's default; its choice to add to the list here isn't in this app yet).
 */
// @feature:import.todoist
@Composable
fun TodoistImportSection(
    reading: Boolean,
    failed: TodoistFailed?,
    found: TodoistFound?,
    running: ImportRunning?,
    ended: ImportEnded?,
    onRead: (token: String, onRead: () -> Unit) -> Unit,
    onImport: () -> Unit,
) {
    val c = LocalColors.current
    // Not saved: the token stays in this field only while it's shown.
    var token by remember { mutableStateOf("") }
    val read = { onRead(token) { token = "" } }
    Column(Modifier.testTag("import-todoist-page"), verticalArrangement = Arrangement.spacedBy(16.dp)) {
        Group("Todoist", note = stringResource(R.string.import_todoist_desc), modifier = Modifier.testTag("import-todoist")) {
            Row(Modifier.fillMaxWidth().padding(end = 16.dp), verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                SheetField(
                    null, token, { token = it }, "import-todoist-token",
                    secret = true, ime = ImeAction.Done, onDone = read,
                    placeholder = stringResource(R.string.import_todoist_token),
                    description = stringResource(R.string.import_todoist_token),
                    modifier = Modifier.weight(1f),
                )
                QuietAction(
                    stringResource(if (reading) R.string.import_todoist_reading else R.string.import_todoist_read),
                    "import-todoist-read",
                    enabled = token.isNotBlank() && !reading && running == null,
                    onClick = read,
                )
            }
        }
        failed?.let { f ->
            val said = when {
                f.refused -> stringResource(R.string.import_todoist_token_refused)
                f.status != null -> stringResource(R.string.import_todoist_unreachable, "HTTP ${f.status}")
                else -> stringResource(R.string.import_todoist_no_answer)
            }
            Said(said, true, "import-todoist-error")
        }
        ended?.let { e ->
            if (e.error != null) {
                Said(stringResource(R.string.import_failed, e.error), true, "import-todoist-error")
            } else {
                val lists = pluralStringResource(R.plurals.import_new_lists, e.lists, e.lists)
                val tasks = pluralStringResource(R.plurals.import_tasks, e.tasks, e.tasks)
                Said(stringResource(R.string.import_done, lists, tasks), false, "import-todoist-done")
            }
        }
        if (running?.source == TODOIST) ImportProgressBar(running, "import-todoist-progress")
        if (found != null) {
            Group(null, modifier = Modifier.testTag("import-todoist-preview")) {
                FoundRow {
                    val lists = pluralStringResource(R.plurals.import_lists, found.lists, found.lists)
                    val tasks = pluralStringResource(R.plurals.import_tasks, found.tasks, found.tasks)
                    Txt(stringResource(R.string.import_found, lists, tasks), Type.row, c.foreground, it, maxLines = 3)
                    PrimaryButton(
                        stringResource(if (running != null) R.string.import_running else R.string.import_start),
                        "import-todoist-start",
                        enabled = running == null,
                        modifier = Modifier,
                        onClick = onImport,
                    )
                }
            }
        }
    }
}

/** How far the running import is (ImportProgressBar.svelte), while one runs. */
// @feature:import.progress
@Composable
fun ImportProgressBar(p: ImportRunning, tag: String) {
    val c = LocalColors.current
    val label = stringResource(R.string.import_running)
    Group(null, modifier = Modifier.testTag(tag)) {
        Column(Modifier.padding(horizontal = 16.dp, vertical = 10.dp), verticalArrangement = Arrangement.spacedBy(8.dp)) {
            Row(verticalAlignment = Alignment.CenterVertically) {
                Txt(label, Type.rowMedium, c.foreground, Modifier.weight(1f))
                Txt(pluralStringResource(R.plurals.import_progress, p.total, p.done, p.total), Type.count, c.mutedForeground, Modifier.testTag("$tag-count"))
            }
            LinearProgressIndicator(
                progress = { if (p.total > 0) p.done.toFloat() / p.total else 0f },
                modifier = Modifier.fillMaxWidth().height(6.dp).semantics { contentDescription = label },
                color = c.primary,
                trackColor = c.fillQuiet,
                gapSize = 0.dp,
                drawStopIndicator = {},
            )
        }
    }
}
