package com.ensydo.nativeapp.ui.dates

import androidx.compose.foundation.layout.Column
import com.ensydo.nativeapp.testing.composeRule
import com.ensydo.nativeapp.ui.EnsydoTheme
import androidx.compose.ui.test.getUnclippedBoundsInRoot
import androidx.compose.ui.test.ExperimentalTestApi
import androidx.compose.ui.test.assertIsFocused
import androidx.compose.ui.test.assert
import androidx.compose.ui.test.assertIsSelected
import androidx.compose.ui.test.assertTextEquals
import androidx.compose.ui.test.onAllNodesWithTag
import androidx.compose.ui.test.performTextInput
import androidx.compose.ui.test.assertIsDisplayed
import androidx.compose.ui.test.assertTextContains
import androidx.compose.ui.test.assertIsOff
import androidx.compose.ui.test.assertIsOn
import androidx.compose.ui.test.assertIsEnabled
import androidx.compose.ui.test.assertIsNotEnabled
import androidx.compose.ui.test.onNodeWithContentDescription
import androidx.compose.ui.test.isSelected
import androidx.compose.ui.test.onNodeWithTag
import androidx.compose.ui.test.onNodeWithText
import androidx.compose.ui.test.performClick
import androidx.compose.ui.test.performImeAction
import androidx.compose.ui.test.performSemanticsAction
import androidx.compose.ui.semantics.SemanticsActions
import androidx.compose.ui.test.performScrollTo
import androidx.compose.ui.test.performTextReplacement
import androidx.compose.ui.test.performTouchInput
import androidx.compose.ui.test.swipeLeft
import androidx.compose.ui.test.swipeRight
import com.ensydo.nativeapp.CardFacts
import com.ensydo.nativeapp.DateFact
import com.ensydo.nativeapp.WhenChip
import com.ensydo.nativeapp.ui.CardChips
import com.ensydo.nativeapp.ui.EnsydoTheme
import kotlinx.coroutines.CompletableDeferred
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
  "row":{"id":"t1","title":"Send it","done":false,"start":{"date":"2015-12-17","time":null,"days":0,"word":"today"},
    "deadline":{"date":"2015-12-19","time":"17:00","days":2,"word":"weekday"},"someday":false,"repeats":true,"reminds":false},
  "body":"","when":{"day":"today","tone":"now"},
  "picker":{"start":{"date":"2015-12-17","time":null},"draft":false,
    "quick":[{"kind":"today","date":"2015-12-17","on":true,"note":null},{"kind":"evening","date":"2015-12-17","on":false,"note":null},
      {"kind":"tomorrow","date":"2015-12-18","on":false,"note":null},{"kind":"nextWeek","date":"2015-12-21","on":false,"note":null}],
    "deadlineQuick":[{"kind":"today","date":"2015-12-17","on":false,"note":"weekday"},{"kind":"tomorrow","date":"2015-12-18","on":false,"note":"weekday"},
      {"kind":"friday","date":"2015-12-25","on":false,"note":"dayMonth"},{"kind":"nextWeek","date":"2015-12-21","on":false,"note":"dayMonth"}],
    "countdown":2,"week":[1,2,3,4,5,6,0],"repeat":null}
}"""

/** A task with no dates: the picker works from today's draft. */
internal val emptyCard = """{
  "row":{"id":"t2","title":"Plain","done":false,"start":null,"deadline":null,"someday":false,"repeats":false,"reminds":false},
  "body":"","when":{"day":null,"tone":null},
  "picker":{"start":{"date":"2015-12-17","time":null},"draft":true,
    "quick":[{"kind":"today","date":"2015-12-17","on":true,"note":null},{"kind":"evening","date":"2015-12-17","on":false,"note":null},
      {"kind":"tomorrow","date":"2015-12-18","on":false,"note":null},{"kind":"nextWeek","date":"2015-12-21","on":false,"note":null}],
    "deadlineQuick":[{"kind":"today","date":"2015-12-17","on":false,"note":"weekday"},{"kind":"tomorrow","date":"2015-12-18","on":false,"note":"weekday"},
      {"kind":"friday","date":"2015-12-25","on":false,"note":"dayMonth"},{"kind":"nextWeek","date":"2015-12-21","on":false,"note":"dayMonth"}],
    "countdown":null,"week":[1,2,3,4,5,6,0],"repeat":null}
}"""

/** A task repeating every 2 weeks on Monday and Wednesday, 3 times more. */
internal val repeatCard = """{
  "row":{"id":"t3","title":"Water the plants","done":false,"start":{"date":"2015-12-16","time":null,"days":-1,"word":"weekday"},
    "deadline":null,"someday":false,"repeats":true,"reminds":false},
  "body":"","when":{"day":null,"tone":"late"},"next":["2015-12-28","2015-12-30"],
  "picker":{"start":{"date":"2015-12-16","time":null},"draft":false,
    "quick":[{"kind":"today","date":"2015-12-17","on":false,"note":null},{"kind":"evening","date":"2015-12-17","on":false,"note":null},
      {"kind":"tomorrow","date":"2015-12-18","on":false,"note":null},{"kind":"nextWeek","date":"2015-12-21","on":false,"note":null}],
    "deadlineQuick":[],"countdown":null,"week":[1,2,3,4,5,6,0],
    "repeat":{"unit":"week","freq":"weekly","interval":2,"workdays":false,"days":[1,3],"monthDay":16,"last":false,
      "fromDone":false,"end":"count","until":null,"untilDay":null,"ownDays":[1,3],"left":3,"paused":false,"nextLine":"dates"}}
}"""

/** A task at 10:00 tomorrow with two reminders, and an all-day deadline with one (the core's card). */
internal val reminderCard = """{
  "row":{"id":"t4","title":"Call the bank","done":false,"start":{"date":"2015-12-18","time":"10:00","days":1,"word":"tomorrow"},
    "deadline":{"date":"2015-12-24","time":null,"days":7,"word":"date"},"someday":false,"repeats":false,"reminds":true},
  "body":"","when":{"day":"tomorrow","tone":null},
  "reminders":[
    {"minutes":-15,"at":1797584400000,"fires":{"date":"2015-12-18","time":"09:45","days":1,"word":"tomorrow"},"word":{"kind":"before","amount":15,"unit":"minute","time":null}},
    {"minutes":0,"at":1797585300000,"fires":{"date":"2015-12-18","time":"10:00","days":1,"word":"tomorrow"},"word":{"kind":"onTime","amount":0,"unit":"minute","time":null}}],
  "deadlineReminders":[
    {"minutes":-900,"at":1798095600000,"fires":{"date":"2015-12-23","time":"09:00","days":6,"word":"weekday"},"word":{"kind":"daysBefore","amount":1,"unit":"day","time":"09:00"}}],
  "reminderChoices":{"chips":[0,-5,-15,-30,-60,-120,-1440],"tonight":false,"full":false,
    "due":{"date":"2015-12-18","time":"10:00","days":1,"word":"tomorrow"},"on":[true,false,true,false,false,false,false],
    "words":[{"kind":"onTime","amount":0,"unit":"minute","time":null},{"kind":"before","amount":5,"unit":"minute","time":null},
      {"kind":"before","amount":15,"unit":"minute","time":null},{"kind":"before","amount":30,"unit":"minute","time":null},
      {"kind":"before","amount":1,"unit":"hour","time":null},{"kind":"before","amount":2,"unit":"hour","time":null},
      {"kind":"before","amount":1,"unit":"day","time":null}]},
  "deadlineReminderChoices":{"chips":[540,-900,-2340,-9540],"tonight":false,"full":false,
    "due":{"date":"2015-12-24","time":null,"days":7,"word":"date"},"on":[false,true,false,false],
    "words":[{"kind":"sameDay","amount":0,"unit":"day","time":"09:00"},{"kind":"daysBefore","amount":1,"unit":"day","time":"09:00"},
      {"kind":"daysBefore","amount":2,"unit":"day","time":"09:00"},{"kind":"daysBefore","amount":1,"unit":"week","time":"09:00"}]},
  "picker":{"start":{"date":"2015-12-18","time":"10:00"},"draft":false,
    "quick":[{"kind":"today","date":"2015-12-17","on":false,"note":null},{"kind":"evening","date":"2015-12-17","on":false,"note":null},
      {"kind":"tomorrow","date":"2015-12-18","on":true,"note":null},{"kind":"nextWeek","date":"2015-12-21","on":false,"note":null}],
    "deadlineQuick":[{"kind":"today","date":"2015-12-17","on":false,"note":"weekday"},{"kind":"tomorrow","date":"2015-12-18","on":false,"note":"weekday"},
      {"kind":"friday","date":"2015-12-25","on":false,"note":"dayMonth"},{"kind":"nextWeek","date":"2015-12-21","on":false,"note":"dayMonth"}],
    "countdown":null,"week":[1,2,3,4,5,6,0],"repeat":null}
}"""

/** The core's `length` for a start at 10:00 tomorrow taking 75 minutes: one the page doesn't offer. */
private const val TIMED_LENGTH = """{"choices":[
  {"minutes":15,"word":{"days":0,"hours":0,"minutes":15},"on":false},{"minutes":30,"word":{"days":0,"hours":0,"minutes":30},"on":false},
  {"minutes":45,"word":{"days":0,"hours":0,"minutes":45},"on":false},{"minutes":60,"word":{"days":0,"hours":1,"minutes":0},"on":false},
  {"minutes":120,"word":{"days":0,"hours":2,"minutes":0},"on":false},{"minutes":180,"word":{"days":0,"hours":3,"minutes":0},"on":false}],
  "picked":{"days":0,"hours":1,"minutes":15},"other":true,"from":{"date":"2015-12-18","time":"10:00","days":1,"word":"tomorrow"},"ends":"11:15","lastDay":null}"""

/** The core's `length` for an all-day start today over 3 days. */
private const val DAYS_LENGTH = """{"choices":[
  {"minutes":2880,"word":{"days":2,"hours":0,"minutes":0},"on":false},{"minutes":4320,"word":{"days":3,"hours":0,"minutes":0},"on":true},
  {"minutes":7200,"word":{"days":5,"hours":0,"minutes":0},"on":false},{"minutes":10080,"word":{"days":7,"hours":0,"minutes":0},"on":false}],
  "picked":{"days":3,"hours":0,"minutes":0},"other":false,"from":{"date":"2015-12-17","time":null,"days":0,"word":"today"},"ends":null,
  "lastDay":{"date":"2015-12-19","time":null,"days":2,"word":"weekday"}}"""

/** At 10:00 tomorrow for 1 h 15 min, and three days from today. */
/** The core's `askEvery` and `askChoices`, on ([every]) or off. */
internal fun asking(every: Int?) = reminderCard.replace(
    "\"body\":\"\",",
    """"body":"","askEvery":$every,"askChoices":[{"every":10,"endsAfter":120},{"every":15,"endsAfter":180},{"every":30,"endsAfter":360},{"every":60,"endsAfter":360}],""",
)

internal val lastingCard = reminderCard.replace("\"countdown\":null", "\"length\":$TIMED_LENGTH,\"countdown\":null")
internal val daysCard = sampleCard.replace("\"countdown\":2", "\"length\":$DAYS_LENGTH,\"countdown\":2")

/** The When picker: what it reads of the core's card, what each tap sends, and its pages. */
@OptIn(ExperimentalTestApi::class)
@RunWith(RobolectricTestRunner::class)
@GraphicsMode(GraphicsMode.Mode.NATIVE)
@Config(qualifiers = "w412dp-h915dp-xxhdpi")
class WhenTest {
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

    private val sent = mutableListOf<WhenEdit>()
    private var closed = 0

    private fun show(card: String, first: WhenPage = WhenPage.Main, other: OtherSource? = null) {
        val model = WhenModel.parse(JSONObject(card))
        compose.setContent { EnsydoTheme { Column { WhenContent(model, first, { sent += it }, { closed++ }, other = other) } } }
    }

    /** The core's answer for [reminderCard]'s start (tomorrow 10:00) at 30 minutes before (`reminder_other`), as JSON. */
    private val otherAnswer = """{"timed":true,"days":[0,1,2,3,4,5,6,7,14],"units":[1,60,1440,10080],"most":60,
        "amount":30,"minutes":-30,"word":{"kind":"before","amount":30,"unit":"minute","time":null},
        "fires":{"date":"2015-12-18","time":"09:30","days":1,"word":"tomorrow"},"canAdd":true}"""

    @Test
    fun readsTheOtherReminder() {
        val o = OtherReminder.parse(otherAnswer)
        assertEquals(true, o.timed)
        assertEquals(listOf(1, 60, 1440, 10080), o.units)
        assertEquals(-30L, o.minutes)
        assertEquals(DateFact("2015-12-18", "09:30", 1, "tomorrow"), o.fires)
        assertEquals(ReminderWord("before", 30, "minute", null), o.word)
    }

    // @feature:reminders.set
    @Test
    fun otherAddsTheReminderTheCoreWorksOut() {
        val asked = mutableListOf<OtherWheel>()
        show(reminderCard, other = { _, w, _ -> asked += w; OtherReminder.parse(otherAnswer) })
        compose.onNodeWithTag("tile-reminder").performScrollTo().performClick()
        compose.onNodeWithTag("reminder-custom").performScrollTo().performClick()
        compose.waitForIdle()
        compose.onNodeWithTag("reminder-other").assertIsDisplayed()
        assertEquals(OtherWheel(), asked.first())
        compose.onNodeWithTag("reminder-other-add").performClick()
        assertEquals(WhenEdit.Reminder(false, -30, true), sent.last())
        // Added: back with the reminders.
        compose.waitForIdle()
        compose.onNodeWithTag("reminder-other").assertDoesNotExist()
        compose.onNodeWithTag("reminders-page").assertIsDisplayed()
    }

    // @feature:reminders.set
    @Test
    fun otherTakesTheCoresAmountAndWaitsForItsAnswer() {
        val asked = mutableListOf<OtherWheel>()
        val later = CompletableDeferred<Unit>()
        show(reminderCard, other = { _, w, _ ->
            asked += w
            if (asked.size > 1) later.await()
            OtherReminder.parse(otherAnswer)
        })
        compose.onNodeWithTag("tile-reminder").performScrollTo().performClick()
        compose.onNodeWithTag("reminder-custom").performScrollTo().performClick()
        compose.waitForIdle()
        // The core said 30 where the wheel stood at 15: the wheel moves there and asks again.
        assertEquals(OtherWheel(amount = 30), asked.last())
        compose.onNodeWithTag("reminder-other-add").assertIsNotEnabled()
        later.complete(Unit)
        compose.waitForIdle()
        compose.onNodeWithTag("reminder-other-add").assertIsEnabled()
    }

    // @feature:reminders.set
    @Test
    fun aWheelTurnedAsTheCoreAnswersKeepsItsPlace() {
        val asked = mutableListOf<OtherWheel>()
        val later = CompletableDeferred<Unit>()
        show(reminderCard, other = { _, w, _ ->
            asked += w
            if (w.amount == 40) later.await()
            // (The core allows 30 at most here.)
            OtherReminder.parse(JSONObject(otherAnswer).put("amount", minOf(w.amount, 30)).toString())
        })
        compose.onNodeWithTag("tile-reminder").performScrollTo().performClick()
        compose.onNodeWithTag("reminder-custom").performScrollTo().performClick()
        compose.waitForIdle()
        turn("other-amount", 39)
        compose.waitForIdle()
        assertEquals(OtherWheel(amount = 40), asked.last())
        val unit = compose.onNodeWithTag("other-unit").fetchSemanticsNode().config[SemanticsActions.SetProgress].action!!
        // The unit goes to hours in the very frame the answer for 40 minutes comes in.
        compose.runOnUiThread {
            unit(1f)
            later.complete(Unit)
        }
        compose.waitForIdle()
        assertEquals(OtherWheel(amount = 30, unit = 60), asked.last())
        compose.onNodeWithTag("reminder-other-add").assertIsEnabled()
    }

    /** Turns the wheel [tag] to its row [to], as TalkBack does. */
    private fun turn(tag: String, to: Int) =
        compose.onNodeWithTag(tag).performSemanticsAction(SemanticsActions.SetProgress) { it(to.toFloat()) }

    @Test
    fun readsTheCoresCard() {
        val m = WhenModel.parse(JSONObject(sampleCard))
        assertEquals(DateFact("2015-12-17", null, 0, "today"), m.start)
        assertEquals(DateFact("2015-12-19", "17:00", 2, "weekday"), m.deadline)
        assertEquals(Due("2015-12-19", "17:00"), m.deadlineDue)
        assertEquals(Due("2015-12-17", null), m.pickerStart)
        assertEquals("now", m.tone)
        assertEquals(2, m.countdown)
        assertEquals(listOf("today", "evening", "tomorrow", "nextWeek"), m.quick.map { it.kind })
        assertEquals(QuickDay("friday", "2015-12-25", false, "dayMonth"), m.deadlineQuick[2])
        assertEquals(true, m.repeats)

        val empty = WhenModel.parse(JSONObject(emptyCard))
        assertEquals(null, empty.start)
        assertEquals(true, empty.draft)
        assertEquals(null, empty.countdown)
    }

    @Test
    fun eachTapIsTheCoresWhenEvent() {
        fun json(e: WhenEdit) = JSONObject().also(e::into).toString()
        assertEquals("""{"edit":"start","date":"2015-12-24"}""", json(WhenEdit.Start("2015-12-24")))
        assertEquals("""{"edit":"quick","date":"2015-12-17","evening":true}""", json(WhenEdit.Quick("2015-12-17", true)))
        assertEquals("""{"edit":"time","which":"deadline","time":"17:00"}""", json(WhenEdit.Time(true, "17:00")))
        assertEquals("""{"edit":"time","which":"start","time":null}""", json(WhenEdit.Time(false, null)))
        assertEquals("""{"edit":"deadline","date":null}""", json(WhenEdit.Deadline(null)))
        assertEquals("""{"edit":"length","minutes":45}""", json(WhenEdit.Length(45)))
        assertEquals("""{"edit":"length","minutes":null}""", json(WhenEdit.Length(null)))
        assertEquals("""{"edit":"lengthTyped","text":"1h 15m"}""", json(WhenEdit.LengthTyped("1h 15m")))
        assertEquals("""{"edit":"askEvery","minutes":10}""", json(WhenEdit.AskEvery(10)))
        assertEquals("""{"edit":"askEvery","minutes":null}""", json(WhenEdit.AskEvery(null)))
        assertEquals("""{"edit":"noStart"}""", json(WhenEdit.NoStart))
        assertEquals("""{"edit":"repeat","change":{"edit":"plain","unit":"day","workdays":true}}""", json(WhenEdit.Repeat(RepeatChange.Plain("day", true))))
        assertEquals("""{"edit":"repeat","change":{"edit":"step","by":-1}}""", json(WhenEdit.Repeat(RepeatChange.Step(-1))))
        assertEquals("""{"edit":"repeat","change":{"edit":"unit","unit":"none"}}""", json(WhenEdit.Repeat(RepeatChange.Unit("none"))))
        assertEquals("""{"edit":"repeat","change":{"edit":"fromDone","on":true}}""", json(WhenEdit.Repeat(RepeatChange.FromDone(true))))
        assertEquals("""{"edit":"repeat","change":{"edit":"end","end":"date"}}""", json(WhenEdit.Repeat(RepeatChange.End("date"))))
        assertEquals("""{"edit":"repeat","change":{"edit":"until","date":"2016-01-31"}}""", json(WhenEdit.Repeat(RepeatChange.Until("2016-01-31"))))
        assertEquals("""{"edit":"repeat","change":{"edit":"left","count":7}}""", json(WhenEdit.Repeat(RepeatChange.Left(7))))
        assertEquals("""{"edit":"repeat","change":{"edit":"paused","on":true}}""", json(WhenEdit.Repeat(RepeatChange.Paused(true))))
        assertEquals("""{"edit":"repeat","change":{"edit":"daily","workdays":true}}""", json(WhenEdit.Repeat(RepeatChange.Daily(true))))
        assertEquals("""{"edit":"repeat","change":{"edit":"day","day":0}}""", json(WhenEdit.Repeat(RepeatChange.Day(0))))
        assertEquals("""{"edit":"repeat","change":{"edit":"last","on":true}}""", json(WhenEdit.Repeat(RepeatChange.Last(true))))
        assertEquals("""{"edit":"reminder","which":"deadline","minutes":-60,"on":true}""", json(WhenEdit.Reminder(true, -60, true)))
        assertEquals("""{"edit":"clearReminders","which":"start"}""", json(WhenEdit.ClearReminders(false)))
    }

    @Test
    fun readsTheReminders() {
        val m = WhenModel.parse(JSONObject(reminderCard))
        assertEquals(listOf(-15L, 0L), m.reminders.set.map { it.minutes })
        assertEquals(DateFact("2015-12-18", "09:45", 1, "tomorrow"), m.reminders.set[0].fires)
        assertEquals(ReminderWord("before", 15, "minute", null), m.reminders.set[0].word)
        assertEquals(7, m.reminders.chips.size)
        assertEquals(ReminderChip(-60, ReminderWord("before", 1, "hour", null), false), m.reminders.chips[4])
        assertEquals(listOf(true, false, true), m.reminders.chips.take(3).map { it.on })
        assertEquals(ReminderWord("daysBefore", 1, "week", "09:00"), m.deadlineReminders.chips[3].word)
        assertEquals(DateFact("2015-12-24", null, 7, "date"), m.deadlineReminders.due)
        // A card without them has none.
        assertEquals(Reminders(), WhenModel.parse(JSONObject(sampleCard)).reminders)
    }

    // @feature:reminders.set
    @Test
    fun theRemindersPageSetsAndTakesAway() {
        show(reminderCard)
        compose.onNodeWithTag("tile-reminder").performScrollTo().performClick()
        compose.onNodeWithTag("reminders-page").assertIsDisplayed()
        compose.onNodeWithTag("reminder--15").assertIsOn()
        compose.onNodeWithTag("reminder--60").assertIsOff()
        // One that's off is set, one that's on taken away, and the page stays for more.
        compose.onNodeWithTag("reminder--60").performClick()
        compose.onNodeWithTag("reminder-0").performClick()
        // The last row takes them all away.
        compose.onNodeWithTag("no-reminders").performScrollTo().performClick()
        assertEquals(
            listOf(WhenEdit.Reminder(false, -60, true), WhenEdit.Reminder(false, 0, false), WhenEdit.ClearReminders(false)),
            sent,
        )
        compose.onNodeWithTag("reminders-page").assertIsDisplayed()
        compose.onNodeWithTag("page-back").performClick()
        compose.waitForIdle()
        compose.onNodeWithTag("when-page").assertIsDisplayed()
        assertEquals(0, closed)
    }

    // @feature:reminders.ask-until-done
    @Test
    fun askUntilItsDoneIsSwitchedOnAndOff() {
        show(asking(null))
        compose.onNodeWithTag("tile-reminder").performScrollTo().performClick()
        compose.onNodeWithTag("ask-how-often").assertDoesNotExist()
        compose.onNodeWithTag("ask-until-done").performScrollTo().assertIsOff().performClick()
        assertEquals(listOf<WhenEdit>(WhenEdit.AskEvery(10)), sent)
    }

    // @feature:reminders.ask-until-done
    @Test
    fun howOftenItAsksIsPicked() {
        show(asking(10))
        compose.onNodeWithTag("tile-reminder").performScrollTo().performClick()
        compose.onNodeWithTag("ask-until-done").performScrollTo().assertIsOn()
        compose.onNodeWithTag("ask-how-often").performScrollTo().performClick()
        compose.onNodeWithTag("ask-every-page").assertIsDisplayed()
        compose.onNodeWithTag("ask-every-30").performClick()
        compose.waitForIdle()
        compose.onNodeWithTag("reminders-page").assertIsDisplayed()
        assertEquals(listOf<WhenEdit>(WhenEdit.AskEvery(30)), sent)
    }

    // @feature:reminders.ask-until-done
    @Test
    fun withoutAReminderNothingAsks() {
        show(sampleCard)
        compose.onNodeWithTag("tile-reminder").performScrollTo().performClick()
        compose.onNodeWithTag("ask-until-done").assertDoesNotExist()
    }

    // @feature:reminders.set
    @Test
    fun theDeadlineHasItsOwnReminders() {
        show(reminderCard, WhenPage.Deadline)
        compose.onNodeWithTag("tile-deadline-reminder").performScrollTo().performClick()
        compose.onNodeWithTag("deadline-reminders-page").assertIsDisplayed()
        compose.onNodeWithTag("reminder-540").performClick()
        assertEquals(WhenEdit.Reminder(true, 540, true), sent.last())
        // The arrow goes back to the deadline's page.
        compose.onNodeWithTag("page-back").performClick()
        compose.waitForIdle()
        compose.onNodeWithTag("deadline-page").assertIsDisplayed()
    }

    // @feature:reminders.set
    @Test
    fun withoutAStartTheReminderTileIsOff() {
        show(sampleCard.replace(""""picker":{"start":{"date":"2015-12-17","time":null}""", """"picker":{"start":null"""))
        compose.onNodeWithTag("tile-reminder").performScrollTo().performClick()
        compose.onNodeWithTag("reminders-page").assertDoesNotExist()
    }

    @Test
    fun readsTheRepeatFacts() {
        val m = WhenModel.parse(JSONObject(repeatCard))
        val r = m.repeat!!
        assertEquals("week", r.unit)
        assertEquals(2, r.interval)
        assertEquals(listOf(1, 3), r.days)
        assertEquals("count", r.end)
        assertEquals(3, r.left)
        assertEquals(null, r.until)
        assertEquals(listOf(1, 3), r.ownDays)
        assertEquals(listOf("2015-12-28", "2015-12-30"), m.next)
        assertEquals(listOf(1, 2, 3, 4, 5, 6, 0), m.week)
        assertEquals(null, WhenModel.parse(JSONObject(sampleCard)).repeat)
    }

    // @feature:tasks.repeat
    @Test
    fun theRepeatPageSendsEachChange() {
        show(repeatCard)
        compose.onNodeWithTag("tile-repeat").performScrollTo().performClick()
        compose.onNodeWithTag("repeat-custom").assertIsSelected().performClick()
        compose.waitForIdle()
        compose.onNodeWithTag("repeat-summary").assertIsDisplayed()
        compose.onNodeWithTag("repeat-day-5").performClick()
        compose.onNodeWithTag("repeat-less").performClick()
        compose.onNodeWithTag("repeat-unit-month").performClick()
        // The unit it's in sends nothing.
        compose.onNodeWithTag("repeat-unit-week").performClick()
        assertEquals(
            listOf(RepeatChange.Day(5), RepeatChange.Step(-1), RepeatChange.Unit("month")).map(WhenEdit::Repeat),
            sent,
        )
        // Back among the repeats, whose last row takes it away; that's done, so When is back.
        compose.onNodeWithTag("page-back").performClick()
        compose.waitForIdle()
        compose.onNodeWithTag("repeat-none").performScrollTo().performClick()
        assertEquals(WhenEdit.Repeat(RepeatChange.Plain("none", false)), sent.last())
        compose.waitForIdle()
        compose.onNodeWithTag("when-page").assertIsDisplayed()
    }

    // @feature:tasks.repeat-after-completion
    // @feature:tasks.repeat-end-pause
    @Test
    fun theRepeatPageCountsEndsAndPauses() {
        show(repeatCard, WhenPage.CustomRepeat)
        compose.onNodeWithTag("repeat-mode").performClick()
        compose.onNodeWithTag("repeat-paused").performClick()
        compose.onNodeWithTag("repeat-ends").performClick()
        compose.onNodeWithTag("repeat-end-kind-date").performClick()
        assertEquals(
            listOf(RepeatChange.FromDone(true), RepeatChange.Paused(true), RepeatChange.End("date")).map(WhenEdit::Repeat),
            sent,
        )
        compose.onNodeWithTag("repeat-left").performTextReplacement("7")
        compose.onNodeWithTag("repeat-left").performImeAction()
        assertEquals(WhenEdit.Repeat(RepeatChange.Left(7)), sent.last())
    }

    // @feature:tasks.repeat
    @Test
    fun withoutARepeatCustomOffersTheUnits() {
        show(emptyCard, WhenPage.CustomRepeat)
        assertEquals(0, compose.onAllNodesWithTagCount("repeat-interval"))
        compose.onNodeWithTag("repeat-unit-day").performClick()
        assertEquals(WhenEdit.Repeat(RepeatChange.Unit("day")), sent.last())
    }

    // @feature:tasks.due-date
    // @feature:tasks.this-evening
    @Test
    fun quickDaysSetTheStart() {
        show(emptyCard)
        compose.onNodeWithTag("pick-tomorrow").performClick()
        compose.onNodeWithTag("pick-evening").performClick()
        assertEquals(listOf(WhenEdit.Quick("2015-12-18", false), WhenEdit.Quick("2015-12-17", true)), sent)
        // The page stays: there's the time to add. No date is what it has.
        compose.onNodeWithTag("when-page").assertIsDisplayed()
        compose.onNodeWithTag("no-date").assertIsSelected()
        assertEquals(0, closed)
    }

    /** A swipe sideways over the days for the next month, back for the one before; its arrows are TalkBack's way too. */
    // @feature:tasks.date-picker-swipe
    @Test
    fun aSwipeOverTheDaysTurnsTheMonth() {
        show(sampleCard)
        compose.onNodeWithTag("when-calendar").performScrollTo()
        compose.onNodeWithText("December 2015").assertExists()
        compose.onNodeWithTag("when-calendar").performTouchInput { swipeLeft(right - 40f, left + 40f, 300) }
        compose.waitForIdle()
        compose.onNodeWithText("January 2016").assertExists()
        compose.onNodeWithTag("when-calendar").performTouchInput { swipeRight(left + 40f, right - 40f, 300) }
        compose.waitForIdle()
        compose.onNodeWithText("December 2015").assertExists()
        assertEquals(emptyList<WhenEdit>(), sent)
        compose.onNodeWithContentDescription("Next month").performClick()
        compose.waitForIdle()
        compose.onNodeWithText("January 2016").assertExists()
    }

    // @feature:tasks.due-date
    // @feature:tasks.clear-dates
    @Test
    fun noDateTakesTheStartAndTheTimePageSetsATime() {
        show(sampleCard)
        compose.onNodeWithTag("no-date").performScrollTo().performClick()
        assertEquals(WhenEdit.NoStart, sent.last())
        compose.onNodeWithTag("when-page").assertIsDisplayed()
        compose.onNodeWithTag("tile-time").performScrollTo().performClick()
        compose.onNodeWithTag("time-15:00").performClick()
        assertEquals(WhenEdit.Time(false, "15:00"), sent.last())
        // Picked: back on When.
        compose.waitForIdle()
        compose.onNodeWithTag("when-page").assertIsDisplayed()
        compose.onNodeWithTag("tile-time").performScrollTo().performClick()
        // There's none to take away: only back.
        val before = sent.size
        compose.onNodeWithTag("all-day").assertIsSelected().performClick()
        compose.waitForIdle()
        compose.onNodeWithTag("when-page").assertIsDisplayed()
        assertEquals(before, sent.size)
    }

    // @feature:tasks.clear-dates
    @Test
    fun aTimeSetIsTakenAway() {
        show(reminderCard, WhenPage.Time)
        compose.onNodeWithTag("all-day").performClick()
        assertEquals(WhenEdit.Time(false, null), sent.single())
        assertEquals(1, closed)
    }

    /** An undated task was dated today by a tap on a "none" already ticked. */
    // @feature:tasks.repeat
    @Test
    fun aTickedNoneOnlyGoesBack() {
        show(emptyCard, WhenPage.Repeat)
        compose.onNodeWithTag("repeat-none").performScrollTo().assertIsSelected().performClick()
        assertEquals(emptyList<WhenEdit>(), sent)
        assertEquals(1, closed)
    }

    /** The core marks the draft's day; without a start none is set. */
    // @feature:tasks.due-date
    @Test
    fun withoutAStartNoQuickDayIsMarked() {
        assertEquals(emptyList<QuickDay>(), WhenModel.parse(JSONObject(emptyCard)).quickDays.filter { it.on })
        assertEquals(listOf("today"), WhenModel.parse(JSONObject(sampleCard)).quickDays.filter { it.on }.map { it.kind })
    }

    // @feature:tasks.deadline
    @Test
    fun theDeadlinePageSetsAndRemovesTheDeadline() {
        show(sampleCard)
        compose.onNodeWithTag("tile-deadline").performScrollTo().performClick()
        compose.onNodeWithTag("deadline-page").assertIsDisplayed()
        compose.onNodeWithTag("deadline-friday").performClick()
        assertEquals(WhenEdit.Deadline("2015-12-25"), sent.last())
        // Picked: back on When.
        compose.waitForIdle()
        compose.onNodeWithTag("when-page").assertIsDisplayed()
        compose.onNodeWithTag("tile-deadline").performScrollTo().performClick()
        compose.onNodeWithTag("remove-deadline").performScrollTo().performClick()
        assertEquals(WhenEdit.Deadline(null), sent.last())
        compose.waitForIdle()
        compose.onNodeWithTag("when-page").assertIsDisplayed()
    }

    // @feature:tasks.due-date
    @Test
    fun theWhenChipOpensThePicker() {
        var opened = 0
        val facts = CardFacts(whenChip = WhenChip(start = DateFact("2015-12-16", null, 1, "tomorrow")))
        compose.setContent { EnsydoTheme { CardChips(facts, onWhen = { opened++ }) } }
        compose.onNodeWithTag("when-chip").performClick()
        assertEquals(1, opened)
    }

    private fun androidx.compose.ui.test.junit4.ComposeContentTestRule.onAllNodesWithTagCount(tag: String) =
        onAllNodes(androidx.compose.ui.test.hasTestTag(tag)).fetchSemanticsNodes().size

    /** What's picked and its arrow stand at the row's end, a short word like a long one. */
    // @feature:tasks.due-date
    @Test
    fun aRowsValueStandsAtItsEnd() {
        show(lastingCard)
        for (tile in listOf("tile-time", "tile-duration", "tile-deadline", "tile-repeat", "tile-reminder")) {
            compose.onNodeWithTag(tile).performScrollTo()
            val row = compose.onNodeWithTag(tile).getUnclippedBoundsInRoot()
            val value = compose.onNodeWithTag("$tile-value", useUnmergedTree = true).getUnclippedBoundsInRoot()
            // (The arrow, the space before it and the row's own padding: 18 + 14 + 16.)
            assertEquals(tile, 48f, (row.right - value.right).value, 1f)
        }
    }

    // @feature:tasks.duration
    @Test
    fun theDurationPageSetsHowLongItTakes() {
        show(lastingCard)
        compose.onNodeWithTag("tile-duration-value", useUnmergedTree = true).assertTextEquals("1 h 15 min")
        compose.onNodeWithTag("tile-duration").performScrollTo().performClick()
        // The one it has isn't among those offered: Custom says it, and what it comes to.
        compose.onNodeWithTag("duration-custom").assertIsSelected().assertTextContains("1 h 15 min").assertTextContains("10:00 AM – 11:15 AM")
        compose.onNodeWithTag("duration-60").assertTextEquals("1 h").assert(!isSelected()).performClick()
        compose.waitForIdle()
        compose.onNodeWithTag("when-page").assertIsDisplayed()
        compose.onNodeWithTag("tile-duration").performScrollTo().performClick()
        compose.onNodeWithTag("duration-none").performScrollTo().performClick()
        assertEquals(listOf(WhenEdit.Length(60), WhenEdit.Length(null)), sent)
    }

    // @feature:tasks.duration
    @Test
    fun aLengthIsTypedIntoTheCustomRow() {
        show(lastingCard)
        fun type(text: String) {
            compose.onNodeWithTag("tile-duration").performScrollTo().performClick()
            compose.onNodeWithTag("duration-custom").performScrollTo().performClick()
            compose.onNodeWithTag("duration-typed").assertIsFocused()
            if (text.isNotEmpty()) compose.onNodeWithTag("duration-typed").performTextInput(text)
        }
        type("1:40")
        compose.onNodeWithTag("duration-typed").performImeAction()
        compose.waitForIdle()
        assertEquals(listOf<WhenEdit>(WhenEdit.LengthTyped("1:40")), sent)
        compose.onNodeWithTag("when-page").assertIsDisplayed()
        // Left empty: nothing changes, and the page stays.
        type("")
        compose.onNodeWithTag("duration-typed").performImeAction()
        compose.waitForIdle()
        assertEquals(1, sent.size)
        compose.onNodeWithTag("page-back").performClick()
        compose.waitForIdle()
        // Left with the arrow: what's typed counts.
        type("2h")
        compose.onNodeWithTag("page-back").performClick()
        compose.waitForIdle()
        assertEquals(listOf<WhenEdit>(WhenEdit.LengthTyped("1:40"), WhenEdit.LengthTyped("2h")), sent)
        assertEquals(0, closed)
    }

    // @feature:tasks.duration
    @Test
    fun aLengthTappedReplacesOneHalfTyped() {
        show(lastingCard, WhenPage.Duration)
        compose.onNodeWithTag("duration-custom").performScrollTo().performClick()
        compose.onNodeWithTag("duration-typed").performTextInput("90")
        compose.onNodeWithTag("duration-60").performClick()
        compose.waitForIdle()
        assertEquals(listOf<WhenEdit>(WhenEdit.Length(60)), sent)
    }

    // @feature:tasks.duration
    @Test
    fun withoutATimeItTakesDays() {
        show(daysCard)
        compose.onNodeWithTag("tile-duration-value", useUnmergedTree = true).assertTextEquals("3 days")
        compose.onNodeWithTag("tile-duration").performScrollTo().performClick()
        compose.onNodeWithTag("duration-4320").assertIsSelected().assertTextContains("Thu, Dec 17 – Sat, Dec 19")
        assertEquals(0, compose.onAllNodesWithTag("duration-60").fetchSemanticsNodes().size)
    }

    /** Opened from a chip there's no menu above: no arrow, and a pick that ends the page closes the sheet. */
    // @feature:tasks.deadline
    @Test
    fun aPageOpenedByItselfHasNoArrowAndAPickClosesIt() {
        show(sampleCard, WhenPage.Deadline)
        compose.onNodeWithTag("page-back").assertDoesNotExist()
        compose.onNodeWithTag("deadline-friday").performClick()
        assertEquals(1, closed)
    }

    /** Every row of When opens its page, and its arrow leads back. */
    // @feature:tasks.due-date
    @Test
    fun everyPageOfWhenGoesBackToIt() {
        show(lastingCard)
        val pages = listOf("tile-time" to "time-page", "tile-duration" to "duration-page", "tile-deadline" to "deadline-page", "tile-repeat" to "repeat-page", "tile-reminder" to "reminders-page")
        for ((row, page) in pages) {
            compose.onNodeWithTag(row).performScrollTo().performClick()
            compose.waitForIdle()
            compose.onNodeWithTag(page).assertIsDisplayed()
            compose.onNodeWithTag("page-back").performClick()
            compose.waitForIdle()
            compose.onNodeWithTag("when-page").assertIsDisplayed()
        }
        assertEquals(emptyList<WhenEdit>(), sent)
        assertEquals(0, closed)
    }
}
