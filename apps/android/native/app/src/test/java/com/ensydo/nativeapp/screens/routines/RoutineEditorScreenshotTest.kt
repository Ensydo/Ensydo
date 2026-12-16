package com.ensydo.nativeapp.screens.routines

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
 * The routine editor's pages at the phone's 412 dp, light and dark, on the core's own editors
 * (src/test/resources/routine-editor.json), against the recorded images in app/screenshots.
 */
@RunWith(RobolectricTestRunner::class)
@GraphicsMode(GraphicsMode.Mode.NATIVE)
class RoutineEditorScreenshotTest {
    private val editors = JSONObject(javaClass.getResource("/routine-editor.json")!!.readText()).getJSONArray("editors")

    /** Editor [i] of the sample on [page], as the sheet holds it. */
    private fun editor(name: String, i: Int, page: EditorPage) = captureRoboImage("screenshots/$name.png") {
        EnsydoTheme {
            val c = LocalColors.current
            Box(Modifier.fillMaxSize().background(c.background).background(c.sheetScrim), contentAlignment = Alignment.BottomCenter) {
                val r = EnsydoTokens.radius.sheet
                Column(Modifier.fillMaxWidth().background(c.popover, RoundedCornerShape(topStart = r, topEnd = r)).padding(top = 20.dp)) {
                    RoutineEditor(RoutineEditorModel.parse(editors.getJSONObject(i)), { _, _, _ -> }, { _, _ -> }, page)
                }
            }
        }
    }

    @Test
    @Config(qualifiers = "w412dp-h915dp-xxhdpi")
    fun newLight() = editor("routine-editor-light", 3, EditorPage.Main)

    @Test
    @Config(qualifiers = "w412dp-h915dp-night-xxhdpi")
    fun newDark() = editor("routine-editor-dark", 3, EditorPage.Main)

    @Test
    @Config(qualifiers = "w412dp-h915dp-xxhdpi")
    fun oftenLight() = editor("routine-editor-often-light", 0, EditorPage.Often)

    @Test
    @Config(qualifiers = "w412dp-h915dp-night-xxhdpi")
    fun oftenDark() = editor("routine-editor-often-dark", 0, EditorPage.Often)

    @Test
    @Config(qualifiers = "w412dp-h915dp-xxhdpi")
    fun customLight() = editor("routine-editor-custom-light", 2, EditorPage.Often)

    @Test
    @Config(qualifiers = "w412dp-h915dp-xxhdpi")
    fun amountLight() = editor("routine-editor-amount-light", 0, EditorPage.Amount)

    @Test
    @Config(qualifiers = "w412dp-h915dp-night-xxhdpi")
    fun amountDark() = editor("routine-editor-amount-dark", 0, EditorPage.Amount)
}
