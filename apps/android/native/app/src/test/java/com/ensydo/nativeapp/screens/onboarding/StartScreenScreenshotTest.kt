package com.ensydo.nativeapp.screens.onboarding

import com.ensydo.nativeapp.ui.EnsydoTheme
import com.github.takahirom.roborazzi.captureRoboImage
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner
import org.robolectric.annotation.Config
import org.robolectric.annotation.GraphicsMode

/** The start screen at the phone's 412 dp, light and dark. */
@RunWith(RobolectricTestRunner::class)
@GraphicsMode(GraphicsMode.Mode.NATIVE)
class StartScreenScreenshotTest {
    private fun capture(name: String, local: Boolean = true) = captureRoboImage("screenshots/$name.png") {
        EnsydoTheme { StartScreen(busy = false, error = null, actions = StartActions({}, {}, {}), local = local) }
    }

    // @feature:onboarding.start-choice
    @Test
    @Config(qualifiers = "w412dp-h915dp-xxhdpi")
    fun light() = capture("start-screen-light")

    // @feature:onboarding.start-choice
    @Test
    @Config(qualifiers = "w412dp-h915dp-night-xxhdpi")
    fun dark() = capture("start-screen-dark")

    // Get started behind its developer switch (VGdZPQAR): what everyone sees for now.
    // @feature:onboarding.start-choice
    @Test
    @Config(qualifiers = "w412dp-h915dp-xxhdpi")
    fun accountsOnly() = capture("start-screen-accounts-light", local = false)
}
