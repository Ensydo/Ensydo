package com.ensydo.nativeapp.screens.routines

import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.material3.ExperimentalMaterial3Api
import androidx.compose.material3.Slider
import androidx.compose.material3.SliderDefaults
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.graphics.Brush
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.res.stringResource
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.selected
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.unit.dp
import com.ensydo.nativeapp.R
import com.ensydo.nativeapp.ui.Ico
import com.ensydo.nativeapp.ui.Icons
import com.ensydo.nativeapp.ui.LocalColors
import com.ensydo.nativeapp.ui.Choice
import com.ensydo.nativeapp.ui.IconChooser
import com.ensydo.nativeapp.ui.LucidePaths
import com.ensydo.nativeapp.ui.Txt
import com.ensydo.nativeapp.ui.Type
import com.ensydo.nativeapp.ui.lucide.Ban
import com.ensydo.nativeapp.ui.lucide.Check
import kotlin.math.roundToInt

/*
 * The routine's icon and colour (`HabitEditor.svelte`'s `chooser` on a phone): the colours
 * (`ColorSwatches.svelte`), then the icons or the emoji (`IconChooser.svelte`, `IconPicker.svelte`,
 * `EmojiPicker.svelte`). What's picked is a change the core applies; the catalogues are the app's
 * assets (`Icons`).
 */

/** The colours, then the icon: the editor's Icon and colour page. */
@Composable
fun IconAndColor(model: RoutineEditorModel, change: (EditorChange) -> Unit) {
    val ink = LocalColors.current.routineInk(model.draft.color)
    Column(verticalArrangement = Arrangement.spacedBy(16.dp)) {
        ColorSwatches(model.colors) { change(it) }
        IconChooser(model.draft.icon, ink.icon) { icon ->
            change(
                when {
                    icon == null -> EditorChanges.noIcon()
                    icon.startsWith("emoji:") -> EditorChanges.emoji(icon.removePrefix("emoji:"))
                    else -> EditorChanges.lucide(icon.removePrefix("lucide:"))
                },
            )
        }
    }
}

private const val HUE_STEP = 5

/** No colour, the palette, Custom (its hue and strength below it when it's picked). */
// @feature:habits.create
@Composable
private fun ColorSwatches(panel: ColorPanel, change: (EditorChange) -> Unit) {
    val c = LocalColors.current
    val custom = panel.custom
    Column(verticalArrangement = Arrangement.spacedBy(8.dp), modifier = Modifier.testTag("color-swatches")) {
        Txt(stringResource(R.string.colour), Type.row, c.foreground)
        val noColour = stringResource(R.string.no_colour)
        val customLabel = stringResource(R.string.colour_custom)
        val cells: List<@Composable () -> Unit> = buildList {
            add {
                Swatch(noColour, panel.none, "color-none", Modifier.border(1.dp, c.border, CircleShape), { change(EditorChanges.color(null)) }) {
                    if (panel.none) Ico(LucidePaths.Check, c.foreground, 16.dp) else Ico(LucidePaths.Ban, c.mutedForeground, 16.dp)
                }
            }
            panel.swatches.forEach { s ->
                add {
                    val tone = c.tintTone(s.color)
                    Swatch(colorName(s.color), s.on, "color-${s.color}", Modifier.background(tone.fill, CircleShape), { change(EditorChanges.color(s.color)) }) {
                        if (s.on) Ico(LucidePaths.Check, tone.on, 16.dp)
                    }
                }
            }
            add {
                val conic = Brush.sweepGradient(rainbow(c, soft = false))
                Swatch(customLabel, custom != null, "color-custom", Modifier.background(conic, CircleShape), { if (custom == null) change(EditorChanges.customColor()) }) {
                    val shown = custom?.let { c.tintTone(customColor(it.hue, it.soft)) }
                    Box(
                        Modifier.size(14.dp).border(2.dp, c.swatchRing, CircleShape).background(shown?.fill ?: c.swatchRing, CircleShape),
                        contentAlignment = Alignment.Center,
                    ) { if (shown != null) Ico(LucidePaths.Check, shown.on, 10.dp, stroke = 3f) }
                }
            }
        }
        // Eight a row, spread over the width.
        cells.chunked(8).forEach { row ->
            Row(Modifier.fillMaxWidth(), horizontalArrangement = Arrangement.SpaceBetween) {
                row.forEach { it() }
                repeat(8 - row.size) { Box(Modifier.size(SWATCH)) }
            }
        }
        if (custom != null) HueAndStrength(custom, change)
    }
}

