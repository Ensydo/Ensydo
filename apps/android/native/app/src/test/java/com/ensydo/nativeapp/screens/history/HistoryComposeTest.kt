package com.ensydo.nativeapp.screens.history

import androidx.compose.foundation.lazy.rememberLazyListState
import androidx.compose.runtime.remember
import androidx.compose.ui.test.assertIsDisplayed
import androidx.compose.ui.test.hasTestTag
import androidx.compose.ui.test.hasText
import androidx.compose.ui.test.onNodeWithTag
import androidx.compose.ui.test.onNodeWithText
import androidx.compose.ui.test.performClick
import com.ensydo.nativeapp.notes.inSight
import com.ensydo.nativeapp.screens.ScreenState
import com.ensydo.nativeapp.testing.composeRule
import com.ensydo.nativeapp.ui.Chrome
import com.ensydo.nativeapp.ui.EnsydoTheme
import org.junit.Assert.assertEquals
import org.junit.Rule
import org.junit.Test
import org.junit.rules.ExternalResource
import org.junit.rules.RuleChain
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner
import org.robolectric.annotation.Config
import org.robolectric.annotation.GraphicsMode

/**
 * History's Completed and Drafts as the web's e2e (`view-completed.spec.ts`, `wontdo.spec.ts`) uses it:
 * every list's done tasks under their day, each saying its list; a day folds; Won't do is a tab.
 */
@RunWith(RobolectricTestRunner::class)
@GraphicsMode(GraphicsMode.Mode.NATIVE)
@Config(qualifiers = "w412dp-h915dp-xxhdpi")
class HistoryComposeTest {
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
    val rules: RuleChain = RuleChain.outerRule(activity).around(compose)

    // @feature:history.drafts
    @Test
    fun aDraftSaysWhatHappenedAndComesBackOrGoes() {
        val taps = mutableListOf<String>()
        compose.setContent {
            EnsydoTheme {
                DraftsContent(ScreenState.Ready(sampleDrafts), remember { Chrome() }, rememberLazyListState(), { id, inbox -> taps += "restore:$id:$inbox" }, { taps += "letGo:$it" })
            }
        }
        compose.onNodeWithText("In Home · Ben deleted it for good").assertIsDisplayed()
        compose.onNodeWithText("Comment on Quarterly report").assertIsDisplayed()
        compose.onNodeWithText("In Work · Moved to Finance, which you can't edit").assertIsDisplayed()
        compose.onNodeWithText("Renamed · Description: + Book the flights · 2 checklist lines").assertIsDisplayed()
        compose.onNodeWithTag("draft-restore-t1").performClick()
        compose.onNodeWithTag("draft-let-go-c1").performClick()
        assertEquals(listOf("restore:t1:inbox", "letGo:c1"), taps)
    }

    // @feature:history.drafts
    @Test
    fun noDraftsSaySo() {
        compose.setContent {
            EnsydoTheme {
                DraftsContent(ScreenState.Ready(DraftsModel(null, emptyList())), remember { Chrome() }, rememberLazyListState(), { _, _ -> }, {})
            }
        }
        compose.onNodeWithTag("drafts-note").assertDoesNotExist()
        compose.onNodeWithTag("draft-t1").assertDoesNotExist()
    }
    // @feature:history.completed
    @Test
    fun daysFoldAndWontDoIsATab() {
        val taps = mutableListOf<String>()
        val opened = mutableListOf<String>()
        compose.setContent {
            EnsydoTheme {
                CompletedContent(
                    ScreenState.Ready(sampleCompleted),
                    remember { Chrome() },
                    rememberLazyListState(),
                    { opened += it.id },
                    { _, _ -> },
                    { taps += "wontdo:$it" },
                    { taps += "fold:$it" },
                    { taps += "more" },
                )
            }
        }
        compose.onNodeWithText("Pay the electricity bill").assertIsDisplayed().performClick()
        compose.onNode(hasText("Today") and inSight).assertIsDisplayed()
        compose.onNode(hasText("Yesterday") and inSight).assertIsDisplayed()
        compose.onNode(hasTestTag("completed-day-2026-12-15") and inSight).performClick()
        compose.onNodeWithTag("completed-tab-wontdo").performClick()
        assertEquals(listOf("t1"), opened)
        assertEquals(listOf("fold:2026-12-15", "wontdo:true"), taps)
    }
}
