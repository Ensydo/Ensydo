package com.ensydo.nativeapp.ui

import android.content.Context
import android.content.SharedPreferences
import androidx.compose.runtime.Composable
import androidx.compose.runtime.Immutable
import androidx.compose.runtime.compositionLocalOf
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.ExperimentalCoroutinesApi
import kotlinx.coroutines.SupervisorJob
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.asStateFlow
import kotlinx.coroutines.flow.updateAndGet
import kotlinx.coroutines.launch

/**
 * A look or feature in the making, off until it's decided or done (the web's `devFlag`,
 * dev-flags.svelte.ts): a switch in Settings › Developer, on this device only. [name] is what it's
 * stored under and its row's tag (`dev-<name>`), [task] the task it belongs to. English only.
 * With [options] (short names: "A", "B") it's a choice between looks, Off first: [devPick] says which.
 * With [range] it's a number on a slider ([DevState.value]), off: the usual one ([usual], in [unit]).
 * [within]: it's listed only while that switch has one of these options.
 */
@Immutable
data class DevSwitch(
    val name: String,
    val label: String,
    val desc: String,
    val task: String,
    val options: List<String> = emptyList(),
    val range: IntRange? = null,
    val usual: Int = 0,
    val unit: String = "",
    val within: Pair<DevSwitch, List<String>>? = null,
)

/**
 * Every switch, in the order Settings › Developer lists them. A new one is a `val` here and a line
 * in [all]; read it where the UI branches with `devOn(DevSwitches.Foo)`. Done or dropped: remove
 * it with its `devOn` checks (its stored value is ignored then).
 */
object DevSwitches {
    val BarTrial = DevSwitch(
        "bar-trial",
        "New navigation",
        "Inbox, Today, Upcoming, Routines and Browse in the bar, search in every page's header. " +
            "Routines as circles in Today, the week and the calendar in Upcoming, both as tiles in Browse too",
        "6mdGTUh4",
    )

    /** The bar without its places' names ([BarShape.labels]). */
    val BarLabels = DevSwitch(
        "bar-labels",
        "Hide labels in the bottom bar",
        "Only the icons. TalkBack still reads the names; the places a sideways slide brings in keep theirs.",
        "hSfZJSYr",
    )

    /** The bar's height in dp ([barShape]); off: the usual one. */
    val BarHeight = DevSwitch(
        "bar-height",
        "Height of the bottom bar",
        "The + keeps its size and moves along. With labels, large text keeps it from going as low.",
        "hSfZJSYr",
        range = Bar.LOWEST.value.toInt()..Bar.TALLEST.value.toInt(),
        unit = " dp",
    )

    /** How bottom sheets look and move between their pages ([SheetLook], in its order). */
    val Sheets = DevSwitch(
        "sheets",
        "Bottom sheets",
        "A: rows in groups. B: quiet, as on the web. C: tiles on top. D and E: C, with everything in the task's ⋯ at once and the usual days and priorities one tap each (D in the desktop menu's order, E the quick rows first, F as D with the rest behind More). In the task card's ⋯ and date, and a routine's ⋯.",
        "asbqt29T",
        listOf("A", "B", "C", "D", "E", "F"),
    )

    /** The list pages' header: large and flat (ui/ListHeader.kt); D to F are the owner's, in its three ways to scroll (ui/SunkHeader.kt). */
    val ListHeader = DevSwitch(
        "list-header",
        "List header",
        "The filters are in the header too. D, E and F are A and C combined: darker than the page (set how much below), only the icon in the list's colour. " +
            "Scrolling, D turns into the island as far as you scroll, E scrolls away, F stays and the list goes under it. " +
            "Before them, scrolling away: A: a tint to the screen's edges, the title on its own line. B: one solid card in the list's colour. C: a centred card, icon over title.",
        "P8CiNqqg",
        options = listOf("A", "B", "C", "D", "E", "F"),
    )

    /** How dark the header of D to F is, in % towards black, in either theme, and how much of the list's colour is in it ([sunkSurface]). */
    val HeaderDarkDay = DevSwitch("list-header-dark-light", "List header: how dark, light theme", "How much darker than the page D, E and F are.", "o3HRW6TE", range = 0..40, usual = 7, unit = " %", within = ListHeader to SUNK)
    val HeaderDarkNight = DevSwitch("list-header-dark-dark", "List header: how dark, dark theme", "The same in the dark theme.", "o3HRW6TE", range = 0..90, usual = 30, unit = " %", within = ListHeader to SUNK)
    val HeaderTint = DevSwitch(
        "list-header-tint",
        "List header: the list's colour",
        "How much of it is in the background. Text and the clock always stay readable, so the strongest settings may look alike.",
        "o3HRW6TE",
        range = 0..60,
        unit = " %",
        within = ListHeader to SUNK,
    )

    /** Lists as groups of rounded rows (ui/ListGroups.kt). */
    val ListGroups = DevSwitch(
        "list-groups",
        "List groups",
        "Each section is a rounded group. " +
            "A: segments tinted in the list's colour, the heading above. B: the heading caps the group in a deeper tint. C: one unbroken surface with hairlines. D: no colour, white on a grey page (lighter grey in the dark).",
        "P8CiNqqg",
        options = listOf("A", "B", "C", "D"),
    )

    /** Layers and pages follow the back gesture (ui/BackPeek.kt); the web has none. */
    val PredictiveBack = DevSwitch(
        "predictive-back",
        "Predictive back",
        "While you swipe back, the open card, search and pages shrink under your finger and show what's below.",
        "8Etc6fBo",
    )

