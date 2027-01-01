package com.ensydo.nativeapp.ui

import androidx.compose.foundation.background
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.BoxWithConstraints
import androidx.compose.foundation.layout.IntrinsicSize
import androidx.compose.foundation.layout.PaddingValues
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxHeight
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.selection.selectable
import androidx.compose.foundation.selection.selectableGroup
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.text.BasicText
import androidx.compose.runtime.Composable
import androidx.compose.runtime.Immutable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.remember
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.draw.drawBehind
import androidx.compose.ui.geometry.CornerRadius
import androidx.compose.ui.geometry.Offset
import androidx.compose.ui.geometry.Size
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.lerp as mix
import androidx.compose.ui.layout.onSizeChanged
import androidx.compose.ui.platform.LocalDensity
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.TextStyle
import androidx.compose.ui.text.rememberTextMeasurer
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.Dp
import androidx.compose.ui.unit.dp
import kotlin.math.abs
import kotlin.math.roundToInt
import kotlin.math.sign

/** From this font size on, what shares a line with its name goes below it. */
internal const val LARGE_FONT = 1.3f

/** Letters so large that half as many tiles fit beside each other. */
@Composable
internal fun largestLetters() = LocalDensity.current.fontScale >= 1.5f

/** One part of a segmented control: its words, its test tag and the icon before them in its ink. */
@Immutable
internal class Segment(val label: String, val tag: String, val icon: Pair<List<String>, Color>? = null)

/**
 * A choice of a few (the web's `segmented`): `tag-<option>` each. The parts not chosen sit on the
 * track's quiet fill, the chosen one on `segment-on`, so it stands out in both themes (light's
 * `segment-on` is the page's white). [name] is what TalkBack calls the choice where nothing beside
 * it says so (the web's `aria-label`).
 */
@Composable
internal fun Choice(
    options: List<String>,
    on: String,
    tag: String,
    label: @Composable (String) -> String,
    icon: @Composable ((String) -> Pair<List<String>, Color>)? = null,
    enabled: Boolean = true,
    name: String? = null,
    onPick: (String) -> Unit,
) {
    val parts = options.map { Segment(label(it), "$tag-$it", icon?.invoke(it)) }
    BoxWithConstraints(Modifier.fillMaxWidth()) {
        // Words are never cut: wider than their part (large text, a long language), the margins give
        // way first, then all words get smaller together.
        val (words, pad) = fitWords(parts.map { it.label }, Type.row, (maxWidth - SEGMENT_INSET * 2) / parts.size, if (icon != null) SEGMENT_ICON + SEGMENT_GAP else 0.dp)
        Segments(
            parts,
            options.indexOf(on),
            Modifier.testTag(tag).semantics { if (name != null) contentDescription = name },
            words,
            PaddingValues(horizontal = pad, vertical = 8.dp),
            enabled,
        ) { onPick(options[it]) }
    }
}

/** A segment's side margin, and the least it gives way to where a word needs the room. */
private val SEGMENT_PAD = 12.dp
private val SEGMENT_TIGHT = 6.dp

/** The track showing round the chosen part: no outline needed to see it. */
private val SEGMENT_INSET = 3.dp

/** An icon's room before a segment's words, and the gap after it. */
private val SEGMENT_ICON = 18.dp
private val SEGMENT_GAP = 8.dp

/** A segment's least height: with the track 46 dp, and Compose widens the touch to 48. */
private val SEGMENT_HEIGHT = 40.dp

/**
 * A segmented control, as wide as there's room: a track with equal [parts], the [chosen] one (-1:
 * none) on a tile that slides to the next, as the header's views do ([ViewTabs]). The track shows
 * as much above and below the tile as beside it (MGk4MvrT). For TalkBack they're radio buttons. Not
 * [enabled] it looks the same and takes no tap.
 */
