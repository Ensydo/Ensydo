package com.ensydo.nativeapp.ui

import android.content.res.Configuration
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.PaddingValues
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.material3.ExperimentalMaterial3Api
import androidx.compose.material3.SegmentedButton
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.res.stringResource
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.input.ImeAction
import androidx.compose.ui.text.input.KeyboardCapitalization
import androidx.compose.ui.tooling.preview.Preview
import androidx.compose.ui.unit.dp
import com.ensydo.nativeapp.R
import com.ensydo.nativeapp.core.BrowseArea
import com.ensydo.nativeapp.core.BrowseTemplate
import kotlinx.coroutines.launch
import kotlinx.coroutines.sync.Mutex
import kotlinx.coroutines.sync.withLock

/**
 * New list and Edit list (the web's ListEditor): the icon's tile beside the name, and for a new
 * list whether it's a list, a board or a notebook ([LIST_KINDS]). [name] is the list's name when editing, null for a new
 * list; [color] and [icon] are what it starts with (a new list's colour is the core's
 * `freshColor`). The tile opens the second page, Icon and colour, as the web's phone sheet does;
 * its swatches and what a pick makes of the colour are the core's ([colors]), and the colour is
 * saved as it comes (a custom one as `hue:200`, `hue:200:soft`).
 */
