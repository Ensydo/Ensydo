package com.ensydo.nativeapp.screens.area

import android.content.res.Configuration
import androidx.compose.foundation.lazy.LazyListState
import androidx.compose.foundation.lazy.rememberLazyListState
import androidx.compose.runtime.Composable
import androidx.compose.runtime.CompositionLocalProvider
import androidx.compose.runtime.remember
import androidx.compose.ui.tooling.preview.Preview
import androidx.compose.runtime.staticCompositionLocalOf
import androidx.compose.ui.Modifier
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.widthIn
import com.ensydo.nativeapp.screens.onboarding.EmptyWords
import com.ensydo.nativeapp.ui.PrimaryButton
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.res.stringResource
import androidx.compose.ui.unit.Dp
import androidx.compose.ui.unit.dp
import com.ensydo.nativeapp.R
import com.ensydo.nativeapp.TaskRow
import com.ensydo.nativeapp.screens.ScreenState
import com.ensydo.nativeapp.screens.list.DoneMode
import com.ensydo.nativeapp.screens.list.DropSlot
import com.ensydo.nativeapp.screens.list.ListContent
import com.ensydo.nativeapp.screens.list.ListModel
import com.ensydo.nativeapp.screens.list.ListOptions
import com.ensydo.nativeapp.screens.list.ListPart
import com.ensydo.nativeapp.screens.list.PartRow
import com.ensydo.nativeapp.screens.list.PartHead
import com.ensydo.nativeapp.screens.list.PartHeadingRow
import com.ensydo.nativeapp.screens.list.headingIcon
import com.ensydo.nativeapp.screens.list.headingMark
import com.ensydo.nativeapp.screens.list.indexOfTask
import com.ensydo.nativeapp.screens.routines.RoutineTaps
import com.ensydo.nativeapp.screens.routines.sampleListRoutines
import com.ensydo.nativeapp.ui.Chrome
import com.ensydo.nativeapp.ui.EnsydoTheme
import com.ensydo.nativeapp.ui.Ico
import com.ensydo.nativeapp.ui.ListGlyph
import com.ensydo.nativeapp.ui.listHead
import com.ensydo.nativeapp.ui.ListMark
import com.ensydo.nativeapp.ui.LocalColors
import com.ensydo.nativeapp.ui.LocalMixedLists
import com.ensydo.nativeapp.ui.LucidePaths
import com.ensydo.nativeapp.ui.lucide.ChevronRight

/**
 * An area's page in the List layout is its list page (the core's list screen of the area: its own
 * tasks, then a part per list of it, `PartHead.Sublist`), as the web's `ListView` with
 * `SublistSections` after it. This is what that page draws of its lists.
 */

/** Opens a list from its heading on an area's page; null: nowhere to go (previews). */
val LocalOpenList = staticCompositionLocalOf<((String) -> Unit)?> { null }

/**
 * A list's heading on its area's page (the web's sublist heading): its mark, name, the count of
 * its [open] top-level tasks and a chevron; it opens the list (TalkBack: Open …).
 */
// @feature:areas.page
@Composable
internal fun SublistHeading(head: PartHead.Sublist, open: Int, modifier: Modifier = Modifier) {
    val opens = LocalOpenList.current
    PartHeadingRow(
        head,
        folded = false,
        onTap = opens?.let { o -> { o(head.id) } },
        folds = false,
        count = open,
        tapLabel = stringResource(R.string.sublist_open, sublistName(head)),
        // Its own tag first: the outer one is what tests see.
        modifier = Modifier.testTag("area-list-" + head.id).then(modifier),
        end = { Ico(LucidePaths.ChevronRight, LocalColors.current.subtleForeground, headingMark()) },
        lead = { SublistMark(head, headingIcon()) },
    )
}

/**
 * An area with no lists and no tasks of its own (the web's EmptyList for an area): it says it has
 * no lists yet and offers New list here, the New list sheet with this area chosen ([onNewList];
 * null: the user may only look at the area).
 */
