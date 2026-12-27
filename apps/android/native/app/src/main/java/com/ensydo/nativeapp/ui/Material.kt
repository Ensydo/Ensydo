package com.ensydo.nativeapp.ui

import androidx.compose.foundation.layout.PaddingValues
import androidx.compose.foundation.layout.RowScope
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.BorderStroke
import androidx.compose.material3.Button as M3Button
import androidx.compose.material3.ButtonColors
import androidx.compose.material3.ButtonDefaults
import androidx.compose.material3.IconButtonDefaults
import androidx.compose.material3.ColorScheme
import androidx.compose.material3.FilledTonalButton as M3FilledTonalButton
import androidx.compose.material3.FilterChip
import androidx.compose.material3.FilterChipDefaults
import androidx.compose.material3.LocalContentColor
import androidx.compose.material3.SelectableChipColors
import androidx.compose.material3.LocalMinimumInteractiveComponentSize
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.MenuDefaults
import androidx.compose.material3.MenuItemColors
import androidx.compose.material3.OutlinedButton as M3OutlinedButton
import androidx.compose.material3.OutlinedIconButton as M3OutlinedIconButton
import androidx.compose.material3.Shapes
import androidx.compose.material3.Switch as M3Switch
import androidx.compose.material3.SwitchColors
import androidx.compose.material3.SwitchDefaults
import androidx.compose.material3.TextButton as M3TextButton
import androidx.compose.material3.Typography
import androidx.compose.material3.darkColorScheme
import androidx.compose.material3.lightColorScheme
import androidx.compose.runtime.Composable
import androidx.compose.runtime.CompositionLocalProvider
import androidx.compose.runtime.remember
import androidx.compose.ui.Modifier
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.TextStyle
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.unit.TextUnit
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import com.ensydo.nativeapp.ui.lucide.Check
import com.ensydo.nativeapp.ui.tokens.ControlsTouch
import com.ensydo.nativeapp.ui.tokens.DarkColors
import com.ensydo.nativeapp.ui.tokens.FontWeights
import com.ensydo.nativeapp.ui.tokens.LightColors
import com.ensydo.nativeapp.ui.tokens.LineHeights
import com.ensydo.nativeapp.ui.tokens.Radii
import com.ensydo.nativeapp.ui.tokens.TextSizes

/*
 * The stock Material 3 components (docs/components.md) styled in one place, from the web's tokens
 * (ui/tokens/Tokens.kt, generated from the web's CSS): their colours, type, corners and touch size.
 * Our own components read [LocalColors] and [Type] instead.
 */

/** M3's roles from the web's colours: the brand blue for primary, the page and card for surfaces, no tint. */
internal fun materialColors(dark: Boolean, page: String? = null): ColorScheme {
    val w = pageTokens(dark, page)
    val base = if (dark) darkColorScheme() else lightColorScheme()
    return base.copy(
        primary = w.primary,
        onPrimary = w.primaryForeground,
        primaryContainer = w.primary,
        onPrimaryContainer = w.primaryForeground,
        // Primary on the inverse surface: the other theme's primary text.
        inversePrimary = (if (dark) LightColors else DarkColors).primaryText,
        secondary = w.foreground,
        onSecondary = w.background,
        secondaryContainer = w.sidebarAccent,
        onSecondaryContainer = w.foreground,
        tertiary = w.primary,
        onTertiary = w.primaryForeground,
        tertiaryContainer = w.primary,
        onTertiaryContainer = w.primaryForeground,
        background = w.background,
        onBackground = w.foreground,
        surface = w.background,
        onSurface = w.foreground,
        surfaceVariant = w.muted,
        onSurfaceVariant = w.mutedForeground,
        surfaceTint = Color.Transparent,
        inverseSurface = w.foreground,
        inverseOnSurface = w.background,
        error = w.destructive,
        // White on the light red; the page colour on the dark one (white there is under AA).
        onError = if (dark) w.background else w.primaryForeground,
        errorContainer = w.destructiveSoft,
        onErrorContainer = w.destructive,
        outline = w.input,
        outlineVariant = w.border,
        scrim = w.scrim,
        surfaceBright = w.card,
        surfaceDim = w.muted,
        surfaceContainerLowest = w.background,
        surfaceContainerLow = w.card,
        surfaceContainer = w.card,
        surfaceContainerHigh = w.popover,
        surfaceContainerHighest = w.muted,
    )
}

