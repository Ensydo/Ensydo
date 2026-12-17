package com.ensydo.nativeapp.ui

import android.content.res.Configuration
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.verticalScroll
import androidx.compose.material3.ExperimentalMaterial3Api
import androidx.compose.material3.SegmentedButton
import androidx.compose.material3.SegmentedButtonDefaults
import androidx.compose.material3.SingleChoiceSegmentedButtonRow
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.res.stringResource
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.input.ImeAction
import androidx.compose.ui.tooling.preview.Preview
import androidx.compose.ui.unit.dp
import com.ensydo.nativeapp.R
import com.ensydo.nativeapp.ui.lucide.List

/**
 * New list and Edit list (the web's ListEditor): the icon's tile beside the name, and for a new
 * list whether it's a list or a board. [name] is the list's name when editing, null for a new
 * list; [color] and [icon] are what it starts with (a new list's colour is the core's
 * `freshColor`). The tile opens the second page, Icon and colour, as the web's phone sheet does.
 */
// @feature:lists.create @feature:lists.edit
@OptIn(ExperimentalMaterial3Api::class)
@Composable
fun ListEditBody(
    name: String?,
    color: String? = null,
    icon: String? = null,
    onSave: (name: String, board: Boolean, color: Picked?, icon: Picked?) -> Unit,
) {
    val creating = name == null
    var text by rememberSaveable { mutableStateOf(name.orEmpty()) }
    var board by rememberSaveable { mutableStateOf(false) }
    var colour by rememberSaveable { mutableStateOf(color) }
    var glyph by rememberSaveable { mutableStateOf(icon) }
    var picking by rememberSaveable { mutableStateOf(false) }
    if (picking) {
        ListLookPage(colour, glyph, { colour = it }, { glyph = it }) { picking = false }
        return
    }
    Column(Modifier.testTag(if (creating) "list-new" else "list-edit")) {
        SheetTitle(stringResource(if (creating) R.string.new_list else R.string.list_edit))
        Row(Modifier.padding(start = 16.dp), verticalAlignment = Alignment.Bottom) {
            val look = stringResource(R.string.icon_and_colour)
            PressBox(
                onClick = { picking = true },
                modifier = Modifier
                    .padding(bottom = 5.dp)
                    .size(TILE)
                    .semantics { contentDescription = look }
                    .testTag("list-icon-button"),
                shape = RoundedCornerShape(EnsydoTokens.radius.control),
                fill = LocalColors.current.fillQuiet,
            ) { ListMark(inbox = false, color = colour, glyph = storedGlyph(glyph), size = 22.dp) }
            SheetField(
                stringResource(R.string.name),
                text,
                { text = it },
                tag = "list-name",
                ime = ImeAction.Done,
                modifier = Modifier.weight(1f),
            )
        }
        if (creating) {
            SingleChoiceSegmentedButtonRow(Modifier.fillMaxWidth().padding(horizontal = 16.dp, vertical = 8.dp)) {
                val kinds = listOf(false to R.string.layout_list, true to R.string.layout_board)
                kinds.forEachIndexed { i, (isBoard, label) ->
                    SegmentedButton(
                        selected = board == isBoard,
                        onClick = { board = isBoard },
                        shape = SegmentedButtonDefaults.itemShape(i, kinds.size),
                        modifier = Modifier.testTag(if (isBoard) "list-kind-board" else "list-kind-list"),
                    ) { Text(stringResource(label)) }
                }
            }
        }
        PrimaryButton(stringResource(if (creating) R.string.list_create else R.string.action_save), "list-save") {
            // Only what was changed: a list the sheet couldn't read the looks of keeps them.
            onSave(text, board, Picked(colour).takeIf { colour != color }, Picked(glyph).takeIf { glyph != icon })
        }
    }
}

/** The second page: the colour, then the icon drawn in it; Done goes back to the name. */
@Composable
private fun ListLookPage(
    color: String?,
    icon: String?,
    onColor: (String?) -> Unit,
    onIcon: (String?) -> Unit,
    onDone: () -> Unit,
) {
    val c = LocalColors.current
    Column(Modifier.testTag("list-icon-sheet")) {
        SheetTitle(stringResource(R.string.icon_and_colour))
        Column(
            Modifier.weight(1f, fill = false).verticalScroll(rememberScrollState()).padding(horizontal = 16.dp),
            verticalArrangement = Arrangement.spacedBy(16.dp),
        ) {
            ColorSwatches(color, onColor)
            IconChooser(icon, if (color == null) c.foreground else c.tint(color), onIcon)
        }
        PrimaryButton(stringResource(R.string.picker_done), "list-icon-done", onClick = onDone)
    }
}

/** A colour or icon picked in the sheet ([value] null: none, the default icon). */
@JvmInline
value class Picked(val value: String?)

/** A stored icon (`lucide:house`, `emoji:🏡`) as the tile draws it; none: the list's. */
private fun storedGlyph(stored: String?): ListGlyph? = when {
    stored == null -> null
    stored.startsWith("emoji:") -> ListGlyph.Emoji(stored.removePrefix("emoji:"))
    else -> ListGlyph.Lucide(ListIcons.byName[stored.removePrefix("lucide:")] ?: LucidePaths.List)
}

/** The tile's side: the name field's height. */
private val TILE = 44.dp

@Preview(name = "Light", widthDp = 412, showBackground = true)
@Preview(name = "Dark", widthDp = 412, showBackground = true, uiMode = Configuration.UI_MODE_NIGHT_YES)
@Composable
private fun ListEditBodyPreview() {
    EnsydoTheme { ListEditBody(null, "teal", "lucide:house") { _, _, _, _ -> } }
}
