package com.ensydo.nativeapp.ui

import androidx.compose.foundation.background
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.padding
import androidx.compose.ui.Modifier
import androidx.compose.ui.unit.dp
import androidx.test.core.app.ApplicationProvider
import com.github.takahirom.roborazzi.captureRoboImage
import kotlinx.coroutines.runBlocking
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner
import org.robolectric.annotation.Config
import org.robolectric.annotation.GraphicsMode

/** The icon picker at the phone's 412 dp, light and dark, against the recorded images in app/screenshots. */
@RunWith(RobolectricTestRunner::class)
@GraphicsMode(GraphicsMode.Mode.NATIVE)
class IconChooserScreenshotTest {
    private fun picker(name: String, value: String?) {
        // Lucide's icons and the emoji read before, as an open app has them (the picker shows them at
        // once; unread, the emoji tab would be drawn empty unless an earlier test in this JVM had read
        // them), and this device's recents (none: another test's picks stay out of the picture).
        runBlocking {
            Icons.lucide(ApplicationProvider.getApplicationContext())
            Icons.emoji(ApplicationProvider.getApplicationContext())
            Icons.load(ApplicationProvider.getApplicationContext())
        }
        captureRoboImage("screenshots/$name.png") {
            EnsydoTheme {
                val c = LocalColors.current
                Box(Modifier.fillMaxWidth().background(c.popover).padding(16.dp)) {
                    IconChooser(value, c.foreground) {}
                }
            }
        }
    }

    @Test
    @Config(qualifiers = "w412dp-h915dp-xxhdpi")
    fun iconsLight() = picker("icon-chooser-light", "lucide:dumbbell")

    @Test
    @Config(qualifiers = "w412dp-h915dp-night-xxhdpi")
    fun iconsDark() = picker("icon-chooser-dark", "lucide:dumbbell")

    /** The first group, as a new list opens it. */
    @Test
    @Config(qualifiers = "w412dp-h915dp-xxhdpi")
    fun firstLight() = picker("icon-chooser-first-light", "lucide:list")

    @Test
    @Config(qualifiers = "w412dp-h915dp-night-xxhdpi")
    fun firstDark() = picker("icon-chooser-first-dark", "lucide:list")

    /** An icon in no group: among the recent ones, picked. */
    @Test
    @Config(qualifiers = "w412dp-h915dp-xxhdpi")
    fun outsideLight() = picker("icon-chooser-outside-light", "lucide:biohazard")

    @Test
    @Config(qualifiers = "w412dp-h915dp-xxhdpi")
    fun emojiLight() = picker("icon-chooser-emoji-light", "emoji:🏃")
}
