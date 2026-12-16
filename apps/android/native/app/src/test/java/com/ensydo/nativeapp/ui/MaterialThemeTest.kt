package com.ensydo.nativeapp.ui

import androidx.compose.ui.graphics.Color
import com.ensydo.nativeapp.ui.tokens.DarkColors
import com.ensydo.nativeapp.ui.tokens.LightColors
import com.ensydo.nativeapp.ui.tokens.Radii
import org.junit.Assert.assertEquals
import org.junit.Test

/** The stock components' theme comes from the web's tokens (docs/components.md). */
class MaterialThemeTest {
    @Test
    fun rolesAreTheWebsColours() {
        for ((dark, w) in listOf(false to LightColors, true to DarkColors)) {
            val s = materialColors(dark)
            assertEquals(w.primary, s.primary)
            assertEquals(w.primaryForeground, s.onPrimary)
            assertEquals(w.background, s.surface)
            assertEquals(w.foreground, s.onSurface)
            assertEquals(w.mutedForeground, s.onSurfaceVariant)
            assertEquals(w.destructive, s.error)
            assertEquals(w.border, s.outlineVariant)
            assertEquals(w.popover, s.surfaceContainerHigh)
            // No M3 tonal tint over surfaces: the web's are solid.
            assertEquals(Color.Transparent, s.surfaceTint)
        }
    }

    @Test
    fun cornersAreTheWebsRadii() {
        assertEquals(androidx.compose.foundation.shape.RoundedCornerShape(Radii.radiusSheet), materialShapes.large)
        assertEquals(androidx.compose.foundation.shape.RoundedCornerShape(Radii.radiusControl), materialShapes.medium)
    }
}
