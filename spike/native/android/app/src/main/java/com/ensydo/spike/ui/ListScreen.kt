package com.ensydo.spike.ui

import androidx.compose.animation.core.Animatable
import androidx.compose.animation.core.animateFloatAsState
import androidx.compose.animation.core.tween
import androidx.compose.foundation.background
import androidx.compose.foundation.interaction.collectIsDraggedAsState
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.PaddingValues
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.WindowInsets
import androidx.compose.foundation.layout.asPaddingValues
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.navigationBars
import androidx.compose.foundation.layout.offset
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.statusBars
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.layout.widthIn
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.LazyListState
import androidx.compose.foundation.lazy.items
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.runtime.setValue
import androidx.compose.runtime.snapshotFlow
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.draw.drawBehind
import androidx.compose.ui.geometry.Offset
import androidx.compose.ui.geometry.Rect
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.graphicsLayer
import androidx.compose.ui.layout.Layout
import androidx.compose.ui.layout.boundsInRoot
import androidx.compose.ui.layout.onGloballyPositioned
import androidx.compose.ui.platform.LocalDensity
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.unit.Constraints
import androidx.compose.ui.unit.dp
import com.ensydo.spike.Place
import com.ensydo.spike.UiState
import java.time.LocalDate
import java.time.format.DateTimeFormatter
import java.util.Locale
import kotlin.math.hypot
import kotlin.math.max
import kotlinx.coroutines.coroutineScope
import kotlinx.coroutines.delay
import kotlinx.coroutines.launch
import uniffi.ensydo_core.TaskView

/** Title, mark and colour of the page a place shows. */
data class PageHead(val title: String, val icon: List<String>, val color: Color, val mixed: Boolean)

@Composable
fun pageHead(state: UiState): PageHead {
    val c = LocalColors.current
    return when (val p = state.place) {
        Place.Inbox -> PageHead("Inbox", LucidePaths.Inbox, c.info, false)
        Place.Today -> PageHead("Today", LucidePaths.CalendarCheck, c.amber500, true)
        Place.Upcoming -> PageHead("Upcoming", LucidePaths.CalendarRange, c.red500, true)
        Place.Routines -> PageHead("Routines", LucidePaths.Repeat, c.foreground, false)
        is Place.Lst -> {
            val l = state.list(p.id)
            when {
                l == null -> PageHead("", LucidePaths.List, c.foreground, false)
                l.inbox -> PageHead("Inbox", LucidePaths.Inbox, c.info, false)
                else -> PageHead(l.name, LucidePaths.List, if (l.color == null) c.foreground else c.tint(l.color), false)
            }
        }
    }
}

/** A task's date as the rows and chips say it. */
fun dateLabel(date: String?, time: String? = null): String? {
    if (date == null) return null
    val d = runCatching { LocalDate.parse(date) }.getOrNull() ?: return date
    val today = LocalDate.now()
    val day = when {
        d == today -> "Today"
        d == today.plusDays(1) -> "Tomorrow"
        d == today.minusDays(1) -> "Yesterday"
        d.isAfter(today) && d.isBefore(today.plusDays(7)) -> d.format(DateTimeFormatter.ofPattern("EEEE", Locale.getDefault()))
        d.year == today.year -> d.format(DateTimeFormatter.ofPattern("EEE, MMM d", Locale.getDefault()))
        else -> d.format(DateTimeFormatter.ofPattern("MMM d, yyyy", Locale.getDefault()))
    }
    return if (time.isNullOrBlank()) day else "$day $time"
}

private fun isLate(date: String?) = date != null && date < LocalDate.now().toString()
private fun isToday(date: String?) = date == LocalDate.now().toString()

/**
 * A list page: the large title (24/650) with View and ⋮, filter chips, 44 dp task rows with no
 * lines; past 10 dp of scroll the title moves into a 52 dp header pill.
 */
