package com.ensydo.nativeapp.screens.list

import android.content.res.Configuration
import androidx.compose.animation.core.tween
import androidx.compose.foundation.background
import androidx.compose.foundation.horizontalScroll
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.BoxScope
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.ColumnScope
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.WindowInsets
import androidx.compose.foundation.layout.asPaddingValues
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.statusBars
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.lazy.LazyListScope
import androidx.compose.foundation.lazy.LazyListState
import androidx.compose.foundation.lazy.items
import androidx.compose.foundation.lazy.rememberLazyListState
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.verticalScroll
import androidx.compose.runtime.Composable
import androidx.compose.runtime.collectAsState
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.derivedStateOf
import androidx.compose.runtime.getValue
import androidx.compose.runtime.remember
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.graphicsLayer
import androidx.compose.ui.platform.LocalDensity
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.res.stringResource
import androidx.compose.ui.text.style.TextAlign
import androidx.compose.ui.tooling.preview.Preview
import androidx.compose.ui.unit.Dp
import androidx.compose.ui.unit.dp
import com.ensydo.nativeapp.R
import com.ensydo.nativeapp.TaskRow
import com.ensydo.nativeapp.screens.ScreenState
import com.ensydo.nativeapp.ui.Chrome
import com.ensydo.nativeapp.ui.Ease
import com.ensydo.nativeapp.ui.EmptyState
import com.ensydo.nativeapp.ui.EnsydoSheet
import com.ensydo.nativeapp.ui.EnsydoTheme
import com.ensydo.nativeapp.ui.EnsydoTokens
import com.ensydo.nativeapp.ui.Ico
import com.ensydo.nativeapp.ui.LocalColors
import com.ensydo.nativeapp.ui.LucidePaths
import com.ensydo.nativeapp.ui.Page
import com.ensydo.nativeapp.ui.PageHead
import com.ensydo.nativeapp.ui.PressBox
import com.ensydo.nativeapp.ui.SheetKind
import com.ensydo.nativeapp.ui.Txt
import com.ensydo.nativeapp.ui.Type
import com.ensydo.nativeapp.ui.tap
import com.ensydo.nativeapp.ui.TaskRow as TaskRowView
import java.time.LocalDate
import java.time.format.TextStyle
import java.util.Locale

/** A section heading's height; the sticky heading is placed by it. */
private val HEAD_HEIGHT = 40.dp

/** The items above a list's first heading: the page's header and the filter bar. */
private const val ITEMS_ABOVE = 2

/** A list's page from its view model: the screen's state in, taps out. */
@Composable
fun ListPageScreen(
    vm: ListViewModel,
    ui: Chrome,
    head: PageHead,
    tag: String,
    listState: LazyListState,
    onOpenTask: (TaskRow) -> Unit,
    onCheck: (TaskRow, Boolean) -> Unit,
    onPainted: () -> Unit = {},
) {
    val state by vm.state.collectAsState()
    // The first content is on its way to the screen: the cold-start report waits for it.
    if (state is ScreenState.Ready) LaunchedEffect(Unit) { onPainted() }
    val folded by vm.folded.collectAsState()
    ListContent(
        state = state,
        folded = folded,
        ui = ui,
        head = head,
        tag = tag,
        listState = listState,
        onOpenTask = onOpenTask,
        onCheck = onCheck,
        onCycleDone = vm::cycleDone,
        onSetDone = vm::setDoneMode,
        onReset = vm::reset,
        onToggleFold = vm::toggleFold,
        onView = vm::setView,
    )
}

