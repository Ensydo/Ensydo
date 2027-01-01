package com.ensydo.nativeapp.screens.onboarding

import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.setValue
import androidx.compose.ui.semantics.SemanticsActions
import androidx.compose.ui.semantics.SemanticsProperties
import androidx.compose.ui.test.assertCountEquals
import androidx.compose.ui.test.assertIsNotEnabled
import androidx.compose.ui.test.assertTextEquals
import androidx.compose.ui.test.getBoundsInRoot
import androidx.compose.ui.test.hasTestTag
import androidx.compose.ui.test.onAllNodesWithTag
import androidx.compose.ui.test.onNodeWithTag
import androidx.compose.ui.test.onNodeWithText
import androidx.compose.ui.test.performClick
import androidx.compose.ui.test.performSemanticsAction
import androidx.compose.ui.text.TextLayoutResult
import androidx.compose.ui.unit.DpRect
import com.ensydo.nativeapp.LeftAccount
import com.ensydo.nativeapp.core.HttpResponse
import com.ensydo.nativeapp.notes.NotesComposeTest
import com.ensydo.nativeapp.notes.inSight
import com.ensydo.nativeapp.ui.EnsydoTheme
import org.json.JSONObject
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Test
import org.robolectric.annotation.Config

/** The first screen without an account: Get started (this device only), or an account. */
class StartScreenTest : NotesComposeTest() {
    private val taps = mutableListOf<String>()
    private val actions = StartActions(onStart = { taps += "start" }, onSync = { taps += "sync" }, onLogin = { taps += "login" }, onRestore = { taps += "restore" })

    // @feature:onboarding.start-choice
    // @feature:backup.restore
    @Test
    fun eachWayInHandsOnItsTap() {
        rule.setContent { EnsydoTheme { StartScreen(busy = false, error = null, actions = actions) } }
        for (tag in listOf("start-go", "start-login", "start-restore")) rule.onNodeWithTag(tag).performClick()
        assertEquals(listOf("start", "login", "restore"), taps)
    }

    // @feature:onboarding.local-mode
    @Test
    fun aStartUnderWayTakesNoSecondTapAndKeysMissingSaySo() {
        rule.setContent { EnsydoTheme { StartScreen(busy = true, error = "local_keys", actions = actions) } }
        rule.onNodeWithTag("start-go").assertIsNotEnabled()
        rule.onNodeWithTag("start-error").assertExists()
        rule.onNodeWithTag("start-go").performClick()
        assertEquals(emptyList<String>(), taps)
    }

    // @feature:account.logout @feature:account.delete
    @Test
    fun itSaysHowTheAccountLeftUnlessSomethingIsWrong() {
        var left by mutableStateOf<LeftAccount?>(null)
        var unsaved by mutableStateOf(false)
        var error by mutableStateOf<String?>(null)
        rule.setContent { EnsydoTheme { StartScreen(busy = false, error = error, actions = actions, left = left, unsaved = unsaved) } }
        rule.onNodeWithTag("start-left").assertDoesNotExist()
        left = LeftAccount.LoggedOut
        rule.onNodeWithText("You're logged out. The copy of your data on this device was removed.").assertExists()
        unsaved = true
        rule.onNodeWithText("You're logged out. The copy of your data on this device was removed. Your last change wasn't saved.").assertExists()
        unsaved = false
        left = LeftAccount.Deleted
        rule.onNodeWithText("Your account was deleted.").assertExists()
        error = "local_keys"
        rule.onNodeWithTag("start-left").assertDoesNotExist()
        rule.onNodeWithTag("start-error").assertExists()
    }

    // Get started stays off until a local profile can be backed up, moved and deleted (VGdZPQAR):
    // Sync my devices is then the big button, and Log in is still there.
    // @feature:onboarding.start-choice
    @Test
    fun withoutGetStartedTheWaysWithAnAccountRemain() {
        rule.setContent { EnsydoTheme { StartScreen(busy = false, error = null, actions = actions, local = false) } }
        assertEquals(0, rule.onAllNodesWithTag("start-go").fetchSemanticsNodes().size)
        for (tag in listOf("start-create", "start-login")) rule.onNodeWithTag(tag).performClick()
        assertEquals(listOf("sync", "login"), taps)
    }

