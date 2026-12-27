package com.ensydo.nativeapp.screens.list

import androidx.compose.foundation.layout.Box
import androidx.activity.compose.BackHandler
import androidx.compose.foundation.layout.RowScope
import androidx.compose.foundation.text.BasicTextField
import androidx.compose.foundation.text.KeyboardActions
import androidx.compose.foundation.text.KeyboardOptions
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberUpdatedState
import androidx.compose.runtime.withFrameNanos
import androidx.compose.ui.focus.FocusRequester
import androidx.compose.ui.focus.focusRequester
import androidx.compose.ui.focus.onFocusChanged
import androidx.compose.ui.graphics.SolidColor
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.TextRange
import androidx.compose.ui.text.TextStyle
import androidx.compose.ui.text.input.ImeAction
import androidx.compose.ui.text.input.KeyboardCapitalization
import androidx.compose.ui.text.input.TextFieldValue
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.navigationBarsPadding
import androidx.compose.foundation.layout.padding
import androidx.compose.runtime.Composable
import androidx.compose.runtime.Stable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.setValue
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.res.pluralStringResource
import androidx.compose.ui.res.stringResource
import androidx.compose.ui.unit.dp
import com.ensydo.nativeapp.R
import com.ensydo.nativeapp.ui.EnsydoMenu
import com.ensydo.nativeapp.ui.EnsydoMenuItem
import com.ensydo.nativeapp.ui.LocalColors
import com.ensydo.nativeapp.ui.LucidePaths
import com.ensydo.nativeapp.ui.Txt
import com.ensydo.nativeapp.ui.Type
import com.ensydo.nativeapp.ui.lucide.ArrowDown
import com.ensydo.nativeapp.ui.lucide.ArrowLeft
import com.ensydo.nativeapp.ui.lucide.ArrowRight
import com.ensydo.nativeapp.ui.lucide.ListChecks
import com.ensydo.nativeapp.ui.lucide.ArrowUp
import com.ensydo.nativeapp.ui.lucide.Pencil
import com.ensydo.nativeapp.ui.lucide.Plus
import com.ensydo.nativeapp.ui.lucide.Trash2
import com.ensydo.nativeapp.ui.MenuLine
import kotlinx.coroutines.flow.Flow
import kotlinx.coroutines.flow.emptyFlow

/** What a section heading's ⋯ does; null on a page without it (a preview). */
class SectionActions(
    val rename: (id: String, name: String) -> Unit,
    val move: (id: String, up: Boolean) -> Unit,
    val delete: (id: String) -> Unit,
    /** Add section beside [beside], [before] it (left on a board) or after; null: at the end. Named [name]. */
    val add: (beside: String?, before: Boolean, name: String) -> Unit = { _, _, _ -> },
    /** The sections [add] made, as the core names them: the one this page asked for opens for renaming. */
    val added: Flow<String?> = emptyFlow(),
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
            is SectionPick.Add -> {
                adding = p.name
                actions.add(s.id, p.before, p.name)
            }
            SectionPick.Delete -> actions.delete(s.id)
        }
    }

    /** A board's + Add section (`board-end`): a new section at the list's end, named [name], to rename once made. */
    fun addAtEnd(name: String) {
        adding = name
        actions.add(null, false, name)
    }

    /** The default name of the section being added, until the core says which one it made. */
    private var adding: String? = null

    /**
     * The core made section [id] ([SectionActions.added]): the one asked for here has its name to
     * type, all of it selected (the web's `renamingSection = ahead`). Null: a lists call ended
     * without one (it failed or wrote nothing), so nothing waits to be renamed any more.
     */
    fun added(id: String?) {
        val name = adding ?: return
        adding = null
        if (id == null) return
        draft = TextFieldValue(name, TextRange(0, name.length))
        renaming = id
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
    /** Add section left ([before]) or right of a board's column, named [name]. */
    data class Add(val before: Boolean, val name: String) : SectionPick
    data object Delete : SectionPick
}

/**
 * A section's ⋯ on a phone (`SectionHeader.svelte` `menuItems` in a `MenuSheet`, here the app's
 * stock sheet): its name, then [SectionMenuItems]. Picking one closes the sheet ([onPick]).
 */
// @feature:sections.manage
@Composable
fun SectionMenu(name: String, count: Int, first: Boolean, last: Boolean, sideways: Boolean = false, adds: Boolean = false, onPick: (SectionPick) -> Unit) {
    val c = LocalColors.current
    Column(Modifier.fillMaxWidth().navigationBarsPadding().padding(start = 8.dp, end = 8.dp, bottom = 8.dp).testTag("section-menu-sheet")) {
        Txt(
            name.ifEmpty { stringResource(R.string.untitled) },
            Type.sheetTitle,
            c.foreground,
            Modifier.fillMaxWidth().padding(start = 12.dp, end = 12.dp, top = 2.dp, bottom = 8.dp),
        )
        SectionMenuItems(count, first, last, sideways, adds, onPick)
    }
}

/**
 * A section's ⋯ on a tablet (`SectionHeader.svelte`'s dropdown, off a phone): a stock Material 3
 * menu under the ⋯ it was opened from (put it in the ⋯'s box), with [SectionMenuItems].
 */
