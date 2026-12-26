package com.ensydo.nativeapp.movein

import androidx.compose.ui.test.hasTestTag
import androidx.compose.ui.test.onNodeWithTag
import androidx.compose.ui.test.performClick
import com.ensydo.nativeapp.notes.NotesComposeTest
import com.ensydo.nativeapp.ui.EnsydoTheme
import com.github.takahirom.roborazzi.captureRoboImage
import org.junit.Assert.assertEquals
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner
import org.robolectric.annotation.Config
import org.robolectric.annotation.GraphicsMode

/** What the first start after the update shows, against the recorded images in app/screenshots. */
@RunWith(RobolectricTestRunner::class)
@GraphicsMode(GraphicsMode.Mode.NATIVE)
class MoveInScreenshotTest {
    private fun capture(name: String, ended: Moved?) =
        captureRoboImage("screenshots/move-in-$name.png") { EnsydoTheme { MoveInScreen(ended, { 0.4f }) {} } }

    // @feature:app.move-in
    @Test
    @Config(qualifiers = "w412dp-h915dp-xxhdpi")
    fun moving() = capture("light", null)

    // @feature:app.move-in
    @Test
    @Config(qualifiers = "w412dp-h915dp-xxhdpi")
    fun failed() = capture("failed-light", Moved.Failed("store"))

    // @feature:app.move-in
    @Test
    @Config(qualifiers = "w412dp-h915dp-xxhdpi")
    fun leftBehind() = capture("left-light", Moved.Done(3))

    // @feature:app.move-in
    @Test
    @Config(qualifiers = "de-w412dp-h915dp-night-xxhdpi", fontScale = 1.5f)
    fun noSpaceGermanLarge() = capture("space-de-large-dark", Moved.NoSpace)
}

class MoveInScreenTest : NotesComposeTest() {
    // @feature:app.move-in
    @Test
    fun aFailedMoveOffersTryAgain() {
        var tried = 0
        rule.setContent { EnsydoTheme { MoveInScreen(Moved.Failed("store"), { 0f }) { tried++ } } }
        assertEquals(0, rule.onAllNodes(hasTestTag("move-in-progress")).fetchSemanticsNodes().size)
        rule.onNodeWithTag("move-in-retry").performClick()
        assertEquals(1, tried)
    }

    // @feature:app.move-in
    @Test
    fun whatWasLeftBehindIsSaidBeforeTheAppOpens() {
        var on = 0
        rule.setContent { EnsydoTheme { MoveInScreen(Moved.Done(2), { 1f }, onContinue = { on++ }) {} } }
        rule.onNodeWithTag("move-in-continue").performClick()
        assertEquals(1, on)
    }
}
