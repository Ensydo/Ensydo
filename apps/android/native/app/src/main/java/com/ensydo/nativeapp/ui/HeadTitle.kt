package com.ensydo.nativeapp.ui

import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.wrapContentHeight
import androidx.compose.foundation.text.BasicText
import androidx.compose.foundation.text.TextAutoSize
import androidx.compose.foundation.text.modifiers.TextAutoSizeLayoutScope
import androidx.compose.runtime.Composable
import androidx.compose.runtime.Immutable
import androidx.compose.runtime.MutableFloatState
import androidx.compose.runtime.mutableFloatStateOf
import androidx.compose.runtime.remember
import androidx.compose.ui.Modifier
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.TransformOrigin
import androidx.compose.ui.layout.Layout
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.res.stringResource
import androidx.compose.ui.text.AnnotatedString
import androidx.compose.ui.text.TextStyle
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.Constraints
import androidx.compose.ui.unit.Dp
import androidx.compose.ui.unit.TextUnit
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.em
import androidx.compose.ui.unit.sp
import androidx.compose.ui.util.lerp
import com.ensydo.nativeapp.R
import com.ensydo.nativeapp.ui.lucide.Link2
import com.ensydo.nativeapp.ui.tokens.TextSizes

/*
 * A page's title row (8bD84R6A): its icon, its name and the link mark. Every page header has this one:
 * the header that stays, the one that turns into the island, the plain one and its pill. The icon and
 * the gaps are the same on every page, whatever the name is and however large titles are set.
 */

/** The icon. */
internal val MARK = 30.dp
internal val MARK_GAP = 10.dp

/** The link mark and the room before it. */
private val LINK = 20.dp
private val LINK_GAP = 6.dp

/** The smallest a name gets before it's cut, at every font size. */
internal val LEAST_TITLE = 18.sp

/** The icon in the island and the pill, and the name there. */
private val ISLAND_MARK = 20.dp
private val ISLAND_TITLE = TextSizes.textXl

/** A title going over into the island: [at] says how far, 0 to 1, read while it's placed; it has [narrower] less room there. */
@Immutable
internal class IntoIsland(val narrower: Dp, val at: () -> Float)

/**
 * The row, centred on its height. The name is one line: as large as [style] where that fits, else as
 * large as fits, down to [LEAST_TITLE], and only then "…". [name]: on the name's words.
 */
@Composable
internal fun HeadTitle(head: PageHead, style: TextStyle, ink: Color, modifier: Modifier = Modifier, name: Modifier = Modifier, island: IntoIsland? = null) {
    val full = style.fontSize
    // The size the name got.
    val letters = remember { mutableFloatStateOf(full.value) }
    Layout(
        {
            HeadMark(head, MARK)
            BasicText(
                head.title,
                // (A tap on it has the buttons' height, however small its letters are.)
                name.heightIn(min = BAR).wrapContentHeight(),
                // (Its line as high as its letters are, not as the largest would be; a hair less, or 36.000001 is a pixel more.)
                style = style.copy(color = ink, lineHeight = (style.lineHeight.value / full.value - 0.0001f).em),
                overflow = TextOverflow.Ellipsis,
                maxLines = 1,
                autoSize = remember(full) { FullOrFitted(if (full < LEAST_TITLE) full else LEAST_TITLE, full, letters) },
            )
            // @feature:share.view-link
            if (head.linkMark != null) Ico(LucidePaths.Link2, head.linkMark, LINK, modifier = Modifier.testTag("list-link-mark"), description = stringResource(R.string.sharelink_mark))
        },
        modifier,
    ) { parts, k ->
        val own = Constraints()
        val mark = parts[0].measure(own)
        val link = parts.getOrNull(2)?.measure(own)
        val before = mark.width + MARK_GAP.roundToPx()
        val after = if (link == null) 0 else LINK_GAP.roundToPx() + link.width
        val words = parts[1].measure(Constraints(maxWidth = if (k.hasBoundedWidth) (k.maxWidth - before - after).coerceAtLeast(0) else Constraints.Infinity))
        val width = (before + words.width + after).coerceIn(k.minWidth, k.maxWidth)
        val height = maxOf(mark.height, words.height, link?.height ?: 0).coerceIn(k.minHeight, k.maxHeight)
        layout(width, height) {
            fun mid(h: Int) = (height - h) / 2
            if (island == null) {
                mark.placeRelative(0, mid(mark.height))
                words.placeRelative(before, mid(words.height))
                link?.placeRelative(before + words.width + LINK_GAP.roundToPx(), mid(link.height))
                return@layout
            }
            val small = ISLAND_MARK / MARK
            // As large there as the island's titles are, or as fits beside its buttons.
            val room = k.maxWidth - island.narrower.toPx() - before * small - after
            fun scale() = lerp(1f, minOf(ISLAND_TITLE.toPx() / letters.floatValue.sp.toPx(), (room / words.width.coerceAtLeast(1)).coerceAtLeast(0f)), island.at())
            val middle = TransformOrigin(0f, 0.5f)
            mark.placeWithLayer(0, mid(mark.height)) {
                transformOrigin = middle
                scaleX = lerp(1f, small, island.at())
                scaleY = scaleX
            }
            words.placeWithLayer(0, mid(words.height)) {
                transformOrigin = middle
                translationX = before * lerp(1f, small, island.at())
                scaleX = scale()
                scaleY = scaleX
            }
            link?.placeWithLayer(0, mid(link.height)) {
                translationX = before * lerp(1f, small, island.at()) + words.width * scale() + LINK_GAP.toPx()
            }
        }
    }
}

/** A line's letters at [full] size where they fit, else as large as fits, down to [least]; [got]: which size that was. (Steps alone end just below [full].) */
private data class FullOrFitted(val least: TextUnit, val full: TextUnit, val got: MutableFloatState) : TextAutoSize {
    private val steps = TextAutoSize.StepBased(minFontSize = least, maxFontSize = full, stepSize = 0.5.sp)

    override fun TextAutoSizeLayoutScope.getFontSize(constraints: Constraints, text: AnnotatedString): TextUnit {
        // (By its width alone: the header's height is less than a line's spacing.)
        val cut = performLayout(constraints, text, full).isLineEllipsized(0)
        return (if (cut) with(steps) { getFontSize(constraints, text) } else full).also { got.floatValue = it.value }
    }
}
