package com.ensydo.nativeapp.notes

import android.graphics.BitmapFactory
import androidx.compose.foundation.background
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.padding
import androidx.compose.runtime.CompositionLocalProvider
import androidx.compose.ui.Modifier
import androidx.compose.ui.graphics.asImageBitmap
import androidx.compose.ui.unit.dp
import com.ensydo.nativeapp.ui.EnsydoTheme
import com.ensydo.nativeapp.ui.LocalColors
import com.github.takahirom.roborazzi.captureRoboImage
import kotlinx.coroutines.runBlocking
import org.json.JSONObject
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner
import org.robolectric.annotation.Config
import org.robolectric.annotation.GraphicsMode

/**
 * A note with a Mermaid block at the phone's 412 dp, light and dark. There is no WebView on the JVM:
 * the pictures are what the page (assets/diagram/diagram.js) made of the sample's text in Chromium with the
 * app's colours at 3×, recorded in src/test/resources (diagram-light.png, diagram-dark.png, diagram-sample.json).
 * Compared with app/screenshots (`./gradlew :app:recordRoborazziPlayRelease` records them anew).
 */
// @feature:tasks.description-diagrams
@RunWith(RobolectricTestRunner::class)
@GraphicsMode(GraphicsMode.Mode.NATIVE)
class DiagramScreenshotTest {
    private val sample = JSONObject(javaClass.getResource("/diagram-sample.json")!!.readText())
    private val source = sample.getString("source")

    private fun picture(name: String) = BitmapFactory.decodeStream(javaClass.getResourceAsStream("/$name.png")).asImageBitmap()

    private val renderer = FakeDiagramRenderer(
        size = sample.getDouble("width").toFloat() to sample.getDouble("height").toFloat(),
        image = { picture(if (it.dark) "diagram-dark" else "diagram-light") },
    )

    private fun row(i: Int, kind: RowKind, text: String, diagram: Boolean = false) =
        NoteRow(listOf(i), kind, 0, 0, NoteMarker.None, 0, null, text, emptyList(), diagram = diagram)

    private val model = NotesModel(
        listOf(
            row(0, RowKind.Paragraph, "How the trip gets booked:"),
            row(1, RowKind.Code, source, diagram = true),
            row(2, RowKind.Paragraph, "Then we pack."),
        ),
        null,
        "{}",
        "",
        0,
    )

    private fun capture(name: String, dark: Boolean) {
        val drawer = DiagramDrawer(renderer)
        // Drawn before the screenshot (nothing waits for a WebView here).
        runBlocking { drawer.draw(source, DiagramTheme.of(com.ensydo.nativeapp.ui.EnsydoColors(dark))) }
        captureRoboImage("screenshots/$name.png") {
            EnsydoTheme {
                CompositionLocalProvider(LocalDiagrams provides drawer) {
                    Box(Modifier.fillMaxSize().background(LocalColors.current.taskCard).padding(16.dp)) {
                        NotesEditorContent(model, { true }, { _, _, _ -> })
                    }
                }
            }
        }
    }

    private fun full(name: String, dark: Boolean) {
        val drawn = runBlocking { renderer.render(source, DiagramTheme.of(com.ensydo.nativeapp.ui.EnsydoColors(dark)), 3f) } as DiagramResult.Drawn
        captureRoboImage("screenshots/$name.png") { EnsydoTheme { DiagramViewerContent(drawn) {} } }
    }

    @Test
    @Config(qualifiers = "w412dp-h640dp-xxhdpi")
    fun fullSizeLight() = full("notes-diagram-full-light", dark = false)

    @Test
    @Config(qualifiers = "w412dp-h640dp-night-xxhdpi")
    fun fullSizeDark() = full("notes-diagram-full-dark", dark = true)

    @Test
    @Config(qualifiers = "w412dp-h640dp-xxhdpi")
    fun light() = capture("notes-diagram-light", dark = false)

    @Test
    @Config(qualifiers = "w412dp-h640dp-night-xxhdpi")
    fun dark() = capture("notes-diagram-dark", dark = true)
}