/** The list's page for a state: stateless, so previews and the screenshot test draw it from a fixed model. */
@Composable
fun ListContent(
    state: ScreenState<ListModel>,
    folded: Set<String>,
    ui: Chrome,
    head: PageHead,
    tag: String,
    listState: LazyListState,
    onOpenTask: (TaskRow) -> Unit,
    onCheck: (TaskRow, Boolean) -> Unit,
    onCycleDone: () -> Unit,
    onSetDone: (DoneMode) -> Unit,
    onReset: () -> Unit,
    onToggleFold: (String) -> Unit,
    onView: (ViewConfig) -> Unit,
) {
    val model = (state as? ScreenState.Ready)?.model
    val density = LocalDensity.current
    val status = WindowInsets.statusBars.asPaddingValues().calculateTopPadding()
    val inset = status + 58.dp
    val shown = if (model != null) head.copy(title = model.name) else head

    // The list items that are headings (for the sticky one): the page's header and the filter bar come first.
    val headings = remember(model, folded) { model?.let { headingIndices(it, folded) }.orEmpty() }
    val insetPx = with(density) { inset.roundToPx() }
    val heightPx = with(density) { HEAD_HEIGHT.roundToPx() }
    fun stuckNow(): Stuck? {
        val info = listState.layoutInfo
        val visible = info.visibleItemsInfo
        val first = visible.firstOrNull() ?: return null
        return stuckHeading(
            headings,
            first.index,
            { index ->
                var offset: Int? = null
                for (i in visible.indices) if (visible[i].index == index) { offset = visible[i].offset; break }
                offset
            },
            insetPx,
            heightPx,
        )
    }
    // Only which heading sticks is read here; where it sits is read in the layer, so a push doesn't recompose the page.
    val stuckIndex by remember(headings, insetPx, heightPx) { derivedStateOf { stuckNow()?.index } }
    val stuckPart = stuckIndex?.let { i -> model?.let { m -> partAt(m, folded, i) } }

    // The model went (another account, the core closing): the sheet over it goes too, so the bar comes back.
    LaunchedEffect(model == null) {
        if (model == null && ui.sheet == SheetKind.ViewOptions) ui.sheet = null
    }

    Page(
        shown,
        ui,
        listState,
        Modifier.testTag(tag),
        onView = if (model != null) ({ ui.sheet = SheetKind.ViewOptions }) else null,
        overlay = {
            val part = stuckPart
            if (part != null && model != null) {
                Box(Modifier.fillMaxWidth().graphicsLayer { translationY = (stuckNow()?.y ?: insetPx).toFloat() }) {
                    PartHeading(model, part, folded, onToggleFold, onSetDone)
                }
            }
        },
    ) {
        if (model != null) {
            item(key = "filters", contentType = "filters") {
                FilterBar(model, onCycleDone, onReset)
            }
            list(model, folded, ui, stuckPart?.key, onOpenTask, onCheck, onToggleFold, onSetDone)
        }
    }

    EnsydoSheet(visible = ui.sheet == SheetKind.ViewOptions && model != null, onDismiss = { ui.sheet = null }) {
        if (model != null) ViewOptionsBody(model, onView)
    }
}

private fun LazyListScope.list(
    model: ListModel,
    folded: Set<String>,
    ui: Chrome,
    stuckKey: String?,
    onOpenTask: (TaskRow) -> Unit,
    onCheck: (TaskRow, Boolean) -> Unit,
    onToggleFold: (String) -> Unit,
    onSetDone: (DoneMode) -> Unit,
) {
    if (model.parts.all { it.rows.isEmpty() && it.head !is PartHead.Section }) {
        item(key = "empty") { EmptyState("What's up next?", "Tap + to add a task.") }
    }
    for (part in model.parts) {
        val isFolded = isFolded(model, part, folded)
        if (part.head != null) {
            item(key = "head:" + part.key, contentType = "head") {
                Box(Modifier.graphicsLayer { alpha = if (stuckKey == part.key) 0f else 1f }) {
                    PartHeading(model, part, folded, onToggleFold, onSetDone, Modifier.testTag("section-" + part.key))
                }
            }
        }
        if (isFolded) continue
        items(part.rows, key = { part.key + "/" + it.task.id }, contentType = { "task" }) { row ->
            TaskRowView(
                task = row.task,
                ui = ui,
                onOpen = { onOpenTask(row.task) },
                onCheck = onCheck,
                // Subtasks sit under their parent, indented.
                modifier = Modifier
                    .animateItem(fadeInSpec = null, placementSpec = tween(EnsydoTokens.duration.move, easing = Ease.Out), fadeOutSpec = null)
                    .padding(start = INDENT * row.depth),
            )
        }
    }
}

