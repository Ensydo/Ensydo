package com.ensydo.spike.ui

import androidx.activity.compose.BackHandler
import androidx.compose.animation.core.Easing
import androidx.compose.animation.core.LinearEasing
import androidx.compose.animation.core.animate
import androidx.compose.animation.core.tween
import androidx.compose.foundation.background
import androidx.compose.foundation.gestures.Orientation
import androidx.compose.foundation.gestures.draggable
import androidx.compose.foundation.gestures.rememberDraggableState
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.WindowInsets
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.ime
import androidx.compose.foundation.layout.offset
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.statusBars
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.text.BasicTextField
import androidx.compose.foundation.verticalScroll
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.Stable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableFloatStateOf
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.drawBehind
import androidx.compose.ui.focus.FocusRequester
import androidx.compose.ui.focus.focusRequester
import androidx.compose.ui.geometry.CornerRadius
import androidx.compose.ui.geometry.Offset
import androidx.compose.ui.geometry.Rect
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.SolidColor
import androidx.compose.ui.graphics.TransformOrigin
import androidx.compose.ui.graphics.graphicsLayer
import androidx.compose.ui.input.nestedscroll.NestedScrollConnection
import androidx.compose.ui.input.nestedscroll.NestedScrollSource
import androidx.compose.ui.input.nestedscroll.nestedScroll
import androidx.compose.ui.layout.Layout
import androidx.compose.ui.platform.LocalDensity
import androidx.compose.ui.platform.LocalFocusManager
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.unit.Constraints
import androidx.compose.ui.unit.Velocity
import androidx.compose.ui.unit.dp
import com.ensydo.spike.UiState
import kotlin.math.abs
import kotlin.math.max
import kotlin.math.min
import kotlin.math.roundToInt
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Job
import kotlinx.coroutines.launch
import uniffi.ensydo_core.TaskView

/** Where a card comes from: a row's box, the + (a new task), or nowhere (a search result). */
sealed interface CardOrigin {
    data class Row(val rect: Rect) : CardOrigin
    data class Plus(val center: Offset) : CardOrigin
    data object None : CardOrigin
}

data class CardRequest(val task: TaskView?, val origin: CardOrigin, val nonce: Long = System.nanoTime())

/** What the card saves: [id] null for a new task. */
data class CardEdit(val id: String?, val title: String, val notes: String, val date: String?)

enum class CardPhase { Opening, Rest, Drag, Full, Closing }

private enum class Landing { Full, Card, Closed }

/**
 * The card's moving parts, all on one place so a gesture can take over any animation where it's
 * drawn: [ride] (row → card), [m] (card → full screen), [ty] (pulled down), the veil and the
 * close's fades. Layout fills in the measured geometry.
 */
@Stable
class CardGeo(private val scope: CoroutineScope) {
    var ride by mutableFloatStateOf(0f)
    var m by mutableFloatStateOf(0f)
    var ty by mutableFloatStateOf(0f)
    var veil by mutableFloatStateOf(0f)
    var body by mutableFloatStateOf(1f)
    var alpha by mutableFloatStateOf(1f)
    var phase by mutableStateOf(CardPhase.Opening)

    // Measured by the layout.
    var restH = 0f
    var cardTop = 0f
    var screenH = 0f
    var density = 1f
    var radius = 18f

    private var job: Job? = null
    private var active = false
    private var startedFull = false
    private var wentUp = false
    private var landing = Landing.Card
    var onTick: () -> Unit = {}
    var onDragStart: () -> Unit = {}

    private val dist: Float get() = max(160f * density, cardTop)

    fun run(
        ms: Int,
        easing: Easing,
        ride: Float? = null,
        m: Float? = null,
        ty: Float? = null,
        then: suspend () -> Unit = {},
    ) {
        job?.cancel()
        job = scope.launch {
            val r0 = this@CardGeo.ride
            val m0 = this@CardGeo.m
            val t0 = this@CardGeo.ty
            animate(0f, 1f, animationSpec = tween(ms, easing = easing)) { t, _ ->
                if (ride != null) this@CardGeo.ride = lerpF(r0, ride, t)
                if (m != null) this@CardGeo.m = lerpF(m0, m, t)
                if (ty != null) this@CardGeo.ty = lerpF(t0, ty, t)
            }
            then()
        }
    }

