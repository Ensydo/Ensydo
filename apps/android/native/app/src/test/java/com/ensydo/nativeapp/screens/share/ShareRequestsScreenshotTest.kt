package com.ensydo.nativeapp.screens.share

import androidx.compose.foundation.background
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.unit.dp
import com.ensydo.nativeapp.ui.EnsydoTheme
import com.ensydo.nativeapp.ui.EnsydoTokens
import com.ensydo.nativeapp.ui.LocalColors
import com.github.takahirom.roborazzi.captureRoboImage
import org.json.JSONObject
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner
import org.robolectric.annotation.Config
import org.robolectric.annotation.GraphicsMode

/**
 * A share request at the phone's 412 dp, light and dark, from the core's sample
 * (share-requests.json): Carol's accepted one as "Joining …" on top, and Bob's sheet with his
 * security code, as it comes and with his key changed.
 */
// @feature:share.admin-invite
@RunWith(RobolectricTestRunner::class)
@GraphicsMode(GraphicsMode.Mode.NATIVE)
class ShareRequestsScreenshotTest {
    private val sample = ShareRequestsModel.parse(JSONObject(javaClass.getResource("/share-requests.json")!!.readText()))

    private fun capture(name: String, keyChanged: Boolean) = captureRoboImage("screenshots/$name.png") {
        EnsydoTheme {
            val c = LocalColors.current
            Box(Modifier.fillMaxSize().background(c.background)) {
                JoiningBannersContent(sample.requests.filter { it.accepted }, Modifier.padding(top = 24.dp).padding(horizontal = 12.dp))
                Box(Modifier.fillMaxSize().background(c.sheetScrim))
                val r = EnsydoTokens.radius.sheet
                Column(
                    Modifier.align(Alignment.BottomCenter).fillMaxWidth()
                        .background(c.popover, RoundedCornerShape(topStart = r, topEnd = r)).padding(top = 20.dp),
                ) {
                    ShareRequestContent(sample.requests.first().copy(keyChanged = keyChanged), busy = false, failed = false, onAccept = {}, onDecline = {})
                }
            }
        }
    }

    @Test
    @Config(qualifiers = "w412dp-h915dp-xxhdpi")
    fun light() = capture("share-request-light", keyChanged = false)

    @Test
    @Config(qualifiers = "w412dp-h915dp-night-xxhdpi")
    fun dark() = capture("share-request-dark", keyChanged = false)

    @Test
    @Config(qualifiers = "w412dp-h915dp-xxhdpi")
    fun keyChangedLight() = capture("share-request-key-changed-light", keyChanged = true)

    @Test
    @Config(qualifiers = "w412dp-h915dp-night-xxhdpi")
    fun keyChangedDark() = capture("share-request-key-changed-dark", keyChanged = true)
}
