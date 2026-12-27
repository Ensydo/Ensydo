package com.ensydo.nativeapp.ui

import androidx.compose.foundation.background
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Modifier
import androidx.compose.ui.test.onNodeWithTag
import androidx.compose.ui.test.performClick
import com.ensydo.nativeapp.CardFacts
import com.ensydo.nativeapp.TaskRow
import com.ensydo.nativeapp.testing.composeRule
import com.ensydo.nativeapp.ui.dates.WhenModel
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

/** The open task's ⋯ → Skip this one: offered when the core says (an open repeating task with a next one); the card stays. */
@RunWith(RobolectricTestRunner::class)
@GraphicsMode(GraphicsMode.Mode.NATIVE)
@Config(qualifiers = "w412dp-h915dp-xxhdpi")
class CardSkipTest {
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

    private val task = TaskRow("t1", "Water the plants", done = false, listId = "inbox")
    private val calls = mutableListOf<String>()

    private fun show(skip: Boolean) {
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
                            facts = CardFacts(wontDo = true, wontDoAsks = true, skip = skip),
                            dates = WhenModel.parse(JSONObject(com.ensydo.nativeapp.ui.dates.repeatCard)),
                            onDone = { flash ->
                                calls += "closed:$flash"
                                open = false
                            },
                            onDelete = { calls += "delete:${it.id}" },
                            onCheckOff = { calls += "done:$it" },
                            onUncheck = { calls += "undone:$it" },
                            onSkip = { calls += "skip:${it.id}" },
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

    // @feature:tasks.open-details
    @Test
    fun skipMovesItOnAndTheCardStays() {
        show(skip = true)
        pick("detail-more")
        pick("menu-more")
        pick("menu-skip")
        assertEquals(listOf("skip:t1"), calls)
        compose.onNodeWithTag("card-title").assertExists()
    }

    @Test
    fun notOfferedWhenTheCoreSaysNo() {
        show(skip = false)
        pick("detail-more")
        pick("menu-more")
        compose.onNodeWithTag("menu-wontdo", useUnmergedTree = true).assertExists()
        compose.onNodeWithTag("menu-skip", useUnmergedTree = true).assertDoesNotExist()
    }
}