    fun stop() {
        job?.cancel()
    }

    private fun predicted(): Landing = when {
        m >= 0.5f -> Landing.Full
        ty > restH * 0.5f -> Landing.Closed
        else -> Landing.Card
    }

    /** A finger's vertical move (px, + down) on the card; returns what the card used. */
    fun drag(dy: Float): Float {
        if (phase != CardPhase.Rest && phase != CardPhase.Full && phase != CardPhase.Drag) return 0f
        var left = dy
        var m1 = m
        var ty1 = ty
        val starting = !active
        val wasFull = m >= 1f
        if (left < 0f) {
            if (ty1 > 0f) {
                val use = max(left, -ty1)
                ty1 += use
                left -= use
            }
            if (left < 0f && m1 < 1f) {
                val use = max(left, -(1f - m1) * dist)
                m1 -= use / dist
                left -= use
            }
        } else if (left > 0f) {
            if (m1 > 0f) {
                val use = min(left, m1 * dist)
                m1 -= use / dist
                left -= use
            }
            // A pull that went up into the morph can't close.
            if (left > 0f && !(wentUp && !startedFull)) {
                ty1 += left
                left = 0f
            }
        }
        val used = dy - left
        if (used == 0f) return 0f
        if (starting) {
            job?.cancel()
            active = true
            startedFull = wasFull
            wentUp = false
            landing = predicted()
            phase = CardPhase.Drag
            onDragStart()
        }
        if (m1 > m) wentUp = true
        m = m1.coerceIn(0f, 1f)
        ty = ty1
        val p = predicted()
        if (p != landing) {
            landing = p
            onTick()
        }
        return used
    }

    fun preScroll(dy: Float): Float = when {
        dy < 0f -> drag(dy)
        dy > 0f && (ty > 0f || (m > 0f && m < 1f)) -> drag(dy)
        else -> 0f
    }

    fun postScroll(dy: Float): Float = if (dy > 0f) drag(dy) else 0f

    /** Let go (v px/ms, + down): Android's BottomSheetBehavior-like decider ("material"). */
    fun release(v0: Float, close: () -> Unit, flingOff: (Float) -> Unit): Boolean {
        if (!active) return false
        active = false
        val v = if (abs(v0) < 0.05f * density) 0f else v0
        val target = when {
            startedFull -> if (v < 0f || (v == 0f && m >= 0.5f) || (m >= 1f && ty <= 0f)) Landing.Full else Landing.Card
            m > 0f -> if (v < 0f) Landing.Full else if (v == 0f) (if (m >= 0.5f) Landing.Full else Landing.Card) else Landing.Card
            ty > 0f -> {
                val projected = (ty + v * 100f) / max(1f, restH)
                val belowMiddle = cardTop + ty > screenH / 2f
                if (projected > 0.5f && (v > 0.5f || belowMiddle)) Landing.Closed else Landing.Card
            }
            v < 0f -> Landing.Full
            else -> Landing.Card
        }
        when (target) {
            Landing.Full -> toFull(v)
            Landing.Card -> toCard()
            Landing.Closed -> flingOff(v)
        }
        return true
    }

    fun toFull(v: Float = 0f) {
        phase = CardPhase.Drag
        // ms(round(260 · (1 − 0.5p) · (flick ? 0.7 : 1))) at pace 1.5.
        val base = 260f * (1f - 0.5f * m) * (if (abs(v) > 1f * density) 0.7f else 1f)
        run((base * 1.5f).roundToInt().coerceAtLeast(137), Ease.Sheet, m = 1f, ty = 0f) { phase = CardPhase.Full }
    }

    fun toCard() {
        phase = CardPhase.Drag
        run(390, Ease.Sheet, m = 0f, ty = 0f) { phase = CardPhase.Rest }
    }
}

