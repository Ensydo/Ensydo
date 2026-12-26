package com.ensydo.nativeapp.ui

import android.content.res.Configuration
import androidx.compose.animation.AnimatedVisibility
import androidx.compose.animation.animateColorAsState
import androidx.compose.animation.animateContentSize
import androidx.compose.animation.fadeIn
import androidx.compose.animation.fadeOut
import androidx.compose.foundation.background
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.BoxWithConstraints
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.ExperimentalLayoutApi
import androidx.compose.foundation.layout.FlowRow
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.layout.widthIn
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.runtime.Composable
import androidx.compose.runtime.DisposableEffect
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.alpha
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.layout.boundsInRoot
import androidx.compose.ui.layout.onGloballyPositioned
import androidx.compose.ui.platform.LocalDensity
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.res.stringResource
import androidx.compose.ui.semantics.clearAndSetSemantics
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.selected
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.semantics.testTag
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.tooling.preview.Preview
import androidx.compose.ui.unit.Dp
import androidx.compose.ui.unit.dp
import com.ensydo.nativeapp.R
import com.ensydo.nativeapp.core.ScreenSource
import com.ensydo.nativeapp.screens.rememberCoreScreen
import com.ensydo.nativeapp.ui.lucide.Check
import com.ensydo.nativeapp.ui.lucide.Zap
import kotlinx.coroutines.delay

/**
 * Quick edit (aflUdm3v, the web's `QuickEdit.svelte`): while a task is dragged, a pill above the
 * bar (the bar's Browse stays a target of its own). The finger on it lights it; held there, it
 * opens into the common changes the core offers for the task (When, Priority, its list's
 * sections or the lists to move it to, Complete), the one under the finger lit, one the task has
 * already saying so. It takes no touch: the drag's finger is the row's, and [QuickDrop] finds
 * what it's over from the places drawn here.
 */
// @feature:tasks.quick-edit
@Composable
fun QuickEdit(drop: ListDrop, screens: ScreenSource, modifier: Modifier = Modifier) {
    val quick = drop.quick
    val task = quick.task
    val shown = task != null && !drop.browsing
    val model by rememberCoreScreen(screens, task?.let(QuickEditModel::key), "quickEdit", QuickEditModel::parse)
    val haptics = rememberHaptics()
    val density = LocalDensity.current
    LaunchedEffect(density) { quick.slack = with(density) { QUICK_SLACK.toPx() } }
    LaunchedEffect(quick.state) {
        when (quick.state) {
            QuickDrop.State.Hover -> {
                haptics.tick()
                delay(QuickDrop.HOLD_MS)
                quick.open()
            }
            QuickDrop.State.Open -> haptics.tick()
            QuickDrop.State.Off -> Unit
        }
    }
    val motion = LocalMotion.current
    BoxWithConstraints(modifier.fillMaxSize()) {
        // Above the bar (its Browse button's top) and the bulk bar, else where a bar would be.
        // (A window just got shorter: the bar was below it.)
        val bottom = with(density) { drop.barTop?.let { (constraints.maxHeight - it).coerceAtLeast(0f).toDp() + 12.dp } } ?: 112.dp
        AnimatedVisibility(
            visible = shown,
            modifier = Modifier.align(Alignment.BottomCenter).padding(bottom = bottom).shadowRoom(),
            enter = fadeIn(motion.tween(EnsydoTokens.duration.fade, easing = Ease.Out)),
            exit = fadeOut(motion.tween(EnsydoTokens.duration.fade, easing = Ease.Out)),
        ) {
            DisposableEffect(Unit) {
                onDispose {
                    quick.bounds = Rect0
                    quick.options.clear()
                }
            }
            QuickEditSurface(
                state = quick.state,
                model = model,
                target = quick.target,
                maxWidth = maxWidth - 32.dp,
                place = { id, r -> if (id == null) quick.bounds = r else quick.options[id] = r },
                forget = { id -> quick.options.remove(id) },
                modifier = Modifier.padding(SHADOW_ROOM),
            )
        }
    }
}

private val Rect0 = androidx.compose.ui.geometry.Rect.Zero

/** The room around the open card the finger may stray into (the web's `QUICK_SLACK`). */
private val QUICK_SLACK = 24.dp

