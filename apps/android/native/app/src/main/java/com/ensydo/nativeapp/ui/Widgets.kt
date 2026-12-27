package com.ensydo.nativeapp.ui

import android.text.format.DateFormat
import androidx.compose.foundation.Canvas
import androidx.compose.foundation.Image
import androidx.compose.foundation.background
import androidx.compose.foundation.clickable
import androidx.compose.foundation.combinedClickable
import androidx.compose.foundation.focusable
import androidx.compose.foundation.indication
import androidx.compose.foundation.interaction.MutableInteractionSource
import androidx.compose.foundation.interaction.collectIsPressedAsState
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.BoxScope
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.ExperimentalLayoutApi
import androidx.compose.foundation.layout.FlowRow
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.RowScope
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.selection.toggleable
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.text.BasicText
import androidx.compose.foundation.verticalScroll
import androidx.compose.material3.Text
import androidx.compose.material3.minimumInteractiveComponentSize
import androidx.compose.material3.ripple
import androidx.compose.runtime.Composable
import androidx.compose.runtime.Immutable
import androidx.compose.runtime.derivedStateOf
import androidx.compose.runtime.getValue
import androidx.compose.runtime.remember
import androidx.compose.runtime.staticCompositionLocalOf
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
import androidx.compose.ui.graphics.graphicsLayer
import androidx.compose.ui.graphics.vector.ImageVector
import androidx.compose.ui.graphics.vector.PathParser
import androidx.compose.ui.graphics.vector.rememberVectorPainter
import androidx.compose.ui.input.key.Key
import androidx.compose.ui.input.key.KeyEventType
import androidx.compose.ui.input.key.key
import androidx.compose.ui.input.key.onPreviewKeyEvent
import androidx.compose.ui.input.key.type
import androidx.compose.ui.platform.LocalDensity
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.res.stringResource
import androidx.compose.ui.semantics.LiveRegionMode
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.semantics.collapse
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.expand
import androidx.compose.ui.semantics.liveRegion
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.TextStyle
import androidx.compose.ui.text.style.TextAlign
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.Dp
import androidx.compose.ui.unit.dp
import com.ensydo.nativeapp.R
import com.ensydo.nativeapp.ui.lucide.Inbox
import com.ensydo.nativeapp.ui.lucide.List
import com.ensydo.nativeapp.ui.tokens.Radii
import java.time.format.DateTimeFormatter
import java.util.Locale
import java.util.concurrent.ConcurrentHashMap
import kotlin.math.ceil
import org.json.JSONObject

// A number of path data, and the commands with the numbers after them.
private val PathNumber = Regex("[+-]?(?:\\d+\\.?\\d*|\\.\\d+)(?:[eE][+-]?\\d+)?")
private val ArcCommand = Regex("([Aa])([^A-Za-z]*(?:[eE][+-]?\\d[^A-Za-z]*)*)")

/**
 * [d] with every arc's numbers apart. SVG lets an arc's two flags stand against the next number
 * (`a2 2 0 0022 17` is `0 0 22`), as many of Lucide's paths do; Compose's PathParser reads `0022`
 * as one number, and the icon came out broken (a book as a box).
 */
internal fun spacedArcs(d: String): String {
    if ('a' !in d && 'A' !in d) return d
    return ArcCommand.replace(d) { m ->
        val args = m.groupValues[2]
        val out = StringBuilder(m.groupValues[1])
        var at = 0
        var n = 0
        while (true) {
            while (at < args.length && (args[at].isWhitespace() || args[at] == ',')) at++
            if (at >= args.length) break
            // The 4th and 5th of an arc's seven are its flags: one digit each.
            val number = if (n % 7 == 3 || n % 7 == 4) args.substring(at, at + 1) else PathNumber.matchAt(args, at)?.value ?: return@replace m.value
            if (n > 0) out.append(' ')
            out.append(number)
            at += number.length
            n++
        }
        out.toString()
    }
}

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
            pathData = PathParser().parsePathString(spacedArcs(d)).toNodes(),
            fill = if (fillAlpha > 0f) SolidColor(Color.Black.copy(alpha = fillAlpha)) else null,
            stroke = SolidColor(Color.Black),
            strokeLineWidth = stroke,
            strokeLineCap = StrokeCap.Round,
            strokeLineJoin = StrokeJoin.Round,
        )
    }
    return b.build()
}