/**
 * The floating task card (FloatTaskCard): rides out of its row in 510 ms (the row's strip at
 * radius 8 grows to the card at 18, the title and box move and scale from the row's), sits 6 dp
 * from the sides over a veil, grows to full screen when swiped up (radius → 0, shadow → none), and
 * closes back into its row (420 ms) on Back, the veil or ✓, or flies off when swiped down.
 */
@Composable
fun TaskCardOverlay(
    req: CardRequest,
    state: UiState,
    rowRect: (String) -> Rect?,
    onSave: (CardEdit) -> Unit,
    onDone: (flashId: String?) -> Unit,
    onCheckOff: (String) -> Unit,
    onOpenDate: (String?, (String?) -> Unit) -> Unit,
    onMore: (TaskView) -> Unit,
) {
    val c = LocalColors.current
    val density = LocalDensity.current
    val haptics = rememberHaptics()
    val scope = rememberCoroutineScope()
    val focus = LocalFocusManager.current
    val geo = remember { CardGeo(scope) }
    geo.density = density.density
    geo.onTick = { haptics.tick() }
    geo.onDragStart = { focus.clearFocus() }

    val task = req.task
    val isNew = task == null
    var title by remember { mutableStateOf(task?.title ?: "") }
    var notes by remember { mutableStateOf(task?.notes ?: "") }
    var date by remember { mutableStateOf(task?.date) }
    val listId = task?.listId ?: state.currentList?.id
    val list = state.list(listId)

    val ime = WindowInsets.ime
    val statusInsets = WindowInsets.statusBars
    val px = density.density
    val edge = (if (isNew) 12f else 6f) * px
    val barBottom = Bar.bottom()

    fun commit() {
        if (isNew) {
            if (title.isNotBlank()) onSave(CardEdit(null, title.trim(), notes, date))
        } else if (task != null && (title != task.title || notes != task.notes || date != task.date)) {
            if (title.isNotBlank()) onSave(CardEdit(task.id, title.trim(), notes, date))
        }
    }

    fun close(then: (() -> Unit)? = null) {
        if (geo.phase == CardPhase.Closing) return
        geo.stop()
        focus.clearFocus()
        commit()
        geo.phase = CardPhase.Closing
        val row = task?.let { rowRect(it.id) }
        scope.launch {
            launch { animate(geo.veil, 0f, animationSpec = tween(420, easing = Ease.InOut)) { v, _ -> geo.veil = v } }
            when {
                geo.m > 0.01f -> {
                    // From full screen: slides down by its height + 40 on the `in` curve.
                    animate(geo.ty, geo.screenH + 40f * px, animationSpec = tween(330, easing = Ease.In)) { v, _ -> geo.ty = v }
                    onDone(null)
                }
                row != null && geo.ty < 1f -> {
                    // The ride back into the row: inOut for every track; the body fades 15 % → 55 %.
                    animate(1f, 0f, animationSpec = tween(420, easing = LinearEasing)) { t, _ ->
                        val k = 1f - t
                        geo.ride = 1f - Ease.InOut.transform(k)
                        geo.body = 1f - ((k - 0.15f) / 0.4f).coerceIn(0f, 1f)
                    }
                    onDone(task?.id)
                }
                req.origin is CardOrigin.Plus && geo.ty < 1f -> {
                    animate(geo.ride, 0f, animationSpec = tween(340, easing = Ease.InOut)) { v, _ -> geo.ride = v }
                    onDone(null)
                }
                else -> {
                    animate(1f, 0f, animationSpec = tween(210, easing = Ease.In)) { v, _ -> geo.alpha = v }
                    onDone(null)
                }
            }
            then?.invoke()
        }
    }

    fun flingOff(v: Float) {
        if (geo.phase == CardPhase.Closing) return
        focus.clearFocus()
        commit()
        geo.phase = CardPhase.Closing
        scope.launch {
            launch { animate(geo.veil, 0f, animationSpec = tween(300, easing = Ease.Out)) { x, _ -> geo.veil = x } }
            val target = geo.screenH - geo.cardTop + 24f * px
            val ms = if (v > 0.01f) ((target - geo.ty) / v).toInt().coerceIn(100, 400) else 300
            animate(geo.ty, target, animationSpec = tween(ms, easing = LinearEasing)) { x, _ -> geo.ty = x }
            onDone(null)
        }
    }

    LaunchedEffect(Unit) {
        // The ride starts the frame after the tap; the veil fades in over 380 ms.
        launch { animate(0f, 1f, animationSpec = tween(380, easing = Ease.InOut)) { v, _ -> geo.veil = v } }
        val (ms, easing) = when (req.origin) {
            is CardOrigin.Row -> 510 to Ease.Sheet
            is CardOrigin.Plus -> 340 to Ease.Sheet
            CardOrigin.None -> 450 to Ease.Out
        }
        geo.run(ms, easing, ride = 1f) { geo.phase = CardPhase.Rest }
    }

    BackHandler(enabled = geo.phase != CardPhase.Closing) { close() }

    val connection = remember(geo) {
        object : NestedScrollConnection {
            override fun onPreScroll(available: Offset, source: NestedScrollSource): Offset =
                if (source == NestedScrollSource.UserInput) Offset(0f, geo.preScroll(available.y)) else Offset.Zero

            override fun onPostScroll(consumed: Offset, available: Offset, source: NestedScrollSource): Offset =
                if (source == NestedScrollSource.UserInput) Offset(0f, geo.postScroll(available.y)) else Offset.Zero

            override suspend fun onPreFling(available: Velocity): Velocity =
                if (geo.release(available.y / 1000f, { close() }, { flingOff(it) })) available else Velocity.Zero
        }
    }
    val dragState = rememberDraggableState { d -> geo.drag(d) }

    // Title and box start on the row's: x offsets and scales the ride takes back to 1.
    val rowOrigin = req.origin as? CardOrigin.Row
    val titleDx = rowOrigin?.let { (it.rect.left + 38f * px) - (edge + 54f * px) } ?: 0f
    val boxDx = rowOrigin?.let { (it.rect.left + 8f * px) - (edge + 18f * px) } ?: 0f

    Box(Modifier.fillMaxSize()) {
        // The veil; a tap on it closes the card.
        Box(
            Modifier
                .fillMaxSize()
                .graphicsLayer { alpha = geo.veil }
                .background(c.veil)
                .tap(role = null) { close() },
        )

        Layout(
            modifier = Modifier.fillMaxSize(),
            content = {
                // 0: the surface (fill and shadow), sized to the moving box.
                Box(
                    Modifier.drawBehind {
                        val r = geo.radius
                        val shadow = when (req.origin) {
                            CardOrigin.None -> 1f - geo.m
                            else -> geo.ride * (1f - geo.m)
                        } * geo.alpha
                        drawShadowLayers(c.shadowFloat, Offset.Zero, size, r, alpha = shadow)
                        if (!c.dark) {
                            drawRoundRect(
                                Color.Black.copy(alpha = 0.07f * shadow),
                                topLeft = Offset(-0.5f, -0.5f),
                                size = androidx.compose.ui.geometry.Size(size.width + 1f, size.height + 1f),
                                cornerRadius = CornerRadius(r + 0.5f),
                            )
                        }
                        drawRoundRect(c.taskCard.copy(alpha = geo.alpha), cornerRadius = CornerRadius(r))
                        if (req.origin is CardOrigin.Plus) {
                            // A copy of the +'s face fades as the window grows out of it.
                            val face = (1f - geo.ride * 2.5f).coerceIn(0f, 1f)
                            if (face > 0f) drawRoundRect(c.primary.copy(alpha = face), cornerRadius = CornerRadius(r))
                        }
                    },
                )
                // 1: the content.
                CardContent(
                    geo = geo,
                    isNew = isNew,
                    title = title,
                    onTitle = { title = it },
                    notes = notes,
                    onNotes = { notes = it },
                    date = date,
                    priority = task?.priority?.toInt() ?: 0,
                    tags = task?.tags ?: emptyList(),
                    done = task?.done == true,
                    listName = list?.name ?: "Inbox",
                    listInbox = list?.inbox ?: true,
                    listColor = list?.color,
                    rowRide = rowOrigin != null,
                    titleDx = titleDx,
                    boxDx = boxDx,
                    connection = connection,
                    dragState = dragState,
                    onDragStopped = { v -> geo.release(v / 1000f, { close() }, { flingOff(it) }) },
                    onCheck = {
                        if (task != null && !task.done) {
                            // The caller waits 420 ms after the close, then checks the row off.
                            close { onCheckOff(task.id) }
                        }
                    },
                    onSave = { close() },
                    onDate = { onOpenDate(date) { picked -> date = picked } },
                    onMore = { if (task != null) onMore(task) },
                )
            },
        ) { ms, cons ->
            val w = cons.maxWidth.toFloat()
            val h = cons.maxHeight.toFloat()
            geo.screenH = h
            val imeB = ime.getBottom(this).toFloat()
            val st = statusInsets.getTop(this).toFloat()
            val bottomLimit = if (imeB > 0f) h - imeB - 8f * px else h - 14f * px
            val minTop = st + 6f * px
            val cw = (w - 2 * edge).roundToInt()
            val maxCard = max(1f, min(0.6f * h, bottomLimit - minTop)).roundToInt()
            val m = geo.m
            val ride = geo.ride

            var content = if (m <= 0f) ms[1].measure(Constraints(minWidth = cw, maxWidth = cw, maxHeight = maxCard)) else null
            if (content != null) geo.restH = content.height.toFloat()
            val restH = geo.restH

            val desiredTop = when (val o = req.origin) {
                // The card's title line sits on the row's: the row's title centre is 22 below its
                // top, the card's 30 below its own.
                is CardOrigin.Row -> o.rect.top - 8f * px
                is CardOrigin.Plus -> if (imeB > 0f) bottomLimit - restH else h - (barBottom.value + 66f + 13f + 60f + 12f) * px - restH
                CardOrigin.None -> (h - restH) / 2.5f
            }
            val top = desiredTop.coerceIn(minTop, max(minTop, bottomLimit - restH))
            geo.cardTop = top
            val fullBottom = if (imeB > 0f) h - imeB else h
            val contentTop = if (m > 0f) lerpF(top, st + 4f * px, m) else top
            if (content == null) {
                val ch = lerpF(restH, fullBottom - contentTop, m).roundToInt().coerceAtLeast(1)
                content = ms[1].measure(Constraints.fixed(cw, ch))
            }

            val cardRect = Rect(edge, top, w - edge, top + restH)
            val fullRect = Rect(0f, 0f, w, fullBottom)
            val origin: Rect? = when (val o = req.origin) {
                is CardOrigin.Row -> o.rect
                is CardOrigin.Plus -> Rect(o.center.x - 30f * px, o.center.y - 30f * px, o.center.x + 30f * px, o.center.y + 30f * px)
                CardOrigin.None -> null
            }
            val box = when {
                m > 0f -> lerpRect(cardRect, fullRect, m)
                origin != null -> lerpRect(origin, cardRect, ride)
                else -> cardRect
            }
            geo.radius = when {
                m > 0f -> 18f * px * (1f - m)
                req.origin is CardOrigin.Row -> lerpF(8f * px, 18f * px, ride)
                req.origin is CardOrigin.Plus -> lerpF(30f * px, 18f * px, ride)
                else -> 18f * px
            }
            val rise = if (req.origin == CardOrigin.None) 12f * px * (1f - ride) else 0f
            val ty = geo.ty + rise
            val rideDy = if (rowOrigin != null && m <= 0f) ((rowOrigin.rect.top + 22f * px) - (top + 30f * px)) * (1f - ride) else 0f
            val surface = ms[0].measure(
                Constraints.fixed(box.width.roundToInt().coerceAtLeast(1), box.height.roundToInt().coerceAtLeast(1)),
            )
            val radius = geo.radius
            val fade = if (req.origin == CardOrigin.None) ride * geo.alpha else geo.alpha
            layout(cons.maxWidth, cons.maxHeight) {
                surface.placeWithLayer(box.left.roundToInt(), (box.top + ty).roundToInt()) {
                    alpha = if (req.origin == CardOrigin.None) ride else 1f
                }
                content.placeWithLayer(edge.roundToInt(), (contentTop + ty).roundToInt()) {
                    translationY = rideDy
                    clip = true
                    shape = RectShape(
                        Rect(box.left - edge, box.top - contentTop - rideDy, box.right - edge, box.bottom - contentTop - rideDy),
                        radius,
                    )
                    alpha = fade
                }
            }
        }
    }
}

