package com.ensydo.nativeapp.ui

import androidx.compose.ui.layout.Layout
import androidx.compose.ui.graphics.drawscope.translate
import androidx.compose.runtime.setValue
import androidx.compose.runtime.mutableIntStateOf
import androidx.compose.runtime.getValue
import androidx.compose.runtime.derivedStateOf
import androidx.compose.runtime.Stable
import androidx.compose.foundation.lazy.LazyListState
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.WindowInsets
import androidx.compose.foundation.layout.asPaddingValues
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.statusBars
import androidx.compose.foundation.layout.width
import androidx.compose.runtime.Composable
import androidx.compose.runtime.Immutable
import androidx.compose.runtime.remember
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.drawWithCache
import androidx.compose.ui.geometry.Rect
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.Path
import androidx.compose.ui.graphics.luminance
import androidx.compose.ui.platform.LocalDensity
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.res.stringResource
import androidx.compose.ui.semantics.heading
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.unit.Density
import androidx.compose.ui.unit.Dp
import androidx.compose.ui.unit.dp
import com.ensydo.nativeapp.R
import com.ensydo.nativeapp.ui.lucide.Link2
import com.ensydo.nativeapp.ui.tokens.TextSizes
import kotlin.math.ln
import kotlin.math.pow

/*
 * The owner's header (o3HRW6TE, options D to F of DevSwitches.ListHeader): the page's own colour a
 * step darker (how much, and how much of the list's colour is in it: DevSwitches), to the screen's
 * edges, only the icon in the list's colour, the buttons one joined group, the filters on it too. It
 * has no round corners of its own: the page below has, and cuts into it. The three options differ
 * in what a scroll does; D's is ui/HeaderMorph.kt.
 */

/** The header turns into the island as far as the list is scrolled. */
internal const val SUNK_PILL = "D"

/** It scrolls away and nothing takes its place. */
internal const val SUNK_AWAY = "E"

/** It stays and the page scrolls under it. */
internal const val SUNK_STAYS = "F"

internal val SUNK = listOf(SUNK_PILL, SUNK_AWAY, SUNK_STAYS)

internal fun sunk(look: String?) = look in SUNK

/** Whether a page with this header has the pill once it's scrolled. */
internal fun pills(look: String?) = look == null || look == SUNK_PILL

/** The page's rounded top corners in the header. */
internal val SUNK_CORNER = EnsydoTokens.radius.island

/** The icon, beside a title of the usual size ([HeadSize.mark]). */
internal val MARK = 30.dp
internal val MARK_GAP = 10.dp
internal val BAR = 44.dp
internal val ABOVE = 8.dp
internal val BELOW = 14.dp

/** Under the filters, which have room of their own round them. */
internal val BELOW_FILTERS = 2.dp

/** What the header holds beside its icon and title: its insets and gaps (46), three joined buttons (136). */
private val TAKEN = 182.dp

/** How far the page's content starts above the end of its round corners. */
internal val TUCK = 12.dp

/** The title in the header at [sp] (DevSwitches.HeaderTitle), and what goes with it. */
@Immutable
internal class HeadSize(sp: Int) {
    private val of = sp / TextSizes.text3xl.value
    val style = TITLE.copy(fontSize = TITLE.fontSize * of, lineHeight = TITLE.lineHeight * of)
    val mark = MARK * of

    /** The island's title and icon, of these: they're as large there whatever this is. */
    val pill = TextSizes.textXl.value / sp

    /** What of the header isn't the title's. */
    val taken = TAKEN + mark

    /** Where the title starts, for what's under it. */
    val under = 16.dp + mark + MARK_GAP

    /** The line with the title and the buttons. */
    fun band(density: Density): Dp = with(density) { maxOf(BAR, style.lineHeight.toDp()) }
}

/** The page's; the other looks' titles have the usual one. */
@Composable
internal fun headSize(): HeadSize {
    val sp = if (sunk(headerLook())) devValue(DevSwitches.HeaderTitle) else DevSwitches.HeaderTitle.usual
    return remember(sp) { HeadSize(sp) }
}

/** From the screen's top to the page's content under the header that stays: its title keeps to one line. */
@Composable
internal fun stayingHeight(): Dp {
    val status = WindowInsets.statusBars.asPaddingValues().calculateTopPadding()
    return status + ABOVE + headSize().band(LocalDensity.current) + BELOW + SUNK_CORNER - TUCK
}

