package com.ensydo.nativeapp.screens.settings

import androidx.compose.runtime.Composable
import androidx.compose.runtime.CompositionLocalProvider
import androidx.compose.runtime.remember
import androidx.compose.runtime.snapshots.Snapshot
import androidx.compose.ui.test.onNodeWithTag
import androidx.compose.ui.test.onRoot
import androidx.compose.ui.test.performClick
import androidx.compose.ui.test.performTextInput
import com.ensydo.nativeapp.notes.NotesComposeTest
import com.ensydo.nativeapp.testing.setContentStillCaret
import com.ensydo.nativeapp.ui.Appearance
import com.ensydo.nativeapp.ui.Chrome
import com.ensydo.nativeapp.ui.EnsydoTheme
import com.ensydo.nativeapp.ui.EnsydoTokens
import com.ensydo.nativeapp.ui.LocalMotion
import com.ensydo.nativeapp.ui.Motion
import com.github.takahirom.roborazzi.captureRoboImage
import org.junit.Test
import org.robolectric.annotation.Config

/** Settings' search in the header, against app/screenshots. */
class SettingsSearchScreenshotTest : NotesComposeTest() {
    /** The header's search, open (nlwTtpgs): empty over the page, and with what it found on a page inside Settings. */
    private fun searching(name: String, query: String, content: @Composable () -> Unit) {
        rule.setContentStillCaret { EnsydoTheme { CompositionLocalProvider(LocalMotion provides Motion(reduced = true)) { content() } } }
        rule.onNodeWithTag("page-search").performClick()
        if (query.isNotEmpty()) {
            rule.onNodeWithTag("settings-search").performTextInput(query)
            await { count("settings-hit-0") == 1 }
        }
        rule.onRoot().captureRoboImage("screenshots/$name.png")
    }

    private val hits = SearchCore { listOf(SettingsHit("appearance", "Theme", setting = true), SettingsHit("general", "Date format", setting = true)) }

    // @feature:settings.sections-nav
    @Test
    @Config(qualifiers = "w412dp-h700dp-xxhdpi")
    fun search() = searching("settings-search", "") { SettingsHome(hits, sectionsSample(), remember { Chrome() }) { _, _ -> } }

    // @feature:settings.sections-nav
    @Test
    @Config(qualifiers = "w412dp-h700dp-night-xxhdpi")
    fun searchDark() = searching("settings-search-page-dark", "dark") {
        CompositionLocalProvider(LocalSettingsSearch provides SettingsSearch(hits, sectionsSample(), false) { _, _ -> }) {
            SettingsContent(Appearance(), SettingsModel(), remember { Chrome() }, {}, page = "appearance")
        }
    }

    /** On its way from the button to the whole line: the title has gone, what's in the field hasn't come. */
    // @feature:settings.sections-nav
    @Test
    @Config(qualifiers = "w412dp-h200dp-xxhdpi")
    fun growing() {
        rule.setContent { EnsydoTheme { SettingsHome(hits, sectionsSample(), remember { Chrome() }) { _, _ -> } } }
        rule.mainClock.autoAdvance = false
        rule.onNodeWithTag("page-search").performClick()
        rule.runOnUiThread { Snapshot.sendApplyNotifications() }
        rule.mainClock.advanceTimeBy(EnsydoTokens.duration.move.toLong() / 2 + 32)
        rule.onRoot().captureRoboImage("screenshots/settings-search-growing.png")
    }
}
