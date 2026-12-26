package com.ensydo.nativeapp.ui

import androidx.compose.foundation.background
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.ui.Modifier
import androidx.compose.ui.test.onNodeWithTag
import androidx.compose.ui.test.onRoot
import androidx.compose.ui.test.performClick
import androidx.test.core.app.ApplicationProvider
import com.ensydo.nativeapp.notes.NotesComposeTest
import com.github.takahirom.roborazzi.captureRoboImage
import kotlinx.coroutines.runBlocking
import org.junit.Test
import org.robolectric.annotation.Config

/**
 * Edit list's sheet at the phone's 412 dp: the icon's tile beside the name, and its second page,
 * Icon and colour (`./gradlew :app:recordRoborazziPlayRelease` records them anew after a change on
 * purpose).
 */
class ListEditScreenshotTest : NotesComposeTest() {
    private fun sheet(name: String, look: Boolean) {
        runBlocking {
            Icons.lucide(ApplicationProvider.getApplicationContext())
            Icons.load(ApplicationProvider.getApplicationContext())
        }
        rule.setContent {
            EnsydoTheme {
                Column(Modifier.fillMaxWidth().background(LocalColors.current.popover)) {
                    ListEditBody("Garden", "teal", "lucide:house", FakeColorPicker) { _, _, _, _, _, _, _ -> }
                }
            }
        }
        if (look) rule.onNodeWithTag("list-icon-button").performClick()
        rule.onRoot().captureRoboImage("screenshots/$name.png")
    }

    // @feature:lists.edit
    @Test
    @Config(qualifiers = "w412dp-h915dp-xxhdpi")
    fun editLight() = sheet("list-edit-light", look = false)

    @Test
    @Config(qualifiers = "w412dp-h915dp-night-xxhdpi")
    fun editDark() = sheet("list-edit-dark", look = false)

    @Test
    @Config(qualifiers = "w412dp-h915dp-xxhdpi")
    fun iconAndColourLight() = sheet("list-look-light", look = true)

    @Test
    @Config(qualifiers = "w412dp-h915dp-night-xxhdpi")
    fun iconAndColourDark() = sheet("list-look-dark", look = true)
}
