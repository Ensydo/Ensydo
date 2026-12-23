package com.ensydo.nativeapp.ui

import androidx.compose.foundation.background
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.padding
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.semantics.SemanticsProperties
import androidx.compose.ui.test.SemanticsMatcher
import androidx.compose.ui.test.junit4.createComposeRule
import androidx.compose.ui.test.onNodeWithTag
import androidx.compose.ui.test.performClick
import androidx.compose.ui.unit.dp
import com.ensydo.nativeapp.AttachSources
import com.ensydo.nativeapp.R
import com.ensydo.nativeapp.core.FilesHub
import com.ensydo.nativeapp.core.FilesNote
import com.github.takahirom.roborazzi.captureScreenRoboImage
import org.junit.Assert.assertEquals
import org.junit.Rule
import org.junit.Test
import org.junit.rules.ExternalResource
import org.junit.rules.RuleChain
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner
import org.robolectric.annotation.Config
import org.robolectric.annotation.GraphicsMode

/** The card's attach menu: the web's AttachSourceSheet entries in its order, the camera and the scanner only where the phone has them. */
@RunWith(RobolectricTestRunner::class)
@GraphicsMode(GraphicsMode.Mode.NATIVE)
@Config(qualifiers = "w412dp-h500dp-xxhdpi")
class CardAttachMenuTest {
    private val compose = createComposeRule()

    // Robolectric needs the activity the compose rule starts known to the package manager.
    private val activity = object : ExternalResource() {
        override fun before() {
            val app = androidx.test.core.app.ApplicationProvider.getApplicationContext<android.app.Application>()
            org.robolectric.Shadows.shadowOf(app.packageManager)
                .addActivityIfNotPresent(android.content.ComponentName(app, androidx.activity.ComponentActivity::class.java))
        }
    }

    @get:Rule
    val chain: RuleChain = RuleChain.outerRule(activity).around(compose)

    private var drew = 0
    private val taking = AttachTaking(takePhoto = {}, choosePhotos = {}, chooseFiles = {}, scan = {}, draw = { drew++ })

    // Animations off: the menu is open at once, still.
    private fun open(sources: AttachSources) {
        compose.setContent {
            EnsydoTheme(Appearance(animations = AnimationsChoice.Off)) {
                Box(Modifier.fillMaxSize().background(LocalColors.current.background).padding(16.dp), contentAlignment = Alignment.BottomEnd) {
                    CardAttachButton(taking, sources = sources)
                }
            }
        }
        compose.onNodeWithTag("detail-attach").performClick()
        compose.waitForIdle()
    }

    private fun entries(): List<String> = compose
        .onAllNodes(SemanticsMatcher("tagged") { SemanticsProperties.TestTag in it.config }, useUnmergedTree = true)
        .fetchSemanticsNodes()
        .map { it.config[SemanticsProperties.TestTag] }
        .filter { it.startsWith("attach-") && it != "attach-menu" }

    // @feature:attachments.camera-scan
    @Test
    fun offersTheCameraAndTheScannerWhereThePhoneHasThem() {
        open(AttachSources(camera = true, scan = true))
        assertEquals(listOf("attach-camera", "attach-photos", "attach-files", "attach-scan", "attach-drawing"), entries())
    }

    // @feature:attachments.camera-scan
    @Test
    fun withoutACameraAppOrPlayServicesOnlyThePickers() {
        open(AttachSources())
        assertEquals(listOf("attach-photos", "attach-files", "attach-drawing"), entries())
    }

    // @feature:attachments.drawing
    @Test
    fun drawingOpensANewOne() {
        open(AttachSources())
        compose.onNodeWithTag("attach-drawing").performClick()
        compose.waitForIdle()
        assertEquals(1, drew)
        assertEquals(emptyList<String>(), entries())
    }

    // @feature:attachments.camera-scan
    @Test
    fun aScannerOrCameraThatGaveNothingSaysSo() {
        fun failed(code: String) = FilesNote.Done("attach", "task", null, null, "failed", code, null, null, null, null)
        assertEquals(R.string.attach_scan_failed, attachErrorWord(failed(FilesHub.SCAN_FAILED)))
        assertEquals(R.string.attach_camera_failed, attachErrorWord(failed(FilesHub.CAMERA_FAILED)))
    }

    // @feature:attachments.camera-scan
    @Test
    fun screenshotLight() {
        open(AttachSources(camera = true, scan = true))
        captureScreenRoboImage("screenshots/card-attach-menu-light.png")
    }

    // @feature:attachments.camera-scan
    @Test
    @Config(qualifiers = "w412dp-h500dp-night-xxhdpi")
    fun screenshotDark() {
        open(AttachSources(camera = true, scan = true))
        captureScreenRoboImage("screenshots/card-attach-menu-dark.png")
    }
}
