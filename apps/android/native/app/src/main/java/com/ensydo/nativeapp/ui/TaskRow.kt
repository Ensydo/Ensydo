package com.ensydo.nativeapp.ui

import androidx.compose.animation.core.Animatable
import androidx.compose.foundation.Canvas
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.offset
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.layout.widthIn
import androidx.compose.foundation.layout.wrapContentWidth
import androidx.compose.foundation.background
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.selection.toggleable
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.text.BasicText
import androidx.compose.runtime.Immutable
import androidx.compose.ui.platform.LocalDensity
import androidx.compose.ui.text.AnnotatedString
import androidx.compose.runtime.Composable
import androidx.compose.runtime.DisposableEffect
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.SideEffect
import androidx.compose.runtime.derivedStateOf
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.runtime.rememberUpdatedState
import androidx.compose.runtime.setValue
import androidx.compose.runtime.staticCompositionLocalOf
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.draw.drawBehind
import androidx.compose.ui.geometry.Offset
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.Path
import androidx.compose.ui.graphics.StrokeCap
import androidx.compose.ui.graphics.StrokeJoin
import androidx.compose.ui.graphics.drawscope.Stroke
import androidx.compose.ui.graphics.graphicsLayer
import androidx.compose.ui.layout.Layout
import androidx.compose.ui.layout.Placeable
import androidx.compose.ui.layout.boundsInRoot
import androidx.compose.ui.layout.onGloballyPositioned
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.res.pluralStringResource
import androidx.compose.ui.res.stringResource
import androidx.compose.ui.semantics.CustomAccessibilityAction
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.semantics.clearAndSetSemantics
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.customActions
import androidx.compose.ui.semantics.selected
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.semantics.stateDescription
import androidx.compose.ui.semantics.text
import androidx.compose.ui.semantics.toggleableState
import androidx.compose.ui.state.ToggleableState
import androidx.compose.ui.text.TextLayoutResult
import androidx.compose.ui.text.font.FontStyle
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextDecoration
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.Constraints
import androidx.compose.ui.unit.Dp
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import com.ensydo.nativeapp.CardAssignee
import com.ensydo.nativeapp.R
import com.ensydo.nativeapp.RowArea
import com.ensydo.nativeapp.RowMark
import com.ensydo.nativeapp.TaskRow as Task
import com.ensydo.nativeapp.guide.Guide
import com.ensydo.nativeapp.guide.guideAnchor
import com.ensydo.nativeapp.ui.lucide.Bell
import com.ensydo.nativeapp.ui.lucide.CalendarDays
import com.ensydo.nativeapp.ui.lucide.File
import com.ensydo.nativeapp.ui.lucide.Hourglass
import com.ensydo.nativeapp.ui.lucide.MessageSquare
import com.ensydo.nativeapp.ui.lucide.MessageSquareDot
import com.ensydo.nativeapp.ui.lucide.RefreshCw
import com.ensydo.nativeapp.ui.lucide.Rows3
import com.ensydo.nativeapp.ui.lucide.TextAlignStart
import kotlin.math.hypot
import kotlin.math.roundToInt
import kotlinx.coroutines.coroutineScope
import kotlinx.coroutines.delay
import kotlinx.coroutines.launch
import com.ensydo.nativeapp.tips.Tips
import com.ensydo.nativeapp.tips.tipAnchor
import androidx.lifecycle.compose.LocalLifecycleOwner

/** Rows under it are on a page that mixes lists (a smart view's board): [TaskRow]'s `tinted` (the web's `model.mixed`). */
val LocalMixedLists = staticCompositionLocalOf { false }

/** Which of a row's details show (the web's `shows`): its dates; its tags; who it's assigned to; its counts (the checklist, comments, files, notes). */
@Immutable
data class RowShows(val date: Boolean = true, val tags: Boolean = true, val people: Boolean = true, val counts: Boolean = true) {
    companion object {
        val All = RowShows()
    }
}

/**
 * A task row (TaskRow.svelte at phone width): 8 dp sides and the density's top/bottom ([LocalRowDensity], 7 dp at Normal) inside the scroller's
 * 8 dp, a 19 dp box in a 30 dp line, 11 dp gap, the 16/22 title cut after [lines] lines and its
 * details ([RowDetails]) after its last word or on a line of their own. Ticking it plays the wash,
 * the box's pop and the tick and a confirm() buzz at 230 ms; the row stays, ticked (the core's
 * view says where it goes). The details are the core's row's ([rowDetails]). [showList] adds the task's list (pages that mix lists). A subtask's row ([sub]) is
 * indented by whoever lays it out. [description]: the description's start in one
 * line under the title (View options' Description, the core's line), muted; the details' notes
 * mark goes while it shows.
 */
