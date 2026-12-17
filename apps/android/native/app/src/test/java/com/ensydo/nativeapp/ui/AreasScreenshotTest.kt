package com.ensydo.nativeapp.ui

import com.github.takahirom.roborazzi.captureRoboImage
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner
import org.robolectric.annotation.Config
import org.robolectric.annotation.GraphicsMode

/** An area's Archive with lists inside: its question at the phone's 412 dp, in English and German, against app/screenshots. */
@RunWith(RobolectricTestRunner::class)
@GraphicsMode(GraphicsMode.Mode.NATIVE)
class AreasScreenshotTest {
    // @feature:areas.archive-delete
    @Test
    @Config(qualifiers = "w412dp-h915dp-xxhdpi")
    fun archiveDialog() = capture("area-archive-dialog-light")

    // The German words are longer: the buttons wrap rather than run off the dialog.
    // @feature:areas.archive-delete
    @Test
    @Config(qualifiers = "de-w412dp-h915dp-xxhdpi")
    fun archiveDialogGerman() = capture("area-archive-dialog-de")

    private fun capture(name: String) = captureRoboImage("screenshots/$name.png") {
        EnsydoTheme { AreaListsDialog(AreaAsk("home", "Home", listOf("Garden", "Groceries"), trash = false), {}, {}) }
    }
}
