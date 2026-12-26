package com.ensydo.nativeapp.screens.reminders

import android.content.res.Resources
import com.ensydo.nativeapp.DateFact
import com.ensydo.nativeapp.R
import com.ensydo.nativeapp.ui.RowWords

/*
 * What a reminder says it's for (`reminder-text.ts`), from the core's facts ([ReminderNote]): the
 * same words in the Reminders rows and on the notification.
 */

/** A day inside a sentence (`dayWord`): "today", "tomorrow", "yesterday", else as its word says ("Monday", "26 Dec"). */
internal fun sentenceDay(r: Resources, words: RowWords, d: DateFact): String = when (d.word) {
    "today" -> r.getString(R.string.notif_day_today)
    "tomorrow" -> r.getString(R.string.notif_day_tomorrow)
    "yesterday" -> r.getString(R.string.notif_day_yesterday)
    else -> words.day(d)
}

private fun whenText(r: Resources, words: RowWords, w: NoteWhen?): String =
    listOfNotNull(w?.day?.let { sentenceDay(r, words, it) }, w?.time?.let(words::time)).joinToString(" ")

private fun number(n: Double): String = if (n == Math.floor(n)) n.toLong().toString() else n.toString()

/** A Reminders row's line: "At 19:30", "Overdue since yesterday", "Routine · 1 of 3 today". */
internal fun noteText(r: Resources, words: RowWords, n: ReminderNote): String = when (n.said) {
    "source" -> r.getString(
        when (n.source) {
            "deadline" -> R.string.reminders_deadline
            "snooze" -> R.string.reminders_snoozed
            "habit" -> R.string.reminders_habit
            "streak" -> R.string.reminders_streak
            else -> R.string.reminders_start
        },
    )
    "overdue" -> r.getString(R.string.notif_overdue, whenText(r, words, n.`when`))
    "deadline" -> r.getString(R.string.notif_deadline, whenText(r, words, n.`when`))
    "snoozed" -> r.getString(R.string.reminders_snoozed)
    "snoozedAt" -> r.getString(R.string.notif_snoozed_at, words.time(n.time.orEmpty()))
    "snoozedWas" -> r.getString(R.string.notif_snoozed_was, whenText(r, words, n.`when`))
    "due" -> r.getString(R.string.notif_due, n.day?.let { sentenceDay(r, words, it) }.orEmpty())
    "at" -> r.getString(R.string.notif_at, words.time(n.time.orEmpty()))
    "atDay" -> r.getString(R.string.notif_at_day, n.day?.let(words::day).orEmpty(), words.time(n.time.orEmpty()))
    "routine" -> r.getString(R.string.reminders_habit)
    "routineStreak" -> r.getString(R.string.reminders_streak)
    "routineGoal" -> r.getString(R.string.reminders_routine_goal, number(n.count), number(n.target))
    "routineOpen" -> r.getString(R.string.reminders_routine_open)
    else -> ""
}

/** The line under a notification's title (`taskLine`, `routineLine`): as [noteText], a routine's without "Routine", which the header says. */
internal fun noticeText(r: Resources, words: RowWords, n: ReminderNote): String = when (n.said) {
    "routine" -> r.getString(R.string.notif_routine_first)
    "routineStreak" -> r.getString(R.string.notif_routine_streak)
    "routineGoal" -> r.getString(R.string.notif_routine_goal, number(n.count), number(n.target))
    "routineOpen" -> r.getString(R.string.notif_routine_open)
    else -> noteText(r, words, n)
}
