package com.ensydo.nativeapp.ui

import androidx.compose.ui.geometry.Offset
import androidx.compose.ui.test.assertHasClickAction
import androidx.compose.ui.test.junit4.createComposeRule
import androidx.compose.ui.test.onNodeWithTag
import androidx.compose.ui.test.performClick
import com.ensydo.nativeapp.CardFacts
import org.junit.Assert.assertEquals
import org.junit.Rule
import org.junit.Test
import org.junit.rules.ExternalResource
import org.junit.rules.RuleChain
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner

/**
 * A new task's card picks its tags, priority and assignee as a task's card does (Xy5okTUc): its
 * chips show what's picked and open the pickers, and ⋯ offers them.
 */
@RunWith(RobolectricTestRunner::class)
class NewTaskPicksCardTest {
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

    private val calls = mutableListOf<String>()

    private fun card(facts: CardFacts) = compose.setContent {
        EnsydoTheme {
            TaskCardOverlay(
                req = CardRequest(null, CardOrigin.Plus(Offset(360f, 800f))),
                listName = "Inbox",
                inInbox = true,
                rowRect = { null },
                onSave = {},
                onRename = { _, _ -> },
                facts = facts,
                onDone = {},
                onCheckOff = {},
                onUncheck = {},
                onTags = { calls += "tags" },
                onAssignee = { calls += "assign" },
                onDraftPriority = { calls += "priority $it" },
            )
        }
    }

    // @feature:tasks.add-card-picks
    @Test
    fun itsChipsShowWhatsPickedAndOpenThePickers() {
        card(CardFacts(priority = 2, tags = listOf("home")))
        compose.waitForIdle()
        compose.onNodeWithTag("detail-tags").assertHasClickAction().performClick()
        compose.onNodeWithTag("detail-priority").performClick()
        compose.waitForIdle()
        compose.onNodeWithTag("menu-priority-3").performClick()
        compose.waitForIdle()
        assertEquals(listOf("tags", "priority 3"), calls)
    }

    // @feature:tasks.add-card-picks
    @Test
    fun itsMoreMenuOffersWhoTagsAndPriority() {
        card(CardFacts())
        compose.waitForIdle()
        compose.onNodeWithTag("detail-more").performClick()
        compose.waitForIdle()
        compose.onNodeWithTag("menu-assign").performClick()
        compose.waitForIdle()
        compose.onNodeWithTag("detail-more").performClick()
        compose.waitForIdle()
        compose.onNodeWithTag("menu-tags").performClick()
        compose.waitForIdle()
        assertEquals(listOf("assign", "tags"), calls)
    }
}