@Composable
internal fun rememberSunkTones(head: PageHead): HeaderTones {
    val c = LocalColors.current
    val darker = devValue(if (c.dark) DevSwitches.HeaderDarkNight else DevSwitches.HeaderDarkDay)
    val tint = devValue(DevSwitches.HeaderTint)
    val strength = devValue(if (c.dark) DevSwitches.HeaderButtonNight else DevSwitches.HeaderButtonDay)
    val straight = headerLook() == SUNK_STAYS && devPick(DevSwitches.HeaderThrough) == THROUGH_STRAIGHT
    return remember(head.color, c, darker, tint, strength, straight) { sunkTones(head.color, c, darker, tint, strength, straight) }
}

internal fun sunkTones(color: Color, c: EnsydoColors, darker: Int, tint: Int, strength: Int, straight: Boolean): HeaderTones {
    val surface = sunkSurface(color, c, darker, tint)
    return HeaderTones(
        surface = surface,
        ink = c.foreground,
        quiet = c.mutedForeground.readOn(surface, c.foreground),
        // The page's own colour, as the page below.
        button = c.background,
        action = sunkButton(color, c, darker, tint, strength),
        lift = sunkLift(color, c, darker, tint, strength),
        chosen = sunkButton(color, c, darker, tint, maxOf(strength, SHOWN)),
        chosenLift = sunkLift(color, c, darker, tint, maxOf(strength, SHOWN)),
        straight = straight,
    )
}

/**
 * The buttons' ground. It's their own, however dark the header is set (XZb9lxV5): [strength] is how far
 * it's set off, as contrast, from the header as dark as it usually is. At 0 there's none, at 100 it's
 * white in the light theme (MGk4MvrT), in the dark one as much lighter as the page's own colour is than
 * a header [WANTED_NIGHT] darker; no lighter than its icons read on. On a header lighter than that it
 * has the header's colour, never a greyer one: there its shadow sets it off ([sunkLift]).
 */
internal fun sunkButton(color: Color, c: EnsydoColors, darker: Int, tint: Int, strength: Int): Color {
    if (strength <= 0) return Color.Transparent
    if (!c.dark && strength >= 100) return Color.White
    val own = ownButton(color, c, tint, strength)
    val header = sunkSurface(color, c, darker, tint)
    return if (own.luminance() < header.luminance()) header else own
}

/** [sunkButton]'s on the header as dark as it usually is. */
private fun ownButton(color: Color, c: EnsydoColors, tint: Int, strength: Int): Color {
    val usualDark = (if (c.dark) DevSwitches.HeaderDarkNight else DevSwitches.HeaderDarkDay).usual
    val header = sunkSurface(color, c, usualDark, tint).luminance() + GLARE
    // How far it can go: to white, or to where the icons still read.
    val room = ((if (c.dark) (c.foreground.luminance() + GLARE) / READS else 1f + GLARE) / header).coerceAtLeast(1f)
    val whole = if (c.dark) wantedNight(c) else room
    val step = if (strength <= 100) whole.pow(part(strength)) else whole * (MOST_NIGHT / whole).coerceAtLeast(1f).pow((strength - 100) / 100f)
    return ownPage(color, c, tint).atLuminance(header * minOf(step, room) - GLARE)
}

/** The contrast at 100 % in the dark theme. */
private fun wantedNight(c: EnsydoColors) = maxOf(contrast(c.background, sunkSurface(c.foreground, c, WANTED_NIGHT, 0)), SEEN)

/** How much of the contrast at 100 % there is at [strength]. */
private fun part(strength: Int) = FAINTEST + (1f - FAINTEST) * minOf(strength, 100) / 100f

/**
 * How much of the islands' soft shadow the buttons have, 0 to 1: none where their ground shows as it
 * should, as on the usual header or a darker one, and the more the less it does: on a lighter header,
 * or a strongly coloured one in the dark theme, on which nothing lighter lets the icons read. The
 * weaker the buttons are set, the fainter it is.
 */
internal fun sunkLift(color: Color, c: EnsydoColors, darker: Int, tint: Int, strength: Int): Float {
    if (strength <= 0) return 0f
    val shows = contrast(sunkButton(color, c, darker, tint, strength), sunkSurface(color, c, darker, tint))
    val should = (if (c.dark) wantedNight(c) else contrast(Color.White, sunkSurface(color, c, DevSwitches.HeaderDarkDay.usual, 0))).pow(part(strength))
    // (Colours come in 255 steps, so it's never exactly as it should.)
    val missing = (1f - ln(shows) / ln(should)).takeIf { it > 0.08f }?.coerceAtMost(1f) ?: 0f
    return missing * part(strength)
}