@Composable
fun TaskRow(
    task: Task,
    ui: Chrome,
    onOpen: () -> Unit,
    onCheck: (Task, Boolean) -> Unit,
    modifier: Modifier = Modifier,
    showList: Boolean = false,
    lines: Int = 2,
    description: String? = null,
    /** The [description]'s lines at most (a note's preview in the Notes view: 3, each on a line of its own). */
    descriptionLines: Int = 1,
    plus: Boolean = false,
    /** The group of its view + dragged beside it adds in (null: none, but for [plus]). */
    plusGroup: PlusGroup? = null,
    /** Half of the gap above and below it in a column of cards: + dragged between two parts them in its middle. */
    above: Dp = 0.dp,
    under: Dp = 0.dp,
    /** Under its parent, indented by whoever lays it out. */
    sub: Boolean = false,
    /** A page that mixes lists (Today, Upcoming, a view, an area): the bar of the list's colour at its start, where the list asks for it. */
    tinted: Boolean = LocalMixedLists.current,
    /** Which of its details show (a board's Cards show). */
    shows: RowShows = RowShows.All,
    /** The copy of a card under the finger: the row itself says where it is, not this. */
    copy: Boolean = false,
) {
    // @feature:share.look-only
    val looking = task.lookOnly
    val takesPlus = !looking && (plus || plusGroup != null && !task.done)
    val c = LocalColors.current
    val motion = LocalMotion.current
    val rowDensity = LocalRowDensity.current
    val haptics = rememberHaptics()
    val scope = rememberCoroutineScope()
    val wash = remember { Animatable(0f) }
    val pop = remember { Animatable(1f) }
    val tick = remember { Animatable(if (task.done) 1f else 0f) }
    var checking by remember { mutableStateOf(false) }
    // Ticked off, as it was then: the core's next word on it says how it is.
    var sent by remember { mutableStateOf<Task?>(null) }
    val latest by rememberUpdatedState(task)
    val check by rememberUpdatedState(onCheck)
    val lifecycle = LocalLifecycleOwner.current.lifecycle
    val pickLabel = stringResource(R.string.swipe_select)
    val noteLabel = stringResource(R.string.note)
    val doneLabel = stringResource(R.string.look_row_done)
    val openLabel = stringResource(R.string.look_row_open)
    val checkLabel = stringResource(if (task.done) R.string.mark_not_done else R.string.mark_done)
    // What TalkBack says and offers on the row: its priority (else only the ring's colour), whether
    // it's selected, and its swipes and the hold that selects, which it can't do itself.
    val swipes = LocalRowActions.current
    val drag = LocalRowDrag.current.takeUnless { looking }
    val upLabel = stringResource(R.string.section_move_up)
    val belowLabel = stringResource(R.string.add_below)
    val downLabel = stringResource(R.string.section_move_down)
    val selecting = LocalRowSelection.current
    val urgency = priorityWord(task.priority)?.let { stringResource(R.string.group_priority) + ": " + it }

    /** The box's tick, its pop and the row's wash. */
    suspend fun tickOff() {
        tick.snapTo(0f)
        coroutineScope {
            launch { wash.animateTo(1f, motion.tween(EnsydoTokens.duration.wash, easing = Ease.Wash)) }
            launch {
                pop.animateTo(1.3f, motion.tween(EnsydoTokens.duration.popUp, easing = Ease.Pop))
                pop.animateTo(1f, motion.tween(EnsydoTokens.duration.settle, easing = Ease.Pop))
            }
            launch {
                delay(motion.ms(EnsydoTokens.duration.tickDelay).toLong())
                tick.animateTo(1f, motion.tween(EnsydoTokens.duration.tick, easing = Ease.Out))
            }
            launch {
                delay(EnsydoTokens.duration.haptic.toLong())
                haptics.confirm()
            }
        }
    }

    suspend fun checkOff() {
        if (checking) return
        checking = true
        val ticked = latest
        // At the latest as the app is left or the row goes (another page, scrolled away).
        val done = OnceOrLeft(lifecycle) {
            sent = latest
            check(ticked, true)
        }
        try {
            tickOff()
        } finally {
            done.now()
        }
        wash.snapTo(0f)
    }

    // The task changed underneath (unticked, or ticked elsewhere): the box follows.
    // A repeating one is never done here: it moves to its next date, and can be ticked again (1SXsBHPp).
    LaunchedEffect(task.done, task.takeIf { sent != null }) {
        if (!task.done) {
            // Nothing new yet; after a while the change didn't come through.
            if (sent == task) delay(UNANSWERED_MS)
            sent = null
            checking = false
            wash.snapTo(0f)
            tick.snapTo(0f)
        } else {
            sent = null
            if (!checking) tick.snapTo(1f)
        }
    }
    // Only this row's own: another row's check-off or flash doesn't recompose it.
    val asked by remember(ui, task.id) { derivedStateOf { ui.checkOff == task.id } }
    LaunchedEffect(asked) {
        if (asked) {
            ui.checkOff = null
            // In the row's own scope: clearing the key restarts this effect, which would cancel the animation.
            scope.launch { checkOff() }
        }
    }
    val flashed by remember(ui, task.id) { derivedStateOf { ui.flash?.takeIf { it.first == task.id } } }
    // Lit in the very frame the card is gone, which landed that lit: it only fades (7TLYPFDU).
    val flash = remember(flashed) { Animatable(if (ui.freshFlash(flashed)) 1f else 0f) }
    LaunchedEffect(flash) {
        flashed?.let {
            ui.flashSeen = it.second
            // Without motion it's lit and then not, for as long.
            if (motion.reduced) {
                delay(EnsydoTokens.duration.flash.toLong())
                flash.snapTo(0f)
            }
            flash.animateTo(0f, motion.tween(EnsydoTokens.duration.flash, easing = Ease.CssEaseOut))
        }
    }

    // Rows that leave the screen leave no bounds behind (the card's ride starts from the row on screen).
    if (!copy) DisposableEffect(ui, task.id) { onDispose { ui.rowBounds.remove(task.id); ui.rowGrounds.remove(task.id); ui.rowLines.remove(task.id); ui.plusBounds.remove(task.id); ui.plusGroups.remove(task.id); ui.subBounds.remove(task.id) } }
    val shift = LocalRowShift.current
    if (!copy) SideEffect { ui.rowGrounds[task.id] = c.background }
    val (airAbove, airUnder) = with(LocalDensity.current) { above.toPx() to under.toPx() }
    val bounds = if (copy) Modifier else Modifier.onGloballyPositioned {
        val r = it.boundsInRoot().translate(-shift(), 0f)
        val moved = ui.rowBounds.put(task.id, r) != r
        ui.rowLines[task.id] = lines
        // @feature:tasks.add-drag-plus
        val item = r.copy(top = r.top - airAbove, bottom = r.bottom + airUnder)
        if (takesPlus) ui.plusBounds[task.id] = item else ui.plusBounds.remove(task.id)
        if (takesPlus && plusGroup != null) ui.plusGroups[task.id] = plusGroup else ui.plusGroups.remove(task.id)
        if (sub) ui.subBounds[task.id] = item else ui.subBounds.remove(task.id)
        ui.landings.forEach { it.came(task.id, item) }
        if (moved) ui.plus.rowMoved()
    }
    Box(
        modifier
            .tipAnchor(Tips.TASK)
            .guideAnchor(Guide.ROW, task.id)
            .fillMaxWidth()
            .padding(horizontal = 8.dp)
            .then(bounds)
            .graphicsLayer { alpha = if ((ui.cardTaskId == task.id && !ui.cardBeside && ui.under == null) || ui.landings.any { it.hides(task.id) }) 0f else 1f }
            .clip(RoundedCornerShape(EnsydoTokens.radius.row))
            .drawBehind {
                // Open beside the list: which row it is.
                // @feature:tasks.open-details
                if (ui.columns > 1 && ui.openTask?.id == task.id) drawRect(c.fillQuiet)
                if (wash.value > 0f) {
                    drawCircle(
                        color = Ok.mix(c.state, c.background, 0.16f),
                        radius = wash.value * 1.5f * hypot(size.width, size.height) / 1.4142f,
                        center = Offset(16.dp.toPx(), size.height / 2f),
                    )
                }
                if (flash.value > 0f) drawRect(if (flashed?.second == ui.flashLit) c.plusLit.let { it.copy(alpha = it.alpha * flash.value) } else c.rowLight(flash.value))
            }
            .tap(onClick = onOpen)
            .semantics {
                // (A state in words would hide whether it's selected.)
                if (selecting.picked.isNotEmpty()) selected = task.id in selecting.picked else if (urgency != null) stateDescription = urgency
                customActions = buildList {
                    listOfNotNull(swipes?.right, swipes?.left).forEach { a -> add(CustomAccessibilityAction(a.label) { a.run(); true }) }
                    drag?.step(task.id, true)?.let { move -> add(CustomAccessibilityAction(upLabel) { move(); true }) }
                    drag?.step(task.id, false)?.let { move -> add(CustomAccessibilityAction(downLabel) { move(); true }) }
                    if (takesPlus && ui.plusDrops) add(CustomAccessibilityAction(belowLabel) { ui.onPlusDrop(PlusDrop(PlusSpot.Next(Beside(task.id, before = false)))); true })
                    val pick = selecting.toggle.takeUnless { looking }
                    if (pick != null && none { it.label == pickLabel }) add(CustomAccessibilityAction(pickLabel) { pick(task.id); true })
                }
            }
            .testTag("task-${task.id}")
            .padding(start = 8.dp, end = 8.dp, top = rowDensity.top, bottom = rowDensity.bottom),
    ) {
        // The list's colour at the row's start, on pages that mix lists (TaskRow.svelte's `list-tint`,
        // `tintOf`), where the list's "Show the list colour on its tasks" asks for it.
        // @feature:lists.color-on-tasks
        val tint = task.tint
        if (tinted && tint != null) {
            Box(
                Modifier
                    .matchParentSize()
                    .wrapContentWidth(Alignment.Start)
                    .offset(x = (-8).dp)
                    .width(3.dp)
                    .background(c.tint(tint), CircleShape)
                    .testTag("list-tint"),
            )
        }
        // As tall as the title's first line with its 4 dp above and below, so the boxes stand level with it at any font size.
        // (Large sizes don't grow evenly: Compose scales the line with its text's size, not on its own.)
        val firstLine = lineOf(Type.rowTitle) + 8.dp
        Row(verticalAlignment = Alignment.Top) {
            // Once a task is selected, every row has a round box there instead, which picks or lets go
            // of it, besides a tap on the row and the swipe (the web's `pickBox`, 1FFmtIB2).
            val selection = LocalRowSelection.current
            val pick = selection.toggle.takeUnless { looking }
            // A note has its mark there, and nothing to tick.
            if (pick != null && selection.picked.isNotEmpty()) {
                val picked = task.id in selection.picked
                Box(
                    Modifier
                        .width(30.dp)
                        .height(firstLine)
                        .toggleable(picked, interactionSource = null, indication = FocusRing, role = Role.Checkbox) { pick(task.id) }
                        .semantics { contentDescription = pickLabel }
                        .testTag("pick-${task.id}"),
                    contentAlignment = Alignment.CenterStart,
                ) { PickBox(picked, Modifier.offset(y = (-0.5).dp)) }
            } else if (task.kind == "note") Box(
                Modifier.width(30.dp).height(firstLine).semantics { contentDescription = noteLabel }.testTag("note-${task.id}"),
                contentAlignment = Alignment.CenterStart,
            ) { NoteMark(task.priority, Modifier.offset(y = (-0.5).dp)) } else if (looking) Box(
                // Only to look at: the box says how the task is, and a tap there opens it like the rest of the row.
                Modifier.width(30.dp).height(firstLine).semantics { stateDescription = if (task.done) doneLabel else openLabel }.testTag("look-${task.id}"),
                contentAlignment = Alignment.CenterStart,
            ) { TaskBox(filled = task.done, priority = if (task.done) 0 else task.priority, tick = tick.value, modifier = Modifier.offset(y = (-0.5).dp).graphicsLayer { alpha = LOOKED_ALPHA }) } else Box(
                Modifier
                    .width(30.dp)
                    .height(firstLine)
                    .tap(role = Role.Checkbox) {
                        if (task.done) {
                            onCheck(task, false)
                        } else {
                            scope.launch { checkOff() }
                        }
                    }
                    .semantics {
                        contentDescription = checkLabel
                        toggleableState = ToggleableState(task.done || checking)
                    }
                    .testTag("check-${task.id}")
                    .guideAnchor(Guide.CHECK, task.id),
                contentAlignment = Alignment.CenterStart,
            ) {
                TaskBox(
                    filled = task.done || checking,
                    // The priority colours the ring of an open task only.
                    priority = if (task.done) 0 else task.priority,
                    tick = tick.value,
                    modifier = Modifier.offset(y = (-0.5).dp).graphicsLayer {
                        scaleX = pop.value
                        scaleY = pop.value
                    },
                )
            }
            RowBody(task, showList, lines, description, Modifier.weight(1f), descriptionLines, shows)
            // Its subtasks' fold at the row's end, level with the title's first line: the same column
            // on every row that has one; other rows keep their room.
            // @feature:tasks.subtask-fold
            val fold = LocalRowFold.current
            val count = counted(task, shows)
            if (fold != null && count != null) Box(Modifier.width(30.dp).height(firstLine), contentAlignment = Alignment.CenterEnd) {
                FoldArrow(count.done, count.total, shows.counts && task.subtasks != null, fold, c.rowDetails)
            }
        }
    }
}

