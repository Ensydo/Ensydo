package com.ensydo.nativeapp.ui

import androidx.compose.foundation.background
import androidx.compose.foundation.layout.BoxWithConstraints
import androidx.compose.foundation.layout.PaddingValues
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.material3.ExperimentalMaterial3Api
import androidx.compose.material3.MultiChoiceSegmentedButtonRow
import androidx.compose.material3.SegmentedButton
import androidx.compose.material3.SegmentedButtonColors
import androidx.compose.material3.SegmentedButtonDefaults
import androidx.compose.material3.SingleChoiceSegmentedButtonRow
import androidx.compose.material3.SingleChoiceSegmentedButtonRowScope
import androidx.compose.runtime.Composable
import androidx.compose.ui.Modifier
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.platform.LocalDensity
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.text.TextStyle
import androidx.compose.ui.text.rememberTextMeasurer
import androidx.compose.ui.unit.Dp
import androidx.compose.ui.unit.dp

/** From this font size on, what shares a line with its name goes below it. */
internal const val LARGE_FONT = 1.3f

/**
 * A choice of a few (stock M3 segmented buttons, the web's `segmented`): `tag-<option>` each. The
 * parts not chosen sit on the track's quiet fill, the chosen one on `segment-on`, so it stands out
 * in both themes (light's `segment-on` is the page's white).
 */
@OptIn(ExperimentalMaterial3Api::class)
@Composable
internal fun Choice(
    options: List<String>,
    on: String,
    tag: String,
    label: @Composable (String) -> String,
    icon: @Composable ((String) -> Pair<List<String>, Color>)? = null,
    onPick: (String) -> Unit,
) {
    val c = LocalColors.current
    SegmentRow(options.map { label(it) }, Type.row, tag, icons = icon != null) { style, padding ->
        options.forEachIndexed { i, o ->
            SegmentedButton(
                selected = o == on,
                onClick = { if (o != on) onPick(o) },
                shape = CircleShape,
                modifier = Modifier.testTag("$tag-$o"),
                icon = {
                    icon?.invoke(o)?.let { (paths, ink) -> Ico(paths, ink, 16.dp) }
                },
                colors = segmentColors(),
                contentPadding = padding,
            ) { Txt(label(o), style, if (o == on) c.foreground else c.mutedForeground) }
        }
    }
}

/** Several of a few, each on or off (stock M3's multi-choice segments), looking as a [Choice]: `tag-<option>` each. */
@OptIn(ExperimentalMaterial3Api::class)
@Composable
internal fun Choices(options: List<String>, on: Collection<String>, tag: String, label: @Composable (String) -> String, onToggle: (String) -> Unit) {
    val c = LocalColors.current
    val labels = options.map { label(it) }
    BoxWithConstraints(Modifier.fillMaxWidth()) {
        val (words, pad) = fitWords(labels, Type.row, (maxWidth - SEGMENT_INSET * 2) / options.size)
        MultiChoiceSegmentedButtonRow(Modifier.fillMaxWidth().segmentTrack().testTag(tag)) {
            options.forEachIndexed { i, o ->
                SegmentedButton(
                    checked = o in on,
                    onCheckedChange = { onToggle(o) },
                    shape = CircleShape,
                    modifier = Modifier.testTag("$tag-$o"),
                    icon = {},
                    colors = segmentColors(),
                    contentPadding = PaddingValues(horizontal = pad, vertical = 8.dp),
                ) { Txt(labels[i], words, if (o in on) c.foreground else c.mutedForeground) }
            }
        }
    }
}

/** A segment's side margin, and the least it gives way to where a word needs the room. */
private val SEGMENT_PAD = 12.dp
private val SEGMENT_TIGHT = 6.dp

/** The track showing round the chosen part: no outline needed to see it. */
private val SEGMENT_INSET = 3.dp

/** What an icon takes before a segment's words (M3's: 18 dp and 8 between). */
private val SEGMENT_ICON = 26.dp

/**
 * The row of a segmented control, whose words are never cut: where one of [labels] is wider than
 * its part (large text, a long language), the margins give way first, then all words get smaller
 * together. [content] gets the style and the margins to use.
 */
@OptIn(ExperimentalMaterial3Api::class)
@Composable
internal fun SegmentRow(
    labels: List<String>,
    style: TextStyle,
    tag: String,
    icons: Boolean = false,
    content: @Composable SingleChoiceSegmentedButtonRowScope.(TextStyle, PaddingValues) -> Unit,
) {
    BoxWithConstraints(Modifier.fillMaxWidth()) {
        val (words, pad) = fitWords(labels, style, (maxWidth - SEGMENT_INSET * 2) / labels.size, if (icons) SEGMENT_ICON else 0.dp)
        SingleChoiceSegmentedButtonRow(
            Modifier.fillMaxWidth().segmentTrack().testTag(tag),
        ) {
            content(words, PaddingValues(horizontal = pad, vertical = 8.dp))
        }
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

/** The quiet track a segmented control's parts lie on, for every one of them (after its margins). */
@Composable
internal fun Modifier.segmentTrack(): Modifier = background(LocalColors.current.fillQuiet, CircleShape).padding(SEGMENT_INSET)

/** The segments' colours: the chosen part on `segment-on`, the rest see-through to the [segmentTrack]; no outlines. */
@Composable
internal fun segmentColors(): SegmentedButtonColors {
    val c = LocalColors.current
    return SegmentedButtonDefaults.colors(
        activeContainerColor = c.segmentOn,
        activeContentColor = c.foreground,
        activeBorderColor = Color.Transparent,
        inactiveContainerColor = Color.Transparent,
        inactiveContentColor = c.mutedForeground,
        inactiveBorderColor = Color.Transparent,
    )
}
