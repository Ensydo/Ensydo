package com.ensydo.nativeapp.feedback

import com.ensydo.nativeapp.core.SyncNote
import com.ensydo.nativeapp.core.syncNote
import com.ensydo.nativeapp.ui.reportRows
import java.io.FileNotFoundException
import org.json.JSONArray
import org.json.JSONException
import org.json.JSONObject
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner

/** "Send a report?" after a crash: when it's asked or sent, the core's event, its end, and What's in it. */
@RunWith(RobolectricTestRunner::class)
class CrashReportTest {
    // @feature:feedback.crash-report
    @Test
    fun askedOnceSentWithAlwaysNeverInLocalMode() {
        assertEquals(ReportPlan.Ask, ReportPlan.of(local = false, askReports = true, alwaysReports = false))
        assertEquals(ReportPlan.Send, ReportPlan.of(local = false, askReports = true, alwaysReports = true))
        assertEquals(ReportPlan.Send, ReportPlan.of(local = false, askReports = false, alwaysReports = true))
        assertEquals(ReportPlan.None, ReportPlan.of(local = false, askReports = false, alwaysReports = false))
        assertEquals(ReportPlan.None, ReportPlan.of(local = true, askReports = true, alwaysReports = true))
    }

    /** The older app's data came only later (SLPcqq4V): asked about, never sent by itself. */
    // @feature:feedback.crash-report
    @Test
    fun aMoveIsOnlyEverAskedAbout() {
        assertEquals(ReportPlan.Ask, ReportPlan.of(local = false, askReports = true, alwaysReports = true, move = true))
        assertEquals(ReportPlan.Ask, ReportPlan.of(local = false, askReports = true, alwaysReports = false, move = true))
        assertEquals(ReportPlan.None, ReportPlan.of(local = false, askReports = false, alwaysReports = false, move = true))
        assertEquals(ReportPlan.None, ReportPlan.of(local = true, askReports = true, alwaysReports = true, move = true))
    }

    // @feature:feedback.crash-report
    @Test
    fun theCrashIsNotedAsItsReportStartsFrom() {
        val e = IndexOutOfBoundsException("Index 5 out of bounds for length 3")
        val d = Crashes.details(e, 1_000L)
        assertEquals("app", d.getString("place"))
        assertEquals("java.lang.IndexOutOfBoundsException", d.getString("name"))
        assertEquals("Index 5 out of bounds for length 3", d.getString("message"))
        assertEquals(false, d.getBoolean("cause"))
        assertEquals(1_000L, d.getLong("at"))
        val frames = d.getJSONArray("frames")
        assertTrue(frames.length() in 1..30)
        assertTrue(frames.getString(0).startsWith("at "))
    }

    // @feature:feedback.crash-report
    @Test
    fun contentInAMessageIsNeverKept() {
        val json = JSONException("Value Call Dr Weber about results at title of type java.lang.String cannot be converted to JSONObject")
        val unterminated = JSONException("Unterminated string at character 60 of [{\"title\":\"Call Dr Weber\",\"note\":\"results")
        val file = FileNotFoundException("/data/user/0/com.ensydo.nativeapp/files/Tax return 2025.pdf: open failed: ENOENT")
        val wrapped = RuntimeException(file)
        val wrappedSafe = NullPointerException("Value Call Dr Weber").apply { initCause(json) }
        for (e in listOf(json, unterminated, file, wrapped, wrappedSafe)) {
            val d = Crashes.details(e, 1_000L)
            assertEquals(e.javaClass.name, d.getString("name"))
            assertEquals("", d.getString("message"))
            for (word in listOf("Weber", "Tax return", "results")) assertFalse(d.toString().contains(word))
        }
        assertEquals(true, Crashes.details(wrapped, 1_000L).getBoolean("cause"))
    }

    // @feature:feedback.crash-report
    @Test
    fun theCoresEventAndItsEnd() {
        val crash = JSONObject().put("place", "native").put("at", 5L)
        val e = reportEvent(crash, 9L, local = false, version = "1.2.3", send = true)
        assertEquals("report", e.getString("feature"))
        assertEquals("report", e.getString("event"))
        assertEquals(9L, e.getLong("now"))
        assertEquals(false, e.getBoolean("local"))
        assertEquals("1.2.3", e.getString("version"))
        assertEquals("native", e.getJSONObject("crash").getString("place"))
        assertEquals(true, e.getBoolean("send"))

        val built = syncNote(JSONObject("""{"op":"done","call":{"call":"report","report":{"kind":"crash native"},"sent":null}}""")) as SyncNote.Report
        assertEquals("crash native", built.report!!.getString("kind"))
        assertNull(built.sent)
        val sent = syncNote(JSONObject("""{"op":"done","call":{"call":"report","report":{},"sent":true}}""")) as SyncNote.Report
        assertEquals(true, sent.sent)
        val failed = syncNote(JSONObject("""{"op":"done","call":{"call":"report","report":{},"sent":false}}""")) as SyncNote.Report
        assertEquals(false, failed.sent)
    }

    // @feature:feedback.crash-report
    @Test
    fun whatsInItIsTheReportRowByRow() {
        val report = JSONObject()
            .put("kind", "crash app x")
            .put("source", "crash")
            .put("where", "app java.lang.illegalstateexception")
            .put("message", "")
            .put("stack", JSONArray().put("at a.B.c(B.kt:1)").put("at d.E.f(E.kt:2)"))
            .put("version", "1.2.3")
            .put("platform", "android")
            .put("screen", "/other")
            .put("at", 0L)
            .put("uptime", 61_400L)
        assertEquals(
            listOf(
                "message" to "-",
                "where" to "crash · app java.lang.illegalstateexception",
                "screen" to "/other",
                "version" to "1.2.3 · android",
                "at" to "1970-01-01T00:00:00.000Z",
                "uptime" to "61 s",
                "stack" to "at a.B.c(B.kt:1)\nat d.E.f(E.kt:2)",
            ),
            reportRows(report),
        )
    }
}