/**
 * The pick box (TaskRow.svelte's `pick-box`): round, so it isn't taken for the task's own
 * checkbox, whose place it has; a 1.5 dp ring at 30 % of the text colour, filled with the state colour and a tick
 * when picked.
 */
@Composable
private fun PickBox(picked: Boolean, modifier: Modifier = Modifier) {
    val c = LocalColors.current
    Canvas(modifier.size(22.dp)) {
        val r = size.minDimension / 2f
        if (picked) {
            drawCircle(c.state, r)
            // Lucide's check at 16 dp, stroke 3 of 24.
            val k = 16.dp.toPx() / 24f
            val o = (size.minDimension - 16.dp.toPx()) / 2f
            val tick = Path().apply {
                moveTo(o + 20 * k, o + 6 * k)
                lineTo(o + 9 * k, o + 17 * k)
                lineTo(o + 4 * k, o + 12 * k)
            }
            drawPath(tick, c.stateForeground, style = Stroke(width = 3 * k, cap = StrokeCap.Round, join = StrokeJoin.Round))
        } else {
            val w = 1.5.dp.toPx()
            drawCircle(c.foreground.copy(alpha = 0.30f), r - w / 2, style = Stroke(width = w))
        }
    }
}

/** The title and the details, placed as `lib/details-place.ts` places them. */
@Composable
private fun RowBody(task: Task, showList: Boolean, lines: Int, description: String?, modifier: Modifier, descriptionLines: Int = 1, shows: RowShows = RowShows.All) {
    val c = LocalColors.current
    val words = currentRowWords()
    val described = description != null
    // @feature:attachments.upload-progress
    val coming = rowUpload(task.id)
    val fold = LocalRowFold.current
    val items = remember(task, showList, words, c, described, shows, coming, fold) { rowDetails(task, showList, words, c, described, shows, coming, fold) }
    val untitled = task.title.isBlank()
    val untitledWord = stringResource(R.string.untitled)
    // Its links as their text, a link to a task as its chip (the web's TitleText.svelte).
    val title = remember(task.title, task.links, c, untitledWord) {
        when {
            untitled -> AnnotatedString(untitledWord)
            task.links.isEmpty() -> AnnotatedString(task.title)
            else -> titleText(task.title, task.links, c, untitledWord)
        }
    }
    val style = Type.rowTitle.copy(
        color = if (task.done || untitled) c.mutedForeground else c.foreground,
        fontStyle = if (untitled) FontStyle.Italic else null,
        textDecoration = if (task.cancelled) TextDecoration.LineThrough else null,
    )
    // The title's lines, read in the measure pass (BasicText reports them as it's measured).
    val text = remember { arrayOfNulls<TextLayoutResult>(1) }
    Layout(
        modifier = modifier,
        content = {
            BasicText(
                title,
                style = style,
                maxLines = if (lines <= 0) Int.MAX_VALUE else lines,
                overflow = TextOverflow.Ellipsis,
                onTextLayout = { text[0] = it },
            )
            if (items.isNotEmpty()) RowDetails(items)
            if (description != null) {
                Txt(description, Type.meta, c.mutedForeground, Modifier.padding(top = 2.dp).testTag("task-description"), maxLines = descriptionLines)
            }
        },
    ) { measurables, constraints ->
        val pad = 4.dp.roundToPx()
        val w = constraints.maxWidth
        val t = measurables[0].measure(Constraints(maxWidth = w))
        val d = if (items.isNotEmpty()) measurables[1].measure(Constraints(maxWidth = w)) else null
        // The description, right under the title (above the details when they take a line of their own).
        val n = if (description != null) measurables.last().measure(Constraints(maxWidth = w)) else null
        val nh = n?.height ?: 0
        val layout = text[0]
        if (d == null || layout == null) {
            return@Layout layout(w, t.height + nh + 2 * pad) {
                t.place(0, pad)
                n?.place(0, pad + t.height)
            }
        }
        // Beside the title's last word, 8 dp after it, when there's room for it and 40 dp to
        // spare and it has at most 3 parts; else on a line of its own, flush left.
        val last = layout.lineCount - 1
        val right = layout.getLineRight(last).roundToInt()
        val beside = items.size <= 3 && right + 8.dp.roundToPx() + d.width + 40.dp.roundToPx() <= w
        if (beside) {
            val lineTop = layout.getLineTop(last).roundToInt()
            val lineH = (layout.getLineBottom(last) - layout.getLineTop(last)).roundToInt()
            layout(w, t.height + nh + 2 * pad) {
                t.place(0, pad)
                d.place(right + 8.dp.roundToPx(), pad + lineTop + (lineH - d.height) / 2)
                n?.place(0, pad + t.height)
            }
        } else {
            // (No more room under it than under a title, so rows and headings stand evenly.)
            layout(w, t.height + nh + d.height + 2 * pad) {
                t.place(0, pad)
                n?.place(0, pad + t.height)
                d.place(0, pad + t.height + nh)
            }
        }
    }
}

