package com.ensydo.nativeapp.ui

import androidx.compose.animation.AnimatedVisibility
import androidx.compose.animation.core.Easing
import androidx.compose.animation.fadeIn
import androidx.compose.animation.fadeOut
import androidx.compose.animation.scaleIn
import androidx.compose.animation.scaleOut
import androidx.compose.foundation.background
import androidx.compose.foundation.clickable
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
import androidx.compose.foundation.layout.widthIn
import androidx.compose.foundation.layout.windowInsetsPadding
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.text.BasicText
import androidx.compose.material3.IconButton
import androidx.compose.runtime.Composable
import androidx.compose.runtime.Immutable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateMapOf
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberUpdatedState
import androidx.compose.runtime.setValue
import androidx.compose.runtime.snapshotFlow
import androidx.compose.runtime.snapshots.SnapshotStateMap
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.draw.drawBehind
import androidx.compose.ui.geometry.Offset
import androidx.compose.ui.geometry.Rect
import androidx.compose.ui.graphics.Shape
import androidx.compose.ui.graphics.TransformOrigin
import androidx.compose.ui.layout.boundsInWindow
import androidx.compose.ui.layout.onGloballyPositioned
import androidx.compose.ui.platform.LocalAccessibilityManager
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.res.stringResource
import androidx.compose.ui.semantics.LiveRegionMode
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.liveRegion
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.SpanStyle
import androidx.compose.ui.text.buildAnnotatedString
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.text.withStyle
import androidx.compose.ui.unit.dp
import com.ensydo.nativeapp.CardAssignee
import com.ensydo.nativeapp.R
import com.ensydo.nativeapp.screens.updates.FeedList
import com.ensydo.nativeapp.screens.updates.NoticeWords
import com.ensydo.nativeapp.screens.updates.OthersCard
import com.ensydo.nativeapp.screens.updates.OwnCard
import com.ensydo.nativeapp.screens.updates.OwnLine
import com.ensydo.nativeapp.screens.updates.detailText
import com.ensydo.nativeapp.screens.updates.saidText
import com.ensydo.nativeapp.ui.lucide.Bell
import com.ensydo.nativeapp.ui.lucide.ChevronDown
import com.ensydo.nativeapp.ui.lucide.Monitor
import com.ensydo.nativeapp.ui.lucide.Smartphone
import com.ensydo.nativeapp.ui.lucide.SquareTerminal
import com.ensydo.nativeapp.ui.lucide.X
import com.ensydo.nativeapp.ui.tokens.FontWeights
import com.ensydo.nativeapp.ui.tokens.MotionDurations
import com.ensydo.nativeapp.ui.tokens.MotionEasings
import com.ensydo.nativeapp.ui.tokens.Radii
import kotlinx.coroutines.delay
import kotlinx.coroutines.flow.first
import kotlinx.coroutines.withTimeoutOrNull

/** How long the card stays when nothing holds it (activity-card.svelte.ts `ACTIVITY_MS`). */
const val ACTIVITY_CARD_MS = 8000L

/** All its holds together stop its time this long at most (`HOLD_MAX_MS`), then it runs on under them. */
internal const val HOLD_MAX_MS = 30_000L

private val RIM = 8.dp
private val CAPSULE_H = 48.dp

/** What the card shows: others' news, or the user's own edits on another device. */
@Immutable
sealed interface ActivityShown {
    /** A new card each time: its time starts over. */
    val key: Any

    data class Others(val card: OthersCard) : ActivityShown {
        override val key: Any get() = "others" to card.id
    }

    data class Own(val card: OwnCard) : ActivityShown {
        override val key: Any get() = "own" to card.round
    }
}

/**
 * The activity card at the top of the screen (the web's `ActivityCard.svelte` on phones): what
 * others just did in shared lists ([others]), or what the user just changed on another device
 * ([own]), which comes as a capsule and opens into the card when tapped (bJcSv1Do). A tap on the
 * card opens the task, or the list when there are several ([open]: a task id, else a list id).
 * It goes when its time runs out ([ACTIVITY_CARD_MS]), it's swiped away (up or sideways), closed
 * with its ×, or a finger taps outside it (which goes on to what it tapped): [othersGone],
 * [ownGone]. A finger swiping it holds its time, 30 s at most; one resting on it doesn't (ozBp23XH).
 */