/** How strong at least the ground of what's chosen on a header is: it has to show, also where the buttons are set faint or to none. */
private const val SHOWN = 100

/** How dark, in %, the header is on which the page's own colour stands out as a button should, in the dark theme. */
private const val WANTED_NIGHT = 30

/** What WCAG's contrast adds to both luminances. */
private const val GLARE = 0.05f

/** The least contrast at 100 %, for a black page, whose colour doesn't show on a header that's black too. */
private const val SEEN = 1.1f

/** The part of the usual step the lowest strength starts at: anything above 0 shows. */
private const val FAINTEST = 0.4f

/** The contrast at 200 %, in the dark theme. */
private const val MOST_NIGHT = 2.4f

/** This colour as light as [luminance], towards black or white. */
private fun Color.atLuminance(luminance: Float): Color {
    // (Colours come in 255 steps: what's as good as there is there, not the next one.)
    val enough = luminance * 0.998f
    // From black (0) over this (1) to white (2).
    val at = { x: Float -> if (x <= 1f) Ok.mix(Color.Black, this, 1f - x) else Ok.mix(Color.White, this, x - 1f) }
    var low = 0f
    var high = 2f
    repeat(16) {
        val mid = (low + high) / 2f
        if (at(mid).luminance() < enough) low = mid else high = mid
    }
    return at(high)
}

/**
 * The header's ground: the page with [tint] % of the list's own colour in it (none for a list
 * without one), [darker] % towards black; never so far that its text and the clock, which has the
 * text's colour, wouldn't read.
 */
internal fun sunkSurface(color: Color, c: EnsydoColors, darker: Int, tint: Int): Color {
    return Ok.mix(Color.Black, ownPage(color, c, tint), darker / 100f).readOn(c.foreground, c.background)
}

/** The page's colour with [tint] % of the list's [color] in it. */
private fun ownPage(color: Color, c: EnsydoColors, tint: Int): Color {
    val own = tint > 0 && color != c.foreground && color != c.mutedForeground
    return if (own) Ok.mix(color, c.background, tint / 100f) else c.background
}

/** Fills with the header's surface down to the page's top edge, whose two round corners are left out at the bottom; they end [TUCK] below this. A [straight][HeaderTones.straight] one ends where they'd start. It's drawn [up] px higher (its top is the screen's). */
internal fun Modifier.sunkGround(t: HeaderTones, up: () -> Float = { 0f }): Modifier = tellsGround(t.surface, TUCK - SUNK_CORNER, up).drawWithCache {
    val bottom = size.height + TUCK.toPx()
    val corner = SUNK_CORNER.toPx()
    val path = Path().apply { if (t.straight) addRect(Rect(0f, 0f, size.width, bottom - corner)) else pageCut(size.width, bottom, corner) }
    onDrawBehind { translate(top = -up()) { drawPath(path, t.surface) } }
}

/** The ground of the header that stays with the list showing [through] it; [pane]: that, blurred. */
internal fun Modifier.sunkThrough(t: HeaderTones, through: ThroughLook, pane: Pane?): Modifier = tellsGround(t.surface, TUCK - SUNK_CORNER) { 0f }.pane(pane).drawWithCache {
    val area = Rect(0f, 0f, size.width, size.height + TUCK.toPx())
    val path = Path().apply { pageCut(area.width, area.bottom, SUNK_CORNER.toPx()) }
    // (To the title's end; what's below it fades.)
    val solid = size.height - (BELOW + SUNK_CORNER - TUCK).toPx()
    onDrawBehind {
        if (through.faded) drawFaded(pane, area, solid, t.surface, through.clear) else drawGlass(pane, path, area, t.surface, through.clear)
    }
}

/** [w] by [h], with two round corners of [r] of what's below left out at the bottom. */
internal fun Path.pageCut(w: Float, h: Float, r: Float) {
    reset()
    lineTo(w, 0f)
    lineTo(w, h)
    arcTo(Rect(w - 2 * r, h - r, w, h + r), 0f, -90f, false)
    lineTo(r, h - r)
    arcTo(Rect(0f, h - r, 2 * r, h + r), -90f, -90f, false)
    close()
}

/** The header's ground going on under one that stays: [content], [above] and [below] it that much room, scrolls away under it, and the page's corners are cut in below. */
@Composable
internal fun SunkUnder(t: HeaderTones, above: Dp, below: Dp, content: @Composable () -> Unit) {
    Column(Modifier.fillMaxWidth().sunkGround(t).padding(top = above, bottom = below + SUNK_CORNER - TUCK)) { content() }
}