// @feature:lists.create @feature:lists.edit
@OptIn(ExperimentalMaterial3Api::class)
@Composable
fun ListEditBody(
    name: String?,
    color: String? = null,
    icon: String? = null,
    colors: ColorPicker = CoreColorPicker,
    /** New area and Edit area (the web's ListEditor for an area): its words, no list-or-board. */
    area: Boolean = false,
    /** The templates a new list can be made from (the core's Browse `templates`). */
    templates: List<BrowseTemplate> = emptyList(),
    /** The areas a new list can go in ([newListAreas]); its Area row shows while there are two or more. */
    areas: List<BrowseArea> = emptyList(),
    /** The area a new list starts in (the area page shown), else the first of [areas]. */
    startArea: String? = null,
    /**
     * Edit list: its tasks show its colour in mixed views (the core's Browse `marked`), the switch
     * "Show the list colour on its tasks" starts from it; null: no switch (a new list, an area).
     */
    marked: Boolean? = null,
    /**
     * [kind]: what a new list shows as, one of [LIST_KINDS] (`list` for an edit or an area).
     * [template]: the template a new list is made from, null for an empty one. [into]: the area it
     * goes in (the Area row's, else [startArea]), null for none (the web's `newList` `into`).
     * [mark]: the switch as saved (the core's Edit `marked`), null where there's none or it wasn't changed.
     * [name]: null for an edit that didn't change it.
     */
    onSave: (name: String?, kind: String, color: Picked?, icon: Picked?, template: String?, into: String?, mark: Boolean?) -> Unit,
) {
    val creating = name == null
    var text by rememberSaveable { mutableStateOf(name.orEmpty()) }
    var kind by rememberSaveable { mutableStateOf("list") }
    var colour by rememberSaveable { mutableStateOf(color) }
    var glyph by rememberSaveable { mutableStateOf(icon) }
    var mark by rememberSaveable { mutableStateOf(marked) }
    var template by rememberSaveable { mutableStateOf<String?>(null) }
    // (The first area: where a list without one shows)
    var into by rememberSaveable { mutableStateOf(areas.firstOrNull { it.id == startArea }?.id ?: areas.firstOrNull()?.id) }
    var picking by rememberSaveable { mutableStateOf(false) }
    // As the sheet opened: what's shown may change on another device meanwhile.
    val openedName by rememberSaveable { mutableStateOf(name.orEmpty()) }
    val openedColour by rememberSaveable { mutableStateOf(color) }
    val openedGlyph by rememberSaveable { mutableStateOf(icon) }
    val openedMark by rememberSaveable { mutableStateOf(marked) }
    // The core's swatches for the colour held, asked for when the sheet opens (off the main thread,
    // as the picker does), so the second page has them; a pick's answer brings the next colour's.
    var choice by remember { mutableStateOf<ColorChoice?>(null) }
    val scope = rememberCoroutineScope()
    // One pick at a time, in order, each on the colour the one before left (a quick second pick
    // waits for the first's answer).
    val picks = remember { Mutex() }
    LaunchedEffect(colour) {
        if (choice?.takeIf { it.color == colour } == null) choice = colors.pick(colour, null)
    }
    if (picking) {
        ListLookPage(colour, choice?.panel, glyph, { pick ->
            scope.launch {
                picks.withLock {
                    val next = colors.pick(colour, pick)
                    choice = next
                    colour = next.color
                }
            }
        }, { glyph = it }) { picking = false }
        return
    }
    // Only what was changed: a list the sheet couldn't read the looks of keeps them, and
    // another device's switch stays as it set it.
    val done = {
        onSave(
            text.takeIf { creating || it.trim() != openedName.trim() },
            if (creating && !area) kind else "list",
            // (A new list left with its colour gets the next free one, so the one shown when that has moved on.)
            Picked(colour).takeIf { colour != if (creating) color else openedColour },
            Picked(glyph).takeIf { glyph != openedGlyph },
            template,
            if (areas.size > 1) into else startArea,
            mark.takeIf { it != openedMark },
        )
    }
    Column(Modifier.testTag((if (area) "area-" else "list-") + if (creating) "new" else "edit")) {
        val title = when {
            area -> if (creating) R.string.new_area else R.string.area_edit
            else -> if (creating) R.string.new_list else R.string.list_edit
        }
        SheetHead(stringResource(title))
        SheetGroups(bottom = 4.dp) {
            SheetGroup {
                NameAndLook(text, { text = it }, colour, glyph, onLook = { picking = true }, onDone = done)
            }
            if (creating && !area) SheetGroup {
                KindPick(kind) { k ->
                    // Picking a kind takes its icon, unless another was chosen already (the web's `pickKind`).
                    val picked = templates.firstOrNull { it.id == template }
                    if (glyph == startIcon(kind, picked, icon)) glyph = startIcon(k, picked, icon)
                    kind = k
                }
            }
            val asksArea = creating && !area && areas.size > 1
            // @feature:tasks.templates
            val asksTemplate = creating && !area && templates.isNotEmpty()
            if (asksArea || asksTemplate) SheetGroup {
                if (asksArea) AreaPick(areas, into, Modifier.fillMaxWidth()) { into = it }
                if (asksTemplate) TemplatePick(templates, template, Modifier.fillMaxWidth()) { id ->
                    // Picking one takes its icon and colour, unless others were chosen already (the web's `pickTemplate`).
                    val before = templates.firstOrNull { it.id == template }
                    val next = templates.firstOrNull { it.id == id }
                    if (glyph == startIcon(kind, before, icon)) glyph = startIcon(kind, next, icon)
                    if (colour == (before?.color ?: openedColour)) colour = next?.color ?: openedColour
                    template = id
                }
            }
            // Its tasks show its colour in Today and other mixed views (the web's ListEditor
            // `list-mark-tasks`); needs a colour.
            // @feature:lists.color-on-tasks
            mark?.let { on ->
                SheetGroup(inside = PaddingValues()) {
                    SwitchRow(stringResource(R.string.list_mark_tasks), on, "list-mark-tasks", enabled = colour != null || marked == true, inset = 14.dp) { mark = it }
                }
            }
        }
        val save = when {
            !creating -> R.string.action_save
            area -> R.string.area_create
            else -> R.string.list_create
        }
        PrimaryButton(stringResource(save), "list-save", onClick = done)
    }
}

/** The name, with the icon in its colour before it: a tap on that opens the second page. */
@Composable
private fun NameAndLook(name: String, onName: (String) -> Unit, color: String?, glyph: String?, onLook: () -> Unit, onDone: () -> Unit) {
    Row(verticalAlignment = Alignment.Bottom, horizontalArrangement = Arrangement.spacedBy(10.dp)) {
        val look = stringResource(R.string.icon_and_colour)
        PressBox(
            onClick = onLook,
            modifier = Modifier
                .padding(bottom = 5.dp)
                .size(TILE)
                .semantics { contentDescription = look }
                .testTag("list-icon-button"),
            shape = RoundedCornerShape(EnsydoTokens.radius.control),
            fill = LocalColors.current.fillQuiet,
        ) { ListMark(inbox = false, color = color, glyph = storedGlyph(glyph), size = 22.dp) }
        SheetField(
            stringResource(R.string.name),
            name,
            onName,
            tag = "list-name",
            ime = ImeAction.Done,
            capitals = KeyboardCapitalization.Sentences,
            modifier = Modifier.weight(1f),
            // The keyboard's Done saves, as Enter in the web's form does.
            onDone = onDone,
            inset = 0.dp,
        )
    }
}

