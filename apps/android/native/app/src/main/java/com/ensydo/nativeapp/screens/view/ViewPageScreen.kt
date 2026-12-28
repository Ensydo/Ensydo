package com.ensydo.nativeapp.screens.view

import com.ensydo.nativeapp.ui.aboutInHeader
import androidx.compose.runtime.CompositionLocalProvider
import androidx.compose.runtime.State
import com.ensydo.nativeapp.ui.GroupPlace
import com.ensydo.nativeapp.ui.noPlaces
import com.ensydo.nativeapp.ui.STUCK
import com.ensydo.nativeapp.ui.sticks
import com.ensydo.nativeapp.ui.rememberStuckHead
import com.ensydo.nativeapp.ui.SectionHeads
import com.ensydo.nativeapp.screens.list.LocalPickDoneKind
import com.ensydo.nativeapp.screens.list.CompletedHeading
import com.ensydo.nativeapp.screens.list.ChipTaps
import com.ensydo.nativeapp.screens.list.FilterBar
import com.ensydo.nativeapp.screens.list.rememberChipTaps
import com.ensydo.nativeapp.screens.smart.ColumnDrop
import com.ensydo.nativeapp.ui.plusGroupOf
import android.content.res.Configuration
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.lazy.LazyListScope
import androidx.compose.foundation.lazy.LazyListState
import androidx.compose.foundation.lazy.items
import androidx.compose.foundation.lazy.rememberLazyListState
import androidx.compose.runtime.Composable
import androidx.compose.runtime.DisposableEffect
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.collectAsState
import androidx.compose.runtime.derivedStateOf
import androidx.compose.runtime.getValue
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
import com.ensydo.nativeapp.notes.NotesCore
import com.ensydo.nativeapp.notes.UniffiNotesCore
import com.ensydo.nativeapp.screens.LeaveWhenGone
import com.ensydo.nativeapp.screens.ScreenState
import com.ensydo.nativeapp.screens.list.PageFilter
import com.ensydo.nativeapp.screens.list.rememberPageFilter
import com.ensydo.nativeapp.screens.list.PageFilterInSight
import com.ensydo.nativeapp.screens.list.underHead
import com.ensydo.nativeapp.screens.list.DoneMode
import com.ensydo.nativeapp.screens.list.ListNotes
import com.ensydo.nativeapp.screens.smart.SmartViewCard
import com.ensydo.nativeapp.screens.smart.SmartBoardPage
import com.ensydo.nativeapp.ui.HeaderMenu
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.fillMaxSize
import com.ensydo.nativeapp.screens.list.ListOptions
import com.ensydo.nativeapp.screens.list.ListPart
import com.ensydo.nativeapp.screens.list.PartHead
import com.ensydo.nativeapp.screens.list.PartHeadingRow
import com.ensydo.nativeapp.screens.list.PartRow
import com.ensydo.nativeapp.screens.list.sectionAt
import com.ensydo.nativeapp.screens.list.headIsland
import com.ensydo.nativeapp.screens.list.headingText
import com.ensydo.nativeapp.screens.list.JumpSection
import com.ensydo.nativeapp.screens.list.PageJump
import com.ensydo.nativeapp.screens.list.SectionJumpMenu
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.setValue
import com.ensydo.nativeapp.ui.Chrome
import com.ensydo.nativeapp.ui.EmptyState
import com.ensydo.nativeapp.ui.EnsydoTheme
import com.ensydo.nativeapp.ui.ListGlyph
import com.ensydo.nativeapp.ui.LocalColors
import com.ensydo.nativeapp.ui.LucidePaths
import com.ensydo.nativeapp.ui.Page
import com.ensydo.nativeapp.ui.PageHead
import com.ensydo.nativeapp.ui.PageLoading
import com.ensydo.nativeapp.ui.SwipeRow
import com.ensydo.nativeapp.ui.TaskRow as TaskRowView
import com.ensydo.nativeapp.ui.lucide.Layers
import com.ensydo.nativeapp.ui.lucide.ListFilter
import com.ensydo.nativeapp.ui.lucide.Sofa
import com.ensydo.nativeapp.ui.lucide.Tag
import com.ensydo.nativeapp.ui.lucide.UserRoundCheck
import androidx.compose.foundation.lazy.itemsIndexed
import com.ensydo.nativeapp.screens.list.partTone
import com.ensydo.nativeapp.ui.Grounded
import com.ensydo.nativeapp.ui.GroupHead
import com.ensydo.nativeapp.ui.GroupedPage
import com.ensydo.nativeapp.ui.PageGroups
import com.ensydo.nativeapp.ui.above
import com.ensydo.nativeapp.ui.RowRoom
import com.ensydo.nativeapp.ui.groupGlide
import com.ensydo.nativeapp.ui.groupPlace
import com.ensydo.nativeapp.ui.headerLook
import com.ensydo.nativeapp.ui.listHead
import com.ensydo.nativeapp.ui.pageLine
import com.ensydo.nativeapp.ui.pageTone
import com.ensydo.nativeapp.ui.rememberPageGroups
import com.ensydo.nativeapp.ui.rememberUnfolded
import com.ensydo.nativeapp.ui.rowArrives
import com.ensydo.nativeapp.ui.rowGlides
import com.ensydo.nativeapp.ui.rowLeaves
import com.ensydo.nativeapp.ui.LayoutKeys

