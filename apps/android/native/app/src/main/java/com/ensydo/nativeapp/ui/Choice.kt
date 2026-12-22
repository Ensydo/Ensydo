package com.ensydo.nativeapp.ui

import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.material3.ExperimentalMaterial3Api
import androidx.compose.material3.SegmentedButton
import androidx.compose.material3.SegmentedButtonColors
import androidx.compose.material3.SegmentedButtonDefaults
import androidx.compose.material3.SingleChoiceSegmentedButtonRow
import androidx.compose.runtime.Composable
import androidx.compose.ui.Modifier
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.unit.dp

/** From this font size on, what shares a line with its name goes below it. */
internal const val LARGE_FONT = 1.3f

/**
 * A choice of a few (stock M3 segmented buttons, the web's `segmented`): `tag-<option>` each. The
 * parts not chosen sit on the track's quiet fill, the chosen one on `segment-on`, so it stands out
 * in both themes (light's `segment-on` is the page's white).
 */
@OptIn(ExperimentalMaterial3Api::class)
@Composable
internal fun Choice(
    options: List<String>,
    on: String,
    tag: String,
    label: @Composable (String) -> String,
    icon: @Composable ((String) -> Pair<List<String>, Color>)? = null,
    onPick: (String) -> Unit,
) {
    val c = LocalColors.current
    SingleChoiceSegmentedButtonRow(Modifier.fillMaxWidth().testTag(tag)) {
        options.forEachIndexed { i, o ->
            SegmentedButton(
                selected = o == on,
                onClick = { if (o != on) onPick(o) },
                shape = SegmentedButtonDefaults.itemShape(i, options.size),
                modifier = Modifier.testTag("$tag-$o"),
                icon = {
                    icon?.invoke(o)?.let { (paths, ink) -> Ico(paths, ink, 16.dp) }
                },
                colors = segmentColors(),
            ) { Txt(label(o), Type.row, if (o == on) c.foreground else c.mutedForeground) }
        }
    }
}

/** The segments' colours, for every segmented control: the chosen part on `segment-on`, the rest on the quiet track. */
@Composable
internal fun segmentColors(): SegmentedButtonColors {
    val c = LocalColors.current
    return SegmentedButtonDefaults.colors(
        activeContainerColor = c.segmentOn,
        activeContentColor = c.foreground,
        activeBorderColor = c.border,
        inactiveContainerColor = c.fillQuiet,
        inactiveContentColor = c.mutedForeground,
        inactiveBorderColor = c.border,
    )
}
