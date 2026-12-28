package com.ensydo.nativeapp.ui

import androidx.compose.foundation.background
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.ui.Modifier
import androidx.compose.ui.test.hasTestTag
import androidx.compose.ui.test.onRoot
import com.ensydo.nativeapp.KeptDraft
import com.ensydo.nativeapp.KeptDrafts
import com.ensydo.nativeapp.notes.FakeNotesCore
import com.ensydo.nativeapp.testing.composeRule
import com.ensydo.nativeapp.testing.setContentStillCaret
import com.github.takahirom.roborazzi.captureRoboImage
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.SupervisorJob
import kotlinx.coroutines.cancel
import org.junit.After
import org.junit.Rule
import org.junit.Test
import org.junit.rules.ExternalResource
import org.junit.rules.RuleChain
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner
import org.robolectric.annotation.Config
import org.robolectric.annotation.GraphicsMode

/**
 * A new task's card that started with the one given up last time: its title back and the
 * "Draft restored" chip over the band (TaskDetailFooter's `draft-restored`), at 412 dp, light and
 * dark, against the recorded images in app/screenshots.
 */
@RunWith(RobolectricTestRunner::class)
@GraphicsMode(GraphicsMode.Mode.NATIVE)
class KeptDraftScreenshotTest {
    private val compose = composeRule()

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

    private val scope = CoroutineScope(SupervisorJob() + Dispatchers.Default)

    @After
    fun tearDown() = scope.cancel()

    private fun capture(name: String) {
        val store = KeptDrafts(null, scope).apply { keep(KeptDraft("Pick up the parcel")) }
        compose.setContentStillCaret {
            EnsydoTheme {
                Box(Modifier.fillMaxSize().background(LocalColors.current.background)) {
                    TaskCardOverlay(
                        req = CardRequest(null, CardOrigin.None),
                        listName = "Inbox",
                        inInbox = true,
                        rowRect = { null },
                        onSave = {},
                        onRename = { _, _ -> },
                        notesCore = FakeNotesCore(),
                        onDone = {},
                        onCheckOff = {},
                        onUncheck = {},
                        kept = KeptDraftCard(store, "inbox", null),
                    )
                }
            }
        }
        // The first test of the class composes the whole card cold, which takes longer than 5 s on a loaded CI runner.
        compose.waitUntil(20_000) { compose.onAllNodes(hasTestTag("draft-restored"), useUnmergedTree = true).fetchSemanticsNodes().isNotEmpty() }
        compose.waitForIdle()
        compose.onRoot().captureRoboImage("screenshots/$name.png")
    }

    // @feature:tasks.draft-kept
    @Test
    @Config(qualifiers = "w412dp-h700dp-xxhdpi")
    fun light() = capture("kept-draft-card-light")

    // @feature:tasks.draft-kept
    @Test
    @Config(qualifiers = "w412dp-h700dp-night-xxhdpi")
    fun dark() = capture("kept-draft-card-dark")
}
