package com.ensydo.nativeapp.ui

import androidx.compose.foundation.background
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.ColumnScope
import androidx.compose.foundation.layout.PaddingValues
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.RowScope
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.ScrollState
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.verticalScroll
import androidx.compose.runtime.Composable
import androidx.compose.runtime.Immutable
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.alpha
import androidx.compose.ui.draw.clip
import androidx.compose.ui.graphics.Shape
import androidx.compose.ui.platform.LocalConfiguration
import androidx.compose.ui.platform.LocalDensity
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.semantics.disabled
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.semantics.role
import androidx.compose.ui.semantics.selected
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.semantics.toggleableState
import androidx.compose.ui.state.ToggleableState
import androidx.compose.ui.text.style.TextAlign
import androidx.compose.ui.unit.Dp
import androidx.compose.ui.unit.dp
import com.ensydo.nativeapp.ui.lucide.Check
import com.ensydo.nativeapp.ui.lucide.ChevronRight

// What a task's sub-menus are made of (wM1LjWFu, docs/decisions/a-task-sub-menu-is-a-page-of-its-menu.md):
// the same body is a page of the ⋯ menu's sheet, or a sheet of its own from a chip on the card.

/** How a [SheetPageBody] is left. */
@Immutable
class SheetNav(
    /** One level up (the arrow); null: there's nothing above it. */
    val back: (() -> Unit)?,
    /** Something was picked that leaves nothing more to pick: one level up, or closed. */
    val done: () -> Unit,
    /** The whole sheet closes: the work goes on elsewhere. */
    val close: () -> Unit,
    /** Task `id` opens in place of the one whose menu this is, once that one's card has closed. */
    val openTask: (id: String) -> Unit = {},
)

/** One page of a sheet: its head and what's picked on it. Each tap is saved at once; there's no ✓ and no Save. */
typealias SheetPageBody = @Composable ColumnScope.(SheetNav) -> Unit

/** [body] as a sheet of its own (its chip was tapped): no arrow, and a pick that ends it closes it. */
@Composable
fun PageSheet(visible: Boolean, onDismiss: () -> Unit, half: Boolean = false, body: SheetPageBody) {
    EnsydoSheet(visible = visible, onDismiss = onDismiss, half = half) { body(SheetNav(null, onDismiss, onDismiss)) }
}

/** A row to pick, or one that opens a page. */
@Immutable
class PickRow(
    /** Its test tag. */
    val tag: String,
    val label: String,
    /** A quieter line under the label. */
    val note: String? = null,
    /** The note's test tag. */
    val noteTag: String? = null,
    /** What's set, after the label. */
    val value: String? = null,
    /** The one now chosen: a check. */
    val checked: Boolean = false,
    /** For a row that switches something on and off, what TalkBack says it is; null: one of several, said as selected when [checked]. */
    val state: ToggleableState? = null,
    /** One of several of which one is always chosen: TalkBack says it's a radio button, and which it isn't, too. */
    val choice: Boolean = false,
    /** Something new waits there: a dot after it. */
    val dot: Boolean = false,
    /** It opens a page: an arrow after it. */
    val opens: Boolean = false,
    /** Its label in the accent colour: what was typed reads as this. */
    val lit: Boolean = false,
    /** False: greyed out, in its place. */
    val enabled: Boolean = true,
    /** What stands before the label, 22 dp wide. */
    val icon: (@Composable () -> Unit)? = null,
    /** A quiet mark at its end, before the check (a list with others in it). */
    val end: (@Composable () -> Unit)? = null,
    val onClick: () -> Unit,
)

/** A row's [icon], muted. */
internal fun rowIcon(icon: List<String>, size: Dp = 22.dp): @Composable () -> Unit = { Ico(icon, LocalColors.current.mutedForeground, size) }

/** [rows] that belong together, joined into one rounded group. */
@Composable
fun PickGroup(rows: List<PickRow>, modifier: Modifier = Modifier) {
    if (rows.isEmpty()) return
    Column(modifier.fillMaxWidth(), verticalArrangement = Arrangement.spacedBy(PICK_GAP)) {
        rows.forEachIndexed { i, r -> PickRowView(r, joinedShape(i, rows.size)) }
    }
}

/** Between two rows of a group. */
internal val PICK_GAP = 2.dp

