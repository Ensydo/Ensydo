package com.ensydo.nativeapp.screens.area

import android.content.res.Configuration
import androidx.compose.foundation.background
import androidx.compose.foundation.gestures.snapping.SnapPosition
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.PaddingValues
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxHeight
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.lazy.LazyListState
import androidx.compose.foundation.lazy.LazyRow
import androidx.compose.foundation.lazy.items
import androidx.compose.foundation.lazy.rememberLazyListState
import androidx.compose.foundation.pager.HorizontalPager
import androidx.compose.foundation.pager.PageSize
import androidx.compose.foundation.pager.PagerDefaults
import androidx.compose.foundation.pager.PagerState
import androidx.compose.foundation.pager.rememberPagerState
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.runtime.rememberUpdatedState
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.geometry.Rect
import androidx.compose.ui.layout.boundsInRoot
import androidx.compose.ui.layout.onGloballyPositioned
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.res.stringResource
import androidx.compose.ui.tooling.preview.Preview
import androidx.compose.ui.unit.Density
import androidx.compose.ui.unit.dp
import com.ensydo.nativeapp.R
import com.ensydo.nativeapp.TaskRow
import com.ensydo.nativeapp.screens.board.TURN
import com.ensydo.nativeapp.screens.board.gentleFlicks
import com.ensydo.nativeapp.screens.board.BoardCard
import com.ensydo.nativeapp.screens.board.BoardCardView
import com.ensydo.nativeapp.screens.board.BoardColumn
import com.ensydo.nativeapp.screens.board.ColumnCards
import com.ensydo.nativeapp.screens.board.ColumnsJump
import com.ensydo.nativeapp.screens.board.OpensFirst
import com.ensydo.nativeapp.screens.board.RoutinesColumn
import com.ensydo.nativeapp.screens.board.columnGround
import com.ensydo.nativeapp.screens.board.columnWidth as boardColumnWidth
import com.ensydo.nativeapp.screens.board.inMiddle
import com.ensydo.nativeapp.screens.board.isPhone
import com.ensydo.nativeapp.screens.board.routineAddLabel
import com.ensydo.nativeapp.screens.board.toMiddle
import com.ensydo.nativeapp.screens.list.DoneMode
import com.ensydo.nativeapp.screens.list.JumpEntry
import com.ensydo.nativeapp.screens.list.ListOptions
import com.ensydo.nativeapp.screens.list.PartHead
import com.ensydo.nativeapp.screens.list.PartHeadingRow
import com.ensydo.nativeapp.screens.list.PartRow
import com.ensydo.nativeapp.screens.list.ViewConfig
import com.ensydo.nativeapp.screens.list.headingIcon
import com.ensydo.nativeapp.screens.list.headingMark
import com.ensydo.nativeapp.screens.list.sectionTone
import com.ensydo.nativeapp.screens.routines.RoutineTaps
import com.ensydo.nativeapp.screens.routines.rememberRoutineFaces
import com.ensydo.nativeapp.ui.Chrome
import com.ensydo.nativeapp.ui.EnsydoTheme
import com.ensydo.nativeapp.ui.FingerScrolls
import com.ensydo.nativeapp.ui.Ico
import com.ensydo.nativeapp.ui.ListGlyph
import com.ensydo.nativeapp.ui.ListMark
import com.ensydo.nativeapp.ui.LocalColors
import com.ensydo.nativeapp.ui.LocalMotion
import com.ensydo.nativeapp.ui.LucidePaths
import com.ensydo.nativeapp.ui.PlusSpot
import com.ensydo.nativeapp.ui.PlusTurns
import com.ensydo.nativeapp.ui.TextButton
import com.ensydo.nativeapp.ui.Txt
import com.ensydo.nativeapp.ui.Type
import com.ensydo.nativeapp.ui.lucide.ChevronRight
import com.ensydo.nativeapp.ui.plusGroupOf
import com.ensydo.nativeapp.ui.plusTarget
import com.ensydo.nativeapp.ui.rememberColumnRoom
import com.ensydo.nativeapp.ui.turnTo
import kotlin.math.roundToInt
import kotlinx.coroutines.launch

