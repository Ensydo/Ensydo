package com.ensydo.nativeapp.screens.routines

import android.content.Context
import android.util.Log
import androidx.lifecycle.ViewModel
import androidx.lifecycle.viewModelScope
import com.ensydo.nativeapp.core.ScreenSource
import com.ensydo.nativeapp.screens.ScreenState
import com.ensydo.nativeapp.screens.ScreenViewModel
import com.ensydo.nativeapp.screens.list.KeptFolds
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.flow.Flow
import kotlinx.coroutines.flow.MutableSharedFlow
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.asSharedFlow
import kotlinx.coroutines.flow.asStateFlow
import kotlinx.coroutines.flow.collectLatest
import kotlinx.coroutines.flow.distinctUntilChanged
import kotlinx.coroutines.flow.filterNotNull
import kotlinx.coroutines.flow.first
import kotlinx.coroutines.flow.flowOn
import kotlinx.coroutines.flow.mapNotNull
import kotlinx.coroutines.flow.combine
import kotlinx.coroutines.flow.stateIn
import kotlinx.coroutines.flow.SharingStarted
import kotlinx.coroutines.flow.update
import kotlinx.coroutines.launch
import kotlinx.coroutines.sync.Mutex
import kotlinx.coroutines.sync.withLock
import org.json.JSONArray
import org.json.JSONException
import org.json.JSONObject

/**
 * How this device shows the Routines page (the core's `RoutinesLook`, the web's `prefs`): the
 * [view] (`habitsViewPhone`), the table's [days] (`routinesDays`), the soloed switches (`habitsSolo`), the kinds switched off
 * (`habitKindsHidden`), Relevant today (`habitsTodayOnly`), the grouping [by] (`routinesGroupBy`) and the
 * cards' [descriptions] (`routinesDescriptions`). Which rows are hidden is synced
 * (the settings record's `habitsHidden`): the core reads it, and [RoutinesViewModel.act] writes it.
 */
@androidx.compose.runtime.Immutable
data class PageLook(
    val view: RoutinesView = RoutinesView.Table,
    val solo: List<String> = emptyList(),
    val kindsHidden: List<String> = emptyList(),
    val todayOnly: Boolean = false,
    /** The table's days (`routinesDays`). */
    val days: RoutinesDays = RoutinesDays.Auto,
    /** By category or by list (`routinesGroupBy`). */
    val by: RoutinesGroupBy = RoutinesGroupBy.Category,
    /** The cards show their descriptions (`routinesDescriptions`). */
    val descriptions: Boolean = false,
) {
    /** The look after a switch's [act]: its device part, applied to this look. */
    fun after(act: LayerAct) = copy(solo = act.solo?.apply(solo) ?: solo, kindsHidden = act.kindsHidden?.apply(kindsHidden) ?: kindsHidden)
}

/**
 * The Routines page: the core's `{"screen":"routines"}` with this device's look in its key
 * (`{"look":{"view":"week","solo":["mine"]}}`), kept in [looks]. A new look is a new key, watched
 * instead of the last; the last model stays until the new one's arrives (its own
 * [RoutinesModel.view] says what it was filled for). Its taps go through a [RoutineLayerViewModel].
 */
