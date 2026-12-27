package com.ensydo.nativeapp.screens.routines

import androidx.compose.runtime.Immutable
import org.json.JSONArray
import org.json.JSONObject

/**
 * The Routines page and a routine's details as the core publishes them
 * (crates/ensydo-core/src/screens/routines_page.rs `RoutinesPage`, `RoutineDetails`). Facts only:
 * the words ("Every day", "3 days in a row") are the screen's, from the app's strings.
 */

/** A day of a routine's history: its date and how it went (`done`, `partial`, `missed`, `open`, `overdue`, `off`, `skipped`, `kept`, `slip`, `over`, `none`). */
@Immutable
data class RoutineDay(
    val date: String,
    val state: String,
    /** A part-done day: its pie's degrees (0–360). */
    val pie: Int? = null,
    /** After today: an outline. */
    val ahead: Boolean = false,
)

/**
 * How the page shows its routines (the core's `RoutinesView`, `habits.ts` `HabitsView`), in the
 * web's phone order: a card each with its week, month or year; a table; a line each. [core] is
 * its name in the core's key and this device's preference.
 */
enum class RoutinesView(val core: String) {
    Week("week"),
    Month("month"),
    Year("year"),
    Table("table"),
    Compact("compact"),
    ;

    companion object {
        /** The view named [name]; the table (the web's first) for none or one this app doesn't know. */
        fun of(name: String?): RoutinesView = entries.firstOrNull { it.core == name } ?: Table
    }
}

/** How the page groups (`routines-group-by`, the core's `GroupBy`): by category or by list. */
enum class RoutinesGroupBy(val core: String) {
    Category("category"),
    List("list"),
    ;

    companion object {
        /** The grouping named [name]; Category for none or one this app doesn't know. */
        fun of(name: String?): RoutinesGroupBy = entries.firstOrNull { it.core == name } ?: Category
    }
}

/**
 * The table's days in the View menu (the core's `RoutinesDays`, the web's `prefs.routinesDays`):
 * [Auto] as many as fit beside the names (5 to 14), or that many, those that don't fit moved into
 * view sideways ([daysPan]).
 */
enum class RoutinesDays(val core: String, val count: Int) {
    Auto("auto", 14),
    Seven("7", 7),
    Fourteen("14", 14),
    Thirty("30", 30),
    ;

    companion object {
        /** The choice named [name]; Auto for none or one this app doesn't know (as the web's `tableDays`). */
        fun of(name: String?): RoutinesDays = entries.firstOrNull { it.core == name } ?: Auto
    }
}

/** Month's calendar head, the same for every card: [weekdays] in the week's order (0 = Sunday), [pad] blanks before the 1st. */
@Immutable
data class MonthHead(val weekdays: List<Int>, val pad: Int)

/** A column of the table's day header (the core's `TableDay`): [weekday] 0 = Sunday, [day] of the month. */
@Immutable
data class DayHead(val date: String, val weekday: Int, val day: Int, val today: Boolean)

/** How much of a period is done: times ("4/6") or an amount in a unit ("12 / 20 pages"). */
@Immutable
data class Progress(val done: Double, val need: Double, val unit: String?)

/** How often, as the words to say it (the core's `OftenSays`): each is one message. */
@Immutable
sealed interface OftenSays {
    data object Daily : OftenSays

    data object Weekdays : OftenSays

    data object TwiceADay : OftenSays

    data object FewDays : OftenSays

    data object Never : OftenSays

    data object EveryWeek : OftenSays

    data object EveryMonth : OftenSays

    data class TimesWeek(val count: Int) : OftenSays

    data class TimesMonth(val count: Int) : OftenSays

    data class TimesDay(val count: Int) : OftenSays

    /** On some weekdays (0 = Sunday, in the week's order), [count] times a day. */
    data class OnDays(val count: Int, val days: List<Int>) : OftenSays

    /** At most [count] a [per] (`day`, `week`, `month`). */
    data class AtMost(val count: Int, val per: String) : OftenSays

    /** At most [amount] [unit] a [per]. */
    data class AtMostAmount(val amount: Double, val unit: String, val per: String) : OftenSays

    /** Every [n] [unit]s, then "after it's done" or " · On schedule". */
    data class Every(val n: Int, val unit: String, val afterDone: Boolean, val onSchedule: Boolean) : OftenSays
}

