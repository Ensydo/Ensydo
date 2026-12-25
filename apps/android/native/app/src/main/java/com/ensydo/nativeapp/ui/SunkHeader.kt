package com.ensydo.nativeapp.ui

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
import androidx.compose.runtime.remember
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.drawWithCache
import androidx.compose.ui.geometry.Rect
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.Path
import androidx.compose.ui.platform.LocalDensity
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.res.stringResource
import androidx.compose.ui.semantics.heading
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.unit.Dp
import androidx.compose.ui.unit.dp
import com.ensydo.nativeapp.R
import com.ensydo.nativeapp.ui.lucide.Link2
import com.ensydo.nativeapp.ui.tokens.LineHeights
import com.ensydo.nativeapp.ui.tokens.TextSizes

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

internal val MARK = 30.dp
internal val MARK_GAP = 10.dp
internal val BAR = 44.dp
internal val ABOVE = 8.dp
internal val BELOW = 14.dp

/** Under the filters, which have room of their own round them. */
internal val BELOW_FILTERS = 2.dp

/** What the header holds beside its title: its insets, icon and gaps (76), three joined buttons (136). */
internal val SUNK_TAKEN = 212.dp

/** How far the page's content starts above the end of its round corners. */
internal val TUCK = 12.dp

/** The title's size in the pill, of its size in the header. */
internal val SUNK_PILL_SCALE = TextSizes.textXl.value / TextSizes.text3xl.value

/** From the screen's top to the page's content under the header that stays: its title keeps to one line. */
@Composable
internal fun stayingHeight(): Dp {
    val status = WindowInsets.statusBars.asPaddingValues().calculateTopPadding()
    return status + ABOVE + with(LocalDensity.current) { maxOf(BAR, LineHeights.text3xl.toDp()) } + BELOW + SUNK_CORNER - TUCK
}

@Composable
internal fun rememberSunkTones(head: PageHead): HeaderTones {
    val c = LocalColors.current
    val darker = devValue(if (c.dark) DevSwitches.HeaderDarkNight else DevSwitches.HeaderDarkDay)
    val tint = devValue(DevSwitches.HeaderTint)
    val strength = devValue(if (c.dark) DevSwitches.HeaderButtonNight else DevSwitches.HeaderButtonDay)
    val straight = headerLook() == SUNK_STAYS && devPick(DevSwitches.HeaderThrough) == THROUGH_STRAIGHT
    return remember(head.color, c, darker, tint, strength, straight) {
        val surface = sunkSurface(head.color, c, darker, tint)
        HeaderTones(
            surface = surface,
            ink = c.foreground,
            quiet = c.mutedForeground.readOn(surface, c.foreground),
            // The page's own colour, as the page below.
            button = c.background,
            action = sunkButton(c, strength),
            straight = straight,
        )
    }
}

/**
 * The buttons' ground on the header, at [strength] %: the page's own colour at 100, less of it below
 * (at 0 only the header shows), above it lighter still; never so light that their icons wouldn't read.
 */
internal fun sunkButton(c: EnsydoColors, strength: Int): Color {
    if (strength <= 100) return c.background.copy(alpha = strength / 100f)
    val lighter = (strength - 100) / 100f * if (c.dark) LIGHTEST_NIGHT else 1f
    return Ok.mix(Color.White, c.background, lighter).readOn(c.foreground, c.background)
}

/** How much white is in the strongest buttons of the dark theme; the light one's are white. */
private const val LIGHTEST_NIGHT = 0.3f

/**
 * The header's ground: the page with [tint] % of the list's own colour in it (none for a list
 * without one), [darker] % towards black; never so far that its text and the clock, which has the
 * text's colour, wouldn't read.
 */
internal fun sunkSurface(color: Color, c: EnsydoColors, darker: Int, tint: Int): Color {
    val own = tint > 0 && color != c.foreground && color != c.mutedForeground
    val page = if (own) Ok.mix(color, c.background, tint / 100f) else c.background
    return Ok.mix(Color.Black, page, darker / 100f).readOn(c.foreground, c.background)
}

/** Fills with the header's surface down to the page's top edge, whose two round corners are left out at the bottom; they end [TUCK] below this. A [straight][HeaderTones.straight] one ends where they'd start. */
internal fun Modifier.sunkGround(t: HeaderTones): Modifier = drawWithCache {
    val bottom = size.height + TUCK.toPx()
    val corner = SUNK_CORNER.toPx()
    val path = Path().apply { if (t.straight) addRect(Rect(0f, 0f, size.width, bottom - corner)) else pageCut(size.width, bottom, corner) }
    onDrawBehind { drawPath(path, t.surface) }
}

/** The ground of the header that stays with the list showing [through] it; [pane]: that, blurred. */
internal fun Modifier.sunkThrough(t: HeaderTones, through: ThroughLook, pane: Pane?): Modifier = pane(pane).drawWithCache {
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
        if (look != SUNK_STAYS) SunkSubtitle(head, t, Modifier.padding(start = 16.dp + MARK + MARK_GAP, end = 16.dp, top = 2.dp))
        if (filters != null) HeaderFilters(t, filters)
    }
}

@Composable
internal fun SunkSubtitle(head: PageHead, t: HeaderTones, modifier: Modifier) {
    if (head.subtitle != null) Txt(head.subtitle, Type.body, t.quiet, modifier.testTag("view-subtitle"), maxLines = 2)
}

/** The icon and the name. */
@Composable
private fun SunkTitle(head: PageHead, t: HeaderTones, name: Modifier, modifier: Modifier, lines: Int) {
    Row(modifier, verticalAlignment = Alignment.CenterVertically) {
        HeadMark(head, MARK)
        Spacer(Modifier.width(MARK_GAP))
        Txt(head.title, head.titleStyle, t.ink, Modifier.weight(1f, fill = false).then(name).testTag("list-title").semantics { heading() }, maxLines = lines)
        // @feature:share.view-link
        if (head.linkMark != null) {
            Spacer(Modifier.width(6.dp))
            Ico(LucidePaths.Link2, head.linkMark, 20.dp, modifier = Modifier.testTag("list-link-mark"), description = stringResource(R.string.sharelink_mark))
        }
    }
}
