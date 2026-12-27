package com.ensydo.nativeapp.ui

import androidx.compose.foundation.background
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.foundation.text.BasicText
import androidx.compose.ui.Modifier
import androidx.compose.ui.test.assertHeightIsEqualTo
import androidx.compose.ui.test.assertWidthIsEqualTo
import androidx.compose.ui.test.onAllNodesWithTag
import androidx.compose.ui.test.onNodeWithTag
import androidx.compose.ui.test.onNodeWithText
import androidx.compose.ui.test.performClick
import androidx.compose.ui.unit.dp
import com.ensydo.nativeapp.CardChecklist
import com.ensydo.nativeapp.CardFacts
import com.ensydo.nativeapp.TaskRow
import com.ensydo.nativeapp.testing.composeRule
import com.ensydo.nativeapp.ui.dates.WhenModel
import com.ensydo.nativeapp.ui.dates.WhenPage
import org.json.JSONObject
import org.junit.Assert.assertEquals
import org.junit.Rule
import org.junit.Test
import org.junit.rules.ExternalResource
import org.junit.rules.RuleChain
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner
import org.robolectric.annotation.Config
import org.robolectric.annotation.GraphicsMode
import androidx.compose.runtime.CompositionLocalProvider
import com.ensydo.nativeapp.screens.settings.LocalSynced
import com.ensydo.nativeapp.screens.settings.SettingsModel
import com.ensydo.nativeapp.ui.dates.emptyCard
import com.ensydo.nativeapp.ui.lucide.History

/**
 * The task card's band follows Settings › Appearance's buttons in task details (the core's
 * `detailShown`): the chosen actions as buttons before ⋯, in the web's order, the rest in ⋯.
 */
@RunWith(RobolectricTestRunner::class)
@GraphicsMode(GraphicsMode.Mode.NATIVE)
@Config(qualifiers = "w412dp-h915dp-xxhdpi")
class CardDetailActionsTest {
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

    private val task = TaskRow("t2", "Plain", done = false, listId = "inbox")
    private val calls = mutableListOf<String>()

    private fun show(shown: List<String>, done: Boolean = false, kind: String = "task", checklist: CardChecklist = CardChecklist(), look: String? = "F") {
        compose.setContent {
            Looked(look) {
                CompositionLocalProvider(
                    LocalSynced provides SettingsModel(detailShown = shown),
                    // As App.kt provides it.
                    LocalAddSubtask provides { parent, text -> calls += "subtask:$parent:$text" },
                ) {
                    Box(Modifier.fillMaxSize().background(LocalColors.current.background)) {
                        var open by remember { mutableStateOf(true) }
                        if (open) {
                            TaskCardOverlay(
                                req = CardRequest(task.copy(done = done, kind = kind), CardOrigin.None),
                                listName = "Inbox",
                                inInbox = true,
                                rowRect = { null },
                                onSave = {},
                                onRename = { _, _ -> },
                                facts = CardFacts(),
                                checklist = checklist,
                                dates = WhenModel.parse(JSONObject(emptyCard)),
                                onDone = { open = false },
                                onCheckOff = {},
                                onUncheck = {},
                                onPin = { t, on -> calls += "pin:${t.id}:$on" },
                                onDuplicate = { calls += "duplicate:${it.id}" },
                                onTags = { calls += "tags" },
                                onWhen = { calls += "when:$it" },
                                // CardActions.kt's Activity, which opens the task's activity sheet.
                                moreEntries = listOf(CardMenuEntry("activity", "Activity", LucidePaths.History) { calls += "activity" }),
                                comments = { m -> Box(m) { BasicText("comment asked ${LocalCommentsJump.current.asked}") } },
                            )
                        }
                    }
                }
            }
        }
        compose.waitForIdle()
    }

    private fun tag(t: String) = compose.onNodeWithTag(t, useUnmergedTree = true)