/** One part of a row's details. */
private sealed interface Detail {
    /** A date: its icons, its words, its colour and weight. */
    data class When(val icons: List<List<String>>, val trailing: List<String>?, val text: String, val color: Color, val strong: Boolean) : Detail
    /** [fold]: its subtasks fold with a tap on it too ([FoldCount]; [FoldArrow] at the row's end). */
    data class Progress(val done: Int, val total: Int, val fold: RowFold? = null) : Detail
    /** Its list: its icon and its name (null: untitled), after its area's where the core says one ([listLabel]). */
    data class InList(val name: String?, val area: RowArea?, val mark: RowMark?) : Detail
    data class InSection(val name: String) : Detail
    data class Tags(val first: String, val more: Int, val color: String?) : Detail
    /** Who it's assigned to: their face. */
    data class Who(val person: CardAssignee) : Detail
    /** The marks at the end: icons only. */
    data class Marks(val comments: Int, val unread: Int, val attachments: Boolean, val notes: Boolean, val coming: Float? = null) : Detail
}

/**
 * What a row's details show, in the web's order (TaskRow.svelte `meta`), from the core's row:
 * which date, its tone and icons are the core's `when`; Kotlin only words and colours them.
 */
private fun rowDetails(task: Task, showList: Boolean, words: RowWords, c: EnsydoColors, described: Boolean, shows: RowShows, coming: Float? = null, fold: RowFold? = null): List<Detail> {
    val out = ArrayList<Detail>(5)
    task.`when`?.takeIf { shows.date }?.let { w ->
        val color = when (w.tone) {
            "late" -> c.lateText
            "today" -> c.todayText
            else -> c.rowDetails
        }
        val text = when (w.said) {
            "time" -> w.date.time?.let(words::time).orEmpty()
            "nothing" -> ""
            else -> if (w.deadline) words.deadline(w.date, w.left) else words.due(w.date)
        }
        val icons = buildList {
            if (w.repeat) add(LucidePaths.RefreshCw) else if (w.calendar) add(LucidePaths.CalendarDays)
            if (w.bell) add(LucidePaths.Bell)
        }
        out += Detail.When(icons, if (w.deadline) LucidePaths.Hourglass else null, text, color, w.tone != "plain")
    }
    counted(task, shows)?.let { out += Detail.Progress(it.done, it.total, fold) }
    if (showList && (task.listName != null || task.listMark != null)) out += Detail.InList(task.listName, task.area, task.listMark)
    task.sectionName?.let { out += Detail.InSection(it) }
    task.tags.firstOrNull()?.takeIf { shows.tags }?.let { out += Detail.Tags(it, task.tags.size - 1, task.tagColor) }
    task.who?.takeIf { shows.people }?.let { out += Detail.Who(it) }
    if (!shows.counts) return out
    // (The notes' mark says it has a description: not while it shows.)
    val marks = Detail.Marks(task.comments, task.unread, task.attachments > 0, task.hasNotes && !described, coming)
    if (marks.comments > 0 || marks.unread > 0 || marks.attachments || marks.notes || coming != null) out += marks
    return out
}

