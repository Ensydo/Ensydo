package com.ensydo.nativeapp.movein

import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.setValue
import androidx.compose.ui.test.assertIsNotEnabled
import androidx.compose.ui.test.hasTestTag
import androidx.compose.ui.test.onNodeWithTag
import androidx.compose.ui.test.onNodeWithText
import androidx.compose.ui.test.performClick
import androidx.compose.ui.test.performTextInput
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
        captureRoboImage("screenshots/move-in-$name.png") { EnsydoTheme { MoveInScreen(ended, { 0.4f }, MoveInActions()) } }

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
    fun failedAgain() = capture("failed-again-light", Moved.Failed("store", Moved.Rest("u1"), lasting = true))

    // @feature:app.move-in
    @Test
    @Config(qualifiers = "w412dp-h915dp-xxhdpi")
    fun leftBehind() = capture("left-light", Moved.Done(3))

    // @feature:app.move-in
    @Test
    @Config(qualifiers = "de-w412dp-h915dp-night-xxhdpi", fontScale = 1.5f)
    fun noSpaceGermanLarge() = capture("space-de-large-dark", Moved.NoSpace)

    // @feature:app.move-in
    @Test
    @Config(qualifiers = "w412dp-h915dp-xxhdpi")
    fun logIn() = capture("login-light", Moved.Locked(Moved.Way.SignIn))

    // @feature:app.move-in
    @Test
    @Config(qualifiers = "de-w412dp-h915dp-night-xxhdpi", fontScale = 1.5f)
    fun recoveryKeyGermanLarge() = capture("recovery-de-large-dark", Moved.Locked(Moved.Way.RecoveryKey, wrong = true))

    // @feature:app.move-in
    @Test
    @Config(qualifiers = "w412dp-h915dp-xxhdpi")
    fun partlyLocked() = capture("locked-light", Moved.Locked(Moved.Way.None, Moved.Rest(entries = 12, some = true)))
}

class MoveInScreenTest : NotesComposeTest() {
    // @feature:app.move-in
    @Test
    fun aDeletionThatFailedIsSaidWithAnotherTry() {
        val said = mutableListOf<String>()
        rule.setContent { EnsydoTheme { StuckAlert({ said += "again" }) { said += "leave" } } }
        rule.onNodeWithTag("move-in-stuck-again").performClick()
        rule.onNodeWithTag("move-in-stuck-leave").performClick()
        assertEquals(listOf("again", "leave"), said)
    }

    // @feature:app.move-in
    @Test
    fun aFailedMoveOffersTryAgain() {
        var tried = 0
        rule.setContent { EnsydoTheme { MoveInScreen(Moved.Failed("store"), { 0f }, MoveInActions(onTryAgain = { tried++ })) } }
        assertEquals(0, rule.onAllNodes(hasTestTag("move-in-progress")).fetchSemanticsNodes().size)
        rule.onNodeWithTag("move-in-retry").performClick()
        assertEquals(1, tried)
    }

    // @feature:app.move-in
    @Test
    fun afterASecondFailureTheyMayGoOnWithout() {
        var ended by mutableStateOf<Moved>(Moved.Failed("store"))
        var gone: Moved.Rest? = null
        rule.setContent { EnsydoTheme { MoveInScreen(ended, { 0f }, MoveInActions(onWithout = { gone = it })) } }
        rule.onNodeWithTag("move-in-without").assertDoesNotExist()
        val rest = Moved.Rest("u1")
        rule.runOnIdle { ended = Moved.Failed("store", rest, lasting = true) }
        rule.onNodeWithTag("move-in-retry").assertExists()
        rule.onNodeWithTag("move-in-without").performClick()
        // Nobody could count it: said without a number.
        rule.onNodeWithText("Everything from the old app stays behind", substring = true).assertExists()
        rule.onNodeWithTag("move-in-without-confirm").performClick()
        assertEquals(rest, gone)
    }

    // @feature:app.move-in
    @Test
    fun whatWasLeftBehindIsSaidBeforeTheAppOpens() {
        var on = 0
        rule.setContent { EnsydoTheme { MoveInScreen(Moved.Done(2), { 1f }, MoveInActions(onContinue = { on++ })) } }
        rule.onNodeWithTag("move-in-continue").performClick()
        assertEquals(1, on)
    }

    // @feature:app.move-in
    @Test
    fun aWrongRecoveryKeyIsSaidAndTheFieldEmptyAgain() {
        val typed = mutableListOf<String>()
        rule.setContent { EnsydoTheme { MoveInScreen(Moved.Locked(Moved.Way.RecoveryKey, wrong = true), { 0f }, MoveInActions(onUnlock = { typed += it })) } }
        rule.onNodeWithTag("move-in-wrong").assertExists()
        rule.onNodeWithTag("move-in-unlock").assertIsNotEnabled()
        rule.onNodeWithTag("move-in-key").performTextInput("ABCD")
        rule.onNodeWithTag("move-in-unlock").performClick()
        assertEquals(listOf("ABCD"), typed)
        rule.onNodeWithTag("move-in-unlock").assertIsNotEnabled()
    }

    // @feature:app.move-in
    @Test
    fun goingOnWithoutIsAskedOnceMore() {
        var gone: Moved.Rest? = null
        val rest = Moved.Rest("p1", local = true, entries = 3)
        rule.setContent { EnsydoTheme { MoveInScreen(Moved.Locked(Moved.Way.None, rest), { 0f }, MoveInActions(onWithout = { gone = it })) } }
        assertEquals(0, rule.onAllNodes(hasTestTag("move-in-rest")).fetchSemanticsNodes().size)
        rule.onNodeWithTag("move-in-without").performClick()
        rule.onNodeWithTag("move-in-without-cancel").performClick()
        assertEquals(null, gone)
        rule.onNodeWithTag("move-in-without").performClick()
        rule.onNodeWithTag("move-in-without-confirm").performClick()
        assertEquals(rest, gone)
    }

    // @feature:app.move-in
    @Test
    fun aLogInIsTheOnlyWayOfferedWhenItBringsEverything() {
        var rest: Moved.Rest? = null
        val asked = Moved.Rest("u1", server = "https://ensydo.example.org", entries = 3)
        rule.setContent { EnsydoTheme { MoveInScreen(Moved.Locked(Moved.Way.SignIn, asked), { 0f }, MoveInActions(onLogIn = { rest = it })) } }
        assertEquals(0, rule.onAllNodes(hasTestTag("move-in-without")).fetchSemanticsNodes().size)
        rule.onNodeWithTag("move-in-login").performClick()
        assertEquals(asked, rest)
    }
}
