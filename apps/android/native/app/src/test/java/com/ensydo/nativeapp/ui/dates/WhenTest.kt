package com.ensydo.nativeapp.ui.dates

import androidx.compose.ui.test.ExperimentalTestApi
import androidx.compose.ui.test.assertIsDisplayed
import androidx.compose.ui.test.junit4.createComposeRule
import androidx.compose.ui.test.onNodeWithTag
import androidx.compose.ui.test.performClick
import com.ensydo.nativeapp.CardFacts
import com.ensydo.nativeapp.DateFact
import com.ensydo.nativeapp.WhenChip
import com.ensydo.nativeapp.ui.CardChips
import com.ensydo.nativeapp.ui.EnsydoTheme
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

/** The core's task card as the When chip and picker read it (`crates/ensydo-core/src/screens/task.rs`). */
internal val sampleCard = """{
  "row":{"id":"t1","title":"Send it","done":false,"start":{"date":"2026-12-17","time":null,"days":0,"word":"today"},
    "deadline":{"date":"2026-12-19","time":"17:00","days":2,"word":"weekday"},"someday":false,"repeats":true,"reminds":false},
  "body":"","when":{"day":"today","tone":"now"},
  "picker":{"start":{"date":"2026-12-17","time":null},"draft":false,
    "quick":[{"kind":"today","date":"2026-12-17","on":true,"note":null},{"kind":"evening","date":"2026-12-17","on":false,"note":null},
      {"kind":"tomorrow","date":"2026-12-18","on":false,"note":null},{"kind":"nextWeek","date":"2026-12-21","on":false,"note":null}],
    "deadlineQuick":[{"kind":"today","date":"2026-12-17","on":false,"note":"weekday"},{"kind":"tomorrow","date":"2026-12-18","on":false,"note":"weekday"},
      {"kind":"friday","date":"2026-12-25","on":false,"note":"dayMonth"},{"kind":"nextWeek","date":"2026-12-21","on":false,"note":"dayMonth"}],
    "countdown":2,"week":[1,2,3,4,5,6,0],"repeat":null}
}"""

/** A task with no dates: the picker works from today's draft. */
internal val emptyCard = """{
  "row":{"id":"t2","title":"Plain","done":false,"start":null,"deadline":null,"someday":false,"repeats":false,"reminds":false},
  "body":"","when":{"day":null,"tone":null},
  "picker":{"start":{"date":"2026-12-17","time":null},"draft":true,
    "quick":[{"kind":"today","date":"2026-12-17","on":true,"note":null},{"kind":"evening","date":"2026-12-17","on":false,"note":null},
      {"kind":"tomorrow","date":"2026-12-18","on":false,"note":null},{"kind":"nextWeek","date":"2026-12-21","on":false,"note":null}],
    "deadlineQuick":[{"kind":"today","date":"2026-12-17","on":false,"note":"weekday"},{"kind":"tomorrow","date":"2026-12-18","on":false,"note":"weekday"},
      {"kind":"friday","date":"2026-12-25","on":false,"note":"dayMonth"},{"kind":"nextWeek","date":"2026-12-21","on":false,"note":"dayMonth"}],
    "countdown":null,"week":[1,2,3,4,5,6,0],"repeat":null}
}"""

/** The When picker: what it reads of the core's card, what each tap sends, and its pages. */
@OptIn(ExperimentalTestApi::class)
@RunWith(RobolectricTestRunner::class)
@GraphicsMode(GraphicsMode.Mode.NATIVE)
@Config(qualifiers = "w412dp-h915dp-xxhdpi")
class WhenTest {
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

    private val sent = mutableListOf<WhenEdit>()

    private fun show(card: String, first: WhenPage = WhenPage.Main) {
        val model = WhenModel.parse(JSONObject(card))
        compose.setContent { EnsydoTheme { WhenContent(model, first, { sent += it }, {}) } }
    }