    // A local profile kept here whose start failed: only opening it again, never a log-in that
    // would replace its key.
    // @feature:onboarding.local-mode
    @Test
    fun aKeptLocalProfileIsOnlyOpenedAgain() {
        rule.setContent { EnsydoTheme { StartScreen(busy = false, error = "local_keys", actions = actions, local = true, accounts = false) } }
        assertEquals(0, rule.onAllNodesWithTag("start-create").fetchSemanticsNodes().size)
        assertEquals(0, rule.onAllNodesWithTag("start-login").fetchSemanticsNodes().size)
        // Its Settings restore into it: no second profile beside it.
        assertEquals(0, rule.onAllNodesWithTag("start-restore").fetchSemanticsNodes().size)
        rule.onNodeWithTag("start-go").performClick()
        assertEquals(listOf("start"), taps)
    }

    // Over a kept local profile an account is offered, a restore isn't: it would
    // make a second profile over it.
    // @feature:onboarding.start-choice
    @Test
    fun aKeptProfileOffersAnAccountButNoRestore() {
        rule.setContent { EnsydoTheme { StartScreen(busy = false, error = null, actions = actions, local = true, accounts = true, ways = StartWays.SyncAndLogIn, kept = true) } }
        assertEquals(0, rule.onAllNodesWithTag("start-restore").fetchSemanticsNodes().size)
        rule.onNodeWithTag("start-login").performClick()
        assertEquals(listOf("login"), taps)
    }

    /** A profile's tasks kept aside by Start syncing: no backup restored over them, only Get started back or their Delete. */
    // @feature:sync.start
    @Test
    fun noRestoreWhileAProfilesTasksAreKeptAside() {
        rule.setContent { EnsydoTheme { StartScreen(busy = false, error = null, actions = actions, restore = false) } }
        assertEquals(0, rule.onAllNodesWithTag("start-restore").fetchSemanticsNodes().size)
    }

    /** Get started back from the kept tasks that didn't work for now: said, not a silent tap (round 4, M-a). */
    // @feature:sync.start
    @Test
    fun aProfileThatDidntComeBackSaysTryAgain() {
        rule.setContent { EnsydoTheme { StartScreen(busy = false, error = "back", actions = actions) } }
        rule.onNodeWithTag("start-error").assertTextEquals("Your tasks didn't come back just now. They're still kept on this phone: try again.")
    }

    /**
     * Kept tasks that can't come back because the store holds another's key: not "try again in a
     * moment" (that never helps), but their Delete, or a log-in where one is offered (round 5, L5).
     */
    // @feature:sync.start
    @Test
    fun keptTasksTheStoreWontTakeSayWhatHelps() {
        var accounts by mutableStateOf(true)
        rule.setContent {
            EnsydoTheme { StartScreen(busy = false, error = null, actions = actions, accounts = accounts, keptMove = com.ensydo.nativeapp.KeptMove(broken = false, open = false, bound = true)) }
        }
        rule.onNodeWithTag("start-error").assertTextEquals("This phone holds another profile now, so your kept tasks can't come back into it. Delete them, or log in to add them to an account.")
        rule.onNodeWithTag("start-delete-kept").assertExists()
        rule.onNodeWithTag("start-login").assertExists()
        rule.runOnIdle { accounts = false }
        rule.onNodeWithTag("start-error").assertTextEquals("This phone holds another profile now, so your kept tasks can't come back into it. Delete them to go on.")
        rule.onNodeWithTag("start-delete-kept").assertExists()
    }

    /**
     * Kept tasks that can't be read for now: "try again in a moment", and no Delete beside it;
     * Delete only for ones that never will be read (round 6, L-e).
     */
    // @feature:sync.start
    @Test
    fun keptTasksThatCantBeReadForNowOfferNoDelete() {
        var kept by mutableStateOf(com.ensydo.nativeapp.KeptMove(broken = false, open = true))
        rule.setContent { EnsydoTheme { StartScreen(busy = false, error = null, actions = actions, keptMove = kept) } }
        rule.onNodeWithTag("start-error").assertTextEquals("Your tasks are kept on this phone, but they can't be read right now. Try again in a moment.")
        rule.onNodeWithTag("start-delete-kept").assertDoesNotExist()
        rule.onNodeWithTag("start-open-as-is").assertExists()
        rule.runOnIdle { kept = com.ensydo.nativeapp.KeptMove(broken = true, open = false) }
        rule.onNodeWithTag("start-delete-kept").assertExists()
    }

