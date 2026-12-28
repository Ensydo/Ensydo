package com.ensydo.nativeapp.ui

import androidx.compose.foundation.background
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.WindowInsets
import androidx.compose.foundation.layout.asPaddingValues
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.statusBars
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.shape.CornerSize
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material3.FilledTonalIconButton
import androidx.compose.material3.IconButtonDefaults
import androidx.compose.runtime.Composable
import androidx.compose.runtime.CompositionLocalProvider
import androidx.compose.runtime.Immutable
import androidx.compose.runtime.remember
import androidx.compose.runtime.staticCompositionLocalOf
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.geometry.Offset
import androidx.compose.ui.graphics.drawscope.clipPath
import androidx.compose.ui.graphics.Path
import androidx.compose.ui.graphics.ClipOp
import androidx.compose.ui.geometry.Rect
import androidx.compose.ui.geometry.RoundRect
import androidx.compose.ui.geometry.Size
import androidx.compose.ui.graphics.drawscope.DrawScope
import androidx.compose.ui.geometry.CornerRadius
import androidx.compose.ui.layout.layout
import androidx.compose.ui.draw.clip
import androidx.compose.ui.draw.drawBehind
import androidx.compose.ui.draw.drawWithCache
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.Shape
import androidx.compose.ui.graphics.drawOutline
import androidx.compose.ui.graphics.luminance
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.res.stringResource
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.heading
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.TextStyle
import androidx.compose.ui.text.style.TextAlign
import androidx.compose.ui.unit.Dp
import androidx.compose.ui.unit.dp
import com.ensydo.nativeapp.R
import com.ensydo.nativeapp.guide.Guide
import com.ensydo.nativeapp.guide.guideAnchor
import com.ensydo.nativeapp.ui.lucide.ChevronDown
import com.ensydo.nativeapp.ui.lucide.EllipsisVertical
import com.ensydo.nativeapp.ui.lucide.Search
import com.ensydo.nativeapp.ui.lucide.Settings2
import com.ensydo.nativeapp.ui.tokens.LineHeights
import com.ensydo.nativeapp.ui.tokens.Radii
import com.ensydo.nativeapp.ui.tokens.TextSizes

/*
 * The header that scrolls away (P8CiNqqg, DevSwitches.ListHeader): large, rounded and flat, in the
 * page's colour, with Material's own tonal buttons; no pill takes its place. Its looks are the
 * switch's options. D to F are one header, the owner's, that differs in what it does on scroll: ui/SunkHeader.kt.
 * The page's filters are on every one of them.
 */

/** The page's header look on this device: an option of the switch, null: the title that moves into the pill. */
@Composable
fun headerLook(): String? = devPick(DevSwitches.ListHeader)

/** From the screen's top to where a page's content is clear of what floats over it: the grown pill, a header that stays, or only the status bar. */
@Composable
fun pageLine(): Dp {
    val status = WindowInsets.statusBars.asPaddingValues().calculateTopPadding()
    val look = headerLook()
    return when {
        look == SUNK_STAYS -> stayingHeight()
        pills(look) -> status + 6.dp + PILL_GROWN
        else -> status + 8.dp
    }
}

/** As [pageLine], with the pill's title row only; [look]: the page's header (null for one that always has the pill). */
@Composable
fun pageInset(look: String? = headerLook()): Dp {
    val status = WindowInsets.statusBars.asPaddingValues().calculateTopPadding()
    return when {
        look == SUNK_STAYS -> stayingHeight()
        pills(look) -> status + 58.dp
        else -> status
    }
}

/**
 * A header's colours: its surface, its text and its buttons ([button]; those beside
 * the title may have an [action] of their own, and [lift] of the islands' shadow, 0 to 1). What's
 * [chosen] on it, a view or a filter, is as they are, and shows where they have no ground too. [solid]: the surface is the list's own colour, so its icon
 * can't be. [straight]: its lower edge has none of the page's round corners.
 */
@Immutable
internal class HeaderTones(val surface: Color, val ink: Color, val quiet: Color, val button: Color, val action: Color = button, val lift: Float = 0f, val chosen: Color = action, val chosenLift: Float = lift, val solid: Boolean = false, val straight: Boolean = false)

/** The header [filters][HeaderFilters] are on, whose colours they take; null: they're on the page. */
internal val LocalFilterGround = staticCompositionLocalOf<HeaderTones?> { null }

