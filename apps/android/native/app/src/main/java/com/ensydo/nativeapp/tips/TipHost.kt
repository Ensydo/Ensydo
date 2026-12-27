package com.ensydo.nativeapp.tips

import androidx.compose.foundation.background
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.FlowRow
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.offset
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.layout.widthIn
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.verticalScroll
import androidx.compose.material3.ButtonDefaults
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberUpdatedState
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.rotate
import androidx.compose.ui.geometry.Rect
import androidx.compose.ui.geometry.Size
import androidx.compose.ui.input.pointer.PointerEventPass
import androidx.compose.ui.input.pointer.PointerEventType
import androidx.compose.ui.input.pointer.pointerInput
import androidx.compose.ui.layout.boundsInRoot
import androidx.compose.ui.layout.onGloballyPositioned
import androidx.compose.ui.platform.LocalDensity
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.res.stringResource
import androidx.compose.ui.semantics.LiveRegionMode
import androidx.compose.ui.semantics.liveRegion
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.unit.IntOffset
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.toSize
import androidx.lifecycle.Lifecycle
import androidx.lifecycle.compose.LifecycleEventEffect
import com.ensydo.nativeapp.R
import com.ensydo.nativeapp.guide.Guide
import com.ensydo.nativeapp.guide.Offers
import com.ensydo.nativeapp.guide.guideRoom
import com.ensydo.nativeapp.screens.settings.LocalSynced
import com.ensydo.nativeapp.ui.Button
import com.ensydo.nativeapp.ui.Ico
import com.ensydo.nativeapp.ui.LocalColors
import com.ensydo.nativeapp.ui.LucidePaths
import com.ensydo.nativeapp.ui.TextButton
import com.ensydo.nativeapp.ui.Txt
import com.ensydo.nativeapp.ui.Type
import com.ensydo.nativeapp.ui.lucide.Lightbulb
import com.ensydo.nativeapp.ui.swipeLabel
import com.ensydo.nativeapp.ui.tokens.Radii
import kotlin.math.roundToInt
import kotlinx.coroutines.delay

/** A bubble waits this long after the last touch, or its button coming (`CALM_MS`). */
private const val CALM_MS = 1500L

/** A bubble whose button never came into sight goes after this. */
private const val NEVER_CAME_MS = 2000L

/** A bubble whose button left goes after this: a card scrolling as the keyboard comes hides it for a moment. */
private const val GONE_MS = 500L

/** An explaining bubble is given at least this height. */
private val LOW = 96.dp

/** Sees every touch on the app ([Tips.touched], [Guide.touched]), before what's under it, taking none. */
fun Modifier.tipTouches(): Modifier = pointerInput(Unit) {
    awaitPointerEventScope {
        while (true) {
            val e = awaitPointerEvent(PointerEventPass.Initial)
            if (e.type == PointerEventType.Press) e.changes.firstOrNull()?.let {
                Tips.touched(it.position)
                Guide.touched(it.position)
                Offers.touched(it.position)
            }
        }
    }
}

/**
 * The one-time tip bubble (the web's TipBubble.svelte), over the whole app: when a tip is due
 * and the screen is calm ([busy] false: no card, sheet or menu open; nothing touched for a moment;
 * its button in sight), it points at the button with Got it (seen) and All tips ([onAll]:
 * Settings › Help). A touch anywhere else puts it away, snoozed. A Help card's Try it shows its
 * bubble once Settings has closed ([inSettings], [onLeave]). What a checklist or a subtask is shows
 * under its row, over the card, unless something is over that ([covered]).
 */