// @feature:updates.shared-notices @feature:updates.own-devices @feature:updates.card-swipe-away
@Composable
fun BoxScope.ActivityCardHost(
    others: OthersCard?,
    own: OwnCard?,
    othersGone: () -> Unit,
    ownGone: () -> Unit,
    open: (taskId: String?, listId: String?) -> Unit,
) {
    val motion = LocalMotion.current
    // Others' news first; the own card after.
    val now: ActivityShown? = others?.let { ActivityShown.Others(it) } ?: own?.let { ActivityShown.Own(it) }
    var last by remember { mutableStateOf<ActivityShown?>(null) }
    if (now != null) last = now
    val shown = last ?: return
    val gone by rememberUpdatedState {
        when (shown) {
            is ActivityShown.Others -> othersGone()
            is ActivityShown.Own -> ownGone()
        }
    }
    val swipe = remember(shown.key) { SwipeAwayState() }
    val holds = remember(shown.key) { mutableStateMapOf<String, Boolean>() }
    var opened by remember(own == null) { mutableStateOf(false) }
    val a11y = LocalAccessibilityManager.current
    val total = remember(a11y) {
        a11y?.calculateRecommendedTimeoutMillis(ACTIVITY_CARD_MS, containsIcons = true, containsText = true, containsControls = true)
            ?: ACTIVITY_CARD_MS
    }
    LaunchedEffect(now?.key) {
        if (now == null) return@LaunchedEffect
        var left = total
        var heldFor = 0L
        var spent = false
        while (true) {
            if (!spent) {
                val from = System.nanoTime()
                val free = withTimeoutOrNull(HOLD_MAX_MS - heldFor) { snapshotFlow { holds.isEmpty() }.first { it } }
                heldFor += (System.nanoTime() - from) / 1_000_000
                spent = free == null || heldFor >= HOLD_MAX_MS
            }
            if (spent) {
                delay(left.coerceAtLeast(0L))
                break
            }
            val from = System.nanoTime()
            val heldAgain = withTimeoutOrNull(left.coerceAtLeast(0L)) { snapshotFlow { holds.isNotEmpty() }.first { it } }
            left -= (System.nanoTime() - from) / 1_000_000
            if (heldAgain == null && holds.isEmpty()) break
        }
        gone()
    }
    val keep = Easing { if (it < 1f) 0f else 1f }
    var place by remember { mutableStateOf(Rect.Zero) }
    // (There while no card is too: removed under the finger, it would cancel the tap it goes on to.)
    Box(Modifier.matchParentSize().touchOutside({ place }) { if (now != null) gone() }.testTag("activity-outside"))
    AnimatedVisibility(
        visible = now != null,
        modifier = Modifier
            .align(Alignment.TopCenter)
            .windowInsetsPadding(WindowInsets.statusBars)
            .padding(start = 10.dp, end = 10.dp, top = 8.dp)
            .onGloballyPositioned { place = it.boundsInWindow() },
        enter = fadeIn(motion.tween(MotionDurations.pop, easing = MotionEasings.easeOut)) +
            scaleIn(motion.tween(MotionDurations.pop, easing = MotionEasings.easeOut), initialScale = 0.92f, transformOrigin = TransformOrigin(0.5f, 0f)),
        exit = if (swipe.flung) {
            fadeOut(motion.tween(MotionDurations.move, easing = keep))
        } else {
            fadeOut(motion.tween(MotionDurations.popOut, easing = MotionEasings.easeOut)) +
                scaleOut(motion.tween(MotionDurations.popOut, easing = MotionEasings.easeOut), targetScale = 0.92f, transformOrigin = TransformOrigin(0.5f, 0f))
        },
    ) {
        val swiped = Modifier.swipeAway(
            swipe,
            SwipeOff.Up,
            onHold = { on -> hold(holds, "swipe", on) },
            onDismiss = { gone() },
        )
        when (shown) {
            is ActivityShown.Others -> OthersActivityCard(shown.card, onOpen = {
                gone()
                val one = shown.card.events.singleOrNull()
                if (one != null) open(one.taskId, one.listId) else open(null, shown.card.summary?.listId)
            }, onClose = { gone() }, modifier = swiped)
            is ActivityShown.Own -> if (!opened) {
                OwnCapsule(shown.card, onOpen = { opened = true }, onClose = { gone() }, modifier = swiped)
            } else {
                OwnActivityCard(shown.card, onOpen = {
                    gone()
                    val c = shown.card
                    if (c.others.isEmpty()) open(c.taskId, c.listId) else open(null, c.listId)
                }, onClose = { gone() }, modifier = swiped)
            }
        }
    }
}