/** A routine on the page (the core's `RoutineCard`). */
@Immutable
data class Routine(
    val id: String,
    val name: String,
    val icon: String?,
    val color: String?,
    /** `build`, `avoid` or `chore`. */
    val kind: String,
    /** Someone else's routine the user only watches: shown, not checked. */
    val watching: Boolean,
    val done: Boolean,
    val progress: Progress?,
    val streak: Double?,
    val best: Double?,
    /** What the streak counts: `day`, `week`, `month`, `interval`, `time`. */
    val streakUnit: String?,
    val total: Double,
    val onTime: Pair<Double, Double>?,
    val rate: Double?,
    /** A chore: days until it's due (negative: overdue). */
    val dueIn: Long?,
    /** A chore in a list: whose turn it is (a user id). */
    val turn: String?,
    /** ([turn]) It's the user's, or this person's; empty: not known yet. */
    val yourTurn: Boolean = false,
    val turnName: String = "",
    /** A chore: who did it last. */
    val last: LastDone? = null,
    /** The table's days, oldest first, today last: the screen shows the last as many as fit. */
    val recent: List<RoutineDay>,
    val often: OftenSays,
    /** The user takes part: the card has today's check. */
    val takesPart: Boolean = true,
    /** Today: 0–1, for the check's fill. */
    val fraction: Double = 0.0,
    /** A check-in adds one more rather than finishing the day (the check says Add one, else Check). */
    val more: Boolean = false,
    /** The card's small label: its list grouped by category, its category grouped by list (empty: untitled). */
    val label: String? = null,
    /** Week: the 7 days ending today. */
    val week: List<RoutineDay> = emptyList(),
    /** Month: this month's days, the 1st to its last ([RoutinesModel.month] places the 1st). */
    val month: List<RoutineDay> = emptyList(),
    /** Year: whole weeks, oldest first, a week's days in a row: the screen shows the last weeks that fit. */
    val year: List<RoutineDay> = emptyList(),
    /** Grouped by category: the keys of the groups it can be dragged onto (the core's `drops`). */
    val drops: List<String> = emptyList(),
    /** Its description, when the View menu's Description is on (not in Compact). */
    val description: String? = null,
)

/** What a group of the page is; its heading comes from the app's strings or the group's name. */
@Immutable
sealed interface GroupHead {
    /** The routines without a category: no heading. */
    data object None : GroupHead

    /** One of the user's categories: [up] and [down] say whether it can move that way (not the first, not the last). */
    data class Category(val name: String, val color: String?, val id: String = "", val up: Boolean = false, val down: Boolean = false) : GroupHead

    data object Shared : GroupHead

    data object Mine : GroupHead

    data class List(val name: String) : GroupHead

    data object People : GroupHead
}

@Immutable
data class RoutineGroup(val key: String, val head: GroupHead, val routines: List<Routine>)

@Immutable
data class ArchivedRoutine(val id: String, val name: String, val icon: String?, val color: String?)

/** The Routines page. */
@Immutable
data class RoutinesModel(
    val groups: List<RoutineGroup>,
    /** Headings for the groups that aren't categories. */
    val headed: Boolean,
    /** There are routines, and the filters hide every one. */
    val allHidden: Boolean,
    val archived: List<ArchivedRoutine>,
    /** There's a routine at all. */
    val any: Boolean,
    /** How many of them the filters leave on the page, and how many there are. */
    val shown: Int = 0,
    val total: Int = 0,
    /** The day header over the routines' days, oldest first: Table's [Routine.recent], Week's [Routine.week]. */
    val days: List<DayHead>,
    /** The view the core filled the routines' history for. */
    val view: RoutinesView = RoutinesView.Table,
    /** The table's Days choice [days] were filled for. */
    val daysChoice: RoutinesDays = RoutinesDays.Auto,
    /** Today (`YYYY-MM-DD`): the day ringed. */
    val today: String = "",
    /** Month: the calendars' head. */
    val month: MonthHead? = null,
    /** Which routines show: the switches of the Layers sheet. */
    val layers: RoutineLayersModel = RoutineLayersModel.EMPTY,
) {
    companion object {
        fun parse(json: JSONObject): RoutinesModel {
            val groups = json.getJSONArray("groups").objects().map { g ->
                RoutineGroup(g.getString("key"), head(g.getJSONObject("kind")), g.getJSONArray("routines").objects().map(::routine))
            }
            val archived = (json.optJSONArray("archived") ?: JSONArray()).objects().map {
                ArchivedRoutine(it.getString("id"), it.getString("name"), it.str("icon"), it.str("color"))
            }
            return RoutinesModel(
                groups = groups,
                headed = json.optBoolean("headed"),
                allHidden = json.optBoolean("allHidden"),
                archived = archived,
                any = json.optBoolean("any"),
                shown = json.optInt("shownCount"),
                total = json.optInt("totalCount"),
                days = (json.optJSONArray("days") ?: JSONArray()).objects().map {
                    DayHead(it.getString("date"), it.getInt("weekday"), it.getInt("day"), it.optBoolean("today"))
                },
                view = RoutinesView.of(json.str("view")),
                daysChoice = RoutinesDays.of(json.str("daysChoice")),
                today = json.optString("today"),
                month = json.optJSONObject("month")?.let { m ->
                    MonthHead(m.getJSONArray("weekdays").let { a -> List(a.length()) { a.getInt(it) } }, m.getInt("pad"))
                },
                layers = json.optJSONObject("layers")?.let(RoutineLayersModel::parse) ?: RoutineLayersModel.EMPTY,
            )
        }

        private fun head(k: JSONObject): GroupHead = when (k.getString("type")) {
            "category" -> GroupHead.Category(k.getString("name"), k.str("color"), k.getString("id"), k.optBoolean("up"), k.optBoolean("down"))
            "shared" -> GroupHead.Shared
            "mine" -> GroupHead.Mine
            "list" -> GroupHead.List(k.getString("name"))
            "people" -> GroupHead.People
            else -> GroupHead.None
        }

    }
}