/** Whether a page's header in [look] has what the page is right under its title ([SunkAbout]); one the list shows through hasn't: it would show there. */
@Composable
internal fun aboutInHeader(look: String?): Boolean = look == SUNK_STAYS && devPick(DevSwitches.HeaderThrough).let { it == null || it == THROUGH_STRAIGHT }

/**
 * What a page says about itself right under a title that stays (MGk4MvrT): its subtitle, its
 * description. It's the list's and scrolls away, so at the top the header ends where it starts, and
 * takes its room below the title back as that goes under it.
 */
@Stable
internal class AboutPlace(private val list: LazyListState) {
    /** How high it is, in px; 0: there's none. */
    var height by mutableIntStateOf(0)

    /** How much of its [room] below the title's line the header has now. */
    fun taken(room: Int): Int = if (height == 0 || list.firstVisibleItemIndex > 0) room else minOf(room, list.firstVisibleItemScrollOffset)
}

/** [about] right under the header's line, which ends [above] below the top, and the [filters] under it; both on the header's ground. */
@Composable
internal fun SunkAbout(t: HeaderTones, place: AboutPlace, above: Dp, filters: (@Composable () -> Unit)?, about: @Composable () -> Unit) {
    SunkUnder(t, above, if (filters == null) BELOW else BELOW_FILTERS) {
        Layout(contents = listOf(about, { if (filters != null) HeaderFilters(t, filters) })) { (says, chips), k ->
            val own = says.map { it.measure(k) }
            val under = chips.map { it.measure(k) }
            val high = own.sumOf { it.height }
            place.height = high
            // (Alone, the filters keep the room there is under a title.)
            val gap = if (high == 0 && under.isNotEmpty()) BELOW.roundToPx() else 0
            layout(k.maxWidth, high + gap + under.sumOf { it.height }) {
                var y = 0
                for (p in own) { p.placeRelative(0, y); y += p.height }
                y += gap
                for (p in under) { p.placeRelative(0, y); y += p.height }
            }
        }
    }
}

/**
 * The header in [look]: icon and title in one line with the buttons, what the page is and its
 * [filters] under them. [name]: on the title's words.
 */
@Composable
internal fun SunkHeader(
    look: String,
    head: PageHead,
    t: HeaderTones,
    buttons: List<HeadButton>,
    filters: (@Composable () -> Unit)? = null,
    name: Modifier = Modifier,
    ground: Modifier = Modifier.sunkGround(t),
) {
    val status = WindowInsets.statusBars.asPaddingValues().calculateTopPadding()
    Column(
        Modifier
            .fillMaxWidth()
            .then(ground)
            .padding(top = status + ABOVE, bottom = (if (filters == null) BELOW else BELOW_FILTERS) + SUNK_CORNER - TUCK),
    ) {
        Row(Modifier.fillMaxWidth().padding(start = 16.dp, end = 12.dp).heightIn(min = BAR), verticalAlignment = Alignment.CenterVertically) {
            SunkTitle(head, t, name, Modifier.weight(1f), lines = if (look == SUNK_STAYS) 1 else 2)
            Spacer(Modifier.width(8.dp))
            Buttons(t, buttons, joined = true)
        }
        // (One that stays is one line: its page has it, SunkSubtitle.)
        if (look != SUNK_STAYS) SunkSubtitle(head, t, Modifier.padding(start = headSize().under, end = 16.dp, top = 2.dp))
        if (filters != null) HeaderFilters(t, filters)
    }
}

@Composable
internal fun SunkSubtitle(head: PageHead, t: HeaderTones, modifier: Modifier) {
    Subtitle(head, Type.body, t.quiet, modifier)
}

/** The icon and the name. */
@Composable
private fun SunkTitle(head: PageHead, t: HeaderTones, name: Modifier, modifier: Modifier, lines: Int) {
    val size = headSize()
    Row(modifier, verticalAlignment = Alignment.CenterVertically) {
        HeadMark(head, size.mark)
        Spacer(Modifier.width(MARK_GAP))
        Txt(head.title, head.titleStyle ?: size.style, t.ink, Modifier.weight(1f, fill = false).then(name).testTag("list-title").semantics { heading() }, maxLines = lines)
        // @feature:share.view-link
        if (head.linkMark != null) {
            Spacer(Modifier.width(6.dp))
            Ico(LucidePaths.Link2, head.linkMark, 20.dp, modifier = Modifier.testTag("list-link-mark"), description = stringResource(R.string.sharelink_mark))
        }
    }
}
