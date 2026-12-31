package com.ensydo.nativeapp.ui.dates

import androidx.compose.runtime.Immutable
import com.ensydo.nativeapp.DateFact
import org.json.JSONArray
import org.json.JSONObject

/** A date and its time (`HH:MM`, null for all day), as the core stores a start or deadline. */
@Immutable
data class Due(val date: String, val time: String?)

/**
 * A day the When picker offers as a tile (the core's `QuickDay`): [kind] is `today`, `evening`,
 * `tomorrow`, `nextWeek` (a start) or `friday` (a deadline); [on] it's what the task has; [note]
 * what a deadline's tile says under it (`weekday` or `dayMonth`).
 */
@Immutable
data class QuickDay(val kind: String, val date: String, val on: Boolean, val note: String?)

/**
 * The task card's When chip and picker (`DueEditor.svelte`): the core's task card
 * (`crates/ensydo-core/src/screens/task.rs`, `row`, `when` and `picker`), facts only. The sheet
 * words and draws them; a tap is a [WhenEdit].
 */
@Immutable
data class WhenModel(
    /** The task's start and deadline as its row says them; null when unset. */
    val start: DateFact?,
    val deadline: DateFact?,
    val someday: Boolean,
    val repeats: Boolean,
    val reminds: Boolean,
    /** The chip's colour: `late`, `now` or null. */
    val tone: String?,
    /** The start the picker works from: the task's, or today's as a draft ([draft]). */
    val pickerStart: Due?,
    val draft: Boolean,
    val deadlineDue: Due?,
    val quick: List<QuickDay>,
    val deadlineQuick: List<QuickDay>,
    /** Days left to the deadline in its last week, else null. */
    val countdown: Int?,
    /** The weekdays in the order the user's week runs (0 Sunday … 6 Saturday). */
    val week: List<Int> = listOf(1, 2, 3, 4, 5, 6, 0),
    /** The repeat page's facts, null without a repeat. */
    val repeat: RepeatFacts? = null,
    /** The next dates the rule falls on (`YYYY-MM-DD`), for its `dates` line. */
    val next: List<String> = emptyList(),
    /** The reminders before the start and the deadline, earliest first, and those to add. */
    val reminders: Reminders = Reminders(),
    val deadlineReminders: Reminders = Reminders(),
    /** How long it takes, and the lengths to pick. */
    val length: Length = Length(),
    /** The task's title, for "Make it a routine"; null without one, for several tasks and for a note. */
    val title: String? = null,
    /** How often its reminders ask until it's done. */
    val ask: AskUntilDone = AskUntilDone(),
) {
    /** Today, `YYYY-MM-DD` (the core's Today tile's day); null without one. */
    val today: String? get() = quick.firstOrNull { it.kind == "today" }?.date

    /** The quick days as they're marked: none without a start (the core's is only what a time would go with). */
    val quickDays: List<QuickDay> get() = if (start != null) quick else quick.map { it.copy(on = false) }

    companion object {
        /** The core's task card. Call it off the main thread. */
        fun parse(card: JSONObject): WhenModel {
            val row = card.getJSONObject("row")
            val picker = card.optJSONObject("picker") ?: JSONObject()
            val deadline = row.optJSONObject("deadline")
            return WhenModel(
                start = row.optJSONObject("start")?.let(::fact),
                deadline = deadline?.let(::fact),
                someday = row.optBoolean("someday"),
                repeats = row.optBoolean("repeats"),
                reminds = row.optBoolean("reminds"),
                tone = card.optJSONObject("when")?.text("tone"),
                pickerStart = picker.optJSONObject("start")?.let { Due(it.getString("date"), it.text("time")) },
                draft = picker.optBoolean("draft"),
                deadlineDue = deadline?.let { Due(it.getString("date"), it.text("time")) },
                quick = days(picker.optJSONArray("quick")),
                deadlineQuick = days(picker.optJSONArray("deadlineQuick")),
                countdown = if (picker.isNull("countdown")) null else picker.optInt("countdown"),
                week = ints(picker.optJSONArray("week")).ifEmpty { listOf(1, 2, 3, 4, 5, 6, 0) },
                repeat = picker.optJSONObject("repeat")?.let(::repeatFacts),
                next = card.optJSONArray("next")?.let { a -> List(a.length()) { a.getString(it) } } ?: emptyList(),
                reminders = reminders(card.optJSONArray("reminders"), card.optJSONObject("reminderChoices")),
                deadlineReminders = reminders(card.optJSONArray("deadlineReminders"), card.optJSONObject("deadlineReminderChoices")),
                length = picker.optJSONObject("length")?.let(::length) ?: Length(),
                title = row.text("title")?.takeIf { it.isNotBlank() && row.text("kind") != "note" },
                ask = ask(card),
            )
        }

        private fun ask(card: JSONObject): AskUntilDone {
            val choices = card.optJSONArray("askChoices")
            return AskUntilDone(
                every = if (card.isNull("askEvery")) null else card.optInt("askEvery"),
                choices = if (choices == null) emptyList() else List(choices.length()) { i ->
                    choices.getJSONObject(i).let { AskChoice(it.getInt("every"), it.getInt("endsAfter")) }
                },
            )
        }

        private fun length(l: JSONObject): Length {
            fun word(w: JSONObject) = LengthWord(w.optInt("days"), w.optInt("hours"), w.optInt("minutes"))
            val choices = l.optJSONArray("choices")
            return Length(
                choices = if (choices == null) emptyList() else List(choices.length()) { i ->
                    choices.getJSONObject(i).let { LengthChoice(it.getLong("minutes"), word(it.getJSONObject("word")), it.optBoolean("on")) }
                },
                picked = l.optJSONObject("picked")?.let(::word),
                other = l.optBoolean("other"),
                from = l.optJSONObject("from")?.let(::fact),
                ends = l.text("ends"),
                lastDay = l.optJSONObject("lastDay")?.let(::fact),
            )
        }

        private fun reminders(set: JSONArray?, choices: JSONObject?): Reminders {
            val chips = choices?.optJSONArray("chips")
            val words = choices?.optJSONArray("words")
            val on = choices?.optJSONArray("on")
            return Reminders(
                set = if (set == null) emptyList() else List(set.length()) { i ->
                    set.getJSONObject(i).let { r ->
                        SetReminder(Math.round(r.getDouble("minutes")), r.optJSONObject("fires")?.let(::fact), word(r.getJSONObject("word")))
                    }
                },
                chips = if (chips == null || words == null) emptyList() else List(minOf(chips.length(), words.length())) { i ->
                    ReminderChip(chips.getLong(i), word(words.getJSONObject(i)), on?.optBoolean(i) ?: false)
                },
                tonight = choices?.optBoolean("tonight") ?: false,
                full = choices?.optBoolean("full") ?: false,
                due = choices?.optJSONObject("due")?.let(::fact),
            )
        }

        internal fun word(w: JSONObject) = ReminderWord(w.getString("kind"), w.optInt("amount"), w.optString("unit", "minute"), w.text("time"))

        internal fun fact(d: JSONObject) = DateFact(d.getString("date"), d.text("time"), d.optInt("days"), d.text("word") ?: "date")

        private fun days(a: JSONArray?): List<QuickDay> = if (a == null) emptyList() else List(a.length()) { i ->
            a.getJSONObject(i).let { QuickDay(it.getString("kind"), it.getString("date"), it.optBoolean("on"), it.text("note")) }
        }

        private fun ints(a: JSONArray?): List<Int> = if (a == null) emptyList() else List(a.length()) { a.getInt(it) }

        internal fun repeatFacts(r: JSONObject) = RepeatFacts(
            unit = r.getString("unit"),
            freq = r.getString("freq"),
            interval = r.optInt("interval", 1),
            workdays = r.optBoolean("workdays"),
            days = ints(r.optJSONArray("days")),
            monthDay = r.optInt("monthDay", 1),
            last = r.optBoolean("last"),
            fromDone = r.optBoolean("fromDone"),
            end = r.optString("end", "never"),
            until = r.text("until"),
            untilDay = r.optJSONObject("untilDay")?.let(::fact),
            ownDays = ints(r.optJSONArray("ownDays")),
            left = if (r.isNull("left")) null else r.optInt("left"),
            paused = r.optBoolean("paused"),
            nextLine = r.optString("nextLine", "dates"),
            routine = r.optBoolean("routine"),
        )

        private fun JSONObject.text(key: String): String? = if (isNull(key)) null else optString(key).ifEmpty { null }
    }
}

