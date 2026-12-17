package com.ensydo.nativeapp.notes

import androidx.compose.ui.test.ExperimentalTestApi
import androidx.compose.ui.test.hasTestTag
import androidx.compose.ui.test.junit4.ComposeContentTestRule
import androidx.compose.ui.test.junit4.createComposeRule
import org.junit.Rule
import org.junit.rules.ExternalResource
import org.junit.rules.RuleChain
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner
import org.robolectric.annotation.GraphicsMode

/** Compose tests of the editor on Robolectric: the rule, and waiting for the core's thread. */
@OptIn(ExperimentalTestApi::class)
@RunWith(RobolectricTestRunner::class)
@GraphicsMode(GraphicsMode.Mode.NATIVE)
abstract class NotesComposeTest {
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

    protected val rule: ComposeContentTestRule get() = compose

    protected fun count(tag: String) = rule.onAllNodes(hasTestTag(tag)).fetchSemanticsNodes().size

    protected fun await(until: () -> Boolean) = rule.await(until)
}

/**
 * Runs the main looper and lets Compose catch up until [until] holds. The core answers on its own thread and the
 * answer is posted to the main looper, which a Robolectric test runs by hand: [ComposeContentTestRule.waitForIdle]
 * alone doesn't wait for it.
 */
fun ComposeContentTestRule.await(until: () -> Boolean) {
    val end = System.nanoTime() + 10_000_000_000L
    while (!until()) {
        check(System.nanoTime() < end) { "timed out" }
        org.robolectric.Shadows.shadowOf(android.os.Looper.getMainLooper()).idle()
        waitForIdle()
        Thread.sleep(5)
    }
}

/** Waits until [editors] notes editors show their first row: each draws nothing until the core has opened its note. */
fun ComposeContentTestRule.awaitNotes(editors: Int = 1) =
    await { onAllNodes(hasTestTag("notes-row-0")).fetchSemanticsNodes().size >= editors }
