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
import androidx.test.core.app.ApplicationProvider
import com.ensydo.nativeapp.ui.EnsydoTheme
import com.ensydo.nativeapp.ui.Icons
import kotlinx.coroutines.runBlocking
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
    private val sample = JSONObject(javaClass.getResource("/routine-editor.json")!!.readText())

    /** Editor [i] of the sample's [from] on [page], as the sheet holds it. */
    private fun editor(name: String, i: Int, page: EditorPage, from: String = "editors") {
        // Lucide's icons read before, as an open app has them (the picker shows them at once).
        // This device's recents (none: another test's picks stay out of the picture).
        runBlocking {
            Icons.lucide(ApplicationProvider.getApplicationContext())
            Icons.load(ApplicationProvider.getApplicationContext())
        }
        capture(name, sample.getJSONArray(from).getJSONObject(i), page)
    }

    private fun capture(name: String, editor: JSONObject, page: EditorPage) = captureRoboImage("screenshots/$name.png") {
        EnsydoTheme {
            val c = LocalColors.current
            Box(Modifier.fillMaxSize().background(c.background).background(c.sheetScrim), contentAlignment = Alignment.BottomCenter) {
                val r = EnsydoTokens.radius.sheet
                Column(Modifier.fillMaxWidth().background(c.popover, RoundedCornerShape(topStart = r, topEnd = r)).padding(top = 20.dp)) {
                    RoutineEditor(RoutineEditorModel.parse(editor), { _, _, _ -> }, { _, _ -> }, page)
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

    @Test
    @Config(qualifiers = "w412dp-h915dp-xxhdpi")
    fun iconLight() = editor("routine-editor-icon-light", 1, EditorPage.Icon, "lookEditors")

    @Test
    @Config(qualifiers = "w412dp-h915dp-night-xxhdpi")
    fun iconDark() = editor("routine-editor-icon-dark", 1, EditorPage.Icon, "lookEditors")

    @Test
    @Config(qualifiers = "w412dp-h915dp-xxhdpi")
    fun remindersLight() = editor("routine-editor-reminders-light", 2, EditorPage.Reminders, "lookEditors")

    @Test
    @Config(qualifiers = "w412dp-h915dp-night-xxhdpi")
    fun remindersDark() = editor("routine-editor-reminders-dark", 2, EditorPage.Reminders, "lookEditors")

    @Test
    @Config(qualifiers = "w412dp-h915dp-xxhdpi")
    fun timeLight() = editor("routine-editor-time-light", 2, EditorPage.Time, "lookEditors")

    @Test
    @Config(qualifiers = "w412dp-h915dp-xxhdpi")
    fun mainWithLookLight() = editor("routine-editor-look-light", 2, EditorPage.Main, "lookEditors")

    // @feature:habits.create
    @Test
    @Config(qualifiers = "w412dp-h915dp-xxhdpi")
    fun placeLight() = editor("routine-editor-place-light", 0, EditorPage.Main, "placeEditors")

    // @feature:habits.create
    @Test
    @Config(qualifiers = "w412dp-h915dp-night-xxhdpi")
    fun placeDark() = editor("routine-editor-place-dark", 0, EditorPage.Main, "placeEditors")

    // @feature:habits.chores
    @Test
    @Config(qualifiers = "w412dp-h915dp-xxhdpi")
    fun whoLight() = editor("routine-editor-who-light", 3, EditorPage.Who, "placeEditors")

    // @feature:habits.chores
    @Test
    @Config(qualifiers = "w412dp-h915dp-night-xxhdpi")
    fun whoDark() = editor("routine-editor-who-dark", 3, EditorPage.Who, "placeEditors")

    // @feature:habits.create
    @Test
    @Config(qualifiers = "de-w412dp-h915dp-xxhdpi", fontScale = 1.5f)
    fun mainGermanLargeText() = editor("routine-editor-de-large", 2, EditorPage.Main, "lookEditors")

    // @feature:habits.goals
    @Test
    @Config(qualifiers = "de-w412dp-h915dp-xxhdpi", fontScale = 1.5f)
    fun oftenGermanLargeText() = editor("routine-editor-often-de-large", 2, EditorPage.Often)

    // @feature:habits.reminders
    @Test
    @Config(qualifiers = "w412dp-h915dp-xxhdpi", fontScale = 1.5f)
    fun timeLargeText() = editor("routine-editor-time-large", 2, EditorPage.Time, "lookEditors")
}
