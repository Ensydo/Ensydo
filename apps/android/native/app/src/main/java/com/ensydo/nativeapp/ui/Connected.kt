package com.ensydo.nativeapp.ui

import androidx.compose.animation.core.animateFloatAsState
import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.interaction.MutableInteractionSource
import androidx.compose.foundation.interaction.collectIsFocusedAsState
import androidx.compose.foundation.interaction.collectIsPressedAsState
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.BoxWithConstraints
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.selection.selectable
import androidx.compose.foundation.selection.selectableGroup
import androidx.compose.foundation.selection.toggleable
import androidx.compose.foundation.shape.CornerSize
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.remember
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.geometry.Size
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.TextStyle
import androidx.compose.ui.unit.Density
import androidx.compose.ui.unit.Dp
import androidx.compose.ui.unit.dp
import com.ensydo.nativeapp.ui.tokens.ControlsTouch
import com.ensydo.nativeapp.ui.tokens.Radii

/*
 * Android's connected buttons (Material 3 Expressive's connected button group, not yet in the
 * material3 this app is on): choices close together, grey, with round ends; what's picked turns
 * into a pill in the state ink. No outlines. For choices on one line; ones that wrap are
 * [ChoiceChip]s.
 */

/** Between two connected buttons. */
internal val CONNECTED_GAP = 2.dp

/** One button of a [ConnectedRow]: [tag] its test tag, [spoken] what a screen reader says for a short [label]. */
internal class Connected(val label: String, val on: Boolean, val tag: String, val spoken: String? = null)

/**
 * A row of connected buttons over the whole width, in equal parts: one of them picked, or with
 * [many] any number. Their words are never cut (as [SegmentRow]'s). [onPick] gets the index; the
 * one already picked sends nothing, unless [many].
 */
@Composable
internal fun ConnectedRow(
    options: List<Connected>,
    tag: String,
    modifier: Modifier = Modifier,
    many: Boolean = false,
    onPick: (Int) -> Unit,
) {
    BoxWithConstraints(modifier.fillMaxWidth()) {
        val (style, pad) = fitWords(options.map { it.label }, Type.row, (maxWidth - CONNECTED_GAP * (options.size - 1)) / options.size)
        Row(
            Modifier.fillMaxWidth().then(if (many) Modifier else Modifier.selectableGroup()).testTag(tag),
            horizontalArrangement = Arrangement.spacedBy(CONNECTED_GAP),
        ) {
            options.forEachIndexed { i, o ->
                ConnectedButton(o, i == 0, i == options.lastIndex, Modifier.weight(1f), many, style, pad) { if (many || !o.on) onPick(i) }
            }
        }
    }
}

/** One connected button, for a row that lays them out itself (one that scrolls): [first] and [last] have the round ends. */
@Composable
internal fun ConnectedButton(
    option: Connected,
    first: Boolean,
    last: Boolean,
    modifier: Modifier = Modifier,
    many: Boolean = false,
    style: TextStyle = Type.row,
    pad: Dp = 14.dp,
    onClick: () -> Unit,
) {
    val c = LocalColors.current
    val on = option.on
    val round by animateFloatAsState(if (on) 1f else 0f, LocalMotion.current.tween(EnsydoTokens.duration.quick, easing = Ease.Out), label = "connected")
    val start = PartRound(if (first) 1f else round)
    val end = PartRound(if (last) 1f else round)
    val source = remember { MutableInteractionSource() }
    val down by source.collectIsPressedAsState()
    // Only a keyboard focuses it: a finger never does.
    val focused by source.collectIsFocusedAsState()
    val shape = RoundedCornerShape(topStart = start, topEnd = end, bottomEnd = end, bottomStart = start)
    Box(
        modifier
            .heightIn(min = ControlsTouch.control)
            .clip(shape)
            .background(if (on) c.state.copy(alpha = if (down) 0.85f else 1f) else if (down) c.accent else c.fillQuiet)
            .then(if (focused) Modifier.border(2.dp, c.primary, shape) else Modifier)
            .then(
                if (many) Modifier.toggleable(on, source, null, role = Role.Checkbox) { onClick() }
                else Modifier.selectable(on, source, null, role = Role.RadioButton, onClick = onClick),
            )
            .semantics { option.spoken?.let { contentDescription = it } }
            .testTag(option.tag)
            .padding(horizontal = pad, vertical = 8.dp),
        contentAlignment = Alignment.Center,
    ) { Txt(option.label, style, if (on) c.stateForeground else c.foreground) }
}

/** A corner between a connected button's inner one (0) and fully round (1), whatever its height. */
private data class PartRound(val part: Float) : CornerSize {
    override fun toPx(shapeSize: Size, density: Density): Float {
        val inner = with(density) { Radii.radiusMd.toPx() }
        return inner + (shapeSize.minDimension / 2 - inner) * part
    }
}
