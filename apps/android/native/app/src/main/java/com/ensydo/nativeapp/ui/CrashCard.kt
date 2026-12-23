package com.ensydo.nativeapp.ui

import androidx.compose.animation.AnimatedVisibility
import androidx.compose.animation.core.Easing
import androidx.compose.animation.fadeIn
import androidx.compose.animation.fadeOut
import androidx.compose.animation.scaleIn
import androidx.compose.animation.scaleOut
import androidx.compose.foundation.background
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.BoxScope
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.WindowInsets
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.statusBars
import androidx.compose.foundation.layout.windowInsetsPadding
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.text.BasicText
import androidx.compose.material3.IconButton
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableLongStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberUpdatedState
import androidx.compose.runtime.setValue
import androidx.compose.runtime.snapshots.SnapshotStateMap
import androidx.compose.runtime.mutableStateMapOf
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.drawBehind
import androidx.compose.ui.geometry.Offset
import androidx.compose.ui.graphics.TransformOrigin
import androidx.compose.ui.platform.LocalAccessibilityManager
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.res.stringResource
import androidx.compose.ui.semantics.LiveRegionMode
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.liveRegion
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import com.ensydo.nativeapp.R
import com.ensydo.nativeapp.ui.lucide.TriangleAlert
import com.ensydo.nativeapp.ui.lucide.X
import com.ensydo.nativeapp.ui.tokens.FontWeights
import com.ensydo.nativeapp.ui.tokens.MotionDurations
import com.ensydo.nativeapp.ui.tokens.MotionEasings
import androidx.compose.runtime.snapshotFlow
import kotlinx.coroutines.flow.first
import kotlinx.coroutines.withTimeoutOrNull

/** How long the crash card stays when nothing holds it (crash.svelte.ts `CRASH_TOAST_MS`). */
const val CRASH_CARD_MS = 6000L

/** How long it stays when it offers Send report (CrashCard.svelte's `REPORT_MS`). */
const val CRASH_REPORT_MS = 10_000L

/** The card's height on phones and its rim (CrashCard.svelte's `--card-h`, `--rim`). */
private val CARD_H = 66.dp
private val RIM = 8.dp

/**
 * The crash card at the top of the screen (the web's CrashCard.svelte on phones, 8hkzzCvi): that
 * something went wrong and nothing was lost, for [crash] (feedback/Crashes.kt), until its time
 * runs out ([CRASH_CARD_MS], longer when TalkBack asks for it), it's swiped away (up or sideways,
 * [swipeAway]) or closed with its ×; [onGone] then. A finger on it holds its time. With
 * [onReport] it offers Send report (feedback/CrashReport.kt), and stays [CRASH_REPORT_MS].
 */
