package com.ensydo.nativeapp.ui

import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.compositeOver
import androidx.compose.ui.graphics.luminance
import com.ensydo.nativeapp.ui.tokens.DarkPages
import com.ensydo.nativeapp.ui.tokens.LightPages
import org.junit.Assert.assertEquals
import org.junit.Assert.assertTrue
import org.junit.Test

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

    @Test
    fun `text on a group reads in every colour`() = each { theme, c, name, tone ->
        for (look in DevSwitches.ListGroups.options) {
            val t = GroupLook.named(look)!!.tint(tone, c)
            for ((ground, fill, on) in listOf(Triple("rows", t.fill, t.colors), Triple("selected", t.strong, t.strongColors))) {
                for ((ink, color) in mapOf("title" to on.foreground, "details" to on.rowDetails, "muted" to on.mutedForeground, "late" to on.lateText, "today" to on.todayText)) {
                    see("$look $theme $ground $ink", name, color, fill, 4.5f)
                }
            }
            // (A row's detail icons are drawn over it at a part of their colour.)
            for ((ground, fill, on) in listOf(Triple("rows", t.fill, t.colors), Triple("selected", t.strong, t.strongColors))) {
                for ((ink, color) in mapOf("details" to on.rowDetails, "late" to on.lateText, "today" to on.todayText)) {
                    see("$look $theme $ground $ink icon", name, color.copy(alpha = on.detailIcon).compositeOver(fill), fill, 3f)
                }
            }
            see("$look $theme hint", name, t.hint, t.cap, 4.5f)
            see("$look $theme heading icon", name, t.icon(tone), t.cap, 3f)
            t.ink?.let { see("$look $theme heading", name, it, t.cap, 4.5f) }
        }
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

    @Test
    fun `the header reads in every colour`() = each { theme, c, name, tone ->
        for (look in listOf("A", "B", "C")) {
            val t = headerTones(look, PageHead("Work", emptyList(), tone), c)
            see("$look $theme title", name, t.ink, t.surface, 3f)
            see("$look $theme line", name, t.quiet, t.surface, 4.5f)
            see("$look $theme button", name, t.ink, t.button, 3f)
        }
    }
    /** The owner's header at every setting of its background: its title and the clock, which has its colour, read. */
    @Test
    fun `the darker header reads however it's set`() = each { theme, c, name, tone ->
        for (darker in listOf(0, 7, 30, 40, 90)) for (tint in listOf(0, 20, 60)) {
            val surface = sunkSurface(tone, c, darker, tint)
            see("$darker $tint $theme title", name, c.foreground, surface, 4.5f)
            see("$darker $tint $theme line", name, c.mutedForeground.readOn(surface, c.foreground), surface, 4.5f)
        }
    }
}
