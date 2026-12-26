package com.ensydo.nativeapp.feedback

import androidx.compose.runtime.Immutable
import org.json.JSONObject

/**
 * "Something went wrong. Send a report?" after a crash (8hkzzCvi; the web's `asked-report.svelte.ts`
 * and `asked-report-queue.ts`): the crash card offers Send report, which shows what's in the report
 * first; nothing leaves the device unless the person presses Send, or turned on Always send crash
 * reports. Never in local mode (no server). The core builds the report from the crash
 * ([Crashes.crash]) and sends it (its `report` feature): only the error, never task details.
 */
enum class ReportPlan {
    /** Nothing: local mode, or Ask to send a report is off. */
    None,

    /** The card offers Send report. */
    Ask,

    /** Always send crash reports: sent without the question. */
    Send;

    companion object {
        /**
         * The web's `mayAsk` and `maySendUnasked` for a crash (told of once, so asked once). [move]: about the
         * older app's data (movein/MoveTrace.kt), which only ever goes after a yes.
         */
        fun of(local: Boolean, askReports: Boolean, alwaysReports: Boolean, move: Boolean = false): ReportPlan = when {
            local -> None
            move && alwaysReports -> Ask
            alwaysReports -> Send
            askReports -> Ask
            else -> None
        }
    }
}

/** Where the question about a report is. */
enum class ReportState { Asking, Sending, Sent, Failed }

/** The report the card and its sheet ask about (exactly what would be sent), and where that is. */
@Immutable
data class ReportAsk(val report: JSONObject, val state: ReportState = ReportState.Asking)

/** The core's event for [crash]'s report: built only, or built and sent ([send]). */
fun reportEvent(crash: JSONObject, now: Long, local: Boolean, version: String, send: Boolean): JSONObject =
    JSONObject()
        .put("feature", "report")
        .put("event", "report")
        .put("now", now)
        .put("local", local)
        .put("version", version)
        .put("crash", crash)
        .put("send", send)
