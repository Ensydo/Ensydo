package com.ensydo.nativeapp.ui

import androidx.compose.foundation.background
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.ColumnScope
import androidx.compose.foundation.layout.IntrinsicSize
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxHeight
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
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
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.Shape
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.res.stringResource
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.heading
import androidx.compose.ui.semantics.paneTitle
import androidx.compose.ui.semantics.selected
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.style.TextAlign
import androidx.compose.ui.unit.Dp
import androidx.compose.ui.unit.dp
import com.ensydo.nativeapp.R
import com.ensydo.nativeapp.ui.lucide.ArrowLeft
import com.ensydo.nativeapp.ui.lucide.Check
import com.ensydo.nativeapp.ui.lucide.ChevronRight
import com.ensydo.nativeapp.ui.tokens.Radii

// What bottom sheets are made of: a head, and rows in groups. How they look is still being picked
// (DevSwitches.Sheets, asbqt29T); with the switch off the sheets are drawn as they were.

/** The looks to pick from. */
enum class SheetLook {
    /** Rows on a tone of their own, joined into rounded groups, each icon in a soft tile of its colour. */
    Groups,

    /** The web's phone menu: quiet rows straight on the sheet, muted icons, a line before what deletes. */
    Quiet,

    /** What's used most as tiles on top, the rest in groups under them. Grey throughout: colour only where it says something. */
    Tiles;

    /** Each icon in a colour of its own. */
    val colourful get() = this == Groups

    /** The rows and tiles join into groups. */
    val joined get() = this != Quiet
}

/** The look picked in Settings › Developer (D, E and F are C with another task menu, [menuOrder]); off: C. */
@Composable
fun sheetLook(): SheetLook =
    devPick(DevSwitches.Sheets)?.let { p -> SheetLook.entries.getOrNull(DevSwitches.Sheets.options.indexOf(p)) } ?: SheetLook.Tiles

/** A sheet's corners in [look]: the joined groups' sheet is rounder, as its groups are. */
fun sheetRadius(look: SheetLook?): Dp = if (look?.joined == true) Radii.radius4xl else EnsydoTokens.radius.sheet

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
    /** The icon's colour; null: muted. */
    val ink: Color? = null,
    /** The icon is drawn filled (a flag). */
    val filled: Boolean = false,
    /** The one now chosen: a check after it. */
    val checked: Boolean = false,
    val destructive: Boolean = false,
    /** It opens a page of the same sheet: an arrow after it. */
    val opens: Boolean = false,
    /** Used often: a tile on top in [SheetLook.Tiles]. */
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

/** A sheet's menu in [look]: its [groups] of rows, top to bottom (empty ones are left out). */
@Composable
fun SheetMenu(look: SheetLook, groups: List<List<SheetAction>>, modifier: Modifier = Modifier) {
    val c = LocalColors.current
    val quick = if (look == SheetLook.Tiles) groups.flatten().filter { it.quick }.take(4).takeIf { it.size > 1 }.orEmpty() else emptyList()
    val rest = groups.map { g -> g - quick.toSet() }.filter { it.isNotEmpty() }
    Column(
        modifier.fillMaxWidth().padding(horizontal = if (look.joined) 12.dp else 8.dp),
        verticalArrangement = Arrangement.spacedBy(if (look.joined) 10.dp else 0.dp),
    ) {
        if (quick.isNotEmpty()) {
            Row(Modifier.fillMaxWidth().height(IntrinsicSize.Max), horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                for (a in quick) Tile(a, Modifier.weight(1f).fillMaxHeight())
            }
        }
        rest.forEach { g ->
            // The one line the web's menu has: before what deletes.
            if (!look.joined && g !== rest.first() && g.any { it.destructive }) {
                MenuLine()
            }
            Column(verticalArrangement = Arrangement.spacedBy(if (look.joined) GAP else 0.dp)) {
                g.forEachIndexed { i, a -> ActionRow(a, look, if (look.joined) joinedShape(i, g.size) else RoundedCornerShape(EnsydoTokens.radius.control)) }
            }
        }
    }
}