    /**
     * Sync in the background and instant updates (reminders.push-choice): a periodic job syncs
     * while the app is closed, tells the server the reminders' schedule and sets the alarms again
     * (reminders/BackgroundSync.kt); a UnifiedPush wake starts it at once, chosen in On this
     * phone (push/Wake.kt). Off until FCM is built too.
     */
    val BackgroundSync = DevSwitch(
        "background-sync",
        "Sync in the background",
        "Every 15 minutes, with a network, a job syncs while the app is closed, sends the reminders' schedule and sets the alarms again; a UnifiedPush wake starts it at once (Settings › Notifications › On this phone). Not yet: Google Play (FCM).",
        "a1jkqT0O",
    )

    val all: List<DevSwitch> = listOf(BarTrial, BarLabels, BarHeight, Sheets, ListHeader, HeaderDarkDay, HeaderDarkNight, HeaderTint, ListGroups, PredictiveBack, BackgroundSync)
}

/**
 * This device's Developer: whether Settings lists it ([shown]), and what is [on]: a switch's name,
 * or `<name>=<option>` for one with options, `<name>=<number>` for one with a range.
 */
@Immutable
data class DevState(val shown: Boolean = false, val on: Set<String> = emptySet()) {
    fun isOn(switch: DevSwitch) = when {
        switch.range != null -> value(switch) != null
        switch.options.isEmpty() -> switch.name in on
        else -> pick(switch) != null
    }

    /** The option picked for [switch], one it still has; null: off. */
    fun pick(switch: DevSwitch): String? = switch.options.firstOrNull { "${switch.name}=$it" in on }

    /** [switch] on or off; one with options: its first. */
    fun with(switch: DevSwitch, isOn: Boolean) = copy(on = without(switch) + if (isOn) setOf(switch.options.firstOrNull()?.let { "${switch.name}=$it" } ?: switch.name) else emptySet())

    /** [option] picked for [switch], null: off. */
    fun with(switch: DevSwitch, option: String?) = copy(on = without(switch) + setOfNotNull(option?.let { "${switch.name}=$it" }))

    /** The number set for [switch], within its range; null: off. */
    fun value(switch: DevSwitch): Int? {
        val range = switch.range ?: return null
        return on.firstOrNull { it.startsWith("${switch.name}=") }?.substringAfter('=')?.toIntOrNull()?.coerceIn(range)
    }

    /** Whether Settings lists [switch] now ([DevSwitch.within]). */
    fun lists(switch: DevSwitch) = switch.within?.let { (of, options) -> pick(of) in options } ?: true

    /** [value] set for [switch], null: off. */
    fun withValue(switch: DevSwitch, value: Int?) = with(switch, value?.toString())

    private fun without(switch: DevSwitch) = on.filterNot { it == switch.name || it.startsWith("${switch.name}=") }.toSet()
}

/** The switches as the screens see them; all off in previews and tests that don't provide any. */
val LocalDev = compositionLocalOf { DevState() }

/** Whether [switch] is on, on this device. */
@Composable
fun devOn(switch: DevSwitch): Boolean = LocalDev.current.isOn(switch)

/** The option picked for [switch] on this device (one of its [DevSwitch.options]); null: off, today's look. */
@Composable
fun devPick(switch: DevSwitch): String? = LocalDev.current.pick(switch)

/** The number set for [switch] on this device, else its usual one. */
@Composable
fun devValue(switch: DevSwitch): Int = LocalDev.current.let { it.value(switch) ?: switch.usual }

/**
 * This device's [DevState], kept in the SharedPreferences "developer". Read and written off the
 * main thread, as [AppearanceStore]: [state] is null until it has been read, a change applies at
 * once and is written after.
 */
class DevStore(private val prefs: () -> SharedPreferences) {
    private val _state = MutableStateFlow<DevState?>(null)
    val state: StateFlow<DevState?> = _state.asStateFlow()

    @OptIn(ExperimentalCoroutinesApi::class)
    private val disk = CoroutineScope(SupervisorJob() + Dispatchers.IO.limitedParallelism(1))

    /** Reads it once (a later call does nothing); a change made meanwhile wins. */
    fun load() {
        disk.launch {
            if (_state.value != null) return@launch
            val read = runCatching {
                prefs().let { DevState(it.getBoolean(SHOWN, false), it.getStringSet(ON, null).orEmpty().toSet()) }
            }.getOrDefault(DevState())
            _state.compareAndSet(null, read)
        }
    }

    /** Lists Developer in Settings, or hides it; hidden, the switches stay as they are (the web's five taps). */
    fun toggleShown() = update { it.copy(shown = !it.shown) }

    fun update(by: (DevState) -> DevState) {
        val next = _state.updateAndGet { by(it ?: DevState()) } ?: return
        disk.launch { prefs().edit().putBoolean(SHOWN, next.shown).putStringSet(ON, next.on).commit() }
    }

    companion object {
        const val PREFS = "developer"
        const val SHOWN = "shown"
        const val ON = "on"

        @Volatile
        private var app: DevStore? = null

        /**
         * Whether [switch] is on on this device, read from the disk now: for code that runs
         * without the activity (a background job). Off the main thread.
         */
        fun onNow(context: Context, switch: DevSwitch): Boolean {
            com.ensydo.nativeapp.core.OffMain.check("DevStore.onNow")
            val on = context.getSharedPreferences(PREFS, Context.MODE_PRIVATE).getStringSet(ON, null).orEmpty().toSet()
            return DevState(on = on).isOn(switch)
        }

        /** The app's one store (the activity reads it at start; Settings changes it). */
        fun of(context: Context): DevStore = app ?: synchronized(this) {
            app ?: context.applicationContext.let { c -> DevStore { c.getSharedPreferences(PREFS, Context.MODE_PRIVATE) }.also { app = it } }
        }
    }
}
