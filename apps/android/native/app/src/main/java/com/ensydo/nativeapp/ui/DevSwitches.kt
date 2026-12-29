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
 * [listed]: when Settings lists it, if not always. [group]: the heading it's listed under, after
 * the ones without. [defaultOn]: an on/off switch that's on until it's turned off here (kept as
 * `<name>=off`): a feature that's on for everyone, with a way to turn it off for now.
 * [usualPick]: the same for a choice: this option is what everyone has until another, or Off, is
 * picked here.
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
    val listed: ((DevState) -> Boolean)? = null,
    val group: String? = null,
    val defaultOn: Boolean = false,
    val usualPick: String? = null,
)

/**
 * Every switch, in the order Settings › Developer lists them. A new one is a `val` here and a line
 * in [all]; read it where the UI branches with `devOn(DevSwitches.Foo)`. Done or dropped: remove
 * it with its `devOn` checks (its stored value is ignored then).
 */
object DevSwitches {
    /** A button over the app that opens Settings › Developer (ui/DevQuick.kt). */
    val QuickAccess = DevSwitch(
        "quick-access",
        "Quick access over the app",
        "A small round button over every screen opens this page where you left it; another tap goes back. Drag it to where it's out of the way.",
        "V0rpCec4",
    )

    val BarTrial = DevSwitch(
        "bar-trial",
        "New navigation",
        "Inbox, Today, Upcoming, Routines and Browse in the bar, search in every page's header. " +
            "Routines as circles in Today, the week and the calendar in Upcoming, both as tiles in Browse too",
        "6mdGTUh4",
        defaultOn = true,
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

    /** Between the current place's background and the pill's edge, in dp, the same on all sides ([BarShape.gap]); off: the usual one. */
    val BarGap = DevSwitch(
        "bar-gap",
        "Bottom bar: gap around the active item",
        "From its background to the bar's edge, the same above, below and at both ends. With labels, large text or a low bar leaves less room for it.",
        "GaPaRNXq",
        range = 0..Bar.WIDEST_GAP.value.toInt(),
        unit = " dp",
    )

    /** How high Browse opens, in percent of the screen ([browseHalf]). */
    val BrowseHeight = DevSwitch(
        "browse-height",
        "How high Browse opens",
        "Pull it up for the rest. Large text and small screens keep it from going as low.",
        "XZb9lxV5",
        range = 40..60,
        usual = 50,
        unit = " %",
        listed = { it.isOn(BarTrial) },
    )

    /** How bottom sheets look and move between their pages ([SheetLook], in its order). */
    val Sheets = DevSwitch(
        "sheets",
        "Bottom sheets",
        "A: rows in groups. B: quiet, as on the web. C: tiles on top. D and E: C, with everything in the task's ⋯ at once and the usual days and priorities one tap each (D in the desktop menu's order, E the quick rows first, F as D with the rest behind More). In the task card's ⋯ and date, and a routine's ⋯.",
        "asbqt29T",
        options = listOf("A", "B", "C", "D", "E", "F"),
        usualPick = "F",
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
        usualPick = "F",
    )

    /** How dark the header of D to F is, in % towards black, in either theme, and how much of the list's colour is in it ([sunkSurface]). */
    val HeaderDarkDay = DevSwitch("list-header-dark-light", "List header: how dark, light theme", "How much darker than the page D, E and F are.", "o3HRW6TE", range = 0..40, usual = 5, unit = " %", listed = { sunk(it.pick(ListHeader)) })
    val HeaderDarkNight = DevSwitch("list-header-dark-dark", "List header: how dark, dark theme", "The same in the dark theme.", "o3HRW6TE", range = 0..90, usual = 20, unit = " %", listed = { sunk(it.pick(ListHeader)) })
    val HeaderTint = DevSwitch(
        "list-header-tint",
        "List header: the list's colour",
        "How much of it is in the background. Text and the clock always stay readable, so the strongest settings may look alike.",
        "o3HRW6TE",
        range = 0..60,
        unit = " %",
        listed = { sunk(it.pick(ListHeader)) },
    )

    /** How strong the ground of the buttons beside the title of D to F is, in either theme ([sunkButton]). */
    val HeaderButtonDay = DevSwitch(
        "list-header-button-light",
        "List header: button background, light theme",
        "D, E and F. 100: white. Lower: closer to the usual header's colour. 0: none, only the icons. How dark the header is doesn't make them darker; on a lighter one they get a soft shadow.",
        "o3HRW6TE",
        range = 0..100,
        usual = 100,
        unit = " %",
        listed = { sunk(it.pick(ListHeader)) },
    )
    val HeaderButtonNight = DevSwitch(
        "list-header-button-dark",
        "List header: button background, dark theme",
        "The same in the dark theme, where 100 is a little lighter than the usual header. On a strongly coloured one the soft shadow does it.",
        "o3HRW6TE",
        range = 0..200,
        usual = 100,
        unit = " %",
        listed = { sunk(it.pick(ListHeader)) },
    )

    /** Off: no shadow round the buttons, tabs and chips of D to F, at the top or in the island ([sunkTones]). */
    val HeaderButtonShadow = DevSwitch(
        "list-header-button-shadow",
        "List header: button shadow",
        "D, E and F. The soft shadow the buttons get on a light or strongly coloured header. Off: none, at the top and in the island.",
        "nmQasenk",
        defaultOn = true,
        listed = { sunk(it.pick(ListHeader)) },
    )

    /** The largest title in D to F, in sp ([HeadSize]); the header's height goes with it. */
    val HeaderTitle = DevSwitch(
        "list-header-title",
        "List header: largest title size",
        "D, E and F, on every page. A longer title gets smaller letters, down to 18, before it is cut. Icon and buttons keep their size.",
        "o3HRW6TE",
        range = 18..40,
        usual = 30,
        unit = " sp",
        listed = { sunk(it.pick(ListHeader)) },
    )

    /** From the screen's edge to what's in a list's rows, in dp ([listMargin]). */
    val ListMargin = DevSwitch(
        "list-margin",
        "Task lists: side margin",
        "The room between the rows and the left and right screen edge, on every page with a list and in the search. The header and boards stay as they are.",
        "nmQasenk",
        range = 16..32,
        usual = 16,
        unit = " dp",
    )

    /** The jump menu's button over the + instead of beside it ([com.ensydo.nativeapp.screens.board.jumpSpot]). */
    val JumpAbovePlus = DevSwitch(
        "jump-above-plus",
        "Quick scroll above the +",
        "The round button that scrolls to the top, the bottom or a section stands right above the +, not on its left. Phones only.",
        "Krb6GrPs",
    )

    /** What shows of the list behind the header that stays ([ThroughLook]), or its lower edge straight. */
    val HeaderThrough = DevSwitch(
        "list-header-through",
        "List header F: the list behind it",
        "A: see-through. B: glass, see-through and blurred. C: the header has no lower edge, rows fade out under its title. D: C with glass. How clear and how blurred: the glass sliders below. " +
            "E: not see-through, its lower edge straight across the screen instead of round at the corners.",
        "6XKp4yOX",
        options = listOf("A", "B", "C", "D", "E"),
        listed = { it.pick(ListHeader) == SUNK_STAYS },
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

    /** The items of groups D, in either theme: darker or lighter than usual, and how much of the list's colour is in them ([ItemTone]). */
    val ItemDay = DevSwitch("group-item-light", "List groups D: how dark the items are, light theme", "White usually.", "6XKp4yOX", range = 0..30, unit = " %", listed = { it.pick(ListGroups) == "D" })
    val ItemDayTint = DevSwitch("group-item-light-tint", "List groups D: the list's colour in the items, light theme", "A list without a colour stays grey. Text always stays readable.", "6XKp4yOX", range = 0..40, unit = " %", listed = { it.pick(ListGroups) == "D" })
    val ItemNight = DevSwitch("group-item-dark", "List groups D: how light the items are, dark theme", "Below 0 they're darker than usual.", "6XKp4yOX", range = -40..25, unit = " %", listed = { it.pick(ListGroups) == "D" })
    val ItemNightTint = DevSwitch("group-item-dark-tint", "List groups D: the list's colour in the items, dark theme", "The same in the dark theme.", "6XKp4yOX", range = 0..40, unit = " %", listed = { it.pick(ListGroups) == "D" })

    /** How the header's island and the bottom bar are set apart from the rows ([IslandLook]). */
    val Islands = DevSwitch(
        "islands",
        "Islands: how they stand out",
        "The header's island and the bottom bar. A: another tone, no shadow. B: a soft, wide shadow. C: a strong shadow. D: tone and soft shadow. " +
            "E: no shadow, the page's colour rises behind them and the rows fade into it. F: E with the soft shadow.",
        "6XKp4yOX",
        options = listOf("A", "B", "C", "D", "E", "F"),
    )

    /** They don't step back to 40 % while a finger scrolls ([steppedBack]). */
    val IslandsSolid = DevSwitch("islands-solid", "Islands stay as they are while scrolling", "Otherwise they turn see-through while your finger moves the list.", "6XKp4yOX")

    val GlassIslands = DevSwitch("glass-islands", "Glass islands", "The header's island and the bottom bar let the list through, blurred (Android 12 and later).", "6XKp4yOX")
    val GlassSheets = DevSwitch("glass-sheets", "Glass sheets", "The same for bottom sheets. They show the page as it was when they opened.", "6XKp4yOX")
    val GlassClear = DevSwitch(
        "glass-clear",
        "Glass: how clear",
        "Text stays readable over other text: quiet text gets stronger, and past a point it gets no clearer. Over a large picture it may not.",
        "6XKp4yOX",
        range = 0..80,
        usual = 50,
        unit = " %",
        listed = ::glassy,
    )
    val GlassBlur = DevSwitch(
        "glass-blur",
        "Glass: how blurred",
        "At 0 it's only see-through. Android 11 and older can't blur: there it's nearly solid instead.",
        "6XKp4yOX",
        range = 0..40,
        usual = 20,
        unit = " dp",
        listed = ::glassy,
    )

    private fun glassy(d: DevState) = d.isOn(GlassIslands) || d.isOn(GlassSheets) || HeaderThrough.let { d.lists(it) && d.pick(it) in listOf("A", "B", "D") }

    /** Layers and pages follow the back gesture (ui/BackPeek.kt); the web has none. */
    val PredictiveBack = DevSwitch(
        "predictive-back",
        "Predictive back",
        "While you swipe back, the open card, search and pages shrink under your finger and show what's below.",
        "8Etc6fBo",
    )

    /** A style of [choice] with the sliders it shares with the others: all but Slide, which has its own, and Signal, which has none. */
    private fun shares(choice: DevSwitch): (DevState) -> Boolean = { d -> d.pick(choice).let { it != null && it != BackSlide.PICK && it != BackShift.PICK } }

    /** Slide's sliders for [choice] ([SlideTuning]), [usual] in their order. */
    private fun slide(choice: DevSwitch, of: String, usual: List<Int>): List<DevSwitch> {
        fun one(i: Int, name: String, label: String, desc: String, range: IntRange) =
            DevSwitch("${choice.name}-slide-$name", "$of: $label", desc, "q18ditIG", range = range, usual = usual[i], unit = " %", listed = { it.pick(choice) == BackSlide.PICK }, group = BACK)
        return listOf(
            one(0, "far", "current page moves", "How far right it goes while you hold, of the width.", 0..100),
            one(1, "under", "previous page moves", "It starts this far to the left and slides into place.", 0..100),
            one(2, "fade", "current page fades", "100 %: fully transparent at the maximum. 0 %: stays solid.", 0..100),
            one(3, "reach", "maximum reached at", "How far your finger travels for the full effect.", 10..100),
            one(4, "dark", "previous page darkened", "Darker at first, normal once it is in place. 0 %: never.", 0..60),
        )
    }

    // The styles of the back gesture to try (ui/BackStyle.kt). Each works on its own, whether Predictive back is on or not.
    private const val BACK = "Back gesture"
    private const val TRY_BACK = "PlCJoX50"

    /** The page on top and the one below it. */
    val BackPages = DevSwitch(
        "back-pages",
        "Pages",
        "A: slides aside and turns transparent while the previous page slides in. B: slides off whole, the previous one follows more slowly from behind. " +
            "C: today's preview, stronger. D: shrinks and fades, the previous one settles into place. E: one fades into the other. F: two cards side by side. " +
            "Slide: both move to the right from either edge, the previous one solid underneath. " +
            "Signal: as Signal does it, both move 12 % of the width to the right while one fades into the other; no sliders.",
        TRY_BACK,
        options = listOf("A", "B", "C", "D", "E", "F", BackSlide.PICK, BackShift.PICK),
        group = BACK,
        usualPick = BackShift.PICK,
    )
    val BackPageSide = DevSwitch(
        "back-pages-side",
        "Pages: the previous one comes from",
        "Off: the opposite side (swiping from the left edge: from the left). Same: the side the current page leaves to (from the right).",
        TRY_BACK,
        options = listOf("Same"),
        listed = { it.pick(BackPages) in com.ensydo.nativeapp.ui.BackPages.SIDED },
        group = BACK,
    )
    val BackPageFar = DevSwitch("back-pages-far", "Pages: how far", "At the gesture's maximum, of the screen's width. C and D: how much the page shrinks.", TRY_BACK, range = 0..100, unit = " %", listed = shares(BackPages), group = BACK)
    val BackPageFade = DevSwitch("back-pages-fade", "Pages: how transparent", "At the gesture's maximum.", TRY_BACK, range = 0..100, unit = " %", listed = shares(BackPages), group = BACK)
    val BackPageReach = DevSwitch("back-pages-reach", "Pages: maximum reached at", "How much of the gesture it takes. Less: a short swipe shows all of it.", TRY_BACK, range = 10..100, usual = 60, unit = " %", listed = shares(BackPages), group = BACK)

    val backPagesSlide: List<DevSwitch> = slide(BackPages, "Pages", listOf(15, 15, 100, 50, 0))

    /** Bottom sheets, closing. */
    val BackSheets = DevSwitch(
        "back-sheets",
        "Sheets",
        "A: moves down with your finger. B: shrinks. C: fades where it is. D: shrinks and fades. E: slides aside and fades, as a page.",
        TRY_BACK,
        options = listOf("A", "B", "C", "D", "E"),
        group = BACK,
        usualPick = "A",
    )
    val BackSheetFar = DevSwitch("back-sheets-far", "Sheets: how far", "At the gesture's maximum, of its height (E: its width). B and D: how much it shrinks.", TRY_BACK, range = 0..100, unit = " %", listed = { it.pick(BackSheets) in BackSheets.options }, group = BACK)
    val BackSheetFade = DevSwitch("back-sheets-fade", "Sheets: how transparent", "At the gesture's maximum.", TRY_BACK, range = 0..100, unit = " %", listed = { it.pick(BackSheets) in BackSheets.options }, group = BACK)
    val BackSheetReach = DevSwitch("back-sheets-reach", "Sheets: maximum reached at", "How much of the gesture it takes.", TRY_BACK, range = 10..100, usual = 60, unit = " %", listed = { it.pick(BackSheets) in BackSheets.options }, group = BACK)

    /** From a sheet's page to the one before it (ui/SheetPages.kt). */
    val BackSheetPages = DevSwitch(
        "back-sheet-pages",
        "Inside a sheet",
        "Back from a sheet's page to the one before it. A: slides all the way with your finger. B: one fades into the other. C: shrinks and fades. Slide: both move to the right from either edge, the previous one solid underneath. In the date sheet; in the ⋯ menus with Bottom sheets on.",
        TRY_BACK,
        options = listOf("A", "B", "C", BackSlide.PICK),
        group = BACK,
        usualPick = "A",
    )
    val BackSheetPagesFar = DevSwitch("back-sheet-pages-far", "Inside a sheet: how far", "How much of the way your finger takes it; letting go does the rest.", TRY_BACK, range = 0..100, usual = 100, unit = " %", listed = shares(BackSheetPages), group = BACK)
    val BackSheetPagesReach = DevSwitch("back-sheet-pages-reach", "Inside a sheet: maximum reached at", "How much of the gesture it takes.", TRY_BACK, range = 10..100, usual = 60, unit = " %", listed = shares(BackSheetPages), group = BACK)

    val backSheetPagesSlide: List<DevSwitch> = slide(BackSheetPages, "Inside a sheet", listOf(100, 25, 0, 60, 0))

    /** The open task card, search and the header's cards. */
    val BackCard = DevSwitch(
        "back-card",
        "Task card, search and menus",
        "A: moves down with your finger. B: shrinks. C: fades where it is. D: shrinks and fades. E: slides aside and fades. F: the task card goes back towards its row (the others: D, smaller).",
        TRY_BACK,
        options = listOf("A", "B", "C", "D", "E", "F"),
        group = BACK,
        usualPick = "F",
    )
    val BackCardFar = DevSwitch("back-card-far", "Task card: how far", "At the gesture's maximum, of its height (E: its width). B and D: how much it shrinks. F: how much of the way to its row.", TRY_BACK, range = 0..100, unit = " %", listed = { it.pick(BackCard) in BackCard.options }, group = BACK)
    val BackCardFade = DevSwitch("back-card-fade", "Task card: how transparent", "At the gesture's maximum.", TRY_BACK, range = 0..100, unit = " %", listed = { it.pick(BackCard) in BackCard.options }, group = BACK)
    val BackCardReach = DevSwitch("back-card-reach", "Task card: maximum reached at", "How much of the gesture it takes.", TRY_BACK, range = 10..100, usual = 60, unit = " %", listed = { it.pick(BackCard) in BackCard.options }, group = BACK)

    /**
     * Sync in the background and instant updates (reminders.push-choice): a periodic job syncs
     * while the app is closed, tells the server the reminders' schedule and sets the alarms again
     * (reminders/BackgroundSync.kt); a UnifiedPush wake starts it at once, chosen in On this
     * phone (push/Wake.kt). On for everyone (sN06fpU9); turning it off here is for now, until
     * FCM is built too.
     */
    val BackgroundSync = DevSwitch(
        "background-sync",
        "Sync in the background",
        "On for everyone. Every 15 minutes, with a network, a job syncs while the app is closed, sends the reminders' schedule and sets the alarms again; a UnifiedPush wake starts it at once (Settings › Notifications › On this phone). Off: none of it, on this phone. Not yet: Google Play (FCM).",
        "sN06fpU9",
        defaultOn = true,
    )

    /**
     * Search by meaning (rOhEQvBu; the web's search.by-meaning): the model downloaded on Wi-Fi
     * while charging, the tasks indexed in the background, related tasks under the found ones,
     * and Settings › Assist & search. Off until it's done on this app.
     */
    val Meaning = DevSwitch(
        "meaning",
        "Search by meaning",
        "Downloads the model (on Wi-Fi while charging, or Download now in Settings › Assist & search), reads your tasks in the background and adds related tasks under the found ones.",
        "rOhEQvBu",
    )

    /**
     * Ask's model and Suggest steps (bVpLkmST; the web's flags `ask` and `assistant`): the model
     * picked in Settings › Assist & search, the question before the first request to it, "What was
     * sent", and Suggest steps in a task's ⋯ menu. Off until it's done on this app.
     */
    val Ask = DevSwitch(
        "ask",
        "Ask: a model of your own, and Suggest steps",
        "Choose a model in Settings › Assist & search (your own key, or a computer on your network), then hold + for Ask, or Suggest steps in a task's ⋯ menu. Asks before anything is sent. Not yet: changing tasks, and speaking a question.",
        "bVpLkmST",
    )

    /** How lists, islands and glass look: a group of its own in Settings, with [LookPreset]s and one reset. */
    val looks: List<DevSwitch> = listOf(
        ListHeader, HeaderThrough, HeaderDarkDay, HeaderDarkNight, HeaderTint, HeaderButtonDay, HeaderButtonNight, HeaderButtonShadow, HeaderTitle,
        ListMargin, JumpAbovePlus, ListGroups, ItemDay, ItemDayTint, ItemNight, ItemNightTint,
        Islands, IslandsSolid, GlassIslands, GlassSheets, GlassClear, GlassBlur,
    )

    val all: List<DevSwitch> = listOf(QuickAccess, BarTrial, BarLabels, BarHeight, BarGap, BrowseHeight, Sheets, PredictiveBack, BackgroundSync, Meaning, Ask) + listOf(
        BackPages, BackPageSide, BackPageFar, BackPageFade, BackPageReach,
    ) + backPagesSlide + listOf(
        BackSheets, BackSheetFar, BackSheetFade, BackSheetReach,
        BackSheetPages, BackSheetPagesFar, BackSheetPagesReach,
    ) + backSheetPagesSlide + listOf(
        BackCard, BackCardFar, BackCardFade, BackCardReach,
    ) + looks
}

/**
 * This device's Developer: whether Settings lists it ([shown]), and what is [on]: a switch's name,
 * or `<name>=<option>` for one with options, `<name>=<number>` for one with a range.
 */
@Immutable
data class DevState(val shown: Boolean = false, val on: Set<String> = emptySet()) {
    fun isOn(switch: DevSwitch) = when {
        switch.range != null -> value(switch) != null
        switch.defaultOn -> "${switch.name}=$OFF" !in on
        switch.options.isEmpty() -> switch.name in on
        else -> pick(switch) != null
    }

    /** The option picked for [switch], one it still has, else its [usual one][DevSwitch.usualPick]; null: off. */
    fun pick(switch: DevSwitch): String? = switch.options.firstOrNull { "${switch.name}=$it" in on }
        ?: switch.usualPick.takeIf { "${switch.name}=$OFF" !in on }

    /** [switch] on or off; one with options: its usual one, else its first. */
    fun with(switch: DevSwitch, isOn: Boolean): DevState = when {
        switch.options.isNotEmpty() -> with(switch, if (isOn) switch.usualPick ?: switch.options.first() else null)
        switch.defaultOn -> copy(on = without(switch) + if (isOn) emptySet() else setOf("${switch.name}=$OFF"))
        else -> copy(on = without(switch) + if (isOn) setOf(switch.name) else emptySet())
    }

    /** [option] picked for [switch], null: off. The usual one isn't kept: it's what there is without a pick. */
    fun with(switch: DevSwitch, option: String?) = copy(
        on = without(switch) + setOfNotNull(
            when (option) {
                switch.usualPick -> null
                null -> "${switch.name}=$OFF"
                else -> "${switch.name}=$option"
            },
        ),
    )

    /** The number set for [switch], within its range; null: off. */
    fun value(switch: DevSwitch): Int? {
        val range = switch.range ?: return null
        return on.firstOrNull { it.startsWith("${switch.name}=") }?.substringAfter('=')?.toIntOrNull()?.coerceIn(range)
    }

    /** Whether Settings lists [switch] now ([DevSwitch.listed]). */
    fun lists(switch: DevSwitch) = switch.listed?.invoke(this) ?: true

    /**
     * As it was read, with what was the usual one before Signal (7L1Metih): Slide set to one's own numbers was picked,
     * though a usual one isn't kept. Once per device, as they stay set when Signal is picked later.
     */
    internal fun withSlideKept(): DevState =
        if (on.none { it.startsWith("${DevSwitches.BackPages.name}=") } && DevSwitches.backPagesSlide.any { value(it) != null }) with(DevSwitches.BackPages, BackSlide.PICK) else this

    /** What's set of [switches] to something other than usual. */
    fun of(switches: List<DevSwitch>): Set<String> = stored(switches) - switches.mapNotNull { s -> s.usualPick?.let { "${s.name}=$it" } }.toSet()

    /** Of [switches] exactly [set]; the others stay as they are. */
    fun with(switches: List<DevSwitch>, set: Set<String>) = copy(on = on - stored(switches) + set)

    private fun stored(switches: List<DevSwitch>): Set<String> = switches.map { it.name }.toSet().let { names -> on.filter { it.substringBefore('=') in names }.toSet() }

    /** [value] set for [switch], null: off. */
    fun withValue(switch: DevSwitch, value: Int?) = with(switch, value?.toString())

    private fun without(switch: DevSwitch) = on.filterNot { it == switch.name || it.startsWith("${switch.name}=") }.toSet()

    private companion object {
        /** A switch turned off that's on, or a choice that has a pick, without being set. */
        const val OFF = "off"
    }
}

/** Looks that go well together, set at once: exactly these of [DevSwitches.looks]. */
@Immutable
class LookPreset(val key: String, val name: String, val desc: String, val on: Set<String>) {
    companion object {
        private val still = setOf("islands-solid", "list-groups=D")

        val all = listOf(
            LookPreset(
                "one", "One surface",
                "Header F and groups D on one background: only the title stays, rows fade out under it. Islands in a tone of their own.",
                still + setOf("list-header-dark-light=0", "list-header-dark-dark=0", "list-header-through=C", "islands=D"),
            ),
            LookPreset(
                "glass", "Glass",
                "One surface with glass: header F, islands and sheets blur what's behind them.",
                still + setOf("list-header-dark-light=0", "list-header-dark-dark=0", "list-header-through=B", "islands=B", "glass-islands", "glass-sheets"),
            ),
            LookPreset(
                "mist", "Soft glass",
                "Header F blurs and fades out, without an edge. Solid islands with a soft shadow.",
                still + setOf("list-header-dark-light=0", "list-header-dark-dark=0", "list-header-through=D", "islands=B"),
            ),
            LookPreset(
                "island", "Calm island",
                "Header D turns into the island. Rows fade out before they reach it and the bar.",
                still + setOf("list-header=D", "islands=F"),
            ),
            LookPreset(
                "tint", "A touch of colour",
                "Header F and the items with a little of the list's colour.",
                still + setOf("list-header-tint=8", "group-item-light-tint=5", "group-item-dark-tint=8", "islands=D"),
            ),
        )
    }
}

/** The switches as the screens see them; all as usual in previews and tests that don't provide any. */
val LocalDev = compositionLocalOf { DevState() }

/** Whether [switch] is on, on this device. */
@Composable
fun devOn(switch: DevSwitch): Boolean = LocalDev.current.isOn(switch)

/** The option picked for [switch] on this device (one of its [DevSwitch.options]); null: off. */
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

    /** Where the quick access button rests, read before [state] is there. */
    @Volatile
    var quick = QuickPlace()
        private set

    /** Where Settings › Developer was left: its list's first item, and how far that was scrolled. */
    @Volatile
    var developerAt = 0 to 0
        private set

    @OptIn(ExperimentalCoroutinesApi::class)
    private val disk = CoroutineScope(SupervisorJob() + Dispatchers.IO.limitedParallelism(1))

    /** Reads it once (a later call does nothing); a change made meanwhile wins. */
    fun load() {
        disk.launch {
            if (_state.value != null) return@launch
            val read = runCatching {
                prefs().let { p ->
                    quick = QuickPlace(p.getBoolean(QUICK_LEFT, quick.left), p.getFloat(QUICK_DOWN, quick.down))
                    developerAt = p.getInt(AT_ITEM, 0) to p.getInt(AT_OFFSET, 0)
                    val kept = DevState(p.getBoolean(SHOWN, false), p.getStringSet(ON, null).orEmpty().toSet())
                    if (p.getBoolean(SIGNAL, false)) kept
                    // (The first frame waits for what's read here, not for the disk.)
                    else kept.withSlideKept().also { p.edit().putBoolean(SIGNAL, true).putStringSet(ON, it.on).apply() }
                }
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

    fun keepQuick(place: QuickPlace) {
        quick = place
        disk.launch { prefs().edit().putBoolean(QUICK_LEFT, place.left).putFloat(QUICK_DOWN, place.down).commit() }
    }

    fun keepDeveloperAt(at: Pair<Int, Int>) {
        developerAt = at
        disk.launch { prefs().edit().putInt(AT_ITEM, at.first).putInt(AT_OFFSET, at.second).commit() }
    }

    companion object {
        const val PREFS = "developer"
        const val SHOWN = "shown"
        const val ON = "on"

        /** Read since Signal is the usual one for pages ([DevState.withSlideKept]). */
        const val SIGNAL = "back-signal"
        private const val QUICK_LEFT = "quick-left"
        private const val QUICK_DOWN = "quick-down"
        private const val AT_ITEM = "at-item"
        private const val AT_OFFSET = "at-offset"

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
