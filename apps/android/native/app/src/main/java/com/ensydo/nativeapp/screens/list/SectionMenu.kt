package com.ensydo.nativeapp.screens.list

import androidx.activity.compose.BackHandler
import androidx.compose.foundation.layout.RowScope
import androidx.compose.foundation.text.BasicTextField
import androidx.compose.foundation.text.KeyboardActions
import androidx.compose.foundation.text.KeyboardOptions
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.remember
import androidx.compose.runtime.withFrameNanos
import androidx.compose.ui.focus.FocusRequester
import androidx.compose.ui.focus.focusRequester
import androidx.compose.ui.focus.onFocusChanged
import androidx.compose.ui.graphics.SolidColor
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.TextRange
import androidx.compose.ui.text.input.ImeAction
import androidx.compose.ui.text.input.KeyboardCapitalization
import androidx.compose.ui.text.input.TextFieldValue
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.navigationBarsPadding
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material3.DropdownMenu
import androidx.compose.material3.DropdownMenuItem
import androidx.compose.material3.MenuDefaults
import androidx.compose.runtime.Composable
import androidx.compose.runtime.Stable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.setValue
import androidx.compose.ui.Modifier
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.res.stringResource
import androidx.compose.ui.unit.dp
import com.ensydo.nativeapp.R
import com.ensydo.nativeapp.ui.Ico
import com.ensydo.nativeapp.ui.LocalColors
import com.ensydo.nativeapp.ui.LucidePaths
import com.ensydo.nativeapp.ui.Txt
import com.ensydo.nativeapp.ui.Type
import com.ensydo.nativeapp.ui.lucide.ArrowDown
import com.ensydo.nativeapp.ui.lucide.ArrowLeft
import com.ensydo.nativeapp.ui.lucide.ArrowRight
import com.ensydo.nativeapp.ui.lucide.ArrowUp
import com.ensydo.nativeapp.ui.lucide.Pencil
import com.ensydo.nativeapp.ui.lucide.Trash2
import com.ensydo.nativeapp.ui.tokens.Radii

/** What a section heading's ⋯ does; null on a page without it (a preview). */
class SectionActions(
    val rename: (id: String, name: String) -> Unit,
    val move: (id: String, up: Boolean) -> Unit,
    val delete: (id: String) -> Unit,
)

/**
 * The page's section ⋯ state: which section's menu is open, which one's name is being edited
 * in its heading (Rename), and what they send.
 */
@Stable
class SectionMenus(val actions: SectionActions) {
    /** The section whose ⋯ (a sheet, or a tablet board's dropdown) is open. */
    var open by mutableStateOf<String?>(null)
    var renaming by mutableStateOf<String?>(null)

    /** The name being typed: here, so the field keeps it as its heading sticks or scrolls by. */
    var draft by mutableStateOf(TextFieldValue())

    /** The sheet's pick for section [s]. */
    fun pick(s: PartHead.Section, p: SectionPick) {
        open = null
        when (p) {
            SectionPick.Rename -> {
                draft = TextFieldValue(s.name, TextRange(0, s.name.length))
                renaming = s.id
            }
            is SectionPick.Move -> actions.move(s.id, p.up)
            SectionPick.Delete -> actions.delete(s.id)
        }
    }

    /** The heading's field is done: [name] to the core (it keeps an empty or unchanged one); null: dropped. */
    fun renamed(s: PartHead.Section, name: String?) {
        if (renaming != s.id) return
        renaming = null
        if (name != null) actions.rename(s.id, name)
    }
}

/** A section's choices in its ⋯ (`SectionHeader.svelte` `menuItems`). */
sealed interface SectionPick {
    data object Rename : SectionPick
    data class Move(val up: Boolean) : SectionPick
    data object Delete : SectionPick
}

/**
 * A section's ⋯ on a phone (`SectionHeader.svelte` `menuItems` in a `MenuSheet`, here the app's
 * stock sheet): its name, then [SectionMenuItems]. Picking one closes the sheet ([onPick]).
 */
// @feature:sections.manage
@Composable
fun SectionMenu(name: String, first: Boolean, last: Boolean, sideways: Boolean = false, onPick: (SectionPick) -> Unit) {
    val c = LocalColors.current
    Column(Modifier.fillMaxWidth().navigationBarsPadding().padding(start = 8.dp, end = 8.dp, bottom = 8.dp).testTag("section-menu-sheet")) {
        Txt(
            name.ifEmpty { stringResource(R.string.untitled) },
            Type.sheetTitle,
            c.foreground,
            Modifier.fillMaxWidth().padding(start = 12.dp, end = 12.dp, top = 2.dp, bottom = 8.dp),
        )
        SectionMenuItems(first, last, sideways, onPick)
    }
}