/** Draws a lucide icon in [color]; [description] is what TalkBack says for it (none: it's decoration). */
@Composable
fun Ico(
    paths: List<String>,
    color: Color,
    size: Dp = 20.dp,
    stroke: Float = 2f,
    modifier: Modifier = Modifier,
    fillAlpha: Float = 0f,
    description: String? = null,
) {
    val vector = remember(paths, stroke, fillAlpha) { lucide(paths, stroke, fillAlpha) }
    Image(
        painter = rememberVectorPainter(vector),
        contentDescription = description,
        modifier = modifier.size(size),
        colorFilter = ColorFilter.tint(color),
    )
}

/**
 * One-style text, ellipsized. A limit of three lines or more is for an explanation at the normal text
 * size: with larger letters it grows as they do, so what fits there is never cut here (46nos1xj).
 */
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
        maxLines = linesAt(maxLines, LocalDensity.current.fontScale),
    )
}

/**
 * How a button's words align, which wrap only with larger letters: centred there. (At the normal
 * size the button centres them itself; centring them twice moves them by a part of a pixel.)
 */
@Composable
internal fun wrappedAlign() = if (LocalDensity.current.fontScale > 1f) TextAlign.Center else TextAlign.Unspecified

/** [Txt]'s limit at [fontScale]: larger letters fit fewer to a line, and break worse (one more). */
internal fun linesAt(maxLines: Int, fontScale: Float): Int =
    if (maxLines !in 3..100 || fontScale <= 1f) maxLines else ceil(maxLines * fontScale).toInt() + 1

/**
 * A text that appears by itself (an error, what an action ended with): TalkBack says it when it
 * comes, without being on it.
 */
internal fun Modifier.announced() = semantics { liveRegion = LiveRegionMode.Polite }

/**
 * A dialog's text: where large letters make it taller than the dialog, it scrolls (the dialog would
 * cut it off). A keyboard's Tab stops at it only then, for Page Down.
 */
@Composable
internal fun DialogText(text: String) {
    val scroll = rememberScrollState()
    val scrolls by remember { derivedStateOf { scroll.maxValue in 1..<Int.MAX_VALUE } }
    Text(text, Modifier.verticalScroll(scroll).focusable(enabled = scrolls))
}

/** [Txt]'s limit for a name or title of one line ([usual]): [lines] with larger letters, which would lose more of it. */
@Composable
internal fun atLarge(lines: Int = 3, usual: Int = 1) = if (LocalDensity.current.fontScale > 1f) lines else usual

/** A field with its button beside it; with much larger letters under it, or its placeholder would be cut. [field] gets its width. */
@Composable
internal fun FieldAndButton(modifier: Modifier = Modifier, field: @Composable (Modifier) -> Unit, button: @Composable () -> Unit) {
    if (LocalDensity.current.fontScale >= 1.5f) {
        Column(modifier, horizontalAlignment = Alignment.End, verticalArrangement = Arrangement.spacedBy(8.dp)) {
            field(Modifier.fillMaxWidth())
            button()
        }
    } else {
        Row(modifier, verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(8.dp)) {
            field(Modifier.weight(1f))
            button()
        }
    }
}

/** A short [text] and its [actions] at the line's end; with larger letters they go under it where they don't fit beside it. */
@OptIn(ExperimentalLayoutApi::class)
@Composable
internal fun WordsAndActions(text: String, modifier: Modifier = Modifier, actions: @Composable () -> Unit) {
    val ink = LocalColors.current.mutedForeground
    if (LocalDensity.current.fontScale > 1f) {
        FlowRow(modifier, horizontalArrangement = Arrangement.SpaceBetween, itemVerticalAlignment = Alignment.CenterVertically) {
            Txt(text, Type.body, ink, maxLines = atLarge())
            WordsRow { actions() }
        }
    } else {
        Row(modifier, verticalAlignment = Alignment.CenterVertically) {
            Txt(text, Type.body, ink, Modifier.weight(1f))
            actions()
        }
    }
}

/** A [name] and the [marks] after it (a badge, a warning); with larger letters they go under it where they don't fit beside it. */
@OptIn(ExperimentalLayoutApi::class)
@Composable
internal fun NameAndMarks(gap: Dp, name: @Composable (Modifier) -> Unit, marks: @Composable () -> Unit) {
    val between = Arrangement.spacedBy(gap)
    if (LocalDensity.current.fontScale > 1f) {
        FlowRow(horizontalArrangement = between, itemVerticalAlignment = Alignment.CenterVertically) {
            name(Modifier)
            marks()
        }
    } else {
        Row(verticalAlignment = Alignment.CenterVertically, horizontalArrangement = between) {
            name(Modifier.weight(1f, fill = false))
            marks()
        }
    }
}

