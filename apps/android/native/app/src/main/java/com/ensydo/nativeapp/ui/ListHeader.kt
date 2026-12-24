package com.ensydo.nativeapp.ui

import androidx.compose.animation.core.LinearEasing
import androidx.compose.animation.core.animateFloatAsState
import androidx.compose.foundation.background
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.WindowInsets
import androidx.compose.foundation.layout.asPaddingValues
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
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
import androidx.compose.runtime.Immutable
import androidx.compose.runtime.remember
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.drawBehind
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.Shape
import androidx.compose.ui.graphics.luminance
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.res.stringResource
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.heading
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.style.TextAlign
import androidx.compose.ui.unit.Dp
import androidx.compose.ui.unit.dp
import com.ensydo.nativeapp.R
import com.ensydo.nativeapp.ui.lucide.EllipsisVertical
import com.ensydo.nativeapp.ui.lucide.Search
import com.ensydo.nativeapp.ui.lucide.Settings2
import com.ensydo.nativeapp.ui.tokens.LineHeights
import com.ensydo.nativeapp.ui.tokens.TextSizes

/*
 * The header that scrolls away (P8CiNqqg, DevSwitches.ListHeader): large, rounded and flat, in the
 * page's colour, with Material's own tonal buttons; no pill takes its place. Its looks are the
 * switch's options. D to F are one header, the owner's, that differs in what it does on scroll: ui/SunkHeader.kt.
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

/** A header's colours: its surface, its text, its icon's tile ([mark] on it) and its buttons. */
@Immutable
internal class HeaderTones(val surface: Color, val ink: Color, val quiet: Color, val tile: Color, val mark: Color, val button: Color)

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
        HeaderTones(surface, on, on, tile, on, tile)
    } else {
        HeaderTones(tint(0.14f, 0.20f), c.foreground, Ok.mix(c.foreground, tone, 0.7f).readOn(tint(0.14f, 0.20f), c.foreground), tone.readOn(on, away, SHOWS), on, tint(0.28f, 0.36f))
    }
}

/** The page's header in [look], the list's first item: [head]'s icon, title and line, the View button when there's one, and ⋮. */
@Composable
internal fun FlatHeader(look: String, head: PageHead, onView: (() -> Unit)?, viewMenu: (@Composable () -> Unit)?, onMore: () -> Unit) {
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
                .padding(start = 20.dp, end = 12.dp, top = status + 8.dp, bottom = 18.dp),
        ) {
            Row(Modifier.fillMaxWidth().heightIn(min = 44.dp), verticalAlignment = Alignment.CenterVertically) {
                Mark(head, t, 40.dp, EnsydoTokens.radius.item)
                Spacer(Modifier.weight(1f))
                Buttons(t, onView, viewMenu, onMore)
            }
            Title(head, t, Modifier.padding(top = 10.dp, end = 8.dp))
        }
        // One solid card in the page's colour.
        "B" -> Row(
            Modifier
                .padding(start = 12.dp, end = 12.dp, top = status + 6.dp, bottom = 12.dp)
                .fillMaxWidth()
                .background(t.surface, RoundedCornerShape(island))
                .heightIn(min = 76.dp)
                .padding(start = 16.dp, end = 12.dp, top = 12.dp, bottom = 12.dp),
            verticalAlignment = Alignment.CenterVertically,
        ) {
            // (The card's corner less the padding round the tile.)
            Mark(head, t, 44.dp, EnsydoTokens.radius.item)
            Spacer(Modifier.width(12.dp))
            Title(head, t, Modifier.weight(1f))
            Spacer(Modifier.width(8.dp))
            Buttons(t, onView, viewMenu, onMore)
        }
        // A centred card: the icon large over the title, the buttons in its corner.
        else -> Box(
            Modifier
                .padding(start = 12.dp, end = 12.dp, top = status + 6.dp, bottom = 12.dp)
                .fillMaxWidth()
                .background(t.surface, RoundedCornerShape(island)),
        ) {
            Column(Modifier.fillMaxWidth().padding(start = 20.dp, end = 20.dp, top = 24.dp, bottom = 20.dp), horizontalAlignment = Alignment.CenterHorizontally) {
                Mark(head, t, 56.dp, EnsydoTokens.radius.card)
                Title(head, t, Modifier.padding(top = 10.dp), TextAlign.Center)
            }
            Box(Modifier.align(Alignment.TopEnd).padding(8.dp)) { Buttons(t, onView, viewMenu, onMore, joined = true) }
        }
    }
}

