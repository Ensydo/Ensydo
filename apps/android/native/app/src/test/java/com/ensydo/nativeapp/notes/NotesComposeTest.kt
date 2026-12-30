package com.ensydo.nativeapp.notes

import androidx.compose.runtime.Composable
import androidx.compose.runtime.CompositionLocalProvider
import androidx.compose.runtime.remember
import androidx.compose.ui.platform.LocalDensity
import androidx.compose.ui.platform.LocalViewConfiguration
import androidx.compose.ui.platform.ViewConfiguration
import androidx.compose.ui.semantics.SemanticsProperties
import androidx.compose.ui.semantics.getOrNull
import androidx.compose.ui.test.ExperimentalTestApi
import androidx.compose.ui.test.SemanticsMatcher
import androidx.compose.ui.test.hasTestTag
import androidx.compose.ui.test.junit4.ComposeContentTestRule
import androidx.compose.ui.unit.dp
import androidx.test.core.app.ApplicationProvider
import com.ensydo.nativeapp.core.Aside
import com.ensydo.nativeapp.core.MoveGate
import com.ensydo.nativeapp.testing.composeRule
import com.ensydo.nativeapp.ui.Icons
import kotlinx.coroutines.runBlocking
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
    private val compose = composeRule()

    // Robolectric needs the activity the compose rule starts known to the package manager.
    private val activity = object : ExternalResource() {
        override fun before() {
            val app = ApplicationProvider.getApplicationContext<android.app.Application>()
            org.robolectric.Shadows.shadowOf(app.packageManager)
                .addActivityIfNotPresent(android.content.ComponentName(app, androidx.activity.ComponentActivity::class.java))
        }
    }

    // No old app was here and no store is set aside, whatever ran before in this process: a test that is about
    // those says so itself. Tests of the released app run as the old app's update, so a question that deletes an
    // account first read the disk, and its button came on in time or not (bVpLkmST).
    private val nothingFromBefore = object : ExternalResource() {
        override fun before() {
            MoveGate.successor = { false }
            Aside::class.java.getDeclaredField("any").apply { isAccessible = true }.setBoolean(Aside, false)
            // The icon picker's recents, read again from this test's empty store: with an earlier test's picks still
            // there, the picker's own read took its Recent chip away in the middle of a test, and the row of chips
            // scrolled back to the picked one under the test's own scroll.
            runBlocking { Icons.load(ApplicationProvider.getApplicationContext()) }
        }
    }

    @get:Rule
    val chain: RuleChain = RuleChain.outerRule(nothingFromBefore).around(activity).around(compose)

    protected val rule: ComposeContentTestRule get() = compose

    protected fun count(tag: String) = rule.onAllNodes(hasTestTag(tag)).fetchSemanticsNodes().size

    protected fun await(until: () -> Boolean) = rule.await(until)
}

/**
 * A phone's touch slop, 8 dp: Robolectric's is 16 px at density 1, so a list there starts to scroll
 * later than on any phone (and than a row's own 10 dp).
 */
@Composable
fun PhoneTouch(content: @Composable () -> Unit) {
    val base = LocalViewConfiguration.current
    val slop = with(LocalDensity.current) { 8.dp.toPx() }
    CompositionLocalProvider(
        LocalViewConfiguration provides remember(base, slop) { object : ViewConfiguration by base { override val touchSlop = slop } },
        content = content,
    )
}

/**
 * Runs the main looper and lets Compose catch up until [until] holds. The core answers on its own thread and the
 * answer is posted to the main looper, which a Robolectric test runs by hand: [ComposeContentTestRule.waitForIdle]
 * alone doesn't wait for it.
 */
fun ComposeContentTestRule.await(until: () -> Boolean) {
    val end = System.nanoTime() + 10_000_000_000L
    while (!until()) {
        check(System.nanoTime() < end) { "timed out; on screen: ${shown()}" }
        org.robolectric.Shadows.shadowOf(android.os.Looper.getMainLooper()).idle()
        waitForIdle()
        Thread.sleep(5)
    }
}

/** The texts and tags there are, with their bounds: what a wait that timed out saw instead. */
private fun ComposeContentTestRule.shown() = runCatching {
    onAllNodes(SemanticsMatcher("any") { true }, useUnmergedTree = true).fetchSemanticsNodes().mapNotNull { n ->
        val said = listOfNotNull(n.config.getOrNull(SemanticsProperties.TestTag), n.config.getOrNull(SemanticsProperties.Text)?.joinToString())
        if (said.isEmpty()) null else "${said.joinToString(" ")} ${n.boundsInRoot.run { "(${left.toInt()},${top.toInt()} ${width.toInt()}×${height.toInt()})" }}"
    }.joinToString("; ")
}.getOrElse { "unknown ($it)" }

/**
 * A node on screen: one a pager or a list keeps composed beside the screen has no width in the root.
 * Match it in the same query that taps (`onAllNodes(hasTestTag(…) and inSight)[i]`), never by an index
 * taken from an earlier fetch: a page composed in between (a neighbouring month the core answers on
 * its own thread) moves the indices, and the tap lands off screen.
 * Nor is one that's composed but not placed, which says it's at the root's corner: the second copy of a
 * section's title that waits to stay under the header (`StuckHead`). TalkBack skips it the same way.
 */
val inSight = SemanticsMatcher("in sight") { it.layoutInfo.isPlaced && it.boundsInRoot.width > 0f }

/** Waits until [editors] notes editors show their first row: each draws nothing until the core has opened its note. */
fun ComposeContentTestRule.awaitNotes(editors: Int = 1) =
    await { onAllNodes(hasTestTag("notes-row-0")).fetchSemanticsNodes().size >= editors }
