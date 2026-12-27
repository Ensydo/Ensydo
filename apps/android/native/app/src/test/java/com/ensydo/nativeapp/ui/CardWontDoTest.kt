package com.ensydo.nativeapp.ui

import androidx.compose.foundation.background
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Modifier
import androidx.compose.ui.semantics.SemanticsActions
import androidx.compose.ui.test.assertContentDescriptionEquals
import androidx.compose.ui.test.onNodeWithTag
import androidx.compose.ui.test.onNodeWithText
import androidx.compose.ui.test.performClick
import androidx.compose.ui.test.performSemanticsAction
import com.ensydo.nativeapp.CardFacts
import com.ensydo.nativeapp.TaskRow
import com.ensydo.nativeapp.testing.composeRule
import com.ensydo.nativeapp.ui.dates.WhenModel
import org.json.JSONObject
import com.github.takahirom.roborazzi.captureScreenRoboImage
import org.junit.Assert.assertEquals
import org.junit.Rule
import org.junit.Test
import org.junit.rules.ExternalResource
import org.junit.rules.RuleChain
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner
import org.robolectric.annotation.Config
import org.robolectric.annotation.GraphicsMode

/** The task card's ⋯ → Won't do: offered when the core says, straight away or asking first for a repeating one. */
@RunWith(RobolectricTestRunner::class)
@GraphicsMode(GraphicsMode.Mode.NATIVE)
@Config(qualifiers = "w412dp-h915dp-xxhdpi")
class CardWontDoTest {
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

    private var task = TaskRow("t1", "Send the invoice", done = false, listId = "inbox")
    private val calls = mutableListOf<String>()

    private fun show(wontDo: Boolean = true, asks: Boolean = false) {
        compose.setContent {
            EnsydoTheme {
                Box(Modifier.fillMaxSize().background(LocalColors.current.background)) {
                    var open by remember { mutableStateOf(true) }
                    if (open) {
                        TaskCardOverlay(
                            req = CardRequest(task, CardOrigin.None),
                            listName = "Inbox",
                            inInbox = true,
                            rowRect = { null },
                            onSave = {},
                            onRename = { _, _ -> },
                            facts = CardFacts(wontDo = wontDo, wontDoAsks = asks),
                            // The card's dates, with its repeat rule for the sheet's words.
                            dates = WhenModel.parse(JSONObject(com.ensydo.nativeapp.ui.dates.repeatCard)),
                            onDone = { flash ->
                                calls += "closed:$flash"
                                open = false
                            },
                            onCheckOff = { calls += "done:$it" },
                            onUncheck = { calls += "undone:$it" },
                            onPin = { t, on -> calls += "pin:${t.id}:$on" },
                            onDelete = { calls += "delete:${it.id}" },
                            onWontDo = { t, series -> calls += "wontdo:${t.id}:$series" },
                        )
                    }
                }
            }
        }
        compose.waitForIdle()
    }

    private fun pick(tag: String) {
        compose.onNodeWithTag(tag, useUnmergedTree = true).performClick()
        compose.waitForIdle()
    }

    // @feature:tasks.wont-do
    @Test
    fun wontDoClosesTheCardThenClosesTheTask() {
        show()
        pick("detail-more")
        pick("menu-more")
        pick("menu-wontdo")
        assertEquals(listOf("closed:null", "wontdo:t1:false"), calls)
    }

    @Test
    fun notOfferedWhenTheCoreSaysNo() {
        show(wontDo = false)
        pick("detail-more")
        compose.onNodeWithTag("menu-more", useUnmergedTree = true).assertDoesNotExist()
        compose.onNodeWithTag("menu-wontdo", useUnmergedTree = true).assertDoesNotExist()
    }

    // @feature:tasks.repeat-wont-do
    @Test
    fun aRepeatingOneAsksJustThisOneOrTheSeries() {
        show(asks = true)
        pick("detail-more")
        pick("menu-more")
        pick("menu-wontdo")
        // It asks, a page under More; the card stays.
        compose.onNodeWithTag("wontdo-page").assertExists()
        compose.onNodeWithText("The next one still comes").assertExists()
        assertEquals(emptyList<String>(), calls)
        pick("menu-wontdo-series")
        assertEquals(listOf("closed:null", "wontdo:t1:true"), calls)
    }

    @Test
    fun justThisOneGivesUpThisOccurrence() {
        show(asks = true)
        pick("detail-more")
        pick("menu-more")
        pick("menu-wontdo")
        pick("menu-wontdo-once")
        assertEquals(listOf("closed:null", "wontdo:t1:false"), calls)
    }

    /** TalkBack can land on the dimmed page around the card: it says what a tap there does. */
    @Test
    fun theDimmedPageSaysItClosesTheCard() {
        show()
        compose.onNodeWithTag("card-veil").assertContentDescriptionEquals("Close card").performSemanticsAction(SemanticsActions.OnClick)
        compose.waitForIdle()
        assertEquals(listOf("closed:null"), calls)
    }

    @Test
    fun theArrowGivesNothingUpAndGoesBackToMore() {
        show(asks = true)
        pick("detail-more")
        pick("menu-more")
        pick("menu-wontdo")
        pick("page-back")
        compose.onNodeWithTag("more-menu", useUnmergedTree = true).assertExists()
        compose.onNodeWithTag("menu-wontdo", useUnmergedTree = true).assertExists()
        assertEquals(emptyList<String>(), calls)
        compose.onNodeWithTag("card-title").assertExists()
    }

    @Test
    fun aWontDoTaskOffersReopen() {
        task = task.copy(done = true, cancelled = true)
        show(wontDo = false)
        pick("detail-more")
        compose.onNodeWithTag("menu-done", useUnmergedTree = true).assertExists()
        compose.onNodeWithText("Reopen").performClick()
        compose.waitForIdle()
        assertEquals(listOf("closed:null", "undone:t1"), calls)
    }

    @Test
    fun screenshot() {
        show(asks = true)
        pick("detail-more")
        pick("menu-more")
        pick("menu-wontdo")
        captureScreenRoboImage("screenshots/task-card-wontdo-light.png")
    }
}
