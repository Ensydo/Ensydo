package com.ensydo.nativeapp.movein

import androidx.compose.ui.test.assertTextContains
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.setValue
import androidx.compose.ui.ExperimentalComposeUiApi
import androidx.compose.ui.input.InputMode
import androidx.compose.ui.input.InputModeManager
import androidx.compose.ui.input.key.Key
import androidx.compose.ui.platform.LocalInputModeManager
import androidx.compose.ui.semantics.LiveRegionMode
import androidx.compose.ui.semantics.SemanticsActions
import androidx.compose.ui.semantics.SemanticsProperties
import androidx.compose.ui.semantics.getOrNull
import androidx.compose.ui.test.ExperimentalTestApi
import androidx.compose.ui.test.SemanticsMatcher
import androidx.compose.ui.test.assert
import androidx.compose.ui.test.hasAnyAncestor
import androidx.compose.ui.test.hasContentDescription
import androidx.compose.ui.test.hasScrollAction
import androidx.compose.ui.test.isRoot
import androidx.compose.ui.test.hasTestTag
import androidx.compose.ui.test.hasAnyDescendant
import androidx.compose.ui.test.onNodeWithTag
import androidx.compose.ui.test.onRoot
import androidx.compose.ui.test.performClick
import androidx.compose.ui.test.performKeyInput
import androidx.compose.ui.test.performScrollTo
import androidx.compose.ui.test.performSemanticsAction
import androidx.compose.ui.test.performTextInput
import androidx.compose.ui.test.pressKey
import com.ensydo.nativeapp.core.Aside
import com.ensydo.nativeapp.core.LocalCounts
import com.ensydo.nativeapp.core.LocalTasksAsk
import com.ensydo.nativeapp.core.LostData
import com.ensydo.nativeapp.notes.NotesComposeTest
import com.ensydo.nativeapp.screens.onboarding.LostActions
import com.ensydo.nativeapp.screens.onboarding.LostGroup
import com.ensydo.nativeapp.screens.onboarding.LostScreen
import com.ensydo.nativeapp.ui.AnimationsChoice
import com.ensydo.nativeapp.ui.Appearance
import com.ensydo.nativeapp.ui.EnsydoTheme
import com.ensydo.nativeapp.ui.LocalMovingScreen
import com.ensydo.nativeapp.ui.LocalTasksActions
import com.ensydo.nativeapp.ui.LocalTasksScreen
import com.ensydo.nativeapp.ui.PrimaryButton
import com.ensydo.nativeapp.ui.SignInError
import org.junit.Assert.assertEquals
import org.junit.Assert.assertTrue
import org.junit.Test
import org.robolectric.annotation.Config
import uniffi.ensydo_core_uniffi.WayBackOwner

/** What someone coming from the old app sees first, with TalkBack, 200 % text and a keyboard (eTJgNVCf). */
@OptIn(ExperimentalTestApi::class, ExperimentalComposeUiApi::class)
@Config(qualifiers = "w412dp-h915dp-xxhdpi")
class SwitchAccessibilityTest : NotesComposeTest() {
    private val heading = SemanticsMatcher.keyIsDefined(SemanticsProperties.Heading)
    private val spoken = SemanticsMatcher.expectValue(SemanticsProperties.LiveRegion, LiveRegionMode.Polite)
    private fun pane(title: String) = SemanticsMatcher.expectValue(SemanticsProperties.PaneTitle, title)

    private val account = Aside.Lost(2, WayBackOwner("u1", "https://ensydo.example.org", false, true), 1_798_200_000_000L)
    private val profile = Aside.Lost(1, WayBackOwner("p1", "", true, true), 1_798_200_000_000L)

