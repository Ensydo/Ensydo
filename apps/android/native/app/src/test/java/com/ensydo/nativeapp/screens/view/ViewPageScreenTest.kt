package com.ensydo.nativeapp.screens.view

import androidx.compose.foundation.lazy.rememberLazyListState
import androidx.compose.runtime.remember
import androidx.compose.ui.test.assertIsDisplayed
import androidx.compose.ui.test.hasTestTag
import androidx.compose.ui.test.onAllNodesWithText
import androidx.compose.ui.test.onFirst
import androidx.compose.ui.test.onNodeWithTag
import androidx.compose.ui.test.onNodeWithText
import androidx.compose.ui.test.performClick
import com.ensydo.nativeapp.notes.inSight
import com.ensydo.nativeapp.screens.ScreenState
import com.ensydo.nativeapp.screens.list.ListPart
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

/** A tag's page: its name as the heading, its tasks (a nested tag's too, as the core gave them), the Completed section, taps out. */
@RunWith(RobolectricTestRunner::class)
class ViewPageScreenTest {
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

    private fun show(model: ViewPageModel, opened: MutableList<String> = mutableListOf(), onDoneOff: (() -> Unit)? = null) {
        compose.setContent {
            EnsydoTheme {
                ViewPageContent(
                    ScreenState.Ready(model),
                    tagHead("work"),
                    tagEmpty(),
                    "route-tag",
                    remember { Chrome() },
                    rememberLazyListState(),
                    onOpenTask = { opened += it.id },
                    onCheck = { _, _ -> },
                    onDoneOff = onDoneOff,
                )
            }
        }
    }

    // @feature:tags.view
    // @feature:tags.nested
    @Test
    fun showsTheTagsTasksAndOpensOne() {
        val opened = mutableListOf<String>()
        show(sampleTagView, opened)
        compose.onNodeWithTag("route-tag").assertIsDisplayed()
        // The heading is the tag's name, without its #, as the web's.
        compose.onAllNodesWithText("work").onFirst().assertIsDisplayed()
        // "Prepare the standup" is tagged work/meeting: opening work shows it too (the core picks it).
        compose.onNodeWithText("Prepare the standup").assertIsDisplayed()
        compose.onNode(hasTestTag("section-done") and inSight).assertIsDisplayed()
        compose.onNodeWithText("Send the invoice").performClick()
        compose.waitForIdle()
        assertEquals(listOf(sampleTagView.parts[0].rows[0].task.id), opened)
    }

    /** [sampleTagView] with its first task in the list Work, grouped by [group]. */
    private fun inWork(group: String): ViewPageModel {
        val all = sampleTagView.parts[0]
        val first = all.rows[0].copy(task = all.rows[0].task.copy(listName = "Work"))
        return sampleTagView.copy(options = sampleTagView.options.copy(group = group), parts = listOf(all.copy(rows = listOf(first))))
    }

    // @feature:tags.view
    @Test
    fun aRowSaysItsList() {
        show(inWork("none"))
        compose.onNodeWithText("Work", useUnmergedTree = true).assertIsDisplayed()
    }

    // @feature:tags.view
    @Test
    fun groupedByListTheRowsDontRepeatIt() {
        show(inWork("list"))
        compose.onNodeWithText("Work", useUnmergedTree = true).assertDoesNotExist()
    }

    // @feature:tags.view
    @Test
    fun saysSoWhenNoOpenTaskHasTheTag() {
        show(sampleTagView.copy(parts = listOf(ListPart("all", null, emptyList(), 0))))
        compose.onNodeWithText("No open tasks with this tag").assertIsDisplayed()
    }

    // @feature:views.completed-toggle
    @Test
    fun tappingCompletedsHeadingTurnsTheSectionOff() {
        var off = 0
        show(sampleTagView, onDoneOff = { off++ })
        compose.onNode(hasTestTag("section-done") and inSight).performClick()
        compose.waitForIdle()
        assertEquals(1, off)
    }
}
