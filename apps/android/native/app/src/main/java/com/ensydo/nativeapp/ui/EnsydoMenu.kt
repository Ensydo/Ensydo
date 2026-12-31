package com.ensydo.nativeapp.ui

import androidx.compose.foundation.background
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.ColumnScope
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.widthIn
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material3.DropdownMenu
import androidx.compose.material3.DropdownMenuItem
import androidx.compose.runtime.Composable
import androidx.compose.runtime.CompositionLocalProvider
import androidx.compose.runtime.remember
import androidx.compose.runtime.staticCompositionLocalOf
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.draw.drawBehind
import androidx.compose.ui.geometry.Offset
import androidx.compose.ui.geometry.Rect
import androidx.compose.ui.geometry.Size
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.Outline
import androidx.compose.ui.graphics.Shape
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.semantics.selected
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.semantics.testTagsAsResourceId
import androidx.compose.ui.unit.Density
import androidx.compose.ui.unit.LayoutDirection
import androidx.compose.ui.unit.dp
import com.ensydo.nativeapp.ui.tokens.Radii

/** Closes the menu a row is in. */
private val LocalMenuClose = staticCompositionLocalOf<() -> Unit> { {} }

/**
 * Every dropdown of the app (HSqwpl8L): stock M3's, on the one ground, with the one corner, shadow and
 * least width, wherever it opens. In the dark it's a step lighter than a sheet, so it shows on one; in
 * the light white, on a grey sheet too. Its rows are [EnsydoMenuItem]s; a [MenuLine] sets the one that
 * deletes, always the last, apart from the rest. One about words in the field being written in
 * [keepsField]: that field left, a change from another device it held back would move them.
 */
@Composable
internal fun EnsydoMenu(open: Boolean, onClose: () -> Unit, modifier: Modifier = Modifier, keepsField: Boolean = false, content: @Composable ColumnScope.() -> Unit) {
    if (open && !keepsField) OwnWindow()
    val c = LocalColors.current.plain
    val ground = if (c.dark) c.greySheet.item else c.popover
    val shape = RoundedCornerShape(Radii.radiusXl)
    // The islands' shadow, shorter: a popup's window has 16 dp around it for one, and cuts what goes on.
    val shadow = remember(c) { c.shadowIsland.let { (near, far) -> listOf(near, far.copy(dy = 4.dp, blur = 13.dp)) } }
    DropdownMenu(
        expanded = open,
        onDismissRequest = onClose,
        modifier = Modifier
            .drawBehind { drawShadowLayers(shadow, Offset.Zero, size, Radii.radiusXl.toPx()) }
            .clip(shape)
            .background(ground)
            .semantics { testTagsAsResourceId = true }
            .widthIn(min = MENU_WIDTH)
            .then(modifier),
        // M3 cuts its content at its shape: this one leaves room for our own shadow around it.
        shape = ShadowRoom,
        containerColor = Color.Transparent,
        tonalElevation = 0.dp,
        shadowElevation = 0.dp,
    ) {
        // (The popover is drawn plain: on a grey sheet its texts would be the grey's.)
        CompositionLocalProvider(LocalColors provides c, LocalMenuClose provides onClose) { content() }
    }
}

/** A row of an [EnsydoMenu]: a tap closes the menu, unless it [stays], and does [onClick]. */
@Composable
internal fun EnsydoMenuItem(
    label: String,
    tag: String,
    modifier: Modifier = Modifier,
    icon: List<String>? = null,
    /** A choice, and whether it's the one picked now: with a check at its end. */
    picked: Boolean? = null,
    destructive: Boolean = false,
    enabled: Boolean = true,
    stays: Boolean = false,
    /** Under the label, quiet. */
    note: String? = null,
    strong: Boolean = false,
    lines: Int = 2,
    /** In place of [icon]: a list's own mark, a flag. */
    lead: (@Composable () -> Unit)? = null,
    /** In place of the check. */
    end: (@Composable () -> Unit)? = null,
    onClick: () -> Unit,
) {
    val c = LocalColors.current
    val close = LocalMenuClose.current
    val ink = when {
        !enabled -> c.mutedForeground
        destructive -> c.destructive
        else -> c.foreground
    }
    DropdownMenuItem(
        text = {
            Column {
                Txt(label, if (strong) Type.rowSemibold else Type.row, ink, maxLines = lines)
                if (note != null) Txt(note, Type.xs, c.mutedForeground)
            }
        },
        onClick = {
            if (!stays) close()
            onClick()
        },
        modifier = modifier.then(if (picked != null) Modifier.semantics { selected = picked } else Modifier).testTag(tag),
        leadingIcon = lead ?: icon?.let { { Ico(it, if (destructive) c.destructive else c.mutedForeground, 18.dp) } },
        trailingIcon = end ?: picked?.let { on -> { if (on) PickedCheck() else Spacer(Modifier.size(18.dp)) } },
        enabled = enabled,
    )
}

/** What the rows under it choose, in a menu of more than one choice. */
@Composable
internal fun MenuHeading(text: String) =
    Txt(text, Type.label, LocalColors.current.mutedForeground, Modifier.padding(horizontal = 12.dp, vertical = 6.dp))

/** The least a menu takes: one of short words isn't a sliver. */
private val MENU_WIDTH = 216.dp

private object ShadowRoom : Shape {
    override fun createOutline(size: Size, layoutDirection: LayoutDirection, density: Density): Outline {
        val room = with(density) { 40.dp.toPx() }
        return Outline.Rectangle(Rect(-room, -room, size.width + room, size.height + room))
    }
}