/**
 * A tag's page head: the tag's name (without its #, as the web's heading) by the tag icon, in the
 * tag's [color] (the core's `tagColor`, the web's `tag-colour`); muted until the model came.
 */
@Composable
fun tagHead(tag: String, color: String? = null): PageHead =
    LocalColors.current.let { c -> PageHead(tag, LucidePaths.Tag, if (color == null) c.mutedForeground else c.tint(color)) }

/** A tag's empty state (the web's SmartEmpty for a tag). */
@Composable
fun tagEmpty(): String = stringResource(R.string.empty_tag)

/** Anytime's, Someday's or Assigned's page head: its name by its icon, in the web's colour (`VIEW_COLOURS`), and what it is. */
@Composable
fun viewHead(kind: Route.ViewKind): PageHead {
    val c = LocalColors.current
    return when (kind) {
        Route.ViewKind.Anytime -> PageHead(stringResource(R.string.view_anytime), LucidePaths.Layers, c.anytime, subtitle = stringResource(R.string.view_anytime_subtitle))
        Route.ViewKind.Someday -> PageHead(stringResource(R.string.view_someday), LucidePaths.Sofa, c.someday, subtitle = stringResource(R.string.view_someday_subtitle))
        // @feature:views.assigned-to-me
        Route.ViewKind.Assigned -> PageHead(stringResource(R.string.view_assigned), LucidePaths.UserRoundCheck, c.violet500, subtitle = stringResource(R.string.view_assigned_subtitle))
        // @feature:notes.view
        Route.ViewKind.Notes -> notesHead()
    }
}

/**
 * A saved filter's page head: its name as the core's model has it (`ViewScreen.name`) by its [icon]
 * (null: the filter icon, the web's `lucide:list-filter`); "Untitled" for a filter without one, nothing
 * until the core's model is there ([name] null).
 */
@Composable
fun filterHead(name: String?, icon: ListGlyph? = null): PageHead =
    listHead(if (name == null) "" else name.ifEmpty { stringResource(R.string.untitled) }, icon ?: ListGlyph.Lucide(LucidePaths.ListFilter), null)
        .copy(color = LocalColors.current.mutedForeground)

/** A saved filter's empty state (the web's SmartEmpty for a saved filter). */
@Composable
fun filterEmpty(): String = stringResource(R.string.empty_filter)

/** Anytime's, Someday's or Assigned's empty state (the web's SmartEmpty, `EMPTY`: `empty_all`, Assigned its own). */
@Composable
fun viewEmpty(kind: Route.ViewKind): String =
    stringResource(
        when (kind) {
            Route.ViewKind.Assigned -> R.string.empty_assigned
            Route.ViewKind.Notes -> R.string.empty_notes_view
            else -> R.string.empty_all
        },
    )

/**
 * A view from its view model: the screen's state in, taps out. [tag] is the route's testTag. A
 * saved filter's writes its description with [onDescribe]. [smart]: Anytime's, Someday's, a
 * tag's or a saved filter's, with View options (a board too, Sk7dTdLv) and the Completed chip (its
 * look is this device's, 4jaNp1Lu).
 */