private fun hold(holds: SnapshotStateMap<String, Boolean>, why: String, on: Boolean) {
    if (on) holds[why] = true else holds.remove(why)
}

/** The tinted disc with an icon (the web's `.island-disc`): its colour, not the surface's. */
@Composable
private fun Disc(icon: List<String>, size: androidx.compose.ui.unit.Dp, testTag: String? = null) {
    val c = LocalColors.current
    Box(
        Modifier.size(size).background(c.primaryText.copy(alpha = 0.14f), CircleShape).then(if (testTag != null) Modifier.testTag(testTag) else Modifier),
        contentAlignment = Alignment.Center,
    ) {
        Ico(icon, c.primaryText, size = 16.dp)
    }
}

private fun deviceIcon(icon: String) = when (icon) {
    "phone" -> LucidePaths.Smartphone
    "terminal" -> LucidePaths.SquareTerminal
    else -> LucidePaths.Monitor
}

/** The islands' material and its shadow, in [shape]. */
@Composable
private fun Modifier.island(shape: Shape, corner: androidx.compose.ui.unit.Dp): Modifier {
    val c = LocalColors.current
    return drawBehind { drawShadowLayers(c.shadowIsland, Offset.Zero, size, corner.toPx().coerceAtMost(size.height / 2f)) }
        .background(c.island, shape)
        .clip(shape)
}

/** The own card closed: one line, the device's icon and its title, opening into [OwnActivityCard]. */
@Composable
fun OwnCapsule(card: OwnCard, onOpen: () -> Unit, onClose: () -> Unit, modifier: Modifier = Modifier) {
    val c = LocalColors.current
    val title = NoticeWords.ownTitle(LocalContext.current.resources, card)
    Row(
        modifier
            .widthIn(max = 520.dp)
            .heightIn(min = CAPSULE_H)
            .island(CircleShape, CAPSULE_H)
            .clickable(onClickLabel = title, onClick = onOpen)
            .dismissAction(stringResource(R.string.notice_close), onClose)
            .padding(start = 8.dp, end = 16.dp)
            .semantics { liveRegion = LiveRegionMode.Polite }
            .testTag("activity-capsule"),
        horizontalArrangement = Arrangement.spacedBy(10.dp),
        verticalAlignment = Alignment.CenterVertically,
    ) {
        Disc(deviceIcon(card.icon), 32.dp, "activity-device")
        BasicText(
            title,
            Modifier.weight(1f, fill = false).testTag("activity-title"),
            style = Type.row.copy(color = c.foreground, fontWeight = FontWeights.fontSemibold),
            maxLines = atLarge(),
            overflow = TextOverflow.Ellipsis,
        )
        Ico(LucidePaths.ChevronDown, c.mutedForeground, size = 16.dp)
    }
}

/** A card's frame: its disc, its words and its ×; a tap anywhere else on it opens what it's about. */
@Composable
private fun ActivityFrame(
    disc: @Composable () -> Unit,
    title: String,
    onOpen: () -> Unit,
    onClose: () -> Unit,
    modifier: Modifier,
    body: @Composable () -> Unit,
) {
    val c = LocalColors.current
    val close = stringResource(R.string.notice_close)
    val shape = RoundedCornerShape(Radii.radiusSheet)
    Box(
        modifier
            .fillMaxWidth()
            .island(shape, Radii.radiusSheet)
            .semantics { liveRegion = LiveRegionMode.Polite }
            .testTag("activity-card"),
    ) {
        Row(
            Modifier
                .fillMaxWidth()
                .clickable(onClick = onOpen)
                .dismissAction(close, onClose)
                .padding(start = 14.dp, top = 12.dp, bottom = 12.dp, end = 48.dp)
                .testTag("activity-open"),
            horizontalArrangement = Arrangement.spacedBy(12.dp),
        ) {
            Box(Modifier.padding(top = 2.dp)) { disc() }
            Column(Modifier.weight(1f), verticalArrangement = Arrangement.spacedBy(2.dp)) {
                BasicText(
                    title,
                    Modifier.testTag("activity-title"),
                    style = Type.row.copy(color = c.foreground, fontWeight = FontWeights.fontSemibold),
                    maxLines = atLarge(),
                    overflow = TextOverflow.Ellipsis,
                )
                body()
            }
        }
        IconButton(
            onClick = onClose,
            modifier = Modifier.align(Alignment.TopEnd).padding(top = 6.dp, end = 6.dp).size(40.dp).testTag("activity-close").semantics { contentDescription = close },
        ) {
            Ico(LucidePaths.X, c.mutedForeground, size = 16.dp)
        }
    }
}