/** The count a row shows. (Without counts, its subtasks alone: a checklist's items are one.) */
private fun counted(task: Task, shows: RowShows): com.ensydo.nativeapp.Progress? = (if (shows.counts) task.progress else task.subtasks ?: task.progress)?.takeIf { it.total > 0 }

/** A list's name, after its area's where that isn't obvious: "Personal › Groceries" (areas.svelte.ts `areaLabel`). */
@Composable
private fun listLabel(name: String?, area: RowArea?): String {
    val list = area?.listName ?: name ?: stringResource(R.string.untitled)
    if (area == null) return list
    val place = area.name ?: stringResource(if (area.shared) R.string.area_shared_with_you else R.string.area_default)
    return "$place › $list"
}

/** Two letters in a row's small face (the web's `AVATAR_INITIALS`). */
internal val FaceLetters = Type.label.copy(fontSize = 8.sp, lineHeight = 8.sp)

/** What TalkBack reads in place of a mark (as text, so it's read in the row's order, after the title). */
private fun said(words: String?): Modifier = if (words == null) Modifier else Modifier.clearAndSetSemantics { text = AnnotatedString(words) }

/** Who a task is assigned to; without a name (no profile), whether it's you. */
@Composable
private fun assignedWords(who: CardAssignee): String = when {
    who.name.isNotEmpty() -> stringResource(R.string.assigned_to, who.name)
    who.you -> stringResource(R.string.history_assigned_you)
    else -> stringResource(R.string.assigned_to, stringResource(R.string.comment_someone))
}

