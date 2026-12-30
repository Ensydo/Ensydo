package com.ensydo.nativeapp.ui

import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.luminance
import com.ensydo.nativeapp.ui.tokens.DarkPages
import com.ensydo.nativeapp.ui.tokens.LightPages
import org.junit.Assert.assertEquals
import org.junit.Assert.assertTrue
import org.junit.Test
import kotlin.math.ln

/**
 * The list looks (P8CiNqqg) read in every colour a list can have, light and dark: small text at
 * 4.5 to 1 (WCAG AA), the header's large title and icons at 3 to 1.
 */
class LookContrastTest {
    private val themes = listOf(EnsydoColors(dark = false), EnsydoColors(dark = true))
    private val low = java.util.TreeMap<String, String>()

    private fun see(what: String, colour: String, ink: Color, on: Color, least: Float) {
        val ratio = contrast(ink, on)
        if (ratio < least) low.merge(what, "$colour %.2f".format(ratio)) { a, b -> "$a, $b" }
    }

    private fun each(body: (theme: String, c: EnsydoColors, name: String, tone: Color) -> Unit) {
        for (c in themes) {
            val theme = if (c.dark) "dark" else "light"
            for (name in EnsydoColors.palette + (0 until 360 step 30).map { "hue:$it" }) body(theme, c, name, c.tone(name)!!.fill)
            for ((name, tone) in mapOf("primary" to c.primary, "overdue" to c.destructive, "completed" to c.mutedForeground, "pinned" to c.violet500)) body(theme, c, name, tone)
        }
        assertEquals(low.entries.joinToString("\n"), 0, low.size)
    }

    /** What the owner asked for (2026-12-23): an item's surface is lighter than what it lies on, in every theme. */
    @Test
    fun `an item is lighter than the page or sheet under it`() {
        for (dark in listOf(false, true)) for (page in (if (dark) DarkPages else LightPages).keys + null) {
            val c = EnsydoColors(dark, page)
            assertTrue("page $page $dark", c.greyPage.item.luminance() > c.greyPage.background.luminance())
            assertTrue("sheet $page $dark", c.greySheet.item.luminance() > c.greySheet.popover.luminance())
        }
    }

    /** The owner's header at every setting of its background: its title and the clock, which has its colour, read. */
    @Test
    fun `the darker header reads however it's set`() = each { theme, c, name, tone ->
        for (darker in listOf(0, 5, 20, 40, 90)) for (tint in listOf(0, 20, 60)) {
            val surface = sunkSurface(tone, c, darker, tint)
            see("$darker $tint $theme title", name, c.foreground, surface, 4.5f)
            see("$darker $tint $theme line", name, c.mutedForeground.readOn(surface, c.foreground), surface, 4.5f)
        }
    }

    /** The buttons are pure white in the light theme (MGk4MvrT) however light or dark the header is (XZb9lxV5), the grey page's too. */
    @Test
    fun `the header's buttons are white in the light theme`() = each { theme, c, _, tone ->
        if (!c.dark) for (page in listOf(c, c.greyPage)) for (darker in 0..40) assertEquals("$darker $theme", Color.White, sunkButton(tone, page, darker, 0, 100))
    }

    /**
     * How dark the header is changes only the header (XZb9lxV5): the buttons keep their ground, at every
     * strength, and are never darker than the header; where it doesn't set them off, their shadow does.
     */
    @Test
    fun `the header's buttons keep their ground however dark it is`() = each { theme, c, name, tone ->
        val usual = (if (c.dark) DevSwitches.HeaderDarkNight else DevSwitches.HeaderDarkDay).usual
        for (page in listOf(c, c.greyPage)) for (tint in listOf(0, 30)) for (strength in listOf(1, 50, 100, 200)) {
            val own = sunkButton(tone, page, usual, tint, strength)
            var lift = 1f
            for (darker in 0..(if (c.dark) 90 else 40)) {
                val at = "$name $darker $tint $strength $theme"
                val header = sunkSurface(tone, page, darker, tint)
                val button = sunkButton(tone, page, darker, tint, strength)
                assertEquals(at, if (header.luminance() > own.luminance()) header else own, button)
                val now = sunkLift(tone, page, darker, tint, strength)
                assertTrue("$at: less shadow on a darker one", now <= lift)
                lift = now
                if (darker >= usual && tint == 0) assertEquals("$at: as it was", 0f, now)
                if (button == header) assertTrue("$at: a shadow", now >= 0.4f)
                if (button == header && strength >= 100) assertEquals("$at: whole", 1f, now)
            }
        }
    }

