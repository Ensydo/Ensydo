package com.ensydo.nativeapp.ui

import androidx.compose.foundation.background
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.runtime.CompositionLocalProvider
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.unit.dp
import com.ensydo.nativeapp.feedback.ReportAsk
import com.github.takahirom.roborazzi.captureRoboImage
import org.json.JSONArray
import org.json.JSONObject
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner
import org.robolectric.annotation.Config
import org.robolectric.annotation.GraphicsMode

/** The crash card offering Send report, and "Send a report?" with What's in it open, on a 412 dp phone. */
@RunWith(RobolectricTestRunner::class)
@GraphicsMode(GraphicsMode.Mode.NATIVE)
class AskedReportScreenshotTest {
    private val ask = ReportAsk(
        JSONObject()
            .put("source", "crash")
            .put("where", "app java.lang.illegalstateexception")
            .put("message", "java.lang.IllegalStateException: Can't open again")
            .put("stack", JSONArray().put("at com.ensydo.nativeapp.ui.TaskCard(TaskCard.kt:120)").put("at android.view.View.performClick(View.java:7659)"))
            .put("version", "2026.12.3")
            .put("platform", "android")
            .put("screen", "/other")
            .put("at", 1_766_000_000_000L)
            .put("uptime", 42_000L),
    )

    // @feature:feedback.crash-report
    @Test
    @Config(qualifiers = "w412dp-h400dp-xxhdpi")
    fun crashCardReport() = captureRoboImage("screenshots/crash-card-report.png") {
        EnsydoTheme {
            CompositionLocalProvider(LocalMotion provides Motion(reduced = true)) {
                Box(Modifier.fillMaxSize().background(LocalColors.current.background)) {
                    CrashCard(onClose = {}, onReport = {}, modifier = Modifier.padding(start = 10.dp, end = 10.dp, top = 32.dp))
                }
            }
        }
    }

    // @feature:feedback.crash-report
    @Test
    @Config(qualifiers = "w412dp-h915dp-xxhdpi")
    fun askedReportSheet() = captureRoboImage("screenshots/asked-report-sheet.png") {
        EnsydoTheme {
            CompositionLocalProvider(LocalMotion provides Motion(reduced = true)) {
                val c = LocalColors.current
                Box(Modifier.fillMaxSize().background(c.background), contentAlignment = Alignment.BottomCenter) {
                    Column(Modifier.fillMaxWidth().background(c.popover, RoundedCornerShape(topStart = 28.dp, topEnd = 28.dp)).padding(top = 16.dp, bottom = 24.dp)) {
                        AskedReportBody(ask, "app.ensydo.com", {}, {}, {}, open = true)
                    }
                }
            }
        }
    }
}
