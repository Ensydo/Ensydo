package com.ensydo.nativeapp.ui

import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.shape.CornerSize
import androidx.compose.material3.FilledTonalIconButton
import androidx.compose.material3.IconButtonDefaults
import androidx.compose.runtime.Composable
import androidx.compose.runtime.CompositionLocalProvider
import androidx.compose.runtime.Immutable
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
import androidx.compose.ui.draw.drawBehind
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.Shape
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.res.stringResource
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.TextStyle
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
 * The parts of a page's header (ui/SunkHeader.kt): its colours, icon, line under the title, buttons
 * and filters.
 */

/**
 * A header's colours: its surface, its text and its buttons ([button]; those beside
 * the title may have an [action] of their own, and [lift] of the islands' shadow, 0 to 1). What's
 * [chosen] on it, a view or a filter, is as they are, and shows where they have no ground too.
 */
@Immutable
internal class HeaderTones(val surface: Color, val ink: Color, val quiet: Color, val button: Color, val action: Color = button, val lift: Float = 0f, val chosen: Color = action, val chosenLift: Float = lift)

/** The header [filters][HeaderFilters] are on, whose colours they take; null: they're on the page. */
internal val LocalFilterGround = staticCompositionLocalOf<HeaderTones?> { null }

/** The page's filters on a header's ground. */
@Composable
internal fun HeaderFilters(t: HeaderTones, filters: @Composable () -> Unit) = CompositionLocalProvider(LocalFilterGround provides t, content = filters)

/**
 * The page's icon as the list tree draws it, larger: an area's on a square in its colour
 * ([AreaMark]), a list's or a view's plain in its colour ([ListMark]'s glyph).
 */
@Composable
internal fun HeadMark(head: PageHead, size: Dp) {
    val glyph = head.emoji?.let { ListGlyph.Emoji(it) } ?: ListGlyph.Lucide(head.icon)
    // (The tree's corner, at this size.)
    val corner = Radii.radiusSm * (size / BrowseEdge.MARK)
    if (head.area == null) GlyphMark(glyph, head.color, size) else AreaMark(head.area.color, glyph, size, corner)
}

/**
 * What the page is, under its title. One that opens something ([PageHead.onSubtitle]) has a chevron
 * and a finger's room, which reaches over the empty space below its line instead of adding to it.
 */
// @feature:habits.sidebar
@Composable
internal fun Subtitle(head: PageHead, style: TextStyle, ink: Color, modifier: Modifier) {
    val text = head.subtitle ?: return
    val open = head.onSubtitle
    if (open == null) {
        Txt(text, style, ink, modifier.testTag("view-subtitle"), maxLines = 2)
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
        Txt(text, style, ink, Modifier.weight(1f, fill = false), maxLines = 2)
        Spacer(Modifier.width(4.dp))
        Ico(LucidePaths.ChevronDown, ink, 16.dp)
    }
}

/** How far a tappable subtitle's area reaches over what's below it (not above it: a title that stays covers that). */
private val SUBTITLE_BELOW = 28.dp

internal val TITLE = Type.title.copy(fontSize = TextSizes.text3xl, lineHeight = LineHeights.text3xl)

/** One of a header's buttons; [menu] opens at it (a `DropdownMenu` its caller keeps open). */
class HeadButton(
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

/** Search: the page's own, which turns into its field ([LocalHeadSearch]), else the app's ([LocalPageSearch]). */
@Composable
internal fun searchButton(tag: String = "page-search"): HeadButton? {
    LocalHeadSearch.current?.let { return headButton(LucidePaths.Search, it.placeholder, tag, onClick = it::show) }
    val onSearch = LocalPageSearch.current ?: return null
    return headButton(LucidePaths.Search, stringResource(R.string.view_search), tag, onClick = onSearch)
}

/** A page's buttons: search, View (when the page has it), its own + ([add]) and ⋮ (when it has entries: [onMore]). */
@Composable
internal fun pageButtons(onView: (() -> Unit)?, viewMenu: (@Composable () -> Unit)?, onMore: (() -> Unit)?, add: HeadButton? = null): List<HeadButton> =
    listOfNotNull(
        searchButton(),
        onView?.let { headButton(LucidePaths.Settings2, stringResource(R.string.view_options), "view-options", viewMenu, Guide.VIEW, it) },
        add,
        onMore?.let { headButton(LucidePaths.EllipsisVertical, stringResource(R.string.more), "more", onClick = it) },
    )

/** [alpha] of the [shadow] round a pill of [size] at [at], not under it: a see-through one would show it. */
internal fun DrawScope.drawLift(shadow: List<ShadowLayer>, at: Offset, size: Size, alpha: Float) {
    if (alpha <= 0f) return
    val pill = Path().apply { addRoundRect(RoundRect(Rect(at, size), CornerRadius(size.height / 2f))) }
    clipPath(pill, ClipOp.Difference) { drawShadowLayers(shadow, at, size, size.height / 2f, alpha = alpha) }
}

/** A header's [buttons], as Material's tonal ones, joined into one group. */
@Composable
internal fun Buttons(t: HeaderTones, buttons: List<HeadButton>) {
    val inner = CornerSize(EnsydoTokens.radius.segment)
    val shadow = LocalColors.current.shadowIsland
    // One shadow round the group, not between its buttons: there it would be a line.
    val lifted = if (t.lift <= 0f) Modifier else Modifier.drawBehind { drawLift(shadow, Offset.Zero, size, t.lift) }
    Row(lifted, horizontalArrangement = Arrangement.spacedBy(2.dp)) {
        buttons.forEachIndexed { i, b ->
            val start = if (i > 0) inner else CircleShape.topStart
            val end = if (i < buttons.lastIndex) inner else CircleShape.topEnd
            HeaderAction(b, t.ink, t.action, CircleShape.copy(topStart = start, bottomStart = start, topEnd = end, bottomEnd = end))
        }
    }
}

/** The button of every page header: 44 dp with a 20 dp icon, its menu at it. Without a [fill] it's only its icon. */
@Composable
internal fun HeaderAction(button: HeadButton, ink: Color, fill: Color = Color.Transparent, shape: Shape = CircleShape) {
    Box {
        FilledTonalIconButton(
            onClick = button.onClick,
            shape = shape,
            colors = IconButtonDefaults.filledTonalIconButtonColors(containerColor = fill, contentColor = ink),
            modifier = Modifier.size(BAR)
                .guideAnchor(button.anchor).testTag(button.tag).semantics { contentDescription = button.label },
        ) {
            button.icon(ink)
        }
        button.menu?.invoke()
    }
}
