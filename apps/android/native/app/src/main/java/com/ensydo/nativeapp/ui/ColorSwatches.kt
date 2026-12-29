package com.ensydo.nativeapp.ui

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
import androidx.compose.runtime.Immutable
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
import com.ensydo.nativeapp.ui.lucide.Ban
import com.ensydo.nativeapp.ui.lucide.Check
import kotlin.math.roundToInt
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.withContext
import org.json.JSONObject
import com.ensydo.nativeapp.core.rust
import com.ensydo.nativeapp.ui.lucide.Sparkles
import uniffi.ensydo_core_uniffi.colorPicker

/*
 * The colour picker (`ColorSwatches.svelte`): No colour, the palette, Custom with its hue and
 * strength. The swatches and what a pick makes of the colour are the core's
 * (`crates/ensydo-core/src/screens/colors.rs`): the routine editor gets them in its model, the list
 * editor from [ColorPicker].
 */

/** A colour of the palette, and whether it's the one picked. */
@Immutable
data class SwatchPick(val color: String, val on: Boolean)

/** The custom colour's hue (0–355, in steps of 5) and strength. */
@Immutable
data class CustomHue(val hue: Int, val soft: Boolean)

/** The colours (the core's `ColorPanel`): No colour, the palette, the custom one when it's picked. */
@Immutable
data class ColorPanel(val none: Boolean, val swatches: List<SwatchPick>, val custom: CustomHue?) {
    companion object {
        /** The core's `ColorPanel` JSON. */
        fun parse(json: JSONObject): ColorPanel {
            val swatches = json.getJSONArray("swatches")
            return ColorPanel(
                none = json.getBoolean("none"),
                swatches = (0 until swatches.length()).map {
                    val p = swatches.getJSONObject(it)
                    SwatchPick(p.getString("color"), p.getBoolean("on"))
                },
                custom = json.optJSONObject("custom")?.let { CustomHue(it.getInt("hue"), it.getBoolean("soft")) },
            )
        }
    }
}

/** A pick in the colour picker (the core's `ColorChange`). */
sealed interface ColorPick {
    /** A palette colour, or none. */
    data class Swatch(val color: String?) : ColorPick

    /** The Custom swatch: a custom colour from the colour picked. */
    data object Custom : ColorPick

    /** The custom colour's hue (the slider, let go). */
    data class Hue(val hue: Int) : ColorPick

    /** The custom colour's strength. */
    data class Soft(val soft: Boolean) : ColorPick

    /** As the core reads it (`{"change":"hue","hue":200}`). */
    fun toJson(): JSONObject = when (this) {
        is Swatch -> JSONObject().put("change", "color").put("color", color ?: JSONObject.NULL)
        Custom -> JSONObject().put("change", "customColor")
        is Hue -> JSONObject().put("change", "hue").put("hue", hue)
        is Soft -> JSONObject().put("change", "soft").put("soft", soft)
    }
}

/** A colour as stored (`blue`, `hue:200:soft`, null for none) with its swatches. */
@Immutable
data class ColorChoice(val color: String?, val panel: ColorPanel)

/** The core's colour picker (`colors::picker`) for a colour the shell holds: the colour after [change] and its swatches. A test passes a fake. */
interface ColorPicker {
    suspend fun pick(color: String?, change: ColorPick?): ColorChoice
}

/** The real core: a pure call (no state, no core object), made off the main thread with its JSON. */
object CoreColorPicker : ColorPicker {
    override suspend fun pick(color: String?, change: ColorPick?): ColorChoice = withContext(Dispatchers.Default) {
        val input = JSONObject().put("color", color ?: JSONObject.NULL)
        if (change != null) input.put("change", change.toJson())
        val out = JSONObject(rust { colorPicker(input.toString()) })
        ColorChoice(if (out.isNull("color")) null else out.getString("color"), ColorPanel.parse(out.getJSONObject("panel")))
    }
}

private const val HUE_STEP = 5

/** The first swatch where none doesn't mean no colour: what none means there ([label]), its colour, and an [icon] on it while another is picked. */
@Immutable
data class NoneSwatch(val label: String, val fill: Color, val ink: Color, val icon: List<String>? = null)