/** A routine's details (the core's `RoutineDetails`). */
@Immutable
data class RoutineDetailsModel(
    val routine: Routine,
    val description: String,
    /** The longest description its field lets one type (the core's `DESCRIPTION_MAX`); a longer one stays. */
    val descriptionMax: Int,
    val archived: Boolean,
    /** Do, times a week or a month: this period's times. */
    val period: Progress?,
    val monthDone: Int,
    val monthDue: Int,
    val monthSlips: Double,
    val todayAmount: Double,
    val todayNeed: Double,
    val skipped: Boolean,
    /** Skip today is offered (Do, not done yet). */
    val canSkip: Boolean = false,
    /** "One less" beside today's ring. */
    val less: Boolean = false,
    /** That minus is on: there's something today to take back. */
    val lessOn: Boolean = false,
    /** "+ Add" opens today's Add sheet. */
    val add: Boolean = false,
    /** Whole weeks, oldest first, a week's days in a row: the screen shows the last weeks that fit. */
    val year: List<RoutineDay>,
    /** How many days it was done (a chore's Total when nothing can be late). */
    val daysDone: Int,
    /** A routine of times a period: `day`, `week` or `month`; null for one every N. */
    val per: String?,
    /** The others in its list: the header's faces; empty until known. */
    val sharedWith: List<DayPerson> = emptyList(),
    /** Only watched: whose it is (the list owner's name), when known. */
    val owner: String? = null,
    /** Its people (`HabitPeople.svelte`); null outside a list. */
    val people: RoutinePeople? = null,
    /** Someone else's routine in a list made for it, which the user does too: Leave routine. */
    val canLeave: Boolean = false,
    /** The user's categories to file it in (Move to category…, one only watched's ⋯'s Category), its own [CategoryChoice.on]. */
    val fileIn: List<CategoryChoice> = emptyList(),
    /** Its rows among the Routines page's switches (its place's, its category's): All routines shows them again. */
    val rows: List<String> = emptyList(),
    /** Its category's id, if any. */
    val category: String? = null,
    /** Without a category it's under Shared with me (shared with the user), not No category. */
    val shared: Boolean = false,
) {
    companion object {
        fun parse(json: JSONObject): RoutineDetailsModel {
            val month = json.getJSONObject("month")
            return RoutineDetailsModel(
                routine = routine(json.getJSONObject("card")),
                description = json.optString("description"),
                descriptionMax = json.getInt("descriptionMax"),
                archived = json.optBoolean("archived"),
                period = json.optJSONObject("period")?.let(::progress),
                monthDone = month.getInt("done"),
                monthDue = month.getInt("due"),
                monthSlips = month.getDouble("slips"),
                todayAmount = json.optDouble("todayAmount", 0.0),
                todayNeed = json.optDouble("todayNeed", 1.0),
                skipped = json.optBoolean("skipped"),
                canSkip = json.optBoolean("canSkip"),
                less = json.optBoolean("less"),
                lessOn = json.optBoolean("lessOn"),
                add = json.optBoolean("add"),
                year = days(json.optJSONArray("year")),
                daysDone = json.optInt("daysDone"),
                per = json.str("per"),
                sharedWith = people(json.optJSONArray("sharedWith")),
                owner = json.str("owner"),
                people = json.optJSONObject("people")?.let(RoutinePeople::parse),
                canLeave = json.optBoolean("canLeave"),
                category = json.str("category"),
                shared = json.optBoolean("shared"),
                fileIn = (json.optJSONArray("fileIn") ?: JSONArray()).objects().map { CategoryChoice(it.getString("id"), it.getString("name"), it.getString("id") == json.str("category")) },
                rows = (json.optJSONArray("rows") ?: JSONArray()).let { a -> List(a.length()) { a.getString(it) } },
            )
        }
    }
}