    /** However dark or coloured the header is, the buttons show at every strength above 0, by their ground or their shadow, stronger with each; their icons read. */
    @Test
    fun `the header's buttons show on every header`() = each { theme, c, name, tone ->
        for (page in listOf(c, c.greyPage)) for (darker in 0..(if (c.dark) 90 else 40) step 5) for (tint in listOf(0, 8, 30, 60)) {
            val header = sunkSurface(tone, page, darker, tint)
            val at = "$darker $tint $theme"
            assertEquals(at, 0f, sunkButton(tone, page, darker, tint, 0).alpha)
            assertEquals(at, 0f, sunkLift(tone, page, darker, tint, 0))
            val steps = listOf(1, 25, 50, 75, 100, 150, 200).map { sunkButton(tone, page, darker, tint, it) }
            if (sunkLift(tone, page, darker, tint, 1) < 0.2f) see("$at faintest button", name, steps.first(), header, 1.025f)
            if (sunkLift(tone, page, darker, tint, 100) < 0.5f) see("$at usual button", name, steps[4], header, 1.07f)
            steps.forEach { see("$at button's icon", name, page.foreground, it, 4.4f) }
            steps.zipWithNext { a, b -> assertTrue("$at $name: stronger", b.luminance() >= a.luminance()) }
            // Ground and shadow together: weaker buttons never stand out more.
            listOf(1, 25, 50, 75, 100).map { ln(contrast(sunkButton(tone, page, darker, tint, it), header)) / ln(1.2f) + sunkLift(tone, page, darker, tint, it) }
                .zipWithNext { a, b -> assertTrue("$at $name: stands out more ($a, $b)", b >= a - 0.1f) }
            if (tint == 0 && header == Color.White) listOf(1, 25, 50, 75, 100).map { sunkLift(tone, page, darker, tint, it) }.zipWithNext { a, b -> assertTrue("$at $name: more shadow", b > a) }
        }
    }

    /**
     * The view switcher's pill and a chosen filter's ground on the header, from white to as dark as it goes
     * and with the buttons set to none too (XZb9lxV5): it shows by its colour or its shadow, its words read.
     */
    @Test
    fun `what's chosen shows on the header`() = each { theme, c, name, tone ->
        for (darker in listOf(0, 5, 10, 20, 30, 50)) for (tint in listOf(0, 20)) for (strength in listOf(0, 50, 100)) {
            val t = sunkTones(tone, c, darker, tint, strength)
            val s = switchTones(t, c)
            val at = "$darker $tint $strength $theme"
            assertEquals("$at $name", 1f, s.pill.alpha)
            if (!c.dark) assertEquals("$at $name", Color.White, s.pill)
            if (s.lift < 0.5f) see("$at pill", name, s.pill, t.surface, 1.07f)
            see("$at pill's word", name, s.ink, s.pill, 4.5f)
            see("$at the others' words", name, s.quiet, t.surface, 4.5f)
        }
    }

    /** Turned off (nmQasenk), nothing on the header has a shadow, however light it is; else its colours are the same. */
    @Test
    fun `without the button shadow there is none`() = each { theme, c, name, tone ->
        for (darker in listOf(0, 5, 20, 50)) for (tint in listOf(0, 20)) for (strength in listOf(0, 50, 100, 200)) {
            val usual = sunkTones(tone, c, darker, tint, strength)
            val off = sunkTones(tone, c, darker, tint, strength, shadow = false)
            val at = "$darker $tint $strength $theme $name"
            assertEquals(at, listOf(0f, 0f), listOf(off.lift, off.chosenLift))
            assertEquals(at, listOf(usual.surface, usual.ink, usual.button, usual.action, usual.chosen), listOf(off.surface, off.ink, off.button, off.action, off.chosen))
            assertEquals(0f, switchTones(off, c).lift)
        }
    }

    @Test
    fun `the switcher shows on the page`() = each { theme, c, name, _ ->
        val s = switchTones(null, c)
        see("$theme pill's word", name, s.ink, s.pill, 4.5f)
        see("$theme the others' words", name, s.quiet, c.background, 4.5f)
    }
}