/** A tag's first swatch: its automatic colour ([auto], ColorSwatches.svelte's `auto`). */
@Composable
internal fun automaticSwatch(auto: String): NoneSwatch {
    val tone = LocalColors.current.tintTone(auto)
    return NoneSwatch(stringResource(R.string.colour_auto), tone.fill, tone.on, LucidePaths.Sparkles)
}

/**
 * The one colour picker: No colour (or what [none] says instead), the palette, Custom (its hue and
 * strength below it when it's picked; [customHue] off: only the palette), eight to a row across the
 * width; "Colour" above it unless what's around says so ([label] off).
 */
// @feature:habits.create @feature:lists.create @feature:lists.edit
@Composable
fun ColorSwatches(panel: ColorPanel, label: Boolean = true, none: NoneSwatch? = null, customHue: Boolean = true, onPick: (ColorPick) -> Unit) {
    val c = LocalColors.current
    val custom = panel.custom
    Column(verticalArrangement = Arrangement.spacedBy(8.dp), modifier = Modifier.testTag("color-swatches")) {
        if (label) Txt(stringResource(R.string.colour), Type.meta, c.mutedForeground)
        val noColour = none?.label ?: stringResource(R.string.no_colour)
        val noLook = if (none != null) Modifier.background(none.fill, CircleShape) else Modifier.border(1.dp, c.border, CircleShape)
        val customLabel = stringResource(R.string.colour_custom)
        val cells: List<@Composable () -> Unit> = buildList {
            add {
                Swatch(noColour, panel.none, "color-none", noLook, { onPick(ColorPick.Swatch(null)) }) {
                    when {
                        panel.none -> Ico(LucidePaths.Check, none?.ink ?: c.foreground, 16.dp)
                        none == null -> Ico(LucidePaths.Ban, c.mutedForeground, 16.dp)
                        none.icon != null -> Ico(none.icon, none.ink, 16.dp)
                    }
                }
            }
            panel.swatches.forEach { s ->
                add {
                    val tone = c.tintTone(s.color)
                    Swatch(colorName(s.color), s.on, "color-${s.color}", Modifier.background(tone.fill, CircleShape), { onPick(ColorPick.Swatch(s.color)) }) {
                        if (s.on) Ico(LucidePaths.Check, tone.on, 16.dp)
                    }
                }
            }
            if (customHue) add {
                val conic = Brush.sweepGradient(rainbow(c, soft = false))
                Swatch(customLabel, custom != null, "color-custom", Modifier.background(conic, CircleShape), { if (custom == null) onPick(ColorPick.Custom) }) {
                    val shown = custom?.let { c.tintTone(customColor(it.hue, it.soft)) }
                    Box(
                        Modifier.size(14.dp).border(2.dp, c.swatchRing, CircleShape).background(shown?.fill ?: c.swatchRing, CircleShape),
                        contentAlignment = Alignment.Center,
                    ) { if (shown != null) Ico(LucidePaths.Check, shown.on, 10.dp, stroke = 3f) }
                }
            }
        }
        cells.chunked(PER_ROW).forEach { row ->
            Row(Modifier.fillMaxWidth(), horizontalArrangement = Arrangement.SpaceBetween) {
                row.forEach { it() }
                // The last row's places, so its swatches stay in their columns.
                repeat(PER_ROW - row.size) { Box(Modifier.size(SWATCH)) }
            }
        }
        if (custom != null) HueAndStrength(custom, onPick)
    }
}

private const val PER_ROW = 8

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
private fun rainbow(c: EnsydoColors, soft: Boolean): List<Color> =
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
private fun HueAndStrength(custom: CustomHue, onPick: (ColorPick) -> Unit) {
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
                    onPick(ColorPick.Hue(it))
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
    Choice(listOf("vivid", "soft"), if (custom.soft) "soft" else "vivid", "color-strength", name = stringResource(R.string.colour_strength), label = {
        stringResource(if (it == "soft") R.string.colour_soft else R.string.colour_vivid)
    }) { onPick(ColorPick.Soft(it == "soft")) }
}

/** A palette colour's name (`color-names.ts`, `color_<name>`). */
@Composable
internal fun colorName(color: String): String = stringResource(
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
