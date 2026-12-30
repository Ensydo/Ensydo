package com.ensydo.nativeapp.ui

import androidx.compose.ui.test.assertTextContains
import androidx.compose.ui.test.onNodeWithTag
import androidx.compose.ui.test.performClick
import androidx.test.core.app.ApplicationProvider
import android.provider.CalendarContract
import com.ensydo.nativeapp.notes.await
import com.ensydo.nativeapp.TaskCalendarModel
import com.ensydo.nativeapp.testing.composeRule
import com.ensydo.nativeapp.ui.dates.WhenModel
import org.json.JSONObject
import com.ensydo.nativeapp.TaskRow
import com.ensydo.nativeapp.screens.CardModel
import com.ensydo.nativeapp.screens.members.AssigneesModel
import org.junit.Assert.assertEquals
import org.junit.Assert.assertTrue
import org.junit.Rule
import org.junit.Test
import org.junit.rules.ExternalResource
import org.junit.rules.RuleChain
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner
import org.robolectric.annotation.Config

/** The card's ⋯ entries of ui/CardActions.kt: what's offered for a task, and what a tap does. */
@RunWith(RobolectricTestRunner::class)
@Config(qualifiers = "w412dp-h915dp-xxhdpi")
class CardActionsTest {
    private val compose = composeRule()

    // Robolectric needs the activity the compose rule starts known to the package manager.
    private val activity = object : ExternalResource() {
        override fun before() {
            val app = ApplicationProvider.getApplicationContext<android.app.Application>()
            org.robolectric.Shadows.shadowOf(app.packageManager)
                .addActivityIfNotPresent(android.content.ComponentName(app, androidx.activity.ComponentActivity::class.java))
        }
    }

    @get:Rule
    val chain: RuleChain = RuleChain.outerRule(activity).around(compose)

    private val task = TaskRow("t1", "Send the invoice", done = false, listId = "l1")
    private val card = CardModel("Send the invoice", "")
    private val calls = mutableListOf<String>()

    private val dated = card.copy(dates = WhenModel.parse(JSONObject("""{"row":{"start":{"date":"2026-12-22","time":"09:30","days":0,"word":"today"}}}""")))
    private val event = """{"title":"Send the invoice","description":null,"allDay":false,"begin":1797928200000,"end":1797930000000,"ics":"BEGIN:VCALENDAR","name":"Send the invoice.ics"}"""
    private val added = mutableListOf<TaskCalendarModel>()

    private fun show(task: TaskRow? = this.task, card: CardModel? = this.card, canFollow: Boolean = false) {
        compose.setContent {
            EnsydoTheme {
                val fake = CardActionCalls(
                    calendar = { input -> calls += "calendar:$input"; event },
                    addToCalendar = { _, e -> added += e },
                    follow = { id, on -> calls += "follow:$id:$on" },
                )
                val entries = cardActionEntries(task, card, fake, canFollow)
                CardMoreSheet(visible = true, entries = entries, onPick = { it.onClick() }, onDismiss = {})
            }
        }
    }

    /** The menu's More, where these entries are. */
    private fun openMore() {
        compose.onNodeWithTag("menu-more").performClick()
        compose.waitForIdle()
    }

    // @feature:tasks.add-to-calendar
    @Test
    fun addToCalendarHandsTheCoresEventToACalendarApp() {
        show(card = dated)
        openMore()
        compose.onNodeWithTag("menu-add-to-calendar").performClick()
        compose.await { added.isNotEmpty() }
        assertTrue(calls.single().startsWith("calendar:{\"id\":\"t1\""))
        val e = added.single()
        assertEquals("Send the invoice", e.title)
        assertEquals(null, e.description)
        val insert = CardCalendar.insert(e)
        assertEquals(1797928200000L, insert.getLongExtra(CalendarContract.EXTRA_EVENT_BEGIN_TIME, 0))
        assertEquals(1797930000000L, insert.getLongExtra(CalendarContract.EXTRA_EVENT_END_TIME, 0))
        assertEquals("Send the invoice", insert.getStringExtra(CalendarContract.Events.TITLE))
    }

    @Test
    fun anUndatedTaskCantBeAddedToACalendar() {
        show()
        compose.onNodeWithTag("menu-more").assertDoesNotExist()
        compose.onNodeWithTag("menu-add-to-calendar").assertDoesNotExist()
    }

    // @feature:tasks.follow
    @Test
    fun aTaskInASharedListIsFollowedFromTheMenu() {
        show(canFollow = true)
        openMore()
        compose.onNodeWithTag("menu-follow").assertTextContains("Follow").performClick()
        assertEquals(listOf("follow:t1:true"), calls)
    }

    @Test
    fun aFollowedTaskIsUnfollowed() {
        show(card = card.copy(following = true), canFollow = true)
        openMore()
        compose.onNodeWithTag("menu-follow").assertTextContains("Unfollow").performClick()
        assertEquals(listOf("follow:t1:false"), calls)
    }

    @Test
    fun aTaskInAListOfOnesOwnHasNoFollow() {
        show()
        compose.onNodeWithTag("menu-more").assertDoesNotExist()
        compose.onNodeWithTag("menu-follow").assertDoesNotExist()
    }

    // @feature:tasks.follow
    @Test
    fun followIsOfferedWhereTheCoreSaysTheListIsShared() {
        val members = JSONObject("""{"list":"l1","assignees":[],"canAssign":true,"canFollow":true}""")
        assertTrue(AssigneesModel.parse(members).canFollow)
        assertEquals(false, AssigneesModel.parse(members.put("canFollow", false)).canFollow)
    }

    @Test
    fun aNewTaskHasNone() {
        show(task = null, card = dated, canFollow = true)
        compose.onNodeWithTag("menu-more").assertDoesNotExist()
        compose.onNodeWithTag("menu-add-to-calendar").assertDoesNotExist()
        compose.onNodeWithTag("menu-follow").assertDoesNotExist()
    }

    @Test
    fun noneBeforeTheCoresCardIsThere() {
        show(card = null, canFollow = true)
        compose.onNodeWithTag("menu-follow").assertDoesNotExist()
    }
}
