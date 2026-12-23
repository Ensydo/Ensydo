package com.ensydo.nativeapp.ui

import androidx.compose.foundation.background
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.padding
import androidx.compose.ui.Modifier
import androidx.compose.ui.unit.dp
import com.github.takahirom.roborazzi.captureRoboImage
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner
import org.robolectric.annotation.Config
import org.robolectric.annotation.GraphicsMode

/** The usage statistics' question under a page's title, 412 dp, light and dark (Notices.svelte's offer on phones). */
@RunWith(RobolectricTestRunner::class)
@GraphicsMode(GraphicsMode.Mode.NATIVE)
class UsageOfferScreenshotTest {
    private fun capture(name: String) = captureRoboImage("screenshots/$name.png") {
        EnsydoTheme {
            Box(Modifier.fillMaxSize().background(LocalColors.current.background)) {
                UsageOffer(UsageOfferView {}, Modifier.padding(start = 8.dp, end = 8.dp, top = 32.dp))
            }
        }
    }

    // @feature:onboarding.usage-stats-offer
    @Test
    @Config(qualifiers = "w412dp-h400dp-xxhdpi")
    fun usageOfferLight() = capture("usage-offer-light")

    // @feature:onboarding.usage-stats-offer
    @Test
    @Config(qualifiers = "w412dp-h400dp-night-xxhdpi")
    fun usageOfferDark() = capture("usage-offer-dark")
}
