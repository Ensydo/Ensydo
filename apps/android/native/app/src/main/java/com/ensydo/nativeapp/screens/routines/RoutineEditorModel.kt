package com.ensydo.nativeapp.screens.routines

import android.util.Log
import androidx.compose.runtime.Immutable
import androidx.lifecycle.ViewModel
import androidx.lifecycle.viewModelScope
import com.ensydo.nativeapp.core.ScreenSource
import com.ensydo.nativeapp.ui.ColorPanel
import com.ensydo.nativeapp.ui.dates.RepeatFacts
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.ExperimentalCoroutinesApi
import kotlinx.coroutines.cancel
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.asStateFlow
import kotlinx.coroutines.flow.collectLatest
import kotlinx.coroutines.flow.distinctUntilChanged
import kotlinx.coroutines.flow.map
import kotlinx.coroutines.flow.update
import kotlinx.coroutines.launch
import kotlinx.coroutines.withContext
import org.json.JSONArray
import org.json.JSONException
import org.json.JSONObject

/*
 * The routine editor (crates/docs/core-pattern.md, the routine editor): the core keeps the rules
 * and the words. The shell holds the draft the core gave it (its JSON, as is) while the editor is
 * open, sends it back with each tap (`{"op":"change","draft":…,"change":…}`) and draws what comes
 * back; the name and description are what's typed, put into the draft as it's sent.
 */

/** Which routine the editor is open on. */
@Immutable
sealed interface RoutineEditing {
    /**
     * A new routine (the + on the Routines page, the hold menu's Routine): going into [list]
     * (none: the user's own) and [category] when a place's + opened it, or right where the + was let
     * go ([spot]), filled in with what's [given]. Nothing is made until it's saved.
     */
    data class New(val list: String? = null, val category: String? = null, val given: RoutineGiven? = null, val spot: RoutineSpot? = null) : RoutineEditing

    /** Routine [id] (its ⋯ menu's Edit routine). */
    data class Edit(val id: String) : RoutineEditing
}

/** Where + was let go among the routines (the core's `routine_place::Spot`, which says what place that is). */
@Immutable
sealed interface RoutineSpot {
    fun json(): JSONObject

    /** Right [before] [routine], or after it. [category]: among which category's it's shown (empty: none's, or Today's, which come from every list); null: in a list. */
    data class Beside(val routine: String, val before: Boolean, val category: String? = null) : RoutineSpot {
        override fun json(): JSONObject = JSONObject().put("routine", routine).put("before", before).apply { category?.let { put("category", it) } }
    }

    /** At the end of [category], shown without any (folded, or empty). */
    data class In(val category: String) : RoutineSpot {
        override fun json(): JSONObject = JSONObject().put("category", category)
    }
}

/**
 * What a new routine's editor starts with (the core's `routine_editor::Given`): its [name] (or a
 * task's title), a Lucide [icon] by its name, a palette [color] and how [often], or a task's
 * [repeat], which the core turns into how often. What's null is a new routine's own.
 */
@Immutable
data class RoutineGiven(
    val name: String,
    val icon: String? = null,
    val color: String? = null,
    val often: GivenTimes? = null,
    val repeat: RepeatFacts? = null,
) {
    /** Build it off the main thread. */
    fun json(): JSONObject = JSONObject().put("name", name).apply {
        icon?.let { put("icon", it) }
        color?.let { put("color", it) }
        often?.let { put("often", JSONObject().put("type", "times").put("per", it.per).put("count", it.count)) }
        repeat?.let {
            put(
                "repeat",
                JSONObject().put("freq", it.freq).put("interval", it.interval)
                    .put("days", JSONArray(it.days)).put("ownDays", JSONArray(it.ownDays)).put("fromDone", it.fromDone),
            )
        }
    }
}

/** [count] times a [per] (`day`, `week` or `month`). */
@Immutable
data class GivenTimes(val count: Int, val per: String)

/** A preset of How often, or Custom… ([says] null). */
@Immutable
data class OftenPreset(val id: String, val says: OftenSays?, val on: Boolean)

/** A weekday's button of On days (0 = Sunday). */
@Immutable
data class DayPick(val day: Int, val on: Boolean)

/** A list a new routine can go into (the core's `ListPick`): [others] in it besides the user. */
@Immutable
data class ListChoice(val id: String, val name: String, val others: Int, val on: Boolean)

/** A category to pick (the core's `CategoryPick`). */
@Immutable
data class CategoryChoice(val id: String, val name: String, val on: Boolean)

/** One of the list's people in Who: in the turns, the last one in them ([fixed]), the one person. */
@Immutable
data class WhoPerson(val person: DayPerson, val inTurns: Boolean, val fixed: Boolean, val one: Boolean)

