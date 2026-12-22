package com.ensydo.nativeapp.screens.area

import android.content.res.Configuration
import com.ensydo.nativeapp.ui.LocalMotion
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.WindowInsets
import androidx.compose.foundation.layout.asPaddingValues
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.statusBars
import androidx.compose.foundation.lazy.LazyListScope
import androidx.compose.foundation.lazy.LazyListState
import androidx.compose.foundation.lazy.items
import androidx.compose.foundation.lazy.rememberLazyListState
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.collectAsState
import androidx.compose.runtime.derivedStateOf
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.setValue
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberUpdatedState
import androidx.compose.runtime.snapshotFlow
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.LocalDensity
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.res.stringResource
import androidx.compose.ui.tooling.preview.Preview
import androidx.compose.ui.unit.dp
import com.ensydo.nativeapp.R
import com.ensydo.nativeapp.TaskRow
import com.ensydo.nativeapp.nav.Route
import com.ensydo.nativeapp.screens.ScreenState
import com.ensydo.nativeapp.screens.list.PartHead
import com.ensydo.nativeapp.screens.list.PartHeadingRow
import com.ensydo.nativeapp.screens.list.PartRow
import com.ensydo.nativeapp.screens.list.JumpSection
import com.ensydo.nativeapp.screens.list.SectionJumpMenu
import com.ensydo.nativeapp.screens.list.sectionAt
import com.ensydo.nativeapp.ui.IslandSection
import com.ensydo.nativeapp.ui.PILL_GROWN
import com.ensydo.nativeapp.ui.Chrome
import com.ensydo.nativeapp.ui.Ease
import com.ensydo.nativeapp.ui.EmptyState
import com.ensydo.nativeapp.ui.EnsydoTheme
import com.ensydo.nativeapp.ui.EnsydoTokens
import com.ensydo.nativeapp.ui.Ico
import com.ensydo.nativeapp.ui.ListGlyph
import com.ensydo.nativeapp.ui.ListMark
import com.ensydo.nativeapp.ui.LocalColors
import com.ensydo.nativeapp.ui.LucidePaths
import com.ensydo.nativeapp.ui.Page
import com.ensydo.nativeapp.ui.SwipeRow
import com.ensydo.nativeapp.ui.TaskRow as TaskRowView
import com.ensydo.nativeapp.ui.listHead
import com.ensydo.nativeapp.ui.lucide.ChevronRight

/** An area's page from its view model: the screen's state in, taps out. */
// @feature:areas.page
@Composable
fun AreaScreen(
    vm: AreaViewModel,
    ui: Chrome,
    onOpenList: (String) -> Unit,
    onOpenTask: (TaskRow) -> Unit,
    onCheck: (TaskRow, Boolean) -> Unit,
    /** The area is gone (deleted, or no longer shared while open): the page leaves, as a trashed list's does. */
    onMissing: () -> Unit,
    /** Under the page the back gesture takes away: it leaves only once it's on top. */
    below: Boolean = false,
) {
    val state by vm.state.collectAsState()
    LaunchedEffect(state, below) { if (!below && state is ScreenState.Missing) onMissing() }
    AreaContent(state, ui, rememberLazyListState(), onOpenList, onOpenTask, onCheck, vm::window)
}

/**
 * An area's page (the web's `SublistSections`): each of its lists as a heading with the list's
 * mark, name and open count, which opens the list, over its open tasks, subtasks indented under
 * them; the pill names the list under it, as a list's sections (C3b). The rows of a window not
 * read yet are placeholders of a row's height. Stateless, for previews and screenshots.
 */