// The system sans, as [Type] (Inter isn't bundled in the app).
private fun ts(size: TextUnit, weight: FontWeight = FontWeights.fontNormal, line: TextUnit = TextUnit.Unspecified) =
    TextStyle(fontSize = size, fontWeight = weight, lineHeight = line, letterSpacing = 0.sp)

/** M3's type scale on the web's sizes and weights. */
internal val materialType = Typography(
    // The web has no type above text-3xl: the display styles all take it.
    displayLarge = ts(TextSizes.text3xl, FontWeights.fontBold, LineHeights.text3xl),
    displayMedium = ts(TextSizes.text3xl, FontWeights.fontBold, LineHeights.text3xl),
    displaySmall = ts(TextSizes.text3xl, FontWeights.fontBold, LineHeights.text3xl),
    headlineLarge = ts(TextSizes.text3xl, FontWeights.fontBold, LineHeights.text3xl),
    headlineMedium = ts(TextSizes.text2xl, FontWeights.fontBold, LineHeights.text2xl),
    headlineSmall = ts(TextSizes.textXl, FontWeights.fontSemibold, LineHeights.textXl),
    titleLarge = ts(TextSizes.textXl, FontWeights.fontBold, LineHeights.textXl),
    titleMedium = ts(TextSizes.textBase, FontWeights.fontSemibold, LineHeights.textBase),
    titleSmall = ts(TextSizes.textSm, FontWeights.fontSemibold, LineHeights.textSm),
    bodyLarge = ts(TextSizes.textRow, line = LineHeights.textSm),
    bodyMedium = ts(TextSizes.textSm, line = LineHeights.textSm),
    bodySmall = ts(TextSizes.textRowMeta, line = LineHeights.textXs),
    labelLarge = ts(TextSizes.textSm, FontWeights.fontMedium, LineHeights.textSm),
    labelMedium = ts(TextSizes.textXs, FontWeights.fontMedium, LineHeights.textXs),
    labelSmall = ts(TextSizes.textMicro, FontWeights.fontMedium, LineHeights.textXs),
)

/**
 * M3's corners from the web's radii. Where a component's own slot differs from the web's corner,
 * the call site passes `shape =` from the tokens: `DropdownMenu` takes `Radii.radiusXl` (the web's
 * menu is rounded-xl, M3's slot is extraSmall), the + FAB `CircleShape`.
 */
internal val materialShapes = Shapes(
    extraSmall = RoundedCornerShape(Radii.radiusSm),
    small = RoundedCornerShape(Radii.radiusMd),
    medium = RoundedCornerShape(Radii.radiusControl),
    large = RoundedCornerShape(Radii.radiusSheet),
    extraLarge = RoundedCornerShape(Radii.radiusCard),
)

/**
 * [MaterialTheme] from the tokens, for the stock components. Touch targets are the web's touch
 * control (44 dp, kit.css "Control sizes"), not M3's 48.
 */
@Composable
internal fun EnsydoMaterial(dark: Boolean, page: String? = null, content: @Composable () -> Unit) {
    val scheme = remember(dark, page) { materialColors(dark, page) }
    MaterialTheme(colorScheme = scheme, typography = materialType, shapes = materialShapes) {
        CompositionLocalProvider(
            LocalMinimumInteractiveComponentSize provides ControlsTouch.control,
            // M3 starts from black outside a Surface: the date picker's month arrow was black on dark.
            LocalContentColor provides scheme.onBackground,
            content = content,
        )
    }
}

/**
 * A stock menu item's colours from the tokens: the text in the foreground, its Lucide icon muted;
 * a [destructive] one (Delete) both in the destructive red, as the web's menu.
 */
