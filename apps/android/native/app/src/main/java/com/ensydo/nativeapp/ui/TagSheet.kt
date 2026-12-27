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
import com.ensydo.nativeapp.ui.tokens.Radii

/**
 * The tag sheet (wACw0oRv; the web's `TagSheet.svelte`, NN9A03kT) for tasks [ids]: one for a
 * task's card, the selection's for the bulk bar. A field for a new tag, then every tag, the ones on
 * ticked and `2/5` after those some have; a tap switches one on or off and the sheet stays open.
 * What the rows are, their order and what a tap does are the core's (`{"screen":"tagPicker"}`);
 * the page ([tagsPage]) draws them and sends [onPick].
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
    PageSheet(visible, onDismiss, body = tagsPage(screens, ids, onPick, many, draft))
}

/** The field for a new tag (`add_tag`): a tag typed and Done picks it. */
@Composable
internal fun TagField(value: String, onChange: (String) -> Unit, onDone: () -> Unit) {
    val c = LocalColors.current
    Row(
        Modifier
            .padding(horizontal = 12.dp)
            .fillMaxWidth()
            .background(c.item, RoundedCornerShape(Radii.radiusPage))
            .heightIn(min = 52.dp)
            .padding(horizontal = 16.dp, vertical = 11.dp),
        verticalAlignment = Alignment.CenterVertically,
        horizontalArrangement = Arrangement.spacedBy(14.dp),
    ) {
        Ico(LucidePaths.Tag, c.mutedForeground, 20.dp)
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
                        if (value.isEmpty()) Txt(stringResource(R.string.page_find_tag), Type.input, c.mutedForeground)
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
