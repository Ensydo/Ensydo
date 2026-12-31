package com.ensydo.nativeapp.ui

import androidx.compose.foundation.background
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.ui.Modifier
import com.ensydo.nativeapp.core.ScreenSource
import com.github.takahirom.roborazzi.captureRoboImage
import org.json.JSONObject
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner
import org.robolectric.annotation.Config
import org.robolectric.annotation.GraphicsMode

/** "Mentioned in" (Mentions.kt) as a page of the ⋯ menu, light and dark, and in German with large text, against app/screenshots. */
@RunWith(RobolectricTestRunner::class)
@GraphicsMode(GraphicsMode.Mode.NATIVE)
class MentionsScreenshotTest {
    private object Core : ScreenSource {
        override fun watch(key: String, onChange: () -> Unit): AutoCloseable {
            onChange()
            return AutoCloseable { }
        }

        override fun read(key: String): String = MODEL

        override fun send(event: () -> JSONObject) {}
    }

    private fun capture(name: String) = captureRoboImage("screenshots/$name.png") {
        EnsydoTheme { Column(Modifier.fillMaxWidth().background(LocalColors.current.popover)) { mentionsPage(Core, "t1")(SheetNav({}, {}, {})) } }
    }

    // @feature:tasks.mentioned-in
    @Test
    @Config(qualifiers = "w412dp-h915dp-xxhdpi")
    fun mentionsLight() = capture("mentions-light")

    // @feature:tasks.mentioned-in
    @Test
    @Config(qualifiers = "w412dp-h915dp-night-xxhdpi")
    fun mentionsDark() = capture("mentions-dark")

    // @feature:tasks.mentioned-in
    @Test
    @Config(qualifiers = "de-w412dp-h915dp-xxhdpi", fontScale = 2f)
    fun mentionsGermanLarge() = capture("mentions-de-large")

    private companion object {
        const val MODEL = """{"screen":"mentions","tasks":[
            {"id":"t2","title":"Measurements","note":true,"done":false,"listId":"l2","listName":"Home"},
            {"id":"t3","title":"Ask the joiner whether the worktop can be cut around the old chimney","note":false,"done":false,"listId":"l2","listName":"Home"},
            {"id":"t4","title":"Order the worktop","note":false,"done":true,"listId":"l3","listName":"Inbox"}]}"""
    }
}
