package com.ensydo.nativeapp.ui

import androidx.compose.foundation.background
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.BoxScope
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.ColumnScope
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.runtime.Composable
import androidx.compose.runtime.CompositionLocalProvider
import androidx.compose.runtime.DisposableEffect
import androidx.compose.runtime.MutableState
import androidx.compose.runtime.staticCompositionLocalOf
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.RectangleShape
import androidx.compose.ui.layout.Layout
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.semantics.heading
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.style.TextAlign
import androidx.compose.ui.unit.Constraints
import androidx.compose.ui.unit.Dp
import androidx.compose.ui.unit.dp
import com.ensydo.nativeapp.ui.lucide.ChevronRight
import com.ensydo.nativeapp.ui.lucide.ExternalLink
import com.ensydo.nativeapp.ui.tokens.ControlsTouch
import com.ensydo.nativeapp.ui.tokens.FontWeights
import com.ensydo.nativeapp.ui.tokens.Radii

// Settings' groups, shared by every settings section (Appearance here, Account in ui/account/), so
// they all look the same.

/**
 * A group of settings (SettingsGroup.svelte): its name above (and where it applies, [scope]), its
 * rows on a surface a step lighter than the page (no outline, no lines), and a [note] below them. No [title]: the section's
 * heading names it.
 */
@Composable
internal fun Group(
    title: String?,
    scope: String? = null,
    modifier: Modifier = Modifier,
    note: String? = null,
    rows: @Composable ColumnScope.() -> Unit,
) {
    val c = LocalColors.current
    val shape = RoundedCornerShape(Radii.radiusPage)
    Column(modifier.padding(horizontal = 8.dp)) {
        if (title != null) Row(Modifier.padding(start = 16.dp, end = 16.dp, bottom = 6.dp), verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(8.dp)) {
            Txt(title, Type.meta.copy(fontWeight = FontWeights.fontMedium), c.mutedForeground, Modifier.weight(1f, fill = false).semantics { heading() }, maxLines = Int.MAX_VALUE)
            if (scope != null) {
                Txt(
                    scope,
                    Type.micro,
                    c.mutedForeground,
                    Modifier.clip(RoundedCornerShape(50)).background(c.fillQuiet).padding(horizontal = 8.dp, vertical = 1.dp).testTag("settings-scope"),
                )
            }
        }
        Column(
            Modifier.fillMaxWidth().clip(shape).background(c.item).padding(vertical = 4.dp),
            content = rows,
        )
        if (note != null) Txt(note, Type.meta, c.mutedForeground, Modifier.padding(start = 16.dp, end = 16.dp, top = 6.dp), maxLines = Int.MAX_VALUE)
    }
}

/** Where the page on top says what colour it is, when that isn't the app's: what rises behind the bottom bar has it (IslandLook.kt). */
internal val LocalPageGround = staticCompositionLocalOf<MutableState<Color?>?> { null }

/** A page of items on surfaces of their own (Settings' [Group]s, neutral list groups): grey in the light, so their white shows. */
@Composable
internal fun GreyPage(on: Boolean = true, content: @Composable BoxScope.() -> Unit) {
    val c = LocalColors.current
    val under = if (on) c.greyPage else c
    val told = LocalPageGround.current
    if (on && told != null) DisposableEffect(told, under) {
        told.value = under.background
        onDispose { if (told.value == under.background) told.value = null }
    }
    CompositionLocalProvider(LocalColors provides under) {
        Box(if (on) Modifier.fillMaxSize().background(under.background) else Modifier.fillMaxSize(), content = content)
    }
}

/**
 * Settings' pages: on grey, and a pull down from the top opens no search, as on the web (Settings
 * has a search of its own; the pull is the views').
 */
@Composable
internal fun SettingsFrame(content: @Composable BoxScope.() -> Unit) =
    CompositionLocalProvider(LocalPullSearch provides null) { GreyPage(content = content) }

/** A row's action: a small quiet button (no outline: nothing in Settings has one). */
@Composable
internal fun QuietAction(text: String, tag: String, enabled: Boolean = true, modifier: Modifier = Modifier, destructive: Boolean = false, onClick: () -> Unit) {
    val c = LocalColors.current
    val shape = RoundedCornerShape(Radii.radiusControl)
    PressBox(
        onClick = onClick,
        enabled = enabled,
        modifier = modifier
            .heightIn(min = ControlsTouch.controlSm)
            .testTag(tag),
        shape = shape,
        fill = c.fillQuiet,
    ) {
        val color = when {
            !enabled -> c.mutedForeground
            destructive -> c.destructive
            else -> c.foreground
        }
        Txt(text, Type.rowMedium, color, Modifier.padding(horizontal = 12.dp, vertical = 2.dp), maxLines = 2, align = wrappedAlign())
    }
}

