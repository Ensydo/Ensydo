package com.ensydo.nativeapp.ui

import androidx.compose.runtime.CompositionLocalProvider
import androidx.compose.material3.LocalMinimumInteractiveComponentSize
import androidx.compose.foundation.background
import androidx.compose.foundation.layout.BoxWithConstraints
import androidx.compose.foundation.layout.PaddingValues
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.material3.ExperimentalMaterial3Api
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
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.TextStyle
import androidx.compose.ui.text.rememberTextMeasurer
import androidx.compose.ui.unit.Dp
import androidx.compose.ui.unit.dp

/** From this font size on, what shares a line with its name goes below it. */
internal const val LARGE_FONT = 1.3f

/** Letters so large that half as many tiles fit beside each other. */
@Composable
internal fun largestLetters() = LocalDensity.current.fontScale >= 1.5f

/**
 * A choice of a few (stock M3 segmented buttons, the web's `segmented`): `tag-<option>` each. The
 * parts not chosen sit on the track's quiet fill, the chosen one on `segment-on`, so it stands out
 * in both themes (light's `segment-on` is the page's white). [name] is what TalkBack calls the
 * choice where nothing beside it says so (the web's `aria-label`).
 */
@OptIn(ExperimentalMaterial3Api::class)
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
    val c = LocalColors.current
    SegmentRow(options.map { label(it) }, Type.row, tag, icons = icon != null, name = name) { style, padding ->
        options.forEachIndexed { i, o ->
            SegmentedButton(
                selected = o == on,
                onClick = { if (o != on) onPick(o) },
                enabled = enabled,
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
    name: String? = null,
    content: @Composable SingleChoiceSegmentedButtonRowScope.(TextStyle, PaddingValues) -> Unit,
) {
    BoxWithConstraints(Modifier.fillMaxWidth()) {
        val (words, pad) = fitWords(labels, style, (maxWidth - SEGMENT_INSET * 2) / labels.size, if (icons) SEGMENT_ICON else 0.dp)
        Segments(Modifier.testTag(tag).semantics { if (name != null) contentDescription = name }) { content(words, PaddingValues(horizontal = pad, vertical = 8.dp)) }
    }
}

/**
 * A segmented control's track with its parts, as wide as there's room: every one of them, so the
 * track shows as much above and below the chosen part as beside it. (M3 keeps 48 dp free for each
 * 40 dp part, which left 7 dp there and 3 beside it, MGk4MvrT; with the track it's 46 dp high, and
 * Compose widens the touch to 48.)
 */
@OptIn(ExperimentalMaterial3Api::class)
@Composable
internal fun Segments(modifier: Modifier = Modifier, content: @Composable SingleChoiceSegmentedButtonRowScope.() -> Unit) {
    CompositionLocalProvider(LocalMinimumInteractiveComponentSize provides Dp.Unspecified) {
        SingleChoiceSegmentedButtonRow(
            modifier.fillMaxWidth().background(LocalColors.current.fillQuiet, CircleShape).padding(SEGMENT_INSET),
            content = content,
        )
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

/** The segments' colours: the chosen part on `segment-on`, the rest see-through to the track ([Segments]); no outlines. */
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
        // Disabled (while an import runs): the same parts, no outlines.
        disabledActiveContainerColor = c.segmentOn,
        disabledActiveContentColor = c.mutedForeground,
        disabledActiveBorderColor = Color.Transparent,
        disabledInactiveContainerColor = Color.Transparent,
        disabledInactiveContentColor = c.mutedForeground,
        disabledInactiveBorderColor = Color.Transparent,
    )
}