/** One row on its own surface (for a lazy list; else [PickGroup]). */
@Composable
fun PickRowView(r: PickRow, shape: Shape, modifier: Modifier = Modifier) {
    val c = LocalColors.current
    // No room for the value beside the label (large text): under it, whole.
    val narrow = LocalConfiguration.current.screenWidthDp < NARROW * LocalDensity.current.fontScale
    val lines = if (narrow) Int.MAX_VALUE else 2
    val value: @Composable (Modifier) -> Unit = { m ->
        if (!r.value.isNullOrEmpty()) Txt(r.value, Type.body, c.mutedForeground, m.testTag(r.tag + "-value"), maxLines = lines, align = if (narrow) TextAlign.Unspecified else TextAlign.End)
    }
    ItemRow(
        shape,
        modifier.testTag(r.tag).semantics {
            if (r.state != null) toggleableState = r.state else if (r.checked || r.choice) selected = r.checked
            if (r.choice) role = Role.RadioButton
            if (!r.enabled) disabled()
        },
        r.enabled,
        r.onClick,
    ) {
        r.icon?.let { Box(Modifier.width(22.dp), contentAlignment = Alignment.Center) { it() } }
        Column(Modifier.weight(1f)) {
            Txt(r.label, Type.rowTitle, if (r.lit) c.primaryText else c.foreground, maxLines = lines)
            if (narrow) value(Modifier)
            if (!r.note.isNullOrEmpty()) Txt(r.note, Type.rowMeta, c.mutedForeground, if (r.noteTag != null) Modifier.testTag(r.noteTag) else Modifier, maxLines = lines)
        }
        // (A long one gives way to the label, not the other way round. It fills its half: at the row's end, whatever its length.)
        if (!narrow && !r.value.isNullOrEmpty()) value(Modifier.weight(1f))
        if (r.dot) Box(Modifier.size(8.dp).background(c.primary, CircleShape).testTag(r.tag + "-dot"))
        r.end?.invoke()
        if (r.checked) Ico(LucidePaths.Check, c.primaryText, 20.dp)
        if (r.opens) Ico(LucidePaths.ChevronRight, c.mutedForeground, 18.dp)
    }
}

/** A row's surface in a sheet ([joinedShape] for its place in its group), [content] on it; no [onClick]: its parts are what's tapped. */
@Composable
internal fun ItemRow(shape: Shape, modifier: Modifier = Modifier, enabled: Boolean = true, onClick: (() -> Unit)?, content: @Composable RowScope.() -> Unit) {
    val c = LocalColors.current
    val row: @Composable () -> Unit = {
        Row(
            Modifier.fillMaxWidth().alpha(if (enabled) 1f else 0.38f).heightIn(min = 52.dp).padding(horizontal = 16.dp, vertical = 6.dp),
            verticalAlignment = Alignment.CenterVertically,
            horizontalArrangement = Arrangement.spacedBy(14.dp),
            content = content,
        )
    }
    if (onClick == null) Box(modifier.fillMaxWidth().background(c.item, shape)) { row() }
    else PressBox(onClick = onClick, enabled = enabled, modifier = modifier.fillMaxWidth(), shape = shape, fill = c.item, contentAlignment = Alignment.CenterStart) { row() }
}

/** What a sheet holds under its head: its groups, which scroll where they don't fit; what stands under them (the main button) stays. */
@Composable
internal fun ColumnScope.SheetGroups(modifier: Modifier = Modifier, bottom: Dp = 16.dp, scroll: ScrollState = rememberScrollState(), content: @Composable ColumnScope.() -> Unit) {
    Column(
        Modifier.weight(1f, fill = false).fillMaxWidth().verticalScroll(scroll).padding(start = 12.dp, end = 12.dp, bottom = bottom).then(modifier),
        verticalArrangement = Arrangement.spacedBy(10.dp),
        content = content,
    )
}

/** One of a sheet's groups that isn't rows (fields, a switch, a choice): its surface and the room inside. */
@Composable
internal fun SheetGroup(modifier: Modifier = Modifier, inside: PaddingValues = PaddingValues(horizontal = 14.dp, vertical = 10.dp), content: @Composable ColumnScope.() -> Unit) {
    Column(
        modifier.fillMaxWidth().background(LocalColors.current.item, joinedShape(0, 1)).padding(inside),
        verticalArrangement = Arrangement.spacedBy(8.dp),
        content = content,
    )
}

/** Settings' own rows (a switch, an action, a choice) joined into one group, as [PickGroup]'s are; null: left out. */
@Composable
internal fun SheetRows(vararg rows: (@Composable ColumnScope.() -> Unit)?, modifier: Modifier = Modifier) {
    val shown = listOfNotNull(*rows)
    val c = LocalColors.current
    Column(modifier.fillMaxWidth(), verticalArrangement = Arrangement.spacedBy(PICK_GAP)) {
        shown.forEachIndexed { i, row -> Column(Modifier.fillMaxWidth().clip(joinedShape(i, shown.size)).background(c.item), content = row) }
    }
}

/** A page: its head ([title], with the arrow where there's a menu above) and [content], which scrolls where it doesn't fit. */
@Composable
fun ColumnScope.PickPage(title: String, tag: String, nav: SheetNav, content: @Composable ColumnScope.() -> Unit) {
    SheetHead(title, onBack = nav.back, tag = tag)
    SheetGroups(content = content)
}
