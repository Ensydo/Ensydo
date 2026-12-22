package com.ensydo.nativeapp.ui

import android.content.Context
import androidx.compose.ui.unit.Density
import androidx.test.core.app.ApplicationProvider
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertSame
import org.junit.Assert.assertTrue
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner

/**
 * Settings › Text size in the content's context (TextScaleContext): on top of the system's font
 * scale, so the windows made from it (sheets, menus, dialogs) follow it, not only the composition.
 */
@RunWith(RobolectricTestRunner::class)
class TextScaleContextTest {
    private val app = ApplicationProvider.getApplicationContext<Context>()

    // @feature:settings.text-size
    @Test
    fun theChoiceMultipliesTheSystemsFontScale() {
        val c = TextScaleContext(app)
        assertSame(app.resources, c.resources)
        assertTrue(c.set(TextSizeChoice.XLarge.scale))
        assertFalse(c.set(TextSizeChoice.XLarge.scale))
        val system = app.resources.configuration.fontScale
        assertEquals(system * TextSizeChoice.XLarge.scale, c.resources.configuration.fontScale, 0.001f)
        // What Compose reads for a window made from it.
        assertEquals(system * TextSizeChoice.XLarge.scale, Density(c).fontScale, 0.001f)
        assertTrue(c.set(1f))
        assertSame(app.resources, c.resources)
    }

    // @feature:settings.text-size
    @Test
    fun aLargerSystemFontStaysUnderneath() {
        org.robolectric.RuntimeEnvironment.setFontScale(1.3f)
        val c = TextScaleContext(ApplicationProvider.getApplicationContext())
        c.set(TextSizeChoice.Small.scale)
        assertEquals(1.3f * TextSizeChoice.Small.scale, c.resources.configuration.fontScale, 0.001f)
    }
}