    // @feature:app.move-in
    @Test
    fun eachStepOfTheMoveIsSaidOnce() {
        var ended by mutableStateOf<Moved?>(null)
        rule.setContent { EnsydoTheme { MoveInScreen(ended, { 0.4f }, MoveInActions()) } }
        rule.onNodeWithTag("move-in").assert(pane("Moving your tasks"))
        rule.onNodeWithTag("move-in-title").assert(heading)
        // What turns round says what it's the progress of.
        rule.onNodeWithTag("move-in-progress").assert(hasContentDescription("Moving your tasks"))
        // Its progress isn't read out over and over.
        assertEquals(0, rule.onAllNodes(spoken).fetchSemanticsNodes().size)
        for (step in listOf(
            Moved.Failed("store"), Moved.NoSpace, Moved.Done(2), Moved.Locked(Moved.Way.SignIn), Moved.Locked(Moved.Way.RecoveryKey),
            Moved.Locked(Moved.Way.Passphrase), Moved.Locked(Moved.Way.None),
        )) {
            rule.runOnIdle { ended = step }
            val title = rule.onNodeWithTag("move-in-title").fetchSemanticsNode().config[SemanticsProperties.Text].joinToString { it.text }
            rule.onNodeWithTag("move-in").assert(pane(title))
        }
    }

    // @feature:app.move-in
    @Test
    fun savingACopySaysWhatHappens() {
        var copying by mutableStateOf<Copying?>(Copying.Reading)
        val failed = Moved.Failed("test", Moved.Rest(local = true), lasting = true)
        rule.setContent { EnsydoTheme { MoveInScreen(failed, { 0.4f }, MoveInActions(), copying) } }
        for (step in listOf(Copying.Reading, Copying.Writing, Copying.Saved(0), Copying.Saved(3, newKey = true))) {
            rule.runOnIdle { copying = step }
            val title = rule.onNodeWithTag("move-in-title").assert(heading).fetchSemanticsNode().config[SemanticsProperties.Text].joinToString { it.text }
            rule.onNodeWithTag("move-in").assert(pane(title))
            if (step is Copying.Busy) rule.onNodeWithTag("move-in-copying").assert(hasContentDescription(title))
        }
        for (step in listOf(Copying.Failed, Copying.NoSpace)) {
            rule.runOnIdle { copying = step }
            rule.onNodeWithTag("move-in-copy-failed").assert(spoken)
        }
    }

    // The copy is saved, then the phone is too full to go on without the rest: the page and its name both say that.
    // @feature:app.move-in
    @Test
    fun aFullPhoneAfterASavedCopyIsSaidInBothPlaces() {
        rule.setContent { EnsydoTheme { MoveInScreen(Moved.NoSpace, { 0f }, MoveInActions(), Copying.Saved(0)) } }
        val title = rule.onNodeWithTag("move-in-title").fetchSemanticsNode().config[SemanticsProperties.Text].single().text
        rule.onNodeWithTag("move-in").assert(pane(title))
    }

    // @feature:app.move-in
    @Test
    fun aWrongKeyIsSaidAndStaysWithItsField() {
        rule.setContent { EnsydoTheme { MoveInScreen(Moved.Locked(Moved.Way.RecoveryKey, wrong = true), { 0f }, MoveInActions()) } }
        val wrong = rule.onNodeWithTag("move-in-wrong").assert(spoken).fetchSemanticsNode().config[SemanticsProperties.Text].single().text
        rule.onNodeWithTag("move-in-key").assert(SemanticsMatcher.expectValue(SemanticsProperties.Error, wrong))
    }

    // @feature:app.lost-key
    @Test
    fun eachLostProfilesButtonsSayWhoseTheyAre() {
        rule.setContent { EnsydoTheme { LostScreen(LostData(listOf(account, profile), problem = LostData.Problem(1, LostData.Kind.Wrong)), LostActions()) } }
        rule.onNodeWithTag("lost").assert(SemanticsMatcher.keyIsDefined(SemanticsProperties.PaneTitle))
        for (tag in listOf("lost-title", "lost-whose-1", "lost-whose-2")) rule.onNodeWithTag(tag).assert(heading)
        rule.onNodeWithTag("lost-login-2").assert(hasContentDescription("Log in, Account at ensydo.example.org"))
        val deletes = listOf(1, 2).map { rule.onNodeWithTag("lost-delete-$it").fetchSemanticsNode().config.getOrNull(SemanticsProperties.ContentDescription) }
        assertEquals(2, deletes.filterNotNull().toSet().size)
        rule.onNodeWithTag("lost-problem").assert(spoken)
    }

