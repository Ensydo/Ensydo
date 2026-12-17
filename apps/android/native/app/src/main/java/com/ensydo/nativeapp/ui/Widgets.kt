package com.ensydo.nativeapp.ui

import androidx.compose.foundation.Canvas
import androidx.compose.foundation.Image
import androidx.compose.foundation.background
import androidx.compose.foundation.clickable
import androidx.compose.foundation.interaction.MutableInteractionSource
import androidx.compose.foundation.interaction.collectIsPressedAsState
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.BoxScope
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.text.BasicText
import androidx.compose.runtime.Composable
import androidx.compose.runtime.Immutable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.remember
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.geometry.CornerRadius
import androidx.compose.ui.geometry.Offset
import androidx.compose.ui.geometry.Size
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.ColorFilter
import androidx.compose.ui.graphics.Path
import androidx.compose.ui.graphics.PathMeasure
import androidx.compose.ui.graphics.Shape
import androidx.compose.ui.graphics.SolidColor
import androidx.compose.ui.graphics.StrokeCap
import androidx.compose.ui.graphics.StrokeJoin
import androidx.compose.ui.graphics.drawscope.Stroke
import androidx.compose.ui.graphics.vector.ImageVector
import androidx.compose.ui.graphics.vector.PathParser
import androidx.compose.ui.graphics.vector.rememberVectorPainter
import androidx.compose.ui.platform.LocalDensity
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.text.TextStyle
import androidx.compose.ui.text.style.TextAlign
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.Dp
import androidx.compose.ui.unit.dp
import com.ensydo.nativeapp.ui.lucide.Inbox
import com.ensydo.nativeapp.ui.lucide.List
import org.json.JSONObject

/** A lucide icon as an ImageVector: stroke 2 (or [stroke]), round caps and joins, 24 viewport. */
fun lucide(paths: List<String>, stroke: Float = 2f, fillAlpha: Float = 0f): ImageVector {
    val b = ImageVector.Builder(
        defaultWidth = 24.dp,
        defaultHeight = 24.dp,
        viewportWidth = 24f,
        viewportHeight = 24f,
    )
    for (d in paths) {
        b.addPath(
            pathData = PathParser().parsePathString(d).toNodes(),
            fill = if (fillAlpha > 0f) SolidColor(Color.Black.copy(alpha = fillAlpha)) else null,
            stroke = SolidColor(Color.Black),
            strokeLineWidth = stroke,
            strokeLineCap = StrokeCap.Round,
            strokeLineJoin = StrokeJoin.Round,
        )
    }
    return b.build()
}

/** Draws a lucide icon in [color]. */
@Composable
fun Ico(paths: List<String>, color: Color, size: Dp = 20.dp, stroke: Float = 2f, modifier: Modifier = Modifier, fillAlpha: Float = 0f) {
    val vector = remember(paths, stroke, fillAlpha) { lucide(paths, stroke, fillAlpha) }
    Image(
        painter = rememberVectorPainter(vector),
        contentDescription = null,
        modifier = modifier.size(size),
        colorFilter = ColorFilter.tint(color),
    )
}

/** One-style text, ellipsized. */
@Composable
fun Txt(
    text: String,
    style: TextStyle,
    color: Color,
    modifier: Modifier = Modifier,
    maxLines: Int = 1,
    align: TextAlign = TextAlign.Unspecified,
) {
    BasicText(
        text = text,
        modifier = modifier,
        style = style.copy(color = color, textAlign = align),
        overflow = TextOverflow.Ellipsis,
        maxLines = maxLines,
    )
}

/** A tap without a ripple (the web app has none; pressed states are fills). */
fun Modifier.tap(enabled: Boolean = true, role: Role? = Role.Button, onClick: () -> Unit): Modifier =
    this.clickable(interactionSource = null, indication = null, enabled = enabled, role = role, onClick = onClick)

/** A box that fills with [pressed] while a finger is on it. */
@Composable
fun PressBox(
    onClick: () -> Unit,
    modifier: Modifier = Modifier,
    shape: Shape,
    fill: Color = Color.Transparent,
    pressed: Color = LocalColors.current.accent,
    contentAlignment: Alignment = Alignment.Center,
    enabled: Boolean = true,
    content: @Composable BoxScope.() -> Unit,
) {
    val source = remember { MutableInteractionSource() }
    val down by source.collectIsPressedAsState()
    Box(
        modifier
            .clip(shape)
            .background(if (down) pressed else fill)
            .clickable(interactionSource = source, indication = null, enabled = enabled, role = Role.Button, onClick = onClick),
        contentAlignment = contentAlignment,
        content = content,
    )
}

