package com.ensydo.nativeapp.ui

import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.padding
import androidx.compose.material3.DropdownMenu
import androidx.compose.material3.DropdownMenuItem
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.Immutable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.graphics.Shape
import androidx.compose.ui.platform.LocalDensity
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.res.stringResource
import androidx.compose.ui.semantics.selected
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.style.TextAlign
import androidx.compose.ui.unit.dp
import com.ensydo.nativeapp.R
import com.ensydo.nativeapp.screens.bar.BarChoice
import com.ensydo.nativeapp.screens.bar.BarModel
import com.ensydo.nativeapp.screens.bar.BarRow
import com.ensydo.nativeapp.screens.bar.ChoiceKind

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

/**
 * The favourites over Browse's lists, scrolling with them: up to five equal cells, joined, each
 * its icon over its name; none picked, nothing. Large text puts three in a row. Holding one
 * offers another place for it ([onChange]) or takes it out.
 */
// @feature:views.browse-favourites
@Composable
internal fun FavouritesRow(favourites: BrowseFavourites, onChange: (BarChoice) -> Unit) {
    if (favourites.cells.isEmpty()) return
    val across = if (LocalDensity.current.fontScale >= 1.5f) 3 else BarModel.FAVOURITES
    val rows = favourites.cells.chunked(across)
    Column(Modifier.fillMaxWidth().padding(bottom = 10.dp).testTag("browse-favourites"), verticalArrangement = Arrangement.spacedBy(JOIN)) {
        rows.forEachIndexed { r, row ->
            Row(horizontalArrangement = Arrangement.spacedBy(JOIN)) {
                row.forEachIndexed { n, choice -> Cell(favourites, choice, joinedShape(r, rows.size, n, row.size), Modifier.weight(1f)) { onChange(choice) } }
            }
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
            modifier = Modifier.fillMaxWidth().heightIn(min = 64.dp).testTag("favourite:${choice.value}").semantics { selected = current },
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