/**
 * An area as a board (the web's `AreaBoardView.svelte`, owXoeCwF): a column per list, in the
 * sidebar's order, its heading (the list's mark, name and open count) opening the list, with
 * that list's sections inside, each heading over its cards (a list's board's cards). A phone
 * pages through the columns, one a page with the next peeking in; a tablet has them side by side, as wide as View
 * options say. The area's own routines come first, as a list's board's routines column. Cards
 * open and check off as on a list's board; they aren't dragged here (into another column would
 * move a task to another list).
 */
// @feature:areas.board
@Composable
fun AreaBoard(
    board: AreaBoardModel,
    ui: Chrome,
    onOpenList: (String) -> Unit,
    onOpenTask: (TaskRow) -> Unit,
    onCheck: (TaskRow, Boolean) -> Unit,
    modifier: Modifier = Modifier,
    /** The columns' width on a tablet (dp): the slider's while it's dragged, else the core's. */
    columnWidth: Int? = null,
    /** What the area's routines' rows do (a list's: check in, open, Join; no + while [RoutineTaps.add] is null). */
    routineTaps: RoutineTaps = RoutineTaps(),
    /** A phone's pages, given: an [AreaJump] beside the board turns them. */
    pager: PagerState = rememberAreaPager(board),
    /** The page the board is on: + held near a column's end folds its header before the cards scroll. */
    page: LazyListState? = null,
) {
    val cards = board.options.view.cards == true
    val lines = board.options.lines
    // Who checked in to the area's routines today, watched once.
    val faces = rememberRoutineFaces(board.routines, routineTaps.screens)
    val addLabel = routineAddLabel(board.id, board.name)
    // The area's routines first while it has any (the web's `ListHabits` `column`, 3CA8rO8T).
    val routines = board.routines.isNotEmpty()
    val first = if (routines) 1 else 0
    // + held at the board's side turns it, a list at a time.
    val motion = LocalMotion.current
    val turning = rememberCoroutineScope()
    var at by remember { mutableStateOf(Rect.Zero) }
    val sized = modifier.fillMaxWidth().onGloballyPositioned { at = it.boundsInRoot() }.testTag("board")
    val start = if (routines) ROUTINES else board.columns.firstOrNull()?.id
    if (isPhone()) {
        OpensFirst(pager, start)
        PlusTurns(
            ui, turning, { at },
            can = { if (it < 0) pager.canScrollBackward else pager.canScrollForward },
        ) { way -> pager.turnTo((pager.currentPage + way).coerceIn(0, pager.pageCount - 1), motion) }
        HorizontalPager(
            pager,
            sized,
            contentPadding = PaddingValues(horizontal = EDGE),
            pageSize = PeekPage,
            pageSpacing = EDGE,
            snapPosition = SnapPosition.Center,
            flingBehavior = gentleFlicks(PagerDefaults.flingBehavior(pager, snapPositionalThreshold = TURN)),
            key = { if (it < first) ROUTINES else board.columns[it - first].id },
        ) { i ->
            if (i < first) {
                RoutinesColumn(board.routines, false, addLabel, routineTaps, faces, ui, Modifier.fillMaxWidth(), cards = cards)
            } else {
                ListColumn(board.columns[i - first], cards, lines, board.options.view, ui, onOpenList, onOpenTask, onCheck, Modifier.fillMaxWidth(), page)
            }
        }
    } else {
        val width = boardColumnWidth(columnWidth ?: board.options.columnWidth)
        val state = rememberLazyListState()
        OpensFirst(state, start)
        PlusTurns(
            ui, turning, { at },
            can = { if (it < 0) state.canScrollBackward else state.canScrollForward },
        ) { way -> state.inMiddle()?.let { state.toMiddle((it + way).coerceIn(0, state.layoutInfo.totalItemsCount - 1), motion) } }
        LazyRow(
            sized,
            state,
            contentPadding = PaddingValues(horizontal = 12.dp),
            horizontalArrangement = Arrangement.spacedBy(12.dp),
        ) {
            if (routines) {
                item(key = ROUTINES, contentType = ROUTINES) {
                    RoutinesColumn(board.routines, false, addLabel, routineTaps, faces, ui, Modifier.width(width), cards = cards)
                }
            }
            items(board.columns, key = { it.id }, contentType = { "column" }) { col ->
                ListColumn(col, cards, lines, board.options.view, ui, onOpenList, onOpenTask, onCheck, Modifier.width(width), page)
            }
        }
    }
}