/** How a length is said (the core's `LengthWord`): whole [days] from two on, else [hours] and [minutes]. */
@Immutable
data class LengthWord(val days: Int, val hours: Int, val minutes: Int)

/** A length to pick, in [minutes] (null: None, without a [word]); [on] it's the task's. */
@Immutable
data class LengthChoice(val minutes: Long?, val word: LengthWord?, val on: Boolean)

/**
 * The Time page's Duration (the core's `screens::length`): the lengths offered, the one [picked]
 * (null: None), whether that's an [other] one than those (the Custom tile's), the start it counts
 * [from], and when it [ends] or its [lastDay].
 */
@Immutable
data class Length(
    val choices: List<LengthChoice> = emptyList(),
    val picked: LengthWord? = null,
    val other: Boolean = false,
    val from: DateFact? = null,
    val ends: String? = null,
    val lastDay: DateFact? = null,
)

/**
 * What a date typed into the When picker reads as (the core's `when_text` `WhenReading`,
 * `DueEditor.svelte`'s `readingLabel`): facts the line under the field words.
 */
@Immutable
data class WhenReading(
    val someday: Boolean,
    val start: DateFact?,
    /** This Evening, in the start's place. */
    val evening: Boolean,
    val repeat: RepeatFacts?,
    val deadline: DateFact?,
    /** Days left to the deadline in its last week, else null. */
    val left: Int?,
) {
    companion object {
        /** The core's reading; null for its `null` (not all date). Call it off the main thread. */
        fun parse(json: String): WhenReading? {
            if (json.trim() == "null") return null
            val r = JSONObject(json)
            return WhenReading(
                someday = r.optBoolean("someday"),
                start = r.optJSONObject("start")?.let(WhenModel::fact),
                evening = r.optBoolean("evening"),
                repeat = r.optJSONObject("repeat")?.let(WhenModel::repeatFacts),
                deadline = r.optJSONObject("deadline")?.let(WhenModel::fact),
                left = if (r.isNull("left")) null else r.optInt("left"),
            )
        }
    }
}