    // A session kept here that the Keystore couldn't read for now, a local profile's or an
    // account's: the start says so without calling it a local profile, and Get started tries again.
    // @feature:onboarding.local-mode
    @Test
    fun aKeptSessionThatDidntOpenSaysTryAgain() {
        rule.setContent { EnsydoTheme { StartScreen(busy = false, error = "device", actions = actions, local = true, accounts = false) } }
        rule.onNodeWithTag("start-error").assertTextEquals("This phone's secure storage didn't open just now. Try again: nothing kept here was changed.")
        rule.onNodeWithTag("start-go").performClick()
        assertEquals(listOf("start"), taps)
    }

    // Signed out, as on the web: the name and its tagline (on two lines) centred above, the buttons
    // at the foot, Sync my devices the big one and Log in under it.
    // @feature:onboarding.start-choice
    @Test
    @Config(qualifiers = "w412dp-h915dp-xxhdpi")
    fun theButtonsSitAtTheFootUnderTheTagline() {
        rule.setContent { EnsydoTheme { StartScreen(busy = false, error = null, actions = actions, local = false) } }
        val screen = rule.onNodeWithTag("start-screen").getBoundsInRoot()
        val line = rule.onNodeWithTag("start-tagline").getBoundsInRoot()
        val sync = rule.onNodeWithTag("start-create").getBoundsInRoot()
        val login = rule.onNodeWithTag("start-login").getBoundsInRoot()
        assertTrue("the tagline above the buttons", line.bottom < sync.top)
        assertTrue("Log in under Sync my devices", sync.bottom <= login.top)
        // At the foot: less room under Log in than between the tagline and the buttons.
        assertTrue("the buttons at the foot", screen.bottom - login.bottom < sync.top - line.bottom)
        val lines = mutableListOf<TextLayoutResult>()
        rule.onNodeWithTag("start-tagline").performSemanticsAction(SemanticsActions.GetTextLayoutResult) { it(lines) }
        assertEquals(2, lines.single().lineCount)
    }

    /** The ways with an account on screen: each one's tag and words. */
    private fun waysShown(): List<String> {
        val shown = mutableListOf<String>()
        for (tag in listOf("start-create", "start-login")) {
            rule.onAllNodes(hasTestTag(tag) and inSight).fetchSemanticsNodes().forEach { node ->
                shown += "$tag:" + node.config.getOrElse(SemanticsProperties.Text) { emptyList() }.joinToString()
            }
        }
        return shown
    }

    // The web's rule (StartScreen.svelte, V2tb0rPV), in its four states, with Get started behind
    // its switch: new accounts and sync for sale: Sync my devices big, Log in under it; new accounts
    // and nothing for sale: Log in or sign up; no new accounts (invitation only): Log in; the answer
    // not known yet: nothing to tap, its place kept.
    // @feature:onboarding.start-choice
    @Test
    fun theWaysWithAnAccountFollowTheServer() {
        var ways by mutableStateOf<StartWays?>(null)
        rule.setContent { EnsydoTheme { StartScreen(busy = false, error = null, actions = actions, local = false, ways = ways) } }
        assertEquals(emptyList<String>(), waysShown())
        ways = StartWays.SyncAndLogIn
        assertEquals(listOf("start-create:Sync my devices", "start-login:Log in"), waysShown())
        ways = StartWays.LogInOrSignUp
        assertEquals(listOf("start-login:Log in or sign up"), waysShown())
        ways = StartWays.LogIn
        assertEquals(listOf("start-login:Log in"), waysShown())
        rule.onNode(hasTestTag("start-login") and inSight).performClick()
        assertEquals(listOf("login"), taps)
    }

