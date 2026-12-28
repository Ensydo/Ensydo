package com.ensydo.nativeapp.ui

import androidx.compose.foundation.focusable
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.verticalScroll
import androidx.compose.runtime.derivedStateOf
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.semantics.paneTitle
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
import androidx.compose.ui.res.stringResource
import androidx.compose.ui.semantics.heading
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.unit.Constraints
import androidx.compose.ui.unit.Dp
import androidx.compose.ui.unit.dp
import com.ensydo.nativeapp.R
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
        if (title != null) GroupTitle(title, scope)
        Column(
            Modifier.fillMaxWidth().clip(shape).background(c.item).padding(vertical = 4.dp),
            content = rows,
        )
        if (note != null) Txt(note, Type.meta, c.mutedForeground, Modifier.padding(start = 16.dp, end = 16.dp, top = 6.dp), maxLines = Int.MAX_VALUE)
    }
}

/** A group's name above it, and where it applies ([scope]). */
@Composable
private fun GroupTitle(title: String, scope: String? = null) {
    val c = LocalColors.current
    Row(Modifier.padding(start = 16.dp, end = 16.dp, bottom = 6.dp), verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(8.dp)) {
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
    if (on) LocalPageGrounds.current?.Tells(under.background)
    CompositionLocalProvider(LocalColors provides under) {
        Box(if (on) Modifier.fillMaxSize().background(under.background) else Modifier.fillMaxSize(), content = content)
    }
}

/**
 * Settings' pages: on grey, and a pull down from the top opens no search, as on the web (Settings
 * has a search of its own; the pull is the views'). Rows ripple under the finger ([LocalRipples]).
 */
@Composable
internal fun SettingsFrame(content: @Composable BoxScope.() -> Unit) =
    CompositionLocalProvider(LocalPullSearch provides null, LocalRipples provides true) { GreyPage(content = content) }

/** A settings page's sheet opened from outside its [SettingsFrame]: its rows ripple, too. */
@Composable
internal fun Rippled(content: @Composable () -> Unit) = CompositionLocalProvider(LocalRipples provides true, content = content)

/** How tall a row is at least, with a [second] line or without: on Settings' pages Android's own, where the whole row is tapped. */
@Composable
internal fun rowHeight(second: Boolean): Dp = when {
    !LocalRipples.current -> ControlsTouch.control
    second -> 64.dp
    else -> 56.dp
}

/** A setting's name and controls straight on the page, no surface around them: a switcher that stands alone (Theme). */
@Composable
internal fun BareGroup(title: String, modifier: Modifier = Modifier, content: @Composable ColumnScope.() -> Unit) {
    Column(modifier.fillMaxWidth().padding(horizontal = 8.dp)) {
        GroupTitle(title)
        Column(Modifier.padding(horizontal = 8.dp), content = content)
    }
}

/**
 * A row that does something: the whole of it is the button, its words in the action's colour (red:
 * [destructive]), with an optional [desc] below. A row that leads somewhere is [OpenRow].
 */
@Composable
internal fun ActionItem(
    text: String,
    tag: String,
    modifier: Modifier = Modifier,
    enabled: Boolean = true,
    destructive: Boolean = false,
    desc: String? = null,
    onClick: () -> Unit,
) {
    val c = LocalColors.current
    val color = when {
        !enabled -> c.mutedForeground
        destructive -> c.destructive
        else -> c.primaryText
    }
    Column(
        modifier.fillMaxWidth().heightIn(min = rowHeight(desc != null)).rowTap(enabled = enabled, onClick = onClick).testTag(tag).padding(horizontal = 16.dp, vertical = 10.dp),
        verticalArrangement = Arrangement.spacedBy(2.dp, Alignment.CenterVertically),
    ) {
        Txt(text, Type.rowMedium, color, maxLines = Int.MAX_VALUE)
        if (desc != null) Txt(desc, Type.meta, c.mutedForeground, maxLines = Int.MAX_VALUE)
    }
}

/**
 * A row about one thing, the whole of it a button that does [word] (said at its end) to it: a check's
 * Fix, a device's Log out. [row] tags the row, [tag] the button. The word goes under where it doesn't fit.
 */
@Composable
internal fun WordRow(
    word: String,
    tag: String,
    modifier: Modifier = Modifier,
    enabled: Boolean = true,
    destructive: Boolean = false,
    leading: (@Composable () -> Unit)? = null,
    onClick: () -> Unit,
    words: @Composable () -> Unit,
) {
    val c = LocalColors.current
    val color = when {
        !enabled -> c.mutedForeground
        destructive -> c.destructive
        else -> c.primaryText
    }
    Box(modifier) {
        Row(
            Modifier.fillMaxWidth().heightIn(min = rowHeight(true)).rowTap(enabled = enabled, label = word, onClick = onClick).testTag(tag).padding(horizontal = 16.dp, vertical = 10.dp),
            verticalAlignment = Alignment.CenterVertically,
            horizontalArrangement = Arrangement.spacedBy(12.dp),
        ) {
            leading?.invoke()
            TitleAndValue(Modifier.weight(1f), gap = 12.dp, title = words) { Txt(word, Type.rowMedium, color, maxLines = 2) }
        }
    }
}

/** The main button of a group, in its card's full width under what it's about. */
internal val GROUP_BUTTON = Modifier.padding(start = 16.dp, end = 16.dp, top = 6.dp, bottom = 10.dp).fillMaxWidth()

/**
 * The app's one question, in a sheet ([title] null: [text] is all of it): what happens, the main button
 * [action] across it (red where something is lost) and Cancel under it. Back, a pull down and a tap
 * beside it are Cancel, too; it rides down before [onCancel] hears of it. [dialog] is all of it, [yes] and
 * [no] the buttons. [ready]: [text] is all there is to say. [busy]: the answer is on its way, nothing
 * can be tapped. [secure]: it asks for a secret, so it stays out of screenshots. [other]: a second way, between the two. [more] comes under the text (a choice that goes with it).
 */
@Composable
internal fun ConfirmSheet(
    tag: String,
    title: String?,
    text: String?,
    /** Null: nothing to do about it, only [cancel]. */
    action: String?,
    onConfirm: () -> Unit,
    onCancel: () -> Unit,
    yes: String = "$tag-confirm",
    ready: Boolean = true,
    destructive: Boolean = true,
    cancel: String = stringResource(R.string.action_cancel),
    no: String = "$tag-cancel",
    dialog: String = "$tag-dialog",
    busy: Boolean = false,
    secure: Boolean = false,
    other: OtherAnswer? = null,
    more: @Composable ColumnScope.() -> Unit = {},
) {
    var up by remember { mutableStateOf(true) }
    val close = { if (!busy) up = false }
    EnsydoSheet(visible = up, onDismiss = close, secure = secure, onGone = onCancel) {
        // Large text on a small phone: the words scroll (Tab stops at them then, for Page Down), the buttons stay in sight.
        val scroll = rememberScrollState()
        val scrolls by remember { derivedStateOf { scroll.maxValue in 1..<Int.MAX_VALUE } }
        Column(Modifier.weight(1f, fill = false).fillMaxWidth().semantics { if (title == null && text != null) paneTitle = text }.testTag(dialog)) {
            Column(Modifier.weight(1f, fill = false).verticalScroll(scroll).focusable(enabled = scrolls)) {
                if (title != null) SheetHead(title, lines = Int.MAX_VALUE)
                if (text != null) Txt(text, Type.body, LocalColors.current.mutedForeground, Modifier.fillMaxWidth().padding(start = 20.dp, end = 20.dp, bottom = 12.dp).testTag("$tag-text"), maxLines = Int.MAX_VALUE)
                more()
            }
            if (action != null) PrimaryButton(action, yes, enabled = ready && !busy, destructive = destructive) { if (up) onConfirm() }
            if (other != null) SecondaryButton(other.label, other.tag, enabled = !busy, lines = 2, destructive = other.destructive) { if (up) other.onPick() }
            TextAction(
                cancel, no, Modifier.align(Alignment.CenterHorizontally).padding(bottom = 8.dp),
                enabled = !busy, style = Type.rowMedium, color = LocalColors.current.foreground, onClick = close,
            )
        }
    }
}

/** A [ConfirmSheet]'s second way. */
internal class OtherAnswer(val label: String, val tag: String, val destructive: Boolean = false, val onPick: () -> Unit)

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

/** A row that leads somewhere: its [icon] (or none), its name and a line below, and ↗ ([out]: the browser) or ›. */
@Composable
internal fun LinkRow(label: String, desc: String, tag: String, icon: List<String>? = null, out: Boolean = true, onClick: () -> Unit) {
    val c = LocalColors.current
    PressBox(
        onClick = onClick,
        modifier = Modifier.fillMaxWidth().heightIn(min = rowHeight(true)).testTag(tag),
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