/** The page's filters on a header's ground. */
@Composable
internal fun HeaderFilters(t: HeaderTones, filters: @Composable () -> Unit) = CompositionLocalProvider(LocalFilterGround provides t, content = filters)

/** The readable one of the theme's two inks on [tone]: the light one while it holds against a bright colour, else the dark. */
internal fun inkOn(tone: Color, c: EnsydoColors): Color {
    val light = if (c.dark) c.foreground else c.background
    val dark = if (c.dark) c.background else c.foreground
    val ratio = (light.luminance() + 0.05f) / (tone.luminance() + 0.05f)
    return if (ratio >= MIN_LIGHT_INK) light else dark
}

private const val MIN_LIGHT_INK = 2.6f

/** A page's own colour: its icon's, or the app's accent when that is only the text's. */
fun EnsydoColors.pageTone(head: PageHead): Color = if (head.color == foreground || head.color == mutedForeground) primary else head.color

internal fun headerTones(look: String, head: PageHead, c: EnsydoColors): HeaderTones {
    val tone = c.pageTone(head)
    val on = inkOn(tone, c)
    // The other ink, which a surface moves towards when [on] doesn't show enough on it.
    val away = if (on == c.foreground) c.background else c.foreground
    fun tint(light: Float, dark: Float) = Ok.mix(tone, c.background, if (c.dark) dark else light)
    return if (look == "B") {
        // The dark ink shows more on a bright colour than the light one does on a deep one.
        val soft = if (on.luminance() < 0.5f) 0.12f else 0.18f
        // As deep (or as bright) as its small text needs.
        val surface = tone.readOn(on, away)
        val tile = Ok.mix(on, surface, soft)
        HeaderTones(surface, on, on, tile, solid = true)
    } else {
        HeaderTones(tint(0.14f, 0.20f), c.foreground, Ok.mix(c.foreground, tone, 0.7f).readOn(tint(0.14f, 0.20f), c.foreground), tint(0.28f, 0.36f))
    }
}

/** The page's header in [look], the list's first item: [head]'s icon, title and line, its [buttons], and the [filters] under them. [name]: on the title's words. */
@Composable
internal fun FlatHeader(look: String, head: PageHead, buttons: List<HeadButton>, filters: (@Composable () -> Unit)?, name: Modifier = Modifier) {
    val c = LocalColors.current
    val t = remember(look, head.color, c) { headerTones(look, head, c) }
    val status = WindowInsets.statusBars.asPaddingValues().calculateTopPadding()
    val island = EnsydoTokens.radius.island
    when (look) {
        // To the screen's edges and up behind the status bar, the title on a line of its own.
        "A" -> Column(
            Modifier
                .padding(bottom = 12.dp)
                .fillMaxWidth()
                .background(t.surface, RoundedCornerShape(bottomStart = island, bottomEnd = island))
                .padding(top = status + 8.dp, bottom = if (filters == null) 18.dp else 6.dp),
        ) {
            Row(Modifier.fillMaxWidth().padding(start = 20.dp, end = 12.dp).heightIn(min = 44.dp), verticalAlignment = Alignment.CenterVertically) {
                HeadMark(head, 32.dp)
                Spacer(Modifier.weight(1f))
                Buttons(t, buttons)
            }
            Title(head, t, name, Modifier.padding(start = 20.dp, top = 10.dp, end = 20.dp))
            if (filters != null) Box(Modifier.padding(start = 4.dp)) { HeaderFilters(t, filters) }
        }
        // One solid card in the page's colour.
        "B" -> Column(
            Modifier
                .padding(start = 12.dp, end = 12.dp, top = status + 6.dp, bottom = 12.dp)
                .fillMaxWidth()
                .background(t.surface, RoundedCornerShape(island))
                .clip(RoundedCornerShape(island)),
        ) {
            Row(
                Modifier.fillMaxWidth().heightIn(min = 76.dp).padding(start = 16.dp, end = 12.dp, top = 12.dp, bottom = if (filters == null) 12.dp else 0.dp),
                verticalAlignment = Alignment.CenterVertically,
            ) {
                HeadMark(head, 32.dp, t)
                Spacer(Modifier.width(12.dp))
                Title(head, t, name, Modifier.weight(1f))
                Spacer(Modifier.width(8.dp))
                Buttons(t, buttons)
            }
            if (filters != null) Box(Modifier.padding(bottom = 4.dp)) { HeaderFilters(t, filters) }
        }
        // A centred card: the icon large over the title, the buttons in its corner.
        else -> Box(
            Modifier
                .padding(start = 12.dp, end = 12.dp, top = status + 6.dp, bottom = 12.dp)
                .fillMaxWidth()
                .background(t.surface, RoundedCornerShape(island))
                .clip(RoundedCornerShape(island)),
        ) {
            Column(Modifier.fillMaxWidth().padding(top = 24.dp, bottom = if (filters == null) 20.dp else 4.dp), horizontalAlignment = Alignment.CenterHorizontally) {
                HeadMark(head, 44.dp)
                Title(head, t, name, Modifier.padding(start = 20.dp, end = 20.dp, top = 10.dp), TextAlign.Center)
                if (filters != null) HeaderFilters(t, filters)
            }
            Box(Modifier.align(Alignment.TopEnd).padding(8.dp)) { Buttons(t, buttons, joined = true) }
        }
    }
}

