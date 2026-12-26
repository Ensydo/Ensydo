package com.ensydo.nativeapp.store

import android.app.Application
import android.content.Context
import androidx.test.core.app.ApplicationProvider
import com.ensydo.nativeapp.core.ScreenSource
import com.ensydo.nativeapp.feedback.FeedbackMessage
import com.ensydo.nativeapp.feedback.FeedbackThread
import com.ensydo.nativeapp.feedback.FeedbackThreads
import kotlinx.coroutines.runBlocking
import kotlinx.coroutines.test.runTest
import org.json.JSONObject
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner

private const val DAY = 24 * 60 * 60 * 1000L

/** When Play is asked for its review card (the web's review-prompt.test.ts). */
@RunWith(RobolectricTestRunner::class)
class ReviewPromptTest {
    private val app: Application = ApplicationProvider.getApplicationContext()
    private val now = 1_790_000_000_000L
    private val good = ReviewFacts(
        fromPlay = true, installedAt = now - 14 * DAY, usedDays = 7, ticked = 15,
        problemAt = null, feedbackWaiting = false, askedAt = null, online = true, now = now,
    )

    @Test
    fun everyRuleHasToHold() {
        assertTrue(ReviewPrompt.mayAsk(good))
        assertTrue(ReviewPrompt.mayAsk(good.copy(problemAt = now - 3 * DAY, askedAt = now - 120 * DAY)))
        val against = mapOf(
            "not from Play" to good.copy(fromPlay = false),
            "installed just now" to good.copy(installedAt = now - 14 * DAY + 1),
            "installed at an unknown time" to good.copy(installedAt = 0),
            "few days" to good.copy(usedDays = 6),
            "few ticks" to good.copy(ticked = 14),
            "a problem" to good.copy(problemAt = now - 3 * DAY + 1),
            "feedback" to good.copy(feedbackWaiting = true),
            "asked" to good.copy(askedAt = now - 120 * DAY + 1),
            "offline" to good.copy(online = false),
        )
        for ((why, facts) in against) assertFalse(why, ReviewPrompt.mayAsk(facts))
    }

    @Test
    fun aThreadWaitsWhenTheLastWordIsThePersons() {
        fun waits(status: String, vararg team: Boolean) = ReviewPrompt.waits(
            FeedbackThreads(listOf(FeedbackThread("t", status, null, "", team.map { FeedbackMessage("m", it, "", "") }))),
        )
        assertTrue(waits("sent", false))
        assertTrue(waits("replied", false, true, false))
        assertFalse(waits("replied", false, true))
        assertFalse(waits("fixed", false))
        assertFalse(waits("failed", false))
        assertFalse(ReviewPrompt.waits(FeedbackThreads()))
    }

    /** A core that says of task "a" that its list is all done; [open]: the screens shown now. */
    private class Core : ScreenSource {
        val open = mutableListOf<String>()
        override fun watch(key: String, onChange: () -> Unit): AutoCloseable {
            open += key
            onChange()
            return AutoCloseable { open -= key }
        }
        override fun read(key: String): String? = JSONObject(key).let { """{"screen":"allDone","done":${it.getString("screen") == "allDone" && it.getString("task") == "a"}}""" }
        override fun send(event: () -> JSONObject) = error("only looks")
    }

    @Test
    fun theCoreSaysWhetherTheTickedTasksListIsAllDone() = runBlocking {
        val core = Core()
        assertTrue(ReviewPrompt.allDoneAround(core, "a"))
        assertFalse(ReviewPrompt.allDoneAround(core, "b"))
        assertEquals("nothing stays open", emptyList<String>(), core.open)
    }

    @Test
    fun itCountsDaysAndTicksAndAsksOnce() = runTest {
        val prefs = app.getSharedPreferences("review-test", Context.MODE_PRIVATE)
        var time = now
        var looked = 0
        val prompt = ReviewPrompt({ prefs }, { true to now - 30 * DAY }, { looked++; true }, { false }, { true }, { time })
        // Six days with two ticks each, then a seventh with two: the fifteenth tick is one short.
        repeat(7) {
            prompt.used()
            assertFalse(prompt.ticked("a"))
            assertFalse(prompt.ticked("b"))
            time += DAY
        }
        time -= DAY
        assertEquals(0, looked)
        assertEquals(7, prefs.getInt("days", 0))
        assertTrue(prompt.ticked("c"))
        assertEquals(1, looked)
        prompt.asked()
        assertFalse(prompt.ticked("d"))
        // Months later again, but not right after something went wrong.
        time += 121 * DAY
        prompt.problem()
        assertFalse(prompt.ticked("e"))
        time += 3 * DAY
        assertTrue(prompt.ticked("f"))
    }
}
