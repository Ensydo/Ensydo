package com.ensydo.nativeapp.ui

import androidx.compose.animation.core.Animatable
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.IntrinsicSize
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxHeight
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.lazy.LazyListScope
import androidx.compose.foundation.lazy.itemsIndexed
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material3.DropdownMenu
import androidx.compose.material3.DropdownMenuItem
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.Immutable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.key
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberUpdatedState
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.graphics.Shape
import androidx.compose.ui.graphics.graphicsLayer
import androidx.compose.ui.platform.LocalDensity
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.res.stringResource
import androidx.compose.ui.semantics.clearAndSetSemantics
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.selected
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.semantics.toggleableState
import androidx.compose.ui.state.ToggleableState
import androidx.compose.ui.text.style.TextAlign
import androidx.compose.ui.unit.Dp
import androidx.compose.ui.unit.dp
import com.ensydo.nativeapp.R
import com.ensydo.nativeapp.screens.bar.BarChoice
import com.ensydo.nativeapp.screens.bar.BarModel
import com.ensydo.nativeapp.screens.bar.BarRow
import com.ensydo.nativeapp.screens.bar.ChoiceKind
import com.ensydo.nativeapp.ui.lucide.Pencil
import com.ensydo.nativeapp.ui.lucide.Plus
import com.ensydo.nativeapp.ui.lucide.Star

/**
 * Browse's favourite places (the new navigation's; [BarModel.favourites]): [cells] in their order,
 * what else can be one ([choices], the core's rows), the place shown now ([current]), and what's
 * done with them: [open] one and [set] ([BarModel.withFavourite]: adds, changes, takes out).
 */
@Immutable
class BrowseFavourites(
    val cells: List<BarChoice>,
    val choices: List<BarRow> = emptyList(),
    val current: String? = null,
    val open: (BarChoice) -> Unit = {},
    val set: (was: String?, value: String?) -> Unit = { _, _ -> },
) {
    fun has(value: String) = cells.any { it.value == value }

    val full get() = cells.size >= BarModel.FAVOURITES
}

/** The gap between joined cells. */
private val JOIN = 2.dp

/** What stands in for Browse's lists: another place for a favourite, or every place with its star. */
@Immutable
internal sealed interface FavouritePage {
    data class Change(val was: BarChoice) : FavouritePage

    data object Stars : FavouritePage
}

/**
 * The favourites over Browse's lists, scrolling with them: up to five equal cells, joined, each
 * its icon over its name, the last one Add; with all five a narrow pencil in its place, with none
 * one flat cell across. They open the stars ([onStars]). Large text puts three in a row. Holding a
 * favourite offers another place for it ([onChange]) or takes it out.
 */
// @feature:views.browse-favourites
@Composable
internal fun FavouritesRow(favourites: BrowseFavourites, onStars: () -> Unit, onChange: (BarChoice) -> Unit) {
    // (Not before the core's first model: it isn't known yet whether there are any.)
    if (favourites.choices.isEmpty() && favourites.cells.isEmpty()) return
    val across = if (LocalDensity.current.fontScale >= 1.5f) 3 else BarModel.FAVOURITES
    val full = favourites.full
    // (null: Add.)
    val rows = (if (full) favourites.cells else favourites.cells + null).chunked(across)
    // One added while the row shows grows in.
    val known = remember { favourites.cells.mapTo(HashSet()) { it.value } }
    Column(Modifier.fillMaxWidth().padding(bottom = 10.dp).testTag("browse-favourites"), verticalArrangement = Arrangement.spacedBy(JOIN)) {
        if (favourites.cells.isEmpty()) {
            LoneCell(onStars)
        } else {
            rows.forEachIndexed { r, row ->
                val pencil = full && r == rows.lastIndex
                val cols = if (pencil) row.size + 1 else row.size
                Row(Modifier.height(IntrinsicSize.Min), horizontalArrangement = Arrangement.spacedBy(JOIN)) {
                    row.forEachIndexed { n, choice ->
                        val shape = joinedShape(r, rows.size, n, cols)
                        val place = Modifier.weight(1f).fillMaxHeight()
                        if (choice == null) {
                            AddCell(shape, place, onStars)
                        } else {
                            key(choice.value) { Cell(favourites, choice, shape, place.growsIn(known.add(choice.value))) { onChange(choice) } }
                        }
                    }
                    if (pencil) PencilCell(joinedShape(r, rows.size, cols - 1, cols), onStars)
                }
            }
        }
    }
}