@Composable
fun ListScreen(
    state: UiState,
    ui: Chrome,
    listState: LazyListState,
    showCompleted: Boolean,
    onToggleCompleted: () -> Unit,
    onOpenTask: (TaskView) -> Unit,
    onCheck: (TaskView, Boolean) -> Unit,
    onSignIn: () -> Unit,
    modifier: Modifier = Modifier,
) {
    val c = LocalColors.current
    val head = pageHead(state)
    val density = LocalDensity.current
    val status = WindowInsets.statusBars.asPaddingValues().calculateTopPadding()
    val nav = WindowInsets.navigationBars.asPaddingValues().calculateBottomPadding()
    val open = state.tasks.filter { !it.done }
    val doneCount = state.tasks.size - open.size
    val shown = if (showCompleted) state.tasks else open

    val dragged by listState.interactionSource.collectIsDraggedAsState()
    LaunchedEffect(dragged) { ui.listDragging = dragged }

    // The header pill: on past 10 dp of scroll, off again under 3 dp.
    var pill by remember { mutableStateOf(false) }
    LaunchedEffect(listState) {
        val on = with(density) { 10.dp.toPx() }
        val off = with(density) { 3.dp.toPx() }
        snapshotFlow { if (listState.firstVisibleItemIndex > 0) Int.MAX_VALUE else listState.firstVisibleItemScrollOffset }
            .collect { y ->
                if (!pill && y > on) pill = true else if (pill && y < off) pill = false
            }
    }
    val pillT by animateFloatAsState(if (pill) 1f else 0f, tween(250, easing = Ease.CssEaseInOut), label = "pill")
    val pillFade by animateFloatAsState(if (pill) 1f else 0f, tween(150, easing = Ease.CssEaseInOut), label = "pillFade")

    Box(modifier.fillMaxSize()) {
        LazyColumn(
            state = listState,
            modifier = Modifier.fillMaxSize().testTag("tasks"),
            contentPadding = PaddingValues(bottom = 180.dp + nav),
        ) {
            item(key = "header") {
                Column(
                    Modifier
                        .fillMaxWidth()
                        .padding(start = 16.dp, end = 4.dp, top = 12.dp + status),
                ) {
                    Row(Modifier.height(44.dp), verticalAlignment = Alignment.CenterVertically) {
                        Row(
                            Modifier.weight(1f).graphicsLayer { alpha = 1f - pillT },
                            verticalAlignment = Alignment.CenterVertically,
                        ) {
                            Box(Modifier.size(32.dp), contentAlignment = Alignment.CenterStart) {
                                Ico(head.icon, head.color, 24.dp)
                            }
                            Spacer(Modifier.width(8.dp))
                            Txt(head.title, Type.title, c.foreground, Modifier.testTag("page-title"))
                        }
                        HeaderButton(LucidePaths.Settings2, "View", "list-view") { ui.headerMenu = HeaderMenu.View }
                        HeaderButton(LucidePaths.EllipsisVertical, "More", "list-more") { ui.headerMenu = HeaderMenu.More }
                    }
                    if (state.place == Place.Today) {
                        Txt(
                            LocalDate.now().format(DateTimeFormatter.ofPattern("EEEE, MMMM d", Locale.getDefault())),
                            Type.xs,
                            c.mutedForeground,
                            Modifier.padding(start = 40.dp).offset(y = (-6).dp),
                        )
                    }
                    Row(
                        Modifier.height(44.dp).padding(top = 4.dp),
                        verticalAlignment = Alignment.CenterVertically,
                    ) {
                        if (doneCount > 0) {
                            Row(
                                Modifier
                                    .clip(RoundedCornerShape(10.dp))
                                    .background(if (showCompleted) c.accent else Color.Transparent)
                                    .tap(onClick = onToggleCompleted)
                                    .padding(horizontal = 0.dp, vertical = 6.dp)
                                    .padding(end = 8.dp),
                                verticalAlignment = Alignment.CenterVertically,
                            ) {
                                Ico(LucidePaths.CircleCheck, c.mutedForeground, 14.dp)
                                Spacer(Modifier.width(6.dp))
                                Txt("Completed", Type.row, c.mutedForeground)
                                Spacer(Modifier.width(6.dp))
                                Txt("$doneCount", Type.xs, c.mutedForeground)
                            }
                        }
                    }
                }
            }

            if (state.account == null) {
                item(key = "signed-out") { SignedOut(onSignIn) }
            } else if (state.place == Place.Routines) {
                item(key = "routines") {
                    EmptyState("No routines here yet", "Routines aren't part of this spike's core.")
                }
            } else if (shown.isEmpty()) {
                item(key = "empty") {
                    when (state.place) {
                        Place.Inbox -> EmptyState("What's up next?", "Tap + to add a task.")
                        Place.Today -> EmptyState("Nothing planned for today.", "Tap + to add a task for today.")
                        Place.Upcoming -> EmptyState("Nothing coming up", "Tasks with a date after today show here.")
                        else -> EmptyState("No tasks or notes yet", "Tap + to add a task or note.")
                    }
                }
            } else if (state.place == Place.Upcoming) {
                val byDate = shown.groupBy { it.date ?: "" }
                byDate.forEach { (date, tasks) ->
                    item(key = "h-$date") {
                        SectionHeading(dateLabel(date) ?: date, tasks.size, c.foreground, Modifier.animateItem())
                    }
                    items(tasks, key = { it.id }) { t ->
                        TaskRow(
                            task = t, ui = ui, listName = if (head.mixed) state.list(t.listId)?.name else null,
                            listColor = state.list(t.listId)?.color, inboxList = state.list(t.listId)?.inbox == true,
                            onOpen = { onOpenTask(t) }, onCheck = onCheck,
                            modifier = Modifier.animateItem(fadeInSpec = null, placementSpec = tween(240, easing = Ease.Out), fadeOutSpec = null),
                        )
                    }
                }
            } else {
                items(shown, key = { it.id }) { t ->
                    TaskRow(
                        task = t, ui = ui, listName = if (head.mixed) state.list(t.listId)?.name else null,
                        listColor = state.list(t.listId)?.color, inboxList = state.list(t.listId)?.inbox == true,
                        onOpen = { onOpenTask(t) }, onCheck = onCheck,
                        modifier = Modifier.animateItem(fadeInSpec = null, placementSpec = tween(240, easing = Ease.Out), fadeOutSpec = null),
                    )
                }
            }
        }

        // The header pill: 52 dp, 12 dp from the sides, 6 dp under the status bar, radius 26.
        if (pillFade > 0f) {
            Box(
                Modifier
                    .padding(start = 12.dp, end = 12.dp, top = status + 6.dp)
                    .fillMaxWidth()
                    .height(52.dp)
                    .graphicsLayer {
                        alpha = pillFade
                        val s = 0.94f + 0.06f * pillT
                        scaleX = s
                        scaleY = s
                    }
                    .drawBehind {
                        drawShadowLayers(c.shadowIsland, Offset.Zero, size, 26.dp.toPx())
                    }
                    .background(c.island, RoundedCornerShape(26.dp))
                    .tap(role = null) { },
            ) {
                Row(
                    Modifier.fillMaxSize().padding(start = 20.dp, end = 4.dp).offset(y = 1.dp),
                    verticalAlignment = Alignment.CenterVertically,
                ) {
                    Txt(
                        head.title,
                        Type.pillTitle,
                        c.foreground,
                        Modifier.weight(1f).graphicsLayer { translationX = 24.dp.toPx() * (1f - pillT) },
                    )
                    HeaderButton(LucidePaths.EllipsisVertical, "More", "pill-more") { ui.headerMenu = HeaderMenu.More }
                }
            }
        }
    }
}