/**
 * The page's icon as the list tree draws it, larger: an area's on a square in its colour
 * ([AreaMark]), a list's or a view's plain in its colour ([ListMark]'s glyph). On a [solid
 * surface][HeaderTones.solid] of that colour it takes the text's.
 */
@Composable
internal fun HeadMark(head: PageHead, size: Dp, on: HeaderTones? = null) {
    val glyph = head.emoji?.let { ListGlyph.Emoji(it) } ?: ListGlyph.Lucide(head.icon)
    val solid = on?.takeIf { it.solid }
    // (The tree's corner, at this size.)
    val corner = Radii.radiusSm * (size / BrowseEdge.MARK)
    when {
        head.area == null -> GlyphMark(glyph, solid?.ink ?: head.color, size)
        solid == null -> AreaMark(head.area.color, glyph, size, corner)
        else -> Box(Modifier.size(size).background(solid.ink, RoundedCornerShape(corner)), contentAlignment = Alignment.Center) { GlyphMark(glyph, solid.surface, size * 0.6f) }
    }
}

/** The title, two lines at most, and what the page is under it. */
@Composable
private fun Title(head: PageHead, t: HeaderTones, name: Modifier, modifier: Modifier, align: TextAlign = TextAlign.Unspecified) {
    Column(modifier, horizontalAlignment = if (align == TextAlign.Center) Alignment.CenterHorizontally else Alignment.Start) {
        Txt(head.title, TITLE, t.ink, name.testTag("list-title").semantics { heading() }, maxLines = 2, align = align)
        Subtitle(head, Type.body, t.quiet, Modifier.padding(top = 2.dp), align = align)
    }
}

/**
 * What the page is, under its title. One that opens something ([PageHead.onSubtitle]) has a chevron
 * and a finger's room, which reaches over the empty space below its line instead of adding to it.
 */
// @feature:habits.sidebar
@Composable
internal fun Subtitle(head: PageHead, style: TextStyle, ink: Color, modifier: Modifier, lines: Int = 2, align: TextAlign = TextAlign.Unspecified) {
    val text = head.subtitle ?: return
    val open = head.onSubtitle
    if (open == null) {
        Txt(text, style, ink, modifier.testTag("view-subtitle"), maxLines = lines, align = align)
        return
    }
    Row(
        modifier
            .layout { m, k ->
                val p = m.measure(k)
                layout(p.width, (p.height - SUBTITLE_BELOW.roundToPx()).coerceAtLeast(0)) { p.place(0, 0) }
            }
            .tap(label = open.label, onClick = open.onClick)
            .heightIn(min = 48.dp)
            .padding(bottom = SUBTITLE_BELOW)
            .testTag("view-subtitle"),
        verticalAlignment = Alignment.CenterVertically,
    ) {
        Txt(text, style, ink, Modifier.weight(1f, fill = false), maxLines = lines)
        Spacer(Modifier.width(4.dp))
        Ico(LucidePaths.ChevronDown, ink, 16.dp)
    }
}

/** How far a tappable subtitle's area reaches over what's below it (not above it: a title that stays covers that). */
private val SUBTITLE_BELOW = 28.dp

internal val TITLE = Type.title.copy(fontSize = TextSizes.text3xl, lineHeight = LineHeights.text3xl)

/** One of a header's buttons; [menu] opens at it (a `DropdownMenu` its caller keeps open). */
internal class HeadButton(
    val label: String,
    val tag: String,
    val onClick: () -> Unit,
    val menu: (@Composable () -> Unit)? = null,
    /** The guide's name for it. */
    val anchor: String? = null,
    val icon: @Composable (ink: Color) -> Unit,
)