// @feature:sections.manage
@Composable
fun SectionDropdown(expanded: Boolean, count: Int, first: Boolean, last: Boolean, sideways: Boolean, adds: Boolean, onDismiss: () -> Unit, onPick: (SectionPick) -> Unit) {
    EnsydoMenu(expanded, onDismiss, Modifier.testTag("section-menu-dropdown")) {
        SectionMenuItems(count, first, last, sideways, adds, onPick)
    }
}

/**
 * A section's ⋯ choices (`SectionHeader.svelte` `menuItems`): how many open tasks it has, Rename, Move up (not the first),
 * Move down (not the last), or left and right for a board's column ([sideways]), then for a board's
 * column Add section left and right (`onaddbeside`), and Delete section.
 */
@Composable
private fun SectionMenuItems(count: Int, first: Boolean, last: Boolean, sideways: Boolean, adds: Boolean, onPick: (SectionPick) -> Unit) {
    val c = LocalColors.current
    // How many open tasks it has: the count the heading no longer shows (3KkysFsI), first, as information.
    EnsydoMenuItem(pluralStringResource(R.plurals.task_count, count, count), "section-count", icon = LucidePaths.ListChecks, enabled = false) {}
    EnsydoMenuItem(stringResource(R.string.rename_section), "section-rename", icon = LucidePaths.Pencil) { onPick(SectionPick.Rename) }
    if (!first) {
        // A board's column moves left and right (the web's `section_move_left`).
        if (sideways) {
            EnsydoMenuItem(stringResource(R.string.section_move_left), "section-move-left", icon = LucidePaths.ArrowLeft) { onPick(SectionPick.Move(up = true)) }
        } else {
            EnsydoMenuItem(stringResource(R.string.section_move_up), "section-move-up", icon = LucidePaths.ArrowUp) { onPick(SectionPick.Move(up = true)) }
        }
    }
    if (!last) {
        if (sideways) {
            EnsydoMenuItem(stringResource(R.string.section_move_right), "section-move-right", icon = LucidePaths.ArrowRight) { onPick(SectionPick.Move(up = false)) }
        } else {
            EnsydoMenuItem(stringResource(R.string.section_move_down), "section-move-down", icon = LucidePaths.ArrowDown) { onPick(SectionPick.Move(up = false)) }
        }
    }
    // (a list that can get a section: the core's `canAddSection`)
    if (sideways && adds) {
        // (named as the web's `addSection` names it, then typed over in its heading)
        val name = stringResource(R.string.add_section)
        EnsydoMenuItem(stringResource(R.string.section_add_left), "section-add-left", icon = LucidePaths.Plus) { onPick(SectionPick.Add(before = true, name)) }
        EnsydoMenuItem(stringResource(R.string.section_add_right), "section-add-right", icon = LucidePaths.Plus) { onPick(SectionPick.Add(before = false, name)) }
    }
    MenuLine()
    EnsydoMenuItem(stringResource(R.string.delete_section), "section-delete", icon = LucidePaths.Trash2, destructive = true) { onPick(SectionPick.Delete) }
}

/**
 * A section's name in its heading while it's renamed (`SectionHeader.svelte`'s field): all of it
 * selected; Done or leaving the field saves it ([onDone] with the text), Back drops it (null).
 */
// @feature:sections.manage
@Composable
fun RowScope.SectionNameField(menus: SectionMenus, onDone: (String?) -> Unit) =
    HeadingNameField(menus.draft, { menus.draft = it }, stringResource(R.string.section_name), "section-name-field", Type.listSection, onDone = onDone)

/**
 * A heading's name while it's typed (`SectionHeader.svelte`'s field: a list's section, a routine
 * category): [value] as given, focused once it shows; Done or leaving the field ends it ([onDone]
 * with the text), Back drops it (null). Labelled [label] for screen readers.
 */
@Composable
fun RowScope.HeadingNameField(
    value: TextFieldValue,
    onValueChange: (TextFieldValue) -> Unit,
    label: String,
    tag: String,
    style: TextStyle,
    /** Shown greyed while it's empty (a routine's Add description). */
    placeholder: String? = null,
    onDone: (String?) -> Unit,
) {
    val c = LocalColors.current
    val focus = remember { FocusRequester() }
    var focused by remember { mutableStateOf(false) }
    var ended by remember { mutableStateOf(false) }
    val text by rememberUpdatedState(value.text)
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
    BasicTextField(
        value = value,
        onValueChange = onValueChange,
        singleLine = true,
        textStyle = style.copy(color = c.foreground),
        cursorBrush = SolidColor(c.primary),
        keyboardOptions = KeyboardOptions(capitalization = KeyboardCapitalization.Sentences, imeAction = ImeAction.Done),
        keyboardActions = KeyboardActions(onDone = { end(text) }),
        modifier = Modifier
            .weight(1f)
            .focusRequester(focus)
            .onFocusChanged {
                if (focused && !it.isFocused) end(text)
                focused = it.isFocused
            }
            .semantics { contentDescription = label }
            .testTag(tag),
        decorationBox = { field ->
            Box {
                if (placeholder != null && value.text.isEmpty()) Txt(placeholder, style, c.mutedForeground.copy(alpha = 0.6f), maxLines = 1)
                field()
            }
        },
    )
}