    // @feature:tasks.detail-actions
    @Test
    fun byDefaultOnlyWhenShowsAndDeadlineWaitsInThePicker() {
        show(listOf("due", "checklist"))
        tag("when-open").assertExists()
        tag("deadline-open").assertDoesNotExist()
        tag("quick-pin").assertDoesNotExist()
    }

    // @feature:tasks.detail-actions
    @Test
    fun chosenActionsAreButtonsThatDoWhatTheirMenuEntryDoes() {
        show(listOf("deadline", "tags", "pin", "duplicate"))
        tag("when-open").assertDoesNotExist()
        tag("deadline-open").assertExists()
        tag("quick-tags").performClick()
        tag("quick-pin").performClick()
        compose.waitForIdle()
        assertEquals(listOf("tags", "pin:t2:true"), calls)
        // Duplicate closes the card first, as from ⋯.
        tag("quick-duplicate").performClick()
        compose.waitForIdle()
        assertEquals(listOf("tags", "pin:t2:true", "duplicate:t2"), calls)
    }

    // @feature:tasks.detail-actions
    @Test
    fun subtaskIsAButtonThatOpensTheSubtaskField() {
        show(listOf("subtask"))
        tag("subtask-add").assertDoesNotExist()
        tag("quick-subtask").performClick()
        compose.waitForIdle()
        tag("subtask-add").assertExists()
    }

    // As on the web: a note has no subtasks, so no Subtask button.
    // @feature:tasks.detail-actions
    @Test
    fun aNoteHasNoSubtaskButton() {
        show(listOf("subtask", "comment"), kind = "note")
        tag("quick-subtask").assertDoesNotExist()
        tag("quick-comment").assertExists()
    }

    // @feature:tasks.detail-actions
    @Test
    fun commentIsAButtonThatStartsAComment() {
        show(listOf("comment"))
        compose.onNodeWithText("comment asked 0").assertExists()
        tag("quick-comment").performClick()
        compose.waitForIdle()
        compose.onNodeWithText("comment asked 1").assertExists()
    }

    // @feature:tasks.detail-actions
    @Test
    fun activityIsAButtonThatOpensTheActivity() {
        show(listOf("activity"))
        tag("quick-activity").performClick()
        compose.waitForIdle()
        assertEquals(listOf("activity"), calls)
    }

    // In the web's order: Subtask before the checklist's switch, Comment and Activity after it.
    // @feature:tasks.detail-actions
    @Test
    fun subtaskCommentAndActivitySitInTheWebsOrder() {
        show(listOf("subtask", "checklist", "comment", "activity", "pin"), checklist = CardChecklist(allowed = true))
        val x = listOf("quick-subtask", "checklist-toggle", "quick-comment", "quick-activity", "quick-pin").map { tag(it).fetchSemanticsNode().boundsInRoot.left }
        assertEquals(x.sorted(), x)
    }

    // @feature:tasks.detail-actions
    @Test
    fun aDoneTaskHasNoPinButton() {
        show(listOf("pin"), done = true)
        tag("quick-pin").assertDoesNotExist()
    }

    // @feature:tasks.detail-actions
    @Test
    fun withoutWhenInTheBandMoreOffersTheDates() {
        show(listOf("checklist"), look = null)
        tag("when-open").assertDoesNotExist()
        tag("detail-more").performClick()
        compose.waitForIdle()
        tag("menu-when").performClick()
        compose.waitForIdle()
        tag("detail-more").performClick()
        compose.waitForIdle()
        tag("menu-deadline").performClick()
        compose.waitForIdle()
        assertEquals(listOf("when:${WhenPage.Main}", "when:${WhenPage.Deadline}"), calls)
    }

    // @feature:tasks.detail-actions
    @Test
    fun whatTheBandShowsIsntRepeatedInMore() {
        show(listOf("due", "checklist"), look = null)
        tag("detail-more").performClick()
        compose.waitForIdle()
        tag("menu-when").assertDoesNotExist()
        tag("menu-deadline").assertExists()
    }