/**
 * What a row says ([words]) and its button or value at the [end]: with larger letters the end goes
 * under the words where it would leave them no room ([gap]: between them there, as the row's own).
 */
@Composable
internal fun RowScope.WordsAndEnd(gap: Dp = 0.dp, words: @Composable () -> Unit, end: @Composable () -> Unit) {
    if (LocalDensity.current.fontScale > 1f) {
        TitleAndValue(Modifier.weight(1f), gap = gap, title = words, value = end)
    } else {
        Box(Modifier.weight(1f)) { words() }
        end()
    }
}

/** A line of words that wraps only with larger letters; at the usual size it stays one row. */
@Composable
internal fun WordsRow(modifier: Modifier = Modifier, content: @Composable () -> Unit) {
    if (LocalDensity.current.fontScale > 1f) {
        FlowRow(modifier, itemVerticalAlignment = Alignment.CenterVertically) { content() }
    } else {
        Row(modifier, verticalAlignment = Alignment.CenterVertically) { content() }
    }
}

private val dateFormats = ConcurrentHashMap<Pair<Locale, String>, DateTimeFormatter>()

/** The locale's date format for [skeleton] ("dMMM"), kept: making one is slow, and a calendar asks for it per day. */
internal fun dateFormat(locale: Locale, skeleton: String): DateTimeFormatter =
    dateFormats.getOrPut(locale to skeleton) { DateTimeFormatter.ofPattern(DateFormat.getBestDateTimePattern(locale, skeleton), locale) }

/**
 * Whether a press shows Android's ripple here, from the finger, instead of a fill: on Settings'
 * pages and their sheets ([SettingsFrame]), whose rows are actions of their own. Their buttons are
 * round, too. Everywhere else the app's own look is the web's, without a ripple.
 */
internal val LocalRipples = staticCompositionLocalOf { false }

/** [tap] for a whole row: with the ripple where the page has it ([LocalRipples]). */
@Composable
internal fun Modifier.rowTap(enabled: Boolean = true, role: Role? = Role.Button, label: String? = null, onClick: () -> Unit): Modifier {
    if (!LocalRipples.current) return tap(enabled, role, label, onClick)
    val source = remember { MutableInteractionSource() }
    return this.then(FocusHome)
        .indication(source, ripple(color = LocalColors.current.foreground))
        .clickable(interactionSource = source, indication = FocusRing, enabled = enabled, onClickLabel = label, role = role, onClick = onClick)
}

/** A tap without a ripple (as on the web; pressed states are fills), ringed while a keyboard has it in focus; TalkBack says [label] for what it does. */
fun Modifier.tap(enabled: Boolean = true, role: Role? = Role.Button, label: String? = null, onClick: () -> Unit): Modifier =
    this.then(FocusHome).clickable(interactionSource = null, indication = FocusRing, enabled = enabled, onClickLabel = label, role = role, onClick = onClick)

/** A box that fills with [pressed] while a finger is on it, or ripples in [ripples] where the page has that ([LocalRipples]). */
@Composable
fun PressBox(
    onClick: () -> Unit,
    modifier: Modifier = Modifier,
    shape: Shape,
    fill: Color = Color.Transparent,
    pressed: Color = LocalColors.current.accent,
    ripples: Color = LocalColors.current.foreground,
    contentAlignment: Alignment = Alignment.Center,
    enabled: Boolean = true,
    /** What holding it does, and its name for TalkBack. */
    onHold: (() -> Unit)? = null,
    holdLabel: String? = null,
    content: @Composable BoxScope.() -> Unit,
) {
    val source = remember { MutableInteractionSource() }
    val ring = remember(shape) { ShapeRing(shape) }
    val down by source.collectIsPressedAsState()
    val rippled = LocalRipples.current
    Box(
        modifier
            .clip(shape)
            .background(if (down && !rippled) pressed else fill)
            .then(if (rippled) Modifier.indication(source, ripple(color = ripples)) else Modifier)
            .then(
                if (onHold == null) {
                    Modifier.clickable(interactionSource = source, indication = ring, enabled = enabled, role = Role.Button, onClick = onClick)
                } else {
                    Modifier.combinedClickable(interactionSource = source, indication = ring, enabled = enabled, role = Role.Button, onLongClickLabel = holdLabel, onLongClick = onHold, onClick = onClick)
                },
            ),
        contentAlignment = contentAlignment,
        content = content,
    )
}