class RoutinesViewModel(
    private val screens: ScreenSource,
    private val looks: RoutinesViewStore = RoutinesViewStore.None,
) : ViewModel() {
    private val _look = MutableStateFlow<PageLook?>(null)

    /** The look on this device; null until it's read. */
    val look: StateFlow<PageLook?> = _look.asStateFlow()

    private val _state = MutableStateFlow<ScreenState<RoutinesModel>>(ScreenState.Loading)
    val state: StateFlow<ScreenState<RoutinesModel>> = _state.asStateFlow()

    /**
     * A row as a tap set it, drawn until the model it waits for comes: [look], the key whose model
     * draws it (null: the tap waits in [queued]); [writes], it changed the synced rows, whose
     * model comes once they're written ([at], when it was sent).
     */
    private data class Drawn(val set: RowSet, val look: String?, val writes: Boolean = false, val at: Long = 0)

    /** The Layers sheet's rows as its taps set them, until the models they wait for come. */
    private val sets = MutableStateFlow<Map<String, Drawn>>(emptyMap())

    /** The key of the model shown ([state]'s); a tap waits while it isn't the look's. */
    @Volatile private var shownKey: String? = null

    /**
     * Taps that came while the look's model hadn't (a tap's acts are the core's, worked out on
     * the model before it): each runs on its row of the next one, in order. Guarded by itself.
     */
    private val queued = ArrayDeque<Pair<String, (RoutineLayerRow) -> LayerAct?>>()

    private val _folded = MutableStateFlow<Set<String>>(emptySet())

    /**
     * The Layers sheet's areas folded away, on this device (what's open is the shell's, as the
     * web keeps it in `ensydo:sidebar-folded`): read with the look, kept at each fold.
     */
    // @feature:habits.sidebar
    val folded: StateFlow<Set<String>> = _folded.asStateFlow()

    /** Folds tapped before the stored ones were read, laid over them once they are (null: read). Guarded by [_folded]. */
    private var foldsBeforeRead: MutableList<String>? = mutableListOf()

    /** Writes the folds one at a time, the newest last. */
    private val folding = Mutex()

    /** Folds area heading [key]'s lists away, or opens them again. */
    fun fold(key: String) {
        val read = synchronized(_folded) {
            _folded.update { it.toggled(key) }
            foldsBeforeRead?.let { it += key } == null
        }
        // Before the stored ones are read, kept once they're laid over them ([foldsRead]).
        if (read) saveFolds()
    }

    private fun saveFolds() {
        viewModelScope.launch(Dispatchers.IO) { folding.withLock { runCatching { looks.saveFolded(_folded.value) } } }
    }

    /** The stored folds read: the taps made meanwhile are laid over them, not lost. */
    private fun foldsRead(stored: Set<String>?) {
        val merged = synchronized(_folded) {
            val taps = foldsBeforeRead ?: return
            foldsBeforeRead = null
            if (stored != null) _folded.value = taps.fold(stored) { s, k -> s.toggled(k) }
            taps.isNotEmpty()
        }
        if (merged) saveFolds()
    }

    private fun Set<String>.toggled(key: String) = if (key in this) this - key else this + key

    /** The page's own groups folded away (the web's `ensydo:habit-categories-folded`), on this device. */
    // @feature:habits.categories
    val groupFolds = KeptFolds(looks::groupsFolded, looks::foldGroup, viewModelScope, Dispatchers.IO)

    /** The Layers sheet's model: the page's, with the rows its last taps set. */
    val layers: StateFlow<RoutineLayersModel?> = combine(_state, sets) { st, set -> (st as? ScreenState.Ready)?.model?.layers?.with(set.mapValues { it.value.set }) }
        .flowOn(Dispatchers.Default)
        .stateIn(viewModelScope, SharingStarted.Eagerly, null)

    init {
        viewModelScope.launch(Dispatchers.Default) {
            // Read off the main thread; a look picked meanwhile wins.
            _look.compareAndSet(null, runCatching { looks.load() }.getOrDefault(PageLook()))
            foldsRead(runCatching { looks.folded() }.getOrNull())
            _look.filterNotNull().distinctUntilChanged().collectLatest { show(key(it)) }
        }
    }

    /** Watches [key] while it's the look's, reading its model at each change. */
    private suspend fun show(key: String) {
        val changes = MutableStateFlow(0L)
        val watch = screens.watch(key) { changes.update { it + 1 } }
        try {
            changes.collectLatest {
                val json = screens.read(key)?.let(::JSONObject)
                val next = try {
                    when (json?.optString("screen")) {
                        null, "loading" -> null
                        "missing" -> ScreenState.Missing
                        else -> ScreenState.Ready(RoutinesModel.parse(json))
                    }
                } catch (e: JSONException) {
                    Log.w(TAG, "the routines page's model didn't parse: ${e::class.simpleName}")
                    ScreenState.Failed
                }
                // Nothing yet for a new key: the last model stays.
                if (next != null) {
                    _state.value = next
                    shownKey = key
                    settle(key, (next as? ScreenState.Ready)?.model?.layers)
                }
            }
        } finally {
            watch.close()
        }
    }

    /** Writes the look one at a time, the newest last. */
    private val saving = Mutex()

    /**
     * Changes the look by [f] and keeps it on this device. Called from the page and, for taps that
     * waited, from [settle]'s thread: a change made meanwhile isn't overwritten, [f] runs again on it.
     */
    private fun change(f: (PageLook) -> PageLook) {
        var changed = false
        _look.update { was ->
            val now = was ?: PageLook()
            val next = f(now)
            changed = next != now
            if (changed) next else was
        }
        if (changed) viewModelScope.launch(Dispatchers.IO) { saving.withLock { runCatching { _look.value?.let(looks::save) } } }
    }

    /** The view switch: shows [view] and keeps it on this device. */
    fun setView(view: RoutinesView) = change { it.copy(view = view) }

    /** The table's Days choice: that many days, and keeps it on this device. */
    fun setDays(days: RoutinesDays) = change { it.copy(days = days) }

    /** The View menu's Group by: by category or by list, kept on this device. */
    fun setBy(by: RoutinesGroupBy) = change { it.copy(by = by) }

    /** A new category is on its way: grouped by lists, or with only some categories shown, its heading and the name to type wouldn't be there. */
    fun showNewCategory() = change { it.copy(by = RoutinesGroupBy.Category, solo = SoloChange("cat", emptyList(), emptyList()).apply(it.solo)) }

    /** The View menu's Description: the cards show their descriptions, kept on this device. */
    fun setDescriptions(on: Boolean) = change { it.copy(descriptions = on) }

    /** Relevant today, on this device. */
    fun setTodayOnly(on: Boolean) = change { it.copy(todayOnly = on) }

    /**
     * A switch's tap, Show only this, solo, Show all or Hide all, as the core worked it out: the
     * synced rows to the core (`habitsHidden`), the solos and kinds into this device's look.
     */
    fun act(act: LayerAct) {
        synchronized(queued) {
            queued.clear()
            send(act)
        }
        // Show only this, Show all, Hide all: every row the model's again.
        sets.value = emptyMap()
    }

    private fun send(act: LayerAct) {
        if (act.writes) {
            val now = System.currentTimeMillis()
            screens.send {
                JSONObject().put("feature", "routine").put("event", "shown").put("now", now)
                    .put("changes", JSONObject().put("show", JSONArray(act.show)).put("hide", JSONArray(act.hide)))
            }
        }
        change { it.after(act) }
    }

    private fun waiting() = shownKey != key(_look.value ?: PageLook())

    /** Row [key] as the newest model has it (the sheet may not have drawn that model yet). */
    private fun model(key: String) = (_state.value as? ScreenState.Ready)?.model?.layers?.row(key)

    private fun RoutineLayersModel.row(key: String) = (kinds + categories + lists).firstOrNull { it.key == key }

    /**
     * Row [key]'s tap, drawn as [set] at once: [run] picks its act on the row of the model of
     * the look, now, or once that model comes ([queued]). It's sent even when that model already
     * shows it: the model may be one from before the last tap, and an act only changes (showing a
     * shown row changes nothing).
     */
    private fun tap(key: String, set: RowSet, run: (RoutineLayerRow) -> LayerAct?) {
        // Checked and sent under the queue's lock, as [settle] sends the waiting ones: a tap can't
        // get ahead of one that waited before it. The lock is held across send() on purpose: it
        // only hands the event to the core (and changes the look), and a tap that took the lock
        // between a waiting tap's dequeue and its send would be sent first (hide, then show, sent
        // as show, then hide).
        synchronized(queued) {
            if (queued.isEmpty() && !waiting()) {
                val row = (_state.value as? ScreenState.Ready)?.model?.layers?.row(key) ?: return
                sent(key, set, run(row))
            } else {
                queued.addLast(key to run)
                sets.update { it + (key to Drawn(set, null)) }
            }
        }
    }

    /** Sends [key]'s [act] (under the queue's lock). */
    private fun sent(key: String, set: RowSet, act: LayerAct?) {
        if (act == null) {
            // Drawn as tapped while a later tap on it still waits.
            if (queued.none { it.first == key }) sets.update { it - key }
            return
        }
        send(act)
        val look = key(_look.value ?: PageLook())
        // A later tap on it that waits keeps its drawing.
        if (queued.none { it.first == key }) sets.update { it + (key to Drawn(set, look, act.writes, System.currentTimeMillis())) }
    }

    /**
     * [key]'s model came: the rows tapped for it are its own again (once it agrees, for a write,
     * or after a while: what the core made of it is what's shown), and the taps that waited for
     * it run, until one changes the look again.
     */
    private fun settle(key: String, l: RoutineLayersModel?) {
        val now = System.currentTimeMillis()
        sets.update { s ->
            s.filterNot { (k, d) ->
                d.look == key && (!d.writes || now - d.at > SETTLE_MS || l?.agrees(mapOf(k to d.set))?.isNotEmpty() == true)
            }
        }
        if (l == null) return
        // Each sent under the lock it's taken off the queue under, so a new tap waits for it.
        synchronized(queued) {
            while (queued.isNotEmpty() && !waiting()) {
                val (row, run) = queued.removeFirst()
                val set = sets.value[row]?.set ?: RowSet()
                sent(row, set, l.row(row)?.let(run))
            }
        }
    }

    /**
     * A tap on [row]: shown, it hides; hidden, it shows. Shown as the last tap set it, else as
     * the newest model has it: the sheet may not have drawn either yet (a quick second tap).
     */
    fun toggle(row: RoutineLayerRow) {
        val set = sets.value[row.key]?.set
        val want = !(set?.shown ?: model(row.key)?.shown ?: row.shown)
        tap(row.key, RowSet(shown = want, soloed = set?.soloed)) { r -> if (want) r.show else r.hide }
    }

    /**
     * Shows rows [keys] again where they're off (a routine's All routines: `habits.svelte.ts`
     * `showAll`'s `setMany`), each as a tap on it would, once the page's switches are there.
     */
    fun showRows(keys: List<String>) {
        viewModelScope.launch {
            val l = layers.first { it != null } ?: return@launch
            for (k in keys) (l.kinds + l.categories + l.lists).firstOrNull { it.key == k && !it.shown }?.let(::toggle)
        }
    }

    /** [row]'s solo button, soloed as the last tap set it (as [toggle]). */
    fun solo(row: RoutineLayerRow) {
        val set = sets.value[row.key]?.set
        val want = !(set?.soloed ?: model(row.key)?.soloed ?: row.soloed)
        tap(row.key, RowSet(shown = set?.shown, soloed = want)) { r -> if (want) r.solo else r.unsolo }
    }

    companion object {
        private const val TAG = "EnsydoRoutines"

        /** How long a write's row is drawn as tapped when its model says otherwise (ms). */
        private const val SETTLE_MS = 2_000L

        /** The page's key for [view] alone (the table's is the route's own). */
        fun key(view: RoutinesView): String = key(PageLook(view))

        /** The page's key for [look]: only what isn't the default. */
        fun key(look: PageLook): String {
            val l = JSONObject()
            if (look.view != RoutinesView.Table) l.put("view", look.view.core)
            // Only the table has days: the other views' keys stay as they are.
            else if (look.days != RoutinesDays.Auto) l.put("days", look.days.core)
            if (look.solo.isNotEmpty()) l.put("solo", JSONArray(look.solo))
            if (look.kindsHidden.isNotEmpty()) l.put("kindsHidden", JSONArray(look.kindsHidden))
            if (look.todayOnly) l.put("todayOnly", true)
            if (look.by != RoutinesGroupBy.Category) l.put("by", look.by.core)
            if (look.descriptions) l.put("descriptions", true)
            return JSONObject().put("screen", "routines").apply { if (l.length() > 0) put("look", l) }.toString()
        }
    }
}

