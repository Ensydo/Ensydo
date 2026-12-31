package com.ensydo.nativeapp.ui

import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.ColumnScope
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.verticalScroll
import androidx.compose.runtime.Composable
import androidx.compose.runtime.Immutable
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.graphics.Shape
import androidx.compose.ui.layout.layout
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.res.stringResource
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.heading
import androidx.compose.ui.semantics.paneTitle
import androidx.compose.ui.semantics.selected
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.style.TextAlign
import androidx.compose.ui.unit.dp
import com.ensydo.nativeapp.R
import com.ensydo.nativeapp.ui.lucide.ArrowLeft
import com.ensydo.nativeapp.ui.lucide.Check
import com.ensydo.nativeapp.ui.lucide.ChevronRight
import com.ensydo.nativeapp.ui.tokens.Radii
import kotlin.math.min

// What bottom sheets are made of: a head, and rows in groups. Grey throughout: colour only where it
// says something.

private val GAP = 2.dp

/** The corners of one of [cols] × [rows] joined surfaces: large at the group's ends, small where two meet. */
fun joinedShape(row: Int, rows: Int, col: Int = 0, cols: Int = 1): Shape {
    fun corner(end: Boolean) = if (end) Radii.radiusPage else Radii.radiusItem
    val top = row == 0
    val bottom = row == rows - 1
    val start = col == 0
    val end = col == cols - 1
    return RoundedCornerShape(topStart = corner(top && start), topEnd = corner(top && end), bottomEnd = corner(bottom && end), bottomStart = corner(bottom && start))
}

/** One row (or tile) of a sheet's menu. */
@Immutable
data class SheetAction(
    /** Its test tag. */
    val tag: String,
    val label: String,
    /** A Lucide icon (`LucidePaths.…`). */
    val icon: List<String>,
    /** The one now chosen: a check after it. */
    val checked: Boolean = false,
    val destructive: Boolean = false,
    /** It opens a page of the same sheet: an arrow after it. */
    val opens: Boolean = false,
    /** Used often: a tile on top. */
    val quick: Boolean = false,
    val onClick: () -> Unit,
)

/** A page's head: its [title], and on a page under another one ([onBack]) the arrow back; [end] stands at its end. A question's takes the [lines] it needs. */
@Composable
fun SheetHead(title: String, onBack: (() -> Unit)? = null, tag: String? = null, icon: (@Composable () -> Unit)? = null, end: (@Composable () -> Unit)? = null, lines: Int = atLarge()) {
    val c = LocalColors.current
    Row(
        // (TalkBack says the title as the sheet or its next page comes.)
        Modifier.fillMaxWidth().semantics { paneTitle = title }.heightIn(min = 48.dp).padding(start = if (onBack != null) 8.dp else 20.dp, end = 20.dp, bottom = 8.dp),
        verticalAlignment = Alignment.CenterVertically,
        horizontalArrangement = Arrangement.spacedBy(8.dp),
    ) {
        if (onBack != null) {
            val back = stringResource(R.string.action_back)
            PressBox(onClick = onBack, shape = CircleShape, modifier = Modifier.size(44.dp).testTag("page-back").semantics { contentDescription = "$back: $title" }) {
                Ico(LucidePaths.ArrowLeft, c.foreground, 22.dp)
            }
        }
        icon?.invoke()
        Txt(title, Type.section, c.foreground, Modifier.weight(1f).semantics { heading() }.then(if (tag != null) Modifier.testTag(tag) else Modifier), maxLines = lines)
        end?.invoke()
    }
}

/**
 * Done at the end of a [SheetHead], on a sheet that saves each tap and stays: it only closes. It takes
 * no more height than the title, so a head that gets one ([modifier]) doesn't move.
 */
