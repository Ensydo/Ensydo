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
import androidx.compose.ui.graphics.graphicsLayer
import androidx.compose.ui.platform.LocalDensity
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.res.stringResource
import androidx.compose.ui.unit.Dp
import androidx.compose.ui.unit.dp
import com.ensydo.nativeapp.R
import com.ensydo.nativeapp.ui.lucide.Link2
import com.ensydo.nativeapp.ui.tokens.LineHeights
import com.ensydo.nativeapp.ui.tokens.TextSizes

/*
 * The owner's header (o3HRW6TE, options D to F of DevSwitches.ListHeader): the page's own colour a
 * step darker, to the screen's edges, only the icon's tile in the list's colour, the buttons one
 * joined group. It has no round corners of its own: the page below has, and cuts into it. The three
 * options differ in what a scroll does.
 */

/** The header scrolls away and the pill comes, its icon and title moving into it. */
internal const val SUNK_PILL = "D"

/** It scrolls away and nothing takes its place. */
internal const val SUNK_AWAY = "E"

/** It stays and the page scrolls under it. */
internal const val SUNK_STAYS = "F"

internal fun sunk(look: String?) = look == SUNK_PILL || look == SUNK_AWAY || look == SUNK_STAYS

/** Whether a page with this header has the pill once it's scrolled. */
internal fun pills(look: String?) = look == null || look == SUNK_PILL

/** The page's rounded top corners in the header. */
internal val SUNK_CORNER = EnsydoTokens.radius.island

private val TILE = 40.dp
private val TILE_GAP = 12.dp
private val BAR = 44.dp
private val ABOVE = 8.dp
private val BELOW = 14.dp

/** What the header holds beside its title: its insets, tile and gaps (88), three joined buttons (136). */
internal val SUNK_TAKEN = 224.dp

/** How far the page's content starts above the end of its round corners. */
private val TUCK = 12.dp

/** The title's size in the pill, of its size in the header. */
internal val SUNK_PILL_SCALE = TextSizes.textXl.value / TextSizes.text3xl.value

/** The tallest a header's title of one line is: only such a title can move into the pill. */
@Composable
internal fun sunkOneLine(): Dp = with(LocalDensity.current) { maxOf(TILE, LineHeights.text3xl.toDp()) } + 1.dp

/** From the screen's top to the page's content under the header that stays: its title keeps to one line. */
@Composable
internal fun stayingHeight(): Dp {
    val status = WindowInsets.statusBars.asPaddingValues().calculateTopPadding()
    return status + ABOVE + with(LocalDensity.current) { maxOf(BAR, LineHeights.text3xl.toDp()) } + BELOW + SUNK_CORNER - TUCK
}

@Composable
internal fun rememberSunkTones(head: PageHead): HeaderTones {
    val c = LocalColors.current
    return remember(head.color, c) {
        val tone = c.pageTone(head)
        val on = inkOn(tone, c)
        val surface = Ok.mix(Color.Black, c.background, if (c.dark) 0.30f else 0.07f)
        HeaderTones(
            surface = surface,
            ink = c.foreground,
            quiet = c.mutedForeground.readOn(surface, c.foreground),
            tile = tone.readOn(on, if (on == c.foreground) c.background else c.foreground, SHOWS),
            mark = on,
            // The page's own colour, as the page below.
            button = c.background,
        )
    }
}

/** Fills with [color] down to the page's top edge, whose two round corners are left out at the bottom; they end [below] this. */
internal fun Modifier.sunkGround(color: Color, below: Dp = 0.dp): Modifier = drawWithCache {
    val r = SUNK_CORNER.toPx()
    val w = size.width
    val h = size.height + below.toPx()
    val path = Path().apply {
        lineTo(w, 0f)
        lineTo(w, h)
        arcTo(Rect(w - 2 * r, h - r, w, h + r), 0f, -90f, false)
        lineTo(r, h - r)
        arcTo(Rect(0f, h - r, 2 * r, h + r), -90f, -90f, false)
        close()
    }
    onDrawBehind { drawPath(path, color) }
}

/**
 * The header in [look]: icon and title in one line with the buttons, what the page is under them.
 * [aside]: how much of all but the title shows (the pill has its own). [cut]: the page's corners are in it.
 */
@Composable
internal fun SunkHeader(
    look: String,
    head: PageHead,
    t: HeaderTones,
    onView: (() -> Unit)?,
    viewMenu: (@Composable () -> Unit)?,
    modifier: Modifier = Modifier,
    title: Modifier = Modifier,
    name: Modifier = Modifier,
    aside: () -> Float = { 1f },
    cut: Boolean = true,
    onMore: () -> Unit,
) {
    val status = WindowInsets.statusBars.asPaddingValues().calculateTopPadding()
    Column(
        modifier
            .fillMaxWidth()
            .then(if (cut) Modifier.sunkGround(t.surface, TUCK) else Modifier)
            .padding(start = 16.dp, end = 12.dp, top = status + ABOVE, bottom = BELOW + if (cut) SUNK_CORNER - TUCK else 0.dp),
    ) {
        Row(Modifier.fillMaxWidth().heightIn(min = BAR), verticalAlignment = Alignment.CenterVertically) {
            SunkTitle(head, t, Modifier.weight(1f).then(title), name, lines = if (look == SUNK_STAYS) 1 else 2)
            Spacer(Modifier.width(8.dp))
            Row(Modifier.graphicsLayer { alpha = aside() }) { Buttons(t, onView, viewMenu, onMore, joined = true) }
        }
        // (One that stays is one line: its page has it, SunkSubtitle.)
        if (look != SUNK_STAYS) SunkSubtitle(head, t, Modifier.padding(start = TILE + TILE_GAP, top = 2.dp).graphicsLayer { alpha = aside() })
    }
}

@Composable
internal fun SunkSubtitle(head: PageHead, t: HeaderTones, modifier: Modifier) {
    if (head.subtitle != null) Txt(head.subtitle, Type.body, t.quiet, modifier.testTag("view-subtitle"), maxLines = 2)
}

/** The icon on its tile and the name, at [scale] (the pill's: [SUNK_PILL_SCALE]). */
@Composable
internal fun SunkTitle(head: PageHead, t: HeaderTones, modifier: Modifier, name: Modifier, lines: Int = 1, scale: Float = 1f) {
    Row(modifier, verticalAlignment = Alignment.CenterVertically) {
        Mark(head, t, TILE * scale, EnsydoTokens.radius.item * scale)
        Spacer(Modifier.width(TILE_GAP * scale))
        Txt(head.title, if (scale == 1f) TITLE else TITLE.copy(fontSize = TITLE.fontSize * scale, lineHeight = TITLE.lineHeight * scale), t.ink, name.weight(1f, fill = false), maxLines = lines)
        // @feature:share.view-link
        if (head.linkMark != null) {
            Spacer(Modifier.width(6.dp * scale))
            Ico(LucidePaths.Link2, head.linkMark, 20.dp * scale, modifier = Modifier.testTag("list-link-mark"), description = stringResource(R.string.sharelink_mark))
        }
    }
}
