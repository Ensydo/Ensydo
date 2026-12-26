package com.ensydo.nativeapp.screens.onboarding

import androidx.compose.runtime.mutableStateOf
import androidx.compose.ui.test.assertIsNotEnabled
import androidx.compose.ui.test.onNodeWithTag
import androidx.compose.ui.test.onNodeWithText
import androidx.compose.ui.test.performClick
import androidx.compose.ui.test.performScrollTo
import androidx.compose.ui.test.performTextInput
import com.ensydo.nativeapp.core.Aside
import com.ensydo.nativeapp.core.LostData
import com.ensydo.nativeapp.notes.NotesComposeTest
import com.ensydo.nativeapp.ui.EnsydoTheme
import com.github.takahirom.roborazzi.captureRoboImage
import org.junit.Assert.assertEquals
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner
import org.robolectric.annotation.Config
import org.robolectric.annotation.GraphicsMode
import uniffi.ensydo_core_uniffi.WayBackOwner

private const val DAY = 1_798_200_000_000L
private fun local(n: Int, opens: Boolean = true) = Aside.Lost(n, WayBackOwner("p1", "", true, opens), DAY)
private fun account(n: Int) = Aside.Lost(n, WayBackOwner("u1", "https://ensydo.example.org", false, true), DAY)
private fun kept(lost: Aside.Lost) = lost.copy(kept = true)

/** The page of the tasks this phone can't open, against the recorded images in app/screenshots. */
@RunWith(RobolectricTestRunner::class)
@GraphicsMode(GraphicsMode.Mode.NATIVE)
class LostScreenshotTest {
    private fun capture(name: String, data: LostData) = captureRoboImage("screenshots/lost-$name.png") { EnsydoTheme { LostScreen(data, LostActions()) } }

    // @feature:app.lost-key
    @Test
    @Config(qualifiers = "w412dp-h915dp-xxhdpi")
    fun profile() = capture("local-light", LostData(listOf(local(0))))

    // @feature:app.lost-key
    @Test
    @Config(qualifiers = "de-w412dp-h915dp-night-xxhdpi", fontScale = 1.5f)
    fun accountGermanLarge() = capture("account-de-large-dark", LostData(listOf(account(0))))

    // @feature:app.lost-key
    @Test
    @Config(qualifiers = "w412dp-h915dp-xxhdpi")
    fun several() = capture("several-light", LostData(listOf(account(2), local(1, opens = false)), problem = LostData.Problem(1, LostData.Kind.Failed)))

    // @feature:app.lost-key
    @Test
    @Config(qualifiers = "w412dp-h915dp-xxhdpi")
    fun failed() = capture("failed-light", LostData(listOf(account(1)), failed = true))

    // @feature:app.lost-key
    @Test
    @Config(qualifiers = "w412dp-h915dp-xxhdpi")
    fun keptAside() = capture("kept-light", LostData(listOf(kept(account(2)), kept(local(1)))))

    // @feature:app.lost-key
    @Test
    @Config(qualifiers = "de-w412dp-h915dp-night-xxhdpi", fontScale = 1.5f)
    fun keptAsideGermanLarge() = capture("kept-de-large-dark", LostData(listOf(kept(account(2)), kept(local(1)))))
}

@RunWith(RobolectricTestRunner::class)
@Config(qualifiers = "w412dp-h915dp-xxhdpi")
class LostScreenTest : NotesComposeTest() {
    private val taps = mutableListOf<String>()
    private val on = LostActions({ taps += "login" }, { n, key -> taps += "open $n $key" }, { taps += "delete $it" }, { taps += "without" }, { taps += "again" })

    // @feature:app.lost-key
    @Test
    fun aRecoveryKeyIsTypedForItsProfile() {
        rule.setContent { EnsydoTheme { LostScreen(LostData(listOf(account(2), local(1))), on) } }
        rule.onNodeWithTag("lost-login-2").performScrollTo().performClick()
        rule.onNodeWithTag("lost-open-1").assertIsNotEnabled()
        rule.onNodeWithTag("lost-key-1").performScrollTo().performTextInput("ABCD")
        rule.onNodeWithTag("lost-open-1").performScrollTo().performClick()
        rule.onNodeWithTag("lost-without").performScrollTo().performClick()
        assertEquals(listOf("login", "open 1 ABCD", "without"), taps)
    }

    // @feature:app.lost-key
    @Test
    fun deletingIsAskedOnceMoreAndSaysWhose() {
        rule.setContent { EnsydoTheme { LostScreen(LostData(listOf(account(2))), on) } }
        rule.onNodeWithTag("lost-delete-2").performScrollTo().performClick()
        rule.onNodeWithText("Account at ensydo.example.org\n", substring = true, useUnmergedTree = true).assertExists()
        rule.onNodeWithTag("lost-delete-cancel").performClick()
        assertEquals(emptyList<String>(), taps)
        rule.onNodeWithTag("lost-delete-2").performClick()
        rule.onNodeWithTag("lost-delete-confirm").performClick()
        assertEquals(listOf("delete 2"), taps)
    }

    // @feature:app.lost-key
    @Test
    fun aFailedWayBackIsTriedAgainOrLeft() {
        rule.setContent { EnsydoTheme { LostScreen(LostData(listOf(account(1)), failed = true), on) } }
        rule.onNodeWithTag("lost-delete-1").assertDoesNotExist()
        rule.onNodeWithTag("lost-retry").performClick()
        rule.onNodeWithTag("lost-without").performClick()
        assertEquals(listOf("again", "without"), taps)
    }

    // @feature:app.lost-key
    @Test
    fun settingsListsAndDeletesThem() {
        rule.setContent { EnsydoTheme { LostGroup(LostData(listOf(local(1)))) { taps += "delete $it" } } }
        rule.onNodeWithTag("settings-lost-delete-1").performClick()
        rule.onNodeWithTag("lost-delete-confirm").performClick()
        assertEquals(listOf("delete 1"), taps)
    }

    // @feature:app.lost-key
    @Test
    fun whatWasSetAsideNeedsNoRecoveryKeyAndSaysNothingOfItsServer() {
        rule.setContent { EnsydoTheme { LostScreen(LostData(listOf(kept(account(2)), kept(local(1)))), on) } }
        rule.onNodeWithText("ensydo.example.org", substring = true, useUnmergedTree = true).assertDoesNotExist()
        rule.onNodeWithTag("lost-key-1").assertDoesNotExist()
        rule.onNodeWithTag("lost-login-2").performScrollTo().performClick()
        rule.onNodeWithTag("lost-open-1").performScrollTo().performClick()
        assertEquals(listOf("login", "open 1 "), taps)
    }

    // @feature:app.lost-key
    @Test
    fun settingAsideIsAskedEachTimeItIsInTheWay() {
        val shown = mutableStateOf(true)
        rule.setContent { EnsydoTheme { SetAsideDialog(shown.value) { taps += "aside" } } }
        rule.onNodeWithTag("set-aside-cancel").performClick()
        rule.onNodeWithTag("set-aside").assertDoesNotExist()
        shown.value = false
        rule.waitForIdle()
        shown.value = true
        rule.onNodeWithTag("set-aside-confirm").performClick()
        rule.onNodeWithTag("set-aside").assertDoesNotExist()
        assertEquals(listOf("aside"), taps)
    }
}