/**
 * A row with its [action] at the end, the [label] wrapping beside it. Where that would break the
 * label within a word (large text, a long button), the action goes under it.
 */
@Composable
internal fun ActionRow(modifier: Modifier = Modifier, vertical: Dp = 6.dp, label: @Composable () -> Unit, action: @Composable () -> Unit) {
    Layout(
        contents = listOf(label, action),
        modifier.fillMaxWidth().heightIn(min = ControlsTouch.control).padding(horizontal = 16.dp, vertical = vertical),
    ) { (labels, actions), constraints ->
        val text = labels.first()
        val button = actions.first()
        val width = constraints.maxWidth
        val between = 12.dp.roundToPx()
        val loose = constraints.copy(minWidth = 0, minHeight = 0)
        val left = width - between - button.maxIntrinsicWidth(Constraints.Infinity)
        val beside = left >= text.minIntrinsicWidth(Constraints.Infinity)
        val b = button.measure(loose)
        val t = text.measure(if (beside) loose.copy(maxWidth = width - between - b.width) else loose)
        val under = 6.dp.roundToPx()
        val height = maxOf(if (beside) maxOf(t.height, b.height) else t.height + under + b.height, constraints.minHeight)
        layout(width, height) {
            if (beside) {
                t.placeRelative(0, (height - t.height) / 2)
                b.placeRelative(width - b.width, (height - b.height) / 2)
            } else {
                t.placeRelative(0, 0)
                b.placeRelative(width - b.width, t.height + under)
            }
        }
    }
}

/** A row that leads somewhere: its [icon] (or none), its name and a line below, and ↗ ([out]: the browser) or ›. */
@Composable
internal fun LinkRow(label: String, desc: String, tag: String, icon: List<String>? = null, out: Boolean = true, onClick: () -> Unit) {
    val c = LocalColors.current
    PressBox(
        onClick = onClick,
        modifier = Modifier.fillMaxWidth().heightIn(min = ControlsTouch.control).testTag(tag),
        shape = RectangleShape,
        contentAlignment = Alignment.CenterStart,
    ) {
        Row(
            Modifier.padding(horizontal = 16.dp, vertical = 10.dp),
            verticalAlignment = Alignment.CenterVertically,
            horizontalArrangement = Arrangement.spacedBy(12.dp),
        ) {
            if (icon != null) Ico(icon, c.mutedForeground, 18.dp)
            Column(Modifier.weight(1f), verticalArrangement = Arrangement.spacedBy(2.dp)) {
                Txt(label, Type.rowMedium, c.foreground, maxLines = Int.MAX_VALUE)
                Txt(desc, Type.meta, c.mutedForeground, maxLines = Int.MAX_VALUE)
            }
            Ico(if (out) LucidePaths.ExternalLink else LucidePaths.ChevronRight, c.mutedForeground, 16.dp)
        }
    }
}

/**
 * A row's name and its value: the value at the end, and the name wraps beside it. Where that leaves
 * the name less than half the row (large text, a long value), the value goes under it.
 */
@Composable
internal fun TitleAndValue(modifier: Modifier = Modifier, gap: Dp, title: @Composable () -> Unit, value: @Composable () -> Unit) {
    Layout(contents = listOf(title, value), modifier) { (titles, values), constraints ->
        val name = titles.first()
        val set = values.firstOrNull()
        val width = constraints.maxWidth
        val between = gap.roundToPx()
        val loose = constraints.copy(minWidth = 0, minHeight = 0)
        val wanted = set?.maxIntrinsicWidth(Constraints.Infinity) ?: 0
        val beside = set == null || wanted + between + minOf(name.maxIntrinsicWidth(Constraints.Infinity), width / 2) <= width
        val v = set?.measure(loose)
        val n = name.measure(if (beside && v != null) loose.copy(maxWidth = width - v.width - between) else loose)
        val under = 2.dp.roundToPx()
        val height = if (beside) maxOf(n.height, v?.height ?: 0) else n.height + under + v!!.height
        layout(width, maxOf(height, constraints.minHeight)) {
            if (beside) {
                n.placeRelative(0, (height - n.height) / 2)
                v?.placeRelative(width - v.width, (height - v.height) / 2)
            } else {
                n.placeRelative(0, 0)
                v!!.placeRelative(0, n.height + under)
            }
        }
    }
}