    @Test
    fun readsTheCoresCard() {
        val m = WhenModel.parse(JSONObject(sampleCard))
        assertEquals(DateFact("2026-12-17", null, 0, "today"), m.start)
        assertEquals(DateFact("2026-12-19", "17:00", 2, "weekday"), m.deadline)
        assertEquals(Due("2026-12-19", "17:00"), m.deadlineDue)
        assertEquals(Due("2026-12-17", null), m.pickerStart)
        assertEquals("now", m.tone)
        assertEquals(2, m.countdown)
        assertEquals(listOf("today", "evening", "tomorrow", "nextWeek"), m.quick.map { it.kind })
        assertEquals(QuickDay("friday", "2026-12-25", false, "dayMonth"), m.deadlineQuick[2])
        assertEquals(true, m.repeats)
        assertEquals(true, m.any)

        val empty = WhenModel.parse(JSONObject(emptyCard))
        assertEquals(null, empty.start)
        assertEquals(true, empty.draft)
        assertEquals(null, empty.countdown)
        assertEquals(false, empty.any)
    }

    @Test
    fun eachTapIsTheCoresWhenEvent() {
        fun json(e: WhenEdit) = JSONObject().also(e::into).toString()
        assertEquals("""{"edit":"start","date":"2026-12-24"}""", json(WhenEdit.Start("2026-12-24")))
        assertEquals("""{"edit":"quick","date":"2026-12-17","evening":true}""", json(WhenEdit.Quick("2026-12-17", true)))
        assertEquals("""{"edit":"time","which":"deadline","time":"17:00"}""", json(WhenEdit.Time(true, "17:00")))
        assertEquals("""{"edit":"time","which":"start","time":null}""", json(WhenEdit.Time(false, null)))
        assertEquals("""{"edit":"deadline","date":null}""", json(WhenEdit.Deadline(null)))
        assertEquals("""{"edit":"clear"}""", json(WhenEdit.Clear))
    }

    // @feature:tasks.due-date
    @Test
    fun quickDaysSetTheStart() {
        show(emptyCard)
        compose.onNodeWithTag("pick-tomorrow").performClick()
        compose.onNodeWithTag("pick-evening").performClick()
        assertEquals(listOf(WhenEdit.Quick("2026-12-18", false), WhenEdit.Quick("2026-12-17", true)), sent)
        // Nothing set yet: nothing to clear.
        assertEquals(0, compose.onAllNodesWithTagCount("when-clear"))
    }

    // @feature:tasks.due-date
    @Test
    fun theTimePageSetsATime() {
        show(sampleCard)
        compose.onNodeWithTag("when-clear").performClick()
        assertEquals(WhenEdit.Clear, sent.last())
        compose.onNodeWithTag("tile-time").performClick()
        compose.onNodeWithTag("timed").performClick()
        assertEquals(WhenEdit.Time(false, "09:00"), sent.last())
    }

    // @feature:tasks.deadline
    @Test
    fun theDeadlinePageSetsAndRemovesTheDeadline() {
        show(sampleCard)
        compose.onNodeWithTag("tile-deadline").performClick()
        compose.onNodeWithTag("deadline-words").assertIsDisplayed()
        compose.onNodeWithTag("deadline-friday").performClick()
        assertEquals(WhenEdit.Deadline("2026-12-25"), sent.last())
        compose.onNodeWithTag("remove-deadline").performClick()
        assertEquals(WhenEdit.Deadline(null), sent.last())
        // Removing it goes back to Wann.
        compose.onNodeWithTag("pick-today").assertIsDisplayed()
    }

    // @feature:tasks.due-date
    @Test
    fun theWhenChipOpensThePicker() {
        var opened = 0
        val facts = CardFacts(whenChip = WhenChip(start = DateFact("2026-12-16", null, 1, "tomorrow")))
        compose.setContent { EnsydoTheme { CardChips(facts, onWhen = { opened++ }) } }
        compose.onNodeWithTag("when-chip").performClick()
        assertEquals(1, opened)
    }

    private fun androidx.compose.ui.test.junit4.ComposeContentTestRule.onAllNodesWithTagCount(tag: String) =
        onAllNodes(androidx.compose.ui.test.hasTestTag(tag)).fetchSemanticsNodes().size
}