/** A priority as the sort and group menus name it; null for none. */
@Composable
private fun priorityWord(priority: Int): String? = when (priority) {
    1 -> stringResource(R.string.priority_low)
    2 -> stringResource(R.string.priority_medium)
    3 -> stringResource(R.string.priority_high)
    else -> null
}

/** The details as one line: 10 dp apart, 12.5 sp, 12 dp icons at 70 %, tabular figures. */
@Composable
private fun RowDetails(items: List<Detail>) {
    val c = LocalColors.current
    val quiet = c.rowDetails
    // How wide a list's or tag's name gets: more with larger text, as it's the same words.
    val nameRoom = 128.dp * LocalDensity.current.fontScale.coerceAtLeast(1f)
    val meta = Type.rowMeta.copy(fontFeatureSettings = "tnum", lineHeight = Type.rowTitle.lineHeight)
    DetailsLine(gives = { items[it] is Detail.InList || items[it] is Detail.InSection || items[it] is Detail.Tags }) {
        for (item in items) {
            when (item) {
                is Detail.When -> Row(verticalAlignment = Alignment.CenterVertically) {
                    for (icon in item.icons) {
                        val said = when (icon) {
                            LucidePaths.RefreshCw -> stringResource(R.string.repeats)
                            LucidePaths.Bell -> stringResource(R.string.reminder)
                            else -> null
                        }
                        Ico(icon, item.color.copy(alpha = item.color.alpha * c.detailIcon), 12.dp, modifier = said(said))
                        Spacer(Modifier.width(4.dp))
                    }
                    item.trailing?.let {
                        Ico(it, item.color, 12.dp)
                        Spacer(Modifier.width(4.dp))
                    }
                    if (item.text.isNotEmpty()) {
                        Txt(item.text, meta.copy(fontWeight = if (item.strong) FontWeight.Medium else meta.fontWeight), item.color, if (item.trailing != null) said(stringResource(R.string.deadline_label, item.text)) else Modifier)
                    }
                }
                is Detail.Progress -> {
                    val count = @Composable {
                        Row(verticalAlignment = Alignment.CenterVertically) {
                            ProgressRing(item.done, item.total, quiet, 12.dp)
                            Spacer(Modifier.width(2.dp))
                            Txt("${item.done}/${item.total}", meta, quiet)
                        }
                    }
                    if (item.fold != null) FoldCount(item.fold, count) else count()
                }
                is Detail.InList -> Row(Modifier.widthIn(max = nameRoom).testTag("row-list"), verticalAlignment = Alignment.CenterVertically) {
                    item.mark?.let {
                        // (An emoji is text: TalkBack would read it before the name.)
                        Box(Modifier.clearAndSetSemantics {}) { ListMark(it.inbox, it.color, it.glyph, size = 12.dp) }
                        Spacer(Modifier.width(4.dp))
                    }
                    Txt(listLabel(item.name, item.area), meta, quiet, Modifier.weight(1f, fill = false))
                }
                is Detail.InSection -> Row(
                    Modifier.widthIn(max = nameRoom).testTag("row-section").then(said(stringResource(R.string.task_in_section, item.name.ifEmpty { stringResource(R.string.untitled) }))),
                    verticalAlignment = Alignment.CenterVertically,
                ) {
                    Ico(LucidePaths.Rows3, quiet.copy(alpha = c.detailIcon), 12.dp)
                    Spacer(Modifier.width(4.dp))
                    Txt(item.name.ifEmpty { stringResource(R.string.untitled) }, meta, quiet, Modifier.weight(1f, fill = false))
                }
                is Detail.Tags -> Row(Modifier.testTag("row-tags"), verticalAlignment = Alignment.CenterVertically) {
                    Dot(item.color, size = DotSize.Detail, ink = if (item.color == null) quiet else null)
                    Spacer(Modifier.width(4.dp))
                    Txt(item.first, meta, quiet, Modifier.weight(1f, fill = false).widthIn(max = nameRoom))
                    if (item.more > 0) {
                        Spacer(Modifier.width(4.dp))
                        Txt("+${item.more}", meta, quiet)
                    }
                }
                is Detail.Who -> Box(Modifier.testTag("row-assignee").then(said(assignedWords(item.person)))) {
                    PersonAvatar(item.person, with(LocalDensity.current) { 16.sp.toDp() }, FaceLetters)
                }
                is Detail.Marks -> Row(Modifier.testTag("row-marks"), verticalAlignment = Alignment.CenterVertically) {
                    var first = true
                    val gap = @Composable { if (!first) Spacer(Modifier.width(10.dp)); first = false }
                    if (item.unread > 0) {
                        gap()
                        Box(Modifier.size(12.dp).then(said(pluralStringResource(R.plurals.comments_badge_unread, item.comments, item.comments, item.unread)))) {
                            Ico(LucidePaths.MessageSquareDot, quiet.copy(alpha = 0.85f), 12.dp)
                            // The dot filled in the state colour (its circle: centre 19,6, r 3 of 24).
                            Canvas(Modifier.size(12.dp)) {
                                val k = size.width / 24f
                                drawCircle(c.state, radius = 4f * k, center = Offset(19f * k, 6f * k))
                            }
                        }
                    } else if (item.comments > 0) {
                        gap()
                        Ico(LucidePaths.MessageSquare, quiet.copy(alpha = c.detailIcon), 12.dp, modifier = said(pluralStringResource(R.plurals.comments_badge, item.comments, item.comments)))
                    }
                    if (item.attachments || item.coming != null) {
                        gap()
                        Ico(LucidePaths.File, quiet.copy(alpha = c.detailIcon), 12.dp, modifier = said(stringResource(R.string.attachments)))
                        // Files still on their way (the card closed before they were up).
                        item.coming?.let { Spacer(Modifier.width(2.dp)); RowUploadRing(it, quiet) }
                    }
                    if (item.notes) {
                        gap()
                        Ico(LucidePaths.TextAlignStart, quiet.copy(alpha = c.detailIcon), 12.dp, modifier = said(stringResource(R.string.has_notes)))
                    }
                }
            }
        }
    }
}

