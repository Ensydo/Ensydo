package com.ensydo.nativeapp.ui

import com.ensydo.nativeapp.core.ShareAsk
import com.github.takahirom.roborazzi.captureRoboImage
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner
import org.robolectric.annotation.Config
import org.robolectric.annotation.GraphicsMode

/** A list's move into or out of a shared area: its question at the phone's 412 dp, against app/screenshots. */
@RunWith(RobolectricTestRunner::class)
@GraphicsMode(GraphicsMode.Mode.NATIVE)
class AreaMoveDialogScreenshotTest {
    // @feature:areas.share-confirm
    @Test
    @Config(qualifiers = "w412dp-h915dp-xxhdpi")
    fun share() = capture("area-move-share-light", ThemeChoice.LIGHT, AreaMove("g", "f", ask = ShareAsk.Share, listName = "Groceries", areaName = "Family"))

    // The German words are longer: the three buttons wrap rather than run off the dialog.
    // @feature:areas.share-confirm
    @Test
    @Config(qualifiers = "de-w412dp-h915dp-xxhdpi")
    fun unshareGermanDark() = capture("area-move-unshare-de-dark", ThemeChoice.DARK, AreaMove("c", null, ask = ShareAsk.Unshare("Club"), listName = "Chess"))

    // A Stop sharing that failed: what happened and the way to Share.
    // @feature:areas.share-confirm
    @Test
    @Config(qualifiers = "w412dp-h915dp-xxhdpi")
    fun unshareFailed() = captureRoboImage("screenshots/area-unshare-failed-light.png") {
        EnsydoTheme(Appearance(ThemeChoice.LIGHT)) { UnshareFailedDialog(UnshareFailed("c", "Chess"), {}, {}) }
    }

    private fun capture(name: String, theme: String, move: AreaMove) = captureRoboImage("screenshots/$name.png") {
        EnsydoTheme(Appearance(theme)) { AreaMoveDialog(move) { _, _ -> } }
    }
}