// @feature:onboarding.tips
@Composable
fun TipHost(busy: Boolean, inSettings: Boolean, onLeave: () -> Unit, onAll: () -> Unit, covered: Boolean = busy) {
    val shown = Tips.current
    // (Read here, not by who calls: an offer coming draws only this again.)
    val taken = busy || Offers.current != null
    var away by remember { mutableStateOf(false) }
    LifecycleEventEffect(Lifecycle.Event.ON_STOP) { away = true }
    LifecycleEventEffect(Lifecycle.Event.ON_START) {
        if (away) Tips.back()
        away = false
    }
    val leave by rememberUpdatedState(onLeave)
    var window by remember { mutableStateOf<Rect?>(null) }
    // The settings record: tips switched off put the bubble away now, and the core answers again.
    val synced = LocalSynced.current
    LaunchedEffect(synced.tips, synced.tipsSeen) { Tips.follow(synced.tips, synced.tipsSeen) }
    // Try it: Settings closes first.
    LaunchedEffect(shown, inSettings) { if (shown?.tried == true && inSettings) leave() }
    // A tip due: once nothing was touched for a moment, the first one whose button is in sight
    // shows. A touch, or its button coming into sight, starts the wait again.
    val due = Tips.due
    LaunchedEffect(due, Tips.allowed, taken, shown == null, window, Tips.touches, Tips.anchorTick) {
        if (window == null || shown != null || !Tips.allowed || due.isEmpty() || taken) return@LaunchedEffect
        delay(CALM_MS)
        due.firstOrNull { Tips.inSight(Tips.anchorOf[it]) != null }?.let(Tips::show)
    }
    Box(
        Modifier.fillMaxSize().onGloballyPositioned {
            val r = it.boundsInRoot()
            Tips.window = r
            window = r
        },
    ) {
        val w = window
        if (shown != null && w != null && !inSettings && !(if (Tips.explaining) covered else taken)) {
            // Above the keyboard, which a card's field has open.
            TipBubble(shown, guideRoom(w), onAll)
        }
    }
}

/** The bubble of [shown], placed at its anchor in [window], kept there while the screen moves. */
@Composable
private fun TipBubble(shown: TipShown, window: Rect, onAll: () -> Unit) {
    val c = LocalColors.current
    val density = LocalDensity.current
    val target = Tips.shownAt
    // Its button gone once it was there (another page): put away, as a touch elsewhere would.
    var there by remember(shown) { mutableStateOf(false) }
    LaunchedEffect(shown, target == null) {
        if (target != null) {
            there = true
        } else if (there && !shown.tried) {
            delay(GONE_MS)
            Tips.hide()
        }
    }
    // Its button or field not in sight yet (a card scrolling to it, the keyboard coming): nothing drawn until it is.
    if (target == null && !shown.tried) {
        LaunchedEffect(shown) {
            delay(NEVER_CAME_MS)
            Tips.hide()
        }
        return
    }
    var measured by remember(shown) { mutableStateOf<Size?>(null) }
    val margin = with(density) { 12.dp.toPx() }
    val gap = with(density) { 10.dp.toPx() }
    val half = with(density) { 6.dp.toPx() }
    // One that explains stands under the row being typed in and as wide, so the task it's about stays in sight (VlLMJCWB).
    val row = target?.takeIf { Tips.explains(shown) }
    val placed = measured?.let { s -> place(target, s.width, s.height, window, margin, gap, belowFirst = row != null) }
    val whole = (window.height - 2 * margin).coerceAtLeast(0f)
    // It scrolls in the room beside its row; where that's a mere slit (landscape, the keyboard open), over the row.
    val tallest = if (row == null) whole else (maxOf(row.top - window.top, window.bottom - row.bottom) - gap - margin).coerceAtLeast(with(density) { LOW.toPx() }).coerceAtMost(whole)
    // The point at the button, half under the bubble.
    if (placed?.arrow != null) {
        val y = if (placed.below) placed.top - half else placed.top + measured!!.height - half
        Box(
            Modifier
                .offset { IntOffset((placed.left + placed.arrow - half).roundToInt(), y.roundToInt()) }
                .size(12.dp)
                .rotate(45f)
                .background(c.foreground, RoundedCornerShape(2.dp)),
        )
    }
    Column(
        Modifier
            .offset { placed?.let { IntOffset(it.left.roundToInt(), it.top.roundToInt()) } ?: IntOffset(0, -100_000) }
            .then(if (row == null) Modifier.widthIn(max = 288.dp) else Modifier.width(with(density) { row.width.coerceAtMost(window.width - 2 * margin).toDp() }))
            .heightIn(max = with(density) { tallest.toDp() })
            .onGloballyPositioned {
                measured = it.size.toSize()
                Tips.bubble = it.boundsInRoot()
            }
            .background(c.foreground, RoundedCornerShape(Radii.radiusXl))
            .testTag("tip")
            .semantics { liveRegion = LiveRegionMode.Polite }
            // Scrolls on a low screen; it also takes the touches on its text, which the card under it would get.
            .verticalScroll(rememberScrollState())
            .padding(12.dp),
        verticalArrangement = Arrangement.spacedBy(8.dp),
    ) {
        Row(horizontalArrangement = Arrangement.spacedBy(8.dp)) {
            if (row == null) Ico(LucidePaths.Lightbulb, c.warning, 16.dp, modifier = Modifier.padding(top = 2.dp))
            Txt(tipText(shown), Type.row, c.background, Modifier.testTag("tip-text"), maxLines = Int.MAX_VALUE)
        }
        FlowRow(Modifier.fillMaxWidth(), horizontalArrangement = Arrangement.spacedBy(4.dp, Alignment.End)) {
            TextButton(
                onClick = {
                    Tips.ok()
                    onAll()
                },
                modifier = Modifier.testTag("tip-all"),
                colors = ButtonDefaults.textButtonColors(contentColor = c.background.copy(alpha = 0.7f)),
            ) { Text(stringResource(R.string.tip_all)) }
            Button(
                onClick = { Tips.ok() },
                modifier = Modifier.testTag("tip-ok"),
                colors = ButtonDefaults.buttonColors(containerColor = c.background, contentColor = c.foreground),
            ) { Text(stringResource(R.string.tip_got_it)) }
        }
    }
}