/**
 * Parts in a line, 10 dp apart and at least 22 dp tall. When they don't all fit, those that give
 * way (the list, the section, the tags) get shorter, as the web's `min-w-0` parts; the dates, counts and
 * marks keep their width.
 */
@Composable
private fun DetailsLine(gives: (Int) -> Boolean, content: @Composable () -> Unit) {
    Layout(content) { measurables, constraints ->
        val gap = 10.dp.roundToPx()
        val placed = arrayOfNulls<Placeable>(measurables.size)
        var room = constraints.maxWidth - gap * (measurables.size - 1)
        measurables.forEachIndexed { i, m ->
            if (!gives(i)) placed[i] = m.measure(Constraints(maxWidth = room.coerceAtLeast(0))).also { room -= it.width }
        }
        // What's left is shared evenly, and what a short one doesn't need goes to the others.
        val wants = IntArray(measurables.size) { if (gives(it)) measurables[it].maxIntrinsicWidth(Constraints.Infinity) else 0 }
        val givers = measurables.indices.count(gives)
        var share = room.coerceAtLeast(0) / maxOf(givers, 1)
        repeat(givers) {
            val long = wants.count { it > share }
            if (long > 0) share = maxOf(share, (room - wants.sumOf { if (it > share) 0 else it }) / long)
        }
        measurables.forEachIndexed { i, m -> if (gives(i)) placed[i] = m.measure(Constraints(maxWidth = share)) }
        val parts = placed.filterNotNull()
        val height = maxOf(22.dp.roundToPx(), parts.maxOfOrNull { it.height } ?: 0)
        layout((parts.sumOf { it.width } + gap * (parts.size - 1)).coerceIn(0, constraints.maxWidth), height) {
            var x = 0
            for (p in parts) {
                p.placeRelative(x, (height - p.height) / 2)
                x += p.width + gap
            }
        }
    }
}

/** How far a checklist or the subtasks are (ProgressRing.svelte): a ring filling clockwise from the top. */
@Composable
private fun ProgressRing(done: Int, total: Int, color: Color, size: Dp) {
    Canvas(Modifier.size(size)) {
        val k = this.size.width / 18f
        val r = 7f * k
        val w = 2.4f * k
        drawCircle(color.copy(alpha = color.alpha * 0.25f), radius = r, style = Stroke(w))
        if (done > 0 && total > 0) {
            drawArc(
                color = color,
                startAngle = -90f,
                sweepAngle = 360f * done.coerceAtMost(total) / total,
                useCenter = false,
                topLeft = Offset(center.x - r, center.y - r),
                size = androidx.compose.ui.geometry.Size(2 * r, 2 * r),
                style = Stroke(w, cap = StrokeCap.Round),
            )
        }
    }
}

/** How long a row stays ticked without word from the core: long, as ticked again while the first still waits, a repeating task would skip a date. */
private const val UNANSWERED_MS = 10_000L

/** How strong the box of a task the user may only look at is: it says done or not, and nothing to tap. */
internal const val LOOKED_ALPHA = 0.5f
