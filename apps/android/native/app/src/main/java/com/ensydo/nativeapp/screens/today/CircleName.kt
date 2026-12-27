package com.ensydo.nativeapp.screens.today

import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.text.BasicText
import androidx.compose.foundation.text.InlineTextContent
import androidx.compose.foundation.text.appendInlineContent
import androidx.compose.runtime.Composable
import androidx.compose.runtime.remember
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.LocalDensity
import androidx.compose.ui.text.AnnotatedString
import androidx.compose.ui.text.Placeholder
import androidx.compose.ui.text.PlaceholderVerticalAlign
import androidx.compose.ui.text.TextLayoutResult
import androidx.compose.ui.text.TextMeasurer
import androidx.compose.ui.text.TextStyle
import androidx.compose.ui.text.buildAnnotatedString
import androidx.compose.ui.text.rememberTextMeasurer
import androidx.compose.ui.text.style.Hyphens
import androidx.compose.ui.text.style.TextAlign
import androidx.compose.ui.unit.Constraints
import androidx.compose.ui.unit.Density
import androidx.compose.ui.unit.Dp
import androidx.compose.ui.unit.dp
import com.ensydo.nativeapp.ui.Ico
import com.ensydo.nativeapp.ui.LocalColors
import com.ensydo.nativeapp.ui.LucidePaths
import com.ensydo.nativeapp.ui.Type
import com.ensydo.nativeapp.ui.lucide.ChevronRight
import kotlin.math.ceil

/** A name's least tap area, the room above its words, and the room to see below them. */
internal val NAME = 48.dp
private val OVER = 4.dp
private val UNDER = 14.dp

private const val LINES = 2
private val CHEVRON = 12.dp
private const val MARK = "chevron"

/** Sticks the chevron to the last word (U+2060, no width). */
private const val JOINER = '\u2060'

/** The names under the circles, all [height] high: as the one with the most lines needs, and at least a finger's. [spare]: how much of that is empty below. */
internal class NameRoom(val height: Dp, val spare: Dp)

/** The room [names] (with their chevron) take in circles [width] wide: known before one scrolls in, so the row keeps its height. */
@Composable
internal fun rememberNameRoom(names: List<String>, width: Dp): NameRoom {
    val shaper = rememberNameShaper()
    return remember(shaper, names, width) {
        val words = names.maxOfOrNull { shaper.shape(it, true, width).height } ?: 0.dp
        val seen = OVER + words + UNDER
        val height = maxOf(NAME, seen)
        NameRoom(height, height - seen)
    }
}

/** How wide the longest word of [names] is, with the chevron after it; one over [most] doesn't count, it's hyphenated anyway. */
@Composable
internal fun rememberWidestWord(names: List<String>, most: Dp): Dp {
    val shaper = rememberNameShaper()
    return remember(shaper, names, most) { names.map { shaper.widestWord(it) }.filter { it <= most }.maxOrNull() ?: 0.dp }
}

/** What's under a circle: its name on up to two lines, and when that [opens] the details, the chevron that says so after its last word. */
@Composable
internal fun CircleName(name: String, width: Dp, height: Dp, modifier: Modifier = Modifier, quiet: Boolean = false, opens: Boolean = false) {
    val c = LocalColors.current
    val shaper = rememberNameShaper()
    val shape = remember(shaper, name, opens, width) { shaper.shape(name, opens, width) }
    // (Padded inside its tap, so the finger has all of it.)
    Box(modifier.fillMaxWidth().height(height).padding(top = OVER), contentAlignment = Alignment.TopCenter) {
        BasicText(
            shape.text,
            Modifier.fillMaxWidth(),
            shape.style.copy(color = if (quiet) c.mutedForeground else c.foreground),
            maxLines = LINES,
            inlineContent = mapOf(MARK to InlineTextContent(shaper.chevron) { Ico(LucidePaths.ChevronRight, c.mutedForeground, CHEVRON) }),
        )
    }
}

internal class ShapedName(val text: AnnotatedString, val style: TextStyle, val height: Dp, val lines: Int)

@Composable
internal fun rememberNameShaper(): NameShaper {
    val measurer = rememberTextMeasurer()
    val density = LocalDensity.current
    return remember(measurer, density) { NameShaper(measurer, density) }
}

/** Lays a name out on up to [LINES] lines. Text's own ellipsis would take the chevron with it, so a longer name is cut here. */
internal class NameShaper(private val measurer: TextMeasurer, private val density: Density) {
    val chevron = with(density) { Placeholder(CHEVRON.toSp(), CHEVRON.toSp(), PlaceholderVerticalAlign.TextCenter) }

    fun shape(name: String, opens: Boolean, width: Dp): ShapedName {
        val px = with(density) { width.roundToPx() }
        val plain = Type.xs.copy(textAlign = TextAlign.Center)
        val whole = text(name, opens)
        // A word too long for a line is hyphenated; the others go to the next line whole.
        val style = if (lay(whole, plain, px).multiParagraph.intrinsics.minIntrinsicWidth > px) plain.copy(hyphens = Hyphens.Auto) else plain
        val laid = lay(whole, style, px)
        if (laid.lineCount <= LINES) return shaped(whole, style, laid)
        var fits = 0
        var over = name.length
        while (over - fits > 1) {
            val mid = (fits + over) / 2
            if (lay(text(cut(name, mid), opens), style, px).lineCount <= LINES) fits = mid else over = mid
        }
        val short = text(cut(name, fits), opens)
        return shaped(short, style, lay(short, style, px))
    }

    /** The widest of [name]'s words, the chevron's room counted in. */
    fun widestWord(name: String): Dp = with(density) { ceil(lay(text(name, true), Type.xs, Constraints.Infinity).multiParagraph.intrinsics.minIntrinsicWidth).toDp() }

    private fun shaped(text: AnnotatedString, style: TextStyle, laid: TextLayoutResult) =
        ShapedName(text, style, with(density) { laid.size.height.toDp() }, laid.lineCount)

    private fun lay(text: AnnotatedString, style: TextStyle, width: Int) = measurer.measure(
        text, style, constraints = Constraints(maxWidth = width), density = density,
        placeholders = text.getStringAnnotations(INLINE, 0, text.length).map { AnnotatedString.Range(chevron, it.start, it.end) },
    )

    /** The first [n] letters (never half an emoji's pair) and an ellipsis. */
    private fun cut(name: String, n: Int): String = name.take(if (n > 0 && name[n - 1].isHighSurrogate()) n - 1 else n).trimEnd() + "…"

    private fun text(name: String, opens: Boolean) = buildAnnotatedString {
        append(name)
        if (opens) {
            append(JOINER)
            appendInlineContent(MARK)
        }
    }
}

/** What [appendInlineContent] tags its place with. */
private const val INLINE = "androidx.compose.foundation.text.inlineContent"