/** Others' news: who (their avatar, else a bell), who did what, and what it's about. */
@Composable
fun OthersActivityCard(card: OthersCard, onOpen: () -> Unit, onClose: () -> Unit, modifier: Modifier = Modifier) {
    val c = LocalColors.current
    val r = LocalContext.current.resources
    val summary = card.summary
    val one = card.events.firstOrNull()
    val title = if (summary != null) NoticeWords.summaryTitle(r, summary, card.events) else one?.let { NoticeWords.title(r, it) }.orEmpty()
    val body = if (summary != null) NoticeWords.summaryBody(r, summary, card.events) else one?.let { NoticeWords.body(r, it) }.orEmpty()
    val by: CardAssignee? = if (summary != null) summary.by.takeIf { summary.same } else one?.by
    ActivityFrame(
        disc = { if (by != null) PersonAvatar(by, 36.dp) else Disc(LucidePaths.Bell, 36.dp) },
        title = title,
        onOpen = onOpen,
        onClose = onClose,
        modifier = modifier,
    ) {
        BasicText(
            body,
            Modifier.testTag("activity-body"),
            style = Type.row.copy(color = c.mutedForeground),
            maxLines = atLarge(6, 2),
            overflow = TextOverflow.Ellipsis,
        )
        val list = if (summary != null) summary.list else one?.list
        if (list != null) ActivityList(list)
    }
}

/** Which list the news is in: its mark and name (ActivityCard.svelte's `list`). */
@Composable
private fun ActivityList(list: FeedList) {
    val c = LocalColors.current
    val m = list.mark
    val name = if (m?.inbox == true) stringResource(R.string.list_inbox) else list.name.ifEmpty { stringResource(R.string.untitled) }
    Row(
        Modifier.padding(top = 2.dp),
        horizontalArrangement = Arrangement.spacedBy(6.dp),
        verticalAlignment = Alignment.CenterVertically,
    ) {
        ListMark(m?.inbox ?: false, m?.color, m?.glyph, size = 14.dp, mono = c.mutedForeground.takeIf { m?.color == null && m?.inbox != true })
        BasicText(
            name,
            Modifier.testTag("activity-list"),
            style = Type.xs.copy(color = c.mutedForeground),
            maxLines = atLarge(),
            overflow = TextOverflow.Ellipsis,
        )
    }
}

/** The own card open: the device, and a line per task with what changed on it. */
@Composable
fun OwnActivityCard(card: OwnCard, onOpen: () -> Unit, onClose: () -> Unit, modifier: Modifier = Modifier) {
    val r = LocalContext.current.resources
    ActivityFrame(
        disc = { Disc(deviceIcon(card.icon), 36.dp, "activity-device") },
        title = NoticeWords.ownTitle(r, card),
        onOpen = onOpen,
        onClose = onClose,
        modifier = modifier,
    ) {
        Column(verticalArrangement = Arrangement.spacedBy(2.dp)) {
            card.lines.forEach { OwnLineText(it) }
        }
    }
}

/** "“Buy stamps” Completed · Due: Today → Tomorrow" (own-edits.ts `ownCard`, `changeText`). */
@Composable
private fun OwnLineText(line: OwnLine) {
    val c = LocalColors.current
    val subject = stringResource(R.string.activity_quoted, line.subject.ifEmpty { stringResource(R.string.untitled) })
    val changes = line.changes.map { ch ->
        val detail = ch.detail?.let { detailText(it) }
        when {
            detail == null -> saidText(ch.said)
            ch.dateOnly -> detail
            else -> "${saidText(ch.said)}: $detail"
        }
    }.joinToString(" · ")
    BasicText(
        buildAnnotatedString {
            withStyle(SpanStyle(color = c.foreground, fontWeight = FontWeights.fontMedium)) { append(subject) }
            append(" ")
            append(changes)
        },
        Modifier.testTag("activity-line"),
        style = Type.row.copy(color = c.mutedForeground),
        maxLines = atLarge(6, 2),
        overflow = TextOverflow.Ellipsis,
    )
}