/** The pages of [board] on a phone: the routines while it has any, then a list each. */
@Composable
internal fun rememberAreaPager(board: AreaBoardModel): PagerState = rememberPagerState { pagesBefore(board) + board.columns.size }

private fun pagesBefore(board: AreaBoardModel) = if (board.routines.isEmpty()) 0 else 1

/** An area's board's jump menu, on a phone: its lists with their counts, then the first and the last page. */
// @feature:views.jump-menu
@Composable
internal fun AreaJump(board: AreaBoardModel, pager: PagerState, ui: Chrome, modifier: Modifier = Modifier) {
    val motion = LocalMotion.current
    val scope = rememberCoroutineScope()
    val now by rememberUpdatedState(board)
    fun turn(page: Int) {
        if (page in 0 until pager.pageCount) scope.launch { pager.turnTo(page, motion) }
    }
    val untitled = stringResource(R.string.untitled)
    ColumnsJump(
        pager,
        ui,
        { board.columns.map { JumpEntry("jump-column-${it.id}", it.name.ifEmpty { untitled }, it.open) } },
        { (pager.currentPage - pagesBefore(now)).takeIf { it in now.columns.indices } },
        // (By its list on the board as it is when picked.)
        { i ->
            val to = now.columns.indexOfFirst { it.id == board.columns.getOrNull(i)?.id }
            if (to >= 0) turn(pagesBefore(now) + to)
        },
        { turn(0) },
        { turn(pager.pageCount - 1) },
        modifier,
    )
}

/** The routines column's key among the lists' (no list's id: those are record ids). */
private const val ROUTINES = "routines"

/** The board's side padding and the gap between columns. */
private val EDGE = 12.dp

/**
 * A phone's page: 85% of the board's width (the web's `w-[85vw] snap-center`), so the next
 * column peeks in beside the one in view.
 */
private object PeekPage : PageSize {
    override fun Density.calculateMainAxisPageSize(availableSpace: Int, pageSpacing: Int): Int =
        ((availableSpace + 2 * EDGE.roundToPx()) * PEEK).roundToInt().coerceAtMost(availableSpace)
}

private const val PEEK = 0.85f