private val INDENT = 24.dp

/** The fold key of a part: the section's id, `<list>:pinned`; null where a part can't fold. */
internal fun foldKey(model: ListModel, part: ListPart): String? = when (val h = part.head) {
    PartHead.Pinned -> model.id + ":pinned"
    is PartHead.Section -> h.id
    else -> null
}

internal fun isFolded(model: ListModel, part: ListPart, folded: Set<String>): Boolean =
    foldKey(model, part)?.let { it in folded } ?: false

/** The list item index of each heading, in order (after the page's header and the filter bar). */
internal fun headingIndices(model: ListModel, folded: Set<String>): List<Int> {
    var i = ITEMS_ABOVE
    val out = ArrayList<Int>()
    if (model.parts.all { it.rows.isEmpty() && it.head !is PartHead.Section }) i++
    for (part in model.parts) {
        if (part.head != null) out.add(i++)
        if (!isFolded(model, part, folded)) i += part.rows.size
    }
    return out
}

private fun partAt(model: ListModel, folded: Set<String>, index: Int): ListPart? {
    var i = ITEMS_ABOVE
    if (model.parts.all { it.rows.isEmpty() && it.head !is PartHead.Section }) i++
    for (part in model.parts) {
        if (part.head != null) {
            if (i == index) return part
            i++
        }
        if (!isFolded(model, part, folded)) i += part.rows.size
    }
    return null
}

/**
 * A section's heading (phone): its name in 17 sp semibold, the count of its open tasks, a
 * chevron while folded, then a hairline to the row's end. Tapping folds it; Completed's turns
 * the Completed chip off.
 */
@Composable
private fun PartHeading(
    model: ListModel,
    part: ListPart,
    folded: Set<String>,
    onToggleFold: (String) -> Unit,
    onSetDone: (DoneMode) -> Unit,
    modifier: Modifier = Modifier,
) {
    val c = LocalColors.current
    val head = part.head ?: return
    val key = foldKey(model, part)
    val isFolded = key != null && key in folded
    val tap: (() -> Unit)? = when {
        key != null -> ({ onToggleFold(key) })
        head is PartHead.Completed -> ({ onSetDone(DoneMode.Off) })
        else -> null
    }
    Row(
        modifier
            .fillMaxWidth()
            .height(HEAD_HEIGHT)
            .background(c.background)
            .then(if (tap != null) Modifier.tap(onClick = tap) else Modifier)
            .padding(horizontal = 16.dp),
        verticalAlignment = Alignment.CenterVertically,
    ) {
        Txt(headingText(head), Type.section, if (head is PartHead.Group && head.kind == "overdue") c.destructive else c.foreground)
        Spacer(Modifier.width(8.dp))
        Txt(part.open.toString(), Type.xs, c.subtleForeground)
        if (isFolded) {
            Spacer(Modifier.width(4.dp))
            Ico(LucidePaths.ChevronRight, c.subtleForeground, 14.dp)
        }
        Spacer(Modifier.width(10.dp))
        Box(Modifier.weight(1f).height(1.dp).background(c.border))
    }
}

@Composable
private fun headingText(head: PartHead): String = when (head) {
    PartHead.Pinned -> stringResource(R.string.group_pinned)
    is PartHead.Section -> head.name
    PartHead.Completed -> stringResource(R.string.view_completed)
    is PartHead.Group -> when (head.kind) {
        "overdue" -> stringResource(R.string.overdue)
        "day" -> when (head.days) {
            0L -> stringResource(R.string.day_today)
            1L -> stringResource(R.string.day_tomorrow)
            else -> head.date?.let { runCatching { LocalDate.parse(it).dayOfWeek.getDisplayName(TextStyle.FULL, Locale.getDefault()) }.getOrNull() }.orEmpty()
        }
        "later" -> stringResource(R.string.group_later)
        "noDate" -> stringResource(R.string.no_date)
        "priority" -> priorityLabel(head.priority)
        "tag" -> head.tag.orEmpty()
        "noTag" -> stringResource(R.string.group_no_tag)
        else -> ""
    }
}

