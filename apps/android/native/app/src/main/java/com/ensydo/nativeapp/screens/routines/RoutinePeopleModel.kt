package com.ensydo.nativeapp.screens.routines

import org.json.JSONArray
import org.json.JSONObject

/** Who, and how much: a day's (×n above 1) or "By person"'s check-ins. */
data class PersonCount(val person: DayPerson, val count: Double)

/** One of Together's last days: [marks] to draw, the first [count] filled; who did it. */
data class PeopleDay(val date: String, val days: Int, val count: Double, val marks: Int, val people: List<PersonCount>)

/** One of Each of us's people who take part: their streak and this week's days. */
data class PersonWeek(val person: DayPerson, val streak: Double, val week: List<RoutineDay>)

/**
 * A routine's people in its details (the core's `routine_people::RoutinePeople`,
 * `HabitPeople.svelte`): the list ([list] null for a list made for the routine), the mode (null for
 * a chore), Together's [days] and [byPerson], or Each of us's [joined] and [notIn] with Join and
 * Leave.
 */
data class RoutinePeople(
    val listId: String,
    val list: String?,
    val mode: String?,
    /** Together's days and by person; else Each of us's weeks (a chore's too, by its mode). */
    val together: Boolean,
    val days: List<PeopleDay>,
    val byPerson: List<PersonCount>,
    val joined: List<PersonWeek>,
    val notIn: List<DayPerson>,
    val canLeave: Boolean,
) {
    companion object {
        fun parse(o: JSONObject) = RoutinePeople(
            listId = o.getString("listId"),
            list = if (o.isNull("list")) null else o.getString("list"),
            mode = if (o.isNull("mode")) null else o.getString("mode"),
            together = o.optBoolean("together"),
            days = o.optJSONArray("days").objects().map { d ->
                PeopleDay(d.getString("date"), d.getInt("days"), d.getDouble("count"), d.getInt("marks"), counts(d.optJSONArray("people")))
            },
            byPerson = counts(o.optJSONArray("byPerson")),
            joined = o.optJSONArray("joined").objects().map { j ->
                PersonWeek(RoutineDayModel.person(j.getJSONObject("person")), j.getDouble("streak"), days(j.optJSONArray("week")))
            },
            notIn = people(o.optJSONArray("notIn")),
            canLeave = o.optBoolean("canLeave"),
        )

        private fun counts(a: JSONArray?) = a.objects().map { PersonCount(RoutineDayModel.person(it.getJSONObject("person")), it.getDouble("count")) }
    }
}

private fun JSONArray?.objects(): List<JSONObject> = if (this == null) emptyList() else List(length()) { getJSONObject(it) }

/** A list of the core's people. */
internal fun people(a: JSONArray?): List<DayPerson> = a.objects().map(RoutineDayModel::person)
