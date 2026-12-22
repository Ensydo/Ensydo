package com.ensydo.nativeapp.ui

import androidx.compose.foundation.background
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.ui.Modifier
import com.ensydo.nativeapp.ui.account.DeviceLinkActions
import com.ensydo.nativeapp.ui.account.DeviceLinkAskDialog
import com.ensydo.nativeapp.ui.account.DeviceLinkBody
import com.ensydo.nativeapp.ui.account.DeviceLinkAsk
import com.ensydo.nativeapp.ui.account.LinkPhase
import com.ensydo.nativeapp.ui.account.LinkShown
import com.ensydo.nativeapp.ui.account.Qr
import com.github.takahirom.roborazzi.captureRoboImage
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner
import org.robolectric.annotation.Config
import org.robolectric.annotation.GraphicsMode

/** Unlocking with another device at the phone's 412 dp: the QR code (light, dark), and the ask on the unlocked phone (dark). */
@RunWith(RobolectricTestRunner::class)
@GraphicsMode(GraphicsMode.Mode.NATIVE)
class DeviceLinkScreenshotTest {
    private companion object { const val SIZE = 33 }

    private val url = "https://app.ensydo.com/link#AAAAAAAAAAAAAAAAAAAAAA.bbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb.cccccccccccccccccccccc"

    // The unit tests run without the core's native library: a fixed code-shaped pattern stands in for qrCode(url).
    private fun shown(): LinkShown = LinkShown(LinkPhase.Waiting, url, Qr(SIZE, BooleanArray(SIZE * SIZE) { dark(it % SIZE, it / SIZE) }))

    private fun finder(x: Int, y: Int): Boolean? {
        for ((fx, fy) in listOf(0 to 0, SIZE - 7 to 0, 0 to SIZE - 7)) {
            val dx = x - fx
            val dy = y - fy
            if (dx in -1..7 && dy in -1..7) {
                if (dx !in 0..6 || dy !in 0..6) return false
                val ring = maxOf(kotlin.math.abs(dx - 3), kotlin.math.abs(dy - 3))
                return ring != 2
            }
        }
        return null
    }

    private fun dark(x: Int, y: Int) = finder(x, y) ?: (((x * 7 + y * 13) xor (x * y)) % 3 == 0)

    private fun capture(name: String, shown: LinkShown) = captureRoboImage("screenshots/$name.png") {
        EnsydoTheme { Column(Modifier.fillMaxWidth().background(LocalColors.current.popover)) { DeviceLinkBody(shown, DeviceLinkActions()) } }
    }

    // @feature:account.unlock-other-device
    @Test
    @Config(qualifiers = "w412dp-h915dp-xxhdpi")
    fun waitingLight() = capture("device-link-light", shown())

    // @feature:account.unlock-other-device
    @Test
    @Config(qualifiers = "w412dp-h915dp-night-xxhdpi")
    fun waitingDark() = capture("device-link-dark", shown())

    // @feature:account.unlock-other-device
    @Test
    @Config(qualifiers = "w412dp-h915dp-night-xxhdpi")
    fun askDark() = captureRoboImage("screenshots/device-link-ask-dark.png") {
        EnsydoTheme { DeviceLinkAskDialog(DeviceLinkAsk("https://app.ensydo.com", "id", "hash", null), {}, {}) }
    }
}