// @feature:tags.view
@Composable
fun ViewPageScreen(
    vm: ViewPageViewModel,
    head: PageHead,
    empty: String,
    tag: String,
    ui: Chrome,
    onOpenTask: (TaskRow) -> Unit,
    onCheck: (TaskRow, Boolean) -> Unit,
    onDescribe: (String, String?) -> Unit = { _, _ -> },
    notesCore: NotesCore = UniffiNotesCore(""),
    /** The view is gone (a saved filter deleted elsewhere): the page leaves, as an area's does. */
    onMissing: () -> Unit = {},
    /** Under the page the back gesture takes away: it leaves only once it's on top. */
    below: Boolean = false,
    smart: Boolean = false,
    /** A card let go in another column of the view's board: the core's batch `dropColumn`. */
    onDropColumn: ((ColumnDrop) -> Unit)? = null,
) {
    val state by vm.state.collectAsState()
    LeaveWhenGone(state, below, onMissing)
    // ⋮ offers a saved filter's description while its page is on screen, as a list's (GiCPzQ4c).
    // @feature:notes.list-description
    val described = (state as? ScreenState.Ready)?.model?.takeIf { it.filter }?.description?.isNotBlank()
    LaunchedEffect(ui, described) { ui.listDescribed = described }
    DisposableEffect(ui) { onDispose { ui.listDescribed = null } }
    // @feature:views.page-filter
    val pageFilter = rememberPageFilter(ui, vm.look, vm::setQuery, slow = (state as? ScreenState.Ready)?.model?.windowed == true)
    // @feature:tags.filter
    val chips = rememberChipTaps(vm.look, vm::cycleDone, vm::resetFilter, vm::setFilter, vm::allTags)
    // @feature:keys.layout
    LayoutKeys(ui, onLayout = vm::setLayout)
    // The view as a board (View options' Layout, Sk7dTdLv): the core's columns in place of the list.
    // @feature:views.smart-board
    val boardState by vm.board.collectAsState()
    val asBoard = vm.showsBoard.collectAsState().value
    // @feature:board.column-width
    val columnWidth by vm.columnWidth.collectAsState()
    // A saved filter deleted elsewhere while it shows as a board: the page leaves too.
    LeaveWhenGone(boardState, below || !asBoard, onMissing)
    Box(Modifier.fillMaxSize()) {
        if (asBoard) {
            SmartBoardPage(
                boardState, head, tag, ui, rememberLazyListState(), onOpenTask, onCheck, vm::showDone,
                empty = { EmptyState(empty) },
                onView = { ui.headerMenu = HeaderMenu.View },
                pageFilter = pageFilter,
                onDropColumn = onDropColumn,
                columnWidth = columnWidth,
                chips = chips,
            )
        } else CompositionLocalProvider(LocalPickDoneKind provides remember(vm) { vm::doneKind }) { ViewPageContent(
            state, head, empty, tag, ui, rememberLazyListState(), onOpenTask, onCheck, vm::window, onDescribe, notesCore,
            onView = if (smart) ({ ui.headerMenu = HeaderMenu.View }) else null,
            chips = if (smart) chips else null,
            pageFilter = pageFilter,
            onDoneOff = if (smart) ({ vm.setDoneMode(DoneMode.Off) }) else null,
            folded = vm.folds.folded.collectAsState().value,
            onToggleFold = vm.folds::toggle,
        ) }
        // @feature:views.options
        if (smart) {
            val options = if (asBoard) (boardState as? ScreenState.Ready)?.model?.board?.options else (state as? ScreenState.Ready)?.model?.options
            SmartViewCard(
                ui,
                options,
                vm::setView,
                board = asBoard,
                onLayout = vm::setLayout,
                columnWidth = columnWidth,
                onColumnWidth = vm::setColumnWidth,
                onColumnWidthDrag = vm::dragColumnWidth,
            )
        }
    }
}

/**
 * A view's page for a state: stateless, so previews and the screenshot test draw it from a fixed
 * model. Each group is the list's heading over its rows (none for grouping none), then the
 * Completed section; the heading on top sticks under the header pill, as a list's. The rows of a
 * window not read yet are placeholders of a row's height.
 */