@Composable
fun SheetDone(tag: String = "sheet-done", modifier: Modifier = Modifier, onClick: () -> Unit) {
    TextButton(
        onClick = onClick,
        modifier = modifier
            .layout { m, k ->
                val p = m.measure(k)
                val h = min(p.height, 40.dp.roundToPx())
                layout(p.width, h) { p.place(0, (h - p.height) / 2) }
            }
            .testTag(tag),
    ) { Txt(stringResource(R.string.action_done), Type.rowMedium, LocalColors.current.primaryText, maxLines = 1) }
}

/** A sheet's menu: what's used often as tiles on top, the rest of its [groups] as rows under them (empty ones are left out). */
@Composable
fun SheetMenu(groups: List<List<SheetAction>>, modifier: Modifier = Modifier) {
    val quick = groups.flatten().filter { it.quick }.take(4).takeIf { it.size > 1 }.orEmpty()
    val rest = groups.map { g -> g - quick.toSet() }.filter { it.isNotEmpty() }
    Column(
        modifier.fillMaxWidth().padding(horizontal = 12.dp),
        verticalArrangement = Arrangement.spacedBy(10.dp),
    ) {
        if (quick.isNotEmpty()) {
            ButtonRow(Modifier.fillMaxWidth()) {
                for (a in quick) Tile(a)
            }
        }
        rest.forEach { g ->
            Column(verticalArrangement = Arrangement.spacedBy(GAP)) {
                g.forEachIndexed { i, a -> ActionRow(a, joinedShape(i, g.size)) }
            }
        }
    }
}

/** [SheetMenu] under a sheet's head: it scrolls where it doesn't fit. */
@Composable
internal fun ColumnScope.MenuGroups(groups: List<List<SheetAction>>, tag: String) {
    Column(Modifier.weight(1f, fill = false).fillMaxWidth().verticalScroll(rememberScrollState()).padding(bottom = 16.dp).testTag(tag)) {
        SheetMenu(groups)
    }
}

@Composable
private fun ActionRow(a: SheetAction, shape: Shape) {
    val c = LocalColors.current
    PressBox(
        onClick = a.onClick,
        modifier = Modifier.fillMaxWidth().semantics { if (a.checked) selected = true }.testTag(a.tag),
        shape = shape,
        fill = c.item,
        contentAlignment = Alignment.CenterStart,
    ) {
        Row(
            Modifier.fillMaxWidth().heightIn(min = 56.dp).padding(horizontal = 16.dp, vertical = 6.dp),
            verticalAlignment = Alignment.CenterVertically,
            horizontalArrangement = Arrangement.spacedBy(14.dp),
        ) {
            Ico(a.icon, if (a.destructive) c.destructive else c.mutedForeground, 22.dp)
            Txt(a.label, Type.rowTitle, if (a.destructive) c.destructive else c.foreground, Modifier.weight(1f), maxLines = 1)
            if (a.checked) Ico(LucidePaths.Check, c.primaryText, 20.dp)
            if (a.opens) Ico(LucidePaths.ChevronRight, c.mutedForeground, 18.dp)
        }
    }
}

/** An action as a tile: the icon over its name, on two lines where it needs them. */
@Composable
private fun Tile(a: SheetAction) {
    val c = LocalColors.current
    PressBox(
        onClick = a.onClick,
        modifier = Modifier.heightIn(min = 84.dp).testTag(a.tag),
        shape = RoundedCornerShape(Radii.radiusPage),
        fill = c.item,
        contentAlignment = Alignment.TopCenter,
    ) {
        Column(
            Modifier.padding(start = 4.dp, end = 4.dp, top = 14.dp, bottom = 10.dp),
            horizontalAlignment = Alignment.CenterHorizontally,
            verticalArrangement = Arrangement.spacedBy(6.dp),
        ) {
            Ico(a.icon, if (a.destructive) c.destructive else c.foreground, 24.dp)
            Txt(a.label, Type.rowMeta, c.foreground, maxLines = atLarge(usual = 2), align = TextAlign.Center)
        }
    }
}