@Composable
internal fun Mark(head: PageHead, t: HeaderTones, size: Dp, corner: Dp) {
    Box(Modifier.size(size).background(t.tile, RoundedCornerShape(corner)), contentAlignment = Alignment.Center) {
        GlyphMark(head.emoji?.let { ListGlyph.Emoji(it) } ?: ListGlyph.Lucide(head.icon), t.mark, size / 2)
    }
}

/** The title, two lines at most, and what the page is under it. */
@Composable
private fun Title(head: PageHead, t: HeaderTones, modifier: Modifier, align: TextAlign = TextAlign.Unspecified) {
    Column(modifier, horizontalAlignment = if (align == TextAlign.Center) Alignment.CenterHorizontally else Alignment.Start) {
        Txt(head.title, TITLE, t.ink, Modifier.testTag("list-title").semantics { heading() }, maxLines = 2, align = align)
        if (head.subtitle != null) Txt(head.subtitle, Type.body, t.quiet, Modifier.padding(top = 2.dp).testTag("view-subtitle"), maxLines = 2, align = align)
    }
}

internal val TITLE = Type.title.copy(fontSize = TextSizes.text3xl, lineHeight = LineHeights.text3xl)

/** Search (when every page has it, [LocalPageSearch]), View (when the page has it) and ⋮, as Material's tonal buttons: circles, or [joined] into one group. */
@Composable
internal fun Buttons(t: HeaderTones, onView: (() -> Unit)?, viewMenu: (@Composable () -> Unit)?, onMore: () -> Unit, joined: Boolean = false) {
    val onSearch = LocalPageSearch.current
    val inner = CornerSize(EnsydoTokens.radius.segment)
    fun shape(first: Boolean, last: Boolean): Shape {
        val start = if (joined && !first) inner else CircleShape.topStart
        val end = if (joined && !last) inner else CircleShape.topEnd
        return CircleShape.copy(topStart = start, bottomStart = start, topEnd = end, bottomEnd = end)
    }
    Row(horizontalArrangement = Arrangement.spacedBy(if (joined) 2.dp else 8.dp)) {
        if (onSearch != null) HeaderAction(LucidePaths.Search, stringResource(R.string.view_search), "page-search", t, shape(first = true, last = false), onSearch)
        if (onView != null) {
            Box {
                HeaderAction(LucidePaths.Settings2, stringResource(R.string.view_options), "view-options", t, shape(first = onSearch == null, last = false), onView)
                viewMenu?.invoke()
            }
        }
        HeaderAction(LucidePaths.EllipsisVertical, stringResource(R.string.more), "more", t, shape(first = onSearch == null && onView == null, last = true), onMore)
    }
}

@Composable
private fun HeaderAction(icon: List<String>, label: String, tag: String, t: HeaderTones, shape: Shape, onClick: () -> Unit) {
    FilledTonalIconButton(
        onClick = onClick,
        shape = shape,
        colors = IconButtonDefaults.filledTonalIconButtonColors(containerColor = t.button, contentColor = t.ink),
        modifier = Modifier.size(44.dp).testTag(tag).semantics { contentDescription = label },
    ) {
        Ico(icon, t.ink, 20.dp)
    }
}

/** The page's colour behind the status bar once the header has gone, so rows never run under the clock; it [fades] in over a darker header. */
@Composable
internal fun StatusGround(fades: Boolean, gone: () -> Boolean) {
    val status = WindowInsets.statusBars.asPaddingValues().calculateTopPadding()
    if (fades) {
        val shown = animateFloatAsState(if (gone()) 1f else 0f, LocalMotion.current.tween(EnsydoTokens.duration.quick, easing = LinearEasing), label = "statusGround")
        val c = LocalColors.current.background
        return Spacer(Modifier.fillMaxWidth().height(status).drawBehind { if (shown.value > 0f) drawRect(c, alpha = shown.value) }.then(if (gone()) Modifier.testTag("status-ground") else Modifier))
    }
    if (gone()) Spacer(Modifier.fillMaxWidth().height(status).background(LocalColors.current.background).testTag("status-ground"))
}