/** [SheetMenu] under a sheet's head: it scrolls where it doesn't fit. */
@Composable
internal fun ColumnScope.MenuGroups(groups: List<List<SheetAction>>, tag: String) {
    Column(Modifier.weight(1f, fill = false).fillMaxWidth().verticalScroll(rememberScrollState()).padding(bottom = 16.dp).testTag(tag)) {
        SheetMenu(SheetLook.Tiles, groups)
    }
}

@Composable
private fun ActionRow(a: SheetAction, look: SheetLook, shape: Shape) {
    val c = LocalColors.current
    // Quiet unless the colour says something: a flag's, or what deletes.
    val ink = if (a.destructive) c.destructive else a.ink?.takeIf { look.colourful || a.filled } ?: c.mutedForeground
    PressBox(
        onClick = a.onClick,
        modifier = Modifier.fillMaxWidth().semantics { if (a.checked) selected = true }.testTag(a.tag),
        shape = shape,
        fill = if (look.joined) c.item else Color.Transparent,
        contentAlignment = Alignment.CenterStart,
    ) {
        Row(
            Modifier.fillMaxWidth().heightIn(min = if (look.joined) 56.dp else 48.dp).padding(horizontal = if (look == SheetLook.Tiles) 16.dp else 12.dp, vertical = 6.dp),
            verticalAlignment = Alignment.CenterVertically,
            horizontalArrangement = Arrangement.spacedBy(if (look.joined) 14.dp else 12.dp),
        ) {
            when (look) {
                SheetLook.Groups -> IconTile(a.icon, ink, a.filled)
                SheetLook.Quiet -> Ico(a.icon, ink, 18.dp, fillAlpha = if (a.filled) 1f else 0f)
                SheetLook.Tiles -> Ico(a.icon, ink, 22.dp, fillAlpha = if (a.filled) 1f else 0f)
            }
            Txt(a.label, if (look.joined) Type.rowTitle else Type.row, if (a.destructive) c.destructive else c.foreground, Modifier.weight(1f), maxLines = 1)
            if (a.checked) Ico(LucidePaths.Check, c.primaryText, 20.dp)
            if (a.opens) Ico(LucidePaths.ChevronRight, c.mutedForeground, 18.dp)
        }
    }
}

/** An icon on a soft tile of its own colour. */
@Composable
fun IconTile(icon: List<String>, ink: Color, filled: Boolean = false, size: Dp = 36.dp) {
    Box(
        Modifier.size(size).background(ink.copy(alpha = if (LocalColors.current.dark) 0.18f else 0.12f), RoundedCornerShape(EnsydoTokens.radius.tile)),
        contentAlignment = Alignment.Center,
    ) { Ico(icon, ink, size * 0.55f, fillAlpha = if (filled) 1f else 0f) }
}

/** An action as a tile: the icon over its name, on two lines where it needs them. */
@Composable
private fun Tile(a: SheetAction, modifier: Modifier) {
    val c = LocalColors.current
    val ink = if (a.destructive) c.destructive else a.ink?.takeIf { a.filled } ?: c.foreground
    PressBox(
        onClick = a.onClick,
        modifier = modifier.heightIn(min = 84.dp).testTag(a.tag),
        shape = RoundedCornerShape(Radii.radiusPage),
        fill = c.item,
        contentAlignment = Alignment.TopCenter,
    ) {
        Column(
            Modifier.padding(start = 4.dp, end = 4.dp, top = 14.dp, bottom = 10.dp),
            horizontalAlignment = Alignment.CenterHorizontally,
            verticalArrangement = Arrangement.spacedBy(6.dp),
        ) {
            Ico(a.icon, ink, 24.dp, fillAlpha = if (a.filled) 1f else 0f)
            Txt(a.label, Type.rowMeta, c.foreground, maxLines = 2, align = TextAlign.Center)
        }
    }
}