/** Where this device keeps the Routines page's look (the web's `prefs`, not synced). Read and written off the main thread. */
interface RoutinesViewStore {
    fun load(): PageLook

    fun save(look: PageLook)

    /** The Layers sheet's areas folded away (the web's `ensydo:sidebar-folded`, not synced). */
    fun folded(): Set<String> = emptySet()

    fun saveFolded(folded: Set<String>) = Unit

    /** The page's groups folded away, by their key (the web's `ensydo:habit-categories-folded`, not synced). */
    fun groupsFolded(): Set<String> = emptySet()

    fun foldGroup(key: String, folded: Boolean) = Unit

    /** Keeps nothing: the defaults (a test, a preview). */
    object None : RoutinesViewStore {
        override fun load() = PageLook()

        override fun save(look: PageLook) = Unit
    }

    companion object {
        /** The app's SharedPreferences. */
        fun prefs(context: Context): RoutinesViewStore = object : RoutinesViewStore {
            private val prefs by lazy { context.getSharedPreferences("routines", Context.MODE_PRIVATE) }

            private fun list(key: String): List<String> =
                prefs.getString(key, null)?.split(',')?.filter { it.isNotEmpty() } ?: emptyList()

            override fun load() = PageLook(
                view = RoutinesView.of(prefs.getString("view", null)),
                days = RoutinesDays.of(prefs.getString("days", null)),
                solo = list("solo"),
                kindsHidden = list("kindsHidden"),
                todayOnly = prefs.getBoolean("todayOnly", false),
                by = RoutinesGroupBy.of(prefs.getString("by", null)),
                descriptions = prefs.getBoolean("descriptions", false),
            )

            override fun save(look: PageLook) {
                prefs.edit()
                    .putString("view", look.view.core)
                    .putString("days", look.days.core)
                    .putString("solo", look.solo.joinToString(","))
                    .putString("kindsHidden", look.kindsHidden.joinToString(","))
                    .putBoolean("todayOnly", look.todayOnly)
                    .putString("by", look.by.core)
                    .putBoolean("descriptions", look.descriptions)
                    .apply()
            }

            override fun folded() = list("folded").toSet()

            override fun saveFolded(folded: Set<String>) {
                prefs.edit().putString("folded", folded.joinToString(",")).apply()
            }

            override fun groupsFolded() = list("groups-folded").toSet()

            override fun foldGroup(key: String, folded: Boolean) {
                val now = groupsFolded()
                prefs.edit().putString("groups-folded", (if (folded) now + key else now - key).joinToString(",")).apply()
            }
        }
    }
}