    // The same with Get started: one button for an account, whether it's made or logged in to.
    // @feature:onboarding.local-mode
    @Test
    fun withGetStartedOneButtonFollowsTheServer() {
        var ways by mutableStateOf<StartWays?>(null)
        rule.setContent { EnsydoTheme { StartScreen(busy = false, error = null, actions = actions, local = true, ways = ways) } }
        assertEquals(emptyList<String>(), waysShown())
        ways = StartWays.SyncAndLogIn
        assertEquals(listOf("start-login:Log in or create an account"), waysShown())
        ways = StartWays.LogInOrSignUp
        assertEquals(listOf("start-login:Log in or create an account"), waysShown())
        rule.onNode(hasTestTag("start-login") and inSight).performClick()
        ways = StartWays.LogIn
        assertEquals(listOf("start-login:Log in"), waysShown())
        assertEquals(listOf("login"), taps)
    }

    /** Shows the start screen with no answer yet, then each; asserts what doesn't move. */
    private fun answersMoveNothing(local: Boolean) {
        var ways by mutableStateOf<StartWays?>(null)
        rule.setContent { EnsydoTheme { StartScreen(busy = false, error = null, actions = actions, local = local, ways = ways) } }
        val line = rule.onNodeWithTag("start-tagline").getBoundsInRoot()
        val row = rule.onNodeWithTag("start-ways").getBoundsInRoot()
        val go = if (local) rule.onNodeWithTag("start-go").getBoundsInRoot() else null
        var big: DpRect? = null
        for (w in StartWays.entries) {
            ways = w
            assertEquals("the tagline ($w)", line, rule.onNodeWithTag("start-tagline").getBoundsInRoot())
            assertEquals("the row ($w)", row, rule.onNodeWithTag("start-ways").getBoundsInRoot())
            if (go != null) assertEquals("Get started ($w)", go, rule.onNodeWithTag("start-go").getBoundsInRoot())
            if (!local) {
                val first = rule.onNode(hasTestTag(if (w == StartWays.SyncAndLogIn) "start-create" else "start-login") and inSight).getBoundsInRoot()
                if (big != null) assertEquals("the big button ($w)", big, first)
                big = first
            }
        }
    }

    // The server's answer arriving moves nothing (V2tb0rPV): the tagline, the big button and the
    // row stay where they were.
    // @feature:onboarding.start-choice
    @Test
    @Config(qualifiers = "w412dp-h915dp-xxhdpi")
    fun theAnswerArrivingMovesNothing() = answersMoveNothing(local = false)

    // @feature:onboarding.local-mode
    @Test
    @Config(qualifiers = "w412dp-h915dp-xxhdpi")
    fun withGetStartedTheAnswerArrivingMovesNothing() = answersMoveNothing(local = true)

    // The server's answers (GET /api/auth/methods and /api/instance, the web start screen's) in
    // the web's rule; no answer offers Log in alone.
    @Test
    fun theServersAnswersDecideTheWays() {
        val open = JSONObject("""{"password":true,"signup":true}""")
        val invite = JSONObject("""{"password":true,"signup":false,"inviteOnly":true}""")
        val selling = JSONObject("""{"billing":{"prices":[{"id":"month","amount":4,"currency":"EUR"}],"trialDays":14}}""")
        val noTrial = JSONObject("""{"billing":{"prices":[{"id":"month","amount":4,"currency":"EUR"}],"trialDays":0}}""")
        val free = JSONObject("""{"version":"1"}""")
        assertEquals(StartWays.SyncAndLogIn, startWays(open, selling))
        assertEquals(StartWays.LogInOrSignUp, startWays(open, free))
        assertEquals(StartWays.LogInOrSignUp, startWays(open, noTrial))
        assertEquals(StartWays.LogIn, startWays(invite, selling))
        assertEquals(StartWays.LogIn, startWays(null, selling))
        assertEquals(StartWays.LogIn, startWays(open, null))
        val asked = mutableListOf<String>()
        val answers = mapOf("/auth/methods" to """{"signup":true}""", "/instance" to "{}")
        assertEquals(StartWays.LogInOrSignUp, fetchStartWays("https://example.org") { asked += it; HttpResponse(200, answers.getValue(it).toByteArray()) })
        assertEquals(listOf("/auth/methods", "/instance"), asked)
        assertEquals(StartWays.LogIn, fetchStartWays("https://example.org") { HttpResponse(502, ByteArray(0)) })
        assertEquals(StartWays.LogIn, fetchStartWays("https://example.org") { throw java.io.IOException("offline") })
    }