    // Two kept on this phone are called the same: their last days tell them apart.
    // @feature:app.lost-key
    @Test
    fun twoLocalProfilesButtonsDiffer() {
        val other = profile.copy(n = 3, at = profile.at - 86_400_000L * 40)
        rule.setContent { EnsydoTheme { LostScreen(LostData(listOf(profile, other), problem = LostData.Problem(3, LostData.Kind.Wrong)), LostActions()) } }
        for (what in listOf("open", "delete")) {
            val said = listOf(1, 3).map { rule.onNodeWithTag("lost-$what-$it").fetchSemanticsNode().config[SemanticsProperties.ContentDescription].single() }
            assertTrue("$said", said[0] != said[1])
        }
        // And the wrong key's field says that it was.
        rule.onNodeWithTag("lost-key-3").assert(SemanticsMatcher.keyIsDefined(SemanticsProperties.Error))
        rule.onNodeWithTag("lost-key-1").assert(SemanticsMatcher.keyNotDefined(SemanticsProperties.Error))
    }

    // @feature:sync.local-tasks-choice
    @Test
    fun theQuestionAboutThePhonesTasksIsSaidAndKeepsTheKeyboard() {
        lateinit var keys: InputModeManager
        var asks by mutableStateOf(false)
        rule.setContent {
            keys = LocalInputModeManager.current
            EnsydoTheme {
                Box {
                    PrimaryButton("Under", "under", onClick = {})
                    if (asks) LocalTasksScreen(LocalTasksAsk(LocalCounts(2, emptyList(), 0, 0), retry = true, error = "offline"), "ada@example.com", LocalTasksActions({}, {}, {}))
                }
            }
        }
        rule.runOnUiThread { keys.requestInputMode(InputMode.Keyboard) }
        rule.runOnIdle { asks = true }
        rule.onNodeWithTag("local-tasks").assert(SemanticsMatcher.keyIsDefined(SemanticsProperties.PaneTitle))
        assertEquals(1, rule.onAllNodes(heading).fetchSemanticsNodes().size)
        rule.onNodeWithTag("local-tasks-error").assert(spoken)
        rule.waitForIdle()
        // It has the focus as it comes.
        val reached = listOfNotNull(focusedTag()) + (1..6).mapNotNull {
            rule.onRoot().performKeyInput { pressKey(Key.Tab) }
            rule.waitForIdle()
            focusedTag()
        }
        assertTrue("$reached", "local-tasks-add" in reached && "under" !in reached)
    }

    // @feature:sync.start
    @Test
    fun aKeyboardCantReachTheAppWhileItsTasksMove() {
        lateinit var keys: InputModeManager
        var taps = 0
        var moves by mutableStateOf(false)
        rule.setContent {
            keys = LocalInputModeManager.current
            EnsydoTheme(Appearance(animations = AnimationsChoice.Off)) {
                Box {
                    PrimaryButton("Under", "under", onClick = { taps++ })
                    if (moves) LocalMovingScreen()
                }
            }
        }
        rule.runOnUiThread { keys.requestInputMode(InputMode.Keyboard) }
        rule.onNodeWithTag("under").performSemanticsAction(SemanticsActions.RequestFocus)
        rule.runOnIdle { moves = true }
        rule.waitForIdle()
        for (key in listOf(Key.Enter, Key.Tab, Key.Enter, Key.DirectionUp, Key.Enter)) {
            rule.onRoot().performKeyInput { pressKey(key) }
            rule.waitForIdle()
        }
        assertEquals(0, taps)
    }

