package com.ensydo.nativeapp.ui

import androidx.compose.animation.core.Animatable
import androidx.compose.animation.core.animateFloatAsState
import androidx.compose.animation.core.tween
import androidx.compose.foundation.background
import androidx.compose.foundation.interaction.collectIsDraggedAsState
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.BoxScope
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.PaddingValues
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.WindowInsets
import androidx.compose.foundation.layout.asPaddingValues
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.navigationBars
import androidx.compose.foundation.layout.offset
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.statusBars
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.layout.widthIn
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.LazyListScope
import androidx.compose.foundation.lazy.LazyListState
import androidx.compose.foundation.lazy.items
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.runtime.Composable
import androidx.compose.runtime.DisposableEffect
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
import com.ensydo.nativeapp.Phase
import com.ensydo.nativeapp.TaskRow as Task
import com.ensydo.nativeapp.UiState
import kotlin.math.hypot
import kotlinx.coroutines.coroutineScope
import kotlinx.coroutines.delay
import kotlinx.coroutines.launch

/** Title, mark and colour of the page a place shows. */
data class PageHead(val title: String, val icon: List<String>, val color: Color)

@Composable
fun pageHead(state: UiState, place: Place): PageHead {
    val c = LocalColors.current
    return when (place) {
        // The Inbox (or, before the core named it, the account's space that stands for it), else
        // the open list, named as Browse names it.
        Place.Inbox -> if (state.spaceId == null || state.spaceId == state.inboxId || state.spaceId == state.session?.userId) {
            PageHead("Inbox", LucidePaths.Inbox, c.info)
        } else {
            PageHead(state.browse?.name(state.spaceId) ?: "List", LucidePaths.List, c.foreground)
        }
        Place.Today -> PageHead("Today", LucidePaths.CalendarCheck, c.amber500)
        Place.Upcoming -> PageHead("Upcoming", LucidePaths.CalendarRange, c.red500)
        Place.Routines -> PageHead("Routines", LucidePaths.Repeat, c.foreground)
    }
}

/** A list page (the Inbox, a list): its rows in the core's order, in a [Page]. */
@Composable
fun ListScreen(
    state: UiState,
    ui: Chrome,
    listState: LazyListState,
    place: Place,
    onOpenTask: (Task) -> Unit,
    onCheck: (Task, Boolean) -> Unit,
    onSignIn: () -> Unit,
    modifier: Modifier = Modifier,
) {
    Page(pageHead(state, place), ui, listState, modifier) {
        if (state.phase != Phase.Ready) {
            item(key = "signed-out") { SignedOut(onSignIn) }
        } else if (place != Place.Inbox) {
            item(key = "not-yet") { NotYet() }
        } else if (state.tasks.isEmpty()) {
            // Still reading the list: nothing, so the empty state doesn't flash.
            if (!state.loading) item(key = "empty") { EmptyState("What's up next?", "Tap + to add a task.") }
        } else {
            items(state.tasks, key = { it.id }) { t ->
                SwipeRow(
                    task = t,
                    ui = ui,
                    onCheck = onCheck,
                    modifier = Modifier.animateItem(fadeInSpec = null, placementSpec = tween(EnsydoTokens.duration.move, easing = Ease.Out), fadeOutSpec = null),
                ) {
                    TaskRow(task = t, ui = ui, onOpen = { onOpenTask(t) }, onCheck = onCheck)
                }
            }
        }
    }
}

/**
 * A page: the large title (24/650) with ⋮ over [content] (44 dp task rows with no lines); past
 * 10 dp of scroll the title moves into a 52 dp header pill. Every top-level screen is one.
 */