@Composable
fun ViewPageContent(
    state: ScreenState<ViewPageModel>,
    head: PageHead,
    empty: String,
    tag: String,
    ui: Chrome,
    listState: LazyListState,
    onOpenTask: (TaskRow) -> Unit,
    onCheck: (TaskRow, Boolean) -> Unit,
    onWindow: (Int, Int) -> Unit = { _, _ -> },
    onDescribe: (String, String?) -> Unit = { _, _ -> },
    notesCore: NotesCore = UniffiNotesCore(""),
    /** The header's View button (View options); null: none. */
    onView: (() -> Unit)? = null,
    /** The filter chips' taps; null: no chips. */
    chips: ChipTaps? = null,
    /** The page filter (⋮'s Filter tasks): its field under the title while it's open. */
    pageFilter: PageFilter? = null,
    /** The Completed heading's tap: the section goes, the chip off (a list's, DoneSection.svelte); null: none. */
    onDoneOff: (() -> Unit)? = null,
    /** The groups folded away, by their key ([ViewPageModel.foldKey]). */
    folded: Set<String> = emptySet(),
    /** A group's heading tapped: folds or unfolds it; null: none folds. */
    onToggleFold: ((key: String) -> Unit)? = null,
) {
    val whole = (state as? ScreenState.Ready)?.model
    // The groups folded away without their rows: everything below lays out what's left.
    // @feature:views.sort-group
    val model = remember(whole, folded) { whole?.folded(folded) }
    val unfolded = rememberUnfolded(folded)
    val chip = chips != null && model?.chips?.any == true
    val density = LocalDensity.current
    val line = pageLine()
    // The section under the pill (C3b, 3KkysFsI), from the grown pill's bottom; only its key is read here.
    val linePx = with(density) { line.roundToPx() }
    val starts = remember(model, chip) { model?.let { partStarts(it, chip) }.orEmpty() }
    val currentKey by remember(starts, linePx) {
        derivedStateOf { sectionAt(listState.layoutInfo.visibleItemsInfo, linePx) { index, _ -> starts.lastOrNull { it.first <= index }?.second } }
    }
    val currentPart = currentKey?.let { k -> model?.parts?.firstOrNull { it.key == k } }
    var sectionsOpen by remember { mutableStateOf(false) }
    // The view as groups (P8CiNqqg): each one's colour, from the model once.
    val c = LocalColors.current
    val tones = remember(model, c) { model?.parts?.associate { it.key to c.partTone(it.head, null) }.orEmpty() }
    val groups = rememberPageGroups(tones, c.pageTone(head))

    // Which of the core's items the rows on screen are, for the view model to read around them.
    val shown by rememberUpdatedState(model)
    val chipShown by rememberUpdatedState(chip)
    LaunchedEffect(listState) {
        snapshotFlow {
            val m = shown?.takeIf { it.windowed }
            val visible = listState.layoutInfo.visibleItemsInfo
            if (m == null || visible.isEmpty()) null else coreRange(m, visible.first().index, visible.last().index, chipShown)
        }.collect { range -> if (range != null) onWindow(range.first, range.last + 1) }
    }

    // The title of the section you're in, under a header that stays (6aetNYqr).
    val doneOff by rememberUpdatedState(onDoneOff)
    val fold by rememberUpdatedState(onToggleFold)
    // What tapping a group's heading does: folds it, or for Completed turns its chip off.
    val headTap = remember { { m: ViewPageModel, p: ListPart -> if (p.head == PartHead.Completed) doneOff else fold?.let { f -> m.foldKey(p)?.let { k -> { f(k) } } } } }
    val sections = remember(starts, model, groups) {
        model?.let { m ->
            SectionHeads(
                sectionOf = { index, _ -> starts.lastOrNull { it.first <= index }?.second },
                indexOf = { k -> starts.firstOrNull { it.second == k }?.first },
                folded = { k -> m.parts.any { it.key == k && it.folded } },
                cap = { groups?.cap(it) },
            ) { k, places -> m.parts.firstOrNull { it.key == k }?.let { part -> part.head?.let { ViewHead(part, it, groups, headTap(m, part), STUCK, places) } } }
        }
    }
    val stuck = rememberStuckHead(ui, listState, sections)
    val look = headerLook()
    // @feature:views.jump-menu
    val jump = remember(model, chip, linePx) {
        model?.let { m -> PageJump(m.parts.count { it.head != null }, linePx, { currentKey }, { k -> headingIndexOf(m, k, chip) }) { jumpSections(m) } }
    }
    PageFilterInSight(pageFilter, listState)
    // A saved filter's description, as a list's (ListDescription): under its title in a header that has it, else an item.
    // @feature:notes.list-description
    val notes: (@Composable (Boolean) -> Unit)? = model?.takeIf { it.filter }?.let { m -> { head -> ListNotes(m.id.orEmpty(), m.description, ui.describe, onDescribe, notesCore, m.linked, head, onOpenTask) } }
    val abouts = aboutInHeader(look)
    GroupedPage(groups) { Page(
        head,
        ui,
        listState,
        Modifier.testTag(tag),
        flat = look,
        filters = model?.takeIf { look != null && chip }?.let { m -> { if (chips != null) FilterBar(m.chips, chips) } },
        about = notes?.takeIf { abouts }?.let { n -> { n(true) } },
        onView = onView,
        underHead = pageFilter.underHead(),
        stuck = stuck,
        section = currentPart?.let { p -> p.head?.let { headIsland(p.key, it) } },
        onSection = { sectionsOpen = true },
        sectionMenu = jump?.let { j -> { SectionJumpMenu(j, listState, sectionsOpen) { sectionsOpen = false } } },
        jump = jump,
    ) {
        if (model != null) {
            // The filter chips (the web's filter bar), while they have anything to say.
            // (In the header where it has a look of its own; an empty item then, so the rows' indices stay put.)
            if (chip && chips != null) {
                item(key = "filter-bar", contentType = "filter-bar") { if (look == null) FilterBar(model.chips, chips) }
            }
            // (Always an item, so the rows' indices stay put.)
            if (model.filter) {
                item(key = "description", contentType = "description") { if (!abouts) notes?.invoke(false) }
            }
            view(model, empty, ui, onOpenTask, onCheck, groups, headTap, unfolded)
        } else if (state is ScreenState.Loading) {
            // No frame from the core yet: a spinner, as a list's (SGDiVQ6Z).
            // @feature:lists.loading
            item(key = "loading", contentType = "loading") { PageLoading() }
        }
    } }
}

