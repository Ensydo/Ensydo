package com.ensydo.nativeapp.ui

import androidx.compose.foundation.background
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.padding
import androidx.compose.runtime.CompositionLocalProvider
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.unit.dp
import com.github.takahirom.roborazzi.captureRoboImage
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner
import org.robolectric.annotation.Config
import org.robolectric.annotation.GraphicsMode

/** The activity cards at the top of a phone's screen, 412 dp, light and dark (ActivityCard.svelte on phones). */
@RunWith(RobolectricTestRunner::class)
@GraphicsMode(GraphicsMode.Mode.NATIVE)
class ActivityCardScreenshotTest {
    private fun capture(name: String) = captureRoboImage("screenshots/$name.png") {
        EnsydoTheme {
            CompositionLocalProvider(LocalMotion provides Motion(reduced = true)) {
                Column(
                    Modifier.fillMaxSize().background(LocalColors.current.background).padding(start = 10.dp, end = 10.dp, top = 32.dp),
                    verticalArrangement = Arrangement.spacedBy(16.dp),
                    horizontalAlignment = Alignment.CenterHorizontally,
                ) {
                    OthersActivityCard(ActivityFixtures.comment, onOpen = {}, onClose = {})
                    OthersActivityCard(ActivityFixtures.summed, onOpen = {}, onClose = {})
                    OwnCapsule(ActivityFixtures.own, onOpen = {}, onClose = {})
                    OwnActivityCard(ActivityFixtures.own, onOpen = {}, onClose = {})
                }
            }
        }
    }

    // @feature:updates.shared-notices @feature:updates.own-devices
    @Test
    @Config(qualifiers = "w412dp-h640dp-xxhdpi")
    fun activityCardsLight() = capture("activity-cards-light")

    // @feature:updates.shared-notices @feature:updates.own-devices
    @Test
    @Config(qualifiers = "w412dp-h640dp-night-xxhdpi")
    fun activityCardsDark() = capture("activity-cards-dark")
}
