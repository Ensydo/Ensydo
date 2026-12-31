package com.ensydo.nativeapp.screens.history

import androidx.compose.foundation.lazy.rememberLazyListState
import androidx.compose.runtime.remember
import androidx.compose.ui.test.assertIsDisplayed
import androidx.compose.ui.test.hasTestTag
import androidx.compose.ui.test.hasText
import androidx.compose.ui.test.onNodeWithContentDescription
import androidx.compose.ui.test.onNodeWithTag
import androidx.compose.ui.test.onNodeWithText
import androidx.compose.ui.test.performClick
import com.ensydo.nativeapp.DateFact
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

    // @feature:history.week
    @Test
    fun aWaitingTaskIsMovedOrLetGoWhereItStands() {
        val taps = mutableListOf<String>()
        val weekly = sampleWeek.waiting[2].let { it.copy(row = it.row.copy(repeats = true, start = DateFact("2026-12-08", null, -8))) }
        val model = sampleWeek.copy(waiting = sampleWeek.waiting.take(2) + weekly)
        compose.setContent {
            EnsydoTheme {
                WeekContent(
                    ScreenState.Ready(model), remember { Chrome() }, rememberLazyListState(),
                    onOpenTask = { taps += "open:${it.id}" },
                    onMove = { id, to -> taps += "move:$id:$to" },
                    onLetGo = { t, series -> taps += "letGo:${t.id}:$series" },
                    onAll = { taps += "all" },
                )
            }
        }
        compose.onNodeWithText("13 things done").assertIsDisplayed()
        compose.onNodeWithText("Dec 10 to Dec 16").assertIsDisplayed()
        compose.onNodeWithContentDescription("Sunday: 4 done").assertIsDisplayed()
        compose.onNodeWithText("2 months · Home").assertIsDisplayed()
        compose.onNodeWithText("2 months · Home").performClick()
        compose.onNodeWithContentDescription("Move “Sort the photos from the summer” to another day").assertIsDisplayed()
        compose.onNodeWithTag("week-move-t1").performClick()
        compose.waitForIdle()
        // Asked about one task, so nothing says how many are overdue.
        compose.onNodeWithTag("reschedule-desc").assertDoesNotExist()
        compose.onNode(hasTestTag("reschedule-tomorrow") and inSight).performClick()
        compose.waitForIdle()
        compose.onNodeWithTag("week-let-go-t2").performClick()
        // One that repeats asks: just this one, or all of them.
        compose.onNodeWithTag("week-let-go-t3").performClick()
        compose.waitForIdle()
        compose.onNode(hasTestTag("week-let-go-series") and inSight).performClick()
        compose.waitForIdle()
        compose.onNodeWithTag("week-all").performClick()
        assertEquals(listOf("open:t1", "move:t1:tomorrow", "letGo:t2:false", "letGo:t3:true", "all"), taps)
    }

    // @feature:history.week
    @Test
    fun anEmptyWeekSaysSoAndShowsNoBars() {
        val none = WeekModel(sampleWeek.days.map { it.copy(done = 0) }, 0, emptyList(), 0)
        compose.setContent {
            EnsydoTheme { WeekContent(ScreenState.Ready(none), remember { Chrome() }, rememberLazyListState(), {}, { _, _ -> }, { _, _ -> }, {}) }
        }
        compose.onNodeWithText("Nothing ticked off in the last seven days.").assertIsDisplayed()
        compose.onNodeWithTag("week-days").assertDoesNotExist()
        compose.onNodeWithTag("week-waiting-none").assertIsDisplayed()
        compose.onNodeWithTag("week-all").assertDoesNotExist()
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