/**
 * What a page with routines on it does with them ([RoutineLayer]): check-ins and how they ended,
 * a routine's details and their ⋯ menu, Move, Share and Join. The Routines page's, a list's and
 * Today's: each has its own, scoped to its route.
 */
class RoutineLayerViewModel(internal val screens: ScreenSource, shareAsks: ShareAsks? = null) : ViewModel() {
    /** Share's asks: the app's one queue ([ShareAsks]), else this view model's own (a test's). */
    private val shareAsks = shareAsks ?: ShareAsks(screens, viewModelScope)

    /** How check-ins ended: the sheets to open and the toasts to show (parsed off the main thread). */
    val checkins: Flow<CheckinEnd> = screens.checkins.mapNotNull(CheckinEnd::parse).flowOn(Dispatchers.Default)

    /** A tap on routine [id]'s [date]: the core works out what it writes. */
    fun checkin(id: String, date: String, tap: Tap) = screens.checkin(id, date, tap)

    /** The ⋯ menu's Archive, Restore and Delete, and their toasts' Undo. */
    fun set(id: String, set: RoutineSet) = screens.setRoutine(id, set)

    /** Files a routine in a category (null: out of its own), from its ⋯, Move to category… or a drag. */
    fun file(id: String, category: String?) = screens.fileRoutine(id, category)