    private fun focusedTag() = rule.onAllNodes(SemanticsMatcher.expectValue(SemanticsProperties.Focused, true)).fetchSemanticsNodes().firstOrNull()?.config?.getOrNull(SemanticsProperties.TestTag)

    // @feature:app.lost-key
    @Test
    fun settingsDeletesSayWhoseTheyAre() {
        rule.setContent { EnsydoTheme { LostGroup(LostData(listOf(account, profile))) {} } }
        val row = rule.onNodeWithTag("settings-lost-delete-2").assertTextContains("Account at ensydo.example.org")
        assertEquals("Delete", row.fetchSemanticsNode().config[SemanticsActions.OnClick].label)
    }

    // @feature:account.login
    @Test
    fun whyALogInFailedIsSaid() {
        rule.setContent { EnsydoTheme { Column { SignInError("invalid_credentials") } } }
        rule.onNodeWithTag("signin-error").assert(spoken)
    }

    /** On a small phone on its side, German at 200 %: the text scrolls, by finger and by keyboard, and the buttons are in sight. */
    // @feature:app.lost-key
    @Test
    @Config(qualifiers = "de-w480dp-h270dp-land-xhdpi", fontScale = 2f)
    fun theQuestionBeforeDeletingIsReadableAt200() {
        rule.setContent { EnsydoTheme { LostScreen(LostData(listOf(account)), LostActions()) } }
        rule.onNodeWithTag("lost-delete-2").performScrollTo().performClick()
        val dialog = rule.onNode(isRoot() and hasAnyDescendant(hasTestTag("lost-delete-dialog"))).fetchSemanticsNode().boundsInRoot
        for (tag in listOf("lost-delete-cancel", "lost-delete-confirm")) {
            val at = rule.onNodeWithTag(tag).fetchSemanticsNode()
            assertEquals(tag, at.size.height.toFloat(), at.boundsInRoot.height)
            assertTrue("$tag ${at.boundsInRoot} in $dialog", at.boundsInRoot.bottom <= dialog.bottom)
        }
        // Tab goes to the text too, and Page Down shows its end.
        val text = rule.onNode(hasScrollAction() and hasAnyAncestor(hasTestTag("lost-delete-dialog")))
        val axis = text.fetchSemanticsNode().config[SemanticsProperties.VerticalScrollAxisRange]
        assertTrue("${axis.maxValue()} ${text.fetchSemanticsNode().boundsInRoot}", axis.maxValue() > 0f)
        text.performSemanticsAction(SemanticsActions.RequestFocus)
        text.performKeyInput { pressKey(Key.PageDown) }
        rule.waitForIdle()
        assertTrue(text.fetchSemanticsNode().config[SemanticsProperties.VerticalScrollAxisRange].value() > 0f)
    }

    // @feature:app.move-in
    @Test
    @Config(qualifiers = "de-w360dp-h640dp-xhdpi", fontScale = 2f)
    fun aKeyboardReachesEveryButtonOfTheMove() {
        lateinit var keys: InputModeManager
        rule.setContent {
            keys = LocalInputModeManager.current
            EnsydoTheme { MoveInScreen(Moved.Locked(Moved.Way.RecoveryKey), { 0f }, MoveInActions()) }
        }
        rule.onNodeWithTag("move-in-key").performTextInput("abcd")
        rule.runOnUiThread { keys.requestInputMode(InputMode.Keyboard) }
        val reached = (1..6).map {
            rule.onRoot().performKeyInput { pressKey(Key.Tab) }
            rule.waitForIdle()
            val at = rule.onAllNodes(SemanticsMatcher.expectValue(SemanticsProperties.Focused, true)).fetchSemanticsNodes().firstOrNull()
            // Scrolled into sight as well.
            assertTrue("$it: ${at?.boundsInRoot}", at == null || at.boundsInRoot.height > 0f)
            at?.config?.getOrNull(SemanticsProperties.TestTag)
        }
        assertTrue("$reached", listOf("move-in-key", "move-in-key-show", "move-in-unlock", "move-in-without").all { it in reached })
    }
}