/** Fades and grows in when it's [new] as it first shows. */
@Composable
private fun Modifier.growsIn(new: Boolean): Modifier {
    val motion = LocalMotion.current
    val at = remember { Animatable(if (new) 0f else 1f) }
    LaunchedEffect(at) { at.animateTo(1f, motion.tween(EnsydoTokens.duration.open, easing = Ease.Out)) }
    return graphicsLayer {
        alpha = at.value
        scaleX = 0.8f + 0.2f * at.value
        scaleY = scaleX
    }
}

/** No favourite yet: one flat cell says what goes here. */
@Composable
private fun LoneCell(onClick: () -> Unit) {
    val c = LocalColors.current
    PressBox(onClick, Modifier.fillMaxWidth().heightIn(min = 48.dp).testTag("favourites-add"), RoundedCornerShape(EnsydoTokens.radius.control), c.tileFill, contentAlignment = Alignment.CenterStart) {
        Row(Modifier.padding(horizontal = BrowseEdge.START, vertical = 6.dp), verticalAlignment = Alignment.CenterVertically) {
            Ico(LucidePaths.Star, c.mutedForeground, BrowseEdge.MARK)
            Spacer(Modifier.width(BrowseEdge.GAP))
            Txt(stringResource(R.string.favourites_add), Type.row, c.mutedForeground)
        }
    }
}

@Composable
private fun AddCell(shape: Shape, modifier: Modifier, onClick: () -> Unit) {
    val c = LocalColors.current
    val label = stringResource(R.string.favourites_add)
    PressBox(onClick, modifier.heightIn(min = 64.dp).testTag("favourites-add").semantics { contentDescription = label }, shape, c.tileFill) {
        Column(Modifier.padding(horizontal = 6.dp, vertical = 9.dp), horizontalAlignment = Alignment.CenterHorizontally) {
            Ico(LucidePaths.Plus, c.mutedForeground, 20.dp)
            Spacer(Modifier.height(5.dp))
            Txt(stringResource(R.string.favourites_add_short), Type.meta, c.mutedForeground, Modifier.fillMaxWidth().clearAndSetSemantics {}, align = TextAlign.Center)
        }
    }
}

@Composable
private fun PencilCell(shape: Shape, onClick: () -> Unit) {
    val c = LocalColors.current
    val label = stringResource(R.string.favourites_edit)
    PressBox(onClick, Modifier.width(44.dp).fillMaxHeight().testTag("favourites-edit").semantics { contentDescription = label }, shape, c.tileFill) {
        Ico(LucidePaths.Pencil, c.mutedForeground, 18.dp)
    }
}

/**
 * Every place that can be a favourite, each with a star ([BrowseFavourites]): a tap on its row sets
 * or takes it. With five, one more changes nothing: [onFull] says why. Lazy, as Browse's lists.
 */
// @feature:views.browse-favourites
internal fun LazyListScope.favouriteStars(favourites: BrowseFavourites, places: List<BarRow>, onToggle: (String) -> Unit, onBack: () -> Unit) {
    item("head") {
        SheetHead(stringResource(R.string.favourites_title), onBack = onBack, tag = "favourite-stars", end = {
            Txt(stringResource(R.string.favourites_count, favourites.cells.size, BarModel.FAVOURITES), Type.meta, LocalColors.current.mutedForeground, Modifier.testTag("favourites-count"))
        })
    }
    itemsIndexed(places, key = { _, row -> "star:${row.choice?.value}" }) { n, row ->
        val choice = row.choice ?: return@itemsIndexed
        Column(Modifier.padding(top = if (row.apart(places.getOrNull(n - 1))) PART else 0.dp)) {
            StarRow(choice, favourites.has(choice.value), row.indent, onToggle)
        }
    }
}

/** What a tap on a star's row does with the favourites as they are then; the same function all along, so only the rows that change are drawn anew. */
@Composable
internal fun rememberStarToggle(favourites: BrowseFavourites, onFull: () -> Unit): (String) -> Unit {
    val now by rememberUpdatedState(favourites)
    val full by rememberUpdatedState(onFull)
    return remember {
        { value ->
            when {
                now.has(value) -> now.set(value, null)
                now.full -> full()
                else -> now.set(null, value)
            }
        }
    }
}

