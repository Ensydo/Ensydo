package com.ensydo.nativeapp.ui

import androidx.compose.foundation.layout.BoxWithConstraints
import androidx.compose.foundation.layout.PaddingValues
import androidx.compose.foundation.layout.fillMaxWidth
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
                shape = SegmentedButtonDefaults.itemShape(i, options.size),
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
    val measurer = rememberTextMeasurer()
    val density = LocalDensity.current
    BoxWithConstraints(Modifier.fillMaxWidth()) {
        val part = constraints.maxWidth.toFloat() / labels.size
        // (A pixel more: the text is laid out in whole ones.)
        val widest = labels.maxOf { measurer.measure(it, style, maxLines = 1, softWrap = false).size.width } + 1
        val room = { pad: Dp -> part - with(density) { (pad * 2 + if (icons) SEGMENT_ICON else 0.dp).toPx() } }
        val pad = if (widest <= room(SEGMENT_PAD)) SEGMENT_PAD else SEGMENT_TIGHT
        val fits = (room(pad) / widest).coerceIn(0.5f, 1f)
        val words = if (fits < 1f) style.copy(fontSize = style.fontSize * fits) else style
        SingleChoiceSegmentedButtonRow(Modifier.fillMaxWidth().testTag(tag)) { content(words, PaddingValues(horizontal = pad, vertical = 8.dp)) }
    }
}

/** The segments' colours, for every segmented control: the chosen part on `segment-on`, the rest on the quiet track. */
@Composable
internal fun segmentColors(): SegmentedButtonColors {
    val c = LocalColors.current
    return SegmentedButtonDefaults.colors(
        activeContainerColor = c.segmentOn,
        activeContentColor = c.foreground,
        activeBorderColor = c.border,
        inactiveContainerColor = c.fillQuiet,
        inactiveContentColor = c.mutedForeground,
        inactiveBorderColor = c.border,
    )
}