/** Who does a chore (the core's `WhoPanel`): `anyone`, `turns` or `one`, and the list's people, the user first. */
@Immutable
data class WhoPanel(val mode: String, val people: List<WhoPerson>)

/** The editor's draft, as the shell reads it: what's drawn, and its JSON to send back. */
@Immutable
data class EditorDraft(
    val json: String,
    val name: String,
    val description: String,
    val icon: String?,
    val color: String?,
    /** `build`, `avoid` or `chore`. */
    val kind: String,
    /** `times` or `every`. */
    val oftenType: String,
    /** Times' `day`, `week` or `month`. */
    val per: String,
    val count: Int,
    /** Every's how many. */
    val n: Int,
    /** Every's `day`, `week` or `month`. */
    val unit: String,
    /** Every's `schedule` or `done`. */
    val from: String,
    val target: Int,
    val amountUnit: String,
    val step: Int,
    /** "HH:MM", in order. */
    val reminders: List<String>,
    /** `together` or `each`. */
    val mode: String,
)

/** What the editor shows (the core's `routine_editor::Editor`). */
@Immutable
data class RoutineEditorModel(
    val draft: EditorDraft,
    val creating: Boolean,
    /** How often's row is Limit (Avoid). */
    val limit: Boolean,
    val often: OftenSays,
    val presets: List<OftenPreset>,
    val custom: Boolean,
    /** Custom…'s shapes (`times`, `every`, `days`); none for Avoid. */
    val shapes: List<String>,
    val shape: String,
    val atMost: Boolean,
    val minCount: Int,
    val maxCount: Int,
    /** Every's least and most. */
    val minEvery: Int,
    val maxEvery: Int,
    /** On schedule · After it's done offered. */
    val fromChoice: Boolean,
    val days: List<DayPick>,
    val showAmount: Boolean,
    val once: Boolean,
    val maxTarget: Int,
    val units: List<String>,
    val ownUnit: Boolean,
    val ownUnitMax: Int,
    /** The most a tap adds. */
    val maxStep: Int,
    val descriptionMax: Int,
    val colors: ColorPanel,
    /** Fewer reminders than the most. */
    val canAddReminder: Boolean,
    /** The list row shows (a new routine, with lists to go into). */
    val showList: Boolean,
    /** The lists after Only me (Only me is on when none of them is). */
    val lists: List<ListChoice>,
    val inList: Boolean,
    /** That list has others in it. */
    val shared: Boolean,
    /** Together · Each of us shows. */
    val showMode: Boolean,
    val showCategory: Boolean,
    /** The categories after No category (on when none of them is). */
    val categories: List<CategoryChoice>,
    val showWho: Boolean,
    val who: WhoPanel,
) {
    companion object {
        fun parse(json: JSONObject): RoutineEditorModel {
            val d = json.getJSONObject("draft")
            val o = d.getJSONObject("often")
            val a = d.getJSONObject("amount")
            val panel = json.getJSONObject("panel")
            val amount = json.getJSONObject("amount")
            val presets = json.getJSONArray("presets")
            val days = panel.getJSONArray("days")
            val shapes = panel.getJSONArray("shapes")
            val units = amount.getJSONArray("units")
            val reminders = d.getJSONArray("reminders")
            return RoutineEditorModel(
                draft = EditorDraft(
                    json = d.toString(),
                    name = d.getString("name"),
                    description = d.getString("description"),
                    icon = d.optString("icon").takeIf { !d.isNull("icon") },
                    color = d.optString("color").takeIf { !d.isNull("color") },
                    kind = d.getString("kind"),
                    oftenType = o.getString("type"),
                    per = o.optString("per", "day"),
                    count = o.optInt("count", 1),
                    n = o.optInt("n", 1),
                    unit = o.optString("unit", "day"),
                    from = o.optString("from", "schedule"),
                    target = a.getInt("target"),
                    amountUnit = a.getString("unit"),
                    step = a.getInt("step"),
                    reminders = (0 until reminders.length()).map { reminders.getString(it) },
                    mode = d.getString("mode"),
                ),
                creating = json.getBoolean("creating"),
                limit = json.getBoolean("limit"),
                often = often(json.getJSONObject("often")),
                presets = (0 until presets.length()).map {
                    val p = presets.getJSONObject(it)
                    OftenPreset(p.getString("id"), p.optJSONObject("says")?.let(::often), p.getBoolean("on"))
                },
                custom = json.getBoolean("custom"),
                shapes = (0 until shapes.length()).map { shapes.getString(it) },
                shape = panel.getString("shape"),
                atMost = panel.getBoolean("atMost"),
                minCount = panel.getInt("minCount"),
                maxCount = panel.getInt("maxCount"),
                minEvery = panel.getInt("minEvery"),
                maxEvery = panel.getInt("maxEvery"),
                fromChoice = panel.getBoolean("from"),
                days = (0 until days.length()).map {
                    val p = days.getJSONObject(it)
                    DayPick(p.getInt("day"), p.getBoolean("on"))
                },
                showAmount = json.getBoolean("showAmount"),
                once = json.getBoolean("once"),
                maxTarget = amount.getInt("max"),
                units = (0 until units.length()).map { units.getString(it) },
                ownUnit = amount.getBoolean("own"),
                ownUnitMax = amount.getInt("ownMax"),
                maxStep = amount.getInt("maxStep"),
                descriptionMax = json.getInt("descriptionMax"),
                colors = ColorPanel.parse(json.getJSONObject("colors")),
                canAddReminder = json.getBoolean("canAddReminder"),
                showList = json.getBoolean("showList"),
                lists = json.getJSONArray("lists").let { a ->
                    List(a.length()) {
                        val l = a.getJSONObject(it)
                        ListChoice(l.getString("id"), l.getString("name"), l.getInt("others"), l.getBoolean("on"))
                    }
                },
                inList = json.getBoolean("inList"),
                shared = json.getBoolean("shared"),
                showMode = json.getBoolean("showMode"),
                showCategory = json.getBoolean("showCategory"),
                categories = json.getJSONArray("categories").let { a ->
                    List(a.length()) {
                        val l = a.getJSONObject(it)
                        CategoryChoice(l.getString("id"), l.getString("name"), l.getBoolean("on"))
                    }
                },
                showWho = json.getBoolean("showWho"),
                who = json.getJSONObject("who").let { w ->
                    val people = w.getJSONArray("people")
                    WhoPanel(
                        w.getString("mode"),
                        List(people.length()) {
                            val p = people.getJSONObject(it)
                            WhoPerson(RoutineDayModel.person(p.getJSONObject("person")), p.getBoolean("inTurns"), p.getBoolean("fixed"), p.getBoolean("one"))
                        },
                    )
                },
            )
        }
    }
}

