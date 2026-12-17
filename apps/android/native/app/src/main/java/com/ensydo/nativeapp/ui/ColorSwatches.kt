package com.ensydo.nativeapp.ui

import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.selection.selectable
import androidx.compose.foundation.selection.selectableGroup
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.runtime.Composable
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.res.stringResource
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.unit.dp
import com.ensydo.nativeapp.R
import com.ensydo.nativeapp.ui.lucide.Ban
import com.ensydo.nativeapp.ui.lucide.Check

/**
 * The colour picker (ColorSwatches.svelte): none, then the palette's colours, eight to a row,
 * spread across the width. Each draws as the theme's tint, so it reads in light and dark. A custom
 * hue isn't offered yet; one already stored is kept (no swatch shows as picked).
 */
// @feature:lists.edit
@Composable
internal fun ColorSwatches(value: String?, onPick: (String?) -> Unit) {
    val c = LocalColors.current
    val swatches = listOf<String?>(null) + EnsydoColors.palette
    Column(verticalArrangement = Arrangement.spacedBy(8.dp)) {
        Txt(stringResource(R.string.colour), Type.row, c.foreground)
        Column(Modifier.fillMaxWidth().selectableGroup().testTag("color-swatches"), verticalArrangement = Arrangement.spacedBy(8.dp)) {
            swatches.chunked(PER_ROW).forEach { row ->
                Row(Modifier.fillMaxWidth(), horizontalArrangement = Arrangement.SpaceBetween) {
                    row.forEach { name -> Swatch(name, name == value) { onPick(name) } }
                    // The last row's places, so its swatches stay in their columns.
                    repeat(PER_ROW - row.size) { Box(Modifier.size(SIZE)) }
                }
            }
        }
    }
}

@Composable
private fun Swatch(name: String?, picked: Boolean, onClick: () -> Unit) {
    val c = LocalColors.current
    val tone = name?.let(c::tintTone)
    val label = name?.let { colourName(it) } ?: stringResource(R.string.no_colour)
    Box(
        Modifier
            .size(SIZE)
            .clip(CircleShape)
            .then(if (tone != null) Modifier.background(tone.fill) else Modifier.border(1.dp, c.border, CircleShape))
            .selectable(picked, role = Role.RadioButton, onClick = onClick)
            .semantics { contentDescription = label }
            .testTag("color-${name ?: "none"}"),
        contentAlignment = Alignment.Center,
    ) {
        when {
            picked -> Ico(LucidePaths.Check, tone?.on ?: c.foreground, 16.dp)
            tone == null -> Ico(LucidePaths.Ban, c.mutedForeground, 16.dp)
        }
    }
}

private const val PER_ROW = 8

/** The web's `size-7`, with a finger's room around it from the row's spread. */
private val SIZE = 28.dp

/** A palette colour's name (`color-names.ts`). */
@Composable
private fun colourName(name: String): String = when (name) {
    "red" -> stringResource(R.string.color_red)
    "orange" -> stringResource(R.string.color_orange)
    "amber" -> stringResource(R.string.color_amber)
    "yellow" -> stringResource(R.string.color_yellow)
    "lime" -> stringResource(R.string.color_lime)
    "green" -> stringResource(R.string.color_green)
    "emerald" -> stringResource(R.string.color_emerald)
    "teal" -> stringResource(R.string.color_teal)
    "cyan" -> stringResource(R.string.color_cyan)
    "sky" -> stringResource(R.string.color_sky)
    "blue" -> stringResource(R.string.color_blue)
    "indigo" -> stringResource(R.string.color_indigo)
    "violet" -> stringResource(R.string.color_violet)
    "purple" -> stringResource(R.string.color_purple)
    "magenta" -> stringResource(R.string.color_magenta)
    "pink" -> stringResource(R.string.color_pink)
    "rose" -> stringResource(R.string.color_rose)
    "sand" -> stringResource(R.string.color_sand)
    "sage" -> stringResource(R.string.color_sage)
    "slate" -> stringResource(R.string.color_slate)
    "mauve" -> stringResource(R.string.color_mauve)
    "gray" -> stringResource(R.string.color_gray)
    else -> name
}