/**
 * How a reminder is said (the core's `ReminderWord`, `reminderLabel`/`reminderChipLabel`): [kind] is
 * `onTime`, `before`, `after` (from a time), `sameDay`, `daysBefore`, `daysAfter` (all day, at
 * [time]) or `at` (tonight's hours); [amount] [unit]s (`minute`, `hour`, `day`, `week`).
 */
@Immutable
data class ReminderWord(val kind: String, val amount: Int, val unit: String, val time: String?)

/** A reminder that's set: its offset ([minutes]), when it fires, and how it's said. */
@Immutable
data class SetReminder(val minutes: Long, val fires: DateFact?, val word: ReminderWord)

/** A common reminder to add with a tap; [on] it's set, and a tap takes it away. */
@Immutable
data class ReminderChip(val minutes: Long, val word: ReminderWord, val on: Boolean)

/**
 * The reminders before one date (the core's card `reminders` and `reminderChoices`): what's set,
 * the chips, [tonight] (a This Evening task's hours), [full] (no more may be added) and [due],
 * the date they're before.
 */
@Immutable
data class Reminders(
    val set: List<SetReminder> = emptyList(),
    val chips: List<ReminderChip> = emptyList(),
    val tonight: Boolean = false,
    val full: Boolean = false,
    val due: DateFact? = null,
)

/**
 * "Ask until it's done" (the core's card `askEvery` and `askChoices`): the reminders come back
 * [every] so many minutes until the task is done or put off; null: they come once.
 */
@Immutable
data class AskUntilDone(val every: Int? = null, val choices: List<AskChoice> = emptyList()) {
    /** What the switch turns on: the first, the most often. */
    val usual: Int? get() = choices.firstOrNull()?.every

    /** For how many minutes it goes on at most, as it's set (or would be). */
    val endsAfter: Int? get() = choices.firstOrNull { it.every == (every ?: usual) }?.endsAfter
}

/** How often a reminder can ask: [every] so many minutes, for [endsAfter] minutes at most. */
@Immutable
data class AskChoice(val every: Int, val endsAfter: Int)

/**
 * Where the "Other…" reminder's wheel stands (the core's `reminder_other::Wheel`): an all-day
 * date's [day]s before it at [hour]:[minute]; a timed date's [amount] of [unit] (minutes) before it.
 */
@Immutable
data class OtherWheel(val day: Int = 0, val hour: Int = 9, val minute: Int = 0, val amount: Int = 15, val unit: Int = 1) {
    fun json(): JSONObject = JSONObject().put("day", day).put("hour", hour).put("minute", minute).put("amount", amount).put("unit", unit)
}