/** A tap in the editor (the core's `routine_editor::Change`), as a builder of its JSON. */
typealias EditorChange = () -> JSONObject

/** The editor's taps. */
object EditorChanges {
    private fun change(name: String, key: String, value: Any): EditorChange = { JSONObject().put("change", name).put(key, value) }

    fun kind(kind: String) = change("kind", "kind", kind)

    /** A preset's id, or `custom`. */
    fun preset(id: String) = change("preset", "id", id)

    fun shape(shape: String) = change("shape", "shape", shape)

    fun count(count: Int) = change("count", "count", count)

    fun per(per: String) = change("per", "per", per)

    fun every(n: Int) = change("every", "n", n)

    fun unit(unit: String) = change("unit", "unit", unit)

    fun from(from: String) = change("from", "from", from)

    fun day(day: Int) = change("day", "day", day)

    fun target(target: Int) = change("target", "target", target)

    /** One of the units, or the user's own word as typed. */
    fun amountUnit(unit: String) = change("amountUnit", "unit", unit)

    fun step(step: Int) = change("step", "step", step)

    private fun bare(name: String): EditorChange = { JSONObject().put("change", name) }

    /** A Lucide icon, by its name. */
    fun lucide(name: String) = change("lucide", "name", name)

    fun emoji(emoji: String) = change("emoji", "emoji", emoji)

    /** Back to the kind's icon. */
    fun noIcon() = bare("noIcon")

    /** A palette colour, or none. */
    fun color(color: String?) = change("color", "color", color ?: JSONObject.NULL)

    /** The custom colour, from the colour picked. */
    fun customColor() = bare("customColor")

    fun hue(hue: Int) = change("hue", "hue", hue)

    fun soft(soft: Boolean) = change("soft", "soft", soft)

    /** A reminder at "HH:MM". */
    fun addReminder(time: String) = change("addReminder", "time", time)

    fun removeReminder(time: String) = change("removeReminder", "time", time)

    /** A new routine's list, or none for Only me. */
    fun list(list: String?) = change("list", "list", list ?: JSONObject.NULL)

    /** `together` or `each`. */
    fun mode(mode: String) = change("mode", "mode", mode)

    /** A category, or none for No category. */
    fun category(category: String?) = change("category", "category", category ?: JSONObject.NULL)

    /** Who does the chore: `anyone`, `turns` or `one`. */
    fun who(mode: String) = change("who", "mode", mode)