    // A local profile kept here (its tasks from before): Get started says Continue, as the web's
    // does after leaving one (riEC3FLV).
    // @feature:onboarding.local-mode
    @Test
    fun aKeptProfileContinues() {
        rule.setContent { EnsydoTheme { StartScreen(busy = false, error = null, actions = actions, local = true, accounts = false, kept = true) } }
        rule.onNodeWithTag("start-go").assertTextEquals("Continue")
        rule.onNode(hasTestTag("start-go") and inSight).performClick()
        assertEquals(listOf("start"), taps)
    }

    // The icon's tick draws in once (the web's StartMark, riEC3FLV): from nothing to fully drawn,
    // and the next showing of the start screen doesn't play it again.
    // @feature:onboarding.start-choice
    @Test
    fun theTickDrawsInOnceAndEndsDrawn() {
        val drawn = mutableListOf<Float>()
        StartTick.drawn = { drawn += it }
        StartTick.reset()
        try {
            assertTrue("the first showing plays", StartTick.claim())
            assertFalse("a later one doesn't", StartTick.claim())
            var play by mutableStateOf(true)
            var shown by mutableStateOf(true)
            rule.mainClock.autoAdvance = false
            rule.setContent { EnsydoTheme { if (shown) StartScreen(busy = false, error = null, actions = actions, local = false, playTick = play) } }
            fun now(): Float = drawn.last()
            rule.mainClock.advanceTimeByFrame()
            assertEquals("not drawn yet", 0f, now(), 0f)
            rule.mainClock.advanceTimeBy(500)
            val midway = now()
            assertTrue("drawing at 500 ms: $midway", midway > 0f && midway < 1f)
            rule.mainClock.advanceTimeBy(400)
            assertEquals("fully drawn", 1f, now(), 0f)
            // Shown again (after a log-out): drawn from its first frame, nothing plays.
            rule.mainClock.autoAdvance = true
            shown = false
            rule.waitForIdle()
            rule.onAllNodesWithTag("start-screen").assertCountEquals(0)
            play = false
            drawn.clear()
            shown = true
            rule.waitForIdle()
            rule.onNodeWithTag("start-screen").assertExists()
            assertEquals("drawn from the start, nothing played", listOf(1f), drawn)
        } finally {
            StartTick.drawn = null
        }
    }

    // An error is read out when it comes; the dot between two links isn't.
    // @feature:onboarding.start-choice
    @Test
    fun talkBackHearsAnErrorAndNoDots() {
        rule.setContent { EnsydoTheme { StartScreen(busy = false, error = "back", actions = actions) } }
        val config = rule.onNodeWithTag("start-error").fetchSemanticsNode().config
        assertTrue(config.contains(SemanticsProperties.LiveRegion))
        rule.onNodeWithTag("start-login").assertExists()
        rule.onAllNodes(androidx.compose.ui.test.hasText("·")).assertCountEquals(0)
    }

    // German at the largest letters on a small phone: the buttons and the line between them are whole.
    // @feature:onboarding.start-choice
    @Test
    @Config(qualifiers = "de-w360dp-h640dp-xhdpi")
    fun theButtonsAreWholeInGermanAtTheLargestLetters() {
        org.robolectric.RuntimeEnvironment.setFontScale(2f)
        rule.setContent { EnsydoTheme { StartScreen(busy = false, error = null, actions = actions) } }
        for (tag in listOf("start-go", "start-fine", "start-login")) {
            val texts = mutableListOf<TextLayoutResult>()
            val link = rule.onNodeWithTag(tag)
            link.performSemanticsAction(SemanticsActions.GetTextLayoutResult) { it(texts) }
            // (`hasVisualOverflow` is also set by the centring: what counts is each line's own end.)
            val text = texts.single()
            assertFalse("$tag is cut", text.didOverflowHeight || text.isLineEllipsized(text.lineCount - 1))
            for (l in 0 until text.lineCount) assertTrue("$tag is wider than its link", text.getLineRight(l) - text.getLineLeft(l) <= text.size.width + 1)
            val at = link.getBoundsInRoot()
            assertTrue("$tag sticks out: $at", at.left.value >= 0f && at.right.value <= 360f)
        }
    }
}
