package com.ensydo.nativeapp.ui

import androidx.compose.foundation.background
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Modifier
import androidx.compose.ui.test.junit4.createComposeRule
import androidx.compose.ui.test.onNodeWithTag
import androidx.compose.ui.test.onNodeWithText
import androidx.compose.ui.test.performClick
import com.ensydo.nativeapp.CardFacts
import com.ensydo.nativeapp.TaskRow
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

/**
 * The task card's band follows Settings › Appearance's buttons in task details (the core's
 * `detailShown`): the chosen actions as buttons before ⋯, in the web's order, the rest in ⋯.
 */
@RunWith(RobolectricTestRunner::class)
@GraphicsMode(GraphicsMode.Mode.NATIVE)
@Config(qualifiers = "w412dp-h915dp-xxhdpi")
class CardDetailActionsTest {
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

    private val task = TaskRow("t2", "Plain", done = false, listId = "inbox")
    private val calls = mutableListOf<String>()

    private fun show(shown: List<String>, done: Boolean = false) {
        compose.setContent {
            EnsydoTheme {
                CompositionLocalProvider(LocalSynced provides SettingsModel(detailShown = shown)) {
                    Box(Modifier.fillMaxSize().background(LocalColors.current.background)) {
                        var open by remember { mutableStateOf(true) }
                        if (open) {
                            TaskCardOverlay(
                                req = CardRequest(task.copy(done = done), CardOrigin.None),
                                listName = "Inbox",
                                inInbox = true,
                                rowRect = { null },
                                onSave = {},
                                onRename = { _, _ -> },
                                facts = CardFacts(),
                                dates = WhenModel.parse(JSONObject(emptyCard)),
                                onDone = { open = false },
                                onCheckOff = {},
                                onUncheck = {},
                                onPin = { t, on -> calls += "pin:${t.id}:$on" },
                                onDuplicate = { calls += "duplicate:${it.id}" },
                                onTags = { calls += "tags" },
                                onWhen = { calls += "when:$it" },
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
    fun aDoneTaskHasNoPinButton() {
        show(listOf("pin"), done = true)
        tag("quick-pin").assertDoesNotExist()
    }

    // @feature:tasks.detail-actions
    @Test
    fun withoutWhenInTheBandMoreOffersTheDates() {
        show(listOf("checklist"))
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
        show(listOf("due", "checklist"))
        tag("detail-more").performClick()
        compose.waitForIdle()
        tag("menu-when").assertDoesNotExist()
        tag("menu-deadline").assertExists()
    }

    // A new task's ⋯ left them out, so with the default buttons a file couldn't be attached to it.
    // @feature:tasks.detail-actions
    @Test
    fun aNewTasksMoreOffersWhatItsBandDoesnt() {
        compose.setContent {
            EnsydoTheme {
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
        tag("checklist-add").assertExists()
        more("menu-attach")
        compose.onNodeWithText("attaching").assertExists()
    }
}