/**
 * A small round button within something that takes taps itself (a tile, a row), which would take
 * those just beside it: 48 dp to the finger, its circle ([look]) drawn [end] from the right edge.
 */
@Composable
fun SmallButton(label: String, onClick: () -> Unit, modifier: Modifier = Modifier, look: Dp = 32.dp, end: Dp = (48.dp - look) / 2, content: @Composable BoxScope.() -> Unit) {
    val source = remember { MutableInteractionSource() }
    val down by source.collectIsPressedAsState()
    Box(
        modifier
            .size(48.dp)
            .semantics { contentDescription = label }
            .clickable(interactionSource = source, indication = FocusRing, role = Role.Button, onClick = onClick),
        contentAlignment = Alignment.CenterEnd,
    ) {
        Box(Modifier.padding(end = end).size(look).background(if (down) LocalColors.current.accent else Color.Transparent, CircleShape), contentAlignment = Alignment.Center, content = content)
    }
}

/**
 * The task checkbox (TaskCheckbox.svelte): a rounded square with 32 % corners and a 1.5 dp inset
 * ring in foreground/30 (or the priority's colour); checked, a muted fill with the tick in the page
 * colour. [tick] draws the tick along its path (0..1); [filled] shows the checked look; [round] a
 * routine's round one (`rounded-full`). [fill] and [mark] are the checked box's and its tick's colours.
 */