@Composable
internal fun menuItemColors(destructive: Boolean = false): MenuItemColors {
    val c = LocalColors.current
    return MenuDefaults.itemColors(
        textColor = if (destructive) c.destructive else c.foreground,
        leadingIconColor = if (destructive) c.destructive else c.mutedForeground,
    )
}

/**
 * A filter chip as the web's (`TagFilterBar`): plain muted text until chosen, then the accent fill
 * and the foreground; no outline either way.
 */
@Composable
internal fun filterChipColors(): SelectableChipColors {
    val c = LocalColors.current
    val on = LocalFilterGround.current
    return FilterChipDefaults.filterChipColors(
        containerColor = Color.Transparent,
        labelColor = c.mutedForeground,
        iconColor = c.mutedForeground,
        // (On a header as its view switch's pill.)
        selectedContainerColor = on?.chosen ?: c.accent,
        selectedLabelColor = c.foreground,
        selectedLeadingIconColor = c.foreground,
        selectedTrailingIconColor = c.foreground,
    )
}

/**
 * A chip to pick (stock M3 `FilterChip`), where the choices take more than one line; on one line
 * they're a [ConnectedRow] (4dqBWOL5). Grey without an outline until chosen, then filled with the
 * state ink, or the destructive one with [red] (a deadline's).
 */
@Composable
internal fun ChoiceChip(
    label: String,
    on: Boolean,
    tag: String,
    red: Boolean = false,
    enabled: Boolean = true,
    /** Before its words, told whether it's chosen (its ink on the state's fill). */
    icon: (@Composable (Boolean) -> Unit)? = null,
    onClick: () -> Unit,
) {
    val c = LocalColors.current
    FilterChip(
        selected = on,
        enabled = enabled,
        onClick = onClick,
        label = {
            val ink = if (on) (if (red) c.onDestructive else c.stateForeground) else c.foreground
            Txt(label, Type.row, if (enabled) ink else ink.copy(alpha = 0.4f))
        },
        leadingIcon = icon?.let { { it(on) } },
        modifier = Modifier.testTag(tag),
        shape = RoundedCornerShape(Radii.radiusControl),
        border = null,
        colors = FilterChipDefaults.filterChipColors(
            containerColor = c.fillQuiet,
            disabledContainerColor = c.fillQuiet,
            selectedContainerColor = if (red) c.destructive else c.state,
        ),
    )
}

/** The check of a row that's picked: ink, as every state (docs/style.md), not the actions' blue. */
@Composable
internal fun PickedCheck() = Ico(LucidePaths.Check, LocalColors.current.foreground, 18.dp)

/** No outline on a filter chip, chosen or not. */
@Composable
internal fun filterChipBorder(selected: Boolean): BorderStroke =
    FilterChipDefaults.filterChipBorder(enabled = true, selected = selected, borderColor = Color.Transparent, selectedBorderColor = Color.Transparent)

/**
 * A stock switch's colours from the tokens: one that's on but can't be changed (the last one in a
 * chore's turns) keeps the primary track, at half strength as the web's disabled controls, so it
 * still reads as on in both themes.
 */
@Composable
internal fun switchColors(): SwitchColors {
    val c = LocalColors.current
    // Off as the web's: the track filled, the knob in the page's white (light) or the text's (dark).
    // M3's own takes `outline` for both the knob and the edge, 1.2:1 on the track.
    val offThumb = if (c.dark) c.foreground else c.background
    return SwitchDefaults.colors(
        uncheckedThumbColor = offThumb,
        uncheckedTrackColor = c.input,
        uncheckedBorderColor = c.input,
        disabledUncheckedThumbColor = offThumb.copy(alpha = 0.5f),
        disabledUncheckedTrackColor = c.input.copy(alpha = 0.5f),
        disabledUncheckedBorderColor = Color.Transparent,
        disabledCheckedTrackColor = c.primary.copy(alpha = 0.5f),
        disabledCheckedThumbColor = c.onPrimary,
        disabledCheckedBorderColor = Color.Transparent,
        disabledCheckedIconColor = c.primary,
    )
}

