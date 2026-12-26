package com.ensydo.nativeapp.movein

import android.app.Application
import android.os.Looper
import androidx.test.core.app.ApplicationProvider
import com.ensydo.nativeapp.core.Http
import com.ensydo.nativeapp.core.MoveGate
import com.ensydo.nativeapp.feedback.ReportState
import com.ensydo.nativeapp.screens.RealCore
import java.io.File
import org.junit.After
import org.junit.Assert.assertEquals
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Assume.assumeTrue
import org.junit.Before
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner
import org.robolectric.Shadows.shadowOf

/** The first start after the update, as its page asks for it (s0w7UGSM). */
// @feature:app.move-in
@RunWith(RobolectricTestRunner::class)
class MoveInViewModelTest {
    private val app: Application = ApplicationProvider.getApplicationContext()

    @Before
    fun oldApp() {
        MoveGate.forget()
        MoveGate.successor = { true }
        File(app.dataDir, "app_webview").mkdirs()
    }

    @After
    fun forget() {
        MoveGate.forget()
        MoveGate.successor = { false }
    }

    private fun waitFor(what: String, met: () -> Boolean) {
        val end = System.nanoTime() + 20_000_000_000
        while (!met()) {
            check(System.nanoTime() < end) { "never saw $what" }
            shadowOf(Looper.getMainLooper()).idle()
            Thread.sleep(5)
        }
    }

    /** The work in the background moved it meanwhile: the app opens, and what stayed behind is still said. */
    @Test
    fun aCopyAskedForAfterItMovedSaysWhatStayedBehind() {
        MoveGate.settle(app, 3, "u1")
        val vm = MoveInViewModel(app)
        waitFor("the end") { vm.ended.value != null }
        assertEquals(Moved.Done(3), vm.ended.value)
        vm.saveCopy()
        waitFor("the copy's end") { vm.copying.value == Copying.Failed }
        assertEquals(Moved.Done(3), vm.ended.value)
    }

    /** What a server got, and its answer; null: nobody answers. */
    private class Answer(url: java.net.URL, private val status: Int?, private val got: MutableList<Pair<String, String>>) : java.net.HttpURLConnection(url) {
        private val out = java.io.ByteArrayOutputStream()
        private val heads = mutableMapOf<String, String>()
        override fun connect() = Unit
        override fun disconnect() = Unit
        override fun usingProxy() = false
        override fun setRequestProperty(key: String, value: String) { heads[key.lowercase()] = value }
        override fun getOutputStream() = if (status == null) throw java.io.IOException("offline") else out
        override fun getResponseCode(): Int {
            if (status == null) throw java.io.IOException("offline")
            got += url.toString() to out.toString() + heads.keys.filter { it in listOf("authorization", "cookie") }
            return status
        }
        override fun getInputStream() = java.io.ByteArrayInputStream(ByteArray(0))
        override fun getErrorStream() = java.io.ByteArrayInputStream(ByteArray(0))
        override fun getHeaderFields() = mapOf<String, List<String>>()
    }

    /** Only their tap sends it, without a session; offline it says so and goes at the next tap. */
    // @feature:feedback.crash-report
    @Test
    fun aReportGoesOnlyWhenTheySayAndSaysWhenItCouldnt() {
        assumeTrue(RealCore.available)
        MoveGate.settle(app, 3, "u1")
        MoveTrace.note(app, Moved.Done(3), "session", 10, "https://ensydo.example.org")
        val got = java.util.Collections.synchronizedList(mutableListOf<Pair<String, String>>())
        var status: Int? = null
        val opened = Http.open
        Http.open = { Answer(it, status, got) }
        try {
            val vm = MoveInViewModel(app)
            waitFor("the end") { vm.ended.value != null }
            vm.sendReport()
            assertNull(vm.report.value)
            vm.report()
            waitFor("the report") { vm.report.value != null }
            assertEquals("move partly", vm.report.value!!.report.getString("kind"))
            assertEquals("https://ensydo.example.org", vm.reportServer)
            assertEquals(ReportState.Asking, vm.report.value!!.state)
            assertEquals(0, got.size)

            vm.sendReport()
            waitFor("the failed send") { vm.report.value!!.state == ReportState.Failed }
            // Not sent isn't an answer: the app may ask later.
            val asked = { org.json.JSONObject(File(MoveGate.dir(app), "trace").readText()).getBoolean("asked") }
            vm.reportAnswered()
            assertEquals(false, asked())
            vm.report()
            waitFor("the report again") { vm.report.value != null }
            status = 204
            vm.sendReport()
            waitFor("the sent report") { vm.report.value!!.state == ReportState.Sent }
            val (url, body) = got.single()
            assertEquals("https://ensydo.example.org/api/problem-reports", url)
            // Exactly what was shown, and no session.
            assertEquals(vm.report.value!!.report.toString(), org.json.JSONObject(body.removeSuffix("[]")).getJSONArray("reports").getJSONObject(0).toString())
            assertTrue(body, body.endsWith("[]"))
            vm.reportAnswered()
            assertNull(vm.report.value)
            waitFor("the note") { asked() }
        } finally {
            Http.open = opened
        }
    }

    /** Cancelled while it reads: the page's ways on are back, and nothing of the copy stays. */
    @Test
    fun aCopyCanBeCancelledWhileItReads() {
        MoveGate.settle(app, 3, "u1")
        val vm = MoveInViewModel(app)
        waitFor("the end") { vm.ended.value != null }
        // Held here, it can't end by itself.
        check(Mover.one.tryLock())
        try {
            vm.saveCopy()
            assertEquals(Copying.Reading, vm.copying.value)
            vm.cancelCopy()
            waitFor("the cancelled copy's end") { vm.copying.value == null }
            assertNull(vm.copying.value)
        } finally {
            Mover.one.unlock()
        }
        vm.saveCopy()
        waitFor("the next one") { vm.copying.value == Copying.Failed }
    }
}