/**
 * The "Other…" wheel as the core works it out (`reminder_other`): [timed] (amount and unit) or not
 * (day, hour, minute), the columns' values ([days], [units], the amount up to [most]), the offset
 * it stands for ([minutes]), how that's said, when it fires and whether it may be added.
 */
@Immutable
data class OtherReminder(
    val timed: Boolean,
    val days: List<Int>,
    val units: List<Int>,
    val most: Int,
    val amount: Int,
    val minutes: Long,
    val word: ReminderWord,
    val fires: DateFact?,
    val canAdd: Boolean,
) {
    companion object {
        /** The core's answer. Call it off the main thread. */
        fun parse(json: String): OtherReminder {
            val r = JSONObject(json)
            fun ints(k: String) = r.optJSONArray(k)?.let { a -> List(a.length()) { a.getInt(it) } }.orEmpty()
            return OtherReminder(
                timed = r.optBoolean("timed"),
                days = ints("days"),
                units = ints("units"),
                most = r.optInt("most", 60),
                amount = r.optInt("amount", 1),
                minutes = r.getLong("minutes"),
                word = WhenModel.word(r.getJSONObject("word")),
                fires = r.optJSONObject("fires")?.let(WhenModel::fact),
                canAdd = r.optBoolean("canAdd"),
            )
        }
    }
}

/**
 * A repeat rule as the repeat page shows it (the core's `RepeatFacts`, `repeat-summary.ts`): facts
 * only, worded by the page.
 */
@Immutable
data class RepeatFacts(
    /** `day`, `week`, `month` or `year` (Mon–Fri weekly is `day`). */
    val unit: String,
    /** `daily`, `weekly`, `monthly` or `yearly`. */
    val freq: String,
    val interval: Int,
    /** Every weekday, Monday to Friday. */
    val workdays: Boolean,
    /** A weekly rule's weekdays (0 Sunday … 6 Saturday), Monday first. */
    val days: List<Int>,
    /** The day of the month a monthly rule keeps to. */
    val monthDay: Int,
    /** On the month's last day. */
    val last: Boolean,
    val fromDone: Boolean,
    /** `never`, `date` or `count`. */
    val end: String,
    val until: String?,
    /** The end date as the tile says it. */
    val untilDay: DateFact?,
    /** A weekly rule's own weekdays as stored (the tile's "on …"); empty on the start's day. */
    val ownDays: List<Int>,
    val left: Int?,
    val paused: Boolean,
    /** The summary's second line: `dates`, `none`, `workdayAfterDone`, `daysAfterDone` or `afterDone`. */
    val nextLine: String,
    /** A routine can have this rhythm (the core says so): "Make it a routine" is offered. */
    val routine: Boolean = false,
) {
    /** Nothing but a unit: every day, workday, week, month or year, from the start, for good. */
    val plain: Boolean get() = interval == 1 && end == "never" && !fromDone && !paused && !last && ownDays.isEmpty()
}

/**
 * A change on the repeat page (the core's `RepeatEdit`, `RepeatPanel.svelte`), to the rule as
 * stored; the core works out the rule.
 */
sealed interface RepeatChange {
    fun into(o: JSONObject)

    /** A unit picked (`none` takes the repeat away). */
    data class Unit(val unit: String) : RepeatChange {
        override fun into(o: JSONObject) { o.put("edit", "unit").put("unit", unit) }
    }

    /** Every [unit] (or, with [workdays], every weekday) and nothing more: what the rule had besides goes. `none` takes it away. */
    data class Plain(val unit: String, val workdays: Boolean) : RepeatChange {
        override fun into(o: JSONObject) { o.put("edit", "plain").put("unit", unit).put("workdays", workdays) }
    }

    /** Every day, or every weekday. */
    data class Daily(val workdays: Boolean) : RepeatChange {
        override fun into(o: JSONObject) { o.put("edit", "daily").put("workdays", workdays) }
    }

    /** A weekday switched on or off (0 Sunday … 6 Saturday). */
    data class Day(val day: Int) : RepeatChange {
        override fun into(o: JSONObject) { o.put("edit", "day").put("day", day) }
    }

    /** The month's day, or its last day. */
    data class Last(val on: Boolean) : RepeatChange {
        override fun into(o: JSONObject) { o.put("edit", "last").put("on", on) }
    }

