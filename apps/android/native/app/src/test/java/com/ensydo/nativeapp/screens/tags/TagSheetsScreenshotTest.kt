package com.ensydo.nativeapp.screens.tags

import androidx.compose.ui.test.onRoot
import com.ensydo.nativeapp.notes.NotesComposeTest
import com.ensydo.nativeapp.ui.EnsydoTheme
import com.ensydo.nativeapp.ui.FakeColorPicker
import com.ensydo.nativeapp.ui.SheetSurface
import com.github.takahirom.roborazzi.captureRoboImage
import org.junit.Test
import org.robolectric.annotation.Config

/** The sheets a tag's ⋮ opens, at the phone's 412 dp: its colour and its new name. */
class TagSheetsScreenshotTest : NotesComposeTest() {
    // @feature:tags.view
    @Test
    @Config(qualifiers = "w412dp-h915dp-xxhdpi")
    fun colourLight() {
        rule.setContent { EnsydoTheme { SheetSurface { TagColourBody("work", TagColour("red", picked = false), FakeColorPicker, { _, _ -> }) {} } } }
        await { count("color-swatches") > 0 }
        rule.onRoot().captureRoboImage("screenshots/tag-colour-light.png")
    }

    // @feature:tags.view
    @Test
    @Config(qualifiers = "w412dp-h915dp-night-xxhdpi")
    fun renameDark() {
        rule.setContent { EnsydoTheme { SheetSurface { TagRenameBody("work") {} } } }
        rule.onRoot().captureRoboImage("screenshots/tag-rename-dark.png")
    }
}