private val SWATCH = 32.dp

/** A colour's round button. */
@Composable
private fun Swatch(label: String, on: Boolean, tag: String, look: Modifier, onClick: () -> Unit = {}, content: @Composable () -> Unit) {
    Box(
        Modifier
            .size(SWATCH)
            .clip(CircleShape)
            .then(look)
            .clickable(onClick = onClick)
            .testTag(tag)
            .semantics {
                contentDescription = label
                selected = on
            },
        contentAlignment = Alignment.Center,
    ) { content() }
}

/** The palette's hues all round, vivid or soft, for Custom's swatch and the hue slider (`rainbow` in colors.ts). */
private fun rainbow(c: com.ensydo.nativeapp.ui.EnsydoColors, soft: Boolean): List<Color> =
    (0..360 step HUE_STEP).map { c.tintTone(customColor(it % 360, soft)).fill }

/**
 * The colour of a hue under the finger, drawn while the slider moves (the core gets the hue when
 * it's let go): the stored form the theme reads, snapped as the core snaps it (`custom_color`).
 */
private fun customColor(hue: Int, soft: Boolean): String {
    val h = (hue / HUE_STEP.toFloat()).roundToInt() * HUE_STEP % 360
    return if (soft) "hue:$h:soft" else "hue:$h"
}

/** Custom's hue (a slider over the rainbow) and Vivid · Soft. */
@OptIn(ExperimentalMaterial3Api::class)
@Composable
private fun HueAndStrength(custom: CustomHue, change: (EditorChange) -> Unit) {
    val c = LocalColors.current
    // While it's dragged, the hue under the finger; the core gets it when it's let go, and until
    // its answer comes the thumb stays where it was let go.
    var dragging by remember { mutableStateOf<Float?>(null) }
    var released by remember { mutableStateOf<Int?>(null) }
    LaunchedEffect(custom.hue) { released = null }
    val hue = dragging ?: released?.toFloat() ?: custom.hue.toFloat()
    val shown = c.tintTone(customColor(hue.roundToInt(), custom.soft)).fill
    val label = stringResource(R.string.colour_hue)
    Slider(
        value = hue,
        onValueChange = { dragging = it },
        onValueChangeFinished = {
            dragging?.roundToInt()?.let {
                if (it != custom.hue) {
                    released = it
                    change(EditorChanges.hue(it))
                }
            }
            dragging = null
        },
        valueRange = 0f..(360 - HUE_STEP).toFloat(),
        steps = (360 / HUE_STEP) - 2,
        modifier = Modifier.fillMaxWidth().testTag("color-hue").semantics { contentDescription = label },
        colors = SliderDefaults.colors(activeTickColor = Color.Transparent, inactiveTickColor = Color.Transparent),
        thumb = {
            Box(Modifier.size(28.dp).border(3.dp, c.swatchRing, CircleShape).padding(3.dp).background(shown, CircleShape))
        },
        track = {
            Box(Modifier.fillMaxWidth().height(24.dp).background(Brush.horizontalGradient(rainbow(c, custom.soft)), CircleShape))
        },
    )
    Choice(listOf("vivid", "soft"), if (custom.soft) "soft" else "vivid", "color-strength", label = {
        stringResource(if (it == "soft") R.string.colour_soft else R.string.colour_vivid)
    }) { change(EditorChanges.soft(it == "soft")) }
}

/** The icon: Reset to default, Icons · Emoji, then the picker of the one picked. */
// @feature:habits.create
// @feature:tasks.emoji-icons
/** A palette colour's name (`color_<name>`). */
@Composable
private fun colorName(color: String): String = stringResource(
    when (color) {
        "red" -> R.string.color_red
        "orange" -> R.string.color_orange
        "amber" -> R.string.color_amber
        "yellow" -> R.string.color_yellow
        "lime" -> R.string.color_lime
        "green" -> R.string.color_green
        "emerald" -> R.string.color_emerald
        "teal" -> R.string.color_teal
        "cyan" -> R.string.color_cyan
        "sky" -> R.string.color_sky
        "blue" -> R.string.color_blue
        "indigo" -> R.string.color_indigo
        "violet" -> R.string.color_violet
        "purple" -> R.string.color_purple
        "magenta" -> R.string.color_magenta
        "pink" -> R.string.color_pink
        "rose" -> R.string.color_rose
        "sand" -> R.string.color_sand
        "sage" -> R.string.color_sage
        "slate" -> R.string.color_slate
        "mauve" -> R.string.color_mauve
        else -> R.string.color_gray
    },
)