// @feature:areas.page
@Composable
internal fun AreaEmpty(onNewList: (() -> Unit)?) {
    EmptyWords(stringResource(R.string.area_lists_empty), "empty-area") {
        if (onNewList != null) Box(Modifier.widthIn(max = 288.dp).fillMaxWidth()) {
            PrimaryButton(stringResource(R.string.area_new_list), "empty-area-new-list", onClick = onNewList)
        }
    }
}

/** A list's mark on its area's page: its heading's, and the pill's while it's under it. */
@Composable
internal fun SublistMark(head: PartHead.Sublist, size: Dp = 16.dp) = ListMark(false, head.color, head.icon, size = size)

/** The name of the list whose rows hold task [id] on an area's page ([model]): there they can't be dragged. Null: none. */
internal fun sublistOf(model: ListModel, id: String): String? =
    model.parts.firstOrNull { it.head is PartHead.Sublist && it.rows.indexOfTask(id) >= 0 }?.let { (it.head as PartHead.Sublist).name }

/** A list's name on its area's page: Untitled for none. */
@Composable
internal fun sublistName(head: PartHead.Sublist): String = head.name.ifEmpty { stringResource(R.string.untitled) }

/**
 * An area's page in the List layout from a fixed model ([ListContent] with its lists' headings
 * opening them): stateless, for previews, screenshots and tests.
 */
@Composable
internal fun AreaListContent(
    model: ListModel,
    ui: Chrome,
    listState: LazyListState,
    onOpenList: (String) -> Unit = {},
    onDrop: ((String, DropSlot) -> Unit)? = null,
    folded: Set<String> = emptySet(),
) {
    CompositionLocalProvider(LocalOpenList provides onOpenList, LocalMixedLists provides true) {
        ListContent(
            ScreenState.Ready(model), folded, ui, listHead(model.name, model.icon, model.color, area = true), com.ensydo.nativeapp.nav.Route.Area.TAG, listState,
            {}, { _, _ -> }, {}, {}, {}, {}, {},
            onDrop = onDrop,
            routineTaps = RoutineTaps(),
        )
    }
}

private fun row(list: String, id: String, title: String, depth: Int = 0) = PartRow(TaskRow(id, title, false, list), depth)

private fun sub(id: String, name: String, color: String?, open: Int, rows: List<PartRow>, icon: ListGlyph? = null) =
    ListPart("list:$id", PartHead.Sublist(id, name, icon, color), rows, open)

/**
 * Area Home as the core lays it out (its list screen, `area`): its routines, its own tasks (none
 * in a section), then its lists: a coloured one with a subtask, an emoji one, one with nothing open.
 */
internal val sampleAreaList = ListModel(
    id = "home",
    name = "Home",
    color = "green",
    area = true,
    options = ListOptions(
        group = "section",
        sort = "manual",
        dir = "asc",
        doneMode = DoneMode.Off,
        groupings = listOf("section", "none", "due", "priority", "tag"),
        sortings = listOf("manual", "due", "priority", "title", "changed"),
        lineChoices = listOf(1, 2, 3, 4, 0),
    ),
    parts = listOf(
        ListPart("none", null, listOf(row("home", "h1", "Call the plumber"), row("home", "h2", "Renew the home insurance")), 2),
        sub("chores", "Chores", "blue", 2, listOf(row("chores", "c1", "Take out the bins"), row("chores", "c2", "Clean the kitchen"), row("chores", "c3", "Wipe the counters", 1))),
        sub("garden", "Garden", null, 1, listOf(row("garden", "g1", "Plant the tulip bulbs")), ListGlyph.Emoji("\uD83C\uDF31")),
        sub("repairs", "Repairs", "orange", 0, emptyList()),
    ),
    doneCount = 0,
    routines = sampleListRoutines.take(2),
)

@Preview(name = "Light", widthDp = 412, heightDp = 915, showBackground = true)
@Preview(name = "Dark", widthDp = 412, heightDp = 915, showBackground = true, uiMode = Configuration.UI_MODE_NIGHT_YES)
@Composable
private fun AreaListPreview() {
    EnsydoTheme { AreaListContent(sampleAreaList, remember { Chrome() }, rememberLazyListState()) }
}