    /** Its description, typed in place in the details: the core makes it one line. */
    // @feature:habits.description
    fun describe(id: String, description: String, was: String) = screens.describeRoutine(id, description, was)

    /** Stop watching or Leave routine. */
    fun leave(id: String) = screens.leaveRoutine(id)

    /** A category heading's write (New category, its ⋯ menu, its name field) and a delete's Undo: the core works out the order. */
    // @feature:habits.categories
    fun category(act: CategoryAct) = screens.categoryAct(act)

    /** The Routines page's category headings: which ⋯ is open and which name is being typed, kept across rotation. */
    val categories = CategoryMenus(::category)

    /** The categories this page added (the core's new ids), parsed off the main thread: the page opens their names to type. */
    val categoriesAdded: Flow<String> = screens.checkins.mapNotNull { (CheckinEnd.parse(it) as? CheckinEnd.CategoryAdded)?.id }.flowOn(Dispatchers.Default)

    /** The ⋯ menu's Move to a list…: its sheet while it's open, and the move ([list] null: Only me). */
    fun moveSheet(id: String, pick: MovePick?) = RoutineMoveViewModel(screens, id, pick)

    fun move(id: String, list: String?, mode: String) = screens.moveRoutine(id, list, mode)

    /** The day a sheet shows, while it's open. */
    fun day(id: String, date: String) = RoutineDayViewModel(screens, id, date)

    private val _adds = MutableSharedFlow<DayAsk>(extraBufferCapacity = 1)

    /** The Add sheets asked for from the page (a hold on a check), for the layer to open. */
    val adds: Flow<DayAsk> = _adds.asSharedFlow()

    /** Opens routine [id]'s Add sheet for [date] (a hold on a card's or a line's check). */
    fun add(id: String, date: String) {
        _adds.tryEmit(DayAsk(id, date, DaySheet.Add))
    }

    /** How Share ended, and its asks answered (parsed off the main thread). */
    val shares: Flow<ShareEnd> = screens.checkins.mapNotNull(ShareEnd::parse).flowOn(Dispatchers.Default)

    /** What Share asked about (a key that changed, an address with no account), in order: the first one's dialog shows. Kept across rotation. */
    val asks: StateFlow<List<ShareAsk>> get() = shareAsks.asks

    private val _draft = MutableStateFlow<ShareDraft?>(null)

