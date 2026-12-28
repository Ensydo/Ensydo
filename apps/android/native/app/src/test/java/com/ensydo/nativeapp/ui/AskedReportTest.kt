package com.ensydo.nativeapp.ui

import androidx.compose.runtime.CompositionLocalProvider
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.setValue
import androidx.compose.ui.test.assertIsNotEnabled
import androidx.compose.ui.test.hasTestTag
import androidx.compose.ui.test.onNodeWithTag
import androidx.compose.ui.test.onNodeWithText
import androidx.compose.ui.test.performClick
import androidx.compose.ui.test.performScrollTo
import com.ensydo.nativeapp.feedback.ReportAsk
import com.ensydo.nativeapp.feedback.ReportState
import com.ensydo.nativeapp.notes.NotesComposeTest
import com.ensydo.nativeapp.notes.inSight
import org.json.JSONArray
import org.json.JSONObject
import org.junit.Assert.assertEquals
import org.junit.Test

/** "Send a report?" after a crash: the card offers it, the sheet shows what's in it, and its answers. */
class AskedReportTest : NotesComposeTest() {
    private var ask by mutableStateOf(ReportAsk(report()))
    private var sends = 0
    private var closes = 0
    private var nevers = 0

    private fun show() = rule.setContent {
        EnsydoTheme {
            CompositionLocalProvider(LocalMotion provides Motion(reduced = true)) {
                SheetSurface { AskedReportBody(ask, "app.example.org", { sends++ }, { closes++ }, { nevers++ }) }
            }
        }
    }

    private fun tap(tag: String) = rule.onNode(hasTestTag(tag) and inSight).performClick()

    /** A sheet's control: scrolled into sight first (What's in it, opened, pushes the buttons down). */
    private fun tapInSheet(tag: String) {
        rule.onNodeWithTag(tag).performScrollTo()
        tap(tag)
    }

    // @feature:feedback.crash-report
    @Test
    fun theCardOffersSendReport() {
        var reports = 0
        rule.setContent {
            EnsydoTheme { CrashCard(onClose = {}, onReport = { reports++ }) }
        }
        tap("crash-report")
        assertEquals(1, reports)
    }

    // @feature:feedback.crash-report
    @Test
    fun whatsInItThenSend() {
        show()
        rule.onNodeWithText("Only this error goes to app.example.org", substring = true).assertExists()
        rule.onNodeWithTag("asked-report-rows").assertDoesNotExist()
        tapInSheet("asked-report-see")
        rule.onNodeWithText("Can't open again").assertExists()
        rule.onNodeWithText("2026.12.3 · android").assertExists()
        tap("asked-report-send")
        assertEquals(1, sends)
        ask = ask.copy(state = ReportState.Sending)
        rule.onNode(hasTestTag("asked-report-send") and inSight).assertIsNotEnabled()
        // Not sent: it says why, and Send is there again.
        ask = ask.copy(state = ReportState.Failed)
        rule.onNodeWithTag("asked-report-problem").assertExists()
        tap("asked-report-send")
        assertEquals(2, sends)
    }

    // @feature:feedback.crash-report
    @Test
    fun sentThanksThenCloses() {
        ask = ask.copy(state = ReportState.Sent)
        rule.mainClock.autoAdvance = false
        show()
        rule.onNodeWithText("Report sent. Thank you!").assertExists()
        rule.mainClock.advanceTimeBy(2000)
        assertEquals(1, closes)
    }

    // @feature:feedback.crash-report
    @Test
    fun notNowAndDontAskAgain() {
        show()
        tap("asked-report-not-now")
        assertEquals(1, closes)
        tap("asked-report-never")
        assertEquals(1, nevers)
    }

    /** Answered, the report is gone while the sheet still rides down: it keeps what it showed (HSqwpl8L). */
    // @feature:feedback.crash-report
    @Test
    fun keepsItsWordsOnTheWayDown() {
        var report by mutableStateOf<ReportAsk?>(ask)
        rule.setContent {
            EnsydoTheme { AskedReportSheet(report != null, report, "app.example.org", {}, { report = null }, null) }
        }
        rule.waitForIdle()
        rule.mainClock.autoAdvance = false
        report = null
        rule.mainClock.advanceTimeBy(64)
        rule.onNodeWithTag("asked-report-send").assertExists()
        rule.mainClock.autoAdvance = true
        rule.waitForIdle()
        rule.onNodeWithTag("asked-report-send").assertDoesNotExist()
    }

    /** On the move's own page (SLPcqq4V) there's no setting to turn off. */
    // @feature:feedback.crash-report
    @Test
    fun withoutASettingNothingIsOfferedToTurnOff() {
        rule.setContent {
            EnsydoTheme {
                CompositionLocalProvider(LocalMotion provides Motion(reduced = true)) {
                    SheetSurface { AskedReportBody(ask, "app.example.org", { sends++ }, { closes++ }, null, open = true) }
                }
            }
        }
        rule.onNodeWithTag("asked-report-never").assertDoesNotExist()
        rule.onNodeWithText("Always send", substring = true).assertDoesNotExist()
        rule.onNodeWithTag("asked-report-not-now").assertExists()
        rule.onNodeWithTag("asked-report-send").assertExists()
    }

    private fun report() = JSONObject()
        .put("kind", "crash app java.lang.illegalstateexception")
        .put("source", "crash")
        .put("where", "app java.lang.illegalstateexception")
        .put("message", "Can't open again")
        .put("stack", JSONArray().put("at com.ensydo.nativeapp.ui.TaskCard(TaskCard.kt:120)"))
        .put("version", "2026.12.3")
        .put("platform", "android")
        .put("screen", "/other")
        .put("at", 1_766_000_000_000L)
        .put("uptime", 42_000L)
}