/** What Quick edit draws: the pill, or open, its options; [place] says where it ([id] null) and each option are, in the root. */
@OptIn(ExperimentalLayoutApi::class)
@Composable
internal fun QuickEditSurface(
    state: QuickDrop.State,
    model: QuickEditModel?,
    target: String?,
    maxWidth: Dp,
    place: (id: String?, r: androidx.compose.ui.geometry.Rect) -> Unit = { _, _ -> },
    /** An option [id] left the screen: its place is no longer where it was. */
    forget: (id: String) -> Unit = {},
    modifier: Modifier = Modifier,
) {
    val c = LocalColors.current
    val motion = LocalMotion.current
    val open = state == QuickDrop.State.Open && model != null
    val radius = if (open) EnsydoTokens.radius.sheet else 28.dp
    val fill by animateColorAsState(
        if (state == QuickDrop.State.Hover) c.accent else c.popover,
        motion.tween(EnsydoTokens.duration.fade, easing = Ease.Out),
        label = "quickFill",
    )
    val label = stringResource(R.string.quick_edit)
    Box(
        modifier
            .onGloballyPositioned { place(null, it.boundsInRoot()) }
            .drawShadowBehind(c, radius)
            .background(fill, RoundedCornerShape(radius))
            .animateContentSize(motion.tween(EnsydoTokens.duration.open, easing = Ease.Sheet))
            .semantics { contentDescription = label }
            .testTag("quick-edit"),
    ) {
        if (open && model != null) {
            Column(
                Modifier.width(minOf(352.dp, maxWidth)).padding(12.dp),
                verticalArrangement = Arrangement.spacedBy(12.dp),
            ) {
                model.groups.forEach { g ->
                    Column(verticalArrangement = Arrangement.spacedBy(6.dp)) {
                        Txt(groupName(g.kind), Type.xs.copy(fontWeight = FontWeight.Medium), c.mutedForeground, Modifier.padding(horizontal = 4.dp))
                        FlowRow(horizontalArrangement = Arrangement.spacedBy(6.dp), verticalArrangement = Arrangement.spacedBy(6.dp)) {
                            g.options.forEach { o -> Option(o, optionName(g.kind, o), tint(g.kind, o.id), o.id == target, place, forget) }
                        }
                    }
                }
                val over = target == DONE
                val complete = stringResource(R.string.quick_complete)
                DisposableEffect(Unit) { onDispose { forget(DONE) } }
                Row(
                    Modifier
                        .fillMaxWidth()
                        .height(40.dp)
                        .onGloballyPositioned { place(DONE, it.boundsInRoot()) }
                        .background(if (over) c.success else c.item, CircleShape)
                        .clearAndSetSemantics {
                            contentDescription = complete
                            selected = over
                            testTag = "quick-done"
                        },
                    horizontalArrangement = Arrangement.spacedBy(8.dp, Alignment.CenterHorizontally),
                    verticalAlignment = Alignment.CenterVertically,
                ) {
                    val ink = if (over) c.inkOn(c.success) else c.success
                    Ico(LucidePaths.Check, ink, 16.dp)
                    Txt(complete, Type.bodyMedium, ink)
                }
            }
        } else {
            Row(
                Modifier.height(56.dp).padding(horizontal = 24.dp),
                horizontalArrangement = Arrangement.spacedBy(8.dp),
                verticalAlignment = Alignment.CenterVertically,
            ) {
                Ico(LucidePaths.Zap, c.foreground, 16.dp)
                Txt(label, Type.bodyMedium, c.foreground)
            }
        }
    }
}

/** The core's id for Complete. */
private const val DONE = "done"

/**
 * An option: quiet fill; the one under the finger in the state colour; one the task has already
 * without a fill, and under the finger "Already so" in its place, at the width it had.
 */
@Composable
private fun Option(
    o: QuickOption,
    name: String,
    tint: Color?,
    over: Boolean,
    place: (String?, androidx.compose.ui.geometry.Rect) -> Unit,
    forget: (String) -> Unit,
) {
    val c = LocalColors.current
    DisposableEffect(o.id) { onDispose { forget(o.id) } }
    val already = stringResource(R.string.quick_already)
    // What it reads as: what it shows.
    val shown = if (over && o.current) already else name
    val (fill, ink) = when {
        over && o.current -> c.muted to c.mutedForeground
        over -> c.state to c.stateForeground
        o.current -> Color.Transparent to c.subtleForeground
        else -> c.item to (tint ?: c.foreground)
    }
    Box(
        Modifier
            .heightIn(min = 36.dp)
            .onGloballyPositioned { place(o.id, it.boundsInRoot()) }
            .background(fill, CircleShape)
            .padding(horizontal = 12.dp)
            .clearAndSetSemantics {
                contentDescription = shown
                selected = over
                testTag = "quick-${o.id}"
            },
        contentAlignment = Alignment.Center,
    ) {
        Txt(name, Type.body, ink, Modifier.alpha(if (over && o.current) 0f else 1f).widthIn(max = 280.dp))
        if (o.current) Txt(already, Type.body, ink, Modifier.alpha(if (over) 1f else 0f))
    }
}

@Composable
private fun groupName(kind: String): String = stringResource(
    when (kind) {
        "when" -> R.string.`when`
        "priority" -> R.string.priority
        "section" -> R.string.section
        else -> R.string.move_to
    },
)

@Composable
private fun optionName(kind: String, o: QuickOption): String = when {
    o.name != null -> o.name.ifEmpty { stringResource(R.string.untitled) }
    kind == "priority" -> priorityName(o.id.removePrefix("p").toIntOrNull() ?: 0)
    else -> stringResource(
        when (o.id) {
            "today" -> R.string.day_today
            "tomorrow" -> R.string.day_tomorrow
            "week" -> R.string.next_week
            "nodate" -> R.string.no_date
            else -> R.string.no_section
        },
    )
}

/** A priority's colour on its option (the web's `p.text`). */
@Composable
private fun tint(kind: String, id: String): Color? =
    if (kind == "priority") LocalColors.current.priority(id.removePrefix("p").toIntOrNull() ?: 0) else null

private val sample = QuickEditModel(
    groups = listOf(
        QuickGroup("when", listOf(QuickOption("today", null, true), QuickOption("tomorrow", null, false), QuickOption("week", null, false), QuickOption("nodate", null, false))),
        QuickGroup("priority", listOf(QuickOption("p3", null, false), QuickOption("p2", null, false), QuickOption("p1", null, true), QuickOption("p0", null, false))),
        QuickGroup("move", listOf(QuickOption("l:inbox", "Inbox", true), QuickOption("l:home", "Home", false), QuickOption("l:work", "Work", false))),
    ),
)

@Preview(name = "Light", widthDp = 412, showBackground = true)
@Preview(name = "Dark", widthDp = 412, showBackground = true, uiMode = Configuration.UI_MODE_NIGHT_YES)
@Composable
private fun QuickEditPreview() {
    EnsydoTheme {
        Column(Modifier.padding(16.dp), verticalArrangement = Arrangement.spacedBy(16.dp)) {
            QuickEditSurface(QuickDrop.State.Hover, sample, null, 380.dp)
            QuickEditSurface(QuickDrop.State.Open, sample, "p3", 380.dp)
        }
    }
}