/** What a new list shows as, and what that is for (the web's `list-kind-explain`). */
@Composable
private fun KindPick(kind: String, onPick: (String) -> Unit) {
    Segments {
        val labels = listOf(R.string.layout_list, R.string.layout_board, R.string.layout_notebook)
        LIST_KINDS.zip(labels).forEach { (k, label) ->
            SegmentedButton(
                selected = kind == k,
                onClick = { onPick(k) },
                shape = CircleShape,
                modifier = Modifier.testTag("list-kind-$k"),
                colors = segmentColors(),
            ) { Text(stringResource(label)) }
        }
    }
    val explain = when (kind) {
        "board" -> R.string.list_kind_board_explain
        "notebook" -> R.string.list_kind_notebook_explain
        else -> R.string.list_kind_list_explain
    }
    Txt(
        stringResource(explain) + " " + stringResource(R.string.list_kind_later),
        Type.meta,
        LocalColors.current.mutedForeground,
        Modifier.padding(horizontal = 4.dp).testTag("list-kind-explain"),
        maxLines = 3,
    )
}

/** The second page: the colour, then the icon drawn in it; Done goes back to the name. */
@Composable
private fun ListLookPage(
    color: String?,
    panel: ColorPanel?,
    icon: String?,
    onColor: (ColorPick) -> Unit,
    onIcon: (String?) -> Unit,
    onDone: () -> Unit,
) {
    val c = LocalColors.current
    Column(Modifier.testTag("list-icon-sheet")) {
        SheetHead(stringResource(R.string.icon_and_colour))
        SheetGroups(bottom = 4.dp) {
            if (panel != null) SheetGroup { ColorSwatches(panel, onPick = onColor) }
            SheetGroup { IconChooser(icon, if (color == null) c.foreground else c.tint(color), onIcon) }
        }
        PrimaryButton(stringResource(R.string.picker_done), "list-icon-done", onClick = onDone)
    }
}

/** The icon a board starts with (the web's `BOARD_ICON`); a list starts with none, the list's. */
internal const val BOARD_ICON = "lucide:square-kanban"

/** The icon a notebook starts with (the web's `NOTEBOOK_ICON`). */
internal const val NOTEBOOK_ICON = "lucide:notebook-pen"

/** What a new list can show as (the web's `ListKind`): a notebook is this device's look of a list (notes.notebook). */
internal val LIST_KINDS = listOf("list", "board", "notebook")

/** The icon a new list starts with (the web's ListEditor `startIcon`): its template's, else its kind's, else [start]. */
internal fun startIcon(kind: String, template: BrowseTemplate?, start: String?): String? =
    template?.icon ?: (when (kind) { "board" -> BOARD_ICON; "notebook" -> NOTEBOOK_ICON; else -> null }) ?: start

/** A colour or icon picked in the sheet ([value] null: none, the default icon). */
@JvmInline
value class Picked(val value: String?)

/** A stored icon (`lucide:house`, `emoji:🏡`) as the tile draws it; none: the list's. */
internal fun storedGlyph(stored: String?): ListGlyph? = when {
    stored == null -> null
    stored.startsWith("emoji:") -> ListGlyph.Emoji(stored.removePrefix("emoji:"))
    else -> lucideGlyph(stored.removePrefix("lucide:"))
}

/** The tile's side: the name field's height. */
private val TILE = 44.dp

@Preview(name = "Light", widthDp = 412, showBackground = true)
@Preview(name = "Dark", widthDp = 412, showBackground = true, uiMode = Configuration.UI_MODE_NIGHT_YES)
@Composable
private fun ListEditBodyPreview() {
    val colors = object : ColorPicker {
        override suspend fun pick(color: String?, change: ColorPick?) = ColorChoice(color, ColorPanel(color == null, emptyList(), null))
    }
    EnsydoTheme { ListEditBody(null, "teal", "lucide:house", colors) { _, _, _, _, _, _, _ -> } }
}