private fun LazyListScope.view(
    model: ViewPageModel,
    empty: String,
    ui: Chrome,
    onOpenTask: (TaskRow) -> Unit,
    onCheck: (TaskRow, Boolean) -> Unit,
    groups: PageGroups?,
    /** What tapping a part's heading does; null: nothing. */
    headTap: (ViewPageModel, ListPart) -> (() -> Unit)?,
    /** The groups just unfolded ([rememberUnfolded]). */
    unfolded: Set<String>,
) {
    if (model.empty) item(key = "empty") { EmptyState(empty) }
    val headed = groups?.look?.headed == true
    for (part in model.parts) {
        val h = part.head
        if (h != null) {
            item(key = "gap:" + part.key, contentType = "gap") { Spacer(groupGlide().height(groups.above(first = part === model.parts.first() && !model.empty))) }
            item(key = "head:" + part.key, contentType = "head") {
                Box(groupGlide().sticks(part.key)) { ViewHead(part, h, groups, headTap(model, part)) }
            }
        }
        val opened = model.foldKey(part) in unfolded
        itemsIndexed(part.rows, key = { _, it -> part.key + "/" + it.task.id }, contentType = { _, it -> if (it.placeholder) "placeholder" else "task" }) { i, row ->
            val place = groupPlace(i, part.rows.size, headed && h != null)
            if (row.placeholder) {
                Grounded(groups, part.key, place) { RowRoom(ROW_HEIGHT) }
                return@itemsIndexed
            }
            Grounded(groups, part.key, place) { SwipeRow(
                task = row.task,
                ui = ui,
                onCheck = onCheck,
                modifier = Modifier.animateItem(fadeInSpec = rowArrives(ui, row.task.id, opened), placementSpec = rowGlides(), fadeOutSpec = rowLeaves(groups)),
            ) {
                TaskRowView(
                    task = row.task,
                    ui = ui,
                    onOpen = { onOpenTask(row.task) },
                    onCheck = onCheck,
                    // Each row says its list, unless the group's heading names it (SmartView.svelte).
                    showList = model.options.group != "list" || h == PartHead.Completed,
                    plusGroup = plusGroupOf(h),
                    lines = model.options.lines,
                    // A note's first lines in the Notes view (the core's preview).
                    description = row.description,
                    descriptionLines = NOTE_LINES,
                    // @feature:lists.color-on-tasks
                    tinted = true,
                )
            } }
        }
    }
}

/** The heading of [part]; [onTap] folds it (Completed's: its chip off); [key], [places]: as [GroupHead]'s. */
@Composable
private fun ViewHead(part: ListPart, head: PartHead, groups: PageGroups?, onTap: (() -> Unit)?, key: Any = part.key, places: State<Map<Any, GroupPlace>> = noPlaces) =
    GroupHead(groups, part.key, alone = part.rows.isEmpty(), key = key, moved = places) {
        val tag = Modifier.testTag("section-" + part.key)
        if (head == PartHead.Completed) CompletedHeading(part.completed, onTap, tag, chips = key != STUCK) else PartHeadingRow(head, folded = part.folded, onTap = onTap, modifier = tag)
    }