@Composable
fun TaskBox(
    filled: Boolean,
    priority: Int,
    modifier: Modifier = Modifier,
    size: Dp = 19.dp,
    tick: Float = if (filled) 1f else 0f,
    round: Boolean = false,
    fill: Color = LocalColors.current.mutedForeground.copy(alpha = 0.55f),
    mark: Color = LocalColors.current.background,
) {
    val c = LocalColors.current
    val ring = c.priority(priority) ?: c.foreground.copy(alpha = 0.30f)
    Canvas(modifier.size(size)) {
        val s = this.size.minDimension
        val r = if (round) s / 2f else s * 0.32f
        if (filled) {
            drawRoundRect(color = fill, cornerRadius = CornerRadius(r))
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
                    color = mark,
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

/**
 * A tick box to pick something (people, "I understand"): a task's box ([TaskBox]), in the primary
 * colour when ticked. Without [onCheckedChange] it only shows the state and its row takes the tap.
 * Use this one, never M3's own square one.
 */
@Composable
internal fun Checkbox(checked: Boolean, onCheckedChange: ((Boolean) -> Unit)?, modifier: Modifier = Modifier, enabled: Boolean = true) {
    val c = LocalColors.current
    val touch = if (onCheckedChange == null) {
        modifier
    } else {
        Modifier
            .minimumInteractiveComponentSize()
            .then(modifier)
            .toggleable(checked, interactionSource = null, indication = ripple(bounded = false, radius = 20.dp), enabled = enabled, role = Role.Checkbox, onValueChange = onCheckedChange)
    }
    TaskBox(
        filled = checked,
        priority = 0,
        modifier = touch.padding(2.dp).graphicsLayer { alpha = if (enabled) 1f else 0.5f },
        size = 20.dp,
        fill = c.primary,
        mark = c.onPrimary,
    )
}

/** A list's icon: Lucide path data, a Lucide icon the app doesn't bundle (by name), or an emoji. */
@Immutable
sealed interface ListGlyph {
    data class Lucide(val paths: List<String>) : ListGlyph

    /** One of Lucide's other icons (`bot`): drawn from the whole set ([lucidePaths]), as the web's ListIcon loads it. */
    data class Named(val name: String) : ListGlyph
    data class Emoji(val emoji: String) : ListGlyph
}

/** The glyph of a Lucide icon by [name]: the bundled one ([ListIcons]), else [ListGlyph.Named]. */
fun lucideGlyph(name: String): ListGlyph = ListIcons.byName[name]?.let { ListGlyph.Lucide(it) } ?: ListGlyph.Named(name)

/**
 * A Lucide icon's paths by [name], from the whole set (the icon chooser's asset, read off the main
 * thread once): `list` until it's read, and for a name Lucide doesn't know (ListIcon.svelte's fallback).
 */
@Composable
fun lucidePaths(name: String): List<String> = ListIcons.byName[name] ?: lucideSet()?.paths(name) ?: LucidePaths.List

/**
 * The glyph of the core's list icon (`browse.rs` `ListIcon`: `{kind: lucide, name}` or
 * `{kind: emoji, emoji}`): an emoji, or the Lucide icon by name ([lucideGlyph]: one the app
 * doesn't bundle is drawn from the whole set). Parse it off the main thread.
 */
fun listGlyph(icon: JSONObject): ListGlyph {
    if (icon.optString("kind") == "emoji") return ListGlyph.Emoji(icon.optString("emoji"))
    return when (val name = icon.optString("name")) {
        "inbox" -> ListGlyph.Lucide(LucidePaths.Inbox)
        else -> lucideGlyph(name)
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

/** How far a list is (the web's ListPie): a thin ring that fills as a wedge from the top, clockwise. */
@Composable
fun ListPie(percent: Int, tint: Color, size: Dp = 14.dp) {
    val label = stringResource(R.string.list_progress, percent)
    Canvas(Modifier.size(size).testTag("list-progress").semantics { contentDescription = label }) {
        // The web's 14-unit drawing: the ring's radius 6.25 and width 1.25, the wedge's radius 3.75.
        val u = this.size.minDimension / 14f
        drawCircle(tint.copy(alpha = tint.alpha * 0.55f), radius = 6.25f * u, style = Stroke(1.25f * u))
        val r = 3.75f * u
        if (percent > 0) drawArc(tint, -90f, 3.6f * percent, useCenter = true, topLeft = Offset(center.x - r, center.y - r), size = Size(2 * r, 2 * r))
    }
}

/**
 * An area's mark (the web's AreaIcon): its icon on a square in its colour, the icon in the colour on
 * that fill; with no colour the square is the foreground at 80 % and the icon the page's colour.
 */
@Composable
fun AreaMark(color: String?, glyph: ListGlyph?, size: Dp = 20.dp, corner: Dp = Radii.radiusSm) {
    val c = LocalColors.current
    val tone = c.tone(color)
    Box(
        Modifier.size(size).background(tone?.fill ?: c.foreground.copy(alpha = 0.8f), RoundedCornerShape(corner))
            .testTag("area-icon"),
        contentAlignment = Alignment.Center,
    ) {
        GlyphMark(glyph ?: ListGlyph.Lucide(LucidePaths.List), tone?.on ?: c.background, size * 0.6f)
    }
}

/** Draws a [ListGlyph] in [size]: the icon in [tint], or the emoji at the size's text size. */
@Composable
fun GlyphMark(glyph: ListGlyph, tint: Color, size: Dp = 20.dp, modifier: Modifier = Modifier) {
    when (glyph) {
        is ListGlyph.Lucide -> Ico(glyph.paths, tint, size, modifier = modifier)
        is ListGlyph.Named -> Ico(lucidePaths(glyph.name), tint, size, modifier = modifier)
        is ListGlyph.Emoji -> Box(modifier.size(size), contentAlignment = Alignment.Center) {
            val sp = with(LocalDensity.current) { (size * 0.875f).toSp() }
            BasicText(glyph.emoji, style = TextStyle(fontSize = sp, lineHeight = sp, textAlign = TextAlign.Center))
        }
    }
}

/** Enter on a keyboard with keys does what the on-screen keyboard's action does: a field that wraps would take it as a line break. */
internal fun Modifier.onEnterKey(act: () -> Unit): Modifier = onPreviewKeyEvent { e ->
    val enter = e.key == Key.Enter || e.key == Key.NumPadEnter
    if (enter && e.type == KeyEventType.KeyDown) act()
    enter
}

/** What dragging a sheet's or card's grip does, for TalkBack: Expand while it's low, Collapse while it's [tall]. */
internal fun Modifier.gripActions(label: String, tall: Boolean, onStand: (tall: Boolean) -> Unit): Modifier = semantics {
    contentDescription = label
    if (tall) collapse { onStand(false); true } else expand { onStand(true); true }
}

/** The 40×4 grip on sheets and cards. */
@Composable
fun Grip(modifier: Modifier = Modifier, width: Dp = 40.dp, color: Color = LocalColors.current.grip) {
    Canvas(modifier.size(width, 4.dp)) {
        drawRoundRect(color = color, cornerRadius = CornerRadius(this.size.height / 2))
    }
}