/**
 * The task checkbox (TaskCheckbox.svelte): a rounded square with 32 % corners and a 1.5 dp inset
 * ring in foreground/30 (or the priority's colour); checked, a muted fill with the tick in the page
 * colour. [tick] draws the tick along its path (0..1); [filled] shows the checked look; [round] a
 * routine's round one (`rounded-full`).
 */
@Composable
fun TaskBox(
    filled: Boolean,
    priority: Int,
    modifier: Modifier = Modifier,
    size: Dp = 19.dp,
    tick: Float = if (filled) 1f else 0f,
    round: Boolean = false,
) {
    val c = LocalColors.current
    val ring = c.priority(priority) ?: c.foreground.copy(alpha = 0.30f)
    Canvas(modifier.size(size)) {
        val s = this.size.minDimension
        val r = if (round) s / 2f else s * 0.32f
        if (filled) {
            drawRoundRect(color = c.mutedForeground.copy(alpha = 0.55f), cornerRadius = CornerRadius(r))
            if (tick > 0f) {
                val k = 14.dp.toPx() / 24f
                val o = (s - 14.dp.toPx()) / 2f
                val full = Path().apply {
                    moveTo(o + 4 * k, o + 12 * k)
                    lineTo(o + 9 * k, o + 17 * k)
                    lineTo(o + 20 * k, o + 6 * k)
                }
                val drawn = if (tick >= 1f) {
                    full
                } else {
                    val pm = PathMeasure()
                    pm.setPath(full, false)
                    Path().also { pm.getSegment(0f, pm.length * tick, it, true) }
                }
                drawPath(
                    drawn,
                    color = c.background,
                    style = Stroke(width = 1.75.dp.toPx(), cap = StrokeCap.Round, join = StrokeJoin.Round),
                )
            }
        } else {
            val w = 1.5.dp.toPx()
            drawRoundRect(
                color = ring,
                topLeft = Offset(w / 2, w / 2),
                size = Size(s - w, s - w),
                cornerRadius = CornerRadius(r - w / 2),
                style = Stroke(width = w),
            )
        }
    }
}

/** A list's icon: Lucide path data, or an emoji. */
@Immutable
sealed interface ListGlyph {
    data class Lucide(val paths: List<String>) : ListGlyph
    data class Emoji(val emoji: String) : ListGlyph
}

/**
 * The glyph of the core's list icon (`browse.rs` `ListIcon`: `{kind: lucide, name}` or
 * `{kind: emoji, emoji}`): an emoji, or the Lucide icon by name; one the app doesn't carry
 * ([ListIcons]) shows as `list`. Parse it off the main thread.
 */
fun listGlyph(icon: JSONObject): ListGlyph {
    if (icon.optString("kind") == "emoji") return ListGlyph.Emoji(icon.optString("emoji"))
    return when (val name = icon.optString("name")) {
        "inbox" -> ListGlyph.Lucide(LucidePaths.Inbox)
        else -> ListGlyph.Lucide(ListIcons.byName[name] ?: LucidePaths.List)
    }
}

/**
 * A list's mark (ListIcon.svelte): its icon in its colour (the Inbox's in the info colour, a list
 * with none in the foreground), or its emoji. [mono] overrides the colour.
 */
@Composable
fun ListMark(inbox: Boolean, color: String?, glyph: ListGlyph? = null, size: Dp = 20.dp, mono: Color? = null) {
    val c = LocalColors.current
    val tint = mono ?: when {
        inbox -> c.info
        color == null -> c.foreground
        else -> c.tint(color)
    }
    GlyphMark(glyph ?: ListGlyph.Lucide(if (inbox) LucidePaths.Inbox else LucidePaths.List), tint, size)
}

/** Draws a [ListGlyph] in [size]: the icon in [tint], or the emoji at the size's text size. */
@Composable
fun GlyphMark(glyph: ListGlyph, tint: Color, size: Dp = 20.dp, modifier: Modifier = Modifier) {
    when (glyph) {
        is ListGlyph.Lucide -> Ico(glyph.paths, tint, size, modifier = modifier)
        is ListGlyph.Emoji -> Box(modifier.size(size), contentAlignment = Alignment.Center) {
            val sp = with(LocalDensity.current) { (size * 0.875f).toSp() }
            BasicText(glyph.emoji, style = TextStyle(fontSize = sp, lineHeight = sp, textAlign = TextAlign.Center))
        }
    }
}

/** The 40×4 grip on sheets and cards. */
@Composable
fun Grip(modifier: Modifier = Modifier, width: Dp = 40.dp, color: Color = LocalColors.current.grip) {
    Canvas(modifier.size(width, 4.dp)) {
        drawRoundRect(color = color, cornerRadius = CornerRadius(this.size.height / 2))
    }
}