/** A note's preview lines at most (TaskRow.svelte's `line-clamp-3` in the Notes view). */
private const val NOTE_LINES = 3

/** A one-line task row's height (ui/ListScreen.kt `TaskRow`), a placeholder's. */
private val ROW_HEIGHT = 44.dp

/**
 * The items above the first part: the page's header, the Completed chip ([chip]), a saved
 * filter's description and the empty state, when they show.
 */
private fun itemsAbove(model: ViewPageModel, chip: Boolean) = 1 + (if (chip) 1 else 0) + (if (model.filter) 1 else 0) + if (model.empty) 1 else 0

/** Calls [on] with each part and the list index of its heading (or first row), as [view] lays the items out. */
private inline fun walk(model: ViewPageModel, chip: Boolean, on: (ListPart, Int) -> Unit) {
    var i = itemsAbove(model, chip)
    for (part in model.parts) {
        if (part.head != null) i++ // the gap
        on(part, i)
        if (part.head != null) i++
        i += part.rows.size
    }
}

/** Where each part starts among the list items, with its key while it has a heading (the section an item is in, C3b). */
internal fun partStarts(model: ViewPageModel, chip: Boolean = false): List<Pair<Int, String?>> {
    val out = ArrayList<Pair<Int, String?>>()
    walk(model, chip) { part, i -> out.add(i to part.key.takeIf { part.head != null }) }
    return out
}

/** The list item of part [key]'s heading; null when it has none. */
private fun headingIndexOf(model: ViewPageModel, key: String, chip: Boolean): Int? {
    var found: Int? = null
    walk(model, chip) { part, i -> if (part.key == key && part.head != null) found = i }
    return found
}

/** The jump menu's rows for a view (C3b): its groups' headings, each with its open count. */
@Composable
private fun jumpSections(model: ViewPageModel): List<JumpSection> =
    model.parts.mapNotNull { p -> p.head?.let { JumpSection(p.key, headingText(it), p.open) } }

/**
 * The core's items (`ListPart.at` on) the rows among list items [first] to [last] are, as
 * [view] lays them out; null when none is a row.
 */
internal fun coreRange(model: ViewPageModel, first: Int, last: Int, chip: Boolean = false): IntRange? {
    var lo = Int.MAX_VALUE
    var hi = -1
    walk(model, chip) { part, i ->
        val rowsAt = if (part.head != null) i + 1 else i
        val a = maxOf(first, rowsAt)
        val b = minOf(last, rowsAt + part.rows.size - 1)
        if (a <= b && part.at >= 0) {
            lo = minOf(lo, part.at + a - rowsAt)
            hi = maxOf(hi, part.at + b - rowsAt)
        }
    }
    return if (hi < 0) null else lo..hi
}

private fun rows(vararg titles: String, done: Boolean = false) =
    titles.mapIndexed { i, t -> PartRow(TaskRow(t.lowercase().take(6) + i, t, done, "work"), 0) }

/**
 * Tag `work`'s view for previews and the screenshot test: ungrouped by due date (the core's
 * default), with a nested tag's task (`work/meeting`) among them, and the Completed section.
 */
internal val sampleTagView = ViewPageModel(
    kind = "tag",
    name = null,
    options = ListOptions(group = "none", sort = "due", dir = "asc", doneMode = DoneMode.Section, groupings = emptyList(), sortings = emptyList()),
    parts = listOf(
        ListPart("all", null, rows("Send the invoice", "Prepare the standup", "Review the release notes"), 3),
        ListPart("done", PartHead.Completed, rows("Book the meeting room", done = true), 1),
    ),
    doneCount = 1,
    offersDone = true,
)

@Preview(name = "Light", widthDp = 412, heightDp = 915, showBackground = true)
@Preview(name = "Dark", widthDp = 412, heightDp = 915, showBackground = true, uiMode = Configuration.UI_MODE_NIGHT_YES)
@Composable
private fun TagViewPreview() {
    EnsydoTheme {
        ViewPageContent(ScreenState.Ready(sampleTagView), tagHead("work"), tagEmpty(), "route-tag", remember { Chrome() }, rememberLazyListState(), {}, { _, _ -> })
    }
}