/**
 * A section's ⋯ on a tablet (`SectionHeader.svelte`'s dropdown, off a phone): a stock Material 3
 * menu under the ⋯ it was opened from (put it in the ⋯'s box), with [SectionMenuItems].
 */
// @feature:sections.manage
@Composable
fun SectionDropdown(expanded: Boolean, first: Boolean, last: Boolean, sideways: Boolean, onDismiss: () -> Unit, onPick: (SectionPick) -> Unit) {
    DropdownMenu(
        expanded = expanded,
        onDismissRequest = onDismiss,
        shape = RoundedCornerShape(Radii.radiusXl),
        modifier = Modifier.testTag("section-menu-dropdown"),
    ) {
        SectionMenuItems(first, last, sideways, onPick)
    }
}

/**
 * A section's ⋯ choices (`SectionHeader.svelte` `menuItems`): Rename, Move up (not the first),
 * Move down (not the last), or left and right for a board's column ([sideways]), and Delete section.
 */
@Composable
private fun SectionMenuItems(first: Boolean, last: Boolean, sideways: Boolean, onPick: (SectionPick) -> Unit) {
    val c = LocalColors.current
    Item(LucidePaths.Pencil, stringResource(R.string.rename_section), c.foreground, "section-rename") { onPick(SectionPick.Rename) }
    if (!first) {
        // A board's column moves left and right (the web's `section_move_left`).
        if (sideways) {
            Item(LucidePaths.ArrowLeft, stringResource(R.string.section_move_left), c.foreground, "section-move-left") { onPick(SectionPick.Move(up = true)) }
        } else {
            Item(LucidePaths.ArrowUp, stringResource(R.string.section_move_up), c.foreground, "section-move-up") { onPick(SectionPick.Move(up = true)) }
        }
    }
    if (!last) {
        if (sideways) {
            Item(LucidePaths.ArrowRight, stringResource(R.string.section_move_right), c.foreground, "section-move-right") { onPick(SectionPick.Move(up = false)) }
        } else {
            Item(LucidePaths.ArrowDown, stringResource(R.string.section_move_down), c.foreground, "section-move-down") { onPick(SectionPick.Move(up = false)) }
        }
    }
    Item(LucidePaths.Trash2, stringResource(R.string.delete_section), c.destructive, "section-delete") { onPick(SectionPick.Delete) }
}

/** A row of the menu: stock M3, our icon. */
@Composable
private fun Item(icon: List<String>, label: String, ink: Color, tag: String, onClick: () -> Unit) {
    DropdownMenuItem(
        text = { Txt(label, Type.row, ink) },
        onClick = onClick,
        modifier = Modifier.testTag(tag),
        leadingIcon = { Ico(icon, ink, 18.dp) },
        contentPadding = MenuDefaults.DropdownMenuItemContentPadding,
    )
}

/**
 * A section's name in its heading while it's renamed (`SectionHeader.svelte`'s field): all of it
 * selected; Done or leaving the field saves it ([onDone] with the text), Back drops it (null).
 */
// @feature:sections.manage
@Composable
fun RowScope.SectionNameField(menus: SectionMenus, onDone: (String?) -> Unit) {
    val c = LocalColors.current
    val focus = remember { FocusRequester() }
    var focused by remember { mutableStateOf(false) }
    var ended by remember { mutableStateOf(false) }
    fun end(text: String?) {
        if (ended) return
        ended = true
        onDone(text)
    }
    BackHandler { end(null) }
    // (after a frame: the sheet's window is still giving focus back)
    LaunchedEffect(Unit) {
        withFrameNanos { }
        focus.requestFocus()
    }
    val label = stringResource(R.string.section_name)
    BasicTextField(
        value = menus.draft,
        onValueChange = { menus.draft = it },
        singleLine = true,
        textStyle = Type.section.copy(color = c.foreground),
        cursorBrush = SolidColor(c.primary),
        keyboardOptions = KeyboardOptions(capitalization = KeyboardCapitalization.Sentences, imeAction = ImeAction.Done),
        keyboardActions = KeyboardActions(onDone = { end(menus.draft.text) }),
        modifier = Modifier
            .weight(1f)
            .focusRequester(focus)
            .onFocusChanged {
                if (focused && !it.isFocused) end(menus.draft.text)
                focused = it.isFocused
            }
            .semantics { contentDescription = label }
            .testTag("section-name-field"),
    )
}
