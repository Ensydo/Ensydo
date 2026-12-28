package com.ensydo.nativeapp.ui

import androidx.compose.animation.core.animate
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.runtime.Composable
import androidx.compose.runtime.DisposableEffect
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.Stable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableFloatStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberUpdatedState
import androidx.compose.runtime.setValue
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.drawBehind
import androidx.compose.ui.draw.drawWithContent
import androidx.compose.ui.geometry.Offset
import androidx.compose.ui.geometry.Size
import androidx.compose.ui.graphics.drawscope.scale
import androidx.compose.ui.graphics.drawscope.translate
import androidx.compose.ui.graphics.layer.GraphicsLayer
import androidx.compose.ui.graphics.layer.drawLayer
import androidx.compose.ui.graphics.rememberGraphicsLayer
import androidx.compose.ui.input.pointer.PointerEventPass
import androidx.compose.ui.input.pointer.pointerInput
import androidx.compose.ui.platform.LocalDensity
import androidx.compose.ui.semantics.clearAndSetSemantics
import androidx.compose.ui.semantics.testTag
import androidx.compose.ui.unit.Dp
import androidx.compose.ui.unit.dp

/**
 * The dragged row or card as drawn over Browse, which covers the page it's on (the web's copy is in
 * the browser's top layer). It rises to just above the finger, so the list under the finger stays
 * readable, and back under it as Browse closes. [ListDrop.copy] holds it from when Browse opens for
 * the drag until it's back under the finger or, let go, in its place; [DragCopyLayer] draws it.
 */
@Stable
class DragCopy(
    internal val picture: GraphicsLayer,
    /** The top left of what's dragged in the root, under the finger. */
    private val at: () -> Offset,
    /** How far below its top the finger holds it. */
    private val grip: () -> Float,
    private val gap: Float,
    /** How much larger it's drawn. */
    internal val lift: () -> Float,
) {
    /** How much of the way up above the finger it is. */
    internal var risen by mutableFloatStateOf(0f)

    /** Let go: it goes from where it stood, which its place counts in. */
    internal var landing = false

    /** How far it stands above its place under the finger. */
    val rise: Float get() = if (landing) 0f else risen * (picture.size.height - grip() + gap).coerceAtLeast(0f)

    /** Where it's drawn, in the root. */
    val place: Offset get() = at() - Offset(0f, rise)
}

/**
 * What a [lifted] row or card draws goes to [drop]'s copy while Browse is open for the drag, instead
 * of the page behind Browse. [up]: lifted, or let go and on its way to its place. [at] and [grip]: as
 * [DragCopy]'s; its surface is [inset] in from the sides, rounded by [corner]. After the modifier
 * that puts it under the finger and draws it [lift] times as large.
 */
@Composable
fun Modifier.dragCopy(drop: ListDrop?, lifted: Boolean, inset: Dp, corner: Dp, at: () -> Offset, grip: () -> Float, up: Boolean = lifted, lift: () -> Float = { LIFT_SCALE }): Modifier {
    if (drop == null || !up) return this
    val picture = rememberGraphicsLayer()
    val motion = LocalMotion.current
    val atNow by rememberUpdatedState(at)
    val gripNow by rememberUpdatedState(grip)
    val liftNow by rememberUpdatedState(lift)
    val gap = with(LocalDensity.current) { ABOVE_FINGER.toPx() }
    val copy = remember(picture, gap) { DragCopy(picture, { atNow() }, { gripNow() }, gap, { liftNow() }) }
    val over = drop.browsing
    DisposableEffect(copy) { onDispose { if (drop.copy === copy) drop.copy = null } }
    LaunchedEffect(copy, over, lifted) {
        if (!lifted) return@LaunchedEffect
        copy.landing = false
        if (over) drop.copy = copy else if (drop.copy !== copy) copy.risen = 0f
        val to = if (over) 1f else 0f
        if (copy.risen != to) animate(copy.risen, to, animationSpec = motion.tween(EnsydoTokens.duration.move, easing = Ease.Out)) { v, _ -> copy.risen = v }
        // Browse closed under the drag (Back): the page draws it again once it's under the finger.
        if (!over && drop.copy === copy) drop.copy = null
    }
    return drawWithContent {
        if (drop.copy !== copy) return@drawWithContent drawContent()
        picture.record { this@drawWithContent.drawContent() }
        val side = inset.toPx()
        picture.setRoundRectOutline(Offset(side, 0f), Size(size.width - 2 * side, size.height), corner.toPx())
        picture.clip = true
        picture.shadowElevation = 8.dp.toPx()
    }
}

/** Draws [drop]'s copy, over Browse. As large as the root, and only drawing: no touch and nothing for TalkBack. */
@Composable
fun DragCopyLayer(drop: ListDrop, modifier: Modifier = Modifier) {
    Box(
        modifier.fillMaxSize().drawBehind {
            val copy = drop.copy ?: return@drawBehind
            val at = copy.place
            translate(at.x, at.y) {
                scale(copy.lift(), Offset(copy.picture.size.width / 2f, copy.picture.size.height / 2f)) { drawLayer(copy.picture) }
            }
        },
    )
}

/**
 * A dragged thing's copy, which stays where it was let go until the store has it: only drawn. A
 * touch on it does nothing (neither its own controls, which would play and save nothing, nor what
 * it lies over), and TalkBack and the tests see [tag] alone: the thing itself is in its place.
 */
fun Modifier.onlyDrawn(tag: String): Modifier = this
    .pointerInput(Unit) {
        awaitPointerEventScope {
            while (true) awaitPointerEvent(PointerEventPass.Initial).changes.forEach { it.consume() }
        }
    }
    .clearAndSetSemantics { testTag = tag }

/** Between the copy and the finger. */
private val ABOVE_FINGER = 12.dp