// @feature:updates.card-swipe-away
@Composable
fun BoxScope.CrashCardHost(crash: Long?, onReport: (() -> Unit)? = null, onGone: () -> Unit) {
    val motion = LocalMotion.current
    val gone by rememberUpdatedState(onGone)
    // The crash it shows, still while it goes.
    var last by remember { mutableLongStateOf(0L) }
    if (crash != null) last = crash
    val swipe = remember(last) { SwipeAwayState() }
    val holds = remember(last) { mutableStateMapOf<String, Boolean>() }
    val a11y = LocalAccessibilityManager.current
    val offers = onReport != null
    val total = remember(a11y, offers) {
        val ms = if (offers) CRASH_REPORT_MS else CRASH_CARD_MS
        a11y?.calculateRecommendedTimeoutMillis(ms, containsIcons = true, containsText = true, containsControls = true)
            ?: ms
    }
    // Its time: runs while nothing holds it, and carries over a hold. (Holds are read as they
    // are, not as last composed: a finger that came just before the time ran out still holds it.)
    // (An offer that comes once it shows starts its time over, as the web's.)
    LaunchedEffect(crash, offers) {
        if (crash == null) return@LaunchedEffect
        var left = total
        while (true) {
            snapshotFlow { holds.isEmpty() }.first { it }
            val from = System.nanoTime()
            val heldAgain = withTimeoutOrNull(left.coerceAtLeast(0L)) { snapshotFlow { holds.isNotEmpty() }.first { it } }
            left -= (System.nanoTime() - from) / 1_000_000
            if (heldAgain == null && holds.isEmpty()) break
        }
        gone()
    }
    // Let go away, it flies off on its own: kept (seen) until then, not popped out as well.
    val keep = Easing { if (it < 1f) 0f else 1f }
    AnimatedVisibility(
        visible = crash != null,
        modifier = Modifier
            .align(Alignment.TopCenter)
            .windowInsetsPadding(WindowInsets.statusBars)
            .padding(start = 10.dp, end = 10.dp, top = 8.dp),
        enter = fadeIn(motion.tween(MotionDurations.pop, easing = MotionEasings.easeOut)) +
            scaleIn(motion.tween(MotionDurations.pop, easing = MotionEasings.easeOut), initialScale = 0.92f, transformOrigin = TransformOrigin(0.5f, 0f)),
        exit = if (swipe.flung) {
            fadeOut(motion.tween(MotionDurations.move, easing = keep))
        } else {
            fadeOut(motion.tween(MotionDurations.popOut, easing = MotionEasings.easeOut)) +
                scaleOut(motion.tween(MotionDurations.popOut, easing = MotionEasings.easeOut), targetScale = 0.92f, transformOrigin = TransformOrigin(0.5f, 0f))
        },
    ) {
        CrashCard(
            onClose = { gone() },
            onReport = onReport,
            modifier = Modifier.swipeAway(
                swipe,
                SwipeOff.Up,
                onHold = { on -> hold(holds, "touch", on) },
                onDismiss = { gone() },
                holdOnTouch = true,
            ),
        )
    }
}

private fun hold(holds: SnapshotStateMap<String, Boolean>, why: String, on: Boolean) {
    if (on) holds[why] = true else holds.remove(why)
}

/**
 * The card itself: the islands' material (no edge line), a red disc with the warning sign, the
 * words on two lines, Send report when it's offered, and its ×.
 */
@Composable
fun CrashCard(onClose: () -> Unit, modifier: Modifier = Modifier, onReport: (() -> Unit)? = null) {
    val c = LocalColors.current
    val close = stringResource(R.string.notice_close)
    Row(
        modifier
            .fillMaxWidth()
            .heightIn(min = CARD_H)
            .drawBehind { drawShadowLayers(c.shadowIsland, Offset.Zero, size, size.height / 2f) }
            .background(c.island, CircleShape)
            .padding(RIM)
            // One stop for TalkBack: its words, and Close among its actions.
            .semantics(mergeDescendants = true) { liveRegion = LiveRegionMode.Polite }
            .dismissAction(close, onClose)
            .testTag("crash-toast"),
        horizontalArrangement = Arrangement.spacedBy(10.dp),
        verticalAlignment = Alignment.CenterVertically,
    ) {
        Box(
            Modifier.size(CARD_H - RIM * 2).background(c.destructive.copy(alpha = 0.14f), CircleShape),
            contentAlignment = Alignment.Center,
        ) {
            Ico(LucidePaths.TriangleAlert, c.destructive, size = 20.dp)
        }
        Column(Modifier.weight(1f)) {
            BasicText(
                bare(stringResource(R.string.crash_happened)),
                style = Type.row.copy(color = c.foreground, fontWeight = FontWeights.fontSemibold),
                maxLines = 2,
                overflow = TextOverflow.Ellipsis,
            )
            BasicText(
                bare(stringResource(R.string.crash_nothing_lost)),
                style = Type.meta.copy(color = c.mutedForeground, fontWeight = FontWeights.fontMedium),
                maxLines = 1,
                overflow = TextOverflow.Ellipsis,
            )
        }
        if (onReport != null) QuietAction(stringResource(R.string.report_send), "crash-report", onClick = onReport)
        IconButton(
            onClick = onClose,
            modifier = Modifier.size(CARD_H - RIM * 2).testTag("crash-close").semantics { contentDescription = close },
        ) {
            Ico(LucidePaths.X, c.mutedForeground, size = 18.dp)
        }
    }
}

/** A card's words: no full stop, as the Undo card's. */
private fun bare(t: String) = t.removeSuffix(".")