@Composable
private fun priorityLabel(p: Int): String = stringResource(
    when (p) {
        3 -> R.string.priority_high
        2 -> R.string.priority_medium
        1 -> R.string.priority_low
        else -> R.string.priority_none
    },
)

// The filter bar ----------------------------------------------------------------------------------

/**
 * The filter bar, at the top of the scrolling content: pill chips. Completed (when the list has
 * completed tasks, or shows them) cycles off, inline, section; Reset shows while something is
 * filtered.
 */
@Composable
private fun FilterBar(model: ListModel, onCycleDone: () -> Unit, onReset: () -> Unit) {
    val mode = model.options.doneMode
    val filtered = mode != DoneMode.Off
    val showDone = model.doneCount > 0 || filtered
    if (!showDone) return
    Row(
        Modifier
            .fillMaxWidth()
            .horizontalScroll(rememberScrollState())
            .padding(horizontal = 16.dp, vertical = 4.dp)
            .testTag("filter-bar"),
        horizontalArrangement = Arrangement.spacedBy(6.dp),
        verticalAlignment = Alignment.CenterVertically,
    ) {
        if (filtered) {
            Chip(LucidePaths.RotateCcw, stringResource(R.string.filter_reset), null, false, "filter-reset", onReset)
        }
        Chip(
            if (mode == DoneMode.Section) LucidePaths.ArrowDownToLine else LucidePaths.CircleCheck,
            stringResource(R.string.view_completed),
            model.doneCount,
            filtered,
            "filter-completed",
        ) { onCycleDone() }
    }
}

/** A filter pill: 32 dp tall, 12 dp sides, 6 dp gaps, fully round; accent when on. */
@Composable
private fun Chip(icon: List<String>, label: String, count: Int?, on: Boolean, tag: String, onClick: () -> Unit) {
    val c = LocalColors.current
    val ink = if (on) c.foreground else c.mutedForeground
    PressBox(
        onClick = onClick,
        modifier = Modifier.heightIn(min = 32.dp).testTag(tag),
        shape = CircleShape,
        fill = if (on) c.accent else Color.Transparent,
    ) {
        Row(Modifier.padding(horizontal = 12.dp), horizontalArrangement = Arrangement.spacedBy(6.dp), verticalAlignment = Alignment.CenterVertically) {
            Ico(icon, ink, 12.dp)
            Txt(label, Type.body, ink)
            if (count != null) Txt(count.toString(), Type.bar, c.mutedForeground)
        }
    }
}

// View options -------------------------------------------------------------------------------------

/** The View options sheet: how the list sorts and groups, written as the list's whole view config. */
@Composable
private fun ColumnScope.ViewOptionsBody(model: ListModel, onView: (ViewConfig) -> Unit) {
    val c = LocalColors.current
    val o = model.options
    fun set(group: String = o.group, sort: String = o.sort, dir: String = o.dir) = onView(ViewConfig(group, sort, dir))
    Column(Modifier.verticalScroll(rememberScrollState()).testTag("view-sheet")) {
        Txt(
            model.name,
            Type.sheetTitle,
            c.foreground,
            Modifier.fillMaxWidth().padding(start = 20.dp, end = 20.dp, top = 2.dp, bottom = 8.dp),
            align = TextAlign.Center,
        )
        SheetLabel(stringResource(R.string.view_sort))
        for (s in o.sortings) OptionRow(sortLabel(s), s == o.sort, "view-sort-$s") { set(sort = s) }
        if (o.sort != "manual") {
            val asc = o.dir == "asc"
            OptionRow(dirLabel(o.sort, asc), false, "view-dir") { set(dir = if (asc) "desc" else "asc") }
        }
        SheetLabel(stringResource(R.string.view_group))
        for (g in o.groupings) OptionRow(groupLabel(g), g == o.group, "view-group-$g") { set(group = g) }
        Spacer(Modifier.height(16.dp))
    }
}

@Composable
private fun SheetLabel(text: String) {
    Txt(text, Type.label, LocalColors.current.mutedForeground, Modifier.padding(start = 20.dp, end = 20.dp, top = 12.dp, bottom = 4.dp))
}

