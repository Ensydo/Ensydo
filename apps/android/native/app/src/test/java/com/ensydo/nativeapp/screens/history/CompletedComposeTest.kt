package com.ensydo.nativeapp.screens.history

import androidx.compose.foundation.lazy.rememberLazyListState
import androidx.compose.runtime.remember
import androidx.compose.ui.test.assertIsDisplayed
import androidx.compose.ui.test.junit4.createComposeRule
import androidx.compose.ui.test.onNodeWithTag
import androidx.compose.ui.test.onNodeWithText
import androidx.compose.ui.test.performClick
import com.ensydo.nativeapp.screens.ScreenState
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
 * History's Completed as the web's e2e (`view-completed.spec.ts`, `wontdo.spec.ts`) uses it:
 * every list's done tasks under their day, each saying its list; a day folds; Won't do is a tab.
 */
@RunWith(RobolectricTestRunner::class)
@GraphicsMode(GraphicsMode.Mode.NATIVE)
@Config(qualifiers = "w412dp-h915dp-xxhdpi")
class CompletedComposeTest {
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
    val rules: RuleChain = RuleChain.outerRule(activity).around(compose)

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
        compose.onNodeWithText("Today").assertIsDisplayed()
        compose.onNodeWithText("Yesterday").assertIsDisplayed()
        compose.onNodeWithTag("completed-day-2026-12-15").performClick()
        compose.onNodeWithTag("completed-tab-wontdo").performClick()
        assertEquals(listOf("t1"), opened)
        assertEquals(listOf("fold:2026-12-15", "wontdo:true"), taps)
    }
}