@Composable
fun Page(
    head: PageHead,
    ui: Chrome,
    listState: LazyListState,
    modifier: Modifier = Modifier,
    /** The list's View button (beside ⋮), when the page has View options. */
    onView: (() -> Unit)? = null,
    /** Drawn over the rows, under the header pill (a list's sticky section heading). */
    overlay: @Composable BoxScope.() -> Unit = {},
    content: LazyListScope.() -> Unit,
) {
    val c = LocalColors.current
    val density = LocalDensity.current
    val status = WindowInsets.statusBars.asPaddingValues().calculateTopPadding()
    val nav = WindowInsets.navigationBars.asPaddingValues().calculateBottomPadding()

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
    val pillT by animateFloatAsState(if (pill) 1f else 0f, tween(EnsydoTokens.duration.wash, easing = Ease.CssEaseInOut), label = "pill")
    val pillFade by animateFloatAsState(if (pill) 1f else 0f, tween(EnsydoTokens.duration.fade, easing = Ease.CssEaseInOut), label = "pillFade")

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
                            Txt(head.title, Type.title, c.foreground, Modifier.testTag("list-title"))
                        }
                        if (onView != null) HeaderButton(LucidePaths.Settings2, "View", "view-options", onView)
                        HeaderButton(LucidePaths.EllipsisVertical, "More", "more") { ui.headerMenu = HeaderMenu.More }
                    }
                    Spacer(Modifier.height(8.dp))
                }
            }

            content()
        }

        overlay()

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
                    .background(c.island, RoundedCornerShape(EnsydoTokens.radius.island))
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
                    if (onView != null) HeaderButton(LucidePaths.Settings2, "View", "pill-view-options", onView)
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
        Txt("Sign in to see your tasks", Type.rowSemibold, c.foreground)
        PressBox(
            onClick = onSignIn,
            modifier = Modifier.padding(top = 8.dp).widthIn(min = 200.dp).height(48.dp).testTag("signin-open"),
            shape = CircleShape,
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

/** The quiet line a destination with no data in the native app yet shows. */
@Composable
fun NotYet() {
    Box(Modifier.fillMaxWidth().padding(top = 80.dp, start = 24.dp, end = 24.dp), contentAlignment = Alignment.Center) {
        Txt(NOT_YET, Type.body, LocalColors.current.mutedForeground, Modifier.testTag("not-yet"), maxLines = 2, align = androidx.compose.ui.text.style.TextAlign.Center)
    }
}

/**
 * A task row: 8 dp sides and 7 dp top/bottom inside the scroller's 8 dp, a 19 dp box in a 30 dp
 * line, 11 dp gap, the 16/22 title. Ticking it plays the wash, the box's pop and the tick and a
 * confirm() buzz at 230 ms; the row stays, ticked (the core's view says where it goes).
 */
@Composable
fun TaskRow(
    task: Task,
    ui: Chrome,
    onOpen: () -> Unit,
    onCheck: (Task, Boolean) -> Unit,
    modifier: Modifier = Modifier,
) {
    val c = LocalColors.current
    val haptics = rememberHaptics()
    val scope = rememberCoroutineScope()
    val wash = remember { Animatable(0f) }
    val pop = remember { Animatable(1f) }
    val tick = remember { Animatable(if (task.done) 1f else 0f) }
    val flash = remember { Animatable(0f) }
    var checking by remember { mutableStateOf(false) }
    val hidden = ui.cardTaskId == task.id

    suspend fun checkOff() {
        if (checking) return
        checking = true
        tick.snapTo(0f)
        coroutineScope {
            launch { wash.animateTo(1f, tween(EnsydoTokens.duration.wash, easing = Ease.Wash)) }
            launch {
                pop.animateTo(1.3f, tween(EnsydoTokens.duration.popUp, easing = Ease.Pop))
                pop.animateTo(1f, tween(EnsydoTokens.duration.settle, easing = Ease.Pop))
            }
            launch {
                delay(EnsydoTokens.duration.tickDelay.toLong())
                tick.animateTo(1f, tween(EnsydoTokens.duration.tick, easing = Ease.Out))
            }
            launch {
                delay(EnsydoTokens.duration.haptic.toLong())
                haptics.confirm()
            }
        }
        onCheck(task, true)
        wash.snapTo(0f)
    }

    // The task changed underneath (unticked, or ticked elsewhere): the box follows.
    LaunchedEffect(task.done) {
        if (!task.done) {
            checking = false
            wash.snapTo(0f)
            tick.snapTo(0f)
        } else if (!checking) {
            tick.snapTo(1f)
        }
    }
    LaunchedEffect(ui.checkOff) {
        if (ui.checkOff == task.id) {
            ui.checkOff = null
            // In the row's own scope: clearing the key restarts this effect, which would cancel the animation.
            scope.launch { checkOff() }
        }
    }
    LaunchedEffect(ui.flash) {
        val f = ui.flash
        if (f != null && f.first == task.id) {
            flash.snapTo(1f)
            flash.animateTo(0f, tween(EnsydoTokens.duration.flash, easing = Ease.CssEaseOut))
        }
    }

    // Rows that leave the screen leave no bounds behind (the card's ride starts from the row on screen).
    DisposableEffect(task.id) { onDispose { ui.rowBounds.remove(task.id) } }
    val shift = LocalRowShift.current
    Box(
        modifier
            .fillMaxWidth()
            .padding(horizontal = 8.dp)
            .onGloballyPositioned { ui.rowBounds[task.id] = it.boundsInRoot().translate(-shift(), 0f) }
            .graphicsLayer { alpha = if (hidden) 0f else 1f }
            .clip(RoundedCornerShape(EnsydoTokens.radius.row))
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
            .testTag("task-${task.id}")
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
                    }
                    .testTag("check-${task.id}"),
                contentAlignment = Alignment.CenterStart,
            ) {
                TaskBox(
                    filled = task.done || checking,
                    priority = 0,
                    tick = tick.value,
                    modifier = Modifier.offset(y = (-0.5).dp).graphicsLayer {
                        scaleX = pop.value
                        scaleY = pop.value
                    },
                )
            }
            Txt(
                task.title,
                Type.rowTitle,
                if (task.done) c.mutedForeground else c.foreground,
                Modifier.weight(1f).heightIn(min = 30.dp).padding(vertical = 4.dp),
                maxLines = 12,
            )
        }
    }
}