internal fun headButton(icon: List<String>, label: String, tag: String, menu: (@Composable () -> Unit)? = null, anchor: String? = null, onClick: () -> Unit) =
    HeadButton(label, tag, onClick, menu, anchor) { Ico(icon, it, 20.dp) }

/** Search: the page's own, which turns into its field ([LocalHeadSearch]), else the app's, when every page has it ([LocalPageSearch]). */
@Composable
internal fun searchButton(tag: String = "page-search"): HeadButton? {
    LocalHeadSearch.current?.let { return headButton(LucidePaths.Search, it.placeholder, tag, onClick = it::show) }
    val onSearch = LocalPageSearch.current ?: return null
    return headButton(LucidePaths.Search, stringResource(R.string.view_search), tag, onClick = onSearch)
}

/**
 * A page's buttons: search, View (when the page has it) and ⋮ (when it has entries: [onMore]). [pill]:
 * those in the pill; of the header's and the pill's only the [live] ones, which show, have View's menu.
 */
@Composable
internal fun pageButtons(onView: (() -> Unit)?, viewMenu: (@Composable () -> Unit)?, onMore: (() -> Unit)?, pill: Boolean = false, live: Boolean = true): List<HeadButton> {
    val tag = if (pill) "pill-" else ""
    return listOfNotNull(
        searchButton("${tag}page-search"),
        onView?.let { headButton(LucidePaths.Settings2, stringResource(R.string.view_options), "${tag}view-options", viewMenu.takeIf { live }, Guide.VIEW.takeIf { live }, it) },
        onMore?.let { headButton(LucidePaths.EllipsisVertical, stringResource(R.string.more), "${tag}more", onClick = it) },
    )
}

/** [alpha] of the [shadow] round a pill of [size] at [at], not under it: a see-through one would show it. */
internal fun DrawScope.drawLift(shadow: List<ShadowLayer>, at: Offset, size: Size, alpha: Float) {
    if (alpha <= 0f) return
    val pill = Path().apply { addRoundRect(RoundRect(Rect(at, size), CornerRadius(size.height / 2f))) }
    clipPath(pill, ClipOp.Difference) { drawShadowLayers(shadow, at, size, size.height / 2f, alpha = alpha) }
}

/** A header's [buttons], as Material's tonal ones: circles, or [joined] into one group. [ground]: how much of their own fill, and its shadow, shows, read while drawing. */
@Composable
internal fun Buttons(t: HeaderTones, buttons: List<HeadButton>, joined: Boolean = false, ground: (() -> Float)? = null) {
    val inner = CornerSize(EnsydoTokens.radius.segment)
    val shadow = LocalColors.current.shadowIsland
    // One shadow round the group, not between its buttons: there it would be a line.
    val lifted = if (!joined || t.lift <= 0f) Modifier else Modifier.drawBehind { drawLift(shadow, Offset.Zero, size, t.lift * (ground?.invoke() ?: 1f)) }
    Row(lifted, horizontalArrangement = Arrangement.spacedBy(if (joined) 2.dp else 8.dp)) {
        buttons.forEachIndexed { i, b ->
            val start = if (joined && i > 0) inner else CircleShape.topStart
            val end = if (joined && i < buttons.lastIndex) inner else CircleShape.topEnd
            HeaderAction(b, t.ink, t.action, CircleShape.copy(topStart = start, bottomStart = start, topEnd = end, bottomEnd = end), ground)
        }
    }
}

/** The button of every page header: 44 dp with a 20 dp icon, its menu at it. Without a [fill] it's only its icon (the plain header, the pill). [ground]: how much of its fill shows, read while drawing. */
@Composable
internal fun HeaderAction(button: HeadButton, ink: Color, fill: Color = Color.Transparent, shape: Shape = CircleShape, ground: (() -> Float)? = null) {
    Box {
        FilledTonalIconButton(
            onClick = button.onClick,
            shape = shape,
            colors = IconButtonDefaults.filledTonalIconButtonColors(containerColor = if (ground == null) fill else Color.Transparent, contentColor = ink),
            modifier = Modifier.size(BAR)
                .then(if (ground == null) Modifier else Modifier.drawWithCache {
                    val outline = shape.createOutline(size, layoutDirection, this)
                    onDrawBehind { drawOutline(outline, fill, alpha = ground()) }
                })
                .guideAnchor(button.anchor).testTag(button.tag).semantics { contentDescription = button.label },
        ) {
            button.icon(ink)
        }
        button.menu?.invoke()
    }
}