@Composable
private fun OptionRow(label: String, selected: Boolean, tag: String, onClick: () -> Unit) {
    val c = LocalColors.current
    PressBox(
        onClick = onClick,
        modifier = Modifier.padding(horizontal = 8.dp).fillMaxWidth().height(44.dp).testTag(tag),
        shape = RoundedCornerShape(EnsydoTokens.radius.control),
        contentAlignment = Alignment.CenterStart,
    ) {
        Row(Modifier.padding(horizontal = 12.dp), verticalAlignment = Alignment.CenterVertically) {
            Txt(label, if (selected) Type.rowSemibold else Type.row, c.foreground, Modifier.weight(1f))
            if (selected) Ico(LucidePaths.Check, c.foreground, 18.dp)
        }
    }
}

@Composable
private fun sortLabel(s: String): String = stringResource(
    when (s) {
        "manual" -> R.string.sort_manual_short
        "due" -> R.string.sort_due
        "priority" -> R.string.sort_priority
        "title" -> R.string.sort_title
        else -> R.string.sort_changed
    },
)

@Composable
private fun dirLabel(sort: String, asc: Boolean): String = stringResource(
    when (sort) {
        "due" -> if (asc) R.string.dir_due_asc else R.string.dir_due_desc
        "priority" -> if (asc) R.string.dir_priority_asc else R.string.dir_priority_desc
        "title" -> if (asc) R.string.dir_title_asc else R.string.dir_title_desc
        else -> if (asc) R.string.dir_changed_asc else R.string.dir_changed_desc
    },
)

@Composable
private fun groupLabel(g: String): String = stringResource(
    when (g) {
        "section" -> R.string.group_section
        "none" -> R.string.group_none
        "due" -> R.string.group_due
        "priority" -> R.string.group_priority
        else -> R.string.group_tag
    },
)

// Samples ------------------------------------------------------------------------------------------

private fun t(id: String, title: String, done: Boolean = false) = TaskRow(id, title, done, "work")

/** A list with a Pinned group, a loose task, sections (one empty, one folded) and completed tasks, for previews and the screenshot test. */
internal val sampleList = ListModel(
    id = "work",
    name = "Work",
    options = ListOptions(
        group = "section",
        sort = "manual",
        dir = "asc",
        doneMode = DoneMode.Off,
        groupings = listOf("section", "none", "due", "priority", "tag"),
        sortings = listOf("manual", "due", "priority", "title", "changed"),
    ),
    parts = listOf(
        ListPart("pinned", PartHead.Pinned, listOf(PartRow(t("p1", "Prepare the quarterly review"), 0)), 1),
        ListPart("none", null, listOf(PartRow(t("n1", "Reply to the landlord"), 0)), 1),
        ListPart(
            "sec:s1",
            PartHead.Section("s1", "This week"),
            listOf(
                PartRow(t("a1", "Book the venue"), 0),
                PartRow(t("a2", "Confirm the caterer"), 1),
                PartRow(t("a3", "Send the invitations"), 0),
            ),
            2,
        ),
        ListPart("sec:s2", PartHead.Section("s2", "Later"), listOf(PartRow(t("b1", "Plan the offsite"), 0)), 1),
        ListPart("sec:s3", PartHead.Section("s3", "Someday"), emptyList(), 0),
    ),
    doneCount = 3,
)

@Preview(name = "Light", widthDp = 412, heightDp = 915, showBackground = true)
@Preview(name = "Dark", widthDp = 412, heightDp = 915, showBackground = true, uiMode = Configuration.UI_MODE_NIGHT_YES)
@Composable
private fun ListPreview() {
    EnsydoTheme {
        val c = LocalColors.current
        ListContent(
            ScreenState.Ready(sampleList),
            emptySet(),
            remember { Chrome() },
            PageHead("Work", LucidePaths.List, c.foreground),
            "route-list",
            rememberLazyListState(),
            {}, { _, _ -> }, {}, {}, {}, {}, {},
        )
    }
}
