package com.ensydo.nativeapp.screens.share

import androidx.compose.foundation.background
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.ui.Modifier
import androidx.compose.ui.test.onRoot
import com.ensydo.nativeapp.notes.NotesComposeTest
import com.ensydo.nativeapp.ui.EnsydoTheme
import com.ensydo.nativeapp.ui.LocalColors
import com.github.takahirom.roborazzi.captureRoboImage
import org.junit.Test
import org.robolectric.annotation.Config

/**
 * Share in a local profile at the phone's 412 dp, light and dark: why sharing needs sync, what it
 * gives, Start syncing to share and Not now (the web's SyncNeededSheet).
 */
class SyncNeededScreenshotTest : NotesComposeTest() {
    private fun sheet(name: String) {
        rule.setContent {
            EnsydoTheme {
                Column(Modifier.fillMaxWidth().background(LocalColors.current.popover)) {
                    SyncNeededBody("Together", canStart = true, onStart = {}, onNotNow = {})
                }
            }
        }
        rule.onRoot().captureRoboImage("screenshots/$name.png")
    }

    // @feature:onboarding.local-mode
    @Test
    @Config(qualifiers = "w412dp-h915dp-xxhdpi")
    fun syncNeededLight() = sheet("sync-needed-share-light")

    // @feature:onboarding.local-mode
    @Test
    @Config(qualifiers = "w412dp-h915dp-night-xxhdpi")
    fun syncNeededDark() = sheet("sync-needed-share-dark")
}