@Composable
internal fun Segments(
    parts: List<Segment>,
    chosen: Int,
    modifier: Modifier = Modifier,
    style: TextStyle = Type.row,
    padding: PaddingValues = PaddingValues(horizontal = 4.dp, vertical = 8.dp),
    enabled: Boolean = true,
    glide: TabGlide = remember { TabGlide() },
    onPick: (Int) -> Unit,
) {
    val c = LocalColors.current
    val motion = LocalMotion.current
    remember(glide) { glide.apply { start(chosen) } }
    LaunchedEffect(glide, chosen) { glide.go(chosen, motion) }
    Row(
        modifier
            .fillMaxWidth()
            .background(c.fillQuiet, CircleShape)
            .padding(SEGMENT_INSET)
            .selectableGroup()
            .height(IntrinsicSize.Min)
            .onSizeChanged { glide.parts = equalParts(it.width, parts.size) }
            .drawBehind {
                val (left, width) = glide.at() ?: return@drawBehind
                drawRoundRect(c.segmentOn, Offset(left, 0f), Size(width, size.height), CornerRadius(size.height / 2f))
            },
    ) {
        parts.forEachIndexed { i, part ->
            Row(
                Modifier
                    .weight(1f)
                    .fillMaxHeight()
                    .heightIn(min = SEGMENT_HEIGHT)
                    .clip(CircleShape)
                    // (The tile sliding there is the answer to a press: a press mark over it would only dull it.)
                    .selectable(selected = i == chosen, interactionSource = null, indication = SegmentRing, enabled = enabled, role = Role.RadioButton) { if (i != chosen) onPick(i) }
                    .testTag(part.tag)
                    .padding(padding),
                horizontalArrangement = Arrangement.spacedBy(SEGMENT_GAP, Alignment.CenterHorizontally),
                verticalAlignment = Alignment.CenterVertically,
            ) {
                part.icon?.let { (paths, ink) -> Box(Modifier.size(SEGMENT_ICON), contentAlignment = Alignment.Center) { Ico(paths, ink, 16.dp) } }
                // (Its ink is read while drawing: a glide lays nothing out again.)
                BasicText(part.label, style = style, maxLines = 1, overflow = TextOverflow.Ellipsis, color = { mix(c.mutedForeground, c.foreground, glide.ink(i)) })
            }
        }
    }
}

/** Each part's focus ring, along the shape it's clipped to. */
private val SegmentRing = ShapeRing(CircleShape)

/** The left and width of each of [n] parts a row of [width] px shares out by equal weights: whole pixels, what's left over to the first. */
internal fun equalParts(width: Int, n: Int): List<Offset> {
    if (n == 0) return emptyList()
    val each = (width.toFloat() / n).roundToInt()
    val over = width - each * n
    var left = 0
    return List(n) { i ->
        val w = each + if (i < abs(over)) over.sign else 0
        Offset(left.toFloat(), w.toFloat()).also { left += w }
    }
}

/**
 * The style and side margin with which each of [labels] fits a [part] of a row uncut, beside
 * [beside] of something else: the margins give way first, then all words get smaller together.
 */
@Composable
internal fun fitWords(labels: List<String>, style: TextStyle, part: Dp, beside: Dp = 0.dp): Pair<TextStyle, Dp> {
    val measurer = rememberTextMeasurer()
    val density = LocalDensity.current
    // (A pixel more: the text is laid out in whole ones.)
    val widest = { s: TextStyle -> labels.maxOf { measurer.measure(it, s, maxLines = 1, softWrap = false).size.width } + 1 }
    val room = { pad: Dp -> with(density) { (part - pad * 2 - beside).toPx() } }
    val full = widest(style)
    if (full <= room(SEGMENT_PAD)) return style to SEGMENT_PAD
    // Measured again after each step: Android enlarges small text more than large, so a size that's
    // half as big isn't half as wide.
    var size = 1f
    var words = style
    var width = full
    while (width > room(SEGMENT_TIGHT) && size > 0.5f) {
        size = (size * minOf(room(SEGMENT_TIGHT) / width, 0.98f)).coerceAtLeast(0.5f)
        words = style.copy(fontSize = style.fontSize * size)
        width = widest(words)
    }
    return words to SEGMENT_TIGHT
}
