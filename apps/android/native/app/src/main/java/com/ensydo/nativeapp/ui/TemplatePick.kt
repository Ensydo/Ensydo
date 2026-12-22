package com.ensydo.nativeapp.ui

import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material3.DropdownMenu
import androidx.compose.material3.DropdownMenuItem
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.res.stringResource
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.unit.Dp
import androidx.compose.ui.unit.dp
import com.ensydo.nativeapp.R
import com.ensydo.nativeapp.core.BrowseArea
import com.ensydo.nativeapp.core.BrowseTemplate
import com.ensydo.nativeapp.ui.lucide.ChevronDown
import com.ensydo.nativeapp.ui.lucide.Check
import com.ensydo.nativeapp.ui.tokens.Radii

/**
 * New list's Template (the web's ListEditor `list-template` select): Empty list or one of the
 * [templates], each with its mark; a quiet field that drops a stock menu down.
 */
// @feature:tasks.templates
@Composable
internal fun TemplatePick(templates: List<BrowseTemplate>, picked: String?, modifier: Modifier = Modifier, onPick: (String?) -> Unit) =
    MarkPick(
        stringResource(R.string.template),
        stringResource(R.string.template_none),
        templates.map { t -> PickItem(t.id, t.name, { size -> ListMark(false, t.color, storedGlyph(t.icon), size = size) }) },
        picked,
        "list-template",
        modifier,
        onPick,
    )

/**
 * New list's Area (the web's ListEditor `list-area` select): one of the user's own [areas] (no
 * "none": a list without one shows in the first), each with its square mark.
 */
// @feature:lists.create
@Composable
internal fun AreaPick(areas: List<BrowseArea>, picked: String?, modifier: Modifier = Modifier, onPick: (String) -> Unit) =
    MarkPick(
        stringResource(R.string.list_area),
        null,
        areas.mapNotNull { a -> a.id?.let { id -> PickItem(id, a.name.orEmpty(), { size -> AreaMark(a.color, a.icon, size = size) }) } },
        picked,
        "list-area",
        modifier,
    ) { id -> id?.let(onPick) }

/** The areas New list offers (the web's `newListAreas`): the user's own, in the sidebar's order. */
internal fun newListAreas(areas: List<BrowseArea>): List<BrowseArea> = areas.filter { it.id != null && it.mine && !it.legacy && !it.shared }

/** One of a [MarkPick]'s choices: its id, name and mark. */
private class PickItem(val id: String, val name: String, val mark: @Composable (Dp) -> Unit)

/** A labelled quiet field showing the [picked] item (or [none]) that drops a stock menu of [items] down; tags from [tag]. */
@Composable
private fun MarkPick(label: String, none: String?, items: List<PickItem>, picked: String?, tag: String, modifier: Modifier, onPick: (String?) -> Unit) {
    val c = LocalColors.current
    var open by remember { mutableStateOf(false) }
    val untitled = stringResource(R.string.untitled)
    val shown = items.firstOrNull { it.id == picked }
    Column(modifier, verticalArrangement = Arrangement.spacedBy(4.dp)) {
        Txt(label, Type.xs, c.mutedForeground, Modifier.padding(horizontal = 2.dp))
        Box {
            PressBox(
                onClick = { open = true },
                modifier = Modifier.fillMaxWidth().height(44.dp).semantics { contentDescription = label }.testTag(tag),
                shape = RoundedCornerShape(EnsydoTokens.radius.control),
                fill = c.fillQuiet,
                contentAlignment = Alignment.CenterStart,
            ) {
                Row(Modifier.padding(horizontal = 12.dp), horizontalArrangement = Arrangement.spacedBy(8.dp), verticalAlignment = Alignment.CenterVertically) {
                    shown?.mark?.invoke(16.dp)
                    Txt(shown?.let { it.name.ifEmpty { untitled } } ?: none.orEmpty(), Type.row, c.foreground, Modifier.weight(1f))
                    Ico(LucidePaths.ChevronDown, c.mutedForeground, 16.dp)
                }
            }
            DropdownMenu(
                expanded = open,
                onDismissRequest = { open = false },
                shape = RoundedCornerShape(Radii.radiusXl),
                containerColor = c.popover,
                modifier = Modifier.testTag("$tag-menu"),
            ) {
                val colors = menuItemColors()
                val check: @Composable (Boolean) -> (@Composable () -> Unit)? = { on -> if (on) ({ Ico(LucidePaths.Check, c.foreground, 16.dp) }) else null }
                if (none != null) {
                    DropdownMenuItem(
                        text = { Text(none, maxLines = 1) },
                        trailingIcon = check(picked == null),
                        onClick = { open = false; onPick(null) },
                        colors = colors,
                        modifier = Modifier.testTag("$tag-none"),
                    )
                }
                for (t in items) {
                    DropdownMenuItem(
                        text = { Text(t.name.ifEmpty { untitled }, maxLines = 1) },
                        leadingIcon = { t.mark(16.dp) },
                        trailingIcon = check(picked == t.id),
                        onClick = { open = false; onPick(t.id) },
                        colors = colors,
                        modifier = Modifier.testTag("$tag-${t.id}"),
                    )
                }
            }
        }
    }
}
