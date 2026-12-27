package com.ensydo.nativeapp.ui

import androidx.compose.foundation.background
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.padding
import androidx.compose.ui.Modifier
import androidx.compose.ui.unit.dp
import com.ensydo.nativeapp.ui.account.LinkTake
import com.ensydo.nativeapp.ui.account.PasteLinkBody
import com.ensydo.nativeapp.ui.account.UnlockOtherGroup
import com.github.takahirom.roborazzi.captureRoboImage
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner
import org.robolectric.annotation.Config
import org.robolectric.annotation.GraphicsMode

/** Settings' "Unlock another device" at the phone's 412 dp (light, dark), and its paste sheet (dark). */
@RunWith(RobolectricTestRunner::class)
@GraphicsMode(GraphicsMode.Mode.NATIVE)
class UnlockOtherScreenshotTest {
    private fun group(name: String) = captureRoboImage("screenshots/$name.png") {
        EnsydoTheme {
            SettingsFrame {
                Column(Modifier.fillMaxWidth().padding(vertical = 16.dp)) { UnlockOtherGroup(camera = true, take = { LinkTake.NotALink }) }
            }
        }
    }

    // @feature:account.unlock-other-device
    @Test
    @Config(qualifiers = "w412dp-h300dp-xxhdpi")
    fun rowLight() = group("unlock-other-light")

    // @feature:account.unlock-other-device
    @Test
    @Config(qualifiers = "w412dp-h300dp-night-xxhdpi")
    fun rowDark() = group("unlock-other-dark")

    // @feature:account.unlock-other-device
    @Test
    @Config(qualifiers = "w412dp-h500dp-night-xxhdpi")
    fun pasteDark() = captureRoboImage("screenshots/unlock-other-paste-dark.png") {
        EnsydoTheme { Column(Modifier.fillMaxWidth().background(LocalColors.current.popover)) { PasteLinkBody({ LinkTake.Asked }, {}) } }
    }
}