@Composable
private fun StarRow(choice: BarChoice, on: Boolean, indent: Dp, onToggle: (String) -> Unit) {
    val c = LocalColors.current
    val motion = LocalMotion.current
    val pop = remember { Animatable(1f) }
    val before = remember { booleanArrayOf(on) }
    LaunchedEffect(on) {
        if (on && !before[0]) {
            pop.snapTo(0.6f)
            pop.animateTo(1.25f, motion.tween(EnsydoTokens.duration.fade, easing = Ease.Out))
            pop.animateTo(1f, motion.tween(EnsydoTokens.duration.fade, easing = Ease.InOut))
        }
        before[0] = on
    }
    PressBox(
        { onToggle(choice.value) },
        Modifier.fillMaxWidth().heightIn(min = 48.dp).testTag("star:${choice.value}").semantics { toggleableState = ToggleableState(on) },
        RoundedCornerShape(EnsydoTokens.radius.item),
        contentAlignment = Alignment.CenterStart,
    ) {
        Row(Modifier.padding(start = BrowseEdge.START + indent, end = 12.dp), verticalAlignment = Alignment.CenterVertically) {
            PlaceMark(choice, null)
            Spacer(Modifier.width(BrowseEdge.GAP))
            Txt(placeLabel(choice), Type.row, c.foreground, Modifier.weight(1f))
            Spacer(Modifier.width(10.dp))
            Ico(LucidePaths.Star, if (on) c.star else c.mutedForeground, 21.dp, fillAlpha = if (on) 1f else 0f, modifier = Modifier.graphicsLayer {
                scaleX = pop.value
                scaleY = pop.value
            })
        }
    }
}

@Composable
private fun Cell(favourites: BrowseFavourites, choice: BarChoice, shape: Shape, modifier: Modifier, onChange: () -> Unit) {
    val c = LocalColors.current
    val current = choice.isPlace(favourites.current)
    var menu by remember { mutableStateOf(false) }
    Box(modifier) {
        PressBox(
            onClick = { favourites.open(choice) },
            modifier = Modifier.fillMaxWidth().fillMaxHeight().heightIn(min = 64.dp).testTag("favourite:${choice.value}").semantics { selected = current },
            shape = shape,
            fill = if (current) c.sidebarAccent else c.tileFill,
            onHold = { menu = true },
            holdLabel = stringResource(R.string.favourite_hold),
        ) {
            Column(Modifier.padding(horizontal = 6.dp, vertical = 9.dp), horizontalAlignment = Alignment.CenterHorizontally) {
                if (choice.kind == ChoiceKind.List) PlaceMark(choice, null) else GlyphMark(placeGlyph(choice), c.foreground)
                Spacer(Modifier.height(5.dp))
                Txt(placeLabel(choice), Type.meta, c.foreground, Modifier.fillMaxWidth(), align = TextAlign.Center)
            }
        }
        DropdownMenu(menu, { menu = false }) {
            Item(R.string.favourite_change, "favourite-change") {
                menu = false
                onChange()
            }
            Item(R.string.favourite_remove, "favourite-remove") {
                menu = false
                favourites.set(choice.value, null)
            }
        }
    }
}

/** What favourite [was] can open instead, in place of Browse's lists; one that's a favourite too swaps with it. [onDone]: picked, or back. */
// @feature:views.browse-favourites
@Composable
internal fun FavouritePicker(favourites: BrowseFavourites, ui: Chrome, was: BarChoice, onDone: () -> Unit) {
    SheetHead(stringResource(R.string.browse_cell_opens), onBack = onDone, tag = "favourite-picker")
    PlaceRows(remember(favourites) { favourites.choices.filter { it.favourite } }, ui, now = was) { value ->
        favourites.set(was.value, value)
        onDone()
    }
}

/** Place [value]'s row ([content]), whose hold offers it as a favourite, or to take it out; without [favourites] it has no hold. */
// @feature:views.browse-favourites
@Composable
internal fun FavouriteHold(favourites: BrowseFavourites?, value: String, content: @Composable (onHold: (() -> Unit)?) -> Unit) {
    if (favourites == null) return content(null)
    var menu by remember { mutableStateOf(false) }
    Box {
        content { menu = true }
        DropdownMenu(menu, { menu = false }) {
            if (favourites.has(value)) {
                Item(R.string.favourite_remove, "favourite-remove") {
                    menu = false
                    favourites.set(value, null)
                }
            } else {
                Item(if (favourites.full) R.string.favourite_full else R.string.favourite_add, "favourite-add", enabled = !favourites.full) {
                    menu = false
                    favourites.set(null, value)
                }
            }
        }
    }
}

@Composable
private fun Item(label: Int, tag: String, enabled: Boolean = true, onClick: () -> Unit) =
    DropdownMenuItem(text = { Text(stringResource(label)) }, onClick = onClick, enabled = enabled, modifier = Modifier.testTag(tag))