    // @feature:tasks.detail-actions
    @Test
    fun theDesktopOrderAlwaysHasWhenWithTheDeadlineInIt() {
        show(listOf("due", "checklist"))
        tag("detail-more").performClick()
        compose.waitForIdle()
        tag("menu-deadline").assertDoesNotExist()
        tag("menu-when").performClick()
        compose.waitForIdle()
        assertEquals(listOf("when:${WhenPage.Main}"), calls)
    }

    // Five buttons with ✓ at most beside Add and start another (cZDmecA5): none shrinks, the rest are in ⋯.
    // @feature:tasks.detail-actions
    // @feature:tasks.add-again
    @Test
    @Config(qualifiers = "w360dp-h700dp-xxhdpi")
    fun allOfThemChosenANewTasksBandStillFits() {
        compose.setContent {
            EnsydoTheme {
                CompositionLocalProvider(LocalSynced provides SettingsModel(detailShown = listOf("due", "deadline", "priority", "assign", "tags", "checklist", "attach", "pin"))) {
                    TaskCardOverlay(
                        req = CardRequest(null, CardOrigin.None, text = "Call the venue"),
                        listName = "Kitchen renovation and garden",
                        inInbox = false,
                        rowRect = { null },
                        onSave = {},
                        onAddAgain = { _, _, _, _ -> },
                        onRename = { _, _ -> },
                        dates = WhenModel.parse(JSONObject(emptyCard)),
                        onDone = {},
                        onCheckOff = {},
                        onUncheck = {},
                        onWhen = {},
                        onTags = {},
                        onAssignee = {},
                    )
                }
            }
        }
        compose.waitForIdle()
        for (t in listOf("when-open", "deadline-open", "detail-more")) tag(t).assertWidthIsEqualTo(40.dp)
        for (t in listOf("new-task-again", "new-task-save")) tag(t).assertWidthIsEqualTo(42.dp).assertHeightIsEqualTo(42.dp)
        for (t in listOf("quick-priority", "quick-assign", "quick-tags", "checklist-toggle")) tag(t).assertDoesNotExist()
        tag("detail-more").performClick()
        compose.waitForIdle()
        for (t in listOf("menu-assign", "menu-tags", "menu-checklist")) tag(t).assertExists()
    }

    // A new task's ⋯ left them out, so with the default buttons a file couldn't be attached to it.
    // @feature:tasks.detail-actions
    @Test
    fun aNewTasksMoreOffersWhatItsBandDoesnt() {
        compose.setContent {
            Looked(null) {
                CompositionLocalProvider(LocalSynced provides SettingsModel(detailShown = listOf("due"))) {
                    TaskCardOverlay(
                        req = CardRequest(null, CardOrigin.None),
                        listName = "Inbox",
                        inInbox = true,
                        rowRect = { null },
                        onSave = {},
                        onRename = { _, _ -> },
                        dates = WhenModel.parse(JSONObject(emptyCard)),
                        onDone = {},
                        onCheckOff = {},
                        onUncheck = {},
                        onWhen = { calls += "when:$it" },
                        attachButton = {
                            val attach = LocalCardAttach.current!!
                            if (attach.open.value) androidx.compose.foundation.text.BasicText("attaching")
                        },
                        onTags = { calls += "tags" },
                    )
                }
            }
        }
        compose.waitForIdle()
        fun more(entry: String) {
            tag("detail-more").performClick()
            compose.waitForIdle()
            tag("menu-when").assertDoesNotExist()
            tag(entry).performClick()
            compose.waitForIdle()
        }
        more("menu-deadline")
        assertEquals(listOf("when:${WhenPage.Deadline}"), calls)
        more("menu-checklist")
        // (The core turns the notes into the checklist off the main thread, which being idle doesn't wait for.)
        compose.waitUntil(5_000) { compose.onAllNodesWithTag("checklist-add").fetchSemanticsNodes().isNotEmpty() }
        more("menu-attach")
        compose.onNodeWithText("attaching").assertExists()
    }
}