    /** Every one more (+1) or one fewer (-1). */
    data class Step(val by: Int) : RepeatChange {
        override fun into(o: JSONObject) { o.put("edit", "step").put("by", by) }
    }

    /** Counted from the day it's completed. */
    data class FromDone(val on: Boolean) : RepeatChange {
        override fun into(o: JSONObject) { o.put("edit", "fromDone").put("on", on) }
    }

    /** How it ends: `never`, `date` or `count`. */
    data class End(val end: String) : RepeatChange {
        override fun into(o: JSONObject) { o.put("edit", "end").put("end", end) }
    }

    /** The end's date. */
    data class Until(val date: String) : RepeatChange {
        override fun into(o: JSONObject) { o.put("edit", "until").put("date", date) }
    }

    /** The end's count, 1 to 9999. */
    data class Left(val count: Int) : RepeatChange {
        override fun into(o: JSONObject) { o.put("edit", "left").put("count", count) }
    }

    /** Paused. */
    data class Paused(val on: Boolean) : RepeatChange {
        override fun into(o: JSONObject) { o.put("edit", "paused").put("on", on) }
    }
}

/**
 * A tap in the When picker: one `when` event of the core (`crates/ensydo-core/src/features/when.rs`
 * `Edit`), which works out and writes the change. [into] fills in the event's JSON on the core's thread.
 */
sealed interface WhenEdit {
    fun into(o: JSONObject)

    /** A day picked in the calendar. */
    data class Start(val date: String) : WhenEdit {
        override fun into(o: JSONObject) { o.put("edit", "start").put("date", date) }
    }

    /** A quick tile: its day, and This Evening. */
    data class Quick(val date: String, val evening: Boolean) : WhenEdit {
        override fun into(o: JSONObject) { o.put("edit", "quick").put("date", date).put("evening", evening) }
    }

    /** The start's or the deadline's time (`HH:MM`), or all day (null). */
    data class Time(val deadline: Boolean, val time: String?) : WhenEdit {
        override fun into(o: JSONObject) {
            o.put("edit", "time").put("which", if (deadline) "deadline" else "start").put("time", time ?: JSONObject.NULL)
        }
    }

    /** How long it takes, in minutes; null: no length. */
    data class Length(val minutes: Long?) : WhenEdit {
        override fun into(o: JSONObject) { o.put("edit", "length").put("minutes", minutes ?: JSONObject.NULL) }
    }

    /** A length typed in words ("1h 15m"): the core reads it. */
    data class LengthTyped(val text: String) : WhenEdit {
        override fun into(o: JSONObject) { o.put("edit", "lengthTyped").put("text", text) }
    }

    /** The deadline's day, or none. */
    data class Deadline(val date: String?) : WhenEdit {
        override fun into(o: JSONObject) { o.put("edit", "deadline").put("date", date ?: JSONObject.NULL) }
    }

    /** A change on the repeat page. */
    data class Repeat(val change: RepeatChange) : WhenEdit {
        override fun into(o: JSONObject) { o.put("edit", "repeat").put("change", JSONObject().also(change::into)) }
    }

    /** A reminder before the start or the deadline set ([on]) or taken away. */
    data class Reminder(val deadline: Boolean, val minutes: Long, val on: Boolean) : WhenEdit {
        override fun into(o: JSONObject) {
            o.put("edit", "reminder").put("which", if (deadline) "deadline" else "start").put("minutes", minutes).put("on", on)
        }
    }

    /** Every reminder before the start or the deadline taken away (the tile's ×). */
    data class ClearReminders(val deadline: Boolean) : WhenEdit {
        override fun into(o: JSONObject) { o.put("edit", "clearReminders").put("which", if (deadline) "deadline" else "start") }
    }

    /** The reminders ask every so many [minutes] until it's done; null: they come once. */
    data class AskEvery(val minutes: Int?) : WhenEdit {
        override fun into(o: JSONObject) { o.put("edit", "askEvery").put("minutes", minutes ?: JSONObject.NULL) }
    }

    /** A date typed in words: the core reads it and sets what it names. */
    data class Typed(val text: String) : WhenEdit {
        override fun into(o: JSONObject) { o.put("edit", "typed").put("text", text) }
    }

    /** No date: the start goes, and the repeat and reminders that need one. The deadline stays. */
    data object NoStart : WhenEdit {
        override fun into(o: JSONObject) { o.put("edit", "noStart") }
    }
}
