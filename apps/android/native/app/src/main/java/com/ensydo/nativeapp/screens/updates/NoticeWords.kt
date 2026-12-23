package com.ensydo.nativeapp.screens.updates

import android.content.res.Resources
import com.ensydo.nativeapp.CardAssignee
import com.ensydo.nativeapp.R
import com.ensydo.nativeapp.ui.account.DeviceName

/**
 * How a notice reads, on the card and in a notification (the web's `activity.ts` `describe`,
 * `summarize`, `awaySummary`, AxHUfgYP): the title is who did what, short and fixed; what it's
 * about (the task in quotes, then a comment's line) is the body. The core says which; this words it.
 */
object NoticeWords {
    fun who(r: Resources, by: CardAssignee?): String = by?.name?.ifEmpty { null } ?: r.getString(R.string.activity_someone)

    private fun quoted(r: Resources, subject: String) =
        r.getString(R.string.activity_quoted, subject.ifEmpty { r.getString(R.string.untitled) })

    /** "Ana commented". */
    fun title(r: Resources, n: Notice): String {
        val who = who(r, n.by)
        return when (n.kind) {
            "assigned" -> r.getString(R.string.activity_assigned, who)
            "completed" -> r.getString(if (n.cancelled) R.string.activity_wontdo else R.string.activity_completed, who)
            "added" -> r.getString(R.string.activity_added, who)
            else -> r.getString(R.string.activity_comment, who)
        }
    }

    /** "“Buy stamps”", "“Buy stamps”: see you there". */
    fun body(r: Resources, n: Notice): String {
        val subject = quoted(r, n.subject)
        return n.line?.let { "$subject: $it" } ?: subject
    }

    /** Several at once: "Ana completed 3 tasks", or "4 updates in shared lists". */
    fun summaryTitle(r: Resources, s: NoticeSummary, events: List<Notice>): String {
        if (!s.same) return r.getString(R.string.activity_many, s.count)
        val who = who(r, s.by)
        return when (events.firstOrNull()?.kind) {
            "assigned" -> r.getString(R.string.activity_assigned_many, who, s.count)
            "added" -> r.getString(R.string.activity_added_many, who, s.count)
            else -> r.getString(R.string.activity_completed_many, who, s.count)
        }
    }

    /** The tasks, or each one's headline. */
    fun summaryBody(r: Resources, s: NoticeSummary, events: List<Notice>): String =
        if (s.same) events.joinToString(", ") { quoted(r, it.subject) } else events.joinToString(" · ") { title(r, it) }

    /** What a catch-up brought late: "12 updates while you were away", the latest few headlines. */
    fun awayTitle(r: Resources, count: Int): String =
        if (count == 1) r.getString(R.string.activity_away_one) else r.getString(R.string.activity_away, count)

    fun awayBody(r: Resources, late: List<Notice>): String = late.takeLast(3).reversed().joinToString(" · ") { title(r, it) }

    /** The own card's device: "Your phone", "Chrome on Windows", "Your other device". */
    fun device(r: Resources, d: DeviceName): String {
        val browser = { b: String? -> b ?: r.getString(R.string.device_browser) }
        return when (d) {
            DeviceName.Unknown -> r.getString(R.string.own_device_other)
            DeviceName.App -> r.getString(R.string.own_device_phone)
            DeviceName.Cli -> r.getString(R.string.device_cli)
            is DeviceName.Extension -> r.getString(R.string.device_extension, browser(d.browser))
            is DeviceName.Browser -> d.os?.let { r.getString(R.string.device_on, browser(d.browser), it) } ?: browser(d.browser)
        }
    }

    /** The own card's title: the device, and how many tasks above one. */
    fun ownTitle(r: Resources, card: OwnCard): String {
        val device = device(r, card.device)
        return if (card.count == 1) device else r.getString(R.string.own_title_many, device, card.count)
    }
}