    /** Someone in the turns switched on or off. */
    fun turn(person: String, on: Boolean): EditorChange = { JSONObject().put("change", "turn").put("person", person).put("on", on) }

    /** The one person who does the chore. */
    fun one(person: String) = change("one", "person", person)
}

/**
 * The editor while it's open on [editing]: the core's editor in [state] (null until it has one,
 * or for a routine that's gone), each tap applied by the core, one after another off the main
 * thread; [save] sends the draft.
 */
class RoutineEditorViewModel(private val screens: ScreenSource, editing: RoutineEditing) : ViewModel() {
    private val _state = MutableStateFlow<RoutineEditorModel?>(null)
    val state: StateFlow<RoutineEditorModel?> = _state.asStateFlow()
    private val _gone = MutableStateFlow(false)

    /** The routine isn't there (deleted elsewhere): the editor has nothing to edit. */
    val gone: StateFlow<Boolean> = _gone.asStateFlow()

    /** One at a time, in the order tapped: each change starts from the one before. */
    @OptIn(ExperimentalCoroutinesApi::class)
    private val one = Dispatchers.Default.limitedParallelism(1)

    /** The changes and the save, in that line. Not the view model's own scope: a save tapped goes through though the sheet closes first. */
    private val work = CoroutineScope(one)

    /** Save was tapped: once is enough (a second tap would make a second routine). On the main thread. */
    private var saving = false

    override fun onCleared() {
        if (!saving) work.cancel()
    }

    init {
        val now = System.currentTimeMillis()
        val id = (editing as? RoutineEditing.Edit)?.id
        val new = editing as? RoutineEditing.New
        ask {
            JSONObject().put("op", "start").put("id", id ?: JSONObject.NULL).put("now", now).apply {
                // (Left out when there's none, as the core writes it.)
                new?.list?.let { put("list", it) }
                new?.category?.let { put("category", it) }
                new?.given?.let { put("given", it.json()) }
                new?.spot?.let { put("spot", it.json()) }
            }
        }
    }

    init {
        // The people of the draft's list, while it's open: showing its `members` screen asks the
        // core for them, and each time they change the draft is worded again (Together · Each of
        // us and Who show once they're known: the web has them loaded already).
        viewModelScope.launch(Dispatchers.Default) {
            _state.map { it?.draft?.json?.let { j -> JSONObject(j).optString("list").ifEmpty { null } } }
                .distinctUntilChanged()
                .collectLatest { list ->
                    if (list == null) return@collectLatest
                    val changes = MutableStateFlow(0L)
                    val watch = screens.watch(membersKey(list)) { changes.update { it + 1 } }
                    try {
                        // (Not on its first answer: the editor was just worded.)
                        changes.collectLatest { n ->
                            if (n > 0) ask { _state.value?.draft?.let { d -> JSONObject().put("op", "show").put("draft", JSONObject(d.json)) } }
                        }
                    } finally {
                        watch.close()
                    }
                }
        }
    }

    /** Applies [change] to the draft, with the [name] and [description] as typed. */
    fun change(name: String, description: String, change: EditorChange) {
        ask {
            val draft = _state.value?.draft ?: return@ask null
            JSONObject().put("op", "change").put("draft", typed(draft, name, description)).put("change", change())
        }
    }

    /**
     * Saves the draft with the [name] and [description] as typed, after the changes tapped before
     * it (in line behind them), then runs [then] on the main thread.
     */
    fun save(name: String, description: String, then: () -> Unit = {}) {
        if (saving) return
        saving = true
        val now = System.currentTimeMillis()
        work.launch {
            val draft = _state.value?.draft
            if (draft != null) {
                screens.send {
                    JSONObject().put("feature", "routine").put("event", "save").put("draft", typed(draft, name, description)).put("now", now)
                }
            }
            withContext(Dispatchers.Main) { then() }
        }
    }

    private fun ask(input: () -> JSONObject?) {
        work.launch {
            val json = input() ?: return@launch
            val out = screens.routineEditor(json.toString())
            if (out == null) {
                // Only the start can find nothing; a change keeps the draft it has.
                if (json.optString("op") == "start") _gone.value = true
                return@launch
            }
            _state.value = try {
                RoutineEditorModel.parse(JSONObject(out))
            } catch (e: JSONException) {
                Log.w(TAG, "the routine editor didn't parse: ${e::class.simpleName}")
                return@launch
            }
        }
    }

    private companion object {
        const val TAG = "EnsydoRoutineEditor"

        fun membersKey(list: String): String = JSONObject().put("screen", "members").put("list", list).toString()

        fun typed(d: EditorDraft, name: String, description: String) =
            JSONObject(d.json).put("name", name).put("description", description)
    }
}