/** A list's column: its heading, then its parts, each section's heading (while the list has sections) over its cards. */
@Composable
private fun ListColumn(
    column: AreaColumn,
    cards: Boolean,
    lines: Int,
    view: ViewConfig,
    ui: Chrome,
    onOpenList: (String) -> Unit,
    onOpenTask: (TaskRow) -> Unit,
    onCheck: (TaskRow, Boolean) -> Unit,
    modifier: Modifier,
    page: LazyListState?,
) {
    val c = LocalColors.current
    val name = column.name.ifEmpty { stringResource(R.string.untitled) }
    val ground = if (cards) c.cardsColumn else c.background
    val noSection = stringResource(R.string.no_section)
    val tone = sectionTone(column.color)
    Column(modifier.fillMaxHeight().testTag("area-column-${column.id}")) {
        val list = rememberLazyListState()
        FingerScrolls(list) { ui.listDragging = it }
        val room = rememberColumnRoom(ui, column.id, list, page)
        Column(if (cards) Modifier.columnGround(list, ground) { room.shiftAt(ui, Float.POSITIVE_INFINITY) } else Modifier) {
            PartHeadingRow(
                PartHead.Section(column.id, name),
                folded = false,
                onTap = { onOpenList(column.id) },
                // A list with nothing in it takes + by its name; so does an empty section of one, below.
                modifier = Modifier.plusTarget(ui, PlusSpot.Section("", column.id).takeIf { !column.hasSections && column.parts.all { it.cards.isEmpty() } }).testTag("area-column-open-${column.id}"),
                background = ground,
                lead = { ListMark(false, column.color, column.icon, size = headingIcon()) },
                end = {
                    Row(verticalAlignment = Alignment.CenterVertically) {
                        if (column.open > 0) Txt(column.open.toString(), Type.xs, c.mutedForeground)
                        Spacer(Modifier.width(4.dp))
                        Ico(LucidePaths.ChevronRight, c.subtleForeground, headingMark())
                    }
                },
            )
            ColumnCards(ui, room, list, cards, Modifier.weight(1f, fill = false)) {
                for (part in column.parts) {
                    // A part's heading while the list has sections (the tasks without one: "No section").
                    if (column.hasSections) {
                        item(key = "head:" + part.key, contentType = "head") {
                            val head = part.head ?: PartHead.Section("", noSection)
                            PartHeadingRow(
                                head,
                                folded = false,
                                onTap = null,
                                modifier = Modifier.plusTarget(ui, PlusSpot.Section(part.section.orEmpty(), column.id).takeIf { part.cards.isEmpty() }).testTag("area-section-${column.id}-${part.key}"),
                                tone = tone,
                                background = ground,
                                end = { if (part.count > 0) Txt(part.count.toString(), Type.xs, c.mutedForeground) },
                            )
                        }
                    }
                    items(part.cards, key = { it.id }, contentType = { "card" }) { card ->
                        BoardCardView(card, cards, lines, view, ui, onOpenTask, onCheck, plusGroupOf(part.head))
                    }
                }
                // The cards past the core's cap stay in the list: this opens it.
                if (column.more > 0) {
                    item(key = "more", contentType = "more") {
                        TextButton(
                            { onOpenList(column.id) },
                            Modifier.fillMaxWidth().testTag("area-column-more-${column.id}"),
                        ) { Text(stringResource(R.string.area_board_show_more, column.more)) }
                    }
                }
            }
        }
    }
}

// Samples ------------------------------------------------------------------------------------------

private fun t(list: String, id: String, title: String) = TaskRow(id, title, false, list)

private fun card(list: String, id: String, title: String, vararg subs: String) =
    BoardCard(PartRow(t(list, id, title), 0), subs.mapIndexed { i, s -> PartRow(t(list, "$id-$i", s), 1) })

/** An area's board: a list with sections (one empty), one without and cut at the core's cap, for previews and the screenshot test. */
internal val sampleAreaBoard = AreaBoardModel(
    id = "work",
    name = "Work",
    options = ListOptions(
        group = "section", sort = "manual", dir = "asc", doneMode = DoneMode.Off,
        groupings = emptyList(), sortings = listOf("manual", "due", "priority", "title", "changed"),
        view = ViewConfig("section", "manual", "asc", cards = true),
    ),
    columns = listOf(
        AreaColumn(
            "site", "Website", null, "blue", 4, true,
            listOf(
                BoardColumn("none", "none", null, listOf(card("site", "l", "Loose end")), 1),
                BoardColumn("sec:d", "sec:d", PartHead.Section("d", "Design", first = true), listOf(card("site", "m", "Moodboard")), 1),
                BoardColumn("sec:b", "sec:b", PartHead.Section("b", "Build"), listOf(card("site", "c", "CMS", "Pick one"), card("site", "r", "Redirects")), 2),
                BoardColumn("sec:x", "sec:x", PartHead.Section("x", "Later", last = true), emptyList(), 0),
            ),
        ),
        AreaColumn(
            "ops", "Ops", ListGlyph.Emoji("🔧"), null, 5, false,
            listOf(BoardColumn("none", "none", null, listOf(card("ops", "k", "Renew certificate"), card("ops", "o", "Rotate keys")), 2)),
            more = 3,
        ),
    ),
)

@Preview(name = "Light", widthDp = 412, heightDp = 915, showBackground = true)
@Preview(name = "Dark", widthDp = 412, heightDp = 915, showBackground = true, uiMode = Configuration.UI_MODE_NIGHT_YES)
@Composable
private fun AreaBoardPreview() {
    EnsydoTheme {
        Box(Modifier.fillMaxSize()) {
            AreaBoard(sampleAreaBoard, remember { Chrome() }, {}, {}, { _, _ -> }, Modifier.height(800.dp))
        }
    }
}
