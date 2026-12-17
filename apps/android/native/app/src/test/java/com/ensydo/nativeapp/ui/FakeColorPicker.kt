package com.ensydo.nativeapp.ui

/**
 * The core's colour picker for tests that don't load it (`colors::picker`, the parts a test
 * reaches): the palette's swatches, Custom from 200 (or the custom colour held), the hue and the
 * strength. `ColorPickerRealCoreTest` checks the real one.
 */
object FakeColorPicker : ColorPicker {
    private val swatches = listOf(
        "red", "orange", "amber", "yellow", "lime", "green", "emerald", "teal", "cyan", "sky", "blue",
        "indigo", "violet", "purple", "magenta", "pink", "rose", "sand", "sage", "slate", "mauve", "gray",
    )

    override suspend fun pick(color: String?, change: ColorPick?): ColorChoice {
        val custom = color?.takeIf { it.startsWith("hue:") }?.let {
            CustomHue(it.removePrefix("hue:").removeSuffix(":soft").toInt(), it.endsWith(":soft"))
        }
        fun hue(h: Int, soft: Boolean) = if (soft) "hue:$h:soft" else "hue:$h"
        val next = when (change) {
            null -> color
            is ColorPick.Swatch -> if (change.color == null || change.color in swatches) change.color else color
            ColorPick.Custom -> color.takeIf { custom != null } ?: "hue:200"
            is ColorPick.Hue -> hue(change.hue, custom?.soft == true)
            is ColorPick.Soft -> hue(custom?.hue ?: 200, change.soft)
        }
        val nextCustom = next?.takeIf { it.startsWith("hue:") }?.let {
            CustomHue(it.removePrefix("hue:").removeSuffix(":soft").toInt(), it.endsWith(":soft"))
        }
        return ColorChoice(next, ColorPanel(next == null, swatches.map { SwatchPick(it, it == next) }, nextCustom))
    }
}