@Composable
private fun CardContent(
    geo: CardGeo,
    isNew: Boolean,
    title: String,
    onTitle: (String) -> Unit,
    notes: String,
    onNotes: (String) -> Unit,
    date: String?,
    priority: Int,
    tags: List<String>,
    done: Boolean,
    listName: String,
    listInbox: Boolean,
    listColor: String?,
    rowRide: Boolean,
    titleDx: Float,
    boxDx: Float,
    connection: NestedScrollConnection,
    dragState: androidx.compose.foundation.gestures.DraggableState,
    onDragStopped: (Float) -> Unit,
    onCheck: () -> Unit,
    onSave: () -> Unit,
    onDate: () -> Unit,
    onMore: () -> Unit,
) {
    val c = LocalColors.current
    val scroll = rememberScrollState()
    val focus = remember { FocusRequester() }
    LaunchedEffect(isNew) { if (isNew) focus.requestFocus() }
    val bodyAlpha = Modifier.graphicsLayer { alpha = geo.body }
    val full = geo.m > 0f
    Column(
        Modifier
            .fillMaxWidth()
            .nestedScroll(connection),
    ) {
        // The grip (and the top 60 dp generally) always moves the card.
        Box(
            Modifier
                .fillMaxWidth()
                .height(14.dp)
                .draggable(dragState, Orientation.Vertical, onDragStopped = { v -> onDragStopped(v) }),
            contentAlignment = Alignment.Center,
        ) {
            Grip(width = 36.dp, color = c.mutedForeground.copy(alpha = 0.35f))
        }
        Column(
            Modifier
                // Full screen: the body takes what the band leaves. As a card: the card is as tall
                // as its content, up to a cap, so a long note scrolls.
                .then(if (full) Modifier.weight(1f) else Modifier.heightIn(max = 360.dp))
                .verticalScroll(scroll)
                .padding(start = 12.dp, end = 16.dp),
        ) {
            Row(Modifier.heightIn(min = 32.dp), verticalAlignment = Alignment.Top) {
                Box(Modifier.width(32.dp).height(32.dp).tap(onClick = onCheck), contentAlignment = Alignment.Center) {
                    TaskBox(
                        filled = done,
                        priority = priority,
                        size = 20.dp,
                        modifier = Modifier.graphicsLayer {
                            if (rowRide) {
                                val k = 1f - geo.ride
                                translationX = boxDx * k
                                val s = lerpF(19f / 20f, 1f, geo.ride)
                                scaleX = s
                                scaleY = s
                                transformOrigin = TransformOrigin(0f, 0f)
                            }
                        },
                    )
                }
                Spacer(Modifier.width(10.dp))
                BasicTextField(
                    value = title,
                    onValueChange = { onTitle(it.replace("\n", " ")) },
                    textStyle = Type.cardTitle.copy(color = c.foreground),
                    cursorBrush = SolidColor(c.primary),
                    modifier = Modifier
                        .weight(1f)
                        .padding(top = 4.6.dp, bottom = 4.dp)
                        .focusRequester(focus)
                        .testTag("task-title")
                        .graphicsLayer {
                            if (rowRide) {
                                val k = 1f - geo.ride
                                translationX = titleDx * k
                                val s = lerpF(16f / 16.5f, 1f, geo.ride)
                                scaleX = s
                                scaleY = s
                                transformOrigin = TransformOrigin(0f, 0f)
                            }
                        },
                    decorationBox = { inner ->
                        Box {
                            if (title.isEmpty()) Txt("New task", Type.cardTitle, c.mutedForeground)
                            inner()
                        }
                    },
                )
            }
            Box(bodyAlpha.padding(start = 2.dp, top = 10.dp, bottom = 4.dp).fillMaxWidth()) {
                BasicTextField(
                    value = notes,
                    onValueChange = onNotes,
                    textStyle = Type.row.copy(color = c.foreground, lineHeight = Type.meta.lineHeight),
                    cursorBrush = SolidColor(c.primary),
                    modifier = Modifier.fillMaxWidth().testTag("task-notes"),
                    decorationBox = { inner ->
                        Box {
                            if (notes.isEmpty()) Txt("Add a note", Type.row, c.mutedForeground)
                            inner()
                        }
                    },
                )
            }
            val chips = buildList {
                when (priority) {
                    3 -> add(Triple(LucidePaths.Flag, "High", c.red500))
                    2 -> add(Triple(LucidePaths.Flag, "Medium", c.amber500))
                    1 -> add(Triple(LucidePaths.Flag, "Low", c.blue500))
                }
                dateLabel(date)?.let { add(Triple(LucidePaths.CalendarDays, it, c.foreground)) }
                tags.forEach { add(Triple(LucidePaths.Tag, it, c.foreground)) }
            }
            if (chips.isNotEmpty()) {
                Row(
                    bodyAlpha.padding(top = 8.dp, bottom = 12.dp),
                    horizontalArrangement = Arrangement.spacedBy(8.dp),
                ) {
                    chips.take(4).forEach { (icon, label, ink) ->
                        Row(
                            Modifier
                                .height(30.dp)
                                .background(c.fillQuiet, RoundedCornerShape(8.dp))
                                .tap(onClick = if (icon === LucidePaths.CalendarDays) onDate else ({}))
                                .padding(horizontal = 10.dp),
                            verticalAlignment = Alignment.CenterVertically,
                        ) {
                            Ico(icon, ink, 16.dp)
                            Spacer(Modifier.width(8.dp))
                            Txt(label, Type.row, c.foreground)
                        }
                    }
                }
            } else {
                Spacer(Modifier.height(10.dp))
            }
        }
        // The band: its own shade out to the card's edges; place chip, quick actions and ✓.
        Row(
            bodyAlpha
                .fillMaxWidth()
                .background(c.band)
                .draggable(dragState, Orientation.Vertical, onDragStopped = { v -> onDragStopped(v) })
                .padding(start = 12.dp, end = 10.dp, top = 8.dp, bottom = 8.dp),
            verticalAlignment = Alignment.CenterVertically,
        ) {
            Box(Modifier.size(32.dp).background(c.tile, RoundedCornerShape(10.dp)), contentAlignment = Alignment.Center) {
                ListMark(listInbox, listColor, 18.dp, mono = if (listColor == null && !listInbox) c.foreground else null)
            }
            Spacer(Modifier.width(10.dp))
            Txt(listName, Type.row, c.foreground, Modifier.weight(1f, fill = false))
            Spacer(Modifier.width(4.dp))
            Ico(LucidePaths.ChevronDown, c.foreground.copy(alpha = 0.6f), 14.dp)
            Spacer(Modifier.weight(1f))
            QuickAction(LucidePaths.CalendarDays, "Date", onDate)
            QuickAction(LucidePaths.ListChecks, "Checklist") {}
            QuickAction(LucidePaths.Ellipsis, "More", onMore)
            Spacer(Modifier.width(8.dp))
            PressBox(
                onClick = onSave,
                modifier = Modifier
                    .size(42.dp)
                    .testTag("add-task")
                    .semantics { contentDescription = "Save" },
                shape = CircleShape,
                fill = c.primary,
                pressed = Ok.mix(Color.Black, c.primary, 0.12f),
            ) {
                Ico(LucidePaths.Check, c.onPrimary, 24.dp, Modifier.offset(y = 1.5.dp))
            }
        }
    }
}

@Composable
private fun QuickAction(icon: List<String>, label: String, onClick: () -> Unit) {
    val c = LocalColors.current
    PressBox(
        onClick = onClick,
        modifier = Modifier.width(40.dp).height(40.dp).semantics { contentDescription = label },
        shape = RoundedCornerShape(10.dp),
    ) {
        Ico(icon, c.foreground.copy(alpha = 0.85f), 22.dp)
    }
}