    /** The open Share sheet's picks, way and In a list's pick (null: none open). Kept across rotation. */
    val draft: StateFlow<ShareDraft?> = _draft.asStateFlow()

    /** The Share sheet of routine [id] opens (as it was, when it's that one's already). */
    fun openShare(id: String) = _draft.update { d -> d?.takeIf { it.id == id } ?: ShareDraft(id) }

    /** The open Share sheet's draft changes. */
    fun editShare(change: (ShareDraft) -> ShareDraft) = _draft.update { d -> d?.let(change) }

    /** The Share sheet closes: the next one starts afresh. */
    fun closeShare() = _draft.update { null }

    /** A routine's Share sheet for these picks and mode while it shows. */
    fun shareSheet(id: String, picks: List<SharePick>?, mode: String?) = RoutineShareViewModel(screens, id, picks, mode)

    /** Share, as the sheet is: [local] when the profile has no account. */
    fun share(id: String, picks: List<SharePick>, mode: String, widen: Boolean, local: Boolean) = screens.shareRoutine(id, picks, mode, widen, local)

    /** The first ask answered: [yes] sends the invitation again (trusted or emailed); either way the next one shows. */
    fun answer(ask: ShareAsk, yes: Boolean) = shareAsks.answer(ask, yes)

    /** A routine's month while its details show: [month] (`YYYY-MM`), null for today's. */
    fun month(id: String, month: String?) = RoutineMonthViewModel(screens, id, month)

    /** A routine's details while its sheet shows. */
    fun details(id: String) = RoutineViewModel(screens, id)

    /** Join (or leave) an Each-of-us routine (`joinHabit`): the core writes it. */
    // @feature:habits.in-list
    fun join(id: String, join: Boolean = true) {
        val now = System.currentTimeMillis()
        screens.send { JSONObject().put("feature", "routine").put("event", "join").put("id", id).put("join", join).put("now", now) }
    }
}

/** The open Share sheet of routine [id]: its [picks], the [way] picked (null: the core's `opens`) and In a list's [place]. */
@androidx.compose.runtime.Immutable
data class ShareDraft(val id: String, val picks: SharePicks = SharePicks(), val way: ShareWay? = null, val place: MovePick? = null)

/** A routine's month calendar: the core's `{"screen":"routineMonth","id":…,"month":…}`. */
class RoutineMonthViewModel(screens: ScreenSource, id: String, month: String?) : ScreenViewModel<RoutineMonthModel>(screens, key(id, month)) {
    override fun parse(json: JSONObject) = RoutineMonthModel.parse(json)

    companion object {
        fun key(id: String, month: String?): String = JSONObject().put("screen", "routineMonth").put("id", id)
            .apply { if (month != null) put("month", month) }.toString()
    }
}

/** A routine's details: the core's `{"screen":"routine","id":…}`, watched while its sheet is open. */
class RoutineViewModel(screens: ScreenSource, id: String) : ScreenViewModel<RoutineDetailsModel>(screens, key(id)) {
    override fun parse(json: JSONObject) = RoutineDetailsModel.parse(json)

    companion object {
        fun key(id: String): String = JSONObject().put("screen", "routine").put("id", id).toString()
    }
}

/**
 * Share's asks (a key that changed, an address with no account), queued once for the app: every
 * page with routines has a [RoutineLayerViewModel], and those of the pages under the top one live
 * on, so each keeping its own queue would ask again, and a second Yes would invite twice. The
 * app's view model holds the one ([com.ensydo.nativeapp.AppViewModel.shareAsks]), collecting in
 * [scope] from the start, so no Share's end is missed.
 */
class ShareAsks(private val screens: ScreenSource, scope: CoroutineScope) {
    private val _asks = MutableStateFlow(listOf<ShareAsk>())

    /** In order: the first one's dialog shows. */
    val asks: StateFlow<List<ShareAsk>> = _asks.asStateFlow()

    init {
        scope.launch {
            screens.checkins.mapNotNull(ShareEnd::parse).flowOn(Dispatchers.Default).collect { end ->
                if (end.asks.isNotEmpty()) _asks.update { it + end.asks }
            }
        }
    }

    /** The first ask answered: [yes] sends the invitation again (trusted or emailed); either way the next one shows. */
    fun answer(ask: ShareAsk, yes: Boolean) {
        var was = false
        _asks.update { all ->
            was = all.firstOrNull() == ask
            if (was) all.drop(1) else all
        }
        // Answered once: a second tap on a dialog that's going doesn't send it again.
        if (yes && was) screens.answer(ask)
    }
}