@Composable
private fun HeaderButton(icon: List<String>, label: String, tag: String, onClick: () -> Unit) {
    val c = LocalColors.current
    PressBox(
        onClick = onClick,
        modifier = Modifier
            .size(44.dp)
            .testTag(tag)
            .semantics { contentDescription = label },
        shape = CircleShape,
    ) {
        Ico(icon, c.foreground, 20.dp)
    }
}

@Composable
private fun SignedOut(onSignIn: () -> Unit) {
    val c = LocalColors.current
    Column(
        Modifier.fillMaxWidth().padding(top = 80.dp, start = 24.dp, end = 24.dp),
        horizontalAlignment = Alignment.CenterHorizontally,
        verticalArrangement = Arrangement.spacedBy(12.dp),
    ) {
        Txt("Sign in to sync", Type.rowSemibold, c.foreground)
        Txt(
            "This spike keeps your tasks in its Rust core and syncs them end to end encrypted.",
            Type.body,
            c.mutedForeground,
            Modifier.widthIn(max = 300.dp),
            maxLines = 3,
            align = androidx.compose.ui.text.style.TextAlign.Center,
        )
        PressBox(
            onClick = onSignIn,
            modifier = Modifier.padding(top = 8.dp).widthIn(min = 200.dp).height(48.dp).testTag("open-sign-in"),
            shape = RoundedCornerShape(24.dp),
            fill = c.primary,
            pressed = Ok.mix(Color.Black, c.primary, 0.1f),
        ) {
            Txt("Sign in", Type.rowSemibold, c.onPrimary)
        }
    }
}

@Composable
fun EmptyState(heading: String, text: String) {
    val c = LocalColors.current
    Column(
        Modifier.fillMaxWidth().padding(top = 80.dp, start = 24.dp, end = 24.dp),
        horizontalAlignment = Alignment.CenterHorizontally,
        verticalArrangement = Arrangement.spacedBy(12.dp),
    ) {
        Txt(heading, Type.rowSemibold, c.foreground)
        Txt(text, Type.body, c.mutedForeground, maxLines = 3, align = androidx.compose.ui.text.style.TextAlign.Center)
    }
}