/** Who did a chore last ([name] empty: not known yet) and how many days ago. */
@Immutable
data class LastDone(val name: String, val you: Boolean, val days: Long)

internal fun routine(c: JSONObject): Routine {
    val stats = c.getJSONObject("stats")
    return Routine(
        id = c.getString("id"),
        name = c.getString("name"),
        icon = c.str("icon"),
        color = c.str("color"),
        kind = c.getString("kind"),
        watching = c.optBoolean("watching"),
        done = c.optBoolean("done"),
        progress = c.optJSONObject("progress")?.let(::progress),
        streak = stats.num("streak"),
        best = stats.num("best"),
        streakUnit = stats.str("unit"),
        total = stats.optDouble("total", 0.0),
        onTime = stats.optJSONObject("onTime")?.let { it.getDouble("count") to it.getDouble("of") },
        rate = stats.num("rate"),
        dueIn = if (c.isNull("dueIn")) null else c.getLong("dueIn"),
        turn = c.str("turn"),
        yourTurn = c.optBoolean("yourTurn"),
        turnName = c.optString("turnName"),
        last = c.optJSONObject("last")?.let { LastDone(it.optString("name"), it.optBoolean("you"), it.optLong("days")) },
        recent = days(c.optJSONArray("recent")),
        often = often(c.optJSONObject("often")),
        takesPart = c.optBoolean("takesPart", true),
        fraction = c.optDouble("fraction", 0.0),
        more = c.optBoolean("more"),
        label = c.optJSONObject("label")?.optString("name"),
        week = days(c.optJSONArray("week")),
        month = days(c.optJSONArray("month")),
        year = days(c.optJSONArray("year")),
        drops = (c.optJSONArray("drops") ?: JSONArray()).let { a -> List(a.length()) { a.getString(it) } },
        description = c.str("description"),
    )
}

internal fun progress(p: JSONObject) = when (p.getString("type")) {
    "amount" -> Progress(p.getDouble("amount"), p.getDouble("need"), p.getString("unit"))
    else -> Progress(p.getDouble("done"), p.getDouble("need"), null)
}

internal fun often(o: JSONObject?): OftenSays {
    fun n(k: String) = o!!.getDouble(k).toInt()
    return when (o?.optString("say")) {
        "weekdays" -> OftenSays.Weekdays
        "twiceADay" -> OftenSays.TwiceADay
        "fewDays" -> OftenSays.FewDays
        "never" -> OftenSays.Never
        "everyWeek" -> OftenSays.EveryWeek
        "everyMonth" -> OftenSays.EveryMonth
        "timesWeek" -> OftenSays.TimesWeek(n("count"))
        "timesMonth" -> OftenSays.TimesMonth(n("count"))
        "timesDay" -> OftenSays.TimesDay(n("count"))
        "onDays" -> OftenSays.OnDays(n("count"), o.getJSONArray("days").let { a -> List(a.length()) { a.getInt(it) } })
        "atMost" -> OftenSays.AtMost(n("count"), o.getString("per"))
        "atMostAmount" -> OftenSays.AtMostAmount(o.getDouble("amount"), o.getString("unit"), o.getString("per"))
        "every" -> OftenSays.Every(n("n"), o.getString("unit"), o.optBoolean("afterDone"), o.optBoolean("onSchedule"))
        else -> OftenSays.Daily
    }
}

internal fun days(a: JSONArray?): List<RoutineDay> =
    (a ?: JSONArray()).objects().map {
        RoutineDay(it.getString("date"), it.getString("state"), if (it.isNull("pie")) null else it.getInt("pie"), it.optBoolean("ahead"))
    }

private fun JSONArray.objects(): List<JSONObject> = List(length()) { getJSONObject(it) }

/** A string field; null when missing or null. */
private fun JSONObject.str(key: String): String? = if (isNull(key)) null else getString(key)

private fun JSONObject.num(key: String): Double? = if (isNull(key)) null else getDouble(key)
