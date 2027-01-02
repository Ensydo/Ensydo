package com.ensydo.nativeapp.screens.routines

import androidx.compose.ui.test.hasTestTag
import com.ensydo.nativeapp.notes.NotesComposeTest
import com.ensydo.nativeapp.testing.pictureOnce
import org.junit.Test
import org.robolectric.annotation.Config

/**
 * The Routines page in the views longer than the screen, as [RoutinesScreenshotTest]: pictured once
 * the jump button, which only comes when the page is laid out, has faded in (5Pc6Ajlu).
 */
class RoutinesLongViewScreenshotTest : NotesComposeTest() {
    private fun view(name: String, view: RoutinesView) = rule.pictureOnce(hasTestTag("jump-menu-button"), "screenshots/$name.png") { RoutinesIn(view) }

    // @feature:habits.page
    @Test
    @Config(qualifiers = "w412dp-h915dp-xxhdpi")
    fun weekViewLight() = view("routines-week-light", RoutinesView.Week)

    // @feature:habits.page
    @Test
    @Config(qualifiers = "w412dp-h915dp-night-xxhdpi")
    fun weekViewDark() = view("routines-week-dark", RoutinesView.Week)

    // @feature:habits.page
    @Test
    @Config(qualifiers = "w412dp-h915dp-xxhdpi")
    fun yearViewLight() = view("routines-year-light", RoutinesView.Year)

    // @feature:habits.page
    @Test
    @Config(qualifiers = "w412dp-h915dp-night-xxhdpi")
    fun yearViewDark() = view("routines-year-dark", RoutinesView.Year)
}