/** A section heading (A1): 17/24 semibold, a small count, then a 1 dp line to the end. */
@Composable
fun SectionHeading(name: String, count: Int, tint: Color, modifier: Modifier = Modifier) {
    val c = LocalColors.current
    Row(
        modifier.fillMaxWidth().padding(start = 16.dp, end = 12.dp, top = 24.dp, bottom = 2.dp),
        verticalAlignment = Alignment.CenterVertically,
    ) {
        Txt(name, Type.section, tint)
        Spacer(Modifier.width(6.dp))
        Txt("$count", Type.xs, c.subtleForeground)
        Spacer(Modifier.width(8.dp))
        Box(Modifier.weight(1f).height(1.dp).background(c.border))
    }
}

/**
 * A task row: 8 dp sides and 7 dp top/bottom inside the scroller's 8 dp, a 19 dp box in a 30 dp
 * line, 11 dp gap, the 16/22 title and its meta inline when it fits. Ticking it off plays the wash,
 * the box's pop and the tick, a confirm() buzz at 230 ms, the fade, and leaves at 600 ms.
 */
@Composable
fun TaskRow(
    task: TaskView,
    ui: Chrome,
    listName: String?,
    listColor: String?,
    inboxList: Boolean,
    onOpen: () -> Unit,
    onCheck: (TaskView, Boolean) -> Unit,
    modifier: Modifier = Modifier,
) {
    val c = LocalColors.current
    val haptics = rememberHaptics()
    val scope = rememberCoroutineScope()
    val wash = remember { Animatable(0f) }
    val pop = remember { Animatable(1f) }
    val tick = remember { Animatable(if (task.done) 1f else 0f) }
    val fade = remember { Animatable(1f) }
    val flash = remember { Animatable(0f) }
    var checking by remember { mutableStateOf(false) }
    val hidden = ui.cardTaskId == task.id
    val priority = task.priority.toInt()

    suspend fun checkOff() {
        if (checking) return
        checking = true
        tick.snapTo(0f)
        coroutineScope {
            launch { wash.animateTo(1f, tween(250, easing = Ease.Wash)) }
            launch {
                pop.animateTo(1.3f, tween(128, easing = Ease.Pop))
                pop.animateTo(1f, tween(192, easing = Ease.Pop))
            }
            launch {
                delay(60)
                tick.animateTo(1f, tween(170, easing = Ease.Out))
            }
            launch {
                delay(230)
                haptics.confirm()
            }
            launch {
                delay(400)
                fade.animateTo(0f, tween(200, easing = Ease.RowFade))
            }
        }
        onCheck(task, true)
    }

    LaunchedEffect(ui.checkOff) {
        if (ui.checkOff == task.id) {
            ui.checkOff = null
            checkOff()
        }
    }
    LaunchedEffect(ui.flash) {
        val f = ui.flash
        if (f != null && f.first == task.id) {
            flash.snapTo(1f)
            flash.animateTo(0f, tween(1000, easing = Ease.CssEaseOut))
        }
    }

    Box(
        modifier
            .fillMaxWidth()
            .padding(horizontal = 8.dp)
            .onGloballyPositioned { ui.rowBounds[task.id] = it.boundsInRoot() }
            .graphicsLayer { alpha = if (hidden) 0f else fade.value }
            .clip(RoundedCornerShape(8.dp))
            .drawBehind {
                if (wash.value > 0f) {
                    drawCircle(
                        color = Ok.mix(c.state, c.background, 0.16f),
                        radius = wash.value * 1.5f * hypot(size.width, size.height) / 1.4142f,
                        center = Offset(16.dp.toPx(), size.height / 2f),
                    )
                }
                if (flash.value > 0f) drawRect(c.state.copy(alpha = (if (c.dark) 0.18f else 0.12f) * flash.value))
            }
            .tap(onClick = onOpen)
            .testTag("row-${task.id}")
            .padding(start = 8.dp, end = 8.dp, top = 7.dp, bottom = 7.dp),
    ) {
        Row(verticalAlignment = Alignment.Top) {
            Box(
                Modifier
                    .width(30.dp)
                    .height(30.dp)
                    .tap {
                        if (task.done) {
                            onCheck(task, false)
                        } else {
                            scope.launch { checkOff() }
                        }
                    },
                contentAlignment = Alignment.CenterStart,
            ) {
                TaskBox(
                    filled = task.done || checking,
                    priority = if (task.done) 0 else priority,
                    tick = tick.value,
                    modifier = Modifier.offset(y = (-0.5).dp).graphicsLayer {
                        scaleX = pop.value
                        scaleY = pop.value
                    },
                )
            }
            TitleAndMeta(
                title = {
                    Txt(
                        task.title,
                        Type.rowTitle,
                        if (task.done) c.mutedForeground else c.foreground,
                        Modifier.padding(vertical = 4.dp),
                        maxLines = 12,
                    )
                },
                meta = rowMeta(task, listName, listColor, inboxList),
                modifier = Modifier.weight(1f),
            )
        }
    }
}