@Composable
fun AreaContent(
    state: ScreenState<AreaModel>,
    ui: Chrome,
    listState: LazyListState,
    onOpenList: (String) -> Unit,
    onOpenTask: (TaskRow) -> Unit,
    onCheck: (TaskRow, Boolean) -> Unit,
    onWindow: (Int, Int) -> Unit = { _, _ -> },
) {
    val model = (state as? ScreenState.Ready)?.model
    val head = listHead(model?.name?.ifEmpty { stringResource(R.string.untitled) } ?: "", model?.icon, model?.color)
    val density = LocalDensity.current
    val status = WindowInsets.statusBars.asPaddingValues().calculateTopPadding()
    // The list under the pill names itself there (C3b, 3KkysFsI): only its id is read here.
    val linePx = with(density) { (status + 6.dp + PILL_GROWN).roundToPx() }
    val starts = remember(model) { model?.let(::headStarts).orEmpty() }
    val currentId by remember(starts, linePx) {
        derivedStateOf { sectionAt(listState.layoutInfo.visibleItemsInfo, linePx) { index, _ -> starts.lastOrNull { it.first <= index }?.second } }
    }
    val currentPart = currentId?.let { id -> model?.lists?.firstOrNull { it.id == id } }
    var sectionsOpen by remember { mutableStateOf(false) }

    // Which of the core's items the rows on screen are, for the view model to read around them.
    val shown by rememberUpdatedState(model)
    LaunchedEffect(listState) {
        snapshotFlow {
            val m = shown?.takeIf { it.windowed }
            val visible = listState.layoutInfo.visibleItemsInfo
            if (m == null || visible.isEmpty()) null else coreRange(m, visible.first().index, visible.last().index)
        }.collect { range -> if (range != null) onWindow(range.first, range.last + 1) }
    }

    Page(
        head,
        ui,
        listState,
        Modifier.testTag(Route.Area.TAG),
        section = currentPart?.let { p -> sublistIsland(p) },
        onSection = { sectionsOpen = true },
        sectionMenu = {
            model?.let { m ->
                val untitled = stringResource(R.string.untitled)
                val sections = m.lists.map { p -> JumpSection(p.id, p.name.ifEmpty { untitled }, p.open) }
                SectionJumpMenu(sections, { id -> starts.firstOrNull { it.second == id }?.first }, listState, linePx, currentId, sectionsOpen) { sectionsOpen = false }
            }
        },
    ) {
        // Nothing until the core's first model: no spinner for the few ms it takes.
        if (model != null) area(model, ui, onOpenList, onOpenTask, onCheck)
    }
}

/** A list's heading (the web's sublist heading): its mark, name and open count; it opens the list. */
@Composable
private fun SublistHeading(part: AreaPart, onOpenList: (String) -> Unit, modifier: Modifier = Modifier) {
    val c = LocalColors.current
    PartHeadingRow(
        PartHead.Section(part.id, part.name.ifEmpty { stringResource(R.string.untitled) }),
        folded = false,
        onTap = { onOpenList(part.id) },
        modifier = modifier,
        end = { Ico(LucidePaths.ChevronRight, c.subtleForeground, 14.dp) },
        lead = { ListMark(false, part.color, part.icon, size = 16.dp) },
    )
}

/** A list in the pill: its mark and name (C3b). */
@Composable
private fun sublistIsland(part: AreaPart): IslandSection = IslandSection(
    part.id,
    part.name.ifEmpty { stringResource(R.string.untitled) },
    LocalColors.current.foreground,
    lead = { ListMark(false, part.color, part.icon, size = 16.dp) },
)

