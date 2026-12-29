package com.ensydo.nativeapp.screens.settings

import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.padding
import androidx.compose.material3.IconButton
import androidx.compose.runtime.Composable
import androidx.compose.runtime.collectAsState
import androidx.compose.runtime.getValue
import androidx.compose.runtime.key
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.res.pluralStringResource
import androidx.compose.ui.res.stringResource
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.input.ImeAction
import androidx.compose.ui.unit.dp
import com.ensydo.nativeapp.R
import com.ensydo.nativeapp.screens.ScreenState
import com.ensydo.nativeapp.ui.Group
import com.ensydo.nativeapp.ui.Ico
import com.ensydo.nativeapp.ui.ListMark
import com.ensydo.nativeapp.ui.LocalColors
import com.ensydo.nativeapp.ui.LucidePaths
import com.ensydo.nativeapp.ui.PrimaryButton
import com.ensydo.nativeapp.ui.SheetField
import com.ensydo.nativeapp.ui.Txt
import com.ensydo.nativeapp.ui.Type
import com.ensydo.nativeapp.ui.atLarge
import com.ensydo.nativeapp.ui.HeldSheet
import com.ensydo.nativeapp.ui.lucide.Pencil
import com.ensydo.nativeapp.ui.lucide.Plus
import com.ensydo.nativeapp.ui.lucide.Trash2
import com.ensydo.nativeapp.ui.SheetGroup
import com.ensydo.nativeapp.ui.SheetGroups
import com.ensydo.nativeapp.ui.SheetHead

/** What Settings › Templates does: the core's lists events (AppViewModel's), its own for tests and screenshots. */
interface TemplateActions {
    /** A new list from it (its look, sections and open tasks; dates moved to today), which opens. */
    fun use(t: TemplateRow)
    fun rename(id: String, name: String)
    /** Removed, with an Undo. */
    fun delete(id: String)
}

/** Settings › Templates' page: the core's templates screen ([TemplatesViewModel]), with [SettingsPageArgs.templates]. */
internal val templatesPage: SettingsPage = { a ->
    a.templates?.let { templates -> item(key = "templates", contentType = "section") { templates() } }
}

/** Settings › Templates over its view model. */
@Composable
fun TemplateSettings(vm: TemplatesViewModel, actions: TemplateActions) {
    val state by vm.state.collectAsState()
    // Nothing until the core's model arrives, not a false "no templates".
    val model = (state as? ScreenState.Ready)?.model ?: return
    TemplateSettingsSection(model.templates, actions)
}

/**
 * Settings › Templates (the web's TemplateSettings.svelte): every list template with its icon and
 * how many tasks it makes, each with New list from it, Rename and Delete (with an Undo). A
 * template is made with Save as template in a list's ⋮ menu.
 */
// @feature:settings.templates
@Composable
fun TemplateSettingsSection(templates: List<TemplateRow>, actions: TemplateActions, modifier: Modifier = Modifier) {
    val c = LocalColors.current
    var renaming by remember { mutableStateOf<TemplateRow?>(null) }
    Column(modifier.testTag("settings-templates")) {
        if (templates.isEmpty()) {
            // In a group of its own, as the web's (a row of the page's card).
            Group(null) {
                Txt(stringResource(R.string.settings_templates_empty), Type.row, c.mutedForeground, Modifier.padding(horizontal = 16.dp, vertical = 12.dp).testTag("templates-empty"), maxLines = 3)
            }
        } else {
            // No title: the page's heading names it, and its description is the page's (as the web's).
            Group(null, modifier = Modifier.testTag("templates")) {
                // No rules between them: the rows' own height sets them apart.
                templates.forEach { t ->
                    key(t.id) { TemplateRowView(t, actions, onRename = { renaming = t }) }
                }
            }
        }
    }
    RenameSheet(renaming, onDone = { t, name ->
        renaming = null
        // (Left as it was: another device's new name stays.)
        if (name != t.name.trim()) actions.rename(t.id, name)
    }, onCancel = { renaming = null })
}

/** One template: its icon, name and task count, and its New list, Rename and Delete buttons. */
@Composable
private fun TemplateRowView(t: TemplateRow, actions: TemplateActions, onRename: () -> Unit) {
    val c = LocalColors.current
    val name = t.name.ifEmpty { stringResource(R.string.untitled) }
    Row(
        Modifier.fillMaxWidth().heightIn(min = 52.dp).testTag("template").padding(start = 16.dp, end = 4.dp, top = 4.dp, bottom = 4.dp),
        verticalAlignment = Alignment.CenterVertically,
        horizontalArrangement = Arrangement.spacedBy(12.dp),
    ) {
        ListMark(inbox = false, color = t.color, glyph = t.icon)
        Column(Modifier.weight(1f), verticalArrangement = Arrangement.spacedBy(2.dp)) {
            Txt(name, Type.row, c.foreground, Modifier.testTag("template-name"), maxLines = atLarge())
            Txt(pluralStringResource(R.plurals.template_tasks, t.tasks, t.tasks), Type.xs, c.mutedForeground)
        }
        RowButton(LucidePaths.Plus, stringResource(R.string.template_use, name), "template-use") { actions.use(t) }
        RowButton(LucidePaths.Pencil, "${stringResource(R.string.rename_template)}, $name", "template-rename", onRename)
        RowButton(LucidePaths.Trash2, "${stringResource(R.string.action_delete)}, $name", "template-delete") { actions.delete(t.id) }
    }
}

@Composable
private fun RowButton(icon: List<String>, label: String, tag: String, onClick: () -> Unit) {
    IconButton(onClick = onClick, modifier = Modifier.testTag(tag).semantics { contentDescription = label }) {
        Ico(icon, LocalColors.current.mutedForeground)
    }
}

/** Rename template: its name in a field; Save (or the keyboard's Done) with a name that isn't blank. */
@Composable
private fun RenameSheet(t: TemplateRow?, onDone: (TemplateRow, String) -> Unit, onCancel: () -> Unit) {
    HeldSheet(t, onCancel) { row ->
        var name by rememberSaveable(row.id) { mutableStateOf(row.name) }
        val ok = name.isNotBlank()
        val submit = { if (ok) onDone(row, name.trim()) }
        SheetHead(stringResource(R.string.rename_template))
        SheetGroups {
            SheetGroup { SheetField(stringResource(R.string.name), name, { name = it }, "template-name-field", ime = ImeAction.Done, onDone = submit, inset = 0.dp) }
            PrimaryButton(stringResource(R.string.action_save), "template-name-save", enabled = ok, modifier = Modifier.fillMaxWidth(), onClick = submit)
        }
    }
}