/** The row's meta line (12.5 sp, 12 dp icons), or null when there's nothing to say. */
@Composable
private fun rowMeta(task: TaskView, listName: String?, listColor: String?, inboxList: Boolean): (@Composable () -> Unit)? {
    val c = LocalColors.current
    val date = dateLabel(task.date, task.time)
    val hasAny = date != null || task.tags.isNotEmpty() || task.checklistTotal > 0u || task.notes.isNotBlank() || listName != null
    if (!hasAny) return null
    return {
        Row(verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(10.dp)) {
            if (listName != null) {
                Row(verticalAlignment = Alignment.CenterVertically) {
                    ListMark(inboxList, listColor, 12.dp)
                    Spacer(Modifier.width(4.dp))
                    Txt(listName, Type.rowMeta, c.rowMeta, Modifier.widthIn(max = 128.dp))
                }
            }
            if (date != null && !task.done) {
                val late = isLate(task.date)
                val today = isToday(task.date)
                val ink = when {
                    late -> c.destructive
                    today -> c.info
                    else -> c.rowMeta
                }
                Row(verticalAlignment = Alignment.CenterVertically) {
                    Ico(LucidePaths.CalendarDays, ink.copy(alpha = if (late || today) 1f else 0.7f), 12.dp)
                    Spacer(Modifier.width(4.dp))
                    Txt(date, if (late || today) Type.rowMeta.copy(fontWeight = FontWeight.Medium) else Type.rowMeta, ink)
                }
            }
            if (task.tags.isNotEmpty()) {
                Row(verticalAlignment = Alignment.CenterVertically) {
                    Box(Modifier.size(6.dp).background(c.tint("indigo"), CircleShape))
                    Spacer(Modifier.width(4.dp))
                    val more = if (task.tags.size > 1) " +${task.tags.size - 1}" else ""
                    Txt(task.tags.first() + more, Type.rowMeta, c.rowMeta)
                }
            }
            if (task.checklistTotal > 0u) {
                Row(verticalAlignment = Alignment.CenterVertically) {
                    Ico(LucidePaths.ListChecks, c.rowMeta.copy(alpha = 0.7f), 12.dp)
                    Spacer(Modifier.width(4.dp))
                    Txt("${task.checklistDone}/${task.checklistTotal}", Type.rowMeta, c.rowMeta)
                }
            }
            if (task.notes.isNotBlank()) {
                Ico(LucidePaths.TextAlignStart, c.rowMeta.copy(alpha = 0.7f), 12.dp)
            }
        }
    }
}

/** Title then meta: inline after the title's line when both fit, else the meta on its own line. */
@Composable
private fun TitleAndMeta(title: @Composable () -> Unit, meta: (@Composable () -> Unit)?, modifier: Modifier) {
    Layout(
        content = {
            title()
            meta?.invoke()
        },
        modifier = modifier,
    ) { ms, cons ->
        val maxW = cons.maxWidth
        val lineH = 30.dp.roundToPx()
        if (ms.size < 2) {
            val p = ms[0].measure(Constraints(maxWidth = maxW))
            return@Layout layout(maxW, max(p.height, lineH)) { p.place(0, 0) }
        }
        val gap = 8.dp.roundToPx()
        val metaP = ms[1].measure(Constraints(maxWidth = maxW))
        val oneLine = ms[0].maxIntrinsicWidth(Constraints.Infinity)
        val inline = oneLine + gap + metaP.width <= maxW
        val titleP = ms[0].measure(Constraints(maxWidth = if (inline) maxW - gap - metaP.width else maxW))
        if (inline) {
            layout(maxW, max(titleP.height, lineH)) {
                titleP.place(0, 0)
                metaP.place(titleP.width + gap, (lineH - metaP.height) / 2)
            }
        } else {
            val metaGap = 4.dp.roundToPx()
            layout(maxW, titleP.height + metaP.height + metaGap) {
                titleP.place(0, 0)
                metaP.place(0, titleP.height)
            }
        }
    }
}

@Suppress("unused")