/** Where the bubble goes, and its point ([arrow] from its left; null: none). */
internal data class Placed(val left: Float, val top: Float, val arrow: Float?, val below: Boolean)

/**
 * The bubble above its button when there's room, else below; none: low in the middle.
 * [belowFirst]: below when there's room, else above; room on neither: the side with more.
 */
internal fun place(anchor: Rect?, w: Float, h: Float, window: Rect, margin: Float, gap: Float, belowFirst: Boolean = false): Placed {
    val maxLeft = (window.right - w - margin).coerceAtLeast(window.left + margin)
    if (anchor == null) return Placed(((window.left + window.right - w) / 2f).coerceIn(window.left + margin, maxLeft), window.top + window.height * 0.7f - h / 2f, null, false)
    val left = (anchor.center.x - w / 2f).coerceIn(window.left + margin, maxLeft)
    val above = anchor.top - gap - h
    val fitsAbove = above >= window.top + margin
    val fitsBelow = anchor.bottom + gap + h <= window.bottom - margin
    val below = if (!belowFirst) !fitsAbove else fitsBelow || !fitsAbove && window.bottom - anchor.bottom >= anchor.top - window.top
    // (Never past the window: its buttons are at its end.)
    val top = if (below) (anchor.bottom + gap).coerceAtMost((window.bottom - margin - h).coerceAtLeast(window.top + margin)) else above.coerceAtLeast(window.top + margin)
    return Placed(left, top, (anchor.center.x - left).coerceIn(12f, w - 12f), below)
}

/** What the bubble says: the tip's line, or a Help card's text. */
@Composable
internal fun tipText(shown: TipShown): String {
    if (shown.tried) helpCards.firstOrNull { it.id == shown.id }?.let { return cardText(it) }
    return when (shown.id) {
        "add-drag" -> stringResource(R.string.tip_add_hold)
        "bar-slide" -> stringResource(R.string.tip_bar_slide)
        "swipe" -> swipeText()
        "quick-add" -> stringResource(R.string.tip_quick_add)
        "go-sections" -> stringResource(R.string.tip_go_sections)
        Tips.EXPLAIN_CHECKLIST -> stringResource(R.string.tip_explain_checklist)
        Tips.EXPLAIN_SUBTASK -> stringResource(R.string.tip_explain_subtask)
        else -> ""
    }
}

/** The swipe tip, with what each direction does now (the synced settings). */
@Composable
internal fun swipeText(): String {
    val s = LocalSynced.current.swipes["task"]
    val say = @Composable { key: String? -> if (key == null || key == "none") "–" else stringResource(swipeLabel(key)) }
    return stringResource(R.string.tip_swipe, say(s?.right), say(s?.left))
}