private fun LazyListScope.area(
    model: AreaModel,
    ui: Chrome,
    onOpenList: (String) -> Unit,
    onOpenTask: (TaskRow) -> Unit,
    onCheck: (TaskRow, Boolean) -> Unit,
) {
    if (model.lists.isEmpty()) {
        item(key = "empty") { EmptyState(model.name, stringResource(R.string.area_lists_empty)) }
    }
    for (part in model.lists) {
        item(key = "gap:" + part.id, contentType = "gap") { Spacer(Modifier.height(SECTION_GAP)) }
        item(key = "head:" + part.id, contentType = "head") {
            SublistHeading(part, onOpenList, Modifier.testTag("area-list-" + part.id))
        }
        items(part.rows, key = { part.id + "/" + it.task.id }, contentType = { if (it.placeholder) "placeholder" else "task" }) { row ->
            // A row not read yet: its room, until its window comes.
            if (row.placeholder) {
                Spacer(Modifier.fillMaxWidth().height(ROW_HEIGHT))
                return@items
            }
            SwipeRow(
                task = row.task,
                ui = ui,
                onCheck = onCheck,
                inset = INDENT * row.depth,
                modifier = Modifier.animateItem(fadeInSpec = null, placementSpec = LocalMotion.current.tween(EnsydoTokens.duration.move, easing = Ease.Out), fadeOutSpec = null),
            ) {
                TaskRowView(
                    task = row.task,
                    ui = ui,
                    onOpen = { onOpenTask(row.task) },
                    onCheck = onCheck,
                    description = row.description,
                    // Subtasks sit under their parent, indented.
                    modifier = Modifier.padding(start = INDENT * row.depth),
                )
            }
        }
    }
}

/** The room above a list's heading (the web's mt-4), a subtask's indent and a one-line row's height (a list's). */
private val SECTION_GAP = 16.dp
private val INDENT = 24.dp
private val ROW_HEIGHT = 44.dp

/** The items above the first part: the page's header, and the empty state when there is one. */
private fun itemsAbove(model: AreaModel) = 1 + if (model.lists.isEmpty()) 1 else 0

/** Calls [on] with each part and the list index of its heading, as [area] lays the items out. */
private inline fun walk(model: AreaModel, on: (AreaPart, Int) -> Unit) {
    var i = itemsAbove(model)
    for (part in model.lists) {
        i++ // the gap
        on(part, i)
        i += 1 + part.rows.size
    }
}

/** Each list heading's item index and the list's id, in order: where each section starts. */
internal fun headStarts(model: AreaModel): List<Pair<Int, String>> {
    val out = ArrayList<Pair<Int, String>>()
    walk(model) { part, i -> out.add(i to part.id) }
    return out
}

/**
 * The core's items (`AreaPart.at` on) the rows among list items [first] to [last] are, as [area]
 * lays them out; null when none is a row.
 */
internal fun coreRange(model: AreaModel, first: Int, last: Int): IntRange? {
    var lo = Int.MAX_VALUE
    var hi = -1
    walk(model) { part, i ->
        val rowsAt = i + 1
        val a = maxOf(first, rowsAt)
        val b = minOf(last, rowsAt + part.rows.size - 1)
        if (a <= b && part.at >= 0) {
            lo = minOf(lo, part.at + a - rowsAt)
            hi = maxOf(hi, part.at + b - rowsAt)
        }
    }
    return if (hi < 0) null else lo..hi
}

private fun row(list: String, id: String, title: String, depth: Int = 0) = PartRow(TaskRow(id, title, false, list), depth)

/** An area with lists of each kind (a coloured one with a subtask, an emoji, one with nothing open), for previews and the screenshot test. */
internal val sampleArea = AreaModel(
    id = "home",
    name = "Home",
    icon = null,
    color = "green",
    lists = listOf(
        AreaPart("chores", "Chores", null, "blue", 2, listOf(row("chores", "c1", "Take out the bins"), row("chores", "c2", "Clean the kitchen"), row("chores", "c3", "Wipe the counters", 1))),
        AreaPart("garden", "Garden", ListGlyph.Emoji("🌱"), null, 1, listOf(row("garden", "g1", "Plant the tulip bulbs"))),
        AreaPart("repairs", "Repairs", null, "orange", 0, emptyList()),
    ),
)

@Preview(name = "Light", widthDp = 412, heightDp = 915, showBackground = true)
@Preview(name = "Dark", widthDp = 412, heightDp = 915, showBackground = true, uiMode = Configuration.UI_MODE_NIGHT_YES)
@Composable
private fun AreaPreview() {
    EnsydoTheme {
        AreaContent(ScreenState.Ready(sampleArea), remember { Chrome() }, rememberLazyListState(), {}, {}, { _, _ -> })
    }
}