/** Every button's corners: soft, like the fields and the web's buttons, never M3's pill (Q6BXypaW). */
private val buttonShape = RoundedCornerShape(EnsydoTokens.radius.item)

/** The stock filled button with [buttonShape]. Use this one, never M3's own. */
@Composable
internal fun Button(
    onClick: () -> Unit,
    modifier: Modifier = Modifier,
    enabled: Boolean = true,
    colors: ButtonColors = ButtonDefaults.buttonColors(),
    content: @Composable RowScope.() -> Unit,
) = M3Button(onClick, modifier, enabled = enabled, shape = buttonShape, colors = colors, content = content)

/** The stock tonal button with [buttonShape]. Use this one, never M3's own. */
@Composable
internal fun FilledTonalButton(onClick: () -> Unit, modifier: Modifier = Modifier, enabled: Boolean = true, content: @Composable RowScope.() -> Unit) =
    M3FilledTonalButton(onClick, modifier, enabled = enabled, shape = buttonShape, content = content)

/** The app's second button (the web's `outline` Button): a quiet grey fill instead of an outline, its text in the foreground, not the primary (XO1VF66T). Use this one, never M3's own. */
@Composable
internal fun OutlinedButton(onClick: () -> Unit, modifier: Modifier = Modifier, enabled: Boolean = true, content: @Composable RowScope.() -> Unit) =
    M3OutlinedButton(
        onClick,
        modifier,
        enabled = enabled,
        shape = buttonShape,
        colors = ButtonDefaults.outlinedButtonColors(containerColor = LocalColors.current.fillQuiet, contentColor = LocalColors.current.foreground),
        border = null,
        content = content,
    )

/**
 * The round icon button with [OutlinedButton]'s grey fill, no outline (XO1VF66T). [label] is what TalkBack says. Use this one, never M3's own.
 */
@Composable
internal fun OutlinedIconButton(icon: List<String>, label: String, onClick: () -> Unit, modifier: Modifier = Modifier, enabled: Boolean = true) {
    val c = LocalColors.current
    M3OutlinedIconButton(
        onClick,
        modifier.semantics { contentDescription = label },
        enabled = enabled,
        colors = IconButtonDefaults.outlinedIconButtonColors(containerColor = c.fillQuiet),
        border = null,
    ) { Ico(icon, if (enabled) c.foreground else c.foreground.copy(alpha = 0.38f), 18.dp) }
}

/**
 * The stock text button with its label in `primary-text` (the web's `link` colour): M3 takes
 * `primary`, the fill blue, which is 2.4:1 on a dark card. Use this one, never M3's own.
 */
@Composable
internal fun TextButton(
    onClick: () -> Unit,
    modifier: Modifier = Modifier,
    enabled: Boolean = true,
    colors: ButtonColors = ButtonDefaults.textButtonColors(contentColor = LocalColors.current.primaryText),
    contentPadding: PaddingValues = ButtonDefaults.TextButtonContentPadding,
    content: @Composable RowScope.() -> Unit,
) = M3TextButton(onClick, modifier, enabled = enabled, shape = buttonShape, colors = colors, contentPadding = contentPadding, content = content)

/** A snackbar's action: on the inverse surface, so in the other theme's `primary-text`. */
@Composable
internal fun ToastButton(onClick: () -> Unit, modifier: Modifier = Modifier, contentPadding: PaddingValues = ButtonDefaults.TextButtonContentPadding, content: @Composable RowScope.() -> Unit) =
    M3TextButton(
        onClick,
        modifier,
        shape = buttonShape,
        colors = ButtonDefaults.textButtonColors(contentColor = MaterialTheme.colorScheme.inversePrimary),
        contentPadding = contentPadding,
        content = content,
    )

/** The stock switch in [switchColors]. Use this one, never M3's own. */
@Composable
internal fun Switch(checked: Boolean, onCheckedChange: ((Boolean) -> Unit)?, modifier: Modifier = Modifier, enabled: Boolean = true) =
    M3Switch(checked, onCheckedChange, modifier, enabled = enabled, colors = switchColors())
