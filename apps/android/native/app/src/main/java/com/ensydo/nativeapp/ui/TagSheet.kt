package com.ensydo.nativeapp.ui

import androidx.compose.foundation.background
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.items
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.text.BasicTextField
import androidx.compose.foundation.text.KeyboardActions
import androidx.compose.foundation.text.KeyboardOptions
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.graphics.SolidColor
import androidx.compose.ui.graphics.graphicsLayer
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.res.stringResource
import androidx.compose.ui.semantics.selected
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.semantics.toggleableState
import androidx.compose.ui.state.ToggleableState
import androidx.compose.ui.text.input.ImeAction
import androidx.compose.ui.text.input.KeyboardCapitalization
import androidx.compose.ui.unit.dp
import com.ensydo.nativeapp.R
import com.ensydo.nativeapp.core.ScreenSource
import com.ensydo.nativeapp.screens.rememberCoreScreen
import com.ensydo.nativeapp.screens.tags.TagPick
import com.ensydo.nativeapp.screens.tags.TagSheetModel
import com.ensydo.nativeapp.ui.lucide.Check
import com.ensydo.nativeapp.ui.lucide.Plus
import com.ensydo.nativeapp.ui.lucide.Tag

/**
 * The tag sheet (wACw0oRv; the web's `TagSheet.svelte`, NN9A03kT) for tasks [ids]: one for a
 * task's card, the selection's for the bulk bar. A field for a new tag, then every tag in its
 * colour, the ones on ticked and `2/5` after those some have; a tap switches one on or off and
 * the sheet stays open. What the rows are, their order and what a tap does are the core's
 * (`{"screen":"tagPicker"}`); the sheet draws them and sends [onPick].
 */
// @feature:tasks.batch-actions
@Composable
fun TagSheet(
    screens: ScreenSource,
    ids: List<String>,
    visible: Boolean,
    onDismiss: () -> Unit,
    onPick: (tag: String, add: Boolean) -> Unit,
    /** The selection's (the bulk bar): a full task is skipped, not the tag held back. */
    many: Boolean = false,
    /** A new task's card's (no [ids]): the tags picked on it so far. */
    draft: List<String>? = null,
) {
    EnsydoSheet(visible = visible, onDismiss = onDismiss) {
        var query by remember { mutableStateOf("") }
        // The tags on when it opened, from the core's first model: they stay on top.
        var first by remember { mutableStateOf<List<String>?>(null) }
        val key = remember(ids, query, first, many, draft) { TagSheetModel.key(ids, query, first, many, draft) }
        val model by rememberCoreScreen(screens, key, "tagPicker", TagSheetModel::parse)
        val m = model
        LaunchedEffect(m) { if (m != null && first == null) first = m.first }
        val pick = { tag: String, add: Boolean ->
            onPick(tag, add)
            query = ""
        }
        SheetTitle(stringResource(R.string.tags))
        TagField(query, { query = it }) {
            // Done on the keyboard makes the tag typed (as the web's form), once the core has read what's typed.
            val m2 = model ?: return@TagField
            if (query.isNotBlank() && m2.canCreate) pick(m2.typed, true)
        }
        LazyColumn(Modifier.fillMaxWidth().heightIn(max = 420.dp).testTag("tag-sheet")) {
            if (m != null && m.canCreate) {
                item(key = "+") {
                    SheetRow(m.typed, "tag-new", onClick = { pick(m.typed, true) }) {
                        Ico(LucidePaths.Plus, LocalColors.current.mutedForeground, 18.dp)
                    }
                }
            }
            items(m?.rows.orEmpty(), key = { it.tag }) { row -> TagRow(row) { add -> pick(row.tag, add) } }
        }
        Spacer(Modifier.size(8.dp))
    }
}

@Composable
private fun TagRow(row: TagPick, onPick: (Boolean) -> Unit) {
    val c = LocalColors.current
    val add = row.add
    SheetRow(
        row.tag,
        "tag-option",
        trail = row.trail,
        checked = row.on,
        // (On some of the selected tasks: neither on nor off.)
        state = if (row.on) ToggleableState.On else if (row.trail != null) ToggleableState.Indeterminate else ToggleableState.Off,
        enabled = add != null,
        onClick = { if (add != null) onPick(add) },
    ) { Ico(LucidePaths.Tag, c.tint(row.color), 18.dp) }
}

/** The field for a new tag (`add_tag`): a tag typed and Done picks it. */
@Composable
private fun TagField(value: String, onChange: (String) -> Unit, onDone: () -> Unit) {
    val c = LocalColors.current
    Row(
        Modifier
            .padding(horizontal = 16.dp, vertical = 4.dp)
            .fillMaxWidth()
            .background(c.fillQuiet, RoundedCornerShape(EnsydoTokens.radius.control))
            .padding(horizontal = 12.dp, vertical = 11.dp),
        verticalAlignment = Alignment.CenterVertically,
        horizontalArrangement = Arrangement.spacedBy(10.dp),
    ) {
        Ico(LucidePaths.Tag, c.mutedForeground, 18.dp)
        Box(Modifier.weight(1f)) {
            BasicTextField(
                value = value,
                onValueChange = onChange,
                singleLine = true,
                textStyle = Type.input.copy(color = c.foreground),
                cursorBrush = SolidColor(c.primary),
                keyboardOptions = KeyboardOptions(capitalization = KeyboardCapitalization.None, autoCorrectEnabled = false, imeAction = ImeAction.Done),
                keyboardActions = KeyboardActions(onDone = { onDone() }),
                modifier = Modifier.fillMaxWidth().testTag("tag-field"),
                decorationBox = { field ->
                    Box {
                        if (value.isEmpty()) Txt(stringResource(R.string.add_tag), Type.input, c.mutedForeground)
                        field()
                    }
                },
            )
        }
    }
}

/** A row of a sheet's menu (`SheetMenuItem`): an icon, the text, a trail, a tick when [checked]. */
@Composable
internal fun SheetRow(
    text: String,
    tag: String,
    trail: String? = null,
    checked: Boolean = false,
    enabled: Boolean = true,
    /** For a row that switches something on and off, what TalkBack says it is; null: a row to pick, said as selected when [checked]. */
    state: ToggleableState? = null,
    onClick: () -> Unit,
    icon: @Composable () -> Unit,
) {
    val c = LocalColors.current
    Row(
        Modifier
            .fillMaxWidth()
            .heightIn(min = 48.dp)
            .tap(enabled = enabled, onClick = onClick)
            .semantics { if (state != null) toggleableState = state else if (checked) selected = true }
            .graphicsLayer { alpha = if (enabled) 1f else 0.5f }
            .padding(horizontal = 20.dp)
            .testTag(tag),
        verticalAlignment = Alignment.CenterVertically,
        horizontalArrangement = Arrangement.spacedBy(12.dp),
    ) {
        icon()
        Txt(text, Type.row, c.foreground, Modifier.weight(1f))
        if (trail != null) Txt(trail, Type.rowMeta, c.mutedForeground)
        if (checked) Ico(LucidePaths.Check, c.foreground, 18.dp)
    }
}
